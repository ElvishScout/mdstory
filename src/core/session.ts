import type { Env, JsonValue, Scope } from "./definitions.js";
import type { InputType } from "./adapter.js";
import type { Story } from "./story.js";
import type { RenderOptions, RenderResult } from "./renderer.js";
import type { HookParam } from "./section.js";
import { unwrap, wrap, type TemplateData } from "../utils/index.js";

/** Reason a play loop was aborted. */
export type StorySessionAbortReason = "restart" | "load";

/** Error thrown when a running play loop is aborted (e.g. on restart or load). */
export class StorySessionAbortError extends Error {
  /** Why the loop was aborted, if a reason was supplied. */
  reason?: StorySessionAbortReason;

  constructor(reason?: StorySessionAbortReason, message?: string) {
    super(message);
    this.name = "StorySessionAbortError";
    this.reason = reason;
  }
}

/** Mutable state of a play session. */
export interface StorySessionData {
  /**
   * Scope layers keyed by dot-separated section path. The root layer (`""`)
   * always exists; section layers appear once their section has been entered.
   */
  scopes: Record<string, Scope>;
  /** `null` = nowhere (session not started / finished); `""` = root; `"a.b"` = nested section. */
  currentPath: string | null;
}

/**
 * Serialized session data as returned by {@link StorySession.save}.
 * Safe to pass to `JSON.stringify` and to `Story.session()` / `StorySession`.
 */
export interface StorySessionSavedData extends StorySessionData {
  scopes: Record<string, Record<string, JsonValue>>;
}

/** Props passed to the prompt function for each rendered section. */
export interface PromptProps extends RenderResult {
  /** Path to the rendered section. */
  path: string[];
}

/** Navigation decision and submitted values, as explicit fields. */
export interface PromptData {
  /** Dot-separated destination path; `null` ends the story, omitted auto-advances. */
  target?: string | null;
  /** Submitted values by variable name. */
  inputs?: Scope;
}

/** Raw result data accepted from a prompt: explicit fields or form data. */
export type PromptResultData = PromptData | FormData;

/**
 * Normalised result returned by the prompt function after each render.
 */
export type PromptResult =
  | { type: "end" }
  | { type: "continue"; data?: PromptResultData }
  | { type: "abort"; reason?: StorySessionAbortReason };

/**
 * Callback invoked after each section render. Receives the rendered output and
 * extracted fields, and resolves with the user's navigation decision.
 */
export type StoryPrompt = (props: PromptProps) => Promise<PromptResult>;

/** Options for interactive playback. */
export interface PlayOptions extends RenderOptions {
  /**
   * Arbitrary host-provided objects made available to every section module
   * hook as {@link HookParam.env}. Defaults to an empty object.
   */
  env?: Env;
  /**
   * Log the current path and merged scope before each render.
   * Defaults to `window.MDSTORY.debug`; pass an explicit value to override it.
   */
  debug?: boolean;
}

/** Whether the injected `window.MDSTORY.debug` flag (from `mdstory build`) enables debug logging. */
function isInjectedDebug(): boolean {
  return (globalThis as { MDSTORY?: TemplateData }).MDSTORY?.debug === true;
}

function parseInput(type: InputType, text: string | null) {
  switch (type) {
    case "boolean": {
      return text === "on";
    }
    case "number": {
      return text ? Number(text) : null;
    }
    default: {
      return text;
    }
  }
}

function parseFormData(formData: FormData, { inputs }: Pick<RenderResult, "inputs">): PromptData {
  const rawTarget = formData.get("@target");
  const target = formData.has("@target") ? (typeof rawTarget === "string" && rawTarget ? rawTarget : null) : undefined;
  const parsedInputs = Object.fromEntries(
    inputs.map(({ name, type }) => {
      const value = formData.get(name);
      return [name, parseInput(type, typeof value === "string" ? value : null)];
    }),
  );
  return { target, inputs: parsedInputs };
}

const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

/** Length of the longest common prefix between two string arrays. */
function commonPrefixLength(a: string[], b: string[]): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) {
    n++;
  }
  return n;
}

/** Convert a path array to a dot-separated key. `[]` → `""`, `["a","b"]` → `"a.b"` */
function pathToKey(path: string[]): string {
  return path.join(".");
}

/** Convert a dot-separated key back to a path array. `""` → `[]`, `"a.b"` → `["a","b"]` */
function keyToPath(key: string): string[] {
  return key ? key.split(".") : [];
}

/** Parent path of `path`; `null` once the root itself has been left. */
function parentOf(path: string[]): string[] | null {
  return path.length > 0 ? path.slice(0, -1) : null;
}

