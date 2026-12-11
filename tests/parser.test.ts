import { describe, it, expect } from "vitest";
import { parseStorySource, precompileTemplate } from "../src/core/parser.js";
import type { IncludeResolver, ParsedSection } from "../src/core/parser.js";
import { renderTemplate } from "../src/core/renderer.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fakeInclude(files: Record<string, string>): IncludeResolver {
  return (fullPath: string): string => {
    if (files[fullPath] !== undefined) {
      return files[fullPath];
    }
    for (const [key, content] of Object.entries(files)) {
      if (fullPath.endsWith(key) || fullPath.replace(/\\/g, "/").endsWith(key)) {
        return content;
      }
    }
    throw new Error(`File not found: ${fullPath}`);
  };
}

/** Parses a story and collects every section's raw template through the parser visitor. */
async function parse(src: string, includes?: Record<string, string>) {
  const templates = new WeakMap<ParsedSection, string>();
  const story = await parseStorySource(src, {
    base: "/test/story.md",
    resolveInclude: includes ? fakeInclude(includes) : undefined,
    onTemplate: (template, section) => templates.set(section, template),
  });
  return { ...story, templateOf: (section: ParsedSection) => templates.get(section) ?? "" };
}

const SCRIPT_DEFAULT = "<script>\nexport default { onEnter() {} };\n</script>";
const SCRIPT_DATA = "<script>\nexport default { data() { return { x: 1 }; } };\n</script>";

const BLOCK_TAGS = ["p", "ul", "ol", "li", "table", "tbody", "tr", "td", "blockquote", "pre", "code", "h1", "h2", "h3"];

/** Tags whose opening and closing counts disagree — the tell-tale of a block straddling an element. */
function unbalancedTags(html: string): string[] {
  return BLOCK_TAGS.filter((tag) => {
    const open = (html.match(new RegExp(`<${tag}[ >]`, "g")) ?? []).length;
    const close = (html.match(new RegExp(`</${tag}>`, "g")) ?? []).length;
    return open !== close;
  });
}

