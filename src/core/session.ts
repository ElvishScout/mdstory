import type { Env, JsonValue, Scope } from "./definitions.js";
import type { HelperMap, InputType } from "./adapter.js";
import type { Plugin, StoryPlayGenerator, StoryPlayOptions, StoryPluginEnv } from "./plugin.js";
import type { Story } from "./story.js";
import type { RenderOptions, RenderResult } from "./renderer.js";
import type { HookParam } from "./section.js";
import { isDangerousKey, unwrap, wrap, type TemplateData } from "../utils/index.js";

/** Runtime state of the session's play loop. */
export type StorySessionState = "idle" | "playing" | "finished";

/** Mutable scope layers and position of a play session. */
export interface StorySessionData {
  /**
   * Scope layers keyed by dot-separated section path. The root layer (`""`)
   * always exists; section layers appear once their section has been entered.
   */
  scopes: Record<string, Scope>;
  /** `null` = nowhere (session not started / finished); `""` = root; `"a.b"` = nested section. */
  currentPath: string | null;
  /** Full path of the selected descendant while rendering an intermediate section. */
  pendingTarget?: string;
}

/**
 * Serialized session data as returned by {@link StorySession.save}.
 * Pass it to `Story.session()` or `StorySession.fromSaved()` to restore a session.
 */
export interface StorySessionSavedData extends StorySessionData {
  scopes: Record<string, Record<string, JsonValue>>;
}

/** A rendered section yielded by the play generator at every decision point. */
export interface StoryStep extends RenderResult {
  /** Path to the rendered section. */
  path: string[];
}

/**
 * The play generator returned by {@link StorySession.play}.
 *
 * `TReturn` is the value the generator finishes with: the core loop returns
 * `undefined`, while a plugin may narrow it to carry an extension result when
 * the story ends. `return()` accepts no argument (or `undefined`) because
 * `TReturn` is normally unspecified by the core.
 */
export type StoryGenerator<TStep extends StoryStep = StoryStep, TReturn = unknown> = Omit<
  AsyncGenerator<TStep, TReturn, StoryDecision>,
  "return"
> & {
  return(value?: TReturn | PromiseLike<TReturn>): Promise<IteratorResult<TStep, TReturn>>;
};

/** Navigation decision and submitted values, as explicit fields. */
export interface StoryDecisionFields {
  /** Dot-separated destination path; `null` ends the story, omitted auto-advances. */
  target?: string | null;
  /** Submitted values by variable name. */
  inputs?: Scope;
}

/** Raw payload of a decision: explicit fields or form data. */
export type StoryDecisionData = StoryDecisionFields | FormData;

/**
 * Decision sent back into the play generator through `next(decision)`.
 *
 * To stop a play loop instead of deciding, call `return()` on the generator.
 */
export type StoryDecision = { type: "end" } | { type: "continue"; data?: StoryDecisionData };

/** Debug info reported before a section is rendered. */
export interface DebugInfo {
  /** Dot-separated path of the section about to be rendered; `"(root)"` at the root. */
  path: string;
  /** Flat merged snapshot of the scope layers visible to that section. */
  scope: Scope;
}

/** Receives the debug info of every render while debug logging is on. */
export type DebugFn = (info: DebugInfo) => void;

/**
 * Options for interactive playback. `E` is the shape of the host environment
 * passed through `env`, and `TPluginEnv` adds any environment fields injected
 * by plugins so `helpers` see the combined environment.
 */
