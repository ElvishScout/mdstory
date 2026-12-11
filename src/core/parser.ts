import yaml from "js-yaml";
import MarkdownIt from "markdown-it";
import pluginFrontMatter from "markdown-it-front-matter";
import pluginAttrs from "markdown-it-attrs";
import pluginMark from "markdown-it-mark";
import Handlebars from "handlebars";

import { MetadataSchema, SectionModuleSchema } from "./schema.js";
import type { Metadata } from "./schema.js";
import { assertHelperNames } from "./adapter.js";
import type { OutputFormat } from "./adapter.js";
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

/** Resolves an `!include()` target path into story source text. */
export type IncludeResolver = (path: string) => string | Promise<string>;
/**
 * Receives the raw Markdown/Handlebars body of every section, right after the
 * section is built. The body is not kept on the parsed section — this is the
 * only way tooling can inspect the source text.
 */
export type TemplateVisitor = (template: string, section: ParsedSection) => void;
/** Options controlling how a story source is parsed. */
export interface ParseStoryOptions {
  /** Base path or URL that relative `!include()` targets are resolved against. */
  base: string;
  /** Loader used to fetch `!include()` targets and other referenced sources. */
  resolveInclude: IncludeResolver;
  /** Output format every section template is precompiled for. Defaults to `"markdown"`. */
  format: OutputFormat;
  /** Called with every section's raw template body, right after the section is built. */
  onTemplate?: TemplateVisitor;
  /**
   * Compile every section template. Defaults to `true`; set it to `false` for
   * tooling that only inspects the source (the sections then carry an empty
   * precompiled template and cannot be rendered).
   */
  precompile: boolean;
}

/** A section template precompiled by Handlebars for one output format. */
export interface PrecompiledTemplate {
  /** Format the template was compiled for — escaping is baked into `source`. */
  format: OutputFormat;
  /** JavaScript source emitted by `Handlebars.precompile`, evaluated by `handlebars/runtime`. */
  source: string;
}

/** MarkdownIt instance that renders section bodies to HTML. Parse time only — the runtime ships no Markdown engine. */
const mdHtml = new MarkdownIt({ html: true }).use(pluginAttrs).use(pluginMark);

// ── Markdown rendering ───────────────────────────────────────────────────────
//
// Markdown and Handlebars are two grammars over one text, and this module
// settles the overlap between them at parse time:
//
//  1. every expression is located (`collectExpressions`);
//  2. block tags and comments that own their line are taken out of the source
//     (`stripSource`), so Markdown sees the body a Handlebars block would have
//     produced — a table keeps its rows, a list keeps its items;
//  3. Markdown renders, and each tag goes back at a token boundary
//     (`planInsertions`, `renderWithInsertions`), so Handlebars repeats
//     fragments of the rendered markup instead of whole blocks.
//
// Invariants worth keeping:
//  - a tag only goes back where it cannot cut an element in half: a boundary
//    inside a paragraph, a table row or a fence, or a segment that does not
//    open and close everything on its own, sends the whole block back to
//    masking;
//  - what is masked stays an HTML comment, which Markdown keeps in a block of
//    its own — the output is balanced either way, at the price of repeating a
//    wrapper;
//  - a body that is one list, quote, paragraph or table body is entered rather
//    than repeated (`DESCENDABLE`).
//
// Known limits, by design:
//  - a body of several top-level blocks is still repeated as a whole by
//    `{{#each}}`;
//  - a whole table wrapped in a loop stays N tables, because entering it would
//    repeat its `<thead>`;
//  - a boundary inside a paragraph yields two paragraphs where running
//    Handlebars first would have produced one.

/** Position inside a template as Handlebars reports it: 1-based line, 0-based column. */
interface AstPosition {
  line: number;
  column: number;
}

/**
 * The parts of the Handlebars syntax tree this module reads. The shipped
 * typings promise a location and both branches on every block; the parser
 * leaves the location out of an empty branch, so the walk checks for it.
 */
interface AstNode {
  type: string;
  loc?: { start: AstPosition; end: AstPosition };
}

interface AstProgram extends AstNode {
  body: AstNode[];
}

interface AstBlock extends AstNode {
  path?: { original?: string };
  name?: { original?: string };
  program?: AstProgram;
  inverse?: AstProgram;
}

