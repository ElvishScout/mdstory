import type { Asset, HelperMap } from "../../core/index.js";
import type {
  BackgroundOptions,
  BackgroundTransition,
  SpriteMoveOptions,
  SpriteOptions,
  SpriteTransform,
  SpriteTransition,
} from "./manager.js";
import type { StageEnv } from "./plugin.js";

function isAsset(value: unknown): value is Asset {
  return typeof value === "object" && value !== null && typeof (value as Asset).url === "string";
}

const SPRITE_SIZE_KEYS = ["width", "height", "left", "top", "right", "bottom"] as const;

function readTransform(options: Record<string, any>, helperName: string): SpriteTransform {
  const transform: SpriteTransform = {};
  for (const key of SPRITE_SIZE_KEYS) {
    const value = options[key];
    if (value === undefined) {
      continue;
    }
    if (typeof value === "number" ? !Number.isFinite(value) : typeof value !== "string") {
      throw new Error(`{{${helperName}}} ${key} must be a number or string`);
    }
    transform[key] = value;
  }
  const transition = options.transition as SpriteTransition | undefined;
  if (transition !== undefined && transition !== "none" && transition !== "translate") {
    throw new Error(`{{${helperName}}} transition must be "none" or "translate"`);
  }
  const duration = options.duration as number | undefined;
  if (duration !== undefined && (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0)) {
    throw new Error(`{{${helperName}}} duration must be a positive number of milliseconds`);
  }
  if (duration !== undefined && transition !== "translate") {
    throw new Error(`{{${helperName}}} duration needs transition="translate"`);
  }
  if (transition !== undefined) {
    transform.transition = transition;
  }
  if (duration !== undefined) {
    transform.duration = duration;
  }
  return transform;
}

function readShow(options: Record<string, any>, helperName: string): boolean | undefined {
  const show = options.show;
  if (show !== undefined && typeof show !== "boolean") {
    throw new Error(`{{${helperName}}} show must be a boolean`);
  }
  return show as boolean | undefined;
}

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
      if (options.isolated !== undefined) {
        throw new Error("{{stage}} isolated is no longer supported");
      }
      env.stageManager.stage(use === undefined ? undefined : { use });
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
      const bgOptions: BackgroundOptions = {};
      if (transition !== undefined) {
        bgOptions.transition = transition;
      }
      if (duration !== undefined) {
        bgOptions.duration = duration;
      }
      env.stageManager.background(asset, Object.keys(bgOptions).length > 0 ? bgOptions : undefined);
      return undefined;
    },
    /**
     * Creates a named sprite. The asset can be passed as the second positional
     * argument or as the `asset` option. Renders nothing.
     */
    sprite({ args, options }, env) {
      const name = args[0];
      if (typeof name !== "string") {
        throw new Error("{{sprite}} expects a sprite name");
      }

      const rawAsset = options.asset !== undefined ? options.asset : args[1];
      if (!isAsset(rawAsset)) {
        throw new Error("{{sprite}} expects an asset");
      }

      const sprite: SpriteOptions = { asset: rawAsset, ...readTransform(options, "sprite") };
      const show = readShow(options, "sprite");
      if (show !== undefined) {
        sprite.show = show;
      }
      env.stageManager.createSprite(name, sprite);
      return undefined;
    },
    /**
     * Moves, resizes, restyles or shows/hides an existing named sprite. Renders nothing.
     */
    move({ args, options }, env) {
      const name = args[0];
      if (typeof name !== "string") {
        throw new Error("{{move}} expects a sprite name");
      }
      const update: SpriteMoveOptions = { ...readTransform(options, "move") };
      const show = readShow(options, "move");
      if (show !== undefined) {
        update.show = show;
      }
      env.stageManager.moveSprite(name, update);
      return undefined;
    },
    /** Deletes a named sprite from the stage. Renders nothing. */
    delete({ args }, env) {
      const spriteName = args[0];
      if (typeof spriteName !== "string") {
        throw new Error("{{delete}} expects a sprite name");
      }
      env.stageManager.deleteSprite(spriteName);
      return undefined;
    },
    /**
     * Pauses the stage action queue for the given number of milliseconds. Does
     * not delay rendering of the current section or the next page turn.
     */
    wait({ args, options }, env) {
      const raw = args[0] !== undefined ? args[0] : options.duration;
      if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
        throw new Error("{{wait}} expects a non-negative number of milliseconds");
      }
      env.stageManager.wait(raw);
      return undefined;
    },
  };
}
