import { createElementHtml, type HtmlAttrs } from "../utils/html.js";
import { isDangerousKey } from "../utils/object.js";
import type { Env } from "./definitions.js";

/** Output format produced by a render adapter. */
export type OutputFormat = "markdown" | "html";

/** Type indicator for input fields. */
export type InputType = "string" | "number" | "boolean";

/** A reader input field declared by a template. */
export interface InputField {
  /** Variable name the submitted value is written to. */
  name: string;
  /** How the submitted value is parsed. */
  type: InputType;
  /** Initial value shown to the reader. */
  value: unknown;
  /** Write the submitted value to the current Section's own layer only. */
  local?: boolean;
}

/** A navigation choice declared by a template. */
export interface NavChoice {
  /** Dot-separated destination path, or `null` to end the story. */
  target: string | null;
  /** Visible label. */
  text: string;
}

/** Renders the built-in controls of one output format. */
export interface Controls {
  /** Renders an input field. */
  input(field: InputField): string;
  /** Renders a navigation choice. */
  nav(choice: NavChoice): string;
  /** Renders `count` line breaks. */
  linebreak(count: number): string;
}

/**
 * Parameters passed to every custom helper: what the template call supplied,
 * plus the read-only rendering context of the Section being rendered.
 */
export interface HelperParam {
  /** Positional arguments supplied by the template, already resolved. */
  args: any[];
  /** Named arguments supplied by the template hash, already resolved. */
  options: Record<string, any>;
  /**
   * Renders the block content with the current context, trimmed; `undefined`
   * for inline helpers. Lazy: nothing inside runs until it is called, and it
   * renders at most once.
   */
  children?: () => string;
  /**
   * Renders the `{{else}}` branch with the current context, trimmed;
   * `undefined` when the block has none. Lazy, like {@link HelperParam.children}.
   */
  otherwise?: () => string;
  /**
   * Live read-only view of the render context — also bound as the helper's
   * `this`. Reads resolve scope → assets when the helper runs, so a value
   * written earlier in the same render (`{{set}}`) is visible; writes, deletes
   * and shape changes throw. State changes belong in section module hooks or
   * `{{set}}`.
   */
  scope: Readonly<Record<string, unknown>>;
  /** Output format of the active adapter. */
  format: OutputFormat;
  /** Escapes a value for the active format. */
  escape(value: unknown): string;
}

/** Value returned by a custom helper; `undefined` renders nothing. */
export type HelperOutput =
  | string
  | {
      /** Markup or text inserted into the template. */
      text: string;
      /** Insert `text` without escaping. Defaults to `false`. */
      raw?: boolean;
      /** Navigation choices contributed by this helper. */
      navs?: NavChoice[];
      /** Input fields contributed by this helper. */
      inputs?: InputField[];
    }
  | undefined;

/**
 * A custom Handlebars helper.
 *
 * Invoked with a read-only view of the render context bound as `this` — the
 * same object as {@link HelperParam.scope} — so helpers declared with
 * `function` or method shorthand can use `this` directly. The host environment
 * (from `PlayOptions.env`) is the second argument.
 *
 * Runs synchronously — returning a promise renders as `[object Promise]`.
 * Anything asynchronous has to be prepared by the host or by a section module
 * hook.
 */
export interface HelperFn<E extends Env = Env> {
  (this: Readonly<Record<string, unknown>>, param: HelperParam, env: E): HelperOutput;
}

/** Custom helpers by the name templates call them by. */
export type HelperMap<E extends Env = Env> = Record<string, HelperFn<E>>;

/** Presentation layer for one output format. */
export interface RenderAdapter {
  /** Whether to convert Markdown to HTML. */
  format: OutputFormat;
  /** Renders the built-in controls. */
  controls: Controls;
}

/** Names reserved for the built-in helpers. */
export const BUILTIN_HELPER_NAMES: readonly string[] = ["set", "eval", "input", "nav", "linebreak"];

/** Throws when a custom helper map shadows one of the built-in helpers. */
export function assertHelperNames(helpers: Record<string, unknown> | undefined): void {
  for (const name of Object.keys(helpers ?? {})) {
    if (BUILTIN_HELPER_NAMES.includes(name) || isDangerousKey(name)) {
      throw new Error(`Custom helper name is reserved by MdStory: ${name}`);
    }
  }
}

function createInputHtml({ name, type, value }: InputField) {
  const inputType = type === "boolean" ? "checkbox" : "text";
  const inputAttrs: HtmlAttrs = {
    name,
    type: inputType,
    value: inputType !== "checkbox" ? String(value) : undefined,
    checked: inputType === "checkbox" && value ? "" : undefined,
    "aria-label": name,
  };

  return createElementHtml("input", inputAttrs);
}

function createSubmitButtonHtml({ target, text }: NavChoice) {
  // The end of the story gets a field of its own, so the value of `@target` is
  // always the target as written. The end needs no value: the field's presence
  // is the signal.
  const buttonAttrs: HtmlAttrs =
    target === null ? { name: "@end", type: "submit" } : { name: "@target", type: "submit", value: target };
  return createElementHtml("button", buttonAttrs, text);
}

/** Adapter that renders plain Markdown with underlined text placeholders. */
export const markdownAdapter: RenderAdapter = {
  format: "markdown",
  controls: {
    input({ name, type }) {
      return type === "boolean" ? `<u>[? ${name}]</u>` : `<u>[> ${name}]</u>`;
    },
    nav({ text }) {
      return `<u>[@ ${text}]</u>`;
    },
    linebreak(count) {
      return "<br>".repeat(count);
    },
  },
};

/** Adapter that renders HTML form controls (`<input>`, `<button>`). */
export const htmlAdapter: RenderAdapter = {
  format: "html",
  controls: {
    input: (field) => createInputHtml(field),
    nav: (choice) => createSubmitButtonHtml(choice),
    linebreak(count) {
      return "<br>".repeat(count);
    },
  },
};
