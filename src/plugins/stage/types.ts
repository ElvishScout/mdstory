import type { Asset, MaybePromise } from "../../core/index.js";

export type BackgroundTransition = "none" | "fade";

export interface BackgroundOptions {
  transition?: BackgroundTransition;
  duration?: number;
}

export type SpriteLength = number | string;
export type SpriteTransition = "none" | "translate";

/** Position, size and transition options of a sprite. */
export interface SpriteTransform {
  width?: SpriteLength;
  height?: SpriteLength;
  left?: SpriteLength;
  top?: SpriteLength;
  right?: SpriteLength;
  bottom?: SpriteLength;
  transition?: SpriteTransition;
  /** Duration of the `"translate"` transition in milliseconds. */
  duration?: number;
}

/** Updates applied by `{{move}}`: transform fields plus optional visibility. */
export interface SpriteMoveOptions extends SpriteTransform {
  show?: boolean;
}

/** Everything needed to create a sprite. */
export interface SpriteOptions extends SpriteMoveOptions {
  asset: Asset;
}

/**
 * The host side of the stage plugin. Every method is optional; missing methods
 * are skipped. The stage manager calls these methods in action order, but does
 * not await the promise they return (only `wait` pauses the replay).
 * Rejections are still surfaced as stage errors.
 */
export interface StageAdapter {
  /** Shows `asset` as the background, or clears it with `null`. */
  setBackground?(asset: Asset | null, options?: BackgroundOptions): MaybePromise<void>;
  /** Creates a named sprite. */
  createSprite?(name: string, options: SpriteOptions): MaybePromise<void>;
  /** Moves, resizes, restyles or updates a named sprite's resolved state. */
  moveSprite?(name: string, options: SpriteTransform): MaybePromise<void>;
  /** Removes a visible sprite from the host. */
  deleteSprite?(name: string): MaybePromise<void>;
  /** Called when pending stage actions are aborted so the host can finish its animations. */
  finishAnimations?(): void;
  /** Called when a play loop starts, before any stage action runs. */
  start?(): MaybePromise<void>;
  /** Called when a play loop has finished or been stopped, after pending work and sprites are cleaned up. */
  stop?(): MaybePromise<void>;
}

export type StageAction =
  | { type: "stage"; isolated?: boolean }
  | { type: "background"; asset: Asset | null; options?: BackgroundOptions }
  | { type: "createSprite"; name: string; options: SpriteOptions }
  | { type: "moveSprite"; name: string; options: SpriteMoveOptions }
  | { type: "deleteSprite"; name: string }
  | { type: "wait"; duration: number };

export interface PresetOptions {
  use?: string;
}

export interface StageOptions extends PresetOptions {
  isolated?: boolean;
}
