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
function computeWordCounts(root: ParsedSection, templates: WeakMap<ParsedSection, string>): WeakMap<ParsedSection, number> {
  const counts = new WeakMap<ParsedSection, number>();

  function walk(section: ParsedSection): number {
    let count = countWords(templates.get(section) ?? "");
    for (const child of section.children) {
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

export async function overviewCommand(storyPath: string, options: OverviewCommandOptions = {}): Promise<void> {
  const showWords = options.showWords ?? false;
  const showIds = options.showIds ?? false;
  const maxDepth = options.depth;

  // Parsed sections only carry precompiled templates, so the raw bodies are
  // collected through the parser's visitor to count words on. Compilation is
  // skipped: a story with a broken template still lists fine here.
  const normalizedPath = await normalizePath(storyPath);
  const source = await loadSource(normalizedPath);
  const templates = new WeakMap<ParsedSection, string>();
  const { metadata, root } = await parseStorySource(source, {
    base: normalizedPath,
    precompile: false,
    onTemplate: (template, section) => templates.set(section, template),
  });

  // Compute all word counts once
  const wordCounts = showWords ? computeWordCounts(root, templates) : null;

  // Print story title (with total word count if enabled)
  const title = metadata.title ?? root.title;
  if (wordCounts) {
    const total = wordCounts.get(root)!;
    console.log(`${title || storyPath}  —  ${formatWordCount(total)} words`);
  } else {
    console.log(title || storyPath);
  }

  // Print children recursively (skip root — it's an auto-generated container).
  // maxDepth === 0 means show nothing below the story title.
  if (maxDepth === undefined || maxDepth > 0) {
    for (let i = 0; i < root.children.length; i++) {
      const isLast = i === root.children.length - 1;
      printTree(root.children[i], "", isLast, showIds, wordCounts, maxDepth, 1);
    }
  }
}

function printTree(
  section: ParsedSection,
  prefix: string,
  isLast: boolean,
  showIds: boolean,
  wordCounts: WeakMap<ParsedSection, number> | null,
  maxDepth: number | undefined,
  depth: number,
): void {
  const connector = isLast ? "└── " : "├── ";
  const wordCount = wordCounts?.get(section);
  console.log(prefix + connector + formatLabel(section, showIds, wordCount));

  // Stop recursing if we've reached the depth limit
  if (maxDepth !== undefined && depth >= maxDepth) {
    return;
  }

  const childPrefix = prefix + (isLast ? "    " : "│   ");
  for (let i = 0; i < section.children.length; i++) {
    const childIsLast = i === section.children.length - 1;
    printTree(section.children[i], childPrefix, childIsLast, showIds, wordCounts, maxDepth, depth + 1);
  }
}

/**
 * Formats a section label for tree display.
 *
 * With `showIds: true`:
 *   - Explicit `{#id}`  →  `Title #id`
 *   - Title-used-as-id  →  `Title`
 *   - Auto-generated    →  `#id`
 *
 * With `showIds: false`:
 *   - Always just the title (or `#id` for auto-generated).
 *
 * Word count is appended when `wordCount` is provided.
 */
function formatLabel(section: ParsedSection, showIds: boolean, wordCount?: number): string {
  const { title, id } = section;

  let label: string;
  if (!title) {
    label = `#${id}`;
  } else if (!showIds || id === title) {
    label = title;
  } else {
    label = `${title} #${id}`;
  }

  if (wordCount !== undefined) {
    label += `  —  ${formatWordCount(wordCount)} words`;
  }

  return label;
}
