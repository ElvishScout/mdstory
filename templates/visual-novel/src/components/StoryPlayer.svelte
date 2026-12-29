<script lang="ts">
  import type { Asset, Section, StoryDecision, StoryGenerator } from "../../../../src";
  import {
    sameBackgroundAsset,
    type Background,
    type BackgroundOptions,
    type Sprite,
    type Stage,
    type StageResult,
    type StageStep,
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
  let step: StageStep | null = $state(null);
  /** True while the current section is waiting for the player. */
  let awaiting = $state(false);

  /** Length of a background crossfade the story did not give a duration for, in milliseconds. */
  const BACKGROUND_FADE_MS = 600;

  /** One background layer. The newest one sits at the bottom; the ones above it fade out. */
  interface BackgroundLayer {
    id: number;
    asset: Asset;
    /** Fading out to transparent; dropped once the animation has ended. */
    fading: boolean;
    /** The newest layer, until its image has loaded: the layers above wait for it. */
    pending: boolean;
    /** Length of this layer's fade-out in milliseconds. */
    duration: number;
  }

  /** Background layers, bottom first — the last one the story asked for is the one that stays. */
  let layers: BackgroundLayer[] = $state([]);
  let nextLayerId = 0;

  let formRef: HTMLFormElement | null = $state(null);

  /** The play generator of the current run, tagged with the epoch that started it. */
  let current: {
    gen: StoryGenerator<StageStep, StageResult>;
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

  /**
   * Shows `asset` as the background, replacing what is on screen.
   *
   * Without a transition, or with `"none"`, the switch is instant. A crossfade
   * puts the new background underneath and fades everything above it out over
   * `duration` milliseconds, so the old background stays fully visible until
   * the new one has loaded.
   */
  function setBackground(asset: Asset | null, options?: BackgroundOptions) {
    const { transition, duration = BACKGROUND_FADE_MS } = options ?? {};

    if (transition === undefined || transition === "none") {
      layers = asset ? [{ id: nextLayerId++, asset, fading: false, pending: false, duration }] : [];
      return;
    }

    if (!asset) {
      // Nothing to wait for: what is on screen fades out to nothing.
      layers = layers.map((layer) => ({ ...layer, fading: true, duration }));
      return;
    }

    layers = [{ id: nextLayerId++, asset, fading: false, pending: true, duration }, ...layers];
  }

  const SPRITE_LENGTH_KEYS = ["width", "height", "left", "top", "right", "bottom"] as const;

  /** One visible sprite, with its position and size resolved to CSS values. */
  interface SpriteLayer {
    name: string;
    asset: Asset;
    style: string;
    translate: boolean;
  }

  /** Sprites from the last applied stage snapshot, in stage order (later sprites on top). */
  let sprites: SpriteLayer[] = $state([]);

  function spriteStyle(sprite: Sprite): string {
    const declarations: string[] = [];
    for (const key of SPRITE_LENGTH_KEYS) {
      const value = sprite[key];
      if (value === undefined) {
        continue;
      }
      declarations.push(`${key}: ${typeof value === "number" ? `${value}px` : value}`);
    }
    return declarations.join("; ");
  }

  /** Replaces the sprites on screen with the ones from a stage snapshot. */
  function applySprites(next: Record<string, Sprite> | undefined) {
    const layers: SpriteLayer[] = [];
    for (const [name, sprite] of Object.entries(next ?? {})) {
      if (sprite.asset === null || sprite.asset === undefined || sprite.show === false) {
        continue;
      }
      layers.push({
        name,
        asset: sprite.asset,
        style: spriteStyle(sprite),
        translate: sprite.transition === "translate",
      });
    }
    sprites = layers;
  }

  /** The background from the last applied stage snapshot. */
  let appliedBackground: Background | undefined;

  /** Applies the background and sprites of a stage snapshot. */
  function applyStage(stage: Stage) {
    const next = stage.background;
    const unchanged = sameBackgroundAsset(appliedBackground, next);
    appliedBackground = next;
    if (!unchanged) {
      setBackground(next?.asset ?? null, next);
    }
    applySprites(stage.sprites);
  }

  /** The bottom layer has loaded (or failed to): every layer above it fades out. */
  function settleLayer(id: number) {
    const below = layers[0];
    if (below?.id !== id) {
      return; // A newer background arrived in the meantime; that one decides.
    }
    layers = layers.map((layer, index) =>
      index === 0 ? { ...layer, pending: false } : { ...layer, fading: true, duration: below.duration },
    );
  }

  function dropLayer(id: number) {
    layers = layers.filter((layer) => layer.id !== id);
  }

  async function start() {
    const token = ++epoch;
    await teardown();
    if (token !== epoch) {
      // Another run started while the previous one was being torn down.
      return;
    }

    step = null;
    layers = [];
    sprites = [];
    appliedBackground = undefined;

    const session = story.session();
    const gen = session.play({ adapter: "html", helpers: customHelpers });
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
        applyStage(result.value.stage);
        awaiting = true;
        return; // The form submission drives the next step.
      }

      if (current !== run) {
        return; // Superseded by a newer run.
      }

      // Apply changes made by the final onLeave hooks before the story goes inert.
      applyStage(result.value.stage);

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
  {#each layers as layer (layer.id)}
    <img
      class="background absolute inset-0 h-full w-full object-cover {layer.fading ? 'fade-out' : ''}"
      style="animation-duration: {layer.duration}ms"
      src={layer.asset.url}
      alt=""
      aria-hidden="true"
      draggable="false"
      onload={() => settleLayer(layer.id)}
      onerror={() => settleLayer(layer.id)}
      onanimationend={() => dropLayer(layer.id)}
    />
  {/each}
  {#each sprites as sprite (sprite.name)}
    <img
      class="sprite {sprite.translate ? 'translate' : ''}"
      style={sprite.style}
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
