<script lang="ts">
  import { type Story, fromParsed } from "../../../src";
  import { parseKeyValuePairs } from "../../../src/utils";
  import StoryPlayer from "./components/StoryPlayer.svelte";
  import { dataUrlToBlob } from "./lib/utils";
  import type { TemplateOptions } from "./types";

  import placeholderStory from "virtual:placeholder-story";

  let story: Story | undefined = $state();
  let options: TemplateOptions | undefined = $state();
  let debug: boolean = $state(false);
  let headerVisible: boolean = $state(true);
  let playerRef: StoryPlayer | null = $state(null);
  let loadInputRef: HTMLInputElement | null = $state(null);

  let lastScrollY = 0;

  $effect(() => {
    const originalTitle = document.title;
    const searchParams = new URLSearchParams(location.search);

    // 由 mdstory build 注入；模板 dev 模式下不存在，回退到默认值与 placeholder.md
    const data = window.MDSTORY;
    const templateOptions: Record<string, unknown> = data?.options ?? {};
    options = parseKeyValuePairs(searchParams.entries(), structuredClone(templateOptions));
    debug = data?.debug ?? false;

    const parsedStory = structuredClone(data?.parsedStory ?? placeholderStory);

    const assetUrls: string[] = [];
    for (const asset of Object.values(parsedStory.metadata.assets ?? {})) {
      if (asset.url.startsWith("data:")) {
        const objectUrl = URL.createObjectURL(dataUrlToBlob(asset.url));
        assetUrls.push(objectUrl);
        asset.url = objectUrl;
      }
    }

    fromParsed(parsedStory).then((s) => {
      document.title = s.title;
      story = s;
    });

    window.addEventListener("scroll", handleWindowScroll);

    return () => {
      document.title = originalTitle;
      for (const url of assetUrls) {
        URL.revokeObjectURL(url);
      }
      window.removeEventListener("scroll", handleWindowScroll);
    };
  });

  function handleWindowScroll() {
    const scrollY = window.scrollY;
    const offsetY = scrollY - lastScrollY;
    lastScrollY = scrollY;

    if (offsetY < 0 || scrollY < 8) {
      headerVisible = true;
    } else {
      headerVisible = false;
    }
  }

  function handleSaveClick() {
    const saved = playerRef?.save();
    if (!saved) {
      return;
    }

    const blob = new Blob([JSON.stringify(saved, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${story?.title ?? "save"}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function handleLoadClick() {
    loadInputRef?.click();
  }

  function handleLoadFileChange(ev: Event) {
    const input = ev.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) {
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result));
        playerRef?.load(data);
      } catch {
        // Ignore invalid save files
      }
    };
    reader.readAsText(file);
  }
</script>

<div class="relative min-h-screen pb-[33vh] flex flex-col *:grow">
  {#if story}
    <div class="px-2 sm:px-12">
      <StoryPlayer {story} {options} {debug} bind:this={playerRef} />
    </div>
    {#if options?.showHeader}
      <div
        class="fixed flex px-4 sm:px-14 py-2 left-0 right-0 top-0 bg-white border-b-2 border-zinc-300 z-20 transition-transform
          {!headerVisible ? '-translate-y-full' : ''}"
      >
        <p class="text-xl mr-auto text-nowrap overflow-hidden text-ellipsis">{story.title}</p>
        <button
          class="ml-4 text-lg text-indigo-600 hover:text-indigo-500 active:text-indigo-400 underline cursor-pointer"
          onclick={handleSaveClick}
        >
          Save
        </button>
        <button
          class="ml-4 text-lg text-indigo-600 hover:text-indigo-500 active:text-indigo-400 underline cursor-pointer"
          onclick={handleLoadClick}
        >
          Load
        </button>
        <input
          bind:this={loadInputRef}
          class="hidden"
          type="file"
          accept=".json,application/json"
          onchange={handleLoadFileChange}
        />
      </div>
    {/if}
  {/if}
</div>
