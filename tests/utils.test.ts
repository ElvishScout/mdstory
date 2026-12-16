import { describe, it, expect } from "vitest";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseKeyValuePairs } from "../src/utils/object.js";
import { StableIdGenerator } from "../src/utils/id.js";
import { hasUrlScheme, loadSource, normalizePath } from "../src/utils/path.js";
import { mergeScripts } from "../src/utils/script.js";
import { injectTemplateData, type TemplateData } from "../src/utils/template.js";
import type { CompiledStory } from "../src/core/compiler.js";

// ---------------------------------------------------------------------------
// StableIdGenerator unit tests
// ---------------------------------------------------------------------------

describe("StableIdGenerator", () => {
  it("generates sequential ids starting from id_0 by default", () => {
    const gen = new StableIdGenerator();
    expect(gen.next()).toBe("id_0");
    expect(gen.next()).toBe("id_1");
    expect(gen.next()).toBe("id_2");
  });

  it("accepts custom init and increment", () => {
    const gen = new StableIdGenerator(10, 5);
    expect(gen.next()).toBe("id_10");
    expect(gen.next()).toBe("id_15");
    expect(gen.next()).toBe("id_20");
  });

  it("skips reserved ids", () => {
    const gen = new StableIdGenerator();
    gen.reserve("id_0");
    gen.reserve("id_1");
    expect(gen.next()).toBe("id_2");
    expect(gen.next()).toBe("id_3");
  });

  it("reserve is idempotent", () => {
    const gen = new StableIdGenerator();
    gen.reserve("id_0");
    gen.reserve("id_0");
    expect(gen.next()).toBe("id_1");
  });

  it("handles interleaved reserve and next calls", () => {
    const gen = new StableIdGenerator();
    expect(gen.next()).toBe("id_0");
    gen.reserve("id_2");
    expect(gen.next()).toBe("id_1");
    expect(gen.next()).toBe("id_3"); // id_2 reserved, skipped
  });

  it("does not regenerate an id returned by next", () => {
    const gen = new StableIdGenerator();
    const first = gen.next();
    const second = gen.next();
    expect(first).not.toBe(second);
    // Cycling through: next also adds to used set
    expect(gen.next()).not.toBe(first);
    expect(gen.next()).not.toBe(second);
  });
});

// ---------------------------------------------------------------------------
// parseKeyValuePairs unit tests
// ---------------------------------------------------------------------------

