<script lang="ts">
  import { type Story, useInjected } from "../../../src";
  import StoryPlayer from "./components/StoryPlayer.svelte";
  import { dataUrlToBlob } from "./lib/utils";

  let story: Story | undefined = $state();

  $effect(() => {
    const originalTitle = document.title;

    const assetUrls: string[] = [];

    useInjected().then(({ story: s }) => {
      for (const asset of Object.values(s.assets)) {
        if (asset.url.startsWith("data:")) {
          const objectUrl = URL.createObjectURL(dataUrlToBlob(asset.url));
          assetUrls.push(objectUrl);
          asset.url = objectUrl;
        }
      }

      document.title = s.title;
      story = s;
    });

    return () => {
      document.title = originalTitle;
      for (const url of assetUrls) {
        URL.revokeObjectURL(url);
      }
    };
  });
</script>

{#if story}
  <StoryPlayer {story} />
{/if}