/** Renders a body through the html pipeline (Markdown at parse time, Handlebars at render time). */
function renderHtml(body: string, scope: Record<string, unknown> = {}) {
  const helpers = { probe: () => "" };
  return renderTemplate(precompileTemplate(body, "html"), scope, { adapter: "html", helpers }).text;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("parseStorySource", () => {
  // -- empty / minimal -------------------------------------------------------
  describe("basic parsing", () => {
    it("parses empty source", async () => {
      const r = await parse("");
      expect(r.metadata).toEqual({});
      expect(r.root.id).toMatch(/^id_\d+$/);
      expect(r.root.title).toBe("");
      expect(r.templateOf(r.root)).toBe("");
      expect(r.root.children).toEqual([]);
      expect(r.root.scripts).toEqual([]);
      expect(r.root.stylesheets).toEqual([]);
    });

    it("parses source with only body text (no headings)", async () => {
      const r = await parse("Just some prose.\nNo headings here.");
      expect(r.root.title).toBe("");
      expect(r.templateOf(r.root)).toContain("Just some prose.");
      expect(r.root.children).toEqual([]);
    });

    it("parses root content before first h1 as root template", async () => {
      const r = await parse("Preamble text.\nMore preamble.\n\n# Story Title\n\nSome story content.");
      expect(r.root.title).toBe("");
      expect(r.templateOf(r.root)).toContain("Preamble text.");
      expect(r.templateOf(r.root)).toContain("More preamble.");
    });

    it("parses h1 as root child section", async () => {
      const r = await parse("# My Story\n\nStory content.");
      expect(r.root.children).toHaveLength(1);
      expect(r.root.children[0].id).toBe("My Story");
      expect(r.root.children[0].title).toBe("My Story");
      expect(r.templateOf(r.root.children[0])).toContain("# My Story");
    });

    it("parses h1 with explicit id via attrs", async () => {
      const r = await parse("# My Story {#my-story}");
      expect(r.root.children[0].title).toBe("My Story");
      expect(r.root.children[0].id).toBe("my-story");
    });

    it("parses h1 where attrs stripping leaves an empty title", async () => {
      const r = await parse("# {#fallback-id}");
      expect(r.root.children[0].title).toBe("");
      expect(r.root.children[0].id).toBe("fallback-id");
    });
  });

  // -- handshake / metadata --------------------------------------------------
  describe("handshake metadata", () => {
    it("parses YAML handshake with title and author", async () => {
      const src = ["---", "title: The Adventure", 'author: "Jane Doe"', "---", "# The Adventure"].join("\n");
      const r = await parse(src);
      expect(r.metadata).toMatchObject({ title: "The Adventure", author: "Jane Doe" });
    });

    it("parses handshake with scope", async () => {
      const src = ["---", "title: G", "scope:", "  score: 0", "  name: hero", "---", "# G"].join("\n");
      const r = await parse(src);
      expect(r.metadata.scope).toEqual({ score: 0, name: "hero" });
    });

    it("parses handshake with assets (string form)", async () => {
      const src = ["---", "title: A", "assets:", "  bg: https://example.com/bg.png", "---", "# A"].join("\n");
      const r = await parse(src);
      expect(r.metadata.assets).toEqual({
        bg: { url: "https://example.com/bg.png", mime: "image/png" },
      });
    });

    it("filters YAML handshake from root template", async () => {
      const src = ["---", "title: Test", "scope:", "  score: 0", "---", "", "### Scene 1 {#s1}", "Scene body."].join(
        "\n",
      );
      const r = await parse(src);
      expect(r.templateOf(r.root)).toBe("");
      expect(r.metadata.title).toBe("Test");
      expect(r.root.children.length).toBeGreaterThanOrEqual(1);
    });
  });

  // -- heading hierarchy -----------------------------------------------------
  describe("heading hierarchy", () => {
    it("parses h1 → h2 full hierarchy", async () => {
      const src = ["Preamble.", "", "# Story", SCRIPT_DEFAULT, "", "## Chapter 1 {#ch1}", SCRIPT_DEFAULT, "", "## Chapter 2 {#ch2}"].join("\n");
      const r = await parse(src);
      expect(r.templateOf(r.root)).toContain("Preamble.");
      expect(r.root.children).toHaveLength(1);

      const story = r.root.children[0];
      expect(story.id).toBe("Story");
      expect(story.title).toBe("Story");
      expect(story.children).toHaveLength(2);
      expect(story.children[0].id).toBe("ch1");
      expect(story.children[0].title).toBe("Chapter 1");
      expect(story.children[1].id).toBe("ch2");
    });

    it("parses h1 → h2 → h3 full hierarchy", async () => {
      const src = [
        "# Story",
        "Story intro.",
        SCRIPT_DEFAULT,
        "",
        "## Chapter 1 {#ch1}",
        "Chapter intro.",
        SCRIPT_DEFAULT,
        "",
        "### Scene 1.1 {#s1}",
        "Scene one body.",
        SCRIPT_DEFAULT,
        "",
        "### Scene 1.2 {#s2}",
        "Scene two body.",
        "",
        "## Chapter 2 {#ch2}",
        "",
        "### Scene 2.1 {#s3}",
        "Another scene.",
      ].join("\n");
      const r = await parse(src);

      expect(r.root.children).toHaveLength(1);
      const story = r.root.children[0];
      expect(story.id).toBe("Story");

      // Story template should contain its intro
      expect(r.templateOf(story)).toContain("Story intro.");
      expect(story.scripts).toHaveLength(1);

      // Chapter 1
      const ch1 = story.children[0];
      expect(ch1.id).toBe("ch1");
      expect(ch1.title).toBe("Chapter 1");
      expect(r.templateOf(ch1)).toContain("Chapter intro.");
      expect(ch1.scripts).toHaveLength(1);
      expect(ch1.children).toHaveLength(2);

      expect(ch1.children[0].id).toBe("s1");
      expect(ch1.children[0].title).toBe("Scene 1.1");
      expect(r.templateOf(ch1.children[0])).toContain("Scene one body.");
      expect(ch1.children[0].scripts).toHaveLength(1);

      expect(ch1.children[1].id).toBe("s2");
      expect(ch1.children[1].title).toBe("Scene 1.2");
      expect(r.templateOf(ch1.children[1])).toContain("Scene two body.");
      expect(ch1.children[1].scripts).toEqual([]);

      // Chapter 2
      const ch2 = story.children[1];
      expect(ch2.id).toBe("ch2");
      expect(ch2.children).toHaveLength(1);
      expect(ch2.children[0].id).toBe("s3");
      expect(r.templateOf(ch2.children[0])).toContain("Another scene.");
    });

    it("h3 without preceding h2 become children of root (not auto-grouped)", async () => {
      const src = [
        "# Story",
        "",
        "### Orphan A {#oa}",
        "Content A.",
        "",
        "### Orphan B {#ob}",
        "Content B.",
        SCRIPT_DEFAULT,
      ].join("\n");
      const r = await parse(src);

      const story = r.root.children[0];
      expect(story.children).toHaveLength(2);
      expect(story.children[0].id).toBe("oa");
      expect(r.templateOf(story.children[0])).toContain("Content A.");
      expect(story.children[1].id).toBe("ob");
      expect(r.templateOf(story.children[1])).toContain("Content B.");
      expect(story.children[1].scripts).toHaveLength(1);
    });

    it("supports h4 as great-grandchildren", async () => {
      const src = [
        "# Story",
        "## Chapter 1 {#ch1}",
        "### Scene 1 {#s1}",
        "#### Sub 1 {#sub1}",
        "Deep content.",
        "#### Sub 2 {#sub2}",
        "More deep content.",
      ].join("\n");
      const r = await parse(src);

      const s1 = r.root.children[0].children[0].children[0];
      expect(s1.id).toBe("s1");
      expect(s1.children).toHaveLength(2);
      expect(s1.children[0].id).toBe("sub1");
      expect(r.templateOf(s1.children[0])).toContain("Deep content.");
      expect(s1.children[1].id).toBe("sub2");
    });

    it("handles deep nesting: h1 → h2 → h3 → h4 → h5 → h6", async () => {
      const src = [
        "# L1",
        "## L2 {#l2}",
        "### L3 {#l3}",
        "#### L4 {#l4}",
        "##### L5 {#l5}",
        "###### L6 {#l6}",
        "Deepest content.",
      ].join("\n");
      const r = await parse(src);

      let section = r.root.children[0]; // h1
      for (let i = 2; i <= 6; i++) {
        expect(section.children).toHaveLength(1);
        expect(section.children[0].id).toBe(`l${i}`);
        section = section.children[0];
      }
      expect(r.templateOf(section)).toContain("Deepest content.");
    });

    it("heading at depth N pops back correctly (sibling after deeper nesting)", async () => {
      // h1 → h2 → h4 → h2 (the second h2 is sibling of first h2, NOT child of h4)
      const src = [
        "# Story",
        "## Chapter 1 {#ch1}",
        "#### Deep {#deep}",
        "Deep content.",
        "## Chapter 2 {#ch2}",
        "Chapter 2 content.",
      ].join("\n");
      const r = await parse(src);

      const story = r.root.children[0];
      expect(story.children).toHaveLength(2);
      expect(story.children[0].id).toBe("ch1");
      expect(story.children[1].id).toBe("ch2");

      // Deep is child of ch1
      expect(story.children[0].children).toHaveLength(1);
      expect(story.children[0].children[0].id).toBe("deep");
    });
  });

  // -- id generation ----------------------------------------------------------
  describe("id generation", () => {
    it("generates sequential stable ids for headings with empty titles", async () => {
      const src = ["# Story", "## ", "### ", "### ", "## ", "### "].join("\n");
      const r = await parse(src);
      const children = r.root.children[0].children;
      expect(children[0].id).toBe("id_1");
      expect(children[0].children[0].id).toBe("id_2");
      expect(children[0].children[1].id).toBe("id_3");
      expect(children[1].id).toBe("id_4");
      expect(children[1].children[0].id).toBe("id_5");
    });

    it("skips reserved ids when generating auto ids", async () => {
      const src = ["# Story", "## Reserved {#id_0}", "## ", "### "].join("\n");
      const r = await parse(src);
      const children = r.root.children[0].children;
      expect(children[0].id).toBe("id_0");
      expect(children[1].id).toBe("id_2");
      expect(children[1].children[0].id).toBe("id_3");
    });

    it("generates deterministic ids across multiple parses", async () => {
      const src = "# Story\n\n## \n\n### \n\n## ";
      const r1 = await parse(src);
      const r2 = await parse(src);
      const c1 = r1.root.children[0].children;
      const c2 = r2.root.children[0].children;
      expect(c1[0].id).toBe(c2[0].id);
      expect(c1[0].children[0].id).toBe(c2[0].children[0].id);
      expect(c1[1].id).toBe(c2[1].id);
    });

    it("does not change explicitly provided ids or title-derived ids", async () => {
      const src = [
        "# Story",
        "## Chapter A {#custom-ch}",
        "### Scene A1 {#custom-sc}",
        "## Chapter B",
        "### Scene B1",
        "## ",
        "### ",
      ].join("\n");
      const r = await parse(src);
      const children = r.root.children[0].children;
      expect(children[0].id).toBe("custom-ch");
      expect(children[0].children[0].id).toBe("custom-sc");
      expect(children[1].id).toBe("Chapter B");
      expect(children[1].children[0].id).toBe("Scene B1");
      expect(children[2].id).toBe("id_1");
      expect(children[2].children[0].id).toBe("id_2");
    });
  });

  // -- templates -------------------------------------------------------------
  describe("templates", () => {
    it("extracts root template from start to first h1", async () => {
      const src = ["Root preamble.", "Multi-line root text.", "", "# Story"].join("\n");
      const r = await parse(src);
      expect(r.templateOf(r.root)).toContain("Root preamble.");
      expect(r.templateOf(r.root)).toContain("Multi-line root text.");
    });

    it("section template includes its heading line", async () => {
      const r = await parse("# Story\n\n## Chapter 1");
      expect(r.templateOf(r.root.children[0])).toContain("# Story");
    });

    it("section template ends before first child heading", async () => {
      const src = [
        "## Chapter 1 {#ch1}",
        "Chapter preamble.",
        "",
        "### Scene 1 {#s1}",
        "Scene body.",
      ].join("\n");
      const r = await parse(src);
      const ch1 = r.root.children[0];
      expect(r.templateOf(ch1)).toContain("Chapter preamble.");
      expect(r.templateOf(ch1)).not.toContain("Scene body.");
    });

    it("filters script and style blocks from templates", async () => {
      const src = [
        "# Story",
        "Visible text.",
        SCRIPT_DEFAULT,
        "Also visible.",
        "<style>",
        "body { margin: 0; }",
        "</style>",
        "More visible.",
        "",
        "## Chapter 1",
      ].join("\n");
      const r = await parse(src);
      const story = r.root.children[0];
      expect(r.templateOf(story)).toContain("Visible text.");
      expect(r.templateOf(story)).toContain("Also visible.");
      expect(r.templateOf(story)).toContain("More visible.");
      expect(r.templateOf(story)).not.toContain("<script>");
      expect(r.templateOf(story)).not.toContain("<style>");
    });

    it("handles section heading without title text (only attrs id)", async () => {
      const src = ["## Chapter 1", "### {#no-title}", "Body after no-title heading."].join("\n");
      const r = await parse(src);
      const ch1 = r.root.children[0];
      const scene = ch1.children[0];
      expect(scene.id).toBe("no-title");
      expect(scene.title).toBe("");
      expect(r.templateOf(scene)).toContain("Body after no-title heading.");
    });
  });

  // -- scripts ---------------------------------------------------------------
  describe("scripts", () => {
    it("collects root-level scripts", async () => {
      const r = await parse(`Root text.\n${SCRIPT_DEFAULT}\n\n# Story`);
      expect(r.root.scripts).toHaveLength(1);
    });

    it("collects section-level scripts", async () => {
      const src = ["# Story", "## Chapter 1 {#ch1}", SCRIPT_DEFAULT, "### Scene 1 {#s1}", "Body."].join("\n");
      const r = await parse(src);
      const ch1 = r.root.children[0].children[0];
      expect(ch1.scripts).toHaveLength(1);
      expect(ch1.children[0].scripts).toEqual([]);
    });

    it("collects scene-level scripts", async () => {
      const src = ["# Story", "## Chapter 1 {#ch1}", "### Scene 1 {#s1}", SCRIPT_DEFAULT, "Scene body."].join("\n");
      const r = await parse(src);
      const s1 = r.root.children[0].children[0].children[0];
      expect(s1.scripts).toHaveLength(1);
    });

    it("script scope does not leak between sections", async () => {
      const src = [
        "# Story",
        SCRIPT_DEFAULT,
        "## Chapter 1 {#ch1}",
        SCRIPT_DATA,
        "### Scene 1 {#s1}",
      ].join("\n");
      const r = await parse(src);
      const story = r.root.children[0];
      expect(story.scripts).toHaveLength(1);
      expect(story.children[0].scripts).toHaveLength(1);
    });

    it("ignores empty script blocks", async () => {
      const r = await parse("# Story\n<script></script>\n\n## Chapter 1");
      expect(r.root.children[0].scripts).toEqual([]);
    });

    it("removes empty script blocks from templates", async () => {
      const r = await parse("# Story\n<script></script>\n\n## Chapter 1");
      expect(r.templateOf(r.root.children[0])).not.toContain("<script>");
      expect(r.templateOf(r.root.children[0])).not.toContain("</script>");
    });
  });

  // -- stylesheets -----------------------------------------------------------
  describe("stylesheets", () => {
    it("collects styles per section", async () => {
      const src = [
        "# Story",
        "<style>",
        "body { background: black; }",
        "</style>",
        "Story text.",
        "<style>",
        "h1 { font-size: 2em; }",
        "</style>",
        "## Chapter 1",
        "<style>",
        ".chapter { color: red; }",
        "</style>",
        "Chapter text.",
      ].join("\n");
      const r = await parse(src);
      const story = r.root.children[0];
      expect(story.stylesheets).toHaveLength(2);
      expect(story.stylesheets[0]).toContain("body { background: black; }");
      expect(story.stylesheets[1]).toContain("h1 { font-size: 2em; }");

      const ch1 = story.children[0];
      expect(ch1.stylesheets).toHaveLength(1);
      expect(ch1.stylesheets[0]).toContain(".chapter { color: red; }");
    });

    it("removes empty style blocks from templates", async () => {
      const r = await parse("# Story\n<style></style>\n\n## Chapter 1");
      expect(r.templateOf(r.root.children[0])).not.toContain("<style>");
      expect(r.templateOf(r.root.children[0])).not.toContain("</style>");
    });

    it("root section collects styles before first heading", async () => {
      const src = [
        "<style>",
        "root { color: green; }",
        "</style>",
        "Root text.",
        "# Story",
      ].join("\n");
      const r = await parse(src);
      expect(r.root.stylesheets).toHaveLength(1);
      expect(r.root.stylesheets[0]).toContain("root { color: green; }");
    });

    it("removes style blocks from templates", async () => {
      const src = [
        "# Story",
        "<style>",
        "body { color: red; }",
        "</style>",
        "Visible prose.",
        "",
        "## Chapter 1",
      ].join("\n");
      const r = await parse(src);
      const story = r.root.children[0];
      expect(r.templateOf(story)).toContain("Visible prose.");
      expect(r.templateOf(story)).not.toContain("body { color: red; }");
    });
  });

  // -- !include() ------------------------------------------------------------
  describe("!include()", () => {
    it("expands includes from other files", async () => {
      const includes: Record<string, string> = {
        "/test/chapter.md": [
          "## Included Chapter {#inc-ch}",
          "Included chapter template.",
          "",
          "### Included Scene {#inc-sc}",
          "Included scene body.",
        ].join("\n"),
      };
      const src = [
        "# Story",
        "Story template.",
        '!include("./chapter.md")',
        "",
        "## Local Chapter {#local}",
        "Local content.",
      ].join("\n");
      const r = await parseStorySource(src, {
        base: "/test/story.md",
        resolveInclude: fakeInclude(includes),
      });

      const story = r.root.children[0];
      expect(story.children).toHaveLength(2);
      expect(story.children[0].id).toBe("inc-ch");
      expect(story.children[0].title).toBe("Included Chapter");
      expect(story.children[0].children[0].id).toBe("inc-sc");
      expect(story.children[1].id).toBe("local");
    });

    it("detects circular includes", async () => {
      const includes: Record<string, string> = {
        "/test/a.md": '!include("./b.md")',
        "/test/b.md": '!include("./a.md")',
      };
      const src = '!include("./a.md")';
      await expect(
        parseStorySource(src, {
          base: "/test/story.md",
          resolveInclude: fakeInclude(includes),
        }),
      ).rejects.toThrow(/circular/i);
    });
  });

  // -- error handling --------------------------------------------------------
  describe("error handling", () => {
    it("throws on duplicate full path (sibling chapters with same id)", async () => {
      const src = ["# Story", "## Chapter 1 {#dup}", "## Chapter 2 {#dup}"].join("\n");
      await expect(parse(src)).rejects.toThrow(/duplicate.*path/i);
    });

    it("allows same section id in different parents (unique full path)", async () => {
      // "ch1.dup-sc" and "ch2.dup-sc" have different full paths — allowed
      const src = [
        "## Chapter 1 {#ch1}",
        "### Scene {#dup-sc}",
        "## Chapter 2 {#ch2}",
        "### Scene {#dup-sc}",
      ].join("\n");
      const r = await parse(src);
      expect(r.root.children[0].children[0].id).toBe("dup-sc");
      expect(r.root.children[1].children[0].id).toBe("dup-sc");
    });

    it("throws on duplicate full path (same id under same parent)", async () => {
      const src = [
        "## Chapter 1 {#ch1}",
        "### Scene A {#dup-sc}",
        "### Scene B {#dup-sc}",
      ].join("\n");
      await expect(parse(src)).rejects.toThrow(/duplicate.*path/i);
    });

    it("throws on section id containing '.'", async () => {
      await expect(parse("## Bad.Section {#bad.s}")).rejects.toThrow(/must not contain.*\./i);
    });
  });

  // -- edge cases ------------------------------------------------------------
  describe("edge cases", () => {
    it("handles CRLF line endings", async () => {
      const src = "# Story\r\n## Chapter 1\r\n### Scene 1 {#s1}\r\nBody text.";
      const r = await parse(src);
      expect(r.root.children[0].title).toBe("Story");
      const ch1 = r.root.children[0].children[0];
      expect(ch1.title).toBe("Chapter 1");
      expect(ch1.children[0].id).toBe("s1");
      expect(r.templateOf(ch1.children[0])).toContain("Body text.");
    });

    it("handles story with only h3 scenes and no h2 (all children of h1)", async () => {
      const src = ["# Story", "### Scene 1 {#s1}", "Body 1.", "### Scene 2 {#s2}", "Body 2."].join("\n");
      const r = await parse(src);
      const story = r.root.children[0];
      // h3 under h1: depth 3, but h1 is depth 1. Since there's no h2, h3 are deeper than h1's children.
      // They become children of root since there's no depth-2 parent.
      // Actually: stack=[root(0), h1(1)], h3 has depth 3. Pop until depth < 3: stack still has depth-1 top.
      // Hmm, this means h3 would nest under h1.
      expect(story.children).toHaveLength(2);
      expect(story.children[0].id).toBe("s1");
      expect(story.children[1].id).toBe("s2");
    });

    it("handles story with no h1", async () => {
      const src = ["## Chapter 1 {#ch1}", "Chapter body.", "### Scene 1 {#s1}", "Scene body."].join("\n");
      const r = await parse(src);
      expect(r.root.title).toBe("");
      expect(r.root.children).toHaveLength(1);
      expect(r.root.children[0].id).toBe("ch1");
    });

    it("section with template but no children", async () => {
      const src = [
        "# Story",
        "## Chapter 1 {#ch1}",
        "Just a chapter, no scenes.",
        "",
        "## Chapter 2 {#ch2}",
        "### Scene 2.1 {#s1}",
        "This chapter has a scene.",
      ].join("\n");
      const r = await parse(src);
      const story = r.root.children[0];
      expect(r.templateOf(story.children[0])).toContain("Just a chapter");
      expect(story.children[0].children).toEqual([]);
      expect(story.children[1].children).toHaveLength(1);
    });

    it("root has auto-generated id", async () => {
      const r = await parse("# Story");
      expect(r.root.id).toMatch(/^id_\d+$/);
    });
  });

  // -- precompilation --------------------------------------------------------
  describe("precompiled templates", () => {
    it("precompiles every section for markdown by default", async () => {
      const r = await parse("# Story\n\nHello {{name}}.");
      const story = r.root.children[0];
      expect(story.precompiled.format).toBe("markdown");
      expect(story.precompiled.source).toContain("Hello ");
      // Markdown output keeps values verbatim — no escaping in the compiled source.
      expect(story.precompiled.source).not.toContain("escapeExpression");
    });

    it("precompiles for the requested format", async () => {
      const r = await parseStorySource("# Story\n\nHello {{name}}.", { base: "/test/story.md", format: "html" });
      const story = r.root.children[0];
      expect(story.precompiled.format).toBe("html");
      expect(story.precompiled.source).toContain("escapeExpression");
    });

    it("renders markdown into the compiled source for html", async () => {
      const r = await parseStorySource("# Story\n\nHello **{{name}}**.", { base: "/test/story.md", format: "html" });
      const source = r.root.children[0].precompiled.source;
      expect(source).toContain("<h1>Story</h1>");
      expect(source).toContain("<strong>");
      // The expression survived markdown rendering and still compiles to a lookup.
      expect(source).toContain('lookupProperty(helpers,"name")');
    });

    it("leaves markdown alone for markdown", async () => {
      const r = await parse("# Story\n\nHello **{{name}}**.");
      const source = r.root.children[0].precompiled.source;
      expect(source).toContain("**");
      expect(source).not.toContain("<strong>");
    });

    it("keeps handlebars expressions intact through markdown rendering", async () => {
      const src = '{{#nav "a.b"}}go{{/nav}}\n\n{{#if x}}\n\n- a\n\n{{/if}}';
      const r = await parseStorySource(src, { base: "/test/story.md", format: "html" });
      const source = r.root.precompiled.source;
      expect(source).toContain('"a.b"');
      expect(source).toContain('lookupProperty(helpers,"if")');
      expect(source).toContain("<li>a</li>");
      // Markdown escaping and markdown-it-attrs must not have touched the expressions.
      expect(source).not.toContain("&quot;");
      expect(source).not.toContain("{if=");
    });

    it("throws on a template Handlebars cannot compile, naming the section", async () => {
      await expect(parse("# Story\n\n{{#if}}unclosed")).rejects.toThrow(/Failed to precompile section "Story"/);
    });

    it("skips compilation when asked to, still reporting the raw bodies", async () => {
      const bodies: string[] = [];
      const r = await parseStorySource("# Story\n\n{{#if}}unclosed", {
        base: "/test/story.md",
        precompile: false,
        onTemplate: (template) => bodies.push(template),
      });
      expect(bodies).toContain("# Story\n\n{{#if}}unclosed");
      expect(renderTemplate(r.root.children[0].precompiled, {}, { adapter: "markdown" }).text).toBe("");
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
      const precompiled = precompileTemplate("{{{{raw}}}}\n{{x}}\n{{{{/raw}}}}", "html");
      const text = renderTemplate(precompiled, { x: "<b>" }, {
        adapter: "html",
        helpers: { raw: (param) => ({ raw: true, text: param.children ?? "" }) },
      }).text;
      expect(text).toContain("{{x}}");
      expect(text).not.toContain("<b>");
    });

    it("compiles a partial block", () => {
      expect(() => precompileTemplate("{{#> p}}\n- a\n{{/p}}", "html")).not.toThrow();
    });
  });
});
