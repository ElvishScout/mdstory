import type { TemplateOptions } from "../core/definitions.js";
import type { ParsedStory } from "../core/parser.js";

/**
 * Comment an HTML template must contain inside a `<script>` block;
 * {@link injectTemplateData} replaces it with the injected data and throws
 * when it is missing.
 */
export const TEMPLATE_PLACEHOLDER = "/* __MDSTORY_SCRIPT__ */";

/** Data injected into an HTML template as `window.MDSTORY`. */
export interface TemplateData {
  /** Parsed story to play. */
  parsedStory: ParsedStory;
  /** Template options, e.g. from `mdstory build -O key=value`. */
  options?: TemplateOptions;
  /** Log the current path and merged scope before each render. */
  debug?: boolean;
}

/**
 * Injects `data` into an HTML template by replacing {@link TEMPLATE_PLACEHOLDER}
 * with a statement assigning `window.MDSTORY`. Undefined fields are omitted
 * from the payload; `<` is escaped as `\u003c` so the JSON cannot terminate the
 * surrounding `<script>` block.
 *
 * @throws If the template does not contain the placeholder.
 */
export function injectTemplateData(template: string, data: TemplateData) {
  if (!template.includes(TEMPLATE_PLACEHOLDER)) {
    throw new Error(`Template is missing the ${TEMPLATE_PLACEHOLDER} placeholder.`);
  }

  const injectedScript = `window.MDSTORY = ${JSON.stringify(data)};`;

  // A function replacement keeps `$`-patterns in the story text literal.
  return template.replace(TEMPLATE_PLACEHOLDER, () => injectedScript.replace(/</g, "\\u003c"));
}
