import yaml from "js-yaml";
import MarkdownIt from "markdown-it";
import pluginAttrs from "markdown-it-attrs";
import pluginFrontMatter from "markdown-it-front-matter";

import { inferAssetMime, MetadataSchema, SectionModuleSchema } from "./schema.js";
import type { Asset, Assets, Metadata, SourceMetadata } from "./schema.js";
import { assertHelperNames } from "./adapter.js";
import { isDangerousKey, loadAsset, loadSource, mergeScripts, normalizePath, StableIdGenerator } from "../utils/index.js";

interface Heading {
  depth: number;
  id?: string;
  title: string;
  /** Line the heading starts on — also the start of the section's `<script>` / `<style>` scope. */
  lineno: number;
  /** First line of the section body: the heading line itself, or the line after it when the title is empty. */
  bodyStart: number;
  /** Whether this is a top-level separator rather than a heading; its depth is decided when the tree is built. */
  chunk: boolean;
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
  stylesheets?: string[];
  /** Contents of `<script>` blocks scoped to this section. */
  scripts?: string[];
  /** Nested child sections. */
  children?: ParsedSection[];
}

/** Top-level parse result. */
export interface ParsedStory {
  /** Story metadata collected from front-matter blocks. */
  metadata?: Metadata;
  /** Root section holding all top-level (h1) sections. */
  root: ParsedSection;
}

/** A front-matter block, with the path or URL its relative URLs resolve against. */
interface FrontMatter {
  text: string;
  base: string;
}

const OPENING_MARKER = /^-{3,}/;
const CLOSING_MARKER = /^ {0,3}(-+)[ \t\r]*$/;

/**
 * Splits a leading front-matter block off an included source: the first line
 * must open with three or more dashes, and a later line must close it with at
 * least as many. Returns the YAML text and the number of lines the block
 * occupies, or `null` when the source does not start with a closed block.
 */
function takeFrontMatter(lines: string[]): { text: string; length: number } | null {
  const opening = OPENING_MARKER.exec(lines[0]);
  if (!opening) {
    return null;
  }
  for (let i = 1; i < lines.length; i++) {
    const closing = CLOSING_MARKER.exec(lines[i]);
    if (closing && closing[1].length >= opening[0].length) {
      return { text: lines.slice(1, i).join("\n"), length: i + 1 };
    }
  }
  return null;
}

/**
 * Splices every `!include()` target into `source`. A front-matter block at the
 * top of an included file is collected into `frontMatters` instead of being
 * spliced in, so it never reaches the templates.
 */
