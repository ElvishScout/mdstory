import type { Env, MaybePromise, Scope } from "./definitions.js";
import type { HelperMap } from "./adapter.js";
import { renderTemplate } from "./renderer.js";
import type { RenderOptions, RenderResult } from "./renderer.js";
import type { LayeredScopeView } from "./session.js";
import type { CompiledSection, CompiledTemplate } from "./compiler.js";
import { isDangerousKey, mergeScripts } from "../utils/index.js";

export type { CompiledSection } from "./compiler.js";

/**
 * Parameters shared by every section module hook.
 *
 * The render context for the current section is available both as
 * {@link HookParam.scope} and as the hook's `this` (see {@link SectionModule})
 * — both refer to the same object, the one the section's template renders
 * against.
 */
export interface HookParam {
  /**
   * Render context for the current section: reads cascade up the scope layers
   * and then fall back to the story's assets. Kept for compatibility —
   * identical to the hook's `this`.
   */
  scope: Scope;
}

/**
 * Parameters passed to the `data` hook.
 *
 * Identical to {@link HookParam} today; declared separately so every hook has
 * a named parameter shape of its own.
 */
export interface DataHookParam extends HookParam {}

/**
 * Parameters passed to the `onEnter` hook.
 *
 * Identical to {@link HookParam} today; declared separately so every hook has
 * a named parameter shape of its own.
 */
export interface EnterHookParam extends HookParam {}

/** Parameters passed to the `onLeave` hook. */
export interface LeaveHookParam extends HookParam {
  /** Dot-separated path of the navigation target, or `null` if the story is ending. */
  target: string | null;
}

/**
 * The default export of a Section's `<script>` blocks: the lifecycle hooks
 * (`data` / `onEnter` / `onLeave`) plus the custom `helpers` visible to this
 * Section and its descendants.
 *
 * Each hook is invoked with the section's render context bound as `this`,
 * so hooks declared with `function` or method shorthand can use `this` directly.
 * Reads cascade up the scope layers and fall back to the story's assets.
 * Assignments update the nearest owner or create a key in the session root.
 * The same context is passed as {@link HookParam.scope} for hooks that prefer
 * destructuring the parameter (e.g. arrow functions).
 *
 * Every hook and every helper additionally receives the host-provided
 * environment (from {@link PlayOptions.env}) as its second argument, shared
 * for the duration of a play loop and not included in save/load — do not use
 * it to store story state.
 */
export interface SectionModule {
  /** Returns variables that take effect within this section's scope and cascade to descendants. */
  data?: (this: Scope, param: DataHookParam, env: Env) => MaybePromise<Scope | undefined>;
  /** Called when the section is entered, after `data` has been applied. */
  onEnter?: (this: Scope, param: EnterHookParam, env: Env) => MaybePromise;
  /** Called when the section is left, before navigating to `target`. */
  onLeave?: (this: Scope, param: LeaveHookParam, env: Env) => MaybePromise;
  /** Custom helpers declared by this section; visible to this section and its descendants. */
  helpers?: HelperMap;
}

/** Structured representation of a section for runtime construction. */
export interface SectionInit {
  /** Unique section identifier within its parent. */
  id: string;
  /** Heading title text. */
  title?: string;
  /** Template precompiled for the output format the section will be rendered with. */
  template: CompiledTemplate;
  /** Stylesheets scoped to this section. */
  stylesheets?: string[];
  /** Module exported by this section's `<script>` blocks. */
  module?: SectionModule;
  /** Nested child sections. */
  children: Section[];
}

/** A recursive section node — the core unit of an MdStory. */
export class Section {
  /** Unique section identifier within its parent. */
  id: string;
  /** Heading title text (empty for the root section). */
  title: string;
  /** Template precompiled for the output format the section will be rendered with. */
  template: CompiledTemplate;
  /** Stylesheets scoped to this section. */
  stylesheets: string[];
  /** Module exported by this section's `<script>` blocks. */
  module: SectionModule;
  /** Nested child sections. */
  children: Section[];
  /** Parent section, or `null` for the root. */
  parent: Section | null;

