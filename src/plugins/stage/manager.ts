import type { Asset, MaybePromise, Scope, StorySession } from "../../core/index.js";
import { isDangerousKey } from "../../utils/index.js";

const hasOwn = (obj: object, key: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(obj, key);

export type BackgroundTransition = "none" | "fade";

export interface BackgroundOptions {
  transition?: BackgroundTransition;
  duration?: number;
}

export type SpriteLength = number | string;
export type SpriteTransition = "none" | "translate";

/** Position, size and transition options of a sprite. */
export interface SpriteTransform {
  width?: SpriteLength;
  height?: SpriteLength;
  left?: SpriteLength;
  top?: SpriteLength;
  right?: SpriteLength;
  bottom?: SpriteLength;
  transition?: SpriteTransition;
  /** Duration of the `"translate"` transition in milliseconds. */
  duration?: number;
}

/** Updates applied by `{{move}}`: transform fields plus optional visibility. */
export interface SpriteMoveOptions extends SpriteTransform {
  show?: boolean;
}

/** Everything needed to create a sprite. */
export interface SpriteOptions extends SpriteTransform {
  asset: Asset;
  show?: boolean;
}

/**
 * The host side of the stage plugin. Every method is optional; missing methods
 * are skipped. The stage manager calls these methods in action order, but does
 * not await the promise they return (only `wait` pauses the replay).
 * Rejections are still surfaced as stage errors.
 */
export interface StageAdapter {
  /** Shows `asset` as the background, or clears it with `null`. */
  setBackground?(asset: Asset | null, options?: BackgroundOptions): MaybePromise<void>;
  /** Creates a named sprite. */
  createSprite?(name: string, options: SpriteOptions): MaybePromise<void>;
  /** Moves, resizes, restyles or updates a named sprite's resolved state. */
  moveSprite?(name: string, options: SpriteTransform): MaybePromise<void>;
  /** Deletes a named sprite, including when it is hidden. */
  deleteSprite?(name: string): MaybePromise<void>;
  /** Called when pending stage actions are aborted so the host can finish its animations. */
  finishAnimations?(): void;
  /** Called when a play loop starts, before any stage action runs. */
  start?(): MaybePromise<void>;
  /** Called when a play loop has finished or been stopped, after pending work and sprites are cleaned up. */
  stop?(): MaybePromise<void>;
}

export type StageAction =
  | { type: "clearStage" }
  | { type: "background"; asset: Asset | null; options?: BackgroundOptions }
  | { type: "createSprite"; name: string; options: SpriteOptions }
  | { type: "moveSprite"; name: string; options: SpriteMoveOptions }
  | { type: "deleteSprite"; name: string }
  | { type: "wait"; duration: number };

export interface PresetOptions {
  use?: string;
}

export interface StageOptions {
  use?: string;
}

interface StoredSprite extends SpriteTransform {
  asset: Asset;
  show: boolean;
}

interface StoredStage {
  background: { asset: Asset | null };
  sprites: Record<string, StoredSprite>;
  /** Section that owns this stage; all its sprites are cleaned up when that section exits. */
  $owner?: string;
}

interface PendingAction {
  action: StageAction;
  ownerPath: string;
}

interface InternalScope extends Scope {
  $presets?: Record<string, StageAction[]>;
  $stage?: StoredStage;
}

const SPRITE_SIZE_KEYS = ["width", "height", "left", "top", "right", "bottom"] as const;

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

function extractTransform(source: SpriteTransform): SpriteTransform {
  const transform: SpriteTransform = {};
  for (const key of SPRITE_SIZE_KEYS) {
    const value = source[key];
    if (value !== undefined) {
      transform[key] = value;
    }
  }
  if (source.transition !== undefined) {
    transform.transition = source.transition;
  }
  if (source.duration !== undefined) {
    transform.duration = source.duration;
  }
  return transform;
}

function mergeTransform(base: SpriteTransform, update: SpriteMoveOptions): SpriteTransform {
  const next = { ...base };
  for (const key of SPRITE_SIZE_KEYS) {
    const value = update[key];
    if (value !== undefined) {
      next[key] = value;
    }
  }
  if (update.transition !== undefined) {
    next.transition = update.transition;
    if (update.transition !== "translate") {
      delete next.duration;
    }
  }
  if (update.duration !== undefined) {
    next.duration = update.duration;
  }
  return next;
}

function sameTransform(a: SpriteTransform, b: SpriteTransform): boolean {
  for (const key of SPRITE_SIZE_KEYS) {
    if (a[key] !== b[key]) {
      return false;
    }
  }
  return a.transition === b.transition && a.duration === b.duration;
}

function isStoredAsset(value: unknown): value is Asset {
  return typeof value === "object" && value !== null && typeof (value as Asset).url === "string";
}

function cloneStoredSprite(sprite: StoredSprite): StoredSprite {
  return { ...sprite, asset: { ...sprite.asset } };
}

function cloneStoredStage(stage: StoredStage): StoredStage {
  const sprites: Record<string, StoredSprite> = {};
  for (const [name, sprite] of Object.entries(stage.sprites)) {
    if (!isDangerousKey(name)) {
      sprites[name] = cloneStoredSprite(sprite);
    }
  }
  const copy: StoredStage = {
    background: { asset: stage.background.asset ? { ...stage.background.asset } : null },
    sprites,
  };
  if (stage.$owner !== undefined) {
    copy.$owner = stage.$owner;
  }
  return copy;
}

function emptyStage(): StoredStage {
  return { background: { asset: null }, sprites: {} };
}

function fromStoredStage(value: unknown): StoredStage | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const raw = value as Record<string, unknown>;
  const rawBackground = raw.background;
  let background: Asset | null = null;
  if (rawBackground && typeof rawBackground === "object") {
    const asset = (rawBackground as Record<string, unknown>).asset;
    if (isStoredAsset(asset)) {
      background = { ...asset };
    }
  }
  const sprites: Record<string, StoredSprite> = {};
  if (raw.sprites && typeof raw.sprites === "object") {
    for (const [name, entry] of Object.entries(raw.sprites as Record<string, unknown>)) {
      if (isDangerousKey(name) || !entry || typeof entry !== "object") {
        continue;
      }
      const stored = entry as Record<string, unknown>;
      if (!isStoredAsset(stored.asset)) {
        continue;
      }
      const sprite: StoredSprite = {
        asset: { ...stored.asset },
        show: stored.show !== false,
      };
      for (const key of SPRITE_SIZE_KEYS) {
        const field = stored[key];
        if (typeof field === "number" ? Number.isFinite(field) : typeof field === "string") {
          sprite[key] = field as SpriteLength;
        }
      }
      if (stored.transition === "none" || stored.transition === "translate") {
        sprite.transition = stored.transition;
      }
      if (typeof stored.duration === "number" && Number.isFinite(stored.duration) && stored.duration > 0) {
        sprite.duration = stored.duration;
      }
      sprites[name] = sprite;
    }
  }
  const stage: StoredStage = { background: { asset: background }, sprites };
  if (typeof raw.$owner === "string") {
    stage.$owner = raw.$owner;
  }
  return stage;
}

