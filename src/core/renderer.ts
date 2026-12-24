import HandlebarsRuntime from "handlebars/runtime.js";
import type { HelperDeclareSpec, HelperOptions, TemplateDelegate as HandlebarsTemplateDelegate } from "handlebars";

import type { Env, Scope } from "./definitions.js";
import type { CompiledTemplate } from "./compiler.js";
import {
  assertHelperNames,
  htmlAdapter,
  markdownAdapter,
  type HelperMap,
  type HelperOutput,
  type HelperParam,
  type InputField,
  type InputType,
  type NavChoice,
  type OutputFormat,
  type RenderAdapter,
} from "./adapter.js";
import { LayeredScopeView } from "./session.js";

// The package ships types for `handlebars/runtime` only, while Node's ESM
// resolver needs the `.js` extension to find the file at all.
const Handlebars = HandlebarsRuntime as unknown as typeof import("handlebars/runtime");

/** Rendering options. `E` is the shape of the host environment the helpers receive. */
export interface RenderOptions<E extends Env = Env> {
  /** Output adapter: a built-in format name or a custom adapter. Defaults to `"markdown"`. */
  adapter?: OutputFormat | RenderAdapter;
  /**
   * Custom Handlebars helpers available to every template.
   * Names must not collide with the built-in `set`, `eval`, `input`, `nav` and
   * `linebreak` helpers.
   */
  helpers?: HelperMap<E>;
  /**
   * Named assets readable underneath the scope while rendering; a scope value
   * of the same name shadows the asset. Read-only: writes land in the scope.
   *
   * Used when a plain scope object is passed; a {@link LayeredScopeView} carries its
   * own assets.
   */
  assets?: Readonly<Scope>;
  /**
   * Arbitrary host-provided objects passed to every custom helper as its
   * second argument. Defaults to an empty object.
   */
  env?: E;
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

/** The escaping function of each output format. */
function escapeHtml(value: unknown): string {
  return Handlebars.escapeExpression(toText(value));
}

function escapeMarkdown(value: unknown): string {
  return toText(value);
}

/** What a single template call supplies to a helper. */
type HelperCall = Pick<HelperParam, "args" | "options" | "children" | "otherwise">;

/** What the helpers of one render record into. */
interface Collectors {
  /** Input fields collected during the render. */
  inputs: InputField[];
  /** Navigation choices collected during the render. */
  navs: NavChoice[];
}

/**
 * Wraps one block program into a thunk: lazy, so the helper decides which
 * branch runs, and cached, so a branch contributes its inputs and navs once.
 */
function renderBranch(program: HelperOptions["fn"] | undefined, context: unknown): (() => string) | undefined {
  if (!program) {
    return undefined;
  }
  let rendered: string | undefined;
  return () => (rendered ??= toText(program(context)).trim());
}

/**
 * Normalizes the raw arguments Handlebars passes to a helper into a
 * {@link HelperCall}: positional arguments, hash options and the block
 * programs.
 */
function readCall(rawArgs: unknown[], context: unknown): HelperCall {
  const options = rawArgs[rawArgs.length - 1] as HelperOptions;
  return {
    args: rawArgs.slice(0, rawArgs.length - 1),
    options: (options.hash ?? {}) as Record<string, any>,
    children: renderBranch(options.fn, context),
    otherwise: renderBranch(options.inverse, context),
  };
}

/** Applies a custom helper's return value and records what it contributes. */
function applyOutput(
  output: Exclude<HelperOutput, undefined>,
  param: HelperParam,
  inputs: InputField[],
  navs: NavChoice[],
): string {
  if (typeof output === "string") {
    return param.escape(output);
  }
  inputs.push(...(output.inputs ?? []));
  navs.push(...(output.navs ?? []));
  return output.raw ? output.text : param.escape(output.text);
}

/** The options object Handlebars appends to every helper call. */
type RawOptions = HelperOptions & { name?: string };

/**
 * Names already reported for one compiled template. An unknown expression is
 * reported the first time a template renders it, not on every render — a story
 * that calls a helper its host does not register would otherwise print the
 * same warning on every step, and the console I/O costs more than the render.
 */
const reportedMissing = new WeakMap<CompiledTemplate, Set<string>>();

/**
 * Handles an expression that resolved to nothing: an unregistered helper or an
 * unknown variable. It renders as nothing instead of failing the render, and it
 * is reported once per template and name.
 *
 * Handlebars routes a plain `{{value}}` through here as well, so an expression
 * with arguments or a hash is reported as a helper and the rest as a variable.
 */
function missingReporter(template: CompiledTemplate): (...rawArgs: unknown[]) => undefined {
  let reported = reportedMissing.get(template);
  if (!reported) {
    reported = new Set();
    reportedMissing.set(template, reported);
  }
  const seen = reported;
  return function missingExpression(...rawArgs: unknown[]): undefined {
    const options = (rawArgs[rawArgs.length - 1] ?? {}) as RawOptions;
    const isHelper = rawArgs.length > 1 || Object.keys(options.hash ?? {}).length > 0;
    const key = `${isHelper ? "helper" : "variable"}:${options.name ?? ""}`;
    if (!seen.has(key)) {
      seen.add(key);
      console.warn(
        isHelper ? `Unknown helper "${options.name}" — the call was ignored.` : `Unknown variable "${options.name}".`,
      );
    }
    // Not an empty string: blockHelperMissing would take it for a context and render the block body.
    return undefined;
  };
}

/**
 * Compiled `{{eval}}` expressions, by source. The expressions are literals in
 * a template, so the cache is bounded by the stories a host renders.
 */
const evalCache = new Map<string, (scope: Readonly<Scope>) => unknown>();

/**
 * Evaluates `expression` as a JavaScript expression against the read-only
 * render context: every scope key is in reach by name, with the assets
 * underneath, and an assignment inside the expression is refused by the
 * context. An unknown name throws a `ReferenceError`, as it would in
 * JavaScript.
 */
function evaluate(expression: string, scope: Readonly<Scope>): unknown {
  let compiled = evalCache.get(expression);
  if (!compiled) {
    // `with` needs a sloppy-mode function, which is what `new Function` gives.
    compiled = new Function("scope", `with (scope) return (${expression});`) as (scope: Readonly<Scope>) => unknown;
    evalCache.set(expression, compiled);
  }
  return compiled(scope);
}

/** Splits the `:name` local-scope prefix off a hash key. */
function parseScopeKey(key: string): { name: string; local: boolean } {
  return key.startsWith(":") ? { name: key.slice(1), local: true } : { name: key, local: false };
}

/**
 * Declares the built-in helpers. Each one parses the template call: `set`
 * writes its hash entries into the view (the `:name` form into the leaf layer
 * alone), `eval` computes a value out of the context, while the controls turn
 * the call into structured data, record it for the session, and delegate the
 * markup to the adapter's controls.
 */
function builtinHelpers(view: LayeredScopeView, collectors: Collectors, adapter: RenderAdapter): HelperDeclareSpec {
  const { controls } = adapter;
  const { inputs, navs } = collectors;
  return {
    set(...rawArgs: unknown[]) {
      const param = readCall(rawArgs, this);
      for (const [key, value] of Object.entries(param.options)) {
        const { name, local } = parseScopeKey(key);
        // One write: the root context reads through the view, so the
        // expressions that follow already see the value. A plain key updates
        // the layer that owns it; a `:key` writes the leaf layer alone, so an
        // ancestor owner keeps its value for the rest of the session.
        view.set(name, value, !local);
      }
    },
    eval(...rawArgs: unknown[]) {
      const args = rawArgs.slice(0, -1);
      if (args.length !== 1 || typeof args[0] !== "string") {
        throw new TypeError('{{eval}} takes one string expression, e.g. {{set total=(eval "a + b")}}.');
      }
      // Handlebars resolves every argument of a call before the helper runs, so
      // an expression sees the context as it was when its own tag started: a
      // value written by an earlier {{set}} tag, never one written by the same
      // tag.
      return evaluate(args[0], view.context(false));
    },
    input(...rawArgs: unknown[]) {
      const param = readCall(rawArgs, this);
      const entry = Object.entries(param.options)[0];
      if (!entry) {
        return;
      }
      const [rawName, value] = entry;
      const { name, local } = parseScopeKey(rawName);
      const field: InputField = { name, type: (param.args[0] as InputType | undefined) ?? "string", value };
      if (local) {
        field.local = true;
      }
      inputs.push(field);
      return new Handlebars.SafeString(controls.input(field));
    },
    nav(...rawArgs: unknown[]) {
      const param = readCall(rawArgs, this);
      const [target] = param.args;
      const choice: NavChoice = {
        // Only an explicit `null` ends the story. A call without a target
        // renders like any other choice and fails when the reader picks it.
        target: target === undefined ? "" : (target as string | null),
        text: param.children?.() ?? "",
      };
      navs.push(choice);
      return new Handlebars.SafeString(controls.nav(choice));
    },
    linebreak(...rawArgs: unknown[]) {
      const param = readCall(rawArgs, this);
      return new Handlebars.SafeString(controls.linebreak((param.args[0] as number | undefined) ?? 1));
    },
  };
}

/**
 * Declares the host-supplied custom helpers.
 *
 * @throws If a custom helper shadows a built-in name.
 */
function customHelpers<E extends Env>(
  view: LayeredScopeView,
  collectors: Collectors,
  adapter: RenderAdapter,
  options: Pick<RenderOptions<E>, "helpers" | "env">,
): HelperDeclareSpec {
  const spec: HelperDeclareSpec = {};
  const { inputs, navs } = collectors;
  // Without an env the helpers get an empty object, which no host-specific `E` can satisfy.
  const env = options.env ?? ({} as E);
  // A live read-only view of the render context: reads resolve scope → assets
  // when the helper runs, so a value written earlier in the same render is
  // visible, and every write is refused.
  const scope = view.context(false);
  const escape = adapter.format === "html" ? escapeHtml : escapeMarkdown;

  assertHelperNames(options.helpers);
  for (const [name, fn] of Object.entries(options.helpers ?? {})) {
    spec[name] = function (this: unknown, ...rawArgs: unknown[]) {
      const param: HelperParam = { ...readCall(rawArgs, this), scope, format: adapter.format, escape };
      const output = fn.call(scope, param, env);
      if (output === undefined) {
        return;
      }
      return new Handlebars.SafeString(applyOutput(output, param, inputs, navs));
    };
  }
  return spec;
}

/**
 * Render functions already evaluated from precompiled sources.
 *
 * Keyed by the template object, with the source and format it was built from
 * kept next to it: a payload mutated in place still misses (neither field
 * matches any more), and a payload rebuilt from JSON is a new object, so neither
 * can be served a stale delegate — without concatenating and hashing the whole
 * source on every render.
 */
const delegateCache = new WeakMap<
  CompiledTemplate,
  { source: string; format: OutputFormat; delegate: HandlebarsTemplateDelegate }
>();

/**
 * Turns precompiled Handlebars source into a render function, once per source.
 *
 * `Handlebars.precompile` emits a JavaScript object literal, so evaluating it
 * needs `new Function` — the runtime itself never compiles template strings.
 */
function resolveDelegate(template: CompiledTemplate): HandlebarsTemplateDelegate {
  const cached = delegateCache.get(template);
  if (cached && cached.source === template.source && cached.format === template.format) {
    return cached.delegate;
  }
  const spec = new Function(`return (${template.source});`)();
  const delegate = Handlebars.template(spec);
  delegateCache.set(template, { source: template.source, format: template.format, delegate });
  return delegate;
}

/** Schemes markdown-it refuses by default, plus every `data:` URL that is not an image. */
const UNSAFE_URL = /^\s*(?:javascript|vbscript|file):|^\s*data:(?!image\/(?:gif|png|jpe?g|webp);)/i;

/**
 * Drops `href` / `src` attributes whose target a story value smuggled in.
 *
 * Markdown validated the link target at parse time, when it was still a marker
 * — the real value only lands here, at render time.
 *
 * Kept as its own pass: merging it with the empty-block pass into one pattern
 * measured no faster (see `bench/postprocess.mjs`), and a section that renders
 * without either problem already costs two scans, not three — the drop loop
 * ends on its first pass when it changes nothing.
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
 * The root context is the view's proxy, so a value written while rendering is
 * both visible to the expressions that follow and kept in the scope layers —
 * one write, no snapshot to keep in sync. Custom helpers read the same context
 * through a read-only view. A plain scope object is accepted as a single-layer
 * view over `options.assets`.
 *
 * The parser already rendered Markdown and baked in the escaping, so nothing
 * is post-processed here beyond dropping link targets Markdown never got to
 * validate.
 *
 * @throws If the template was precompiled for another format than the adapter's.
 */
export function renderTemplate<E extends Env = Env>(
  template: CompiledTemplate,
  view: LayeredScopeView | Scope,
  options: RenderOptions<E> = {},
): RenderResult {
  // Resolved once: the format check, the built-in controls and the custom
  // helpers all have to agree on the very same adapter.
  const adapter = resolveAdapter(options.adapter);
  if (adapter.format !== template.format) {
    throw new Error(
      `Template was precompiled for "${template.format}" but the render adapter is "${adapter.format}" — ` +
        `compile the story with { format: "${adapter.format}" }.`,
    );
  }

  const layered = view instanceof LayeredScopeView ? view : new LayeredScopeView([], [view], options.assets);
  const collectors: Collectors = { inputs: [], navs: [] };

  const helpers: HelperDeclareSpec = {
    ...builtinHelpers(layered, collectors, adapter),
    ...customHelpers<E>(layered, collectors, adapter, options),
    // Handlebars' hook for an unregistered helper or an unknown variable.
    helperMissing: missingReporter(template),
  };

  const rendered = resolveDelegate(template)(layered.context(), { helpers });
  const text = adapter.format === "html" ? dropEmptyBlocks(sanitizeUrls(rendered)) : rendered;

  return { text, ...collectors };
}
