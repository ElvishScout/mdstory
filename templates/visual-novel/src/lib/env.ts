import type { Asset } from "../../../../src";

/** How the background changes when it is replaced: instantly (`"none"`) or by crossfading (`"fade"`). */
export type BackgroundTransition = "none" | "fade";

export interface BackgroundOptions {
  transition?: BackgroundTransition;
  duration?: number;
}

/** Host services the visual novel player exposes to section hooks and helpers through `env`. */
export interface VisualNovelEnv {
  /**
   * Switches the page background to `asset`; `null` clears it. Without
   * `transition`, or with `"none"`, the switch is instant. `duration` is the
   * length of the transition in milliseconds.
   */
  background(asset: Asset | null, options?: BackgroundOptions): void;
}