/** What a block tag does to the structure around it. */
interface BlockTag {
  kind: "open" | "close" | "else";
  name: string;
}

/** Offset every line of `template` starts at. */
function lineStarts(template: string): number[] {
  const starts = [0];
  for (let at = template.indexOf("\n"); at !== -1; at = template.indexOf("\n", at + 1)) {
    starts.push(at + 1);
  }
  return starts;
}

/** Index of the line `offset` falls on. */
function lineAt(starts: number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (starts[middle] <= offset) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low;
}

/** What shares the line of the expression spanning `start`…`end`. */
function restOf(template: string, start: number, end: number): Expression["rest"] {
  const before = template.slice(template.lastIndexOf("\n", start - 1) + 1, start);
  const lineEnd = template.indexOf("\n", end);
  const after = template.slice(end, lineEnd === -1 ? template.length : lineEnd);
  if (!/^\s*$/.test(before)) {
    return "other";
  }
  if (/^\s*$/.test(after)) {
    return "none";
  }
  return /^\s*\{[^{}]*\}\s*$/.test(after) ? "attrs" : "other";
}

/** One Handlebars expression found in a template body. */
interface Expression {
  start: number;
  end: number;
  source: string;
  /** What else shares its line: nothing, a trailing markdown-it-attrs block, or other content. */
  rest: "none" | "attrs" | "other";
  /** Index of the line the expression starts on. */
  line: number;
  /** What the expression does to the block structure, or `null` when it opens none. */
  tag: BlockTag | null;
  /** True for a comment — taken out of the source like a tag, but paired with nothing. */
  comment: boolean;
  /** True for a span whose tags cannot be told apart, so it is masked as a whole. */
  whole: boolean;
}

/** Per line: whether it sits inside a fenced code block. */
function fencedLines(template: string): boolean[] {
  const flags: boolean[] = [];
  let fence: string | null = null;
  for (const raw of template.split("\n")) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(raw)?.[1];
    const closes = fence !== null && marker !== undefined && marker[0] === fence && /^\s*$/.test(raw.slice(raw.indexOf(marker) + marker.length));
    if (closes) {
      fence = null;
    } else if (fence === null && marker) {
      fence = marker[0];
    }
    flags.push(fence !== null || closes);
  }
  return flags;
}

/** Node types that open a block and close it with a tag of their own. */
const BLOCK_NODES = new Set(["BlockStatement", "PartialBlockStatement", "DecoratorBlock"]);

/**
 * Finds every Handlebars expression in a template body, with what it does to
 * the block structure.
 *
 * The expressions come out of the syntax tree Handlebars parses itself, so
 * string literals, comments, raw blocks and `{{else if}}` chains need no
 * rules of their own here. Only the block tags have to be located: a tag is
 * what lies between the end of the last statement of one branch and the
 * start of the first statement of the next, and a block that cannot be taken
 * apart that way is reported as one span.
 */
