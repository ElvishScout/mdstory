import type { StageAdapter } from "./types.js";
import type { ReplayAction } from "./state.js";

function wait(duration: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, duration);
    signal.addEventListener("abort", finish);
  });
}

/** Only dispatched actions affect cleanup. The projected snapshot may be ahead of a wait. */
export class Playback {
  private readonly visible = new Set<string>();
  private pending?: { controller: AbortController; done: Promise<void> };
  private failure?: { reason: unknown };
  private stopped = false;

  constructor(private readonly adapter: StageAdapter) {}

  private dispatch(action: Exclude<ReplayAction, { type: "wait" }>) {
    switch (action.type) {
      case "background":
        return this.adapter.setBackground?.(action.asset, action.options);
      case "createSprite":
        this.visible.add(action.name);
        return this.adapter.createSprite?.(action.name, action.options);
      case "moveSprite":
        return this.adapter.moveSprite?.(action.name, action.options);
      case "deleteSprite":
        this.visible.delete(action.name);
        return this.adapter.deleteSprite?.(action.name);
    }
  }

  /** Only waits block the queue. Report adapter failures at the next settle point. */
  start(actions: ReplayAction[]) {
    if (!actions.length || this.stopped) {
      return;
    }
    // A flush can append a path change while an earlier batch is still waiting.
    const controller = this.pending?.controller ?? new AbortController();
    const fail = (reason: unknown) => {
      this.failure ??= { reason };
      this.pending?.controller.abort();
    };
    const run = async () => {
      for (const action of actions) {
        if (this.stopped || this.failure) {
          break;
        }
        if (action.type === "wait") {
          if (!controller.signal.aborted && action.duration > 0) {
            await wait(action.duration, controller.signal);
          }
        } else {
          const result = this.dispatch(action);
          if (result) {
            void Promise.resolve(result).catch(fail);
          }
        }
      }
    };
    const done = this.pending ? this.pending.done.then(run) : run();
    this.pending = { controller, done: done.catch(fail) };
  }

  /** A page turn skips all waits. A stop also discards undispatched actions. */
  async settle(abort: boolean) {
    const pending = this.pending;
    if (pending) {
      if (abort) {
        pending.controller.abort();
      }
      await pending.done;
      if (this.pending === pending) {
        this.pending = undefined;
      }
      if (abort) {
        this.adapter.finishAnimations?.();
      }
    }
    if (this.failure && !this.stopped) {
      throw this.failure.reason;
    }
  }

  async stop() {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    await this.settle(true);
    for (const name of this.visible) {
      try {
        void Promise.resolve(this.adapter.deleteSprite?.(name)).catch(() => {});
      } catch {
        // Continue cleanup even if a host deletion fails synchronously.
      }
    }
    await this.adapter.stop?.();
  }
}
