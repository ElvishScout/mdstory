import type { Asset } from "../../../../src";

/** How the background changes when it is replaced: instantly (`"none"`) or by crossfading (`"fade"`). */
export type BackgroundTransition = "none" | "fade";

/** Host services the visual novel player exposes to section hooks and helpers through `env`. */
export interface VisualNovelEnv {
  /**
   * Switches the page background to `asset`; `null` clears it. Without
   * `transition`, or with `"none"`, the switch is instant. `duration` is the
   * length of the transition in milliseconds.
   */
  background(asset: Asset | null, transition?: BackgroundTransition, duration?: number): void;
}
