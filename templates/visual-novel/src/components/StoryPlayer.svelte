<script lang="ts">
  import type { Asset, Section, StoryDecision, StoryGenerator, StoryStep } from "../../../../src";
  import {
    type BackgroundOptions,
    type SpriteOptions,
    type SpriteTransform,
    type StageAdapter,
    type StageStory,
  } from "../../../../src/plugins/stage";
  import "./FcInput.svelte";
  import { customHelpers } from "../lib/helpers";
  import { processHtml } from "../lib/utils";

  function collectStyles(section: Section): string {
    return section.stylesheets.join("") + section.children.map(collectStyles).join("");
  }

  interface Props {
    story: StageStory;
  }

  let { story }: Props = $props();

  /** The section on screen. No history is kept: every section replaces the previous one. */
  let step: StoryStep | null = $state(null);
  /** True while the current section is waiting for the player. */
  let awaiting = $state(false);

  /** Default lengths of transitions the story did not give a duration for, in milliseconds. */
  const BACKGROUND_FADE_MS = 600;
  const SPRITE_TRANSITION_MS = 400;

  interface BackgroundLayer {
    id: number;
    asset: Asset;
    pending: boolean;
    duration: number;
  }

  /** The newest background; falls behind `previousBackground` while the old one fades out. */
  let currentBackground: BackgroundLayer | null = $state(null);
  /** The old background fading out on top, removed when its animation finishes. */
  let previousBackground: BackgroundLayer | null = $state(null);
  let currentBackgroundEl: HTMLImageElement | undefined = $state();
  let previousBackgroundEl: HTMLImageElement | undefined = $state();
  let nextBackgroundId = 0;
  let animationController = new AbortController();

  function bindAnimationToController(animation: Animation, onFinish?: () => void) {
    const signal = animationController.signal;
    const finish = () => {
      animation.finish();
      onFinish?.();
    };
    if (signal.aborted) {
      finish();
      return;
    }
    signal.addEventListener("abort", finish, { once: true });
  }

  function finishAnimationsOn(node: HTMLElement | undefined) {
    if (!node) {
      return;
    }
    for (const animation of node.getAnimations()) {
      animation.finish();
    }
  }

  function fadeBackgroundElement(node: HTMLImageElement, duration: number, onComplete: () => void) {
    const animation = node.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration,
      easing: "linear",
      fill: "forwards",
    });
    let done = false;
    const complete = () => {
      if (done) {
        return;
      }
      done = true;
      onComplete();
    };
    animation.addEventListener("finish", complete, { once: true });
    bindAnimationToController(animation, complete);
  }

  function fadePreviousBackground(duration: number) {
    const layer = previousBackground;
    const node = previousBackgroundEl;
    if (!layer) {
      return;
    }
    if (!node) {
      previousBackground = null;
      return;
    }
    fadeBackgroundElement(node, duration, () => {
      if (previousBackground === layer) {
        previousBackground = null;
      }
    });
  }

  function fadeCurrentBackground(duration: number) {
    const layer = currentBackground;
    const node = currentBackgroundEl;
    if (!layer) {
      return;
    }
    if (!node) {
      currentBackground = null;
      return;
    }
    fadeBackgroundElement(node, duration, () => {
      if (currentBackground === layer) {
        currentBackground = null;
      }
    });
  }

  /**
   * Shows `asset` as the background, replacing what is on screen.
   *
   * Without a transition, or with `"none"`, the switch is instant. A crossfade
   * places the new background underneath, fades the old background out over
   * `duration` milliseconds, then removes it. The old background stays fully
   * visible until the new image has loaded.
   */
  function setBackground(asset: Asset | null, options?: BackgroundOptions) {
    const { transition, duration = BACKGROUND_FADE_MS } = options ?? {};

    finishAnimationsOn(previousBackgroundEl);
    finishAnimationsOn(currentBackgroundEl);

    if (transition === undefined || transition === "none") {
      previousBackground = null;
      currentBackground = asset ? { id: ++nextBackgroundId, asset, pending: false, duration } : null;
      return;
    }

    if (!asset) {
      if (currentBackground?.pending) {
        currentBackground = null;
        fadePreviousBackground(duration);
        return;
      }
      fadeCurrentBackground(duration);
      return;
    }

    if (currentBackground?.pending) {
      currentBackground = {
        id: ++nextBackgroundId,
        asset,
        pending: previousBackground !== null,
        duration,
      };
      return;
    }

    previousBackground = currentBackground;
    currentBackground = {
      id: ++nextBackgroundId,
      asset,
      pending: previousBackground !== null,
      duration,
    };
  }

  /** The new background has loaded: fade out the old one and remove it. */
  function settleCurrentBackground(id: number) {
    if (!currentBackground || currentBackground.id !== id || !currentBackground.pending) {
      return;
    }
    currentBackground = { ...currentBackground, pending: false };
    fadePreviousBackground(currentBackground.duration);
  }

  const SPRITE_SIZE_KEYS = ["width", "height", "left", "top", "right", "bottom"] as const;

  /** One visible sprite, positioned and sized by its resolved transform. */
  interface SpriteLayer {
    name: string;
    asset: Asset;
    transform: SpriteTransform;
  }

  /** Sprites on screen, in creation order (later sprites on top). */
  let sprites: SpriteLayer[] = $state([]);
  const spriteElements = new Map<string, HTMLImageElement>();

  function trackSprite(node: HTMLImageElement, name: string) {
    spriteElements.set(name, node);
    return {
      destroy() {
        if (spriteElements.get(name) === node) {
          spriteElements.delete(name);
        }
      },
    };
  }

  function sanitizeTransform(transform: SpriteTransform): SpriteTransform {
    const result: SpriteTransform = {};
    for (const key of SPRITE_SIZE_KEYS) {
      const value = transform[key];
      if (value !== undefined) {
        result[key] = value;
      }
    }
    if (transform.transition !== undefined) {
      result.transition = transform.transition;
    }
    if (transform.duration !== undefined) {
      result.duration = transform.duration;
    }
    return result;
  }

  function cssValue(value: number | string): string {
    return typeof value === "number" ? `${value}px` : value;
  }

  function spriteStyle(sprite: SpriteTransform): string {
    const declarations: string[] = [];
    for (const key of SPRITE_SIZE_KEYS) {
      const value = sprite[key];
      if (value === undefined) {
        continue;
      }
      declarations.push(`${key}: ${cssValue(value)}`);
    }
    return declarations.join("; ");
  }

  function spriteKeyframes(from: SpriteTransform, to: SpriteTransform): Keyframe[] | null {
    const start: Keyframe = {};
    const end: Keyframe = {};
    let changed = false;
    for (const key of SPRITE_SIZE_KEYS) {
      const fromValue = from[key];
      const toValue = to[key];
      if (fromValue !== undefined && toValue !== undefined && fromValue !== toValue) {
        start[key] = cssValue(fromValue);
        end[key] = cssValue(toValue);
        changed = true;
      }
    }
    return changed ? [start, end] : null;
  }

  function finishSpriteAnimation(name: string) {
    finishAnimationsOn(spriteElements.get(name));
  }

  function createSprite(name: string, options: SpriteOptions) {
    finishSpriteAnimation(name);
    const transform = sanitizeTransform(options);
    const layer: SpriteLayer = { name, asset: options.asset, transform };
    sprites = [...sprites.filter((sprite) => sprite.name !== name), layer];
  }

  function moveSprite(name: string, options: SpriteTransform) {
    const existing = sprites.find((sprite) => sprite.name === name);
    if (!existing) {
      return;
    }
    const oldTransform = existing.transform;
    const transform = sanitizeTransform(options);
    const changed = SPRITE_SIZE_KEYS.some((key) => oldTransform[key] !== transform[key]);
    const duration = transform.duration ?? SPRITE_TRANSITION_MS;
    const node = spriteElements.get(name);

    finishAnimationsOn(node);
    sprites = sprites.map((sprite) => (sprite.name === name ? { ...sprite, transform } : sprite));

    if (transform.transition !== "translate" || duration <= 0 || !changed || !node) {
      return;
    }
    const keyframes = spriteKeyframes(oldTransform, transform);
    if (!keyframes) {
      return;
    }
    try {
      const animation = node.animate(keyframes, { duration, easing: "ease" });
      bindAnimationToController(animation);
    } catch {
      // Unsupported value interpolation: state is already at the target.
    }
  }

  function deleteSprite(name: string) {
    finishSpriteAnimation(name);
    sprites = sprites.filter((sprite) => sprite.name !== name);
  }

  /** The host adapter the stage plugin drives with procedural actions. */
  function createStageAdapter(): StageAdapter {
    return {
      finishAnimations() {
        animationController.abort();
        animationController = new AbortController();
      },
      start() {
        animationController = new AbortController();
        currentBackground = null;
        previousBackground = null;
        sprites = [];
      },
      setBackground,
      createSprite,
      moveSprite,
      deleteSprite,
    };
  }

  let formRef: HTMLFormElement | null = $state(null);

  /** The play generator of the current run, tagged with the epoch that started it. */
  let current: {
    gen: StoryGenerator<StoryStep>;
    token: number;
  } | null = null;
  /** Bumped on every start/stop so results from a superseded run are dropped. */
  let epoch = 0;

  /** True while a click anywhere advances: the section on screen offers no choice. */
  const clickable = $derived(awaiting && !offersChoices());

  /** Whether the section on screen has choices to pick from. */
  function offersChoices(): boolean {
    return (step?.navs.length ?? 0) > 0;
  }

  /** Ends the current run, if any. Takes effect at the next yield; hooks cannot be interrupted. */
  async function teardown() {
    awaiting = false;
    const running = current;
    current = null;
    if (running) {
      await running.gen.return().catch(() => {});
    }
  }

  async function stop() {
    epoch++;
    await teardown();
  }

  async function start() {
    const token = ++epoch;
    await teardown();
    if (token !== epoch) {
      // Another run started while the previous one was being torn down.
      return;
    }

    step = null;

    const session = story.session();
    const stageAdapter = createStageAdapter();
    const gen = session.play({ adapter: "html", helpers: customHelpers, env: { stageAdapter } });
    current = { gen, token };
    await advance(token);
  }

  /**
   * Renders the next section and waits for the player.
   *
   * Every section that shows something or asks something stops here, including
   * the ones without inputs and choices: they stay on screen until the player
   * turns the page. A section that renders nothing, collects nothing and has
   * children is skipped — its first child follows.
   */
  async function advance(token: number, decision?: StoryDecision) {
    const run = current;
    if (!run || run.token !== token) {
      return;
    }

    const { gen } = run;
    try {
      let result = decision === undefined ? await gen.next() : await gen.next(decision);
      while (!result.done) {
        if (current !== run) {
          return; // Superseded by a newer run.
        }

        const { text, inputs, navs } = result.value;
        if (!text.trim() && !inputs.length && !navs.length && story.root.walk(result.value.path)?.children.length) {
          // Nothing to show and nothing to answer, and children follow: skip.
          result = await gen.next({ type: "continue" });
          continue;
        }

        step = result.value;
        awaiting = true;
        return; // The form submission drives the next step.
      }

      if (current !== run) {
        return; // Superseded by a newer run.
      }

      // The story is over: the last section stays on screen, inert.
      current = null;
      awaiting = false;
    } catch (err) {
      if (current === run) {
        current = null;
        awaiting = false;
      }
      throw err;
    }
  }

  function submit(form: HTMLFormElement | null, submitter?: HTMLElement | null) {
    const run = current;
    if (!awaiting || !run) {
      return;
    }
    awaiting = false;
    advance(run.token, { type: "continue", data: new FormData(form ?? undefined, submitter) });
  }

  function handlePlayerClick() {
    if (!clickable) {
      return;
    }

    submit(formRef);
  }

  function handleDocumentKeyDown(ev: KeyboardEvent) {
    if (ev.key === "Enter") {
      handlePlayerClick();
    } else if (ev.key === " " && !isEditable(ev.target)) {
      // A space typed into a field must not turn the page.
      ev.preventDefault();
      handlePlayerClick();
    }
  }

  /** Whether the event target handles the key itself (typing, activating a control). */
  function isEditable(target: EventTarget | null): boolean {
    return (
      target instanceof HTMLElement && target.closest("input, textarea, select, button, a, [contenteditable]") !== null
    );
  }

  function handleFormKeyDown(ev: KeyboardEvent) {
    // Enter in a field would submit the form without a choice; the document
    // handler decides instead. Buttons keep their native Enter behaviour.
    if (ev.key === "Enter" && !(ev.target instanceof HTMLButtonElement)) {
      ev.preventDefault();
    }
  }

  function handleFormSubmit(ev: SubmitEvent) {
    ev.preventDefault();
    submit(ev.currentTarget as HTMLFormElement, ev.submitter);
  }

  // Delay session start so the browser has time to paint the initial DOM (empty
  // state) before the first section is rendered, which avoids a flash of
  // unstyled content in slower runtimes.
  const SESSION_START_DELAY_MS = 200;

  $effect(() => {
    const timer = setTimeout(() => {
      start();
      document.addEventListener("keydown", handleDocumentKeyDown);
    }, SESSION_START_DELAY_MS);

    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", handleDocumentKeyDown);
      stop();
    };
  });
