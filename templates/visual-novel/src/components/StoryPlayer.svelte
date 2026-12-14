<script lang="ts">
  import type { Asset, Section, Story, StoryDecision, StoryStep } from "../../../../src";
  import "./FcInput.svelte";
  import { processHtml, splitPages, type Page } from "../lib/utils";
  import { customHelpers } from "../lib/helpers";
  import type { BackgroundTransition, VisualNovelEnv } from "../lib/env";

  function collectStyles(section: Section): string {
    return section.stylesheets.join("") + section.children.map(collectStyles).join("");
  }

  interface Props {
    story: Story;
  }

  let { story }: Props = $props();

  /** The section on screen. No history is kept: every section replaces the previous one. */
  let step: StoryStep | null = $state(null);
  /** The pages of the current section, split at every top-level `<hr>`. */
  let pages: Page[] = $state([]);
  /** Index of the page on screen. */
  let pageIndex = $state(0);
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

  let boxRef: HTMLDivElement | null = $state(null);
  let formRef: HTMLFormElement | null = $state(null);

  /** The play generator of the current run, tagged with the epoch that started it. */
  let current: { gen: AsyncGenerator<StoryStep, void, StoryDecision>; token: number } | null = null;
  /** Bumped on every start/stop so results from a superseded run are dropped. */
  let epoch = 0;

  /** True while a click anywhere advances: the page on screen shows no button. */
  const clickable = $derived(isClickable());

  function isClickable(): boolean {
    return awaiting && !pages[pageIndex]?.hasButtons;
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
  function setBackground(asset: Asset | null, transition?: BackgroundTransition, duration = BACKGROUND_FADE_MS) {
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
    pages = [];
    pageIndex = 0;
    layers = [];
    const env: VisualNovelEnv = { background: setBackground };
    const gen = story.session().play({ adapter: "html", helpers: customHelpers, env });
    current = { gen, token };
    await advance(token);
  }

  /**
   * Renders the next section and waits for the player.
   *
   * Every section stops here, whatever it contains: sections without inputs and
   * choices are never skipped, they stay on screen until the player turns the page.
   */
  async function advance(token: number, decision?: StoryDecision) {
    const run = current;
    if (!run || run.token !== token) {
      return;
    }

    const { gen } = run;
    try {
      const result = decision === undefined ? await gen.next() : await gen.next(decision);
      if (current !== run) {
        return; // Superseded by a newer run.
      }

      if (result.done) {
        // The story is over: the last section stays on screen, inert.
        current = null;
        awaiting = false;
        return;
      }

      step = result.value;
      pages = splitPages(result.value.text);
      pageIndex = 0;
      awaiting = true;
    } catch (err) {
      console.error(err);
      if (current === run) {
        current = null;
        awaiting = false;
      }
    }
  }

  function submit(form: HTMLFormElement, submitter?: HTMLElement | null) {
    const run = current;
    if (!awaiting || !run) {
      return;
    }
    awaiting = false;
    advance(run.token, { type: "continue", data: new FormData(form, submitter) });
  }

  function handlePlayerClick() {
    if (!isClickable() || !formRef) {
      return;
    }

    if (pageIndex < pages.length - 1) {
      // Another page of the same section: show it without leaving the section.
      pageIndex += 1;
      if (boxRef) {
        boxRef.scrollTop = 0;
      }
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
  <!-- The lower half of the page holds the text: the box rests on a fixed bottom
       edge in the middle-lower part of the page and grows upwards, so its bottom
       never moves with the height of the text. -->
  <div
    class="absolute inset-x-0 top-1/2 bottom-0 flex items-end justify-center px-4 sm:px-10 pb-[max(1.5rem,12vh)]"
  >
    {#if step}
      {#key step}
        <div
          class="scene relative w-full max-w-3xl max-h-full overflow-auto px-6 py-5 rounded-lg border border-zinc-300 bg-white/90 shadow-lg"
          bind:this={boxRef}
        >
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
          <form bind:this={formRef} onkeydown={handleFormKeyDown} onsubmit={handleFormSubmit}>
            <!-- Every page of the section stays in the form, so inputs on earlier
                 pages are still submitted; only the page on screen is shown. -->
            {#each pages as page, i}
              <div class="page" hidden={i !== pageIndex}>
                {@html processHtml(page.html, !awaiting)}
              </div>
            {/each}
          </form>
          {#if clickable}
            <span class="continue-hint absolute right-4 bottom-3 text-indigo-600 select-none" aria-hidden="true">▼</span>
          {/if}
        </div>
      {/key}
    {/if}
  </div>
</div>
