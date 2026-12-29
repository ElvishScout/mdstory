<script lang="ts">
  import type { Section, Story, StoryDecision, StoryGenerator, StoryStep } from "../../../../src";
  import type { StagePlugin } from "../../../../src/plugins/stage";
  import { customHelpers } from "../lib/helpers";
  import Stage from "./Stage.svelte";
  import TextPanel from "./TextPanel.svelte";

  function collectStyles(section: Section): string {
    return section.stylesheets.join("") + section.children.map(collectStyles).join("");
  }

  interface Props {
    story: Story<[StagePlugin]>;
  }

  let { story }: Props = $props();

  /** The section on screen. No history is kept: every section replaces the previous one. */
  let step: StoryStep | null = $state(null);
  /** True while the current section is waiting for the player. */
  let awaiting = $state(false);

  let stage: Stage | undefined = $state();
  let textPanel: TextPanel | undefined = $state();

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

    if (!stage) {
      return;
    }
    const session = story.session();
    const gen = session.play({
      adapter: "html",
      helpers: customHelpers,
      stageAdapter: stage.createAdapter(),
    });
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

    textPanel?.submit();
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
  <Stage bind:this={stage} />
  <TextPanel bind:this={textPanel} {step} {awaiting} {clickable} onsubmit={submit} />
</div>
