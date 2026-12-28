import type { Story } from "./story.js";

/**
 * A plugin extends a story with host- or template-specific capabilities before
 * playback. `handle` receives the story, may augment it in place, and returns
 * the typed story view callers get from {@link Story.use}.
 */
export interface Plugin<TStory extends Story = Story> {
  handle: (story: Story) => TStory;
}
