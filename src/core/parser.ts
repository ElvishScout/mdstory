import yaml from "js-yaml";
import MarkdownIt from "markdown-it";
import pluginAttrs from "markdown-it-attrs";
import pluginFrontMatter from "markdown-it-front-matter";

import { MetadataSchema, SectionModuleSchema } from "./schema.js";
import type { Asset, Assets, Metadata } from "./schema.js";
import { assertHelperNames } from "./adapter.js";
import { loadSource, mergeScripts, normalizePath, StableIdGenerator } from "../utils/index.js";

interface Heading {
  depth: number;
  id: string;
  title: string;
  /** Line the heading starts on — also the start of the section's `<script>` / `<style>` scope. */
  lineno: number;
  /** First line of the section body: the heading line itself, or the line after it when the title is empty. */
  bodyStart: number;
}
/** A raw `<script>` or `<style>` block with the line range it occupies. */
interface SourceBlock {
  from: number;
  to: number;
  content: string;
}

/** Loads the source text of a path that {@link normalizePath} already normalized. */
export type SourceLoader = (path: string) => string | Promise<string>;

/** Options controlling how a story source is parsed. */
export interface ParseStoryOptions {
  /** Base path or URL that relative `!include()` targets and asset URLs are resolved against. */
  base: string;
  /** Loads the source text of an `!include()` target from its normalized path; defaults to reading the file system or the network. */
  loadSource: SourceLoader;
}

/** A parsed section node — recursive, mirrors the heading hierarchy. */
export interface ParsedSection {
  /** Unique section identifier within its parent (heading id, or generated). */
  id: string;
  /** Heading title text (empty for the root section). */
  title: string;
  /** Raw Markdown/Handlebars body of the section, exactly as written. */
  template: string;
  /** Contents of `<style>` blocks scoped to this section. */
  stylesheets: string[];
  /** Contents of `<script>` blocks scoped to this section. */
  scripts: string[];
  /** Nested child sections. */
  children: ParsedSection[];
}

/** Top-level parse result. */
export interface ParsedStory {
  /** Story metadata collected from front-matter blocks. */
  metadata: Metadata;
  /** Root section holding all top-level (h1) sections. */
  root: ParsedSection;
}

async function expandIncludes(source: string, options: ParseStoryOptions, stack: string[] = []): Promise<string> {
  const lines = source.split("\n");
  const expanded: string[] = [];

  for (const line of lines) {
    const match = /^!include\(\s*(?:"([^"]+)"|'([^']+)')\s*\)\s*$/.exec(line.trim());
    if (!match) {
      expanded.push(line);
      continue;
    }

    const target = match[1] ?? match[2]!;
    const normalizedPath = await normalizePath(target, options.base);

    if (stack.includes(normalizedPath)) {
      throw new Error(`Circular include detected: ${[...stack, normalizedPath].join(" -> ")}`);
    }

    const includedSource = await options.loadSource(normalizedPath);
    expanded.push(
      await expandIncludes(includedSource, { ...options, base: normalizedPath }, [...stack, normalizedPath]),
    );
  }

  return expanded.join("\n");
}

/** Fills in missing parse options with defaults (cwd base, file/URL loader). */
async function resolveParseOptions(options?: Partial<ParseStoryOptions>): Promise<ParseStoryOptions> {
  return {
    base: options?.base ?? (await normalizePath("./")),
    loadSource: options?.loadSource ?? ((path) => loadSource(path)),
  };
}

/**
 * Normalizes every asset URL against the story's base, the same way
 * `!include()` targets are; `mime` is never touched.
 */
async function normalizeAssets(assets: Assets | undefined, base: string): Promise<Assets | undefined> {
  if (!assets) {
    return assets;
  }
  const entries = await Promise.all(
    Object.entries(assets).map(
      async ([name, asset]): Promise<[string, Asset]> => [name, { ...asset, url: await normalizePath(asset.url, base) }],
    ),
  );
  return Object.fromEntries(entries);
}