function collectExpressions(template: string): Expression[] {
  const tree = Handlebars.parseWithoutProcessing(template) as unknown as AstProgram;
  const starts = lineStarts(template);
  const at = (position: AstPosition) => starts[position.line - 1] + position.column;

  const found: Expression[] = [];
  const add = (start: number, end: number, tag: BlockTag | null, comment = false, whole = false): void => {
    if (end <= start) {
      return;
    }
    found.push({
      start,
      end,
      source: template.slice(start, end),
      rest: restOf(template, start, end),
      line: lineAt(starts, start),
      tag,
      comment,
      whole,
    });
  };

  /** Walks the statements of one branch; `chained` is the block that opens it, if any. */
  const walkItems = (items: AstNode[], chained?: AstNode): void => {
    for (const item of items) {
      if (item.type === "ContentStatement" || !item.loc) {
        continue;
      }
      if (BLOCK_NODES.has(item.type)) {
        walkBlock(item as AstBlock, item === chained);
      } else {
        add(at(item.loc.start), at(item.loc.end), null, item.type === "CommentStatement");
      }
    }
  };

  /**
   * `chained` marks a block that continues an `{{else if …}}` chain: it opens
   * where the parent's `{{else}}` does and is closed by the parent, so its
   * opening tag is an `else` and it has no closing tag of its own.
   */
  const walkBlock = (node: AstBlock, chained: boolean): void => {
    const start = at(node.loc!.start);
    const end = at(node.loc!.end);

    // `{{{{raw}}}}…{{{{/raw}}}}` is one span — Handlebars never parses what is inside it.
    if (template.startsWith("{{{{", start)) {
      add(start, end, null, false, true);
      return;
    }

    const branches = [node.program, node.inverse]
      .filter((branch): branch is AstProgram => branch != null)
      .map((branch) => branch.body.filter((item) => item.loc !== undefined));

    // A branch without a statement leaves the tags around it touching, so the
    // block is masked as a whole rather than taken apart.
    if (branches.some((items) => items.length === 0)) {
      add(start, end, null, false, true);
      return;
    }

    const name = node.path?.original ?? node.name?.original ?? "";
    const tags: [number, number, BlockTag][] = [];
    const chains: (AstNode | undefined)[] = [];
    let previous = start;
    let sound = true;

    branches.forEach((items, index) => {
      const first = items[0];
      const firstStart = at(first.loc!.start);
      // A block opening exactly where the tag does continues the chain, and
      // nothing else may follow it in that branch.
      const continues = index > 0 && BLOCK_NODES.has(first.type) && firstStart === previous;
      const chain = continues && items.length === 1;

      if (firstStart < previous || (continues && !chain)) {
        sound = false;
      }
      if (!chain) {
        tags.push([previous, firstStart, index === 0 && !chained ? { kind: "open", name } : { kind: "else", name: "" }]);
      }
      chains.push(chain ? first : undefined);
      previous = at(items[items.length - 1].loc!.end);
    });

    if (chained ? previous !== end : previous > end) {
      sound = false;
    }
    if (!chained) {
      tags.push([previous, end, { kind: "close", name }]);
    }

    // What is left of a block whose tags could not be told apart is masked whole.
    if (!sound) {
      add(start, end, null, false, true);
      return;
    }

    tags.forEach(([from, to, tag]) => add(from, to, tag));
    branches.forEach((items, index) => walkItems(items, chains[index]));
  };

  walkItems(tree.body);

  found.sort((a, b) => a.start - b.start);
  for (let i = 1; i < found.length; i++) {
    if (found[i].start < found[i - 1].end) {
      throw new Error(`Handlebars tags overlap: ${found[i - 1].source} and ${found[i].source}`);
    }
  }
  return found;
}

/** A block tag taken out of the source, and the line of the stripped source its body starts (or ends) at. */
interface Slot {
  /** Index of the expression in the collected list. */
  index: number;
  kind: "open" | "close" | "else";
  name: string;
  line: number;
}

/** The source Markdown renders from, plus the block tags that were taken out of it. */
interface StrippedSource {
  source: string;
  slots: Slot[];
}

/**
 * Builds the source Markdown renders from.
 *
 * A block tag or comment that owns its line is removed entirely, so the lines
 * around it join up the way they would have after Handlebars evaluated it — a
 * table keeps its rows, a list keeps its items, a quote keeps its paragraphs.
 * Everything else is masked with alphanumeric text, which survives escaping,
 * code spans and URL normalization. Tags listed in `keep` are masked as HTML
 * comments instead, which leaves them in a block of their own when they cannot
 * be put back afterwards.
 */
function stripSource(
  template: string,
  found: Expression[],
  fences: boolean[],
  text: string,
  keep: Set<number>,
): StrippedSource {
  const slots: Slot[] = [];
  let source = "";
  let cursor = 0;
  let line = 0;

  const emit = (chunk: string) => {
    line += chunk.split("\n").length - 1;
    source += chunk;
  };

  found.forEach((expression, i) => {
    const { tag } = expression;
    const structural = tag !== null || expression.comment || expression.whole;
    const ownLine = expression.rest !== "other";
    const outsideFence = !fences[expression.line];

    if (structural && ownLine && outsideFence && !expression.whole && !keep.has(i)) {
      const lineStart = template.lastIndexOf("\n", expression.start - 1) + 1;
      emit(template.slice(cursor, lineStart));
      if (tag) {
        slots.push({ index: i, kind: tag.kind, name: tag.name, line });
      }
      cursor = nextLineStart(template, expression.end);
      return;
    }

    emit(template.slice(cursor, expression.start));
    const asComment = structural && ownLine && outsideFence;
    emit(asComment ? `<!--${text}${i}${text}-->` : `${text}${i}${text}`);
    // An attrs block on a comment-masked line can no longer attach to anything.
    cursor = asComment && expression.rest === "attrs" ? lineEndOf(template, expression.end) : expression.end;
  });

  emit(template.slice(cursor));
  return { source, slots };
}