/** Sections to leave and to enter in order to get from the current position to a target. */
interface TransitionPlan {
  /** Paths to leave, deepest first. */
  leaves: string[][];
  /** Paths to enter, shallowest first. */
  enters: string[][];
}

/**
 * Plans the section transitions between `current` and `target`.
 *
 * - `current === null` means "above the root": nothing is entered yet, or every section has been left.
 * - `target === null` means the story is ending: every open section is left, deepest first.
 * - Navigating to the section that is already occupied leaves and re-enters it,
 *   which resets that section's scope.
 *
 * Pure — it depends on the two paths only, so the play loop can re-plan after every prompt.
 */
function planTransition(current: string[] | null, target: string[] | null): TransitionPlan {
  const leaves: string[][] = [];
  const enters: string[][] = [];

  if (target === null) {
    for (let path = current; path !== null; path = parentOf(path)) {
      leaves.push(path);
    }
    return { leaves, enters };
  }

  // Layers shared by current and target stay entered; `current === null` shares nothing.
  let shared = current === null ? -1 : commonPrefixLength(current, target);
  // Target is the section already occupied: leave it so the re-entry resets its scope.
  if (current !== null && shared === current.length && current.length === target.length) {
    shared = current.length - 1;
  }

  if (current !== null) {
    for (let depth = current.length; depth > shared; depth--) {
      leaves.push(current.slice(0, depth));
    }
  }
  for (let depth = shared + 1; depth <= target.length; depth++) {
    enters.push(target.slice(0, depth));
  }
  return { leaves, enters };
}

/**
 * Layered view over the scope layers from the root down to one section.
 *
 * Reads cascade from the leaf layer upwards; writes go to the nearest layer
 * that already owns the key, or to the leaf layer when none does. The root
 * layer always exists, so a view is never empty and no write is ever dropped.
 */
class ScopeView {
  /** Path of the section this view belongs to (root is `[]`). */
  readonly path: string[];
  /** Layers from root to leaf. */
  private readonly layers: Scope[];
  private cachedProxy: Scope | null;

  constructor(path: string[], layers: Scope[]) {
    this.path = path;
    this.layers = layers;
    this.cachedProxy = null;
  }

  /** Index of the nearest layer (from leaf upward) that owns `key`, or -1. */
  private ownerIndex(key: string): number {
    for (let i = this.layers.length - 1; i >= 0; i--) {
      if (hasOwn(this.layers[i], key)) {
        return i;
      }
    }
    return -1;
  }

  /** The layer a write to `key` lands in: the nearest owner, or the leaf layer. */
  private writeLayer(key: string): Scope {
    const idx = this.ownerIndex(key);
    return this.layers[idx === -1 ? this.layers.length - 1 : idx];
  }

  get(key: string): unknown {
    const idx = this.ownerIndex(key);
    return idx !== -1 ? this.layers[idx][key] : undefined;
  }

  set(key: string, value: unknown): void {
    this.writeLayer(key)[key] = value;
  }

  has(key: string): boolean {
    return this.ownerIndex(key) !== -1;
  }

  delete(key: string): void {
    const idx = this.ownerIndex(key);
    if (idx !== -1) {
      delete this.layers[idx][key];
    }
  }

  /** Union of the keys of every layer. */
  keys(): string[] {
    const keys = new Set<string>();
    for (const layer of this.layers) {
      for (const key of Object.keys(layer)) {
        keys.add(key);
      }
    }
    return [...keys];
  }

  /** Flat merged object for Handlebars rendering (not a proxy). */
  flat(): Scope {
    const result: Scope = {};
    for (const layer of this.layers) {
      Object.assign(result, layer);
    }
    return result;
  }

  /**
   * Proxy exposing the layered scope to hooks: reads cascade upwards, writes
   * land in the nearest owning layer (or the leaf layer). Built once per view
   * so every hook of one section shares the same scope object.
   */
  proxy(): Scope {
    if (this.cachedProxy) {
      return this.cachedProxy;
    }
    const view = this;
    return (this.cachedProxy = new Proxy({} as Scope, {
      get(_target, prop) {
        return view.get(prop as string);
      },
      set(_target, prop, value) {
        view.set(prop as string, value);
        return true;
      },
      has(_target, prop) {
        return view.has(prop as string);
      },
      deleteProperty(_target, prop) {
        view.delete(prop as string);
        return true;
      },
      ownKeys() {
        return view.keys();
      },
      getOwnPropertyDescriptor(_target, prop) {
        if (!view.has(prop as string)) {
          return undefined;
        }
        return {
          configurable: true,
          enumerable: true,
          value: view.get(prop as string),
          writable: true,
        };
      },
    }));
  }
}

