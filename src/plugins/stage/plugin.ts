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
import type { Stage } from "./manager.js";

/** The environment a story gets from the stage plugin. */
export type StageEnv = {
  stageManager: StageManager;
};

/** A yielded story step with the current stage snapshot attached. */
export interface StageStep extends StoryStep {
  /** Merged stage snapshot at the section being shown. */
  stage: Stage;
}

/** The value returned when a play generator with the stage plugin ends. */
export interface StageResult {
  /** Merged stage snapshot after the last `onLeave` hooks ran. */
  stage: Stage;
}

/** A play session extended by the stage plugin. */
export interface StageSession extends StorySession {
  /**
   * Plays with the stage helpers and env injected. Yields steps carrying the
   * current stage snapshot, and returns the final result carrying the stage
   * snapshot once the whole section tree has been left.
   */
  play<E extends Env = Env>(options: PlayOptions<E>): StoryGenerator<StageStep, StageResult>;
}

/** A story extended by the stage plugin. */
export interface StageStory extends Story {
  session(savedData?: StorySessionSavedData): StageSession;
  play<E extends Env = Env>(options: PlayOptions<E>): StoryGenerator<StageStep, StageResult>;
}

/**
 * Adds stage presets and backgrounds to a story. Play loops get a
 * {@link StageManager} injected into `env.stageManager`, stage helpers are
 * registered, and every yielded step carries a `stage` snapshot. The play
 * generator returns an object carrying the final stage snapshot, taken after
 * the last `onLeave` hooks ran.
 */
export function stagePlugin(): Plugin<StageStory> {
  return {
    handle(story) {
      const oldSession = story.session;

      story.session = function (savedData?: StorySessionSavedData): StageSession {
        const session = oldSession.call(story, savedData);
        const oldPlay: (options: PlayOptions) => StoryGenerator<StoryStep> = session.play;
        const stageSession = session as StageSession;

        stageSession.play = async function* <E extends Env = Env>(
          playOptions: PlayOptions<E>,
        ): StoryGenerator<StageStep, StageResult> {
          const stageManager = new StageManager(session);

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
            let iter = await generator.next();
            while (!iter.done) {
              const step: StageStep = { ...iter.value, stage: stageManager.snapshot() };
              const decision = yield step;
              iter = await generator.next(decision);
            }
            const ret = typeof iter.value === "object" && iter.value !== null ? iter.value : {};
            return { ...ret, stage: stageManager.snapshot() };
          } finally {
            await generator.return();
          }
        };

        return stageSession;
      };

      return story as StageStory;
    },
  };
}
