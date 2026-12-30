import type { Asset, StorySession } from "../../core/index.js";
import { isDangerousKey } from "../../utils/index.js";
import { Playback } from "./replay.js";
import { Stage, spriteOptions, type ReplayAction, type StageScope } from "./state.js";
import type {
  BackgroundOptions,
  PresetOptions,
  SpriteMoveOptions,
  SpriteOptions,
  StageAction,
  StageAdapter,
  StageOptions,
} from "./types.js";

export type * from "./types.js";

const hasOwn = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);

function checkName(kind: string, name: string) {
  if (isDangerousKey(name)) {
    throw new Error(`${kind} name is reserved: ${name}`);
  }
}

interface Batch {
  path: StageScope[];
  actions: StageAction[];
}

/**
 * Collect helpers in render order. Commit after the session checkpoint, updating
 * only the affected scope layers. The adapter then replays the resolved actions
 * independently of the saved state.
 */
export class StageManager {
  private batches: Batch[] = [];
  private recording?: StageAction[];
  private stageView = new Stage();
  private readonly playback: Playback;
  private started = false;

  constructor(readonly session: StorySession<any>, readonly adapter: StageAdapter = {}) {
    this.playback = new Playback(adapter);
  }

  private get key() {
    return this.session.data.currentPath ?? "";
  }

  private scope(key: string): StageScope {
    checkName("Scope layer", key);
    const { scopes } = this.session.data;
    if (!hasOwn(scopes, key)) {
      scopes[key] = {};
    }
    return scopes[key];
  }

  private path(key: string | null): StageScope[] {
    if (key === null) {
      return [];
    }
    const parts = key ? key.split(".") : [];
    const keys = ["", ...parts.map((_, i) => parts.slice(0, i + 1).join("."))];
    return keys.map((key) => this.scope(key));
  }

  // Scope identity distinguishes a leave hook from a fresh visit to the same path.
  private batch(key: string | null): Batch {
    const last = this.batches[this.batches.length - 1];
    if (last && key !== null && last.path[last.path.length - 1] === this.scope(key)) {
      return last;
    }
    const batch = { path: this.path(key), actions: [] };
    this.batches.push(batch);
    return batch;
  }

  private enqueue(action: StageAction) {
    if ("name" in action) {
      checkName("Sprite", action.name);
    }
    const actions = this.recording ?? this.batch(this.key).actions;
    actions.push(action);
  }

  private resolvePreset(name: string): StageAction[] {
    checkName("Preset", name);
    for (const scope of this.path(this.key).reverse()) {
      const presets = scope.$presets;
      if (presets && hasOwn(presets, name)) {
        return structuredClone(presets[name]);
      }
    }
    throw new Error(`Unknown stage preset: ${name}`);
  }

  /**
   * Record a block in the current section. A repeated definition appends actions,
   * while `use` starts a fresh copy of the nearest matching preset.
   */
  preset(name: string, inner?: () => void, { use }: PresetOptions = {}): void {
    checkName("Preset", name);
    if (this.recording) {
      throw new Error("Cannot define a preset inside another preset");
    }
    if (use !== undefined && typeof use !== "string") {
      throw new Error("{{preset}} use must be a string");
    }
    const presets = (this.scope(this.key).$presets ??= {});
    if (use !== undefined) {
      presets[name] = this.resolvePreset(use);
    } else if (!hasOwn(presets, name)) {
      presets[name] = [];
    }
    this.recording = presets[name];
    try {
      inner?.();
    } finally {
      this.recording = undefined;
    }
  }

  /** Replace this section's layer, then apply its preset over any inherited state. */
  stage({ use, isolated }: StageOptions = {}): void {
    if (use !== undefined && typeof use !== "string") {
      throw new Error("{{stage}} use must be a string");
    }
    if (isolated !== undefined && typeof isolated !== "boolean") {
      throw new Error("{{stage}} isolated must be a boolean");
    }
    const preset = use === undefined ? [] : this.resolvePreset(use);
    this.enqueue({ type: "stage", isolated });
    for (const action of preset) {
      this.enqueue(action);
    }
  }

  /** Switch the background or explicitly clear it with null. */
  background(asset: Asset | null, { transition, duration }: BackgroundOptions = {}): void {
    const options = transition === undefined && duration === undefined ? undefined : { transition, duration };
    this.enqueue({ type: "background", asset: asset && { ...asset }, options });
  }

  /** Recreating a sprite moves it to the top of the stack. */
  createSprite(name: string, options: SpriteOptions): void {
    const sprite = { asset: { ...options.asset }, ...spriteOptions(options) };
    this.enqueue({ type: "createSprite", name, options: sprite });
  }

  /** Moves and visibility changes preserve the sprite's asset and stacking order. */
  moveSprite(name: string, options: SpriteMoveOptions): void {
    this.enqueue({ type: "moveSprite", name, options: spriteOptions(options) });
  }

  /** An inherited sprite stays deleted until this layer exits or replaces it. */
  deleteSprite(name: string): void {
    this.enqueue({ type: "deleteSprite", name });
  }

  /** Pause adapter replay for the specified number of milliseconds. */
  wait(duration: number): void {
    if (!Number.isFinite(duration) || duration < 0) {
      throw new Error("{{wait}} expects a non-negative number of milliseconds");
    }
    this.enqueue({ type: "wait", duration });
  }

  /** Restore saved layers before the core renders the resumed section. */
  async start(): Promise<void> {
    if (this.started) {
      return;
    }
    this.started = true;
    await this.adapter.start?.();
    const path = this.path(this.session.data.currentPath);
    const replay: ReplayAction[] = [];
    this.stageView = this.stageView.enter(path, replay, { transition: "none" });
    this.playback.start(replay);
    await this.playback.settle(false);
  }

  /** Project leave hooks and the newly rendered section before dispatching any effects. */
  commitStep(path: string[] | null): void {
    this.batch(path?.join(".") ?? null);
    const replay: ReplayAction[] = [];
    for (const batch of this.batches) {
      this.stageView = this.stageView.enter(batch.path, replay);
      for (const action of batch.actions) {
        this.stageView = this.stageView.apply(action, replay);
      }
    }
    this.batches = [];
    this.playback.start(replay);
  }

  /** Skip remaining waits and dispatch the rest before the next page. */
  abortPending(): Promise<void> {
    return this.playback.settle(true);
  }

  /** Commit standalone calls and let waits finish normally. */
  flush(): Promise<void> {
    if (this.batches.length) {
      this.commitStep(this.key ? this.key.split(".") : []);
    }
    return this.playback.settle(false);
  }

  /** Cancel replay, remove visible sprites, and notify the host. */
  stop(): Promise<void> {
    return this.playback.stop();
  }
}
