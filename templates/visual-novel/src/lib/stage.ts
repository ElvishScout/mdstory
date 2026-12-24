import type { Asset, Scope, StorySession } from "../../../../src";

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

/** Whether two background snapshots point at the same visible asset. */
export function sameBackgroundAsset(a: Background | undefined, b: Background | undefined): boolean {
  return (a?.asset?.url ?? null) === (b?.asset?.url ?? null);
}

export interface Stage {
  background?: Background;
}

interface InternalStage extends Stage {
  $isolated?: boolean;
}

interface InternalScope extends Scope {
  $stage?: InternalStage;
  $presets?: Record<string, InternalStage>;
}

/** Names kept out of the plain-object preset namespace, including every Object.prototype member. */
const RESERVED_PRESET_NAMES: ReadonlySet<string> = new Set([
  ...Object.getOwnPropertyNames(Object.prototype),
  "prototype",
]);

function assertPresetName(name: string): void {
  if (RESERVED_PRESET_NAMES.has(name)) {
    throw new Error(`Preset name is reserved: ${name}`);
  }
}

export class StageManager {
  session: StorySession;
  currentPreset?: InternalStage;

  constructor(session: StorySession) {
    this.session = session;
  }

  private get currentLayer() {
    return (this.session.data.scopes[this.session.data.currentPath ?? ""] ??= {}) as InternalScope;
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
      const preset = (this.session.data.scopes[path] as InternalScope | undefined)?.$presets?.[name];
      if (preset) {
        return preset;
      }
    }
    return undefined;
  }

  preset(name: string, inner?: () => void) {
    assertPresetName(name);
    if (this.currentPreset) {
      throw new Error("Cannot define a preset inside another preset");
    }

    const preset = ((this.currentLayer.$presets ??= {})[name] ??= {}) as InternalStage;
    this.currentPreset = preset;
    try {
      inner?.();
    } finally {
      this.currentPreset = undefined;
    }
  }

  stage(options?: StageOptions) {
    const preset = options?.use !== undefined ? this.findPreset(options.use) : undefined;
    if (options?.use !== undefined && !preset) {
      throw new Error(`Unknown stage preset: ${options.use}`);
    }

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

  /**
   * Returns a detached snapshot of the stage at the current path, merging
   * stages from outer layers to inner ones. An isolated stage stops the walk
   * outward, so layers above it are ignored.
   */
  snapshot(): Stage {
    const stages: InternalStage[] = [];

    for (const path of this.scopePaths()) {
      const stage = (this.session.data.scopes[path] as InternalScope | undefined)?.$stage;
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
        if (key === "$isolated" || value === undefined) {
          continue;
        }
        if (value === null) {
          delete result[key];
        } else {
          result[key] = value;
        }
      }
    }
    return structuredClone(result) as Stage;
  }
}