/** Recursively validates the modules of a ParsedSection tree after placeholder IDs are replaced. */
async function validateModules(section: ParsedSection, path?: string[]): Promise<void> {
  if (section.scripts.length) {
    const merged = await mergeScripts(section.scripts, path);
    SectionModuleSchema.parse(merged);
    assertHelperNames(merged.helpers);
  }
  // The root section itself carries no path, so its module ids stay unprefixed.
  const childPath = [...(path ?? []), section.id];
  for (const child of section.children) {
    await validateModules(child, childPath);
  }
}

/** Validates that every full-path (dot-joined ancestor → descendant) is unique. */
function validatePaths(section: ParsedSection, parentPath: string, seen: Set<string>): void {
  const fullPath = parentPath ? `${parentPath}.${section.id}` : section.id;
  if (seen.has(fullPath)) {
    throw new Error(`Duplicated section path found: ${fullPath}`);
  }
  seen.add(fullPath);
  for (const child of section.children) {
    validatePaths(child, fullPath, seen);
  }
}

/**
 * Parses a Markdown-formatted story source into a recursive Section tree.
 *
 * Heading levels map to nesting depth:
 * - h1 → depth 1 (child of root)
 * - h2 → depth 2 (child of h1)
 * - h3 → depth 3 (child of h2)
 * - ... and so on (h4/h5/h6 supported)
 *
 * Content before the first h1 belongs to the root section.
 *
 * Section bodies come back exactly as written; `compileStory` turns them into
 * precompiled templates for an output format.
 */
