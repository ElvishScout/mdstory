import MarkdownIt from "markdown-it";
import pluginAttrs from "markdown-it-attrs";
import pluginTerminal from "markdown-it-terminal";
import pluginMark from "markdown-it-mark";

/** Invisible markers wrapped around headings so spacing can be normalized after rendering. */
const HEADING_OPEN = "\u0000";
const HEADING_CLOSE = "\u0001";

export function createMarkdownRenderer(): MarkdownIt {
  const md = new MarkdownIt({ html: true }).use(pluginAttrs).use(pluginTerminal).use(pluginMark);

  // fix unsupported tags
  const defaultHtmlInline = md.renderer.rules.html_inline!;
  md.renderer.rules.html_inline = (tokens, idx, ...args) => {
    const tag = tokens[idx].content;
    if (tag === "<u>") {
      return "\x1b[4m";
    }
    if (tag === "</u>") {
      return "\x1b[24m";
    }
    if (tag === "<br>") {
      return "\n";
    }
    return defaultHtmlInline(tokens, idx, ...args);
  };

  // markdown-it-terminal emits its own newlines around headings, which leaves
  // stray or repeated blank lines. Strip them and re-insert exactly one blank
  // line on each side once the whole document is rendered.
  const defaultHeadingOpen = md.renderer.rules.heading_open;
  md.renderer.rules.heading_open = (...args) => {
    const rendered = defaultHeadingOpen?.(...args) ?? "";
    return rendered === "" ? "" : HEADING_OPEN + rendered.replace(/\n+$/, "");
  };

  const defaultHeadingClose = md.renderer.rules.heading_close;
  md.renderer.rules.heading_close = (...args) => {
    const rendered = defaultHeadingClose?.(...args) ?? "";
    return rendered === "" ? "" : rendered.replace(/\n+$/, "") + HEADING_CLOSE;
  };

  md.renderer.rules.mark_open = () => "\x1b[7m";
  md.renderer.rules.mark_close = () => "\x1b[27m";

  // markdown-it-terminal has a bug: blockquote_open/close don't declare (tokens, idx) params
  md.renderer.rules.blockquote_open = () => "";
  md.renderer.rules.blockquote_close = () => "\n";

  const defaultRender = md.render.bind(md);
  md.render = (src, env) => {
    let out = defaultRender(src, env);

    // One blank line after a heading.
    out = out.replace(/\u0001[ \t]*(?:\n[ \t]*)*/g, `${HEADING_CLOSE}\n\n`);
    // One blank line before a heading — none when it opens the document.
    out = out.replace(/[ \t]*(?:\n[ \t]*)*\u0000/g, (_match, offset: number, whole: string) =>
      /^\s*$/.test(whole.slice(0, offset)) ? HEADING_OPEN : `\n\n${HEADING_OPEN}`,
    );
    // Never repeat blank lines.
    out = out.replace(/\n{3,}/g, "\n\n");

    return out.replace(/[\u0000\u0001]/g, "");
  };

  return md;
}
