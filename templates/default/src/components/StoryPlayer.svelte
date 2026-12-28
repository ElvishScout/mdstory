<script lang="ts">
  import { tick } from "svelte";
  import type {
    Section,
    Story,
    StoryDecision,
    StoryGenerator,
    StorySession,
    StorySessionSavedData,
    StoryStep,
  } from "../../../../src";
  import "./FcInput.svelte";
  import { processHtml } from "../lib/utils";
  import type { TemplateOptions } from "../types";
  import { customHelpers } from "../lib/helpers";

  function collectStyles(section: Section): string {
    return section.stylesheets.join("") + section.children.map(collectStyles).join("");
  }

  interface Props {
    story: Story;
    options?: TemplateOptions;
  }

  let { story, options = {} }: Props = $props();

  let messageGroups: StoryStep[][] = $state([]);
  let messageBuffer: StoryStep[] = [];

  let session: StorySession | null = $state(null);
  let lastSceneRef: HTMLDivElement | null = $state(null);
  let lastFormRef: HTMLFormElement | null = $state(null);
  let lastCoverRef: HTMLDivElement | null = $state(null);

  /** True while a rendered section is waiting for the player to submit. */
  let awaiting = $state(false);

  // Saved session data used to restart the session on load().
  let savedData: StorySessionSavedData | null = $state(null);

  /** The play generator of the current run, tagged with the epoch that started it. */
  let current: { gen: StoryGenerator<StoryStep>; token: number } | null = null;
  /** Bumped on every start/stop so results from a superseded run are dropped. */
  let epoch = 0;

  /** Ends the current run, if any. Takes effect at the next yield; hooks cannot be interrupted. */
  async function teardown() {
    awaiting = false;
    const running = current;
    current = null;
    session = null;
    if (running) {
      await running.gen.return().catch(() => {});
    }
  }

  async function stop() {
    epoch++;
    await teardown();
  }

  async function start(data?: StorySessionSavedData) {
    const token = ++epoch;
    await teardown();
    if (token !== epoch) {
      // Another run started while the previous one was being torn down.
      return;
    }

    messageGroups = [];
    messageBuffer = [];

    session = story.session(data ?? undefined);
    const gen = session.play({ adapter: "html", helpers: customHelpers });
    current = { gen, token };
    await advance(token, undefined);
  }

  /** Drives the story up to the next section that needs the player, or to its end. */
  async function advance(token: number, decision?: StoryDecision) {
    const run = current;
    if (!run || run.token !== token) {
      return;
    }

    const { gen } = run;
    try {
      let step = decision === undefined ? await gen.next() : await gen.next(decision);
      while (!step.done) {
        if (current !== run) {
          return; // Superseded by a newer run.
        }

        const props = step.value;
        const interactive = props.inputs.length > 0 || props.navs.length > 0;
        if (interactive || props.text.trim()) {
          messageBuffer.push(props);
        }

        if (!interactive) {
          // Text-only section: keep going until something needs the player.
          step = await gen.next({ type: "continue" });
          continue;
        }

        messageGroups.push(messageBuffer);
        messageBuffer = [];
        awaiting = true;
        return; // The form submission drives the next step.
      }

      if (current !== run) {
        return;
      }
      if (messageBuffer.length) {
        messageGroups.push(messageBuffer);
        messageBuffer = [];
      }
      // The story is over, but the session stays around so save() still works.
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

  function submit(form: HTMLFormElement, submitter?: HTMLElement | null) {
    const run = current;
    if (!awaiting || !run) {
      return;
    }
    awaiting = false;
    advance(run.token, { type: "continue", data: new FormData(form, submitter) });
  }

  function resolveLastForm() {
    if (!lastFormRef) {
      return;
    }

    const lastScene = messageGroups[messageGroups.length - 1];
    if (lastScene.find((message) => message.navs.length !== 0)) {
      return;
    }

    submit(lastFormRef);
  }

  function handleDocumentKeyDown(ev: KeyboardEvent) {
    if (ev.key === "Enter") {
      resolveLastForm();
    }
  }

  function handlePlayerClick() {
    resolveLastForm();
  }

  function handleFormKeyDown(ev: KeyboardEvent) {
    if (ev.key === "Enter") {
      ev.preventDefault();
    }
  }

  function handleFormSubmit(ev: SubmitEvent, enabled: boolean) {
    ev.preventDefault();
    if (enabled) {
      submit(ev.currentTarget as HTMLFormElement, ev.submitter);
    }
  }

  // Scroll the latest scene to the top of this document only.
  // scrollIntoView() scrolls every scrollable ancestor, including the page that
  // hosts this story when it is embedded in an iframe, so it is not used here.
  function scrollToLatestScene() {
    if (!lastSceneRef) {
      return;
    }

    const top = window.scrollY + lastSceneRef.getBoundingClientRect().top;
    window.scrollTo({ top, behavior: "smooth" });
  }

  // Scroll to latest scene + play cover animation when scenes change
  $effect(() => {
    if (!messageGroups.length) {
      return;
    }

    tick().then(() => {
      // Scroll the latest scene into view
      scrollToLatestScene();

      // Animate the cover overlay on the latest scene
      if (lastCoverRef) {
        lastCoverRef.animate([{ top: "-100%" }, { top: "100%" }], { duration: 1000 });
      }
    });
  });

  // Delay session start by one animation frame so the browser has time to
  // paint the initial DOM (empty state) before we begin rendering scenes.
  // This avoids a flash of unstyled content in slower runtimes.
  const SESSION_START_DELAY_MS = 200;

  $effect(() => {
    const data = $state.snapshot(savedData);

    const timer = setTimeout(() => {
      start(data ?? undefined);
      document.addEventListener("keydown", handleDocumentKeyDown);
    }, SESSION_START_DELAY_MS);

    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", handleDocumentKeyDown);
      stop();
    };
  });

  export function save(): StorySessionSavedData | null {
    return session?.save() ?? null;
  }

  export function load(data: StorySessionSavedData) {
    savedData = data;
  }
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
<div onclick={handlePlayerClick}>
  {#each messageGroups as group, i}
    {@const enabled = awaiting && i === messageGroups.length - 1}
    {@const isLastScene = i === messageGroups.length - 1}
    <div
      class="scene relative px-2 pb-8 first:mt-0 border-b-2 border-zinc-300 last:border-none overflow-hidden
        {options.showHeader ? 'pt-12' : 'pt-8 not-sm:first:pt-4'}
        {!isLastScene ? 'opacity-50' : ''}"
      bind:this={lastSceneRef}
    >
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <form bind:this={lastFormRef} onkeydown={handleFormKeyDown} onsubmit={(ev) => handleFormSubmit(ev, enabled)}>
        {#each group as message}
          {@html processHtml(message.text, !enabled)}
        {/each}
      </form>
      {#if isLastScene}
        <div
          class="absolute left-0 right-0 top-full h-[200%] pointer-events-none bg-linear-to-b from-transparent via-white to-white z-10"
          bind:this={lastCoverRef}
        ></div>
      {/if}
    </div>
  {/each}
</div>
