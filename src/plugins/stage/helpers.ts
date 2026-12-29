import type { Asset, HelperMap } from "../../core/index.js";
import type { BackgroundTransition, SpriteOptions, SpriteTransition } from "./manager.js";
import type { StageEnv } from "./plugin.js";

function isAsset(value: unknown): value is Asset {
  return typeof value === "object" && value !== null && typeof (value as Asset).url === "string";
}

const SPRITE_SIZE_KEYS = ["width", "height", "left", "top", "right", "bottom"] as const;

export function useHelpers(): HelperMap<StageEnv> {
  return {
    preset({ args, options, children }, env) {
      const name = args[0];
      const use = options.use;
      if (typeof name !== "string") {
        throw new Error("{{preset}} expects a preset name");
      }
      if (use !== undefined && typeof use !== "string") {
        throw new Error("{{preset}} use must be a string");
      }
      env.stageManager.preset(
        name,
        () => {
          children?.();
        },
        { use },
      );
      return undefined;
    },
    stage({ options }, env) {
      const use = options.use;
      if (use !== undefined && typeof use !== "string") {
        throw new Error("{{stage}} use must be a string");
      }
      const isolated = options.isolated;
      if (isolated !== undefined && typeof isolated !== "boolean") {
        throw new Error("{{stage}} isolated must be a boolean");
      }
      env.stageManager.stage({ use, isolated });
      return undefined;
    },
    /**
     * Switches the page background to an asset; `null` clears it. Renders nothing.
     * `transition="fade"` crossfades from the background on screen; `"none"`, like
     * leaving it out, switches instantly. `duration` is the length of the fade in
     * milliseconds.
     */
    background({ args, options }, env) {
      const asset = args[0];
      if (asset !== null && !isAsset(asset)) {
        throw new Error("{{background}} expects an asset or null");
      }
      const transition = options.transition as BackgroundTransition | undefined;
      if (transition !== undefined && transition !== "none" && transition !== "fade") {
        throw new Error('{{background}} transition must be "none" or "fade"');
      }
      const duration = options.duration as number | undefined;
      if (duration !== undefined && (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0)) {
        throw new Error("{{background}} duration must be a positive number of milliseconds");
      }
      if (duration !== undefined && transition !== "fade") {
        throw new Error('{{background}} duration needs transition="fade"');
      }
      env.stageManager.background(asset, { transition, duration });
      return undefined;
    },
    /**
     * Places, updates, or hides a named sprite on the stage. Renders nothing.
     * The asset can be passed as the second positional argument or as the
     * `asset` option, or left empty with `null`.
     */
    sprite({ args, options }, env) {
      const name = args[0];
      if (typeof name !== "string") {
        throw new Error("{{sprite}} expects a sprite name");
      }

      const rawAsset = options.asset !== undefined ? options.asset : args[1];
      if (rawAsset !== undefined && rawAsset !== null && !isAsset(rawAsset)) {
        throw new Error("{{sprite}} expects an asset");
      }

      const sprite: SpriteOptions = {};
      if (rawAsset !== undefined) {
        sprite.asset = rawAsset as Asset | null;
      }
      for (const key of SPRITE_SIZE_KEYS) {
        const value = options[key];
        if (value === undefined) {
          continue;
        }
        if (typeof value === "number" ? !Number.isFinite(value) : typeof value !== "string") {
          throw new Error(`{{sprite}} ${key} must be a number or string`);
        }
        sprite[key] = value;
      }
      const transition = options.transition as SpriteTransition | undefined;
      if (transition !== undefined && transition !== "none" && transition !== "translate") {
        throw new Error('{{sprite}} transition must be "none" or "translate"');
      }
      if (transition !== undefined) {
        sprite.transition = transition;
      }
      const show = options.show;
      if (show !== undefined && typeof show !== "boolean") {
        throw new Error("{{sprite}} show must be a boolean");
      }
      if (show !== undefined) {
        sprite.show = show;
      }

      env.stageManager.sprite(name, sprite);
      return undefined;
    },
  };
}
