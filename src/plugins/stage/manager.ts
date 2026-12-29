import type { Asset, Scope, StorySession } from "../../core/index.js";
import { isDangerousKey } from "../../utils/index.js";

const hasOwn = (obj: object, key: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(obj, key);

export interface PresetOptions {
  use?: string;
}

export interface StageOptions {
  use?: string;
  isolated?: boolean;
}

export type BackgroundTransition = "none" | "fade";

export interface BackgroundOptions {
  transition?: BackgroundTransition;
  duration?: number;
}

export interface Background extends BackgroundOptions {
  /** `null` clears the background inherited from outer layers. */
  asset: Asset | null;
}

export type SpriteTransition = "none" | "translate";

export interface SpriteOptions {
  asset?: Asset | null;
  width?: number | string;
  height?: number | string;
  left?: number | string;
  top?: number | string;
  right?: number | string;
  bottom?: number | string;
  transition?: SpriteTransition;
  show?: boolean;
}

export interface Sprite extends SpriteOptions {}

export interface Stage {
  background?: Background;
  sprites?: Record<string, Sprite>;
}

/** Whether two background snapshots point at the same visible asset. */
export function sameBackgroundAsset(a: Background | undefined, b: Background | undefined): boolean {
  return (a?.asset?.url ?? null) === (b?.asset?.url ?? null);
}

interface InternalStage extends Stage {
  $isolated?: boolean;
}

interface InternalScope extends Scope {
  $stage?: InternalStage;
  $presets?: Record<string, InternalStage>;
}

function assertPresetName(name: string): void {
  if (isDangerousKey(name)) {
    throw new Error(`Preset name is reserved: ${name}`);
  }
}

function assertSpriteName(name: string): void {
  if (isDangerousKey(name)) {
    throw new Error(`Sprite name is reserved: ${name}`);
  }
}

export class StageManager {
  session: StorySession;
  currentPreset?: InternalStage;

  constructor(session: StorySession) {
    this.session = session;
  }

  private get currentLayer() {
    const key = this.session.data.currentPath ?? "";
    if (isDangerousKey(key)) {
      throw new Error(`Scope layer name is reserved: ${key}`);
    }
    if (!hasOwn(this.session.data.scopes, key)) {
      this.session.data.scopes[key] = {};
    }
    return this.session.data.scopes[key] as InternalScope;
  }

  private get currentStage() {
    return this.currentPreset ?? (this.currentLayer.$stage ??= {});
  }

  /** Paths from the current layer up to and including the root. */
  private scopePaths(): string[] {
    const segments = this.session.data.currentPath ? this.session.data.currentPath.split(".") : [];
    const paths: string[] = [];
    for (let depth = segments.length; depth >= 0; depth--) {
      paths.push(segments.slice(0, depth).join("."));
    }
    return paths;
  }

  private findPreset(name: string): InternalStage | undefined {
    assertPresetName(name);
    for (const path of this.scopePaths()) {
      if (!hasOwn(this.session.data.scopes, path)) {
        continue;
      }
      const presets = (this.session.data.scopes[path] as InternalScope).$presets;
      if (presets && hasOwn(presets, name)) {
        return presets[name];
      }
    }
    return undefined;
  }

  private resolvePreset(name: string): InternalStage {
    const preset = this.findPreset(name);
    if (!preset) {
      throw new Error(`Unknown stage preset: ${name}`);
    }
    return preset;
  }

  preset(name: string, inner?: () => void, options?: PresetOptions) {
    assertPresetName(name);
    if (this.currentPreset) {
      throw new Error("Cannot define a preset inside another preset");
    }

    const base = options?.use !== undefined ? this.resolvePreset(options.use) : undefined;
    const presets = (this.currentLayer.$presets ??= {});
    let preset: InternalStage;
    if (base !== undefined) {
      preset = structuredClone(base);
      presets[name] = preset;
    } else {
      if (!hasOwn(presets, name)) {
        presets[name] = {};
      }
      preset = presets[name];
    }
    this.currentPreset = preset;
    try {
      inner?.();
    } finally {
      this.currentPreset = undefined;
    }
  }

  stage(options?: StageOptions) {
    const preset = options?.use !== undefined ? this.resolvePreset(options.use) : undefined;

    const layer = this.currentLayer;
    const stage = structuredClone(preset ?? {}) as InternalStage;
    if (options?.isolated) {
      stage.$isolated = true;
    } else {
      delete stage.$isolated;
    }
    layer.$stage = stage;
    return stage;
  }

  background(asset: Asset | null, options?: BackgroundOptions) {
    const background: Background = { asset };
    if (options?.transition !== undefined) {
      background.transition = options.transition;
    }
    if (options?.duration !== undefined) {
      background.duration = options.duration;
    }
    this.currentStage.background = background;
  }

  sprite(name: string, options?: SpriteOptions) {
    assertSpriteName(name);
    const stage = this.currentStage;
    const existing = stage.sprites && hasOwn(stage.sprites, name) ? stage.sprites[name] : undefined;
    (stage.sprites ??= {})[name] = { ...existing, ...options };
  }

  /**
   * Returns a detached snapshot of the stage at the current path, merging
   * stages from outer layers to inner ones. An isolated stage stops the walk
   * outward, so layers above it are ignored.
   */
  snapshot(): Stage {
    const stages: InternalStage[] = [];

    for (const path of this.scopePaths()) {
      if (!hasOwn(this.session.data.scopes, path)) {
        continue;
      }
      const stage = (this.session.data.scopes[path] as InternalScope).$stage;
      if (!stage) {
        continue;
      }
      stages.push(stage);
      if (stage.$isolated) {
        break;
      }
    }

    const result: Record<string, unknown> = {};
    for (let i = stages.length - 1; i >= 0; i--) {
      for (const [key, value] of Object.entries(stages[i])) {
        if (key === "$isolated" || isDangerousKey(key) || value === undefined) {
          continue;
        }
        if (key === "sprites") {
          if (typeof value !== "object" || value === null) {
            continue;
          }
          const merged = ((result.sprites as Record<string, Sprite> | undefined) ?? {}) as Record<string, Sprite>;
          for (const [name, sprite] of Object.entries(value as Record<string, Sprite>)) {
            if (isDangerousKey(name) || typeof sprite !== "object" || sprite === null) {
              continue;
            }
            const previous = hasOwn(merged, name) ? merged[name] : undefined;
            merged[name] = { ...previous, ...sprite };
          }
          result.sprites = merged;
          continue;
        }
        result[key] = value;
      }
    }
    return structuredClone(result) as Stage;
  }
}