/** Index of the end of the line containing `offset`, excluding the newline. */
function lineEndOf(template: string, offset: number): number {
  const lineEnd = template.indexOf("\n", offset);
  return lineEnd === -1 ? template.length : lineEnd;
}

/** Index of the start of the line after the one containing `offset`. */
function nextLineStart(template: string, offset: number): number {
  const lineEnd = template.indexOf("\n", offset);
  return lineEnd === -1 ? template.length : lineEnd + 1;
}

type Token = ReturnType<typeof mdHtml.parse>[number];

/** Wrappers a block body descends into, so iterations contribute content instead of a copy of the wrapper. */
const DESCENDABLE = new Set([
  "bullet_list_open",
  "ordered_list_open",
  "blockquote_open",
  "paragraph_open",
  "tbody_open",
]);

/** Tokens a boundary may fall inside; anything else (a paragraph, a row, a fence) cannot be cut. */
const CONTAINERS = new Set([
  "bullet_list_open",
  "ordered_list_open",
  "blockquote_open",
  "list_item_open",
  "table_open",
  "tbody_open",
  "thead_open",
]);

/** Index of the token closing the element opened at `open`, or -1. */
function matchingClose(tokens: Token[], open: number): number {
  const closeType = tokens[open].type.replace(/_open$/, "_close");
  const level = tokens[open].level;
  for (let i = open + 1; i < tokens.length; i++) {
    if (tokens[i].type === closeType && tokens[i].level === level) {
      return i;
    }
  }
  return -1;
}

/** Index of the token opening the element closed at `close`, or -1. */
function matchingOpen(tokens: Token[], close: number): number {
  const openType = tokens[close].type.replace(/_close$/, "_open");
  const level = tokens[close].level;
  for (let i = close - 1; i >= 0; i--) {
    if (tokens[i].type === openType && tokens[i].level === level) {
      return i;
    }
  }
  return -1;
}

/**
 * Innermost container whose source range strictly contains `line`, or -1 when
 * the line falls between blocks. `null` when it falls inside something that
 * cannot be cut, such as a paragraph or a table row.
 */
function containerAt(tokens: Token[], line: number): number | null {
  let innermost = -1;
  for (let i = 0; i < tokens.length; i++) {
    const map = tokens[i].map;
    if (!map || map[0] >= line || map[1] <= line) {
      continue;
    }
    if (!CONTAINERS.has(tokens[i].type)) {
      return null;
    }
    if (innermost === -1 || map[0] >= tokens[innermost].map![0]) {
      innermost = i;
    }
  }
  return innermost;
}

/**
 * Token index where the content of `line` starts, looking inside `container`
 * when the line falls within one.
 */
function contentStart(tokens: Token[], line: number, container: number): number {
  for (let i = container + 1; i < tokens.length; i++) {
    const map = tokens[i].map;
    if (map && map[0] >= line) {
      return i;
    }
  }
  return container === -1 ? tokens.length : matchingClose(tokens, container);
}

/** Token range holding what lies between two block tags that share the same `container`. */
function segmentRange(tokens: Token[], from: number, to: number, container: number): { start: number; end: number } {
  let start = contentStart(tokens, from, container);

  let lastBody = -1;
  tokens.forEach((token, i) => {
    const map = token.map;
    if (map && map[0] >= from && map[1] <= to) {
      lastBody = i;
    }
  });

  let end = start;
  for (let i = lastBody + 1; lastBody !== -1 && i < tokens.length; i++) {
    const token = tokens[i];
    if (token.map && token.map[0] >= to) {
      break;
    }
    // A wrapper that opened before the body does not belong to it.
    if (token.type.endsWith("_close") && matchingOpen(tokens, i) < start) {
      break;
    }
    end = i + 1;
  }

  // A wrapper holding the whole body is entered rather than repeated.
  while (DESCENDABLE.has(tokens[start]?.type)) {
    const close = matchingClose(tokens, start);
    if (close === -1 || close > end || lastBody >= close || tokens[start].map![0] > from) {
      break;
    }
    start += 1;
    end = close;
  }

  return { start, end };
}