function adapterCreateOptions(sprite: StoredSprite): SpriteOptions {
  return { asset: { ...sprite.asset }, ...extractTransform(sprite) };
}

function cloneAction(action: StageAction): StageAction {
  switch (action.type) {
    case "clearStage":
      return { type: "clearStage" };
    case "background": {
      const copy: StageAction = { type: "background", asset: action.asset ? { ...action.asset } : null };
      if (action.options) {
        copy.options = { ...action.options };
      }
      return copy;
    }
    case "createSprite":
      return {
        type: "createSprite",
        name: action.name,
        options: {
          ...extractTransform(action.options),
          asset: { ...action.options.asset },
          ...(action.options.show !== undefined ? { show: action.options.show } : {}),
        },
      };
    case "moveSprite":
      return {
        type: "moveSprite",
        name: action.name,
        options: {
          ...extractTransform(action.options),
          ...(action.options.show !== undefined ? { show: action.options.show } : {}),
        },
      };
    case "deleteSprite":
      return { type: "deleteSprite", name: action.name };
    case "wait":
      return { type: "wait", duration: action.duration };
  }
}

function abortableWait(duration: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted || duration <= 0) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, duration);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function prefixKeys(pathKey: string): string[] {
  const keys = [""];
  if (!pathKey) {
    return keys;
  }
  const segments = pathKey.split(".");
  for (let depth = 1; depth <= segments.length; depth++) {
    keys.push(segments.slice(0, depth).join("."));
  }
  return keys;
}

