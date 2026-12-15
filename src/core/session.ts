import type { Env, JsonValue, Scope } from "./definitions.js";
import type { InputType } from "./adapter.js";
import type { Story } from "./story.js";
import type { RenderOptions, RenderResult } from "./renderer.js";
import type { HookParam } from "./section.js";
import { unwrap, wrap, type TemplateData } from "../utils/index.js";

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

/** A rendered section yielded by the play generator at every decision point. */
export interface StoryStep extends RenderResult {
  /** Path to the rendered section. */
  path: string[];
}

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

/** Options for interactive playback. `E` is the shape of the host environment the hooks and helpers receive. */
export interface PlayOptions<E extends Env = Env> extends RenderOptions<E> {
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

function parseFormData(formData: FormData, { inputs }: Pick<RenderResult, "inputs">): StoryDecisionFields {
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

const hasOwn = (obj: object, key: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(obj, key);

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

/** Stand-in cache key for "no assets", so both caches are keyed by object identity. */
const NO_ASSETS: Readonly<Scope> = Object.freeze({});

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
 * Reads cascade from the leaf layer upwards; writes go to the nearest layer
 * that already owns the key, or to the leaf layer when none does. The root
 * layer always exists, so a view is never empty and no write is ever dropped.
 */
export class ScopeView {
  /** Path of the section this view belongs to (root is `[]`). */
  readonly path: string[];
  /** Layers from root to leaf. */
  private readonly layers: Scope[];
  /** Writable render contexts, by the assets object they read underneath. */
  private readonly contexts: WeakMap<Readonly<Scope>, Scope>;
  /** Read-only views of those contexts, by the same key. */
  private readonly facades: WeakMap<Readonly<Scope>, Scope>;

  constructor(path: string[], layers: Scope[]) {
    this.path = path;
    this.layers = layers;
    this.contexts = new WeakMap();
    this.facades = new WeakMap();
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

  /** Flat merged snapshot of every layer — for logging and read-only copies, not for rendering. */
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
    return this.context();
  }

  /**
   * Proxy handed to Handlebars as the root context and bound as every hook's
   * `this`: {@link proxy} with the story's assets readable underneath the
   * scope. A scope value shadows an asset of the same name; writes and deletes
   * always land in the scope layers, never in the assets.
   *
   * Built once per view and assets object, so the hooks of a section and the
   * template that follows them share one context.
   */
  context(assets?: Readonly<Scope>): Scope {
    return this.cached(this.contexts, assets, true);
  }

  /**
   * Read-only view of the same context, handed to custom helpers as `this` and
   * as `HelperParam.scope`.
   *
   * Reads resolve at call time, so a value written earlier in the same render
   * (`{{set}}`, or a hook) is visible; writes, deletes and shape changes throw.
   */
  readOnly(assets?: Readonly<Scope>): Readonly<Scope> {
    return this.cached(this.facades, assets, false);
  }

  /** The proxy of `cache` for `assets`, built on first use. */
  private cached(
    cache: WeakMap<Readonly<Scope>, Scope>,
    assets: Readonly<Scope> | undefined,
    writable: boolean,
  ): Scope {
    const key = assets ?? NO_ASSETS;
    let proxy = cache.get(key);
    if (!proxy) {
      cache.set(key, (proxy = this.createProxy(assets, writable)));
    }
    return proxy;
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
  private createProxy(assets: Readonly<Scope> | undefined, writable: boolean): Scope {
    const view = this;
    return new Proxy({} as Scope, {
      get(target, prop, receiver) {
        if (view.has(prop as string)) {
          return view.get(prop as string);
        }
        if (assets && hasOwn(assets, prop)) {
          return assets[prop as string];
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
        return view.has(prop as string) || (assets !== undefined && hasOwn(assets, prop)) || Reflect.has(target, prop);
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
        const keys = view.keys();
        return assets ? [...new Set([...Object.keys(assets), ...keys])] : keys;
      },
      getOwnPropertyDescriptor(target, prop) {
        if (view.has(prop as string)) {
          return {
            configurable: true,
            enumerable: true,
            value: view.get(prop as string),
            writable,
          };
        }
        if (assets && hasOwn(assets, prop)) {
          // Reported as configurable because the property is not the target's own.
          const descriptor = Reflect.getOwnPropertyDescriptor(assets, prop);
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
export class StorySession {
  /** The story being played. */
  story: Story;
  /** Mutable session state (scope layers and current position). */
  data: StorySessionData;
  /** Host-provided environment shared by all hooks and helpers during the current play loop (empty when idle; not saved). */
  env: Env;
  /** Whether a play generator is currently live on this session. */
  private playing: boolean;

  constructor(story: Story, data?: StorySessionData) {
    this.story = story;
    this.env = {};
    this.playing = false;
    this.data = data ?? { scopes: {}, currentPath: null };

    // Invariant: the root layer always exists, so a {@link ScopeView} is never
    // empty and hook writes can never be dropped. A fresh session seeds it with
    // a deep copy of the story metadata, so nested objects and arrays are never
    // shared between sessions or with the story itself; a restored one keeps
    // the saved layer.
    this.data.scopes[""] ??= data ? {} : structuredClone(story.metadata.scope ?? {});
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
   * Normalises a {@link StoryDecision} into a concrete navigation decision.
   * Returns the destination path array, or `null` to end the story.
   */
  private ingestDecision(decision: StoryDecision, renderResult: RenderResult, view: ScopeView): string[] | null {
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
   * Invokes a section module hook with the section's render context bound as
   * `this` — the very object the section's template renders against — the same
   * context merged into its param, and the session env passed as the hook's
   * second argument.
   *
   * Reads resolve scope → assets; writes land in the scope layers.
   */
  private invokeHook<P extends HookParam, R>(
    view: ScopeView,
    hook: (this: Scope, param: P, env: Env) => R,
    param: Omit<P, "scope">,
  ): R {
    const scope = view.context(this.story.assets);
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
   * Renders a section.  Returns `null` when the path resolves to no section.
   * The rendered result is what the play loop yields to the host.
   */
  private renderSection<E extends Env>(view: ScopeView, options: PlayOptions<E>): RenderResult | null {
    const section = this.story.root.walk(view.path);
    if (!section) {
      return null;
    }

    const renderScope = view.flat();
    if (options.debug ?? isInjectedDebug()) {
      console.log("--- [debug] path:", pathToKey(view.path) || "(root)");
      console.log("--- [debug] scope:", JSON.stringify(renderScope, null, 2));
    }

    // Helpers get the session env rather than `options.env`, so hooks and
    // helpers of one play loop share the very same object.
    return section.render(view, { ...options, env: this.env as E, assets: this.story.assets });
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
  private async *runLoop<E extends Env>(options: PlayOptions<E>): AsyncGenerator<StoryStep, void, StoryDecision> {
    if (this.playing) {
      throw new Error("This session is already being played — return() the running generator first.");
    }
    this.playing = true;
    this.env = options.env ?? {};

    try {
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
        // The host decides the next target, so the rest of the plan is re-planned.
        const [nextPath] = plan.enters;
        if (!nextPath) {
          continue;
        }
        this.data.currentPath = pathToKey(nextPath);
        const view = resumePath !== null ? this.scopeView(nextPath) : await this.initSection(nextPath);
        resumePath = null;

        const renderResult = this.renderSection(view, options);
        if (!renderResult) {
          currentPath = nextPath;
          targetPath = null;
          continue;
        }

        const decision = yield { ...renderResult, path: view.path };
        if (decision === undefined || decision === null) {
          throw new TypeError("play(): next() requires a StoryDecision once the story has been rendered.");
        }
        targetPath = this.ingestDecision(decision, renderResult, view); // null → story end
        currentPath = nextPath;
      }
    } finally {
      // The loop is over: hooks must not keep reaching the host environment.
      this.env = {};
      this.playing = false;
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
   */
  play<E extends Env = Env>(options: PlayOptions<E>): AsyncGenerator<StoryStep, void, StoryDecision> {
    return this.runLoop(options);
  }

  /**
   * Saves session data to a JSON-safe object.
   *
   * The returned value can be passed directly to `JSON.stringify` and later
   * restored via `Story.session(savedData)` or the `StorySession` constructor.
   *
   * A session is coherent while its play generator is suspended at a yield, so
   * saving between two `next()` calls always captures a consistent position and
   * scope. Saving while a `next()` is in flight returns the state as it is.
   */
  save(): StorySessionSavedData {
    return structuredClone(wrap(this.data));
  }
}
