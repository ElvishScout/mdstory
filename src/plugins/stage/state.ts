import type { Asset } from "../../core/index.js";
import { isDangerousKey } from "../../utils/index.js";
import type { BackgroundOptions, SpriteMoveOptions, SpriteOptions, StageAction } from "./types.js";

export const sizeKeys = ["width", "height", "left", "top", "right", "bottom"] as const;
const transformKeys = [...sizeKeys, "transition", "duration"] as const;
const spriteKeys = [...transformKeys, "show"] as const;

export function isAsset(value: unknown): value is Asset {
  return typeof value === "object" && value !== null && typeof (value as Asset).url === "string";
}

export function spriteOptions(source: SpriteMoveOptions): SpriteMoveOptions {
  const options: SpriteMoveOptions = Object.fromEntries(
    spriteKeys
      .filter((key) => source[key] !== undefined)
      .map((key) => [key, source[key]]),
  );
  // An explicit reset must also mask a duration inherited from another layer.
  if (options.transition === "none") {
    options.duration = undefined;
  }
  return options;
}

// An asset creates a sprite, a move overrides inherited fields, and null masks a deletion.
type Patch = Partial<SpriteOptions> | null;

/** The only persisted stage state. Missing fields inherit, including a missing background. */
interface Layer {
  isolated?: boolean;
  background?: Asset | null;
  sprites?: Map<string, Patch>;
}

export interface StageScope {
  $stage?: Layer;
  $presets?: Record<string, StageAction[]>;
}

export type ReplayAction = Exclude<StageAction, { type: "stage" }>;

function renderSprite(
  name: string,
  before: SpriteOptions | undefined,
  after: SpriteOptions,
  out: ReplayAction[],
) {
  const { asset, show, ...transform } = after;
  if (!before?.show) {
    out.push({ type: "createSprite", name, options: { asset: { ...asset }, ...transform } });
  } else if (transformKeys.some((key) => before[key] !== after[key])) {
    out.push({ type: "moveSprite", name, options: transform });
  }
}

/** Resolved view of one active path. Only the sparse layers are used to build the next view. */
export class Stage {
  private owner?: StageScope;
  private background: Asset | null = null;
  private readonly sprites = new Map<string, SpriteOptions>();

  constructor(private readonly path: StageScope[] = []) {
    for (const scope of path) {
      const layer = scope.$stage;
      if (!layer) {
        continue;
      }
      this.owner = scope;
      if (layer.isolated) {
        this.background = null;
        this.sprites.clear();
      }
      if (layer.background === null || isAsset(layer.background)) {
        this.background = layer.background;
      }
      for (const [name, patch] of layer.sprites ?? []) {
        if (!isDangerousKey(name)) {
          this.updateSprite(name, patch);
        }
      }
    }
  }

  /** Creation changes stacking order. A move only overrides the supplied fields. */
  private updateSprite(name: string, patch: Patch) {
    const current = this.sprites.get(name);
    if (patch === null) {
      this.sprites.delete(name);
    } else if (isAsset(patch.asset)) {
      this.sprites.delete(name);
      this.sprites.set(name, { show: true, ...patch, asset: patch.asset });
    } else if (current) {
      this.sprites.set(name, { ...current, ...patch });
    }
    return this.sprites.get(name);
  }

  /** Rebuild on a path or layer change and emit only the visible differences. */
  enter(path: StageScope[], out: ReplayAction[], options?: BackgroundOptions): Stage {
    const stage = new Stage(path);
    if (stage.background?.url !== this.background?.url) {
      out.push({ type: "background", asset: stage.background && { ...stage.background }, options });
    }

    // The host appends created sprites. Keep the longest prefix already in stacking order.
    const visible = [...stage.sprites].filter(([, sprite]) => sprite.show);
    let kept = 0;
    for (const [name, sprite] of this.sprites) {
      if (!sprite.show) {
        continue;
      }
      const next = visible[kept];
      if (next && next[0] === name && next[1].asset.url === sprite.asset.url) {
        kept++;
      } else {
        out.push({ type: "deleteSprite", name });
      }
    }
    visible.forEach(([name, sprite], i) => {
      renderSprite(name, i < kept ? this.sprites.get(name) : undefined, sprite, out);
    });
    return stage;
  }

  /** Project one action into its layer before any host call is made. */
  apply(action: StageAction, out: ReplayAction[]): Stage {
    if (action.type === "wait") {
      out.push(action);
      return this;
    }
    if (action.type === "stage") {
      this.path[this.path.length - 1].$stage = action.isolated ? { isolated: true } : {};
      return this.enter(this.path, out);
    }

    // The implicit owner is always the story root, even for a deeply nested first action.
    const owner = this.owner ?? this.path[0];
    const layer = (owner.$stage ??= {});
    if (action.type === "background") {
      this.background = action.asset;
      layer.background = action.asset;
      out.push(structuredClone(action));
      return this;
    }
    const { name } = action;
    const previous = this.sprites.get(name);
    const replace = action.type === "createSprite";
    if (!replace && !previous) {
      return this;
    }

    const patches = (layer.sprites ??= new Map<string, Patch>());
    const patch = action.type === "deleteSprite" ? null : action.options;
    if (replace) {
      patches.delete(name);
    }
    patches.set(name, patch && { ...patches.get(name), ...patch });
    if (action.type === "moveSprite" && !previous?.show && action.options.show) {
      // Re-showing a lower sprite can require re-creating the sprites above it.
      return this.enter(this.path, out);
    }

    const next = this.updateSprite(name, patch);
    if (previous?.show && (replace || !next?.show)) {
      out.push({ type: "deleteSprite", name });
    }
    if (next?.show) {
      renderSprite(name, replace ? undefined : previous, next, out);
    }
    return this;
  }
}
