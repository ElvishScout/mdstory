interface TrackedAnimation {
  animation: Animation;
  element: HTMLElement;
  onFinish?: () => void;
  done: boolean;
}

/**
 * Tracks Web Animations started by a view so they can be finished together or
 * by the element they animate. An animation's callback runs exactly once,
 * whether it finished naturally or was finished early.
 */
export class AnimationTracker {
  private readonly entries = new Set<TrackedAnimation>();

  /** Starts an animation on `element` and tracks it until it finishes. */
  play(element: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions, onFinish?: () => void): void {
    const animation = element.animate(keyframes, options);
    const entry: TrackedAnimation = { animation, element, onFinish, done: false };
    this.entries.add(entry);
    animation.addEventListener("finish", () => this.complete(entry, false), { once: true });
  }

  /** Finishes all tracked animations running on `element`. */
  finishOn(element: HTMLElement | undefined): void {
    if (!element) {
      return;
    }
    for (const entry of [...this.entries]) {
      if (entry.element === element) {
        this.complete(entry, true);
      }
    }
  }

  /** Finishes every tracked animation, e.g. when the player turns the page. */
  finishAll(): void {
    for (const entry of [...this.entries]) {
      this.complete(entry, true);
    }
  }

  private complete(entry: TrackedAnimation, finish: boolean): void {
    if (entry.done) {
      return;
    }
    entry.done = true;
    this.entries.delete(entry);
    if (finish) {
      entry.animation.finish();
    }
    entry.onFinish?.();
  }
}
