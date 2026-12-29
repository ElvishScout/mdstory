import type { Env } from "../../core/definitions.js";
import type { Plugin } from "../../core/plugin.js";
import { useHelpers } from "./helpers.js";
import { StageManager } from "./manager.js";
import type { StageAdapter } from "./manager.js";

/** Extra `play()` options required by the stage plugin. */
export interface StagePlayOptions {
  /** Host-owned stage adapter that carries out stage actions. */
  stageAdapter: StageAdapter;
}

/** The environment a story gets from the stage plugin. */
export interface StageEnv extends Env {
  stageManager: StageManager;
}

/** Plugin type returned by {@link stagePlugin}. */
export type StagePlugin = Plugin<{
  playOptions: StagePlayOptions;
  env: StageEnv;
}>;

/**
 * Adds procedural stage helpers to a story. The host provides a
 * {@link StageAdapter} through the `stageAdapter` play option; stage helpers
 * append actions to a per-play queue that the plugin executes sequentially
 * against the adapter. The adapter also receives lifecycle callbacks around
 * the play loop.
 */
export function stagePlugin(): StagePlugin {
  return {
    handle(story) {
      const oldSession = story.session;

      story.session = function (savedData) {
        const session = oldSession.call(story, savedData);
        const oldPlay = session.play;

        session.play = async function* (playOptions) {
          const stageManager = new StageManager(session, playOptions.stageAdapter);

          const mergedOptions = {
            ...playOptions,
            env: { ...playOptions.env, stageManager },
            helpers: {
              ...playOptions.helpers,
              ...useHelpers(),
            },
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

      return story;
    },
  };
}
