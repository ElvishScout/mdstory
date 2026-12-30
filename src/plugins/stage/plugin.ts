import type { Env, Plugin } from "../../core/index.js";
import { helpers } from "./helpers.js";
import { StageManager, type StageAdapter } from "./manager.js";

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
 * Give each play loop its own manager. Let the core save the render checkpoint
 * before committing a step. Finish any interrupted replay before resuming the
 * generator so that leave hooks run against the final state of the previous step.
 */
export function stagePlugin(): StagePlugin {
  return {
    handle(story) {
      const createSession = story.session;
      story.session = function (savedData) {
        const session = createSession.call(story, savedData);
        const play = session.play;
        session.play = async function* (options) {
          const stageManager = new StageManager(session, options.stageAdapter);
          const generator = play.call(session, {
            ...options,
            env: { ...options.env, stageManager },
            helpers: { ...options.helpers, ...helpers },
          });
          try {
            await stageManager.start();
            let step = await generator.next();
            while (!step.done) {
              stageManager.commitStep(step.value.path);
              const decision = yield step.value;
              await stageManager.abortPending();
              step = await generator.next(decision);
            }
            stageManager.commitStep(null);
            await stageManager.flush();
            return step.value;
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