describe("parseKeyValuePairs", () => {
  it("parses simple flat key-value pairs", () => {
    const result = parseKeyValuePairs([
      ["foo", "bar"],
      ["baz", "qux"],
    ]);
    expect(result).toEqual({ foo: "bar", baz: "qux" });
  });

  it("coerces boolean and number values", () => {
    const result = parseKeyValuePairs([
      ["debug", "true"],
      ["count", "42"],
      ["name", "hello"],
    ]);
    expect(result).toEqual({ debug: true, count: 42, name: "hello" });
  });

  it("converts kebab-case keys to camelCase", () => {
    const result = parseKeyValuePairs([
      ["font-size", "16"],
      ["background-color", "red"],
    ]);
    expect(result).toEqual({ fontSize: 16, backgroundColor: "red" });
  });

  it("supports dot-notation for nested objects", () => {
    const result = parseKeyValuePairs([
      ["ui.theme", "dark"],
      ["ui.fontSize", "14"],
    ]);
    expect(result).toEqual({ ui: { theme: "dark", fontSize: 14 } });
  });

  it("creates arrays when a key segment is a numeric index", () => {
    const result = parseKeyValuePairs([
      ["a.0", "foo"],
      ["a.1", "bar"],
    ]);
    expect(result).toEqual({ a: ["foo", "bar"] });
  });

  it("creates arrays of objects when numeric index has nested keys", () => {
    const result = parseKeyValuePairs([
      ["items.0.name", "first"],
      ["items.0.value", "10"],
      ["items.1.name", "second"],
    ]);
    expect(result).toEqual({
      items: [{ name: "first", value: 10 }, { name: "second" }],
    });
  });

  it("handles nested arrays", () => {
    const result = parseKeyValuePairs([
      ["matrix.0.0", "a"],
      ["matrix.0.1", "b"],
    ]);
    expect(result).toEqual({ matrix: [["a", "b"]] });
  });

  it("handles sparse arrays", () => {
    const result = parseKeyValuePairs([
      ["a.0", "first"],
      ["a.2", "third"],
    ]);
    // sparse: index 1 is a hole
    expect(result).toHaveProperty("a.0", "first");
    expect(result).toHaveProperty("a.2", "third");
    expect((result as any).a[1]).toBeUndefined();
  });

  it("combines camelCase conversion with array indices", () => {
    const result = parseKeyValuePairs([
      ["nav-items.0.label", "Home"],
      ["nav-items.0.href", "/"],
      ["nav-items.1.label", "About"],
    ]);
    expect(result).toEqual({
      navItems: [{ label: "Home", href: "/" }, { label: "About" }],
    });
  });

  it("merges into an optional target object", () => {
    const target = { existing: "value" };
    const result = parseKeyValuePairs([["newKey", "newValue"]], target);
    expect(result).toBe(target);
    expect(result).toEqual({ existing: "value", newKey: "newValue" });
  });

  it("extends nested objects in the target", () => {
    const target = { ui: { theme: "light" } };
    const result = parseKeyValuePairs([["ui.fontSize", "14"]], target);
    expect(result).toEqual({ ui: { theme: "light", fontSize: 14 } });
  });

  it("preserves leading-zero strings as strings (not numbers)", () => {
    const result = parseKeyValuePairs([["zip", "042"] as [string, string]]);
    expect(result).toEqual({ zip: "042" });
  });

  it("coerces '0' to number 0", () => {
    const result = parseKeyValuePairs([["count", "0"] as [string, string]]);
    expect(result).toEqual({ count: 0 });
  });

  it("treats keys with leading zeros as object properties, not array indices", () => {
    const result = parseKeyValuePairs([
      ["a.01", "first"],
      ["a.02", "second"],
    ]);
    expect(result).toEqual({ a: { "01": "first", "02": "second" } });
  });

  it("skips prototype-polluting keys", () => {
    const result = parseKeyValuePairs([
      ["__proto__", "polluted"],
      ["constructor", "polluted"],
      ["prototype", "polluted"],
      ["nested.__proto__.foo", "polluted"],
      ["safe", "value"],
    ]);
    expect((result as any).__proto__).not.toBe("polluted");
    expect((result as any).constructor).not.toBe("polluted");
    expect((result as any).prototype).toBeUndefined();
    expect(result).toEqual({ safe: "value" });
  });

  it("returns a null-prototype object when no target is provided", () => {
    const result = parseKeyValuePairs([["foo", "bar"]]);
    expect(Object.getPrototypeOf(result)).toBe(null);
  });
});

// ---------------------------------------------------------------------------
// mergeScripts unit tests
// ---------------------------------------------------------------------------