export async function parseStorySource(source: string, options?: Partial<ParseStoryOptions>): Promise<ParsedStory> {
  const parseOptions = await resolveParseOptions(options);

  const PLACEHOLDER_PREFIX = "PLACEHOLDER_";
  const idGenerator = new StableIdGenerator();
  let placeholderIndex = 0;
  const nextPlaceholderId = () => `${PLACEHOLDER_PREFIX}${placeholderIndex++}`;
  const isPlaceholder = (id: string) => id.startsWith(PLACEHOLDER_PREFIX);
  const rootPlaceholderId = nextPlaceholderId();

  source = await expandIncludes(source, parseOptions);
  source = source.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");

  const md = new MarkdownIt({ html: true }).use(pluginAttrs).use(pluginFrontMatter, () => {});
  const tokens = md.parse(source, {});

  let metadata = MetadataSchema.parse({});

  const headings: Heading[] = [];
  const scripts: SourceBlock[] = [];
  const styleBlocks: SourceBlock[] = [];
  const frontMatterRanges: [number, number][] = [];

  // ── Pass 1: collect tokens ──────────────────────────────────────────────
  tokens.forEach((token, i) => {
    if (token.type === "front_matter" && token.meta) {
      const frontMatter = MetadataSchema.parse(yaml.load(token.meta));
      Object.assign(metadata, frontMatter);
      if (token.map) {
        frontMatterRanges.push([token.map[0], token.map[1]]);
      }
    } else if (token.type === "heading_open" && /^h[1-6]$/.test(token.tag) && token.level === 0 && token.map) {
      const depth = parseInt(token.tag.charAt(1), 10);
      let id = token.attrGet("id");
      let title = "";
      const nextToken = tokens[i + 1];
      if (nextToken && nextToken.type === "inline") {
        const content = nextToken.content.trim();
        title = content.replace(/(\s*\{[^{}]*\})+$/, "").trim();
        if (!id) {
          id = title;
        }
      }

      if (id) {
        if (id.includes(".")) {
          throw new Error(`Section id must not contain "." to avoid ambiguity: ${id}`);
        }
        idGenerator.reserve(id);
      } else {
        id = nextPlaceholderId();
      }

      const lineno = token.map[0];
      headings.push({ depth, id, title, lineno, bodyStart: title ? lineno : lineno + 1 });
    } else if (token.type === "html_block" && token.map) {
      const matchScript = /^[\s]*<script>(.*)<\/script>[\s]*$/s.exec(token.content);
      if (matchScript) {
        const content = matchScript[1].trim();
        scripts.push({ from: token.map[0], to: token.map[1], content });
      } else {
        const matchStyle = /^[\s]*<style>(.*)<\/style>[\s]*$/s.exec(token.content);
        if (matchStyle) {
          const content = matchStyle[1].trim();
          styleBlocks.push({ from: token.map[0], to: token.map[1], content });
        }
      }
    }
  });

  // Filter out headings that fall within frontmatter ranges
  // (markdown-it may still tokenize frontmatter content as setext headings)
  const filteredHeadings = headings.filter((h) => {
    return !frontMatterRanges.some(([from, to]) => h.lineno >= from && h.lineno < to);
  });

  // ── Pass 2: build the section tree ───────────────────────────────────────
  // The root is a synthetic depth-0 node spanning the whole source, so every
  // section — root included — is built by the same rules in pass 3.
  type SectionNode = { heading: Heading; children: SectionNode[] };

  const rootNode: SectionNode = {
    heading: { depth: 0, id: rootPlaceholderId, title: "", lineno: 0, bodyStart: 0 },
    children: [],
  };
  const stack: SectionNode[] = [rootNode];

  for (const heading of filteredHeadings) {
    // Pop until the stack top is shallower than this heading (root always stays).
    while (stack.length > 1 && stack[stack.length - 1].heading.depth >= heading.depth) {
      stack.pop();
    }

    const node: SectionNode = { heading, children: [] };
    stack[stack.length - 1].children.push(node);
    stack.push(node);
  }

  // ── Pass 3: build ParsedSection tree ──────────────────────────────────────
  // Compute ignored line set (scripts + styles + frontmatter)
  const ignoredLines = new Set<number>();
  for (const [from, to] of [
    ...scripts.map(({ from, to }) => [from, to] as [number, number]),
    ...styleBlocks.map(({ from, to }) => [from, to] as [number, number]),
    ...frontMatterRanges,
  ]) {
    for (let i = from; i < to; i++) {
      ignoredLines.add(i);
    }
  }

  const lines = source.split("\n");

  async function buildSection({ heading, children: childNodes }: SectionNode): Promise<ParsedSection> {
    // Placeholders are resolved here, in document (pre-order) order, so generated ids stay stable.
    const id = isPlaceholder(heading.id) ? idGenerator.next() : heading.id;

    // A section ends where its first child begins; a childless section ends at
    // the next heading that is not nested inside it.
    const endLine = childNodes.length
      ? childNodes[0].heading.lineno
      : (filteredHeadings.find((h) => h.lineno > heading.lineno && h.depth <= heading.depth)?.lineno ?? lines.length);

    const template = lines
      .slice(heading.bodyStart, endLine)
      .filter((_, i) => !ignoredLines.has(heading.bodyStart + i))
      .join("\n")
      .replace(/^\n+/, "");

    // Scope scripts and styles to this section
    const sectionScripts = getBlocksInScope(scripts, heading.lineno, endLine);
    const sectionStyles = getBlocksInScope(styleBlocks, heading.lineno, endLine);

    // Build children recursively
    const children = await Promise.all(childNodes.map((child) => buildSection(child)));

    const section: ParsedSection = {
      id,
      title: heading.title,
      template,
      stylesheets: sectionStyles,
      scripts: sectionScripts,
      children,
    };
    return section;
  }

  const root = await buildSection(rootNode);

  // Validate modules with resolved IDs (matching Section.fromCompiled paths)
  await validateModules(root);

  // ── Pass 4: validate full-path uniqueness ──────────────────────────────────
  validatePaths(root, "", new Set());

  metadata.assets = await normalizeAssets(metadata.assets, parseOptions.base);

  return { metadata, root };
}

function getBlocksInScope(blocks: SourceBlock[], scopeStart: number, scopeEnd: number): string[] {
  return blocks
    .filter((block) => block.from >= scopeStart && block.to <= scopeEnd && block.content)
    .map((block) => block.content);
}