/**
 * True when every element opened inside the range is closed inside it, and
 * nothing opened outside is closed inside — the block can be dropped or
 * repeated without leaving half an element behind.
 */
function isBalanced(tokens: Token[], start: number, end: number): boolean {
  const open: number[] = [];
  for (let i = start; i < end; i++) {
    const type = tokens[i].type;
    if (type.endsWith("_open")) {
      open.push(i);
    } else if (type.endsWith("_close")) {
      const match = matchingOpen(tokens, i);
      if (open.length === 0 || open[open.length - 1] !== match) {
        return false;
      }
      open.pop();
    }
  }
  return open.length === 0;
}

/** Where one block tag goes back. */
interface Insertion {
  index: number;
  slot: number;
}

/** Pairs the block tags up and plans where each goes back; tags that cannot be put back are reported. */
function planInsertions(tokens: Token[], slots: Slot[]): { points: Insertion[]; failed: Set<number> } {
  const points: Insertion[] = [];
  const failed = new Set<number>();
  const open: { name: string; members: Slot[] }[] = [];
  const pairs: Slot[][] = [];

  for (const slot of slots) {
    if (slot.kind === "open") {
      open.push({ name: slot.name, members: [slot] });
    } else if (slot.kind === "else") {
      open[open.length - 1]?.members.push(slot);
    } else {
      let depth = -1;
      for (let i = open.length - 1; i >= 0; i--) {
        if (open[i].name === slot.name) {
          depth = i;
          break;
        }
      }
      if (depth === -1) {
        failed.add(slot.index);
        continue;
      }
      const [entry] = open.splice(depth, 1);
      pairs.push([...entry.members, slot]);
    }
  }
  for (const entry of open) {
    entry.members.forEach((slot) => failed.add(slot.index));
  }

  for (const pair of pairs) {
    // A boundary inside a token that cannot be cut, or a segment that would
    // leave half an element behind, sends the whole block back to masking.
    let ok = pair.every((slot) => containerAt(tokens, slot.line) !== null);

    const ranges: { start: number; end: number }[] = [];
    for (let i = 0; ok && i + 1 < pair.length; i++) {
      const range = segmentRange(tokens, pair[i].line, pair[i + 1].line, containerAt(tokens, pair[i].line)!);
      ok = range.start <= range.end && isBalanced(tokens, range.start, range.end);
      ranges.push(range);
    }
    for (let i = 0; ok && i + 1 < ranges.length; i++) {
      ok = ranges[i].end === ranges[i + 1].start;
    }

    if (!ok) {
      pair.forEach((slot) => failed.add(slot.index));
      continue;
    }
    points.push({ index: ranges[0].start, slot: pair[0].index });
    for (let i = 1; i < ranges.length; i++) {
      points.push({ index: ranges[i].start, slot: pair[i].index });
    }
    points.push({ index: ranges[ranges.length - 1].end, slot: pair[pair.length - 1].index });
  }

  points.sort((a, b) => a.index - b.index);
  return { points, failed };
}

/** Renders the tokens, dropping each block tag's marker in at its planned token boundary. */
function renderWithInsertions(tokens: Token[], points: Insertion[], text: string): string {
  let html = "";
  let cursor = 0;
  for (const point of points) {
    html += mdHtml.renderer.render(tokens.slice(cursor, point.index), mdHtml.options, {});
    html += `${text}${point.slot}${text}`;
    cursor = point.index;
  }
  return html + mdHtml.renderer.render(tokens.slice(cursor), mdHtml.options, {});
}