describe("mergeScripts", () => {
  it("returns an empty object for an empty script list", async () => {
    const result = await mergeScripts([]);
    expect(result).toEqual({});
  });

  it("returns an empty object when all scripts are whitespace only", async () => {
    const result = await mergeScripts(["  ", "\n\t", ""]);
    expect(result).toEqual({});
  });

  it("merges default exports from multiple scripts", async () => {
    const result = (await mergeScripts(["export default { a: 1 };", "export default { b: 2 };"])) as unknown as Record<
      string,
      unknown
    >;
    expect(result).toEqual({ a: 1, b: 2 });
  });

  it("does not share state between identical scripts with different module ids", async () => {
    const script = `
      let count = 0;
      export default {
        inc: () => ++count,
        get: () => count,
      };
    `;
    const first = (await mergeScripts([script], ["chapter", "1"])) as unknown as {
      inc: () => void;
      get: () => number;
    };
    const second = (await mergeScripts([script], ["chapter", "2"])) as unknown as {
      inc: () => void;
      get: () => number;
    };

    first.inc();
    expect(first.get()).toBe(1);
    expect(second.get()).toBe(0);

    second.inc();
    second.inc();
    expect(second.get()).toBe(2);
    expect(first.get()).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// injectTemplateData unit tests
// ---------------------------------------------------------------------------

describe("injectTemplateData", () => {
  const template = `<html><head><meta charset="UTF-8" /></head><body></body></html>`;

  const story: CompiledStory = {
    metadata: { title: "Test" },
    root: {
      id: "root",
      title: "",
      template: { format: "markdown", source: "Hello" },
      stylesheets: [],
      scripts: [],
      children: [],
    },
  };

  /** Runs every injected `<script>` against one fake `window`, in document order. */
  function evaluate(html: string): Record<string, unknown> {
    const codes = [...html.matchAll(/<script>(window\.MDSTORY = [\s\S]*?)<\/script>/g)].map((match) => match[1]);
    expect(codes.length).toBeGreaterThan(0);
    const window: Record<string, unknown> = {};
    for (const code of codes) {
      new Function("window", code)(window);
    }
    return window;
  }

  /** Drops the injected scripts, leaving the template as it was. */
  function stripInjected(html: string): string {
    return html.replace(/<script>window\.MDSTORY = [\s\S]*?<\/script>/g, "");
  }

  function injectInto(source: string): string {
    return injectTemplateData(source, { compiledStory: story });
  }

  it("assigns the data to window.MDSTORY", () => {
    const data: TemplateData = { compiledStory: story, options: { showHeader: true }, debug: true };
    const window = evaluate(injectTemplateData(template, data));
    expect(window.MDSTORY).toEqual(data);
  });

  it("omits options and debug when they are not provided", () => {
    const window = evaluate(injectTemplateData(template, { compiledStory: story }));
    expect(window.MDSTORY).toEqual({ compiledStory: story });
  });

  it("keeps replacement patterns in the story text literal", () => {
    const tricky: CompiledStory = {
      ...story,
      root: { ...story.root, template: { format: "markdown", source: "cost $& and $` and $' and $1" } },
    };
    const window = evaluate(injectTemplateData(template, { compiledStory: tricky }));
    expect((window.MDSTORY as TemplateData).compiledStory.root.template.source).toBe("cost $& and $` and $' and $1");
  });

  it("escapes the sequences story text could use to close the script block", () => {
    const tricky: CompiledStory = {
      ...story,
      root: { ...story.root, template: { format: "markdown", source: "</script><!-- <b>" } },
    };
    const html = injectTemplateData(template, { compiledStory: tricky });
    expect(html).not.toContain("</script><!--");
    expect(html).not.toContain("<!--");
    expect((evaluate(html).MDSTORY as TemplateData).compiledStory.root.template.source).toBe("</script><!-- <b>");
  });

  it("leaves every other `<` in the payload as it is", () => {
    const tricky: CompiledStory = {
      ...story,
      root: { ...story.root, template: { format: "markdown", source: "<p>a</p> 3 < 4 & <b>" } },
    };
    const html = injectTemplateData(template, { compiledStory: tricky });
    // Script data only ends at `</script`, so the rest costs nothing to keep.
    expect(html).toContain("<p>a</p> 3 < 4 & <b>");
    expect((evaluate(html).MDSTORY as TemplateData).compiledStory.root.template.source).toBe("<p>a</p> 3 < 4 & <b>");
  });

  it("injects a script tag just before </head>", () => {
    const html = injectTemplateData(template, { compiledStory: story });
    expect(html).toContain("<script>window.MDSTORY = ");
    expect(html.indexOf("<script>window.MDSTORY")).toBeGreaterThan(html.indexOf("<meta charset"));
    expect(html.indexOf("<script>window.MDSTORY")).toBeLessThan(html.indexOf("</head>"));
  });

  it("falls back to before <body> when there is no </head>", () => {
    const html = injectTemplateData(`<html><body><div id="app"></div></body></html>`, { compiledStory: story });
    expect(html.indexOf("<script>window.MDSTORY")).toBeLessThan(html.indexOf("<body>"));
  });

  it("prepends when the template has neither head nor body", () => {
    const html = injectTemplateData(`<div id="app"></div>`, { compiledStory: story });
    expect(html.startsWith("<script>window.MDSTORY = ")).toBe(true);
  });

  // ── Insertion point ───────────────────────────────────────────────────────

  it("leaves the rest of the template untouched", () => {
    const source = `<html><head><script>console.log("head")</script></head><body><script>console.log("body")</script></body></html>`;
    expect(stripInjected(injectInto(source))).toBe(source);
  });

  it("matches the head tags regardless of case and attributes", () => {
    const html = injectInto(`<HTML><HEAD lang="en"><title>x</title></HEAD><BODY></BODY></HTML>`);
    expect(html.indexOf("<script>window.MDSTORY")).toBeGreaterThan(html.indexOf("<title>"));
    expect(html.indexOf("<script>window.MDSTORY")).toBeLessThan(html.indexOf("</HEAD>"));
  });

  it("tolerates whitespace inside the closing head tag", () => {
    const html = injectInto(`<html><head><title>x</title></head ><body></body></html>`);
    expect(html.indexOf("<script>window.MDSTORY")).toBeLessThan(html.indexOf("</head >"));
  });

  it("injects after <head> when it is never closed and there is no body", () => {
    const html = injectInto(`<html><head><meta charset="UTF-8" /></html>`);
    expect(html.startsWith(`<html><head><script>window.MDSTORY = `)).toBe(true);
  });

  it("injects before <body> with attributes", () => {
    const html = injectInto(`<html><body class="dark" data-x="1"><div id="app"></div></body></html>`);
    expect(html.indexOf("<script>window.MDSTORY")).toBeLessThan(html.indexOf(`<body class="dark"`));
  });

  it("does not mistake lookalike tags for <head> or <body>", () => {
    const html = injectInto(`<header>nav</header><bodyguard>x</bodyguard>`);
    expect(html.startsWith("<script>window.MDSTORY = ")).toBe(true);
  });

  it("ignores </head> inside an HTML comment", () => {
    const html = injectInto(`<html><head><!-- </head> --><title>x</title></head><body></body></html>`);
    expect(html.indexOf("<script>window.MDSTORY")).toBeGreaterThan(html.indexOf("-->"));
    expect(html.indexOf("<script>window.MDSTORY")).toBeLessThan(html.lastIndexOf("</head>"));
  });

  it("ignores </head> inside an inline script", () => {
    const html = injectInto(`<html><head><script>const close = "</head>";</script></head><body></body></html>`);
    expect(html.indexOf("<script>window.MDSTORY")).toBeGreaterThan(html.indexOf(`const close`));
    expect(html.indexOf("<script>window.MDSTORY")).toBeLessThan(html.lastIndexOf("</head>"));
  });

  it("ignores </head> inside a style block", () => {
    const html = injectInto(`<html><head><style>.x::after { content: "</head>"; }</style></head><body></body></html>`);
    expect(html.indexOf("<script>window.MDSTORY")).toBeGreaterThan(html.indexOf("content:"));
    expect(html.indexOf("<script>window.MDSTORY")).toBeLessThan(html.lastIndexOf("</head>"));
  });

  it("ignores an unterminated comment", () => {
    const html = injectInto(`<div id="app"></div><!-- </head>`);
    expect(html.startsWith("<script>window.MDSTORY = ")).toBe(true);
  });

  it("returns only the script for an empty template", () => {
    const html = injectInto("");
    expect(html.startsWith("<script>window.MDSTORY = ")).toBe(true);
    expect(html.endsWith("</script>")).toBe(true);
    expect(evaluate(html).MDSTORY).toEqual({ compiledStory: story });
  });

  it("lets the last injection win when applied twice", () => {
    const first = { compiledStory: story };
    const second: TemplateData = { compiledStory: { ...story, metadata: { title: "Second" } } };
    const html = injectTemplateData(injectTemplateData(template, first), second);
    expect((evaluate(html).MDSTORY as TemplateData).compiledStory.metadata.title).toBe("Second");
  });

  // ── Payload escaping ──────────────────────────────────────────────────────

  it("never adds a closing script tag from the payload", () => {
    const tricky: CompiledStory = {
      ...story,
      root: { ...story.root, template: { format: "markdown", source: `</script></SCRIPT ></script\n><!-- <script>` } },
    };
    const source = `<html><head></head><body><script>console.log("x")</script></body></html>`;
    const html = injectTemplateData(source, { compiledStory: tricky });
    const closings = (html.match(/<\/script/gi) ?? []).length;
    expect(closings).toBe((source.match(/<\/script/gi) ?? []).length + 1);
    expect((evaluate(html).MDSTORY as TemplateData).compiledStory.root.template.source).toBe(
      tricky.root.template.source,
    );
  });

  it("escapes U+2028 and U+2029 so the payload stays on one line", () => {
    const tricky: CompiledStory = {
      ...story,
      root: { ...story.root, template: { format: "markdown", source: "line\u2028separator\u2029paragraph" } },
    };
    const html = injectTemplateData(template, { compiledStory: tricky });
    expect(html).not.toContain("\u2028");
    expect(html).not.toContain("\u2029");
    expect((evaluate(html).MDSTORY as TemplateData).compiledStory.root.template.source).toBe(
      "line\u2028separator\u2029paragraph",
    );
  });

  it("preserves non-ASCII text", () => {
    const tricky: CompiledStory = {
      ...story,
      metadata: { title: "📖 故事" },
      root: { ...story.root, template: { format: "markdown", source: "こんにちは — ¡hola!" } },
    };
    const window = evaluate(injectTemplateData(template, { compiledStory: tricky }));
    expect(window.MDSTORY).toEqual({ compiledStory: tricky });
  });

  it("keeps nested structures and empty objects intact", () => {
    const tricky: CompiledStory = {
      metadata: {},
      root: {
        id: "root",
        title: "",
        template: { format: "markdown", source: "" },
        stylesheets: [],
        scripts: [],
        children: [
          {
            id: "a",
            title: "A",
            template: { format: "markdown", source: "a" },
            stylesheets: ["b{}"],
            scripts: [],
            children: [],
          },
          {
            id: "b",
            title: "B",
            template: { format: "markdown", source: "b" },
            stylesheets: [],
            scripts: ["export default {};"],
            children: [],
          },
        ],
      },
    };
    const window = evaluate(injectTemplateData(template, { compiledStory: tricky, options: {} }));
    expect(window.MDSTORY).toEqual({ compiledStory: tricky, options: {} });
  });
});

// ---------------------------------------------------------------------------
// normalizePath / loadSource unit tests
// ---------------------------------------------------------------------------

describe("normalizePath", () => {
  const dir = path.resolve("tests");
  const dirBase = `${dir}${path.sep}`;
  const fileUrl = (target: string) => pathToFileURL(target).toString();

  it("turns a local path into a file URL", async () => {
    expect(await normalizePath("./parser.test.ts", dirBase)).toBe(fileUrl(path.join(dir, "parser.test.ts")));
    expect(await normalizePath("parser.test.ts", path.join(dir, "story.md"))).toBe(
      fileUrl(path.join(dir, "parser.test.ts")),
    );
    expect(await normalizePath("../package.json", dirBase)).toBe(fileUrl(path.resolve(dir, "../package.json")));
    expect(await normalizePath(path.join(dir, "parser.test.ts"))).toBe(fileUrl(path.join(dir, "parser.test.ts")));
  });

  it("resolves a relative target against a file URL base", async () => {
    const base = fileUrl(path.join(dir, "story.md"));
    expect(await normalizePath("./ch.md", base)).toBe(fileUrl(path.join(dir, "ch.md")));
    expect(await normalizePath("../shared/logo.svg", base)).toBe(fileUrl(path.resolve(dir, "../shared/logo.svg")));
  });

  it("keeps a target written as a directory one", async () => {
    expect(await normalizePath("./", dirBase)).toBe(`${fileUrl(dir)}/`);
  });

  it("keeps a URL that carries a scheme as it is", async () => {
    expect(await normalizePath("https://example.com/a.md")).toBe("https://example.com/a.md");
    expect(await normalizePath("data:image/svg+xml,%3Csvg%3E")).toBe("data:image/svg+xml,%3Csvg%3E");
  });
});

describe("hasUrlScheme", () => {
  it("tells a scheme from a Windows drive letter", () => {
    expect(hasUrlScheme("https://example.com")).toBe(true);
    expect(hasUrlScheme("data:text/plain,hi")).toBe(true);
    expect(hasUrlScheme("file:///D:/a")).toBe(true);
    expect(hasUrlScheme("C:\\img\\bg.png")).toBe(false);
    expect(hasUrlScheme("C:/img/bg.png")).toBe(false);
    expect(hasUrlScheme("./bg.png")).toBe(false);
  });
});

describe("loadSource", () => {
  it("reads the source behind a file URL", async () => {
    const url = await normalizePath("./package.json", `${path.resolve(".")}${path.sep}`);
    expect(url.startsWith("file://")).toBe(true);
    expect(JSON.parse(await loadSource(url)).name).toBe("@elvishscout/mdstory");
  });
});