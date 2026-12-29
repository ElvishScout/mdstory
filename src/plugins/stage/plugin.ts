import type { HelperMap } from "../../core/adapter.js";
import type { Env } from "../../core/definitions.js";
import type { Plugin } from "../../core/plugin.js";
import type {
  PlayOptions,
  StoryGenerator,
  StorySession,
  StorySessionSavedData,
  StoryStep,
} from "../../core/session.js";
import type { Story } from "../../core/story.js";
import { useHelpers } from "./helpers.js";
import { StageManager } from "./manager.js";
import type { StageAdapter } from "./manager.js";

/** Options for playing a story with the stage plugin. */
export interface StagePlayOptions<E extends Env = Env> extends PlayOptions<E> {
  /** Host-owned stage adapter that carries out stage actions. */
  stageAdapter: StageAdapter;
}

/** The environment a story gets from the stage plugin. */
export interface StageEnv extends Env {
  stageManager: StageManager;
}

/** A play session whose play loop requires a stage adapter. */
export interface StageSession extends StorySession {
  play<E extends Env = Env>(options: StagePlayOptions<E>): StoryGenerator<StoryStep>;
}

/** A story with the stage plugin applied. */
export interface StageStory extends Story {
  session(savedData?: StorySessionSavedData): StageSession;
  play<E extends Env = Env>(options: StagePlayOptions<E>): StoryGenerator<StoryStep>;
}

function resolveAdapter(adapter: unknown): StageAdapter {
  if (
    typeof adapter !== "object" ||
    adapter === null ||
    typeof (adapter as StageAdapter).setBackground !== "function" ||
    typeof (adapter as StageAdapter).createSprite !== "function" ||
    typeof (adapter as StageAdapter).moveSprite !== "function" ||
    typeof (adapter as StageAdapter).deleteSprite !== "function"
  ) {
    throw new Error(
      "Stage plugin requires a host adapter implementing setBackground, createSprite, moveSprite and deleteSprite — pass it as the stageAdapter play option.",
    );
  }
  return adapter as StageAdapter;
}

/**
 * Adds procedural stage helpers to a story. The host provides a
 * {@link StageAdapter} through the `stageAdapter` play option; stage helpers
 * append actions to a per-play queue that the plugin executes sequentially
 * against the adapter. The adapter also receives lifecycle callbacks around
 * the play loop.
 */
export function stagePlugin(): Plugin<StageStory> {
  return {
    handle(story) {
      const oldSession = story.session;

      story.session = function (savedData) {
        const session = oldSession.call(story, savedData);
        const oldPlay = session.play;

        session.play = async function* <E extends Env = Env>(
          playOptions: PlayOptions<E>,
        ): StoryGenerator<StoryStep> {
          const adapter = resolveAdapter((playOptions as Partial<StagePlayOptions>).stageAdapter);
          const stageManager = new StageManager(session, adapter);

          const mergedOptions: PlayOptions = {
            ...playOptions,
            env: { ...playOptions.env, stageManager },
            helpers: {
              ...playOptions.helpers,
              ...useHelpers(),
            } as HelperMap,
          };

          const generator = oldPlay.call(session, mergedOptions);
          try {
            await stageManager.start();
            let iter = await generator.next();
            while (!iter.done) {
              stageManager.commitStep(iter.value.path);
              const decision = yield iter.value;
              await stageManager.abortPending();
              iter = await generator.next(decision);
            }
            stageManager.commitStep(null);
            await stageManager.flush();
            return iter.value;
          } finally {
            try {
              await generator.return();
            } finally {
              await stageManager.stop();
            }
          }
        };

        return session;
      };

      return story as StageStory;
    },
  };
}
