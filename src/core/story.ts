import type { Assets, Metadata } from "./schema.js";
import type { Env, TemplateOptions } from "./definitions.js";
import { Section } from "./section.js";
import type { CompileStoryOptions, CompiledStory } from "./compiler.js";
import type { ParseStoryOptions } from "./parser.js";
import { parseStorySource } from "./parser.js";
import { compileStory } from "./compiler.js";
import { loadSource, normalizePath, parseKeyValuePairs, type TemplateData } from "../utils/index.js";
import { StorySession } from "./session.js";
import type { PlayOptions, StoryDecision, StorySessionSavedData, StoryStep } from "./session.js";

/** Options for the helpers that parse, compile and build a story in one step. */
export type StoryOptions = Partial<ParseStoryOptions & CompileStoryOptions>;

/**
 * Story runtime containing core playback logic.
 * Wraps a root Section tree. Construct via `fromSource(source)`,
 * `fromPath(path)`, `fromCompiled(compiledStory)`, `useInjected()`, or manually.
 */
export class Story {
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

  constructor(root: Section, metadata?: Metadata) {
    this.root = root;
    this.metadata = metadata ?? {};
    this.assets = this.metadata.assets ?? {};
  }

  /**
   * Resolves a target string into a section path from root.
   *
   * - `"a.b.c"` → walked from root as an absolute path
   * - `"b.c"`   → tried relative to current path first, then absolute
   * - `"c"`     → searched: current children → siblings → global
   * - `null`    → end of story (returns null)
   *
   * Returns the path array (from root) or null for end-of-story.
   */
  resolveTarget(target: string | null, currentPath: string[]): string[] | null {
    if (target === null) {
      return null;
    }

    const segments = target.split(".");

    // Multi-segment: try as absolute path from root, then relative, then up ancestors
    if (segments.length > 1) {
      const resolved = this.root.walk(segments);
      if (resolved) {
        return segments;
      }
      // Try relative to current, then walk up ancestors
      const current = this.root.walk(currentPath);
      if (current) {
        const fromCurrent = current.walk(segments);
        if (fromCurrent) {
          return [...currentPath, ...segments];
        }
        // Walk up ancestors to find a match (handles sibling targets like "sibling.child")
        let ancestor = current.parent;
        while (ancestor) {
          const fromAncestor = ancestor.walk(segments);
          if (fromAncestor) {
            return [...ancestor.getPath(), ...segments];
          }
          ancestor = ancestor.parent;
        }
      }
      throw new Error(`Target not found: ${target}`);
    }

    // Single segment
    const id = segments[0];
    const current = this.root.walk(currentPath);

    // 1. Search current section's children
    if (current) {
      const child = current.getChild(id);
      if (child) {
        return [...currentPath, id];
      }

      // 2. Search current's siblings
      if (current.parent) {
        const sibling = current.parent.getChild(id);
        if (sibling) {
          const parentPath = currentPath.slice(0, -1);
          return [...parentPath, id];
        }
      }
    }

    // 3. Search globally across the entire tree
    const globalMatch = this.root.findById(id);
    if (globalMatch) {
      return globalMatch.getPath();
    }

    // 4. Not found — ambiguous or non-existent
    throw new Error(`Target not found: ${target}`);
  }

  /** Creates and returns a new {@link StorySession} for this story. */
  session(savedData?: StorySessionSavedData): StorySession {
    return savedData ? StorySession.fromSaved(this, savedData) : new StorySession(this);
  }

  /**
   * Plays the story, handing the host one decision point at a time.
   *
   * Creates a new session via {@link session} and delegates to
   * {@link StorySession.play}. The session stays internal, so a host that needs
   * to save or load should create one with {@link session} and drive it itself.
   */
  play<E extends Env = Env>(options: PlayOptions<E>): AsyncGenerator<StoryStep, void, StoryDecision> {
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
