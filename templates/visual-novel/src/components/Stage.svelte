<script lang="ts">
  import type { Asset } from "../../../../src";
  import {
    type BackgroundOptions,
    type SpriteOptions,
    type SpriteTransform,
    type StageAdapter,
  } from "../../../../src/plugins/stage";
  import { AnimationTracker } from "../lib/animations";

  /** Default lengths of transitions the story did not give a duration for, in milliseconds. */
  const BACKGROUND_FADE_MS = 600;
  const SPRITE_TRANSITION_MS = 400;

  interface BackgroundLayer {
    id: number;
    asset: Asset;
    pending: boolean;
    duration: number;
  }

  /** The newest background; falls behind `previousBackground` while the old one fades out. */
  let currentBackground: BackgroundLayer | null = $state(null);
  /** The old background fading out on top, removed when its animation finishes. */
  let previousBackground: BackgroundLayer | null = $state(null);
  let currentBackgroundEl: HTMLImageElement | undefined = $state();
  let previousBackgroundEl: HTMLImageElement | undefined = $state();
  let nextBackgroundId = 0;

  const animations = new AnimationTracker();

  function fadeBackgroundElement(node: HTMLImageElement, duration: number, onComplete: () => void) {
    animations.play(
      node,
      [{ opacity: 1 }, { opacity: 0 }],
      { duration, easing: "linear", fill: "forwards" },
      onComplete,
    );
  }

  function fadePreviousBackground(duration: number) {
    const layer = previousBackground;
    const node = previousBackgroundEl;
    if (!layer) {
      return;
    }
    if (!node) {
      previousBackground = null;
      return;
    }
    fadeBackgroundElement(node, duration, () => {
      if (previousBackground === layer) {
        previousBackground = null;
      }
    });
  }

  function fadeCurrentBackground(duration: number) {
    const layer = currentBackground;
    const node = currentBackgroundEl;
    if (!layer) {
      return;
    }
    if (!node) {
      currentBackground = null;
      return;
    }
    fadeBackgroundElement(node, duration, () => {
      if (currentBackground === layer) {
        currentBackground = null;
      }
    });
  }

  /**
   * Shows `asset` as the background, replacing what is on screen.
   *
   * Without a transition, or with `"none"`, the switch is instant. A crossfade
   * places the new background underneath, fades the old background out over
   * `duration` milliseconds, then removes it. The old background stays fully
   * visible until the new image has loaded.
   */
  function setBackground(asset: Asset | null, options?: BackgroundOptions) {
    const { transition, duration = BACKGROUND_FADE_MS } = options ?? {};

    animations.finishOn(previousBackgroundEl);
    animations.finishOn(currentBackgroundEl);

    if (transition === undefined || transition === "none") {
      previousBackground = null;
      currentBackground = asset ? { id: ++nextBackgroundId, asset, pending: false, duration } : null;
      return;
    }

    if (!asset) {
      if (currentBackground?.pending) {
        currentBackground = null;
        fadePreviousBackground(duration);
        return;
      }
      fadeCurrentBackground(duration);
      return;
    }

    if (currentBackground?.pending) {
      currentBackground = {
        id: ++nextBackgroundId,
        asset,
        pending: previousBackground !== null,
        duration,
      };
      return;
    }

    previousBackground = currentBackground;
    currentBackground = {
      id: ++nextBackgroundId,
      asset,
      pending: previousBackground !== null,
      duration,
    };
  }

  /** The new background has loaded: fade out the old one and remove it. */
  function settleCurrentBackground(id: number) {
    if (!currentBackground || currentBackground.id !== id || !currentBackground.pending) {
      return;
    }
    currentBackground = { ...currentBackground, pending: false };
    fadePreviousBackground(currentBackground.duration);
  }

  const SPRITE_SIZE_KEYS = ["width", "height", "left", "top", "right", "bottom"] as const;

  /** One visible sprite, positioned and sized by its resolved transform. */
  interface SpriteLayer {
    name: string;
    asset: Asset;
    transform: SpriteTransform;
  }

  /** Sprites on screen, in creation order (later sprites on top). */
  let sprites: SpriteLayer[] = $state([]);
  const spriteElements = new Map<string, HTMLImageElement>();

  function trackSprite(node: HTMLImageElement, name: string) {
    spriteElements.set(name, node);
    return {
      destroy() {
        if (spriteElements.get(name) === node) {
          spriteElements.delete(name);
        }
      },
    };
  }

  function sanitizeTransform(transform: SpriteTransform): SpriteTransform {
    const result: SpriteTransform = {};
    for (const key of SPRITE_SIZE_KEYS) {
      const value = transform[key];
      if (value !== undefined) {
        result[key] = value;
      }
    }
    if (transform.transition !== undefined) {
      result.transition = transform.transition;
    }
    if (transform.duration !== undefined) {
      result.duration = transform.duration;
    }
    return result;
  }

  function cssValue(value: number | string): string {
    return typeof value === "number" ? `${value}px` : value;
  }

  function spriteStyle(sprite: SpriteTransform): string {
    const declarations: string[] = [];
    for (const key of SPRITE_SIZE_KEYS) {
      const value = sprite[key];
      if (value === undefined) {
        continue;
      }
      declarations.push(`${key}: ${cssValue(value)}`);
    }
    return declarations.join("; ");
  }

  function spriteKeyframes(from: SpriteTransform, to: SpriteTransform): Keyframe[] | null {
    const start: Keyframe = {};
    const end: Keyframe = {};
    let changed = false;
    for (const key of SPRITE_SIZE_KEYS) {
      const fromValue = from[key];
      const toValue = to[key];
      if (fromValue !== undefined && toValue !== undefined && fromValue !== toValue) {
        start[key] = cssValue(fromValue);
        end[key] = cssValue(toValue);
        changed = true;
      }
    }
    return changed ? [start, end] : null;
  }

  function finishSpriteAnimation(name: string) {
    animations.finishOn(spriteElements.get(name));
  }

  function createSprite(name: string, options: SpriteOptions) {
    finishSpriteAnimation(name);
    const transform = sanitizeTransform(options);
    const layer: SpriteLayer = { name, asset: options.asset, transform };
    sprites = [...sprites.filter((sprite) => sprite.name !== name), layer];
  }

  function moveSprite(name: string, options: SpriteTransform) {
    const existing = sprites.find((sprite) => sprite.name === name);
    if (!existing) {
      return;
    }
    const oldTransform = existing.transform;
    const transform = sanitizeTransform(options);
    const changed = SPRITE_SIZE_KEYS.some((key) => oldTransform[key] !== transform[key]);
    const duration = transform.duration ?? SPRITE_TRANSITION_MS;
    const node = spriteElements.get(name);

    animations.finishOn(node);
    sprites = sprites.map((sprite) => (sprite.name === name ? { ...sprite, transform } : sprite));

    if (transform.transition !== "translate" || duration <= 0 || !changed || !node) {
      return;
    }
    const keyframes = spriteKeyframes(oldTransform, transform);
    if (!keyframes) {
      return;
    }
    try {
      animations.play(node, keyframes, { duration, easing: "ease" });
    } catch {
      // Unsupported value interpolation: state is already at the target.
    }
  }

  function deleteSprite(name: string) {
    finishSpriteAnimation(name);
    sprites = sprites.filter((sprite) => sprite.name !== name);
  }

  /** The host adapter the stage plugin drives with procedural actions. */
  export function createAdapter(): StageAdapter {
    return {
      finishAnimations() {
        animations.finishAll();
      },
      start() {
        animations.finishAll();
        currentBackground = null;
        previousBackground = null;
        sprites = [];
      },
      setBackground,
      createSprite,
      moveSprite,
      deleteSprite,
    };
  }
</script>

{#if currentBackground}
  <img
    class="background absolute inset-0 h-full w-full object-cover"
    bind:this={currentBackgroundEl}
    src={currentBackground.asset.url}
    alt=""
    aria-hidden="true"
    draggable="false"
    onload={() => settleCurrentBackground(currentBackground!.id)}
    onerror={() => settleCurrentBackground(currentBackground!.id)}
  />
{/if}
{#if previousBackground}
  <img
    class="background absolute inset-0 h-full w-full object-cover"
    bind:this={previousBackgroundEl}
    src={previousBackground.asset.url}
    alt=""
    aria-hidden="true"
    draggable="false"
  />
{/if}
{#each sprites as sprite (sprite.name)}
  <img
    class="sprite"
    style={spriteStyle(sprite.transform)}
    use:trackSprite={sprite.name}
    src={sprite.asset.url}
    alt=""
    aria-hidden="true"
    draggable="false"
    data-sprite={sprite.name}
  />
{/each}
