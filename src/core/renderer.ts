import Handlebars from "handlebars/runtime.js";
import type { HelperDeclareSpec, HelperOptions, TemplateDelegate as HandlebarsTemplateDelegate } from "handlebars";

import type { Scope } from "./definitions.js";
import type { PrecompiledTemplate } from "./parser.js";
import {
  assertHelperNames,
  htmlAdapter,
  markdownAdapter,
  type HelperContext,
  type HelperMap,
  type HelperOutput,
  type HelperParam,
  type InputField,
  type InputType,
  type NavChoice,
  type OutputFormat,
  type RenderAdapter,
} from "./adapter.js";

/** Rendering options. */
export interface RenderOptions {
  /** Output adapter: a built-in format name or a custom adapter. Defaults to `"markdown"`. */
  adapter?: OutputFormat | RenderAdapter;
  /**
   * Custom Handlebars helpers available to every template.
   * Names must not collide with the built-in `input`, `nav` and `linebreak` helpers.
   */
  helpers?: HelperMap;
}

/** The rendering result containing rendered text and extracted fields. */
export interface RenderResult {
  /** Rendered output text (Markdown or HTML, depending on the adapter). */
  text: string;
  /** Input fields collected from the template, in order. */
  inputs: InputField[];
  /** Navigation choices collected from the template, in order. */
  navs: NavChoice[];
}

function resolveAdapter(adapter: RenderOptions["adapter"]): RenderAdapter {
  if (adapter === undefined || adapter === "markdown") {
    return markdownAdapter;
  }
  if (adapter === "html") {
    return htmlAdapter;
  }
  return adapter;
}

function toText(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

/**
 * Normalizes the raw arguments Handlebars passes to a helper into a
 * {@link HelperParam}: positional arguments, hash options and block content.
 */
function readParam(rawArgs: unknown[], context: unknown): HelperParam {
  const options = rawArgs[rawArgs.length - 1] as HelperOptions;
  return {
    args: rawArgs.slice(0, rawArgs.length - 1),
    options: (options.hash ?? {}) as Record<string, any>,
    children: options.fn?.(context).trim(),
  };
}

/**
 * Registers the built-in control helpers. Each one parses the template call
 * into structured data, records it for the session, and delegates the markup
 * to the adapter's controls.
 */
function builtinHelpers(adapter: RenderAdapter, inputs: InputField[], navs: NavChoice[]): HelperDeclareSpec {
  return {
    input(...rawArgs: unknown[]) {
      const param = readParam(rawArgs, this);
      const entry = Object.entries(param.options)[0];
      if (!entry) {
        return new Handlebars.SafeString("");
      }
      const [name, value] = entry;
      const field: InputField = { name, type: (param.args[0] as InputType | undefined) ?? "string", value };
      inputs.push(field);
      return new Handlebars.SafeString(adapter.controls.input(field));
    },
    nav(...rawArgs: unknown[]) {
      const param = readParam(rawArgs, this);
      const choice: NavChoice = {
        target: (param.args[0] as string | undefined) ?? null,
        text: param.children ?? "",
      };
      navs.push(choice);
      return new Handlebars.SafeString(adapter.controls.nav(choice));
    },
    linebreak(...rawArgs: unknown[]) {
      const param = readParam(rawArgs, this);
      return new Handlebars.SafeString(adapter.controls.linebreak((param.args[0] as number | undefined) ?? 1));
    },
  };
}

/** Applies a custom helper's return value and records what it contributes. */
function applyOutput(output: HelperOutput, context: HelperContext, inputs: InputField[], navs: NavChoice[]): string {
  if (typeof output === "string") {
    return context.escape(output);
  }
  inputs.push(...(output.inputs ?? []));
  navs.push(...(output.navs ?? []));
  return output.raw ? output.text : context.escape(output.text);
}

/** Registers the host-supplied custom helpers. */
function customHelpers(
  helpers: HelperMap | undefined,
  context: HelperContext,
  inputs: InputField[],
  navs: NavChoice[],
): HelperDeclareSpec {
  const spec: HelperDeclareSpec = {};
  assertHelperNames(helpers);
  for (const [name, fn] of Object.entries(helpers ?? {})) {
    spec[name] = function (...rawArgs: unknown[]) {
      const param = readParam(rawArgs, this);
      return new Handlebars.SafeString(applyOutput(fn(param, context), context, inputs, navs));
    };
  }
  return spec;
}

/**
 * Render functions already evaluated from precompiled sources.
 *
 * Keyed by format and source rather than by object identity, so a payload that
 * is mutated in place (or rebuilt from JSON) can never be served a stale
 * delegate.
 */
const delegateCache = new Map<string, HandlebarsTemplateDelegate>();

/**
 * Turns precompiled Handlebars source into a render function, once per source.
 *
 * `Handlebars.precompile` emits a JavaScript object literal, so evaluating it
 * needs `new Function` — the runtime itself never compiles template strings.
 */
function resolveDelegate(precompiled: PrecompiledTemplate): HandlebarsTemplateDelegate {
  const key = `${precompiled.format}\u0000${precompiled.source}`;
  let delegate = delegateCache.get(key);
  if (!delegate) {
    const spec = new Function(`return (${precompiled.source});`)();
    delegate = Handlebars.template(spec);
    delegateCache.set(key, delegate);
  }
  return delegate;
}

/** Schemes markdown-it refuses by default, plus every `data:` URL that is not an image. */
const UNSAFE_URL = /^\s*(?:javascript|vbscript|file):|^\s*data:(?!image\/(?:gif|png|jpe?g|webp);)/i;

/**
 * Drops `href` / `src` attributes whose target a story value smuggled in.
 *
 * Markdown validated the link target at parse time, when it was still a marker
 * — the real value only lands here, at render time.
 */
function sanitizeUrls(html: string): string {
  return html.replace(/\s(?:href|src)\s*=\s*"[^"]*"/gi, (attribute) => {
    const url = /"([^"]*)"$/.exec(attribute)?.[1] ?? "";
    return UNSAFE_URL.test(url) ? "" : attribute;
  });
}