async function expandIncludes(
  source: string,
  options: ParseStoryOptions,
  frontMatters: FrontMatter[],
  stack: string[] = [],
): Promise<string> {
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

    const includedSource = (await options.loadSource(normalizedPath)).replace(/^\ufeff/, "");
    const includedLines = includedSource.split("\n");
    const frontMatter = takeFrontMatter(includedLines);
    if (frontMatter) {
      frontMatters.push({ text: frontMatter.text, base: normalizedPath });
      // Blank lines keep the block from running into the content around it.
      includedLines.fill("", 0, frontMatter.length);
    }
    expanded.push(
      await expandIncludes(includedLines.join("\n"), { ...options, base: normalizedPath }, frontMatters, [
        ...stack,
        normalizedPath,
      ]),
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

/** Resolves assets relative to the declaring file and consumes the parse-only embed flag. */
async function normalizeAssets(assets: NonNullable<SourceMetadata["assets"]>, base: string): Promise<Assets> {
  const entries = await Promise.all(
    Object.entries(assets).map(async ([name, { embed, ...asset }]): Promise<[string, Asset]> => {
      const url = await normalizePath(asset.url, base);
      if (!embed) {
        return [name, { ...asset, url }];
      }
      try {
        const { base64, contentType } = await loadAsset(url);
        const mime = asset.mime || contentType || inferAssetMime(url) || "application/octet-stream";
        return [name, { url: `data:${mime};base64,${base64}`, mime }];
      } catch (err) {
        throw new Error(`Failed to embed asset "${name}" from ${url}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }),
  );
  return Object.fromEntries(entries);
}

/** Recursively validates the modules of a ParsedSection tree after placeholder IDs are replaced. */
async function validateModules(section: ParsedSection, path?: string[]): Promise<void> {
  if (section.scripts?.length) {
    const merged = await mergeScripts(section.scripts, path);
    SectionModuleSchema.parse(merged);
    assertHelperNames(merged.helpers);
  }
  // The root section itself carries no path, so its module ids stay unprefixed.
  const childPath = [...(path ?? []), section.id];
  for (const child of section.children ?? []) {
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
  for (const child of section.children ?? []) {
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
 * A top-level thematic break (`---`, `***`, `___`) opens an untitled child
 * section of the section it appears in; that section is always a leaf.
 *
 * Content before the first h1 belongs to the root section.
 *
 * A section is named by `{#id}` at the end of its heading, or — for a section
 * without a heading, or one whose heading carries no id — by an attrs-only
 * paragraph that opens its body. That paragraph is not part of the body.
 *
 * Section bodies come back exactly as written; `compileStory` turns them into
 * precompiled templates for an output format.
 */
export async function parseStorySource(source: string, options?: Partial<ParseStoryOptions>): Promise<ParsedStory> {
  const parseOptions = await resolveParseOptions(options);

  const idGenerator = new StableIdGenerator();
  const includedFrontMatters: FrontMatter[] = [];
  source = await expandIncludes(source, parseOptions, includedFrontMatters);
  source = source.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");

  const md = new MarkdownIt({ html: true }).use(pluginAttrs).use(pluginFrontMatter, () => {});
  const tokens = md.parse(source, {});

  const lines = source.split("\n");
  const headings: Heading[] = [];
  const scripts: SourceBlock[] = [];
  const styleBlocks: SourceBlock[] = [];
  const frontMatterRanges: [number, number][] = [];
  /** Lines of the `{#id}` paragraphs that named a section; they are not part of any body. */
  const sectionIdRanges: [number, number][] = [];
  /** Front-matter blocks in document order: the main file's first, then every included file's. */
  const frontMatters: FrontMatter[] = [];

  // ── Pass 1: collect tokens ──────────────────────────────────────────────
  tokens.forEach((token, i) => {
    if (token.type === "front_matter" && token.meta) {
      frontMatters.push({ text: token.meta, base: parseOptions.base });
      if (token.map) {
        frontMatterRanges.push([token.map[0], token.map[1]]);
      }
    } else if (token.type === "heading_open" && /^h[1-6]$/.test(token.tag) && token.level === 0 && token.map) {
      const depth = parseInt(token.tag.charAt(1), 10);
      let title = "";
      const nextToken = tokens[i + 1];
      if (nextToken && nextToken.type === "inline") {
        const content = nextToken.content.trim();
        title = content.replace(/(\s*\{[^{}]*\})+$/, "").trim();
      }

      const lineno = token.map[0];
      headings.push({
        depth,
        id: token.attrGet("id") ?? undefined,
        title,
        lineno,
        bodyStart: title ? lineno : lineno + 1,
        chunk: false,
      });
    } else if (token.type === "hr" && token.level === 0 && token.map) {
      // A top-level separator opens an untitled section; its depth comes from the section it appears in.
      const lineno = token.map[0];
      headings.push({ depth: 0, title: "", lineno, bodyStart: lineno + 1, chunk: true });
    } else if (token.type === "paragraph_open" && token.map) {
      // An attrs-only paragraph that opens a section body names that section:
      // `{#id}` under a heading or a separator, with nothing but blank lines between.
      const heading = headings[headings.length - 1];
      const inline = tokens[i + 1];
      const id = token.attrGet("id");
      if (
        id &&
        heading &&
        !heading.id &&
        inline?.type === "inline" &&
        /^\s*\{[^{}]*\}\s*$/.test(inline.content) &&
        lines.slice(heading.lineno + 1, token.map[0]).every((line) => !line.trim())
      ) {
        heading.id = id;
        sectionIdRanges.push([token.map[0], token.map[1]]);
      }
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

  // ── Metadata: every front-matter block in document order ─────────────────
  // A later block overrides an earlier key; each block's assets are normalized
  // against the file that declared them.
  const blocks = [...frontMatters, ...includedFrontMatters];
  let metadata: Metadata | undefined;
  if (blocks.length) {
    metadata = MetadataSchema.parse({});
    for (const { text, base } of blocks) {
      let frontMatter: SourceMetadata;
      try {
        frontMatter = MetadataSchema.parse(yaml.load(text));
      } catch (err) {
        // An included file may open with a page separator: say which file was read as front matter.
        throw new Error(`Invalid front matter in ${base}: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (frontMatter.assets) {
        frontMatter.assets = await normalizeAssets(frontMatter.assets, base);
      }
      Object.assign(metadata, frontMatter);
    }
  }

  // Filter out headings that fall within frontmatter ranges
  // (markdown-it may still tokenize frontmatter content as setext headings)
  const filteredHeadings = headings.filter((h) => {
    return !frontMatterRanges.some(([from, to]) => h.lineno >= from && h.lineno < to);
  });

  // Reserve every written id before any id is generated, so a generated id can
  // never collide with an id that appears further down the document.
  for (const heading of filteredHeadings) {
    const id = heading.id || heading.title;
    if (id) {
      if (id.includes(".")) {
        throw new Error(`Section id must not contain "." to avoid ambiguity: ${id}`);
      }
      if (isDangerousKey(id)) {
        throw new Error(`Section id is reserved: ${id}`);
      }
      idGenerator.reserve(id);
    }
  }

  // ── Pass 2: build the section tree ───────────────────────────────────────
  // The root is a synthetic depth-0 node spanning the whole source, so every
  // section — root included — is built by the same rules in pass 3.
  // `index` is the heading's position in `filteredHeadings`, which pass 3 needs
  // to start looking for a section's end where the section itself starts.
  type SectionNode = { heading: Heading; children: SectionNode[]; index: number };

  const rootNode: SectionNode = {
    heading: { depth: 0, title: "", lineno: 0, bodyStart: 0, chunk: false },
    children: [],
    index: -1,
  };
  const stack: SectionNode[] = [rootNode];

  filteredHeadings.forEach((heading, index) => {
    // A section opened by a separator is a leaf: whatever follows it closes it first.
    while (stack.length > 1 && stack[stack.length - 1].heading.chunk) {
      stack.pop();
    }

    if (heading.chunk) {
      // One level below the section it appears in, so it never closes that section.
      const parent = stack[stack.length - 1];
      const node: SectionNode = { heading: { ...heading, depth: parent.heading.depth + 1 }, children: [], index };
      parent.children.push(node);
      stack.push(node);
      return;
    }

    // Pop until the stack top is shallower than this heading (root always stays).
    while (stack.length > 1 && stack[stack.length - 1].heading.depth >= heading.depth) {
      stack.pop();
    }

    const node: SectionNode = { heading, children: [], index };
    stack[stack.length - 1].children.push(node);
    stack.push(node);
  });

  // ── Pass 3: build ParsedSection tree ──────────────────────────────────────
  // Compute ignored line set (scripts + styles + frontmatter + section id lines)
  const ignoredLines = new Set<number>();
  for (const [from, to] of [
    ...scripts.map(({ from, to }) => [from, to] as [number, number]),
    ...styleBlocks.map(({ from, to }) => [from, to] as [number, number]),
    ...frontMatterRanges,
    ...sectionIdRanges,
  ]) {
    for (let i = from; i < to; i++) {
      ignoredLines.add(i);
    }
  }

  /**
   * The line a childless section ends on: the first heading after it that is
   * not nested inside it, or — for a section opened by a separator, which is
   * always a leaf — at whatever comes next.
   *
   * The scan starts at the section's own position in `filteredHeadings`. A
   * search from the front of the list would reject every earlier heading first,
   * which costs one pass over the whole list per section — a story with N
   * sections would spend N²/2 predicate calls here.
   */
  function findEndLine(heading: Heading, index: number): number {
    for (let i = index + 1; i < filteredHeadings.length; i++) {
      const next = filteredHeadings[i];
      if (next.lineno > heading.lineno && (heading.chunk || (!next.chunk && next.depth <= heading.depth))) {
        return next.lineno;
      }
    }
    return lines.length;
  }

  async function buildSection({ heading, children: childNodes, index }: SectionNode): Promise<ParsedSection> {
    // Written ids were reserved up front; the rest are generated here, in
    // document (pre-order) order, so generated ids stay stable. Ids are handed
    // out before the first `await`, which keeps that order deterministic.
    const id = heading.id || heading.title || idGenerator.next();

    // A section ends where its first child begins; a childless section ends at
    // the next heading that is not nested inside it.
    const endLine = childNodes.length ? childNodes[0].heading.lineno : findEndLine(heading, index);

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
      stylesheets: sectionStyles.length ? sectionStyles : undefined,
      scripts: sectionScripts.length ? sectionScripts : undefined,
      children: children.length ? children : undefined,
    };
    return section;
  }

  const root = await buildSection(rootNode);

  // Validate modules with resolved IDs (matching Section.fromCompiled paths)
  await validateModules(root);

  // ── Pass 4: validate full-path uniqueness ──────────────────────────────────
  validatePaths(root, "", new Set());

  return { metadata, root };
}

function getBlocksInScope(blocks: SourceBlock[], scopeStart: number, scopeEnd: number): string[] {
  return blocks
    .filter((block) => block.from >= scopeStart && block.to <= scopeEnd && block.content)
    .map((block) => block.content);
}