/**
 * Interactive play session for a {@link Story}.
 *
 * Holds the mutable playback state (scope layers + current position) and drives
 * the enter/render/prompt/leave loop. Create via `new StorySession(story)`,
 * `Story.session()`, or restore a saved session via {@link StorySession.fromSaved}.
 */
export class StorySession {
  /** The story being played. */
  story: Story;
  /** Mutable session state (scope layers and current position). */
  data: StorySessionData;
  /** Host-provided environment shared by all hooks during the current play loop (empty when idle; not saved). */
  env: Env;
  /** In-flight play loop promise, or `null` when no loop is running. */
  promise: Promise<void> | null;

  constructor(story: Story, data?: StorySessionData) {
    this.story = story;
    this.env = {};
    this.promise = null;
    this.data = data ?? { scopes: {}, currentPath: null };

    // Invariant: the root layer always exists, so a {@link ScopeView} is never
    // empty and hook writes can never be dropped. A fresh session seeds it from
    // the story metadata; a restored one keeps the saved layer.
    this.data.scopes[""] ??= data ? {} : { ...story.metadata.scope };
  }

  /** Creates a session restored from previously {@link StorySession.save saved} data. */
  static fromSaved(story: Story, savedData: StorySessionSavedData): StorySession {
    return new StorySession(story, unwrap(structuredClone(savedData)));
  }

  /** Builds the layered scope view for `path`: the root layer, then every existing section layer below it. */
  private scopeView(path: string[]): ScopeView {
    const layers: Scope[] = [this.data.scopes[""]];
    for (let depth = 1; depth <= path.length; depth++) {
      const layer = this.data.scopes[pathToKey(path.slice(0, depth))];
      if (layer) {
        layers.push(layer);
      }
    }
    return new ScopeView(path, layers);
  }

  /** Resolves a user-supplied target into a concrete path from root. */
  private resolveDestination(target: string | null | undefined, currentPath: string[]): string[] | null {
    if (target === null) {
      return null;
    }
    if (target === undefined) {
      // Fall through: find next section in tree
      const current = this.story.root.walk(currentPath);
      if (!current) {
        return null;
      }
      const next = current.findNextInTree();
      return next ? next.getPath() : null;
    }
    return this.story.resolveTarget(target, currentPath);
  }

  /**
   * Normalises a PromptResult into a concrete navigation decision.
   * Returns the destination path array, or `null` to end the story.
   *
   * Throws {@link StorySessionAbortError} when the prompt aborts; no `onLeave`
   * hook is fired for the sections that are still open.
   */
  private ingestPrompt(result: PromptResult, renderResult: RenderResult, view: ScopeView): string[] | null {
    if (result.type === "end") {
      return null;
    } else if (result.type === "abort") {
      throw new StorySessionAbortError(result.reason);
    }

    let data: PromptData;
    if (!result.data) {
      data = {};
    } else if (result.data instanceof FormData) {
      data = parseFormData(result.data, renderResult);
    } else {
      data = result.data;
    }

    // Normalize empty string target to null (equivalent to "end story")
    const target = data.target === "" ? null : data.target;

    // Apply inputs to the nearest owning scope layer
    if (data.inputs) {
      for (const [name, value] of Object.entries(data.inputs)) {
        view.set(name, value);
      }
    }

    return this.resolveDestination(target, view.path);
  }

  /**
   * Invokes a section module hook with the section's layered scope bound as
   * `this`, and the same scope plus the session env merged into its param.
   */
  private invokeHook<P extends HookParam, R>(
    view: ScopeView,
    hook: (this: Scope, param: P) => R,
    param: Omit<P, "env" | "scope">,
  ): R {
    const scope = view.proxy();
    // TypeScript can't verify the merged object against generic P, but `param`
    // already carries every other field of P, so the runtime shape is exact.
    return hook.call(scope, { ...param, scope, env: this.env } as P);
  }

  /**
   * Init a section: reset scope, data(), onEnter.  No render.
   * Called on every entry — whether first visit or re-visit.
   *
   * Returns the section's scope view, so the enter that follows renders and
   * ingests input through the very same layers.
   */
  private async initSection(path: string[]): Promise<ScopeView> {
    const pathKey = pathToKey(path);
    const section = this.story.root.walk(path);
    if (section && pathKey !== "") {
      // Reset scope for this section (skip root — initialized from metadata).
      // Replaces the layer, so the view has to be built after this.
      this.data.scopes[pathKey] = {};
    }

    const view = this.scopeView(path);
    if (!section) {
      return view;
    }

    if (section.module.data) {
      const result = await this.invokeHook(view, section.module.data, {});
      if (result) {
        Object.assign(this.data.scopes[pathKey], result);
      }
    }

    if (section.module.onEnter) {
      await this.invokeHook(view, section.module.onEnter, {});
    }

    return view;
  }