</script>

<svelte:head>
  {#if story}
    <svelte:element this={"style"}>
      {@html collectStyles(story.root)}
    </svelte:element>
  {/if}
</svelte:head>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="fixed inset-0 overflow-hidden {clickable ? 'cursor-pointer' : ''}" onclick={handlePlayerClick}>
  {#if currentBackground}
    <img
      class="background absolute inset-0 h-full w-full object-cover"
      bind:this={currentBackgroundEl}
      src={currentBackground.asset.url}
      alt=""
      aria-hidden="true"
      draggable="false"
      onload={() => settleCurrentBackground(currentBackground!.id)}
      onerror={() => settleCurrentBackground(currentBackground!.id)}
    />
  {/if}
  {#if previousBackground}
    <img
      class="background absolute inset-0 h-full w-full object-cover"
      bind:this={previousBackgroundEl}
      src={previousBackground.asset.url}
      alt=""
      aria-hidden="true"
      draggable="false"
    />
  {/if}
  {#each sprites as sprite (sprite.name)}
    <img
      class="sprite"
      style={spriteStyle(sprite.transform)}
      use:trackSprite={sprite.name}
      src={sprite.asset.url}
      alt=""
      aria-hidden="true"
      draggable="false"
      data-sprite={sprite.name}
    />
  {/each}
  <!-- The lower half of the page holds the text: the box rests on a fixed bottom
       edge in the middle-lower part of the page and grows upwards, so its bottom
       never moves with the height of the text. -->
  <div class="absolute inset-x-0 top-1/2 bottom-0 flex items-end justify-center px-4 sm:px-10 pb-[max(1.5rem,12vh)]">
    {#if step?.text.trim()}
      {#key step}
        <div
          class="scene relative w-full max-w-3xl max-h-full overflow-auto px-6 py-5 rounded-lg border border-zinc-300 bg-white/90 shadow-lg"
        >
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
          <form bind:this={formRef} onkeydown={handleFormKeyDown} onsubmit={handleFormSubmit}>
            <div class="page">
              {@html processHtml(step.text, !awaiting)}
            </div>
          </form>
          {#if clickable}
            <span class="continue-hint absolute right-4 bottom-3 text-indigo-600 select-none" aria-hidden="true">
              ▼
            </span>
          {/if}
        </div>
      {/key}
    {/if}
  </div>
</div>