/** Rewrites raw stashes inside `<pre>` / `<code>` to escaped ones, so code samples cannot inject markup. */
function escapeStashesInCode(html: string): string {
  return html.replace(/<(pre|code)\b[^>]*>[\s\S]*?<\/\1>/g, (block) =>
    block.replace(/\{\{\{([\s\S]*?)\}\}\}/g, "{{$1}}").replace(/\{\{&\s*/g, "{{"),
  );
}

/**
 * Renders a section body from Markdown to HTML, leaving Handlebars expressions
 * verbatim so they can still be compiled and evaluated afterwards.
 *
 * Block tags are taken out before Markdown runs and put back at token
 * boundaries afterwards, so Markdown sees the body a Handlebars block would
 * have produced and Handlebars still decides what of it survives.
 */
function renderMarkdown(template: string): string {
  let text = "mdstoryhb";
  while (template.includes(text)) {
    text += "x";
  }

  const found = collectExpressions(template);
  const fences = fencedLines(template);

  let { source, slots } = stripSource(template, found, fences, text, new Set());
  let tokens = mdHtml.parse(source, {});
  let plan = planInsertions(tokens, slots);

  // Tags that cannot be put back keep their line, as a comment block of their own.
  if (plan.failed.size) {
    ({ source, slots } = stripSource(template, found, fences, text, plan.failed));
    tokens = mdHtml.parse(source, {});
    plan = planInsertions(tokens, slots);
  }

  const expression = (id: string) => found[Number(id)].source;

  return escapeStashesInCode(
    renderWithInsertions(tokens, plan.points, text)
      // Comment-masked tags inside code spans and fences come back HTML-escaped.
      .replace(new RegExp(`&lt;!--${text}(\\d+)${text}--&gt;`, "g"), (_, id: string) => expression(id))
      .replace(new RegExp(`<!--${text}(\\d+)${text}-->`, "g"), (_, id: string) => expression(id))
      .replace(new RegExp(`${text}(\\d+)${text}`, "g"), (_, id: string) => expression(id)),
  );
}

/**
 * Precompiles a section template for one output format.
 *
 * Both the escaping and the Markdown rendering are decided here, at parse time:
 * Markdown output keeps values verbatim, HTML output renders the body to HTML
 * and escapes values. A precompiled template can therefore only be rendered by
 * an adapter of the same format, and interpolated values are never Markdown.
 */
export function precompileTemplate(template: string, format: OutputFormat): PrecompiledTemplate {
  const body = format === "html" ? renderMarkdown(template) : template;
  const options = format === "markdown" ? { noEscape: true } : undefined;
  // `precompile` returns the source of a JavaScript object literal; the typings say otherwise.
  const source = Handlebars.precompile(body, options) as unknown as string;
  return { format, source };
}

/** A parsed section node — recursive, mirrors the heading hierarchy. */
export interface ParsedSection {
  /** Unique section identifier within its parent (heading id, or generated). */
  id: string;
  /** Heading title text (empty for the root section). */
  title: string;
  /** Template body of the section, precompiled for {@link ParseStoryOptions.format}. */
  precompiled: PrecompiledTemplate;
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

    const includedSource = await options.resolveInclude(normalizedPath);
    expanded.push(
      await expandIncludes(includedSource, { ...options, base: normalizedPath }, [...stack, normalizedPath]),
    );
  }

  return expanded.join("\n");
}

/** Fills in missing parse options with defaults (cwd base, file/URL loader, markdown format). */
async function resolveParseOptions(options?: Partial<ParseStoryOptions>): Promise<ParseStoryOptions> {
  return {
    base: options?.base ?? (await normalizePath("./")),
    resolveInclude: options?.resolveInclude ?? ((path) => loadSource(path)),
    format: options?.format ?? "markdown",
    onTemplate: options?.onTemplate,
    precompile: options?.precompile ?? true,
  };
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

/** Precompiles one section body, naming the section when Handlebars rejects it. */
function precompileSection(template: string, id: string, format: OutputFormat): PrecompiledTemplate {
  try {
    return precompileTemplate(template, format);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to precompile section "${id}": ${reason}`);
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
      precompiled: parseOptions.precompile
        ? precompileSection(template, id, parseOptions.format)
        : precompileTemplate("", parseOptions.format),
      stylesheets: sectionStyles,
      scripts: sectionScripts,
      children,
    };
    parseOptions.onTemplate?.(template, section);
    return section;
  }

  const root = await buildSection(rootNode);

  // Validate modules with resolved IDs (matching Section.fromParsed paths)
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