  /**
   * Render + prompt a section.  Returns the navigation result.
   * Does NOT fire onLeave — the play loop handles all leaving.
   */
  private async renderSection(view: ScopeView, prompt: StoryPrompt, options: PlayOptions): Promise<string[] | null> {
    const section = this.story.root.walk(view.path);
    if (!section) {
      return null;
    }

    const renderScope = view.flat();
    if (options.debug ?? isInjectedDebug()) {
      console.log("--- [debug] path:", pathToKey(view.path) || "(root)");
      console.log("--- [debug] scope:", JSON.stringify(renderScope, null, 2));
    }

    const renderResult = section.render({ ...this.story.assets, ...renderScope }, options);
    const promptResult = await prompt({ ...renderResult, path: view.path });
    return this.ingestPrompt(promptResult, renderResult, view);
  }

  /** Fire onLeave for a single section. */
  private async leaveSection(path: string[], targetPath: string[] | null): Promise<void> {
    const section = this.story.root.walk(path);
    if (section?.module.onLeave) {
      await this.invokeHook(this.scopeView(path), section.module.onLeave, {
        target: targetPath ? pathToKey(targetPath) : null,
      });
    }
  }

  /**
   * Main play loop — every iteration plans the transition from the current
   * position to the target, leaves what is in the way, then enters one section.
   *
   * Nothing is cleaned up when the loop ends abnormally: a prompt abort, a
   * throwing hook, a failing render or an unresolvable target all propagate
   * without firing the `onLeave` hooks of the sections that are still open,
   * and without rolling back the scope layers or the current position. Callers
   * that want a clean slate create a fresh session.
   */
  private async runLoop(prompt: StoryPrompt, options: PlayOptions): Promise<void> {
    this.env = options.env ?? {};
    // Resume from saved position: start at the parent of the recorded path so
    // the first iteration enters the saved section through normal enter logic.
    // `null` → enter root; `""` → enter root; `"a"` → enter "a" from root.
    const savedPath: string[] | null = this.data.currentPath !== null ? keyToPath(this.data.currentPath) : null;
    let currentPath: string[] | null = savedPath === null ? null : parentOf(savedPath);
    let targetPath: string[] | null = savedPath ?? [];
    // The first entry lands on the saved section: skip its init to preserve the saved scope.
    let resumePath: string[] | null = savedPath;

    while (true) {
      const plan = planTransition(currentPath, targetPath);
      if (!plan.leaves.length && !plan.enters.length) {
        // Nowhere to go — the story has ended and every section has been left.
        break;
      }

      // ── Leave: step back one section at a time, deepest first ──
      // Handles both cross-branch jumps and story ending (targetPath === null).
      for (const path of plan.leaves) {
        await this.leaveSection(path, targetPath);
        currentPath = parentOf(path);
      }

      // ── Enter: one section per iteration ──
      // The prompt decides the next target, so the rest of the plan is re-planned.
      const [nextPath] = plan.enters;
      if (!nextPath) {
        continue;
      }
      this.data.currentPath = pathToKey(nextPath);
      const view = resumePath !== null ? this.scopeView(nextPath) : await this.initSection(nextPath);
      resumePath = null;
      targetPath = await this.renderSection(view, prompt, options); // null → story end
      currentPath = nextPath;
    }
  }

  /**
   * Plays the story interactively.
   *
   * At most one play loop may be running at a time — re-entrant calls return
   * the in-flight promise rather than starting a second loop. This means if
   * the running loop is aborted (via {@link StorySessionAbortError}), any
   * waiter that joined mid-flight will also receive the abort rejection.
   * Callers that intend to restart should create a fresh session instead.
   *
   * The loop never cleans up after itself when it ends abnormally — no
   * `onLeave` hook is fired for the sections that are still open, and neither
   * the scope layers nor {@link StorySessionData.currentPath} are rolled back.
   */
  async play(prompt: StoryPrompt, options: PlayOptions): Promise<void> {
    if (this.promise) {
      return this.promise;
    }
    this.promise = this.runLoop(prompt, options).finally(() => {
      // The loop is over: hooks must not keep reaching the host environment.
      this.env = {};
      this.promise = null;
    });
    return this.promise;
  }

  /**
   * Saves session data to a JSON-safe object.
   *
   * The returned value can be passed directly to `JSON.stringify` and later
   * restored via `Story.session(savedData)` or the `StorySession` constructor.
   */
  save(): StorySessionSavedData {
    return structuredClone(wrap(this.data));
  }
}
