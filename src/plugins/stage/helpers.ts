import type { HelperMap } from "../../core/index.js";
import type { StageEnv } from "./plugin.js";
import { isAsset, sizeKeys } from "./state.js";

type Options = Record<string, unknown>;

function spriteName(name: unknown, helper: string): string {
  if (typeof name !== "string") {
    throw new Error(`{{${helper}}} expects a sprite name`);
  }
  return name;
}

function checkTransition({ transition, duration }: Options, helper: string, effect: "fade" | "translate") {
  if (transition !== undefined && transition !== "none" && transition !== effect) {
    throw new Error(`{{${helper}}} transition must be "none" or "${effect}"`);
  }
  if (duration === undefined) {
    return;
  }
  if (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) {
    throw new Error(`{{${helper}}} duration must be a positive number of milliseconds`);
  }
  if (transition !== effect) {
    throw new Error(`{{${helper}}} duration needs transition="${effect}"`);
  }
}

function checkSprite(options: Options, helper: string) {
  for (const key of sizeKeys) {
    const value = options[key];
    if (value !== undefined && typeof value !== "string" && !Number.isFinite(value)) {
      throw new Error(`{{${helper}}} ${key} must be a number or string`);
    }
  }
  checkTransition(options, helper, "translate");
  if (options.show !== undefined && typeof options.show !== "boolean") {
    throw new Error(`{{${helper}}} show must be a boolean`);
  }
}

export const helpers: HelperMap<StageEnv> = {
  /** Record the block's actions without rendering its contents. */
  preset({ args: [name], options, children }, { stageManager }) {
    if (typeof name !== "string") {
      throw new Error("{{preset}} expects a preset name");
    }
    stageManager.preset(name, children, options);
    return undefined;
  },
  stage({ options }, { stageManager }) {
    stageManager.stage(options);
    return undefined;
  },
  /**
   * A null asset clears the background. Fade crossfades from the image on screen
   * for the given duration in milliseconds. Other changes are immediate.
   */
  background({ args: [asset], options }, { stageManager }) {
    if (asset !== null && !isAsset(asset)) {
      throw new Error("{{background}} expects an asset or null");
    }
    checkTransition(options, "background", "fade");
    stageManager.background(asset, options);
    return undefined;
  },
  /** The named asset option takes precedence over the second positional argument. */
  sprite({ args: [name, positional], options }, { stageManager }) {
    const { asset = positional } = options;
    if (!isAsset(asset)) {
      throw new Error("{{sprite}} expects an asset");
    }
    checkSprite(options, "sprite");
    stageManager.createSprite(spriteName(name, "sprite"), { ...options, asset });
    return undefined;
  },
  /** Update only the supplied transform and visibility fields of an existing sprite. */
  move({ args: [name], options }, { stageManager }) {
    checkSprite(options, "move");
    stageManager.moveSprite(spriteName(name, "move"), options);
    return undefined;
  },
  /** Delete a named sprite, including any state retained while hidden. */
  delete({ args: [name] }, { stageManager }) {
    stageManager.deleteSprite(spriteName(name, "delete"));
    return undefined;
  },
  /** Pause replay in milliseconds. Rendering and page turns stay responsive. */
  wait({ options, args: [duration = options.duration] }, { stageManager }) {
    stageManager.wait(duration);
    return undefined;
  },
};