/** Elements a block that was not taken can leave behind, empty. */
const EMPTY_BLOCK = /<(p|li|ul|ol|blockquote|h[1-6]|tr|tbody)\b[^>]*>\s*<\/\1>/g;

/**
 * Drops elements left empty by a block that was not taken.
 *
 * The parser puts block tags back inside the wrappers around them, so a block
 * that produces nothing leaves its `<li>`, `<p>` or `<tbody>` behind. Tables
 * keep their empty cells: only whole rows and bodies are dropped.
 */
function dropEmptyBlocks(html: string): string {
  let previous: string;
  do {
    previous = html;
    html = html.replace(EMPTY_BLOCK, "");
  } while (html !== previous);
  return html;
}

/**
 * Evaluates a precompiled template with the built-in control helpers and the
 * host-supplied custom helpers, and returns the rendered text with the
 * collected fields and choices.
 *
 * The parser already rendered Markdown and baked in the escaping, so nothing
 * is post-processed here beyond dropping link targets Markdown never got to
 * validate.
 *
 * @throws If the template was precompiled for another format than the adapter's.
 */
export function renderTemplate(
  precompiled: PrecompiledTemplate,
  scope: Scope,
  options: RenderOptions = {},
): RenderResult {
  const adapter = resolveAdapter(options.adapter);
  if (adapter.format !== precompiled.format) {
    throw new Error(
      `Template was precompiled for "${precompiled.format}" but the render adapter is "${adapter.format}" — ` +
        `parse the story with { format: "${adapter.format}" }.`,
    );
  }

  const inputs: InputField[] = [];
  const navs: NavChoice[] = [];

  const context: HelperContext = {
    scope: Object.freeze({ ...scope }),
    format: adapter.format,
    escape: (value) => (adapter.format === "html" ? Handlebars.escapeExpression(toText(value)) : toText(value)),
  };

  const helpers: HelperDeclareSpec = {
    ...builtinHelpers(adapter, inputs, navs),
    ...customHelpers(options.helpers, context, inputs, navs),
  };

  const rendered = resolveDelegate(precompiled)(scope, { helpers });
  const text = adapter.format === "html" ? dropEmptyBlocks(sanitizeUrls(rendered)) : rendered;

  return { text, inputs, navs };
}
