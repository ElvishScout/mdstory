import { afterEach, describe, it, expect, vi } from "vitest";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseStorySource } from "../src/core/parser.js";
import type { ParsedSection, SourceLoader } from "../src/core/parser.js";
import { normalizePath } from "../src/utils/index.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fakeLoader(files: Record<string, string>): SourceLoader {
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

/** Parses a story, exposing each section's raw body through `templateOf`. */
async function parse(src: string, includes?: Record<string, string>) {
  const story = await parseStorySource(src, {
    base: "/test/story.md",
    loadSource: includes ? fakeLoader(includes) : undefined,
  });
  return { ...story, templateOf: (section: ParsedSection) => section.template };
}

const SCRIPT_DEFAULT = "<script>\nexport default { onEnter() {} };\n</script>";
const SCRIPT_DATA = "<script>\nexport default { data() { return { x: 1 }; } };\n</script>";

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("parseStorySource", () => {
  // -- empty / minimal -------------------------------------------------------
  describe("basic parsing", () => {
    it("parses empty source", async () => {
      const r = await parse("");
      expect(r.metadata).toBeUndefined();
      expect(r.root.id).toMatch(/^id_\d+$/);
      expect(r.root.title).toBe("");
      expect(r.templateOf(r.root)).toBe("");
      expect(r.root.children).toBeUndefined();
      expect(r.root.scripts).toBeUndefined();
      expect(r.root.stylesheets).toBeUndefined();
    });

    it("parses source with only body text (no headings)", async () => {
      const r = await parse("Just some prose.\nNo headings here.");
      expect(r.root.title).toBe("");
      expect(r.templateOf(r.root)).toContain("Just some prose.");
      expect(r.root.children).toBeUndefined();
    });

    it("parses h1 as root child section", async () => {
      const r = await parse("# My Story\n\nStory content.");
      expect(r.root.children).toHaveLength(1);
      expect(r.root.children![0].id).toBe("My Story");
      expect(r.root.children![0].title).toBe("My Story");
      expect(r.templateOf(r.root.children![0])).toContain("# My Story");
    });

    it("parses h1 with explicit id via attrs", async () => {
      const r = await parse("# My Story {#my-story}");
      expect(r.root.children![0].title).toBe("My Story");
      expect(r.root.children![0].id).toBe("my-story");
    });

    it("parses h1 where attrs stripping leaves an empty title", async () => {
      const r = await parse("# {#fallback-id}");
      expect(r.root.children![0].title).toBe("");
      expect(r.root.children![0].id).toBe("fallback-id");
    });

    it("rejects reserved section ids", async () => {
      for (const id of ["__proto__", "constructor", "prototype"]) {
        await expect(parse(`# ${id}\n\nBody.`)).rejects.toThrow(/reserved/);
      }
    });
  });

  // -- handshake / metadata --------------------------------------------------
  describe("handshake metadata", () => {
    it("parses YAML handshake with title and author", async () => {
      const src = ["---", "title: The Adventure", 'author: "Jane Doe"', "---", "# The Adventure"].join("\n");
      const r = await parse(src);
      expect(r.metadata).toMatchObject({ title: "The Adventure", author: { name: "Jane Doe" } });
    });

    it("parses an author given as an object", async () => {
      const src = [
        "---",
        "title: The Adventure",
        "author:",
        "  name: Jane Doe",
        "  email: jane@example.com",
        "---",
        "# The Adventure",
      ].join("\n");
      const r = await parse(src);
      expect(r.metadata!.author).toEqual({ name: "Jane Doe", email: "jane@example.com" });
    });

    it("parses handshake with scope", async () => {
      const src = ["---", "title: G", "scope:", "  score: 0", "  name: hero", "---", "# G"].join("\n");
      const r = await parse(src);
      expect(r.metadata!.scope).toEqual({ score: 0, name: "hero" });
    });

    it("parses handshake with assets (string form)", async () => {
      const src = ["---", "title: A", "assets:", "  bg: https://example.com/bg.png", "---", "# A"].join("\n");
      const r = await parse(src);
      expect(r.metadata!.assets).toEqual({
        bg: { url: "https://example.com/bg.png", mime: "image/png" },
      });
    });

    it("normalizes relative asset URLs against the story's base", async () => {
      const src = [
        "---",
        "assets:",
        "  bg: ./img/bg.png",
        "  up: ../shared/logo.svg",
        "  obj: { url: audio/bgm.mp3, mime: audio/mpeg }",
        "---",
        "# A",
      ].join("\n");
      const r = await parse(src);
      expect(r.metadata!.assets).toEqual({
        bg: { url: await normalizePath("./img/bg.png", "/test/story.md"), mime: "image/png" },
        up: { url: await normalizePath("../shared/logo.svg", "/test/story.md"), mime: "image/svg+xml" },
        obj: { url: await normalizePath("audio/bgm.mp3", "/test/story.md"), mime: "audio/mpeg" },
      });
    });

    it("normalizes every asset URL, keeping the ones that carry a scheme", async () => {
      const src = [
        "---",
        "assets:",
        "  web: https://example.com/bg.png",
        "  data: data:image/svg+xml,%3Csvg%3E",
        "  root: /static/bg.png",
        "---",
        "# A",
      ].join("\n");
      const r = await parse(src);
      expect(r.metadata!.assets).toEqual({
        web: { url: "https://example.com/bg.png", mime: "image/png" },
        data: { url: "data:image/svg+xml,%3Csvg%3E", mime: undefined },
        root: { url: pathToFileURL(path.resolve("/static/bg.png")).toString(), mime: "image/png" },
      });
    });

    it("filters YAML handshake from root template", async () => {
      const src = ["---", "title: Test", "scope:", "  score: 0", "---", "", "### Scene 1 {#s1}", "Scene body."].join(
        "\n",
      );
      const r = await parse(src);
      expect(r.templateOf(r.root)).toBe("");
      expect(r.metadata!.title).toBe("Test");
      expect(r.root.children!.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("embedded assets", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("embeds a local file relative to the included file that declares it", async () => {
      const chapter = ["---", "assets:", "  pkg: { url: ../package.json, embed: true }", "---", "# A"].join("\n");
      const story = await parseStorySource('!include("./tests/chapter.md")', {
        base: path.resolve("story.md"),
        loadSource: fakeLoader({ "/tests/chapter.md": chapter }),
      });
      const data = await readFile("package.json", "base64");
      expect(story.metadata!.assets!.pkg).toStrictEqual({
        url: `data:application/json;base64,${data}`,
        mime: "application/json",
      });
    });

    it("preserves binary bytes across chunks and only fetches opted-in assets", async () => {
      const bytes = new Uint8Array(150001).fill(0xff);
      bytes[0] = 0;
      const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(bytes, { headers: { "Content-Type": "image/png; name=cover.png" } }),
      );
      const story = await parseStorySource(
        [
          "---",
          "assets:",
          "  cover: { url: ./cover, embed: true }",
          "  linked: { url: ./linked.png, embed: false }",
          "  plain: { url: ./plain.png }",
          "---",
          "# A",
        ].join("\n"),
        { base: "https://example.com/story.md" },
      );
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(fetch).toHaveBeenCalledWith("https://example.com/cover");
      expect(story.metadata!.assets).toStrictEqual({
        cover: { url: `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`, mime: "image/png" },
        linked: { url: "https://example.com/linked.png" },
        plain: { url: "https://example.com/plain.png" },
      });
    });

    it("honors an explicit MIME type when converting a data URL", async () => {
      const story = await parse(
        '---\nassets:\n  raw: { url: "data:text/plain,%00%FF", mime: application/octet-stream, embed: true }\n---\n# A',
      );
      expect(story.metadata!.assets!.raw).toStrictEqual({
        url: "data:application/octet-stream;base64,AP8=",
        mime: "application/octet-stream",
      });
    });

    it("reports the asset and HTTP failure instead of embedding an error response", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("missing", { status: 404 }));
      const src = "---\nassets:\n  bg: { url: https://example.com/bg.png, embed: true }\n---\n# A";
      await expect(parse(src)).rejects.toThrow(/bg.*https:\/\/example\.com\/bg\.png.*404/);
    });

    it("rejects non-boolean embed values", async () => {
      const src = '---\nassets:\n  bg: { url: ./bg.png, embed: "false" }\n---\n# A';
      await expect(parse(src)).rejects.toThrow(/Invalid front matter/);
    });
  });

  // -- heading hierarchy -----------------------------------------------------
  describe("heading hierarchy", () => {
    it("parses h1 → h2 full hierarchy", async () => {
      const src = ["Preamble.", "", "# Story", SCRIPT_DEFAULT, "", "## Chapter 1 {#ch1}", SCRIPT_DEFAULT, "", "## Chapter 2 {#ch2}"].join("\n");
      const r = await parse(src);
      expect(r.templateOf(r.root)).toContain("Preamble.");
      expect(r.root.children).toHaveLength(1);

      const story = r.root.children![0];
      expect(story.id).toBe("Story");
      expect(story.title).toBe("Story");
      expect(story.children).toHaveLength(2);
      expect(story.children![0].id).toBe("ch1");
      expect(story.children![0].title).toBe("Chapter 1");
      expect(story.children![1].id).toBe("ch2");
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
      const story = r.root.children![0];
      expect(story.id).toBe("Story");

      // Story template should contain its intro
      expect(r.templateOf(story)).toContain("Story intro.");
      expect(story.scripts).toHaveLength(1);

      // Chapter 1
      const ch1 = story.children![0];
      expect(ch1.id).toBe("ch1");
      expect(ch1.title).toBe("Chapter 1");
      expect(r.templateOf(ch1)).toContain("Chapter intro.");
      expect(ch1.scripts).toHaveLength(1);
      expect(ch1.children).toHaveLength(2);

      expect(ch1.children![0].id).toBe("s1");
      expect(ch1.children![0].title).toBe("Scene 1.1");
      expect(r.templateOf(ch1.children![0])).toContain("Scene one body.");
      expect(ch1.children![0].scripts).toHaveLength(1);

      expect(ch1.children![1].id).toBe("s2");
      expect(ch1.children![1].title).toBe("Scene 1.2");
      expect(r.templateOf(ch1.children![1])).toContain("Scene two body.");
      expect(ch1.children![1].scripts).toBeUndefined();

      // Chapter 2
      const ch2 = story.children![1];
      expect(ch2.id).toBe("ch2");
      expect(ch2.children).toHaveLength(1);
      expect(ch2.children![0].id).toBe("s3");
      expect(r.templateOf(ch2.children![0])).toContain("Another scene.");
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

      const story = r.root.children![0];
      expect(story.children).toHaveLength(2);
      expect(story.children![0].id).toBe("oa");
      expect(r.templateOf(story.children![0])).toContain("Content A.");
      expect(story.children![1].id).toBe("ob");
      expect(r.templateOf(story.children![1])).toContain("Content B.");
      expect(story.children![1].scripts).toHaveLength(1);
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

      const s1 = r.root.children![0].children![0].children![0];
      expect(s1.id).toBe("s1");
      expect(s1.children).toHaveLength(2);
      expect(s1.children![0].id).toBe("sub1");
      expect(r.templateOf(s1.children![0])).toContain("Deep content.");
      expect(s1.children![1].id).toBe("sub2");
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

      let section = r.root.children![0]; // h1
      for (let i = 2; i <= 6; i++) {
        expect(section.children).toHaveLength(1);
        expect(section.children![0].id).toBe(`l${i}`);
        section = section.children![0];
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

      const story = r.root.children![0];
      expect(story.children).toHaveLength(2);
      expect(story.children![0].id).toBe("ch1");
      expect(story.children![1].id).toBe("ch2");

      // Deep is child of ch1
      expect(story.children![0].children).toHaveLength(1);
      expect(story.children![0].children![0].id).toBe("deep");
    });
  });

  // -- id generation ----------------------------------------------------------
  describe("id generation", () => {
    it("generates sequential stable ids for headings with empty titles", async () => {
      const src = ["# Story", "## ", "### ", "### ", "## ", "### "].join("\n");
      const r = await parse(src);
      const children = r.root.children![0].children!;
      expect(children[0].id).toBe("id_1");
      expect(children[0].children![0].id).toBe("id_2");
      expect(children[0].children![1].id).toBe("id_3");
      expect(children[1].id).toBe("id_4");
      expect(children[1].children![0].id).toBe("id_5");
    });

    it("skips reserved ids when generating auto ids", async () => {
      const src = ["# Story", "## Reserved {#id_0}", "## ", "### "].join("\n");
      const r = await parse(src);
      const children = r.root.children![0].children!;
      expect(children[0].id).toBe("id_0");
      expect(children[1].id).toBe("id_2");
      expect(children[1].children![0].id).toBe("id_3");
    });

    it("generates deterministic ids across multiple parses", async () => {
      const src = "# Story\n\n## \n\n### \n\n## ";
      const r1 = await parse(src);
      const r2 = await parse(src);
      const c1 = r1.root.children![0].children!;
      const c2 = r2.root.children![0].children!;
      expect(c1[0].id).toBe(c2[0].id);
      expect(c1[0].children![0].id).toBe(c2[0].children![0].id);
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
      const children = r.root.children![0].children!;
      expect(children[0].id).toBe("custom-ch");
      expect(children[0].children![0].id).toBe("custom-sc");
      expect(children[1].id).toBe("Chapter B");
      expect(children[1].children![0].id).toBe("Scene B1");
      expect(children[2].id).toBe("id_1");
      expect(children[2].children![0].id).toBe("id_2");
    });
  });

  // -- section id paragraph --------------------------------------------------
  describe("section id paragraph", () => {
    it("names a section opened by a separator and drops the line from the body", async () => {
      const src = ["# A {#a}", "", "one", "", "---", "{#chunk}", "", "two"].join("\n");
      const r = await parse(src);
      const [chunk] = r.root.children![0].children!;
      expect(chunk.id).toBe("chunk");
      expect(chunk.title).toBe("");
      expect(r.templateOf(chunk)).toBe("two");
    });

    it("names a heading section that carries no id and drops the line from the body", async () => {
      const src = ["# A {#a}", "## B", "", "{#b}", "", "text"].join("\n");
      const r = await parse(src);
      const b = r.root.children![0].children![0];
      expect(b.id).toBe("b");
      expect(b.title).toBe("B");
      expect(r.templateOf(b)).not.toContain("{#b}");
      expect(r.templateOf(b)).toContain("## B");
      expect(r.templateOf(b)).toContain("text");
    });

    it("accepts blank lines between the heading and the attrs paragraph", async () => {
      const src = ["# A {#a}", "", "---", "", "{#chunk}", "", "two"].join("\n");
      const r = await parse(src);
      const [chunk] = r.root.children![0].children!;
      expect(chunk.id).toBe("chunk");
      expect(r.templateOf(chunk)).toBe("two");
    });

    it("reserves an id given by an attrs paragraph when generating ids", async () => {
      const src = ["# Story", "## ", "---", "{#id_1}", "", "two"].join("\n");
      const r = await parse(src);
      const children = r.root.children![0].children!;
      expect(children[0].id).toBe("id_2");
      expect(children[0].children![0].id).toBe("id_1");
    });

    it("rejects an id containing '.'", async () => {
      const src = ["# A {#a}", "", "---", "{#a.b}", "", "two"].join("\n");
      await expect(parse(src)).rejects.toThrow(/must not contain "\."/);
    });

    it("leaves an attrs paragraph that is not the first block of the body alone", async () => {
      const src = ["# A", "", "body", "", "{#not-an-id}", "", "more"].join("\n");
      const r = await parse(src);
      const a = r.root.children![0];
      expect(a.id).toBe("A");
      expect(r.templateOf(a)).toContain("{#not-an-id}");
    });

    it("leaves an attrs paragraph alone when the section already has an id", async () => {
      const src = ["# A {#a}", "", "{#b}", "", "text"].join("\n");
      const r = await parse(src);
      const a = r.root.children![0];
      expect(a.id).toBe("a");
      expect(r.templateOf(a)).toContain("{#b}");
    });

    it("leaves an attrs paragraph without an id alone", async () => {
      const src = ["# A {#a}", "", "one", "", "---", "{.chunk}", "", "two"].join("\n");
      const r = await parse(src);
      const [chunk] = r.root.children![0].children!;
      expect(chunk.id).toMatch(/^id_\d+$/);
      expect(r.templateOf(chunk)).toContain("{.chunk}");
    });

    it("does not name a section from an attrs paragraph before the first heading", async () => {
      const src = ["{#root}", "", "preamble", "", "# A {#a}", "", "text"].join("\n");
      const r = await parse(src);
      expect(r.root.id).toMatch(/^id_\d+$/);
      expect(r.templateOf(r.root)).toContain("{#root}");
      expect(r.root.children![0].id).toBe("a");
    });
  });

  // -- separators ------------------------------------------------------------
  describe("separators", () => {
    it("opens an untitled child section at a top-level separator", async () => {
      const src = ["# A {#a}", "", "one", "", "---", "", "two"].join("\n");
      const r = await parse(src);
      const a = r.root.children![0];
      expect(a.template.trim()).toBe("# A {#a}\n\none");
      expect(a.children).toHaveLength(1);
      expect(a.children![0].title).toBe("");
      expect(a.children![0].id).toMatch(/^id_\d+$/);
      expect(a.children![0].template).toBe("two");
    });

    it("keeps the section a separator opens a leaf", async () => {
      const src = ["# A {#a}", "", "---", "", "two", "", "### B {#b}", "", "three"].join("\n");
      const r = await parse(src);
      const a = r.root.children![0];
      expect(a.children!.map((child) => child.id)).toEqual([expect.stringMatching(/^id_\d+$/), "b"]);
      expect(a.children![0].children).toBeUndefined();
      expect(a.children![1].template).toBe("### B {#b}\n\nthree");
    });

    it("gives every separator its own section, empty ones included", async () => {
      const src = ["# A {#a}", "", "---", "", "---", "", "two", "", "---"].join("\n");
      const r = await parse(src);
      const a = r.root.children![0];
      expect(a.template.trim()).toBe("# A {#a}");
      expect(a.children!.map((child) => child.template.trim())).toEqual(["", "two", ""]);
    });

    it("ignores separators inside containers and a raw <hr/>", async () => {
      const src = ["# A {#a}", "", "> ---", "", "- item", "", "  ---", "", "<hr/>"].join("\n");
      const r = await parse(src);
      const a = r.root.children![0];
      expect(a.children).toBeUndefined();
      expect(a.template).toContain("> ---");
      expect(a.template).toContain("- item");
      expect(a.template).toContain("<hr/>");
    });

    it("reads a separator directly under a paragraph as a setext heading", async () => {
      const src = ["# A {#a}", "", "two", "---", "", "three"].join("\n");
      const r = await parse(src);
      const a = r.root.children![0];
      expect(a.children!.map((child) => child.title)).toEqual(["two"]);
      expect(a.children![0].template).toBe("two\n---\n\nthree");
    });

    it("scopes scripts and styles to the section after the separator", async () => {
      const src = ["# A {#a}", "", SCRIPT_DEFAULT, "", "---", "", "<style>", ".x {}", "</style>", "", "two"].join(
        "\n",
      );
      const r = await parse(src);
      const [chunk] = r.root.children![0].children!;
      expect(r.root.children![0].scripts).toHaveLength(1);
      expect(chunk.scripts).toBeUndefined();
      expect(chunk.stylesheets).toEqual([".x {}"]);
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
      expect(r.templateOf(r.root.children![0])).toContain("# Story");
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
      const ch1 = r.root.children![0];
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
      const story = r.root.children![0];
      expect(r.templateOf(story)).toContain("Visible text.");
      expect(r.templateOf(story)).toContain("Also visible.");
      expect(r.templateOf(story)).toContain("More visible.");
      expect(r.templateOf(story)).not.toContain("<script>");
      expect(r.templateOf(story)).not.toContain("<style>");
    });

    it("handles section heading without title text (only attrs id)", async () => {
      const src = ["## Chapter 1", "### {#no-title}", "Body after no-title heading."].join("\n");
      const r = await parse(src);
      const ch1 = r.root.children![0];
      const scene = ch1.children![0];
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
      const ch1 = r.root.children![0].children![0];
      expect(ch1.scripts).toHaveLength(1);
      expect(ch1.children![0].scripts).toBeUndefined();
    });

    it("collects scene-level scripts", async () => {
      const src = ["# Story", "## Chapter 1 {#ch1}", "### Scene 1 {#s1}", SCRIPT_DEFAULT, "Scene body."].join("\n");
      const r = await parse(src);
      const s1 = r.root.children![0].children![0].children![0];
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
      const story = r.root.children![0];
      expect(story.scripts).toHaveLength(1);
      expect(story.children![0].scripts).toHaveLength(1);
    });

    it("ignores empty script blocks", async () => {
      const r = await parse("# Story\n<script></script>\n\n## Chapter 1");
      expect(r.root.children![0].scripts).toBeUndefined();
    });

    it("removes empty script blocks from templates", async () => {
      const r = await parse("# Story\n<script></script>\n\n## Chapter 1");
      expect(r.templateOf(r.root.children![0])).not.toContain("<script>");
      expect(r.templateOf(r.root.children![0])).not.toContain("</script>");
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
      const story = r.root.children![0];
      expect(story.stylesheets).toHaveLength(2);
      expect(story.stylesheets![0]).toContain("body { background: black; }");
      expect(story.stylesheets![1]).toContain("h1 { font-size: 2em; }");

      const ch1 = story.children![0];
      expect(ch1.stylesheets).toHaveLength(1);
      expect(ch1.stylesheets![0]).toContain(".chapter { color: red; }");
    });

    it("removes empty style blocks from templates", async () => {
      const r = await parse("# Story\n<style></style>\n\n## Chapter 1");
      expect(r.templateOf(r.root.children![0])).not.toContain("<style>");
      expect(r.templateOf(r.root.children![0])).not.toContain("</style>");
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
      expect(r.root.stylesheets![0]).toContain("root { color: green; }");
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
      const story = r.root.children![0];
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
        loadSource: fakeLoader(includes),
      });

      const story = r.root.children![0];
      expect(story.children).toHaveLength(2);
      expect(story.children![0].id).toBe("inc-ch");
      expect(story.children![0].title).toBe("Included Chapter");
      expect(story.children![0].children![0].id).toBe("inc-sc");
      expect(story.children![1].id).toBe("local");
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
          loadSource: fakeLoader(includes),
        }),
      ).rejects.toThrow(/circular/i);
    });

    it("merges front matter from included files, a later block overriding an earlier key", async () => {
      const includes: Record<string, string> = {
        "/test/chapter.md": ["---", "title: Chapter", "author: A", "---", "", "## Included {#inc}", "Body."].join(
          "\n",
        ),
      };
      const src = [
        "---",
        "title: Story",
        "author: B",
        "scope:",
        "  count: 1",
        "---",
        "",
        "# Story",
        '!include("./chapter.md")',
      ].join("\n");
      const r = await parseStorySource(src, {
        base: "/test/story.md",
        loadSource: fakeLoader(includes),
      });

      expect(r.metadata).toEqual({ title: "Chapter", author: { name: "A" }, scope: { count: 1 } });
      // The block is metadata, not content.
      expect(r.root.children![0].template).not.toContain("title: Chapter");
      expect(r.root.children![0].children![0].id).toBe("inc");
      expect(r.root.children![0].children![0].template).toBe("## Included {#inc}\nBody.");
    });

    it("resolves an included file's assets against that file", async () => {
      const includes: Record<string, string> = {
        "/test/parts/chapter.md": ["---", "assets:", "  bg: ./bg.png", "---", "", "## Included {#inc}"].join("\n"),
      };
      const src = ["# Story", '!include("./parts/chapter.md")'].join("\n");
      const r = await parseStorySource(src, {
        base: "/test/story.md",
        loadSource: fakeLoader(includes),
      });

      expect(r.metadata!.assets).toEqual({
        bg: { url: await normalizePath("./bg.png", "/test/parts/chapter.md"), mime: "image/png" },
      });
    });

    it("keeps a leading separator that is never closed as content", async () => {
      const includes: Record<string, string> = {
        "/test/part.md": ["---", "", "First page.", "", "## Part {#part}"].join("\n"),
      };
      const src = ["# Story", '!include("./part.md")'].join("\n");
      const r = await parseStorySource(src, {
        base: "/test/story.md",
        loadSource: fakeLoader(includes),
      });

      expect(r.metadata).toBeUndefined();
      const story = r.root.children![0];
      expect(story.template).toBe("# Story");
      // The separator opens a section of its own, so it is not front matter and not part of the story's body.
      expect(story.children!.map((child) => child.template.trim())).toEqual(["First page.", "## Part {#part}"]);
    });

    it("names the file when a leading block is not front matter", async () => {
      const includes: Record<string, string> = {
        "/test/part.md": ["---", "First page.", "---", "Second page."].join("\n"),
      };
      const src = ["# Story", '!include("./part.md")'].join("\n");
      await expect(
        parseStorySource(src, {
          base: "/test/story.md",
          loadSource: fakeLoader(includes),
        }),
      ).rejects.toThrow(/Invalid front matter in .*part\.md/);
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
      expect(r.root.children![0].children![0].id).toBe("dup-sc");
      expect(r.root.children![1].children![0].id).toBe("dup-sc");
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
      expect(r.root.children![0].title).toBe("Story");
      const ch1 = r.root.children![0].children![0];
      expect(ch1.title).toBe("Chapter 1");
      expect(ch1.children![0].id).toBe("s1");
      expect(r.templateOf(ch1.children![0])).toContain("Body text.");
    });

    it("handles story with no h1", async () => {
      const src = ["## Chapter 1 {#ch1}", "Chapter body.", "### Scene 1 {#s1}", "Scene body."].join("\n");
      const r = await parse(src);
      expect(r.root.title).toBe("");
      expect(r.root.children).toHaveLength(1);
      expect(r.root.children![0].id).toBe("ch1");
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
      const story = r.root.children![0];
      expect(r.templateOf(story.children![0])).toContain("Just a chapter");
      expect(story.children![0].children).toBeUndefined();
      expect(story.children![1].children).toHaveLength(1);
    });
  });
});
