<script lang="ts">
  import type { StoryStep } from "../../../../src";
  import "./FcInput.svelte";
  import { processHtml } from "../lib/utils";

  interface Props {
    step: StoryStep | null;
    awaiting: boolean;
    clickable: boolean;
    onsubmit: (form: HTMLFormElement | null, submitter?: HTMLElement | null) => void;
  }

  let { step, awaiting, clickable, onsubmit }: Props = $props();

  let formRef: HTMLFormElement | null = $state(null);

  /** Submits the section form as if the player clicked to advance. */
  export function submit() {
    onsubmit(formRef);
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
    onsubmit(ev.currentTarget as HTMLFormElement, ev.submitter);
  }
</script>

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