function pathKeyOf(path: string[] | null): string | null {
  return path === null ? null : path.join(".");
}

/**
 * Simple procedural stage manager.
 *
 * 1. During a section render, stage helpers append to the step's action list.
 * 2. After the step is generated (and the session snapshot is saved), the
 *    manager projects the previous `$stage` state through the action list to
 *    the end of the section and stores it in `$stage` on the current scope
 *    layer. This projection does not touch the adapter.
 * 3. The manager then replays the action list against the adapter in order;
 *    replay never writes `$stage` or keeps any logical stage state. `wait`
 *    pauses replay with an AbortController and resolves on timeout or abort.
 */
export class StageManager {
  readonly session: StorySession<any>;
  readonly adapter: StageAdapter;

  private actions: PendingAction[] = [];
  private currentStepPathKey: string | null = null;
  private replayAbort: AbortController | null = null;
  private replayPromise: Promise<void> | null = null;
  private latestStage: StoredStage | null = null;
  private started = false;
  private stopped = false;

  constructor(session: StorySession<any>, adapter?: StageAdapter) {
    this.session = session;
    this.adapter = adapter ?? {};
  }

  private get currentLayer(): InternalScope {
    const key = this.session.data.currentPath ?? "";
    if (isDangerousKey(key)) {
      throw new Error(`Scope layer name is reserved: ${key}`);
    }
    if (!hasOwn(this.session.data.scopes, key)) {
      this.session.data.scopes[key] = {};
    }
    return this.session.data.scopes[key] as InternalScope;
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

  private findPreset(name: string): StageAction[] | undefined {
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

  private resolvePreset(name: string): StageAction[] {
    const preset = this.findPreset(name);
    if (!preset) {
      throw new Error(`Unknown stage preset: ${name}`);
    }
    return preset;
  }

  private enqueue(action: StageAction): void {
    if (this.recording !== undefined) {
      this.recording.push(action);
      return;
    }
    if (this.stopped) {
      return;
    }
    this.actions.push({
      action,
      ownerPath: this.session.data.currentPath ?? "",
    });
  }

  private recording: StageAction[] | undefined;

  /**
   * Defines or updates a preset in the current section's scope layer. The
   * block's stage helpers record actions instead of running them. With `use`,
   * the new preset starts as a copy of the base preset's action sequence.
   */
  preset(name: string, inner?: () => void, options?: PresetOptions): void {
    assertPresetName(name);
    if (this.recording !== undefined) {
      throw new Error("Cannot define a preset inside another preset");
    }

    const presets = (this.currentLayer.$presets ??= {});
    let actions: StageAction[];
    if (options?.use !== undefined) {
      actions = this.resolvePreset(options.use).map(cloneAction);
      presets[name] = actions;
    } else if (hasOwn(presets, name)) {
      actions = presets[name];
    } else {
      actions = [];
      presets[name] = actions;
    }

    this.recording = actions;
    try {
      inner?.();
    } finally {
      this.recording = undefined;
    }
  }

  /**
   * Starts a new stage by clearing the current one, then applies the named
   * preset's action sequence if `use` is given. Without `use`, the new stage
   * stays empty.
   */
  stage(options?: StageOptions): void {
    const name = options?.use;
    if (name !== undefined && typeof name !== "string") {
      throw new Error("{{stage}} use must be a string");
    }
    const preset = name !== undefined ? this.resolvePreset(name) : [];
    this.enqueue({ type: "clearStage" });
    for (const action of preset) {
      this.enqueue(cloneAction(action));
    }
  }

  /** Switches the background; `null` clears it. */
  background(asset: Asset | null, options?: BackgroundOptions): void {
    const clean: BackgroundOptions = {};
    if (options?.transition !== undefined) {
      clean.transition = options.transition;
    }
    if (options?.duration !== undefined) {
      clean.duration = options.duration;
    }
    const action: StageAction = { type: "background", asset };
    if (Object.keys(clean).length > 0) {
      action.options = clean;
    }
    this.enqueue(action);
  }

  /** Creates a named sprite owned by the current section. */
  createSprite(name: string, options: SpriteOptions): void {
    assertSpriteName(name);
    this.enqueue({
      type: "createSprite",
      name,
      options: {
        ...extractTransform(options),
        asset: { ...options.asset },
        ...(options.show !== undefined ? { show: options.show } : {}),
      },
    });
  }

  /** Moves, resizes, restyles or shows/hides an existing named sprite. */
  moveSprite(name: string, options: SpriteMoveOptions): void {
    assertSpriteName(name);
    this.enqueue({
      type: "moveSprite",
      name,
      options: {
        ...extractTransform(options),
        ...(options.show !== undefined ? { show: options.show } : {}),
      },
    });
  }

  /** Deletes a named sprite. */
  deleteSprite(name: string): void {
    assertSpriteName(name);
    this.enqueue({ type: "deleteSprite", name });
  }

  /** Pauses the replay for `duration` milliseconds. */
  wait(duration: number): void {
    if (typeof duration !== "number" || !Number.isFinite(duration) || duration < 0) {
      throw new Error("Wait duration must be a non-negative number of milliseconds");
    }
    this.enqueue({ type: "wait", duration });
  }

  /** Called once at the start of a play loop to initialize the adapter and restore any saved `$stage`. */
  async start(): Promise<void> {
    if (this.started) {
      return;
    }
    this.started = true;
    await this.adapter.start?.();

    const resumedKey = this.session.data.currentPath;
    if (resumedKey !== null) {
      let baseKey: string | null = null;
      let baseStage: StoredStage | null = null;
      for (const key of prefixKeys(resumedKey)) {
        const stored = fromStoredStage((this.session.data.scopes[key] as InternalScope | undefined)?.$stage);
        if (stored) {
          baseKey = key;
          baseStage = stored;
        }
      }
      if (baseStage && baseKey !== null) {
        this.currentStepPathKey = baseKey;
        this.latestStage = cloneStoredStage(baseStage);
        await this.applyStoredToAdapter(baseStage);
      }
    }
  }

  /**
   * Called after a step has been generated (the session snapshot is already
   * saved). Projects the previous `$stage` through this step's actions,
   * stores the result in `$stage`, then starts replaying the actions against
   * the adapter.
   */
  commitStep(path: string[] | null): void {
    const newKey = pathKeyOf(path);
    const oldKey = this.currentStepPathKey;
    const oldPrefixes = oldKey !== null ? prefixKeys(oldKey) : [];
    const newPrefixes = newKey !== null ? prefixKeys(newKey) : [];
    const newPrefixSet = new Set(newPrefixes);
    const ended = new Set(oldPrefixes.filter((key) => !newPrefixSet.has(key)));

    const previousStored =
      oldKey !== null ? fromStoredStage((this.session.data.scopes[oldKey] as InternalScope | undefined)?.$stage) : null;
    const state = previousStored ? cloneStoredStage(previousStored) : emptyStage();
    const pending = this.actions;
    this.actions = [];

    const endedActions = pending.filter((entry) => ended.has(entry.ownerPath));
    const otherActions = pending.filter((entry) => !ended.has(entry.ownerPath));
    const replay: StageAction[] = [];

    for (const entry of endedActions) {
      applyActionToState(state, entry.action, entry.ownerPath, replay);
    }

    if (oldKey !== null && ended.has(oldKey)) {
      this.writeStoredStage(oldKey, cloneStoredStage(state));
    }

    if (state.$owner !== undefined && ended.has(state.$owner)) {
      for (const [name, sprite] of Object.entries(state.sprites)) {
        if (sprite.show) {
          replay.push({ type: "deleteSprite", name });
        }
      }
      state.sprites = {};
      delete state.$owner;
    }

    for (const entry of otherActions) {
      applyActionToState(state, entry.action, entry.ownerPath, replay);
    }

    this.latestStage = cloneStoredStage(state);
    if (newKey !== null) {
      this.writeStoredStage(newKey, cloneStoredStage(state));
    }
    this.currentStepPathKey = newKey;

    this.startReplay(replay);
  }

  /** Aborts pending waits and waits until the remaining actions have been called. */
  async abortPending(): Promise<void> {
    const promise = this.replayPromise;
    const hadReplay = promise !== null || this.replayAbort !== null;
    this.replayAbort?.abort();
    try {
      if (promise) {
        await promise;
      }
    } finally {
      if (promise && this.replayPromise === promise) {
        this.replayPromise = null;
        this.replayAbort = null;
      }
      if (hadReplay) {
        this.adapter.finishAnimations?.();
      }
    }
  }

  /** Waits for the current replay to finish normally, including its waits. */
  private async waitForReplay(): Promise<void> {
    const promise = this.replayPromise;
    if (!promise) {
      return;
    }
    try {
      await promise;
    } finally {
      if (this.replayPromise === promise) {
        this.replayPromise = null;
        this.replayAbort = null;
      }
    }
  }

  /** Standalone helper: commits any actions collected outside the play wrapper and flushes replay. */
  async flush(): Promise<void> {
    if (this.actions.length > 0) {
      const current = this.session.data.currentPath;
      this.commitStep(current ? current.split(".") : []);
    }
    await this.waitForReplay();
  }

  /** Cancels replay and deletes remaining sprites, then notifies the adapter that playback stopped. */
  async stop(): Promise<void> {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.replayAbort?.abort();
    const promise = this.replayPromise;
    const hadReplay = promise !== null || this.replayAbort !== null;
    if (promise) {
      await promise.catch(() => {});
    }
    this.replayPromise = null;
    this.replayAbort = null;
    if (hadReplay) {
      this.adapter.finishAnimations?.();
    }
    this.deleteRemainingSprites();
    await this.adapter.stop?.();
  }

  private deleteRemainingSprites(): void {
    const stage = this.latestStage;
    if (!stage) {
      return;
    }
    for (const [name, sprite] of Object.entries(stage.sprites)) {
      if (!sprite.show) {
        continue;
      }
      try {
        const pending = this.adapter.deleteSprite?.(name);
        if (pending && typeof (pending as PromiseLike<void>).then === "function") {
          void Promise.resolve(pending).catch(() => {});
        }
      } catch {
        // Cleanup errors during stop are ignored; the adapter's stop hook still runs.
      }
    }
  }

  private writeStoredStage(pathKey: string, stage: StoredStage): void {
    if (isDangerousKey(pathKey)) {
      return;
    }
    if (!hasOwn(this.session.data.scopes, pathKey)) {
      this.session.data.scopes[pathKey] = {};
    }
    (this.session.data.scopes[pathKey] as InternalScope).$stage = stage;
  }

  private async applyStoredToAdapter(stage: StoredStage): Promise<void> {
    if (stage.background.asset) {
      await this.adapter.setBackground?.({ ...stage.background.asset }, { transition: "none" });
    }
    for (const [name, sprite] of Object.entries(stage.sprites)) {
      if (!sprite.show) {
        continue;
      }
      await this.adapter.createSprite?.(name, adapterCreateOptions(sprite));
    }
  }

  private startReplay(actions: StageAction[]): void {
    if (actions.length === 0 || this.stopped) {
      return;
    }
    const controller = new AbortController();
    this.replayAbort = controller;

    let failed = false;
    let resolveReplay!: () => void;
    let rejectReplay!: (reason?: unknown) => void;
    const promise = new Promise<void>((resolve, reject) => {
      resolveReplay = resolve;
      rejectReplay = reject;
    });
    // Errors are surfaced when abortReplay()/flushReplay() awaits this promise.
    void promise.catch(() => {});
    this.replayPromise = promise;

    const fail = (error: unknown) => {
      if (failed) {
        return;
      }
      failed = true;
      controller.abort();
      rejectReplay(error);
    };

    const run = async () => {
      for (const action of actions) {
        if (this.stopped || failed) {
          break;
        }
        if (action.type === "wait") {
          if (controller.signal.aborted) {
            continue;
          }
          await abortableWait(action.duration, controller.signal);
          if (this.stopped || failed) {
            break;
          }
          continue;
        }
        try {
          const pending = this.dispatchReplay(action);
          if (pending && typeof (pending as PromiseLike<void>).then === "function") {
            void Promise.resolve(pending).catch(fail);
          }
        } catch (error) {
          fail(error);
          break;
        }
      }
      await Promise.resolve();
      if (!failed) {
        resolveReplay();
      }
    };

    void run().catch(fail);
  }

  private dispatchReplay(action: Exclude<StageAction, { type: "wait" }>): MaybePromise<void> | undefined {
    switch (action.type) {
      case "clearStage":
        return;
      case "background":
        return this.adapter.setBackground?.(action.asset, action.options);
      case "createSprite":
        return this.adapter.createSprite?.(action.name, {
          asset: { ...action.options.asset },
          ...extractTransform(action.options),
        });
      case "moveSprite":
        return this.adapter.moveSprite?.(action.name, extractTransform(action.options));
      case "deleteSprite":
        return this.adapter.deleteSprite?.(action.name);
    }
  }
}

/** Applies one helper action to the projected `$stage` state and appends resolved adapter commands. */
function ensureStageOwner(state: StoredStage, ownerPath: string): void {
  if (state.$owner === undefined) {
    state.$owner = ownerPath;
  }
}

function applyActionToState(
  state: StoredStage,
  action: StageAction,
  ownerPath: string,
  replay: StageAction[],
): void {
  switch (action.type) {
    case "clearStage": {
      if (state.background.asset) {
        replay.push({ type: "background", asset: null });
      }
      state.background = { asset: null };
      for (const [name, sprite] of Object.entries(state.sprites)) {
        if (sprite.show) {
          replay.push({ type: "deleteSprite", name });
        }
      }
      state.sprites = {};
      state.$owner = ownerPath;
      return;
    }
    case "background":
      ensureStageOwner(state, ownerPath);
      state.background = { asset: action.asset ? { ...action.asset } : null };
      replay.push(cloneAction(action));
      return;
    case "createSprite": {
      ensureStageOwner(state, ownerPath);
      const existing = state.sprites[action.name];
      if (existing?.show) {
        replay.push({ type: "deleteSprite", name: action.name });
      }
      const show = action.options.show ?? true;
      const sprite: StoredSprite = {
        asset: { ...action.options.asset },
        show,
        ...extractTransform(action.options),
      };
      delete state.sprites[action.name];
      state.sprites[action.name] = sprite;
      if (show) {
        replay.push({
          type: "createSprite",
          name: action.name,
          options: adapterCreateOptions(sprite),
        });
      }
      return;
    }
    case "moveSprite": {
      const existing = state.sprites[action.name];
      if (!existing) {
        return;
      }
      ensureStageOwner(state, ownerPath);
      const oldShow = existing.show;
      const oldTransform = extractTransform(existing);
      const nextTransform = mergeTransform(oldTransform, action.options);
      const nextShow = action.options.show ?? oldShow;
      const next: StoredSprite = {
        asset: existing.asset,
        show: nextShow,
        ...nextTransform,
      };
      state.sprites[action.name] = next;

      if (oldShow && nextShow) {
        if (!sameTransform(oldTransform, nextTransform)) {
          replay.push({ type: "moveSprite", name: action.name, options: { ...nextTransform } });
        }
      } else if (oldShow && !nextShow) {
        replay.push({ type: "deleteSprite", name: action.name });
      } else if (!oldShow && nextShow) {
        replay.push({
          type: "createSprite",
          name: action.name,
          options: adapterCreateOptions(next),
        });
      }
      return;
    }
    case "deleteSprite": {
      const existing = state.sprites[action.name];
      if (!existing) {
        return;
      }
      if (existing.show) {
        replay.push({ type: "deleteSprite", name: action.name });
      }
      delete state.sprites[action.name];
      return;
    }
    case "wait":
      replay.push({ type: "wait", duration: action.duration });
      return;
  }
}