export interface PlayOptions<E extends Env = Env, TPluginEnv = unknown>
  extends Omit<RenderOptions<E>, "helpers"> {
  /**
   * Custom Handlebars helpers available to every template.
   * Names must not collide with the built-in `set`, `eval`, `input`, `nav` and
   * `linebreak` helpers.
   */
  helpers?: HelperMap<NoInfer<E> & TPluginEnv>;
  /**
   * Log the current path and merged scope before each render.
   *
   * `true` logs them with `console.log`; a function receives them instead, so
   * hosts that need another format or destination (a terminal UI, for
   * instance) can render them themselves. Defaults to
   * `window.MDSTORY.debug`; pass an explicit value to override it.
   */
  debug?: boolean | DebugFn;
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

function parseFormData(formData: FormData, { inputs }: Pick<RenderResult, "inputs">): StoryDecisionFields {
  // A choice that ends the story submits `@end`; every other choice submits
  // `@target` and its value is taken as written.
  const rawTarget = formData.get("@target");
  const target = formData.has("@end")
    ? null
    : formData.has("@target")
      ? typeof rawTarget === "string"
        ? rawTarget
        : null
      : undefined;
  const parsedInputs = Object.fromEntries(
    inputs.map(({ name, type }) => {
      const value = formData.get(name);
      return [name, parseInput(type, typeof value === "string" ? value : null)];
    }),
  );
  return { target, inputs: parsedInputs };
}

const hasOwn = (obj: object, key: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(obj, key);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateSessionDataShape(data: unknown, label: string): asserts data is StorySessionData {
  if (!isRecord(data)) {
    throw new TypeError(`${label} must be an object.`);
  }
  if (!(data.currentPath === null || typeof data.currentPath === "string")) {
    throw new TypeError(`${label} currentPath must be a string or null.`);
  }
  if (data.pendingTarget !== undefined && typeof data.pendingTarget !== "string") {
    throw new TypeError(`${label} pendingTarget must be a string.`);
  }
  if (!isRecord(data.scopes)) {
    throw new TypeError(`${label} scopes must be an object.`);
  }
  for (const [key, layer] of Object.entries(data.scopes)) {
    if (!isRecord(layer)) {
      throw new TypeError(`${label} scope layer "${key}" must be an object.`);
    }
  }
}

function validateSessionPaths(story: Story<any>, { currentPath, pendingTarget, scopes }: StorySessionData): void {
  const path = currentPath === null ? null : keyToPath(currentPath);
  if (pendingTarget !== undefined) {
    const target = keyToPath(pendingTarget);
    const isDescendant = path !== null && target.length > path.length && commonPrefixLength(path, target) === path.length;
    if (!isDescendant || !story.root.walk(target)) {
      throw new Error(`Invalid pending target: ${pendingTarget}`);
    }
  }
  if (!path?.length) {
    return;
  }
  if (!story.root.walk(path)) {
    throw new Error(`Saved section not found: ${currentPath}`);
  }
  for (let depth = 1; depth <= path.length; depth++) {
    const key = pathToKey(path.slice(0, depth));
    if (!hasOwn(scopes, key)) {
      throw new Error(`Saved scope layer missing for section: ${key}`);
    }
  }
}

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
 * Pure — it depends on the two paths only, so the play loop can re-plan after every decision.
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
 * Refuses a write a read-only view must not let through.
 *
 * Custom helpers read the render context through a read-only view: state
 * changes belong in section module hooks or in the built-in `{{set}}` helper.
 */
function refuseWrite(action: string, prop?: PropertyKey): never {
  const key = prop === undefined ? "" : ` ("${String(prop)}")`;
  throw new TypeError(
    `Custom helpers cannot ${action} the render scope${key} — ` +
      `state changes belong in section module hooks or {{set}}.`,
  );
}

/**
 * Layered view over the scope layers from the root down to one section.
 *
 * Reads cascade from the leaf layer upwards. Writes go to the nearest layer
 * that owns the key. New keys default to the session's root layer, which
 * always exists.
 *
 * Pass `deep: false` to get, set, has or delete to touch the local layer only.
 * The root and local accessors expose the live scope objects directly.
 */
export class LayeredScopeView {
  /** Path of the section this view belongs to (root is `[]`). */
  readonly path: string[];
  /**
   * Named assets readable underneath the scope. A scope value of the same name
   * shadows an asset; assets are never written to.
   */
  readonly assets: Readonly<Scope>;
  /** Layers from root to leaf. */
  private readonly layers: Scope[];
  private cachedWritable: Scope | null;
  private cachedReadOnly: Scope | null;

  constructor(path: string[], layers: Scope[], assets?: Readonly<Scope>) {
    this.path = path;
    this.layers = layers;
    this.assets = assets ?? {};
    this.cachedWritable = null;
    this.cachedReadOnly = null;
  }

  /** The current section's own scope. At the root this is the same object as `root`. */
  get local(): Scope {
    return this.layers[this.layers.length - 1];
  }

  /** The session's root scope, shared by all sections in this session. */
  get root(): Scope {
    return this.layers[0];
  }

  /**
   * The layer that owns `key` — the nearest one from the leaf upward, or the
   * leaf layer alone when `deep` is `false` — or `null` when no layer owns it.
   */
  private ownerLayer(key: string, deep: boolean = true): Scope | null {
    if (isDangerousKey(key)) {
      return null;
    }
    if (!deep) {
      return hasOwn(this.local, key) ? this.local : null;
    }
    for (let i = this.layers.length - 1; i >= 0; i--) {
      if (hasOwn(this.layers[i], key)) {
        return this.layers[i];
      }
    }
    return null;
  }

  /** `deep: false` reads the leaf layer only. */
  get(key: string, deep: boolean = true): unknown {
    const layer = this.ownerLayer(key, deep);
    return layer !== null ? layer[key] : undefined;
  }

  /** Update the nearest owner or create the key at the root. `deep: false` always writes locally. */
  set(key: string, value: unknown, deep: boolean = true): void {
    if (isDangerousKey(key)) {
      return;
    }
    const layer = deep ? (this.ownerLayer(key) ?? this.root) : this.local;
    layer[key] = value;
  }

  /** `deep: false` looks at the leaf layer only. */
  has(key: string, deep: boolean = true): boolean {
    return this.ownerLayer(key, deep) !== null;
  }

  /** `deep: false` deletes from the leaf layer only. */
  delete(key: string, deep: boolean = true): void {
    const layer = this.ownerLayer(key, deep);
    if (layer !== null) {
      delete layer[key];
    }
  }

  /**
   * Collect every layer's own value for `key`, from root to local, including shadowed values.
   * Skip missing keys and assets. An explicit `undefined` still occupies a place in the result.
   */
  values<T = unknown>(key: string): T[] {
    if (isDangerousKey(key)) {
      return [];
    }
    const values: T[] = [];
    for (const layer of this.layers) {
      if (hasOwn(layer, key)) {
        values.push(layer[key]);
      }
    }
    return values;
  }

  /** Union of the keys of every layer. */
  keys(): string[] {
    const keys = new Set<string>();
    for (const layer of this.layers) {
      for (const key of Object.keys(layer)) {
        if (!isDangerousKey(key)) {
          keys.add(key);
        }
      }
    }
    return [...keys];
  }

  /** Flat merged snapshot of every layer — for logging and read-only copies, not for rendering. */
  flat(): Scope {
    const result: Scope = {};
    for (const layer of this.layers) {
      for (const key of Object.keys(layer)) {
        if (!isDangerousKey(key)) {
          result[key] = layer[key];
        }
      }
    }
    return result;
  }

  /**
   * The render context: reads resolve scope → assets → the prototype, writes
   * land in the scope layers. Built once per view, so the hooks of a section,
   * the template that follows them and its helpers all read one context.
   *
   * `writable` is `false` for the view handed to custom helpers as `this` and
   * as `HelperParam.scope`: reads still resolve at call time — a value written
   * earlier in the same render is visible — but every write, delete and shape
   * change throws.
   */
  context(writable: boolean = true): Scope {
    if (writable) {
      return (this.cachedWritable ??= this.createProxy(true));
    }
    return (this.cachedReadOnly ??= this.createProxy(false));
  }

  /**
   * Reads resolve scope → assets → the target's prototype. The prototype
   * fallback keeps `toString`, `valueOf` and `Symbol.toPrimitive` reachable,
   * so the proxy behaves like any other context object: Handlebars compares
   * it with primitives (`context != depths[0]` in `wrapProgram`) and
   * stringifies it (`{{this}}`), and both would throw on a proxy that only
   * ever answered with scope values.
   *
   * A read-only proxy answers every write with {@link refuseWrite}.
   */
  private createProxy(writable: boolean): Scope {
    const view = this;
    return new Proxy({} as Scope, {
      get(target, prop, receiver) {
        // One pass over the layers: `has` + `get` would scan them twice, and a
        // template reads the context many times per render.
        const layer = view.ownerLayer(prop as string);
        if (layer !== null) {
          return layer[prop as string];
        }
        if (!isDangerousKey(prop as string) && hasOwn(view.assets, prop)) {
          return view.assets[prop as string];
        }
        return Reflect.get(target, prop, receiver);
      },
      set(_target, prop, value) {
        if (!writable) {
          refuseWrite("write to", prop);
        }
        view.set(prop as string, value);
        return true;
      },
      has(target, prop) {
        return (
          view.has(prop as string) ||
          (!isDangerousKey(prop as string) && hasOwn(view.assets, prop)) ||
          Reflect.has(target, prop)
        );
      },
      deleteProperty(_target, prop) {
        if (!writable) {
          refuseWrite("delete from", prop);
        }
        // Deleting an asset-only key is a no-op: assets are read-only.
        view.delete(prop as string);
        return true;
      },
      ownKeys() {
        const assetKeys = Object.keys(view.assets).filter((key) => !isDangerousKey(key));
        return [...new Set([...assetKeys, ...view.keys()])];
      },
      getOwnPropertyDescriptor(target, prop) {
        const layer = view.ownerLayer(prop as string);
        if (layer !== null) {
          return {
            configurable: true,
            enumerable: true,
            value: layer[prop as string],
            writable,
          };
        }
        if (!isDangerousKey(prop as string) && hasOwn(view.assets, prop)) {
          // Reported as configurable because the property is not the target's own.
          const descriptor = Reflect.getOwnPropertyDescriptor(view.assets, prop);
          return descriptor && { ...descriptor, configurable: true };
        }
        return Reflect.getOwnPropertyDescriptor(target, prop);
      },
      defineProperty(target, prop, descriptor) {
        if (!writable) {
          refuseWrite("define a property on", prop);
        }
        return Reflect.defineProperty(target, prop, descriptor);
      },
      setPrototypeOf(target, proto) {
        if (!writable) {
          refuseWrite("change the prototype of");
        }
        return Reflect.setPrototypeOf(target, proto);
      },
      preventExtensions(target) {
        if (!writable) {
          refuseWrite("seal or freeze");
        }
        return Reflect.preventExtensions(target);
      },
    });
  }
}

/**
 * Interactive play session for a {@link Story}.
 *
 * Holds the mutable playback state (scope layers + current position) and hands
 * the host one decision point at a time through the generator returned by
 * {@link StorySession.play}. Create via `new StorySession(story)`,
 * `Story.session()`, or restore a saved session via {@link StorySession.fromSaved}.
 */
export class StorySession<T extends readonly Plugin[] = []> {
  /** The story being played. */
  story: Story<T>;
  /** Mutable session state (scope layers and current position). */
  data: StorySessionData;
  /** Host-provided environment shared by all hooks and helpers during the current play loop (empty when idle; not saved). */
  env: Env & StoryPluginEnv<T>;
  /**
   * New and restored sessions start idle. The first next() starts playback.
   * Normal completion sets "finished". Early return or failure restores "idle".
   */
  readonly state: StorySessionState = "idle";
  /** Shared with plugins while the section's hooks and template are running. */
  private activeView?: LayeredScopeView;
  /**
   * The last coherent decision point: scope layers before the section on screen
   * rendered, plus its path. Retained while the play loop advances or stops, so
   * `save()` during an in-flight `next()` or after `return()` saves this
   * checkpoint instead of a partially transitioned state.
   */
  private snapshot: StorySessionData | null;

  /**
   * Creates a session from live session `data`. The input is deep-cloned and
   * validated; restore saved data via {@link StorySession.fromSaved} instead.
   */
  constructor(story: Story<T>, data?: StorySessionData) {
    this.story = story;
    this.env = {} as Env & StoryPluginEnv<T>;
    this.snapshot = null;

    if (data !== undefined) {
      validateSessionDataShape(data, "Session data");
      const cloned = unwrap(wrap(data)) as StorySessionData;
      const scopes: Record<string, Scope> = {};
      // Drop malformed reserved layer names instead of treating them as prototype keys.
      for (const [key, layer] of Object.entries(cloned.scopes)) {
        if (!isDangerousKey(key)) {
          scopes[key] = layer;
        }
      }
      this.data = { scopes, currentPath: cloned.currentPath };
      this.data.scopes[""] ??= {};
      if (cloned.pendingTarget !== undefined) {
        this.data.pendingTarget = cloned.pendingTarget;
      }
      validateSessionPaths(story, this.data);
    } else {
      this.data = { scopes: {}, currentPath: null };
      // Invariant: the root layer always exists, so a {@link LayeredScopeView} is never
      // empty and hook writes can never be dropped. A fresh session seeds it with
      // a deep copy of the story metadata, so nested objects and arrays are never
      // shared between sessions or with the story itself.
      this.data.scopes[""] = structuredClone(story.metadata.scope ?? {});
    }
  }

  /** Creates a session restored from previously {@link StorySession.save saved} data. */
  static fromSaved<T extends readonly Plugin[] = []>(
    story: Story<T>,
    savedData: StorySessionSavedData,
  ): StorySession<T> {
    validateSessionDataShape(savedData, "Saved data");
    return new StorySession(story, unwrap(structuredClone(savedData)));
  }

  /** Live views and save checkpoints follow the same root-to-section path. */
  private *scopeEntries(path: string[]): Generator<[string, Scope]> {
    const { scopes } = this.data;
    for (let depth = 0; depth <= path.length; depth++) {
      const key = pathToKey(path.slice(0, depth));
      if (hasOwn(scopes, key)) {
        yield [key, scopes[key]];
      }
    }
  }

  /** Deep-clones the scope layers visible along `path` before its template renders. */
  private snapshotScopesAlong(path: string[]): Record<string, Scope> {
    const snapshot: Record<string, Scope> = {};
    for (const [key, layer] of this.scopeEntries(path)) {
      snapshot[key] = unwrap(wrap(layer)) as Scope;
    }
    return snapshot;
  }

  /**
   * View over the existing layers of a section, defaulting to the current section
   * or the root when no section is active. A captured view retains its layers across re-entry.
   */
  layeredScope(path?: string[]): LayeredScopeView {
    const { scopes, currentPath } = this.data;
    const current = scopes[currentPath ?? ""];
    // Re-entry replaces the local layer even if the path is unchanged.
    if (!path && this.activeView && this.activeView.local === current) {
      return this.activeView;
    }
    path ??= keyToPath(currentPath ?? "");
    const layers = Array.from(this.scopeEntries(path), ([, layer]) => layer);
    const view = new LayeredScopeView(path, layers, this.story.assets);
    if (this.state === "playing" && pathToKey(path) === currentPath) {
      this.activeView = view;
    }
    return view;
  }

  /** Resolves a user-supplied target into a concrete path from root. */
  private resolveDestination(target: string | null | undefined, currentPath: string[]): string[] | null {
    if (target === null) {
      return null;
    }
    if (target === undefined) {
      // An intermediate section can redirect or end a jump. Otherwise keep its destination.
      if (this.data.pendingTarget !== undefined) {
        return keyToPath(this.data.pendingTarget);
      }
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
   * Normalises a {@link StoryDecision} into a concrete navigation decision.
   * Returns the destination path array, or `null` to end the story.
   */
  private ingestDecision(decision: StoryDecision, renderResult: RenderResult, view: LayeredScopeView): string[] | null {
    if (decision.type === "end") {
      return null;
    } else if (decision.type !== "continue") {
      throw new TypeError(`Unknown decision type: ${JSON.stringify((decision as StoryDecision).type)}`);
    }

    let data: StoryDecisionFields;
    if (!decision.data) {
      data = {};
    } else if (decision.data instanceof FormData) {
      data = parseFormData(decision.data, renderResult);
    } else {
      data = decision.data;
    }

    // Plain inputs follow the same owner-or-root rule as {{set}}. A :name
    // declaration or submission always targets the current Section.
    if (data.inputs) {
      const localInputs = new Set(renderResult.inputs.filter((field) => field.local).map((field) => field.name));
      for (const [rawName, value] of Object.entries(data.inputs)) {
        const prefixed = rawName.startsWith(":");
        const name = prefixed ? rawName.slice(1) : rawName;
        view.set(name, value, !(prefixed || localInputs.has(name)));
      }
    }

    return this.resolveDestination(data.target, view.path);
  }

  /**
   * Invokes a section module hook with the section's render context bound as
   * `this` — the very object the section's template renders against — the same
   * context merged into its param, and the session env passed as the hook's
   * second argument.
   *
   * Reads resolve scope → assets; writes land in the scope layers.
   */
  private invokeHook<P extends HookParam, R>(
    view: LayeredScopeView,
    hook: (this: Scope, param: P, env: Env) => R,
    param: Omit<P, "scope">,
  ): R {
    const scope = view.context();
    // TypeScript can't verify the merged object against generic P, but `param`
    // already carries every other field of P, so the runtime shape is exact.
    return hook.call(scope, { ...param, scope } as P, this.env);
  }

  /**
   * Init a section: reset scope, data(), onEnter.  No render.
   * Called on every entry — whether first visit or re-visit.
   *
   * Returns the section's scope view, so the enter that follows renders and
   * ingests input through the very same layers.
   */
  private async initSection(path: string[]): Promise<LayeredScopeView> {
    const pathKey = pathToKey(path);
    if (isDangerousKey(pathKey)) {
      throw new Error(`Section path is reserved: ${pathKey}`);
    }
    const section = this.story.root.walk(path);
    if (section && pathKey !== "") {
      // Reset scope for this section (skip root — initialized from metadata).
      // Replaces the layer, so the view has to be built after this.
      this.data.scopes[pathKey] = {};
    }

    const view = this.layeredScope(path);
    if (!section) {
      return view;
    }

    if (section.module.data) {
      const result = await this.invokeHook(view, section.module.data, {});
      if (result) {
        for (const [key, value] of Object.entries(result)) {
          view.set(key, value, false);
        }
      }
    }

    if (section.module.onEnter) {
      await this.invokeHook(view, section.module.onEnter, {});
    }

    return view;
  }

  /**
   * Renders a section.  Returns `null` when the path resolves to no section.
   * The rendered result is what the play loop yields to the host.
   */
  private renderSection<E extends Env>(
    view: LayeredScopeView,
    options: PlayOptions<E, StoryPluginEnv<T>>,
  ): RenderResult | null {
    const section = this.story.root.walk(view.path);
    if (!section) {
      return null;
    }

    const { debug } = options;
    if (debug ?? isInjectedDebug()) {
      const info: DebugInfo = { path: pathToKey(view.path) || "(root)", scope: view.flat() };
      if (typeof debug === "function") {
        debug(info);
      } else {
        // One entry per line; the scope stays a live object so devtools can fold it.
        console.log(`[debug] ${info.path}:\n`, info.scope);
      }
    }

    // Helpers get the session env rather than `options.env`, so hooks and
    // helpers of one play loop share the very same object. The view already
    // carries the story's assets.
    return section.render(view, { ...options, env: this.env as E & StoryPluginEnv<T> });
  }

  /** Fire onLeave for a single section. */
  private async leaveSection(path: string[], targetPath: string[] | null): Promise<void> {
    const section = this.story.root.walk(path);
    if (section?.module.onLeave) {
      await this.invokeHook(this.layeredScope(path), section.module.onLeave, {
        target: targetPath ? pathToKey(targetPath) : null,
      });
    }
  }

  /**
   * The play loop.  Every iteration plans the transition from the current
   * position to the target, leaves what is in the way, then enters one section
   * and yields its render result — the host decides what happens next.
   *
   * Nothing is cleaned up when the loop ends abnormally: `return()`, a throwing
   * hook, a failing render or an unresolvable target all stop the loop without
   * firing the `onLeave` hooks of the sections that are still open, and without
   * rolling back the scope layers or the current position. Hosts that want a
   * clean slate create a fresh session.
   */
  private async *runLoop<E extends Env>(
    this: StorySession<T> & { state: StorySessionState },
    options: PlayOptions<E, StoryPluginEnv<T>>,
  ): AsyncGenerator<StoryStep, void, StoryDecision> {
    if (this.state === "playing") {
      throw new Error("This session is already being played — return() the running generator first.");
    }
    this.state = "playing";
    this.env = (options.env ?? {}) as Env & StoryPluginEnv<T>;

    try {
      // Resume from saved position: start at the parent of the recorded path so
      // the first iteration enters the saved section through normal enter logic.
      // `null` → enter root; `""` → enter root; `"a"` → enter "a" from root.
      const savedPath: string[] | null = this.data.currentPath !== null ? keyToPath(this.data.currentPath) : null;
      let currentPath: string[] | null = savedPath === null ? null : parentOf(savedPath);
      let targetPath: string[] | null =
        this.data.pendingTarget !== undefined ? keyToPath(this.data.pendingTarget) : savedPath ?? [];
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
        // Each onLeave hook sees the section it belongs to as the current path;
        // the settled position is restored once the hooks finish.
        for (const path of plan.leaves) {
          const settledPath = this.data.currentPath;
          this.data.currentPath = pathToKey(path);
          try {
            await this.leaveSection(path, targetPath);
          } finally {
            this.data.currentPath = settledPath;
          }
          currentPath = parentOf(path);
        }

        // ── Enter: one section per iteration ──
        // Keep the resolved target across intermediate renders and save/restore.
        const [nextPath] = plan.enters;
        if (!nextPath) {
          continue;
        }
        this.data.currentPath = pathToKey(nextPath);
        if (targetPath && nextPath.length < targetPath.length) {
          this.data.pendingTarget = pathToKey(targetPath);
        } else {
          delete this.data.pendingTarget;
        }
        const view = resumePath !== null ? this.layeredScope(nextPath) : await this.initSection(nextPath);
        resumePath = null;

        const snapshotScopes = this.snapshotScopesAlong(nextPath);
        const renderResult = this.renderSection(view, options);
        if (!renderResult) {
          currentPath = nextPath;
          targetPath = null;
          continue;
        }

        // Commit the checkpoint once this section has rendered. It stays in
        // place until the next section renders, so `save()` during transitions
        // or after stopping returns this coherent decision point.
        this.snapshot = { ...this.data, scopes: snapshotScopes };
        const decision = yield { ...renderResult, path: view.path };
        if (decision === undefined || decision === null) {
          throw new TypeError("play(): next() requires a StoryDecision once the story has been rendered.");
        }
        targetPath = this.ingestDecision(decision, renderResult, view); // null → story end
        currentPath = nextPath;
      }
      // The story ended normally: save() falls back to the final live state.
      this.data.currentPath = null;
      delete this.data.pendingTarget;
      this.snapshot = null;
      this.state = "finished";
    } finally {
      // The loop is over: hooks must not keep reaching the host environment.
      this.env = {} as Env & StoryPluginEnv<T>;
      this.activeView = undefined;
      if (this.state === "playing") {
        this.state = "idle";
      }
    }
  }

  /**
   * Plays the story, handing the host one decision point at a time.
   *
   * The returned generator yields a {@link StoryStep} every time a section has
   * been rendered and the session waits for a navigation decision. Drive it with
   * `next(decision)` — the first call starts the loop and takes no value, every
   * later call must carry a {@link StoryDecision}. The loop ends when the story
   * ends, and `return()` stops it early.
   *
   * - **Saving** — the session is coherent whenever the generator is suspended
   *   at a yield, so calling {@link save} between two `next()` calls always
   *   captures a consistent position and scope. Calling it while a `next()` is
   *   still in flight returns whatever state the session has reached.
   * - **Loading** — stop the generator with `return()` and drive a session
   *   created from the saved data (`story.session(saved)`).
   * - **Stopping** — `return()` takes effect at the next yield; hooks that are
   *   already running cannot be interrupted. No `onLeave` hook is fired for the
   *   sections that are still open, and nothing is rolled back.
   * - **One loop per session** — starting a second generator on a session that
   *   is already being played throws.
   * - **Return value** — the core loop returns `undefined`; plugins may wrap the
   *   generator and return an extension result once the story ends.
   */
  play<E extends Env = Env>(options: StoryPlayOptions<T, E>): StoryPlayGenerator<T> {
    return this.runLoop(options) as unknown as StoryPlayGenerator<T>;
  }

  /**
   * Saves session data to a JSON-safe object.
   *
   * The returned value can be passed directly to `JSON.stringify` and later
   * restored via `Story.session(savedData)` or `StorySession.fromSaved()`.
   *
   * The saved scopes are the snapshot taken just before the section on screen
   * rendered: restoring re-renders that section once, so render-time writes
   * such as `{{set}}` are not applied twice. Saving while a `next()` is in
   * flight returns the previous completed checkpoint, not the intermediate
   * transition state.
   */
  save(): StorySessionSavedData {
    // Once a section has rendered, save the scopes from before its template
    // rendered: restoring re-renders it once from there, so render-time {{set}}
    // writes are not applied twice. The live session keeps its post-render
    // state, and the checkpoint stays available while advancing or stopped.
    if (this.snapshot !== null) {
      return wrap({
        ...this.snapshot,
        scopes: { ...this.data.scopes, ...this.snapshot.scopes },
      });
    }
    // `wrap` rebuilds every plain object and array and copies anything it does
    // not recognize, so the result never aliases the live session state — a
    // second deep copy would only walk the same tree again.
    return wrap(this.data);
  }
}
