import type { TemplateOptions } from "../core/definitions.js";
import type { CompiledStory } from "../core/compiler.js";

/** Data injected into an HTML template as `window.MDSTORY`. */
export interface TemplateData {
  /** Compiled story to play. */
  compiledStory: CompiledStory;
  /** Template options, e.g. from `mdstory build -O key=value`. */
  options?: TemplateOptions;
  /** Log the current path and merged scope before each render. */
  debug?: boolean;
}

/**
 * Blanks out regions whose contents must not be read as markup — HTML comments
 * and the raw text of `<script>` / `<style>` blocks, including unterminated
 * ones. Every other index is preserved, so a match found in the masked copy
 * maps onto the same position in the original template.
 */
function maskRawText(template: string): string {
  return template.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, (region) =>
    region.replace(/[^\n]/g, " "),
  );
}

/**
 * Injects `data` into an HTML template as a `<script>` tag assigning
 * `window.MDSTORY`, placed just before `</head>` so it runs before any
 * template script. Templates without a `<head>` fall back to before `<body>`,
 * after `<head>`, or the start of the document. Tags inside comments and
 * `<script>` / `<style>` blocks are ignored when locating the insertion point.
 *
 * Undefined fields are omitted from the payload; the two sequences that can
 * break out of the surrounding `<script>` block — `</script` and `<!--` — are
 * escaped, and U+2028 / U+2029 are escaped for pre-ES2019 parsers. Every other
 * `<` is left as it is, which is what script data allows.
 */
export function injectTemplateData(template: string, data: TemplateData): string {
  const payload = JSON.stringify(data)
    // `</script` would end the block and `<!--` would open the escaped state
    // that lets a later `<script` do it. Both escapes are valid in JavaScript
    // and in JSON, so the payload stays parseable either way.
    .replace(/<\/(script)/gi, "<\\/$1")
    .replace(/<!--/g, "<\\u0021--")
    .replace(/\u2028|\u2029/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
  const script = `<script>window.MDSTORY = ${payload};</script>`;

  const insertAt = (index: number) => template.slice(0, index) + script + template.slice(index);
  const masked = maskRawText(template);

  const headClose = /<\/head\s*>/i.exec(masked);
  if (headClose) {
    return insertAt(headClose.index);
  }

  const bodyOpen = /<body(?:\s[^>]*)?>/i.exec(masked);
  if (bodyOpen) {
    return insertAt(bodyOpen.index);
  }

  const headOpen = /<head(?:\s[^>]*)?>/i.exec(masked);
  if (headOpen) {
    return insertAt(headOpen.index + headOpen[0].length);
  }

  return script + template;
}