  constructor({ id, title, template, stylesheets, module, children }: SectionInit, parent?: Section | null) {
    this.id = id;
    this.title = title ?? "";
    this.template = template;
    this.stylesheets = stylesheets ?? [];
    this.module = module ?? {};
    this.children = children;
    this.parent = parent ?? null;

    // Set parent reference on all children
    for (const child of this.children) {
      child.parent = this;
    }
  }

  /** Construct a Section tree recursively from compiler output. */
  static async fromCompiled(section: CompiledSection, path?: string[]): Promise<Section> {
    // Root scripts use no sectionPath so module IDs match parser validation,
    // avoiding double execution via ES module cache dedup.
    const sectionModule = await mergeScripts(section.scripts ?? [], path);
    const childPath = [...(path ?? []), section.id];
    const children = await Promise.all((section.children ?? []).map((child) => Section.fromCompiled(child, childPath)));
    return new Section({
      id: section.id,
      title: section.title,
      template: section.template,
      stylesheets: section.stylesheets,
      module: sectionModule,
      children,
    });
  }

  /**
   * Helpers visible to this section: its own and those of its ancestors, with
   * the nearest declaration winning. They also shadow host helpers passed
   * through {@link RenderOptions.helpers}.
   */
  private visibleHelpers(): HelperMap {
    const chain: Section[] = [];
    for (let current: Section | null = this; current; current = current.parent) {
      chain.unshift(current);
    }
    const helpers: HelperMap = {};
    for (const section of chain) {
      for (const [name, fn] of Object.entries(section.module.helpers ?? {})) {
        if (!isDangerousKey(name)) {
          helpers[name] = fn;
        }
      }
    }
    return helpers;
  }

  /** Renders the section template with the given scope and render options. */
  render<E extends Env = Env>(view: LayeredScopeView | Scope, options: RenderOptions<E> = {}): RenderResult {
    return renderTemplate(this.template, view, {
      ...options,
      helpers: { ...options.helpers, ...this.visibleHelpers() },
    });
  }

  /** Find a direct child by id. */
  getChild(id: string): Section | null {
    return this.children.find((child) => child.id === id) ?? null;
  }

  /** Walk a path array from this section, returning the section at the end (or null). */
  walk(path: string[]): Section | null {
    let current: Section = this;
    for (const segment of path) {
      const child = current.getChild(segment);
      if (!child) {
        return null;
      }
      current = child;
    }
    return current;
  }

  /** Recursively find a section by id in the entire subtree (depth-first). */
  findById(id: string): Section | null {
    if (this.id === id) {
      return this;
    }
    for (const child of this.children) {
      const found = child.findById(id);
      if (found) {
        return found;
      }
    }
    return null;
  }

  /** Get the path from root to this section as an array of ids (root itself returns []). */
  getPath(): string[] {
    const path: string[] = [];
    let current: Section | null = this;
    // Stop before root — root has no parent
    while (current && current.parent) {
      path.unshift(current.id);
      current = current.parent;
    }
    return path;
  }

  /** Find the next sibling in the parent's children array. */
  findNextSibling(): Section | null {
    if (!this.parent) {
      return null;
    }
    const idx = this.parent.children.indexOf(this);
    if (idx !== -1 && idx + 1 < this.parent.children.length) {
      return this.parent.children[idx + 1];
    }
    return null;
  }

  /**
   * Find the next section in depth-first pre-order. Returns null if this is the
   * last section in the entire tree.
   */
  findNextInTree(): Section | null {
    // If this section has children, the next is the first child
    if (this.children.length) {
      return this.children[0];
    }

    // Otherwise, look for the next sibling; if none, go up and repeat
    let current: Section = this;
    while (current.parent) {
      const nextSibling = current.findNextSibling();
      if (nextSibling) {
        return nextSibling;
      }
      current = current.parent;
    }

    return null;
  }
}
