import { describe, it, expect } from "vitest";
import { parseStorySource } from "../src/core/parser.js";
import { compileStory, compileTemplate } from "../src/core/compiler.js";
import { renderTemplate } from "../src/core/renderer.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const BLOCK_TAGS = ["p", "ul", "ol", "li", "table", "tbody", "tr", "td", "blockquote", "pre", "code", "h1", "h2", "h3"];

/** Tags whose opening and closing counts disagree — the tell-tale of a block straddling an element. */
function unbalancedTags(html: string): string[] {
  return BLOCK_TAGS.filter((tag) => {
    const open = (html.match(new RegExp(`<${tag}[ >]`, "g")) ?? []).length;
    const close = (html.match(new RegExp(`</${tag}>`, "g")) ?? []).length;
    return open !== close;
  });
}

/** Renders a body through the html pipeline (Markdown at compile time, Handlebars at render time). */
function renderHtml(body: string, scope: Record<string, unknown> = {}) {
  const helpers = { probe: () => "" };
  return renderTemplate(compileTemplate(body, "html"), scope, { adapter: "html", helpers }).text;
}

async function parse(src: string) {
  return parseStorySource(src, { base: "/test/story.md" });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("compiler", () => {
  // -- compilation -----------------------------------------------------------
  describe("compiled templates", () => {
    it("compiles every section for markdown by default", async () => {
      const r = compileStory(await parse("# Story\n\nHello {{name}}."));
      const story = r.root.children![0];
      expect(story.template.format).toBe("markdown");
      expect(story.template.source).toContain("Hello ");
      // Markdown output keeps values verbatim — no escaping in the compiled source.
      expect(story.template.source).not.toContain("escapeExpression");
    });

    it("compiles for the requested format", async () => {
      const r = compileStory(await parse("# Story\n\nHello {{name}}."), { format: "html" });
      const story = r.root.children![0];
      expect(story.template.format).toBe("html");
      expect(story.template.source).toContain("escapeExpression");
    });

    it("renders markdown into the compiled source for html", async () => {
      const r = compileStory(await parse("# Story\n\nHello **{{name}}**."), { format: "html" });
      const source = r.root.children![0].template.source;
      expect(source).toContain("<h1>Story</h1>");
      expect(source).toContain("<strong>");
      // The expression survived markdown rendering and still compiles to a lookup.
      expect(source).toContain('lookupProperty(helpers,"name")');
    });

    it("leaves markdown alone for markdown", async () => {
      const r = compileStory(await parse("# Story\n\nHello **{{name}}**."));
      const source = r.root.children![0].template.source;
      expect(source).toContain("**");
      expect(source).not.toContain("<strong>");
    });

    it("keeps handlebars expressions intact through markdown rendering", async () => {
      const src = '{{#nav "a.b"}}go{{/nav}}\n\n{{#if x}}\n\n- a\n\n{{/if}}';
      const r = compileStory(await parse(src), { format: "html" });
      const source = r.root.template.source;
      expect(source).toContain('"a.b"');
      expect(source).toContain('lookupProperty(helpers,"if")');
      expect(source).toContain("<li>a</li>");
      // Markdown escaping and markdown-it-attrs must not have touched the expressions.
      expect(source).not.toContain("&quot;");
      expect(source).not.toContain("{if=");
    });

    it("throws on a template Handlebars cannot compile, naming the section", async () => {
      const parsed = await parse("# Story\n\n{{#if}}unclosed");
      expect(() => compileStory(parsed)).toThrow(/Failed to precompile section "Story"/);
    });

    it("leaves the bodies exactly as written until compiled", async () => {
      const r = await parse("# Story\n\n{{#if}}unclosed");
      expect(r.root.children![0].template).toBe("# Story\n\n{{#if}}unclosed");
    });
  });

  // -- markdown masking ------------------------------------------------------
  describe("markdown rendering keeps handlebars blocks intact", () => {
    const corpus: [string, string][] = [
      ["bullet list", "{{#if y}}\n- a\n{{/if}}\n\nAfter"],
      ["ordered list", "{{#if y}}\n1. a\n{{/if}}\n\nAfter"],
      ["blockquote", "{{#if y}}\n> q\n{{/if}}\n\nAfter"],
      ["table", "{{#if y}}\n| a |\n| - |\n| 1 |\n{{/if}}\n\nAfter"],
      ["fenced code", "{{#if y}}\n```\ncode\n```\n{{/if}}\n\nAfter"],
      ["thematic break", "{{#if y}}\n---\n{{/if}}\n\nAfter"],
      ["blank line before the closer", "{{#if y}}\nText\n\n{{/if}}\n\nNext"],
      ["each over a list", "{{#each items}}\n- {{this}}\n{{/each}}"],
      ["else branch", "{{#if y}}\n- a\n{{else}}\n- b\n{{/if}}"],
      ["indented code block", "{{#if x}}\n    code\n{{/if}}"],
      ["attrs after the closer", "A\n\n{{#if y}}\n\nMore\n\n{{/if}} {#hid}"],
      ["comment on its own line", "{{!-- c --}}\n\nText"],
      ["comment with an apostrophe", "{{!-- don't do it --}}\n\n# Heading\n\ntext"],
      ["spaced else", "{{#if x}}\n\nA\n\n{{ else }}\n\nB\n\n{{/if}}"],
      ["whitespace control", "{{~#if y~}}\n\nhi\n\n{{~/if~}}"],
      ["block tags inline", "Hello **{{name}}** and {{#if y}}yes{{/if}}."],
      ["nav inside a list", '- item {{#nav "t"}}go{{/nav}}'],
      ["nav around a list", '{{#nav "t"}}\n\n- a\n\n{{/nav}}'],
      ["expression in a code span", "a `{{x}}` b"],
      ["expression in a fence", "```\n{{x}}\n```"],
      ["block tags in a fence", "```\n{{#if y}}\n- a\n{{/if}}\n```"],
      ["expression in an attribute", '<div class="{{c}}">x</div>'],
      ["expression in a link target", "[t]({{url}})"],
      ["expression in an image alt", "![{{alt}}](x.png)"],
      ["string containing a closing brace", '{{probe "a}}b"}}'],
      ["nested blocks", "{{#if a}}\n\n{{#if b}}\n\nhi\n\n{{/if}}\n\n{{/if}}"],
      ["loop over table rows", "| h1 | h2 |\n| -- | -- |\n{{#each items}}\n| {{this}} | {{this}} |\n{{/each}}"],
      ["if/else inside a list", "- a\n{{#if y}}\n- b\n{{else}}\n- c\n{{/if}}"],
      ["loop continuing a quote", "> q\n\n{{#each items}}\n> {{this}}\n\n{{/each}}"],
      ["block boundary inside a paragraph", "text start\n{{#if y}}\nmore\n{{/if}}"],
      ["else-if chain", "{{#if a}}\nA\n{{else if b}}\nB\n{{else}}\nC\n{{/if}}"],
      ["empty block", "{{#if y}}{{/if}}"],
      ["empty branch", "{{#if y}}{{else}}A{{/if}}"],
      ["inverse block", "{{^x}}\n- a\n{{/x}}"],
      ["raw block", "{{{{raw}}}}\n{{x}}\n{{{{/raw}}}}"],
      ["CRLF line endings", "a {{x}}\r\n{{#if y}}\r\n- a\r\n{{/if}}\r\n"],
    ];

    const scopes = [
      { y: false, x: true, a: true, b: true, items: [], name: "<b>", c: "k", url: "https://e.com", alt: "a" },
      { y: true, x: true, a: true, b: true, items: ["a", "b"], name: "<b>", c: "k", url: "https://e.com", alt: "a" },
    ];

    it.each(corpus)("%s renders balanced markup", (_name, body) => {
      for (const scope of scopes) {
        const text = renderHtml(body, scope);
        expect(unbalancedTags(text), `${body} with ${JSON.stringify(scope)}`).toEqual([]);
        expect(text).not.toContain("mdstoryhb");
      }
    });

    it("still renders markdown inside a block", () => {
      expect(renderHtml("{{#if y}}\n\n- a\n- b\n\n{{/if}}", { y: true })).toContain("<li>a</li>");
    });

    it("keeps one list when a loop repeats its items", () => {
      const body = "{{#each items}}\n- {{this}}\n{{/each}}";
      const text = renderHtml(body, { items: ["a", "b"] });
      expect(text.match(/<ul>/g)).toHaveLength(1);
      expect(text).toContain("<li>a</li>");
      expect(text).toContain("<li>b</li>");
      expect(renderHtml(body, { items: [] }).trim()).toBe("");
    });

    it("keeps one table when a loop repeats its rows", () => {
      const body = "| h1 | h2 |\n| -- | -- |\n{{#each items}}\n| {{this}} | x |\n{{/each}}";
      const text = renderHtml(body, { items: ["a", "b"] });
      expect(text.match(/<table>/g)).toHaveLength(1);
      expect(text.match(/<tbody>/g)).toHaveLength(1);
      expect(text.match(/<tr>/g)).toHaveLength(3); // header + two rows
      expect(renderHtml(body, { items: [] })).not.toContain("<tbody>");
    });

    it("keeps one paragraph when a loop repeats its text", () => {
      const text = renderHtml("{{#each items}}\n{{this}}\n{{/each}}", { items: ["a", "b"] });
      expect(text.match(/<p>/g)).toHaveLength(1);
      expect(text.replace(/\s+/g, "")).toContain("ab");
    });

    it("splits an if/else between the items of one list", () => {
      const body = "- a\n{{#if y}}\n- b\n{{else}}\n- c\n{{/if}}";
      expect(renderHtml(body, { y: true })).toBe("<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n");
      expect(renderHtml(body, { y: false })).toBe("<ul>\n<li>a</li>\n<li>c</li>\n</ul>\n");
    });

    it("falls back to masking when a boundary falls inside a paragraph", () => {
      const body = "text start\n{{#if y}}\nmore\n{{/if}}";
      expect(renderHtml(body, { y: false })).toBe("<p>text start</p>\n");
      expect(renderHtml(body, { y: true })).toBe("<p>text start</p>\n<p>more</p>\n");
    });

    it("keeps the markdown after a comment that contains an apostrophe", () => {
      expect(renderHtml("{{!-- don't --}}\n\n# Heading")).toContain("<h1>Heading</h1>");
    });

    it("flushes a closer that is indented while its opener is not", () => {
      expect(renderHtml("{{#each items}}\n\n- {{this}}\n  {{/each}}", { items: [] })).toBe("");
    });

    it("leaves no empty paragraph behind a block that is not taken", () => {
      expect(renderHtml("{{#if y}}\n\nText\n\n{{/if}}\n\nNext", { y: false })).toBe("<p>Next</p>\n");
    });

    it("escapes a raw stash that lands inside a code block", () => {
      const text = renderHtml("```\n{{{s}}}\n```", { s: "<b>x</b>" });
      expect(text).toContain("&lt;b&gt;x&lt;/b&gt;");
      expect(text).not.toContain("<b>x</b>");
    });

    it("takes the branch an else-if chain lands on", () => {
      const body = "{{#if a}}\nA\n{{else if b}}\nB\n{{else}}\nC\n{{/if}}";
      expect(renderHtml(body, { a: true, b: true })).toBe("<p>A</p>\n");
      expect(renderHtml(body, { a: false, b: true })).toBe("<p>B</p>\n");
      expect(renderHtml(body, { a: false, b: false })).toBe("<p>C</p>\n");
    });

    it("leaves the content of a raw block unevaluated", () => {
      const template = compileTemplate("{{{{raw}}}}\n{{x}}\n{{{{/raw}}}}", "html");
      const text = renderTemplate(template, { x: "<b>" }, {
        adapter: "html",
        helpers: { raw: (param) => ({ raw: true, text: param.children?.() ?? "" }) },
      }).text;
      expect(text).toContain("{{x}}");
      expect(text).not.toContain("<b>");
    });

    it("compiles a partial block", () => {
      expect(() => compileTemplate("{{#> p}}\n- a\n{{/p}}", "html")).not.toThrow();
    });

    it("compiles colon-prefixed set and input hash keys through markdown", () => {
      const html = renderHtml('{{set :name="local"}}{{name}} {{input "string" :age=18}}');
      expect(html).toContain("local");
      expect(html).toContain('name="age"');
    });
  });
});
