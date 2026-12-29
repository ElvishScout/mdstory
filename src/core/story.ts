import type { Assets, Metadata } from "./schema.js";
import type { Env, TemplateOptions } from "./definitions.js";
import { Section } from "./section.js";
import type { CompileStoryOptions, CompiledStory } from "./compiler.js";
import type { ParseStoryOptions } from "./parser.js";
import { parseStorySource } from "./parser.js";
import { compileStory } from "./compiler.js";
import { loadSource, normalizePath, parseKeyValuePairs, type TemplateData } from "../utils/index.js";
import { StorySession } from "./session.js";
import type { StorySessionSavedData } from "./session.js";
import { TargetIndex } from "./target-index.js";
import type { Plugin, StoryPlayGenerator, StoryPlayOptions } from "./plugin.js";

/** Options for the helpers that parse, compile and build a story in one step. */
export type StoryOptions = Partial<ParseStoryOptions & CompileStoryOptions>;

/**
 * Story runtime containing core playback logic.
 * Wraps a root Section tree. Construct via `fromSource(source)`,
 * `fromPath(path)`, `fromCompiled(compiledStory)`, `useInjected()`, or manually.
 *
 * `T` lists the plugins applied to this story; `session()` and `play()` derive
 * their option, environment, step, and generator return types from `T`.
 */
export class Story<T extends readonly Plugin[] = []> {
  /** Story metadata collected from front-matter. */
  metadata: Metadata;
  /** Root section of the section tree. */
  root: Section;
  /**
   * Named assets from metadata, readable underneath the scope while rendering:
   * a scope value of the same name shadows an asset, and assets are never
   * written to.
   */
  assets: Assets;

  /** Story title from metadata, falling back to the root section title. */
  get title(): string {
    return this.metadata.title ?? this.root.title;
  }

  /** Lazily built suffix index over `root`, shared by all target lookups. */
  private targetIndex: TargetIndex | null = null;

  constructor(root: Section, metadata?: Metadata) {
    this.root = root;
    this.metadata = metadata ?? {};
    this.assets = this.metadata.assets ?? {};
  }

  /**
   * Applies a plugin to this story and returns the typed story view it
   * provides. Plugins typically augment the story in place and return the
   * same instance.
   */
  use<P extends Plugin>(plugin: P): Story<[...T, P]> {
    return (plugin.handle(this) ?? this) as Story<[...T, P]>;
  }

  /**
   * Builds target suffix buckets ahead of time.
   *
   * Target buckets are built lazily on the first lookup of each pattern length,
   * so calling this is optional. Pass a list of pattern lengths to warm only
   * those, or a number to warm every length up to it. Lengths above the
   * internal bucket threshold warm the threshold suffix bucket used by longer
   * patterns. Lengths above the deepest tree path are ignored.
   */
  warmupTargets(lengths?: number | number[]): void {
    this.targetIndex ??= new TargetIndex(this.root);
    if (Array.isArray(lengths)) {
      this.targetIndex.warmup(lengths);
      return;
    }
    const limit =
      lengths === undefined
        ? this.targetIndex.maxBucketLength
        : Math.min(Math.floor(lengths), this.targetIndex.maxBucketLength);
    const list: number[] = [];
    for (let m = 1; m <= limit; m++) {
      list.push(m);
    }
    this.targetIndex.warmup(list);
  }

  /**
   * Resolves a target string into a section path from root.
   *
   * The target is split on `.` into a sequence `P`. Starting from the current
   * section `u`, ancestor subtrees are checked outward (`T(u)`, `T(parent(u))`,
   * ..., `T(root)`) and the innermost subtree with a match wins; inside it the
   * match BFS visits first (smallest depth, then leftmost `tin`) is returned. A
   * section matches when its full path from the root ends with `P` as a suffix.
   *
   * Returns the path array (from root) or null for end-of-story.
   *
   * @throws If no section matches the target.
   */
  resolveTarget(target: string | null, currentPath: string[]): string[] | null {
    if (target === null) {
      return null;
    }

    this.targetIndex ??= new TargetIndex(this.root);
    const start = this.root.walk(currentPath) ?? this.root;
    const match = this.targetIndex.query(start, target.split("."));
    if (!match) {
      throw new Error(`Target not found: ${target}`);
    }
    return match.getPath();
  }

  /** Creates and returns a new {@link StorySession} for this story. */
  session(savedData?: StorySessionSavedData): StorySession<T> {
    return savedData ? StorySession.fromSaved(this, savedData) : new StorySession(this);
  }

  /**
   * Plays the story, handing the host one decision point at a time.
   *
   * Creates a new session via {@link session} and delegates to
   * {@link StorySession.play}. The session stays internal, so a host that needs
   * to save or load should create one with {@link session} and drive it itself.
   */
  play<E extends Env = Env>(options: StoryPlayOptions<T, E>): StoryPlayGenerator<T> {
    return this.session().play(options);
  }
}

/** Creates a Story instance from a compiled story object. */
export async function fromCompiled(compiled: CompiledStory): Promise<Story> {
  const root = await Section.fromCompiled(compiled.root);
  return new Story(root, compiled.metadata);
}

/** Result of {@link useInjected}. */
export interface InjectedStory<T extends TemplateOptions = TemplateOptions> {
  /** Story built from the injected parsed story. */
  story: Story;
  /** Injected template options, with URL query parameters applied on top. */
  options: T;
}

/**
 * Creates a Story from the data `mdstory build` injects into a template.
 *
 * The injected global stays transparent to templates: they call this without
 * knowing where the data comes from. URL query parameters override the
 * injected template options (`?showHeader=false`).
 *
 * @throws If no story has been injected (e.g. outside a built template).
 */
export async function useInjected<T extends TemplateOptions = TemplateOptions>(): Promise<InjectedStory<T>> {
  // Read through a cast so this module type-checks in Node-only projects without the DOM lib.
  const globals = globalThis as { MDSTORY?: TemplateData; location?: { search?: string } };
  const data = globals.MDSTORY;
  if (!data?.compiledStory) {
    throw new Error("No story has been injected (window.MDSTORY.compiledStory is missing).");
  }

  const story = await fromCompiled(data.compiledStory);
  const options = parseKeyValuePairs(
    new URLSearchParams(globals.location?.search ?? "").entries(),
    structuredClone(data.options ?? {}),
  );

  return { story, options: options as T };
}

/** Parses and compiles a story source string, then creates a Story instance. */
export async function fromSource(source: string, options?: StoryOptions): Promise<Story> {
  return fromCompiled(compileStory(await parseStorySource(source, options), options));
}

/** Loads a story from a path or URL and resolves includes relative to each containing resource. */
export async function fromPath(path: string, options?: StoryOptions): Promise<Story> {
  const normalizedPath = await normalizePath(path, options?.base);
  const source = await (options?.loadSource ?? loadSource)(normalizedPath);
  return fromCompiled(compileStory(await parseStorySource(source, { ...options, base: normalizedPath }), options));
}
