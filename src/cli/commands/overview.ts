import { createRequire } from "module";
import { parseStorySource } from "../../core/parser.js";
import type { ParsedSection } from "../../core/parser.js";
import { loadSource, normalizePath } from "../../utils/index.js";

const require = createRequire(import.meta.url);
const { wordsCount } = require("words-count") as { wordsCount: (text: string) => number };

export interface OverviewCommandOptions {
  /** Show cumulative word counts. Default: false. */
  showWords?: boolean;
  /** Show explicit `#id` suffixes. Default: false. */
  showIds?: boolean;
  /** Maximum tree depth (1-based). Omit for unlimited. */
  depth?: number;
}

/** Count words in text after stripping Handlebars templates. */
function countWords(text: string): number {
  const cleanText = text.replace(/\{\{\{.*?\}\}\}/g, "").replace(/\{\{.*?\}\}/g, "");
  return wordsCount(cleanText);
}

/**
 * Compute cumulative word counts for every section in a single bottom-up pass.
 * Returns a map from ParsedSection → cumulative word count.
 */
function computeWordCounts(root: ParsedSection): WeakMap<ParsedSection, number> {
  const counts = new WeakMap<ParsedSection, number>();

  function walk(section: ParsedSection): number {
    let count = countWords(section.template);
    for (const child of section.children ?? []) {
      count += walk(child);
    }
    counts.set(section, count);
    return count;
  }

  walk(root);
  return counts;
}

/** Format a word count for display. */
function formatWordCount(count: number): string {
  return count.toLocaleString();
}

/** A titled section with the titled sections below it. */
interface DisplayNode {
  section: ParsedSection;
  children: DisplayNode[];
}

/**
 * The sections the tree view shows: titled ones only. An untitled section —
 * one opened by a separator, or a heading written for navigation alone — is
 * folded into the nearest titled ancestor, so its sections move up one level.
 */
function displayTree(section: ParsedSection): DisplayNode[] {
  const nodes: DisplayNode[] = [];
  for (const child of section.children ?? []) {
    if (child.title) {
      nodes.push({ section: child, children: displayTree(child) });
    } else {
      nodes.push(...displayTree(child));
    }
  }
  return nodes;
}

export async function overviewCommand(storyPath: string, options: OverviewCommandOptions = {}): Promise<void> {
  const showWords = options.showWords ?? false;
  const showIds = options.showIds ?? false;
  const maxDepth = options.depth;

  // Parsing alone is enough here: it leaves the section bodies as written, so
  // a story with a broken template still lists fine.
  const normalizedPath = await normalizePath(storyPath);
  const source = await loadSource(normalizedPath);
  const { metadata, root } = await parseStorySource(source, { base: normalizedPath });

  // Compute all word counts once
  const wordCounts = showWords ? computeWordCounts(root) : null;

  // Print story title (with total word count if enabled)
  const title = metadata?.title ?? root.title;
  if (wordCounts) {
    const total = wordCounts.get(root)!;
    console.log(`${title || storyPath}  —  ${formatWordCount(total)} words`);
  } else {
    console.log(title || storyPath);
  }

  // Print children recursively (skip root — it's an auto-generated container).
  // maxDepth === 0 means show nothing below the story title.
  if (maxDepth === undefined || maxDepth > 0) {
    const nodes = displayTree(root);
    for (let i = 0; i < nodes.length; i++) {
      const isLast = i === nodes.length - 1;
      printTree(nodes[i], "", isLast, showIds, wordCounts, maxDepth, 1);
    }
  }
}

function printTree(
  node: DisplayNode,
  prefix: string,
  isLast: boolean,
  showIds: boolean,
  wordCounts: WeakMap<ParsedSection, number> | null,
  maxDepth: number | undefined,
  depth: number,
): void {
  const connector = isLast ? "└── " : "├── ";
  const wordCount = wordCounts?.get(node.section);
  console.log(prefix + connector + formatLabel(node.section, showIds, wordCount));

  // Stop recursing if we've reached the depth limit
  if (maxDepth !== undefined && depth >= maxDepth) {
    return;
  }

  const childPrefix = prefix + (isLast ? "    " : "│   ");
  for (let i = 0; i < node.children.length; i++) {
    const childIsLast = i === node.children.length - 1;
    printTree(node.children[i], childPrefix, childIsLast, showIds, wordCounts, maxDepth, depth + 1);
  }
}

/**
 * Formats a section label for tree display.
 *
 * With `showIds: true`:
 *   - Explicit `{#id}`  →  `Title #id`
 *   - Title-used-as-id  →  `Title`
 *
 * With `showIds: false`:
 *   - Always just the title.
 *
 * Word count is appended when `wordCount` is provided.
 */
function formatLabel(section: ParsedSection, showIds: boolean, wordCount?: number): string {
  const { title, id } = section;

  const label = !showIds || id === title ? title : `${title} #${id}`;

  if (wordCount !== undefined) {
    return `${label}  —  ${formatWordCount(wordCount)} words`;
  }

  return label;
}
