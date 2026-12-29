<script lang="ts">
  import { type Story, useInjected } from "../../../src";
  import { stagePlugin, type StagePlugin } from "../../../src/plugins/stage";
  import StoryPlayer from "./components/StoryPlayer.svelte";
  import { dataUrlToBlob } from "./lib/utils";

  let story: Story<[StagePlugin]> | undefined = $state();

  $effect(() => {
    const originalTitle = document.title;

    const assetUrls: string[] = [];

    useInjected().then(({ story: injected }) => {
      const injectedStory = injected.use(stagePlugin());

      for (const asset of Object.values(injectedStory.assets)) {
        if (asset.url.startsWith("data:")) {
          const objectUrl = URL.createObjectURL(dataUrlToBlob(asset.url));
          assetUrls.push(objectUrl);
          asset.url = objectUrl;
        }
      }

      document.title = injectedStory.title;
      story = injectedStory;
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
