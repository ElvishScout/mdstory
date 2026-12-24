import type { StageManager } from "./stage";

/** Host services the visual novel player exposes to section hooks and helpers through `env`. */
export interface VisualNovelEnv {
  stageManager: StageManager;
}
