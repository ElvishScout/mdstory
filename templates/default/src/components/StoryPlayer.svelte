<script lang="ts">
  import { tick } from "svelte";
  import type {
    PromptProps,
    PromptResult,
    Section,
    Story,
    StoryPrompt,
    StorySession,
    StorySessionSavedData,
  } from "../../../../src";
  import { StorySessionAbortError } from "../../../../src";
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
    debug?: boolean;
  }

  let { story, options = {}, debug = false }: Props = $props();

  let messageGroups: PromptProps[][] = $state([]);
  let messageBuffer: PromptProps[] = [];

  let session: StorySession | null = $state(null);
  let lastSceneRef: HTMLDivElement | null = $state(null);
  let lastFormRef: HTMLFormElement | null = $state(null);
  let lastCoverRef: HTMLDivElement | null = $state(null);

  let promptControls: {
    resolve: (result: PromptResult) => void;
  } | null = null;

  // Saved session data used to restart the session on load().
  let savedData: StorySessionSavedData | null = $state(null);

  function abortSession() {
    if (promptControls) {
      promptControls.resolve({ type: "abort" });
      promptControls = null;
    }
  }

  async function startSession(data?: StorySessionSavedData) {
    if (session) {
      abortSession();
      // Wait for the previous play loop to finish before starting a new one,
      // so that two sessions never race over shared DOM refs / state.
      try {
        await session.promise;
      } catch {
        // The previous session's error is already logged by its own catch.
      }
    }

    messageGroups = [];
    messageBuffer = [];

    session = story.session(data ?? undefined);
    session
      .play(prompt, { adapter: "html", helpers: customHelpers, debug })
      .then(() => {
        if (messageBuffer.length) {
          messageGroups.push(messageBuffer);
          messageBuffer = [];
        }
      })
      .catch((err) => {
        if (err instanceof StorySessionAbortError) {
          return;
        }
        throw err;
      })
      .finally(() => {
        session = null;
      });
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
      startSession(data ?? undefined);
      document.addEventListener("keydown", handleDocumentKeyDown);
    }, SESSION_START_DELAY_MS);

    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", handleDocumentKeyDown);
      abortSession();
    };
  });

  const prompt: StoryPrompt = async (message) => {
    if (!message.inputs.length && !message.navs.length) {
      if (message.text) {
        messageBuffer.push(message);
      }

      promptControls = null;
      return { type: "continue" };
    }

    messageBuffer.push(message);
    messageGroups.push(messageBuffer);
    messageBuffer = [];

    return new Promise<PromptResult>((resolve) => {
      promptControls = { resolve };
    });
  };

  function resolveForm(form: HTMLFormElement, submitter?: HTMLElement | null) {
    if (promptControls) {
      const formData = new FormData(form, submitter);
      promptControls.resolve({ type: "continue", data: formData });
      promptControls = null;
    }
  }

  function resolveLastForm() {
    if (!lastFormRef) {
      return;
    }

    const lastScene = messageGroups[messageGroups.length - 1];
    if (lastScene.find((message) => message.navs.length !== 0)) {
      return;
    }

    resolveForm(lastFormRef);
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
      resolveForm(ev.currentTarget as HTMLFormElement, ev.submitter);
    }
  }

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
    {@const enabled = session !== null && i === messageGroups.length - 1}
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
