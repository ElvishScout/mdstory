import { describe, it, expect, afterEach, vi } from "vitest";
import { parseStorySource } from "../src/core/parser.js";
import { Story, fromCompiled, useInjected } from "../src/core/story.js";
import { compileStory } from "../src/core/compiler.js";
import type { CompiledStory } from "../src/core/compiler.js";
import type { DebugInfo } from "../src/core/session.js";
import type { TemplateData } from "../src/utils/template.js";
import { drive } from "./drive.js";

const SOURCE = `\
# Start

Hello

## Nested

World
`;

const globals = globalThis as { MDSTORY?: TemplateData; location?: { search: string } };
const original = {
  MDSTORY: Object.getOwnPropertyDescriptor(globalThis, "MDSTORY"),
  location: Object.getOwnPropertyDescriptor(globalThis, "location"),
};

function restore(key: "MDSTORY" | "location") {
  const descriptor = original[key];
  if (descriptor) {
    Object.defineProperty(globalThis, key, descriptor);
  } else {
    delete globals[key];
  }
}

afterEach(() => {
  restore("MDSTORY");
  restore("location");
  vi.restoreAllMocks();
});

async function compiled(): Promise<CompiledStory> {
  return compileStory(await parseStorySource(SOURCE, { base: "/test/story.md" }));
}

/** Plays a story to its end, optionally forcing `PlayOptions.debug`. */
async function play(story: Story, debug?: boolean) {
  await drive(
    story.play({
      adapter: "markdown",
      ...(debug === undefined ? {} : { debug }),
    }),
    () => ({ type: "end" as const }),
  );
}

function debugLogs(): unknown[][] {
  return (console.log as unknown as { mock: { calls: unknown[][] } }).mock.calls;
}

/** The debug blocks among the logged calls: a `[debug] <path>:` header plus the live scope object. */
function debugBlocks(): unknown[][] {
  return debugLogs().filter(([message]) => typeof message === "string" && message.startsWith("[debug] "));
}

// ---------------------------------------------------------------------------
// useInjected
// ---------------------------------------------------------------------------

describe("useInjected", () => {
  it("throws when nothing has been injected", async () => {
    await expect(useInjected()).rejects.toThrow(/No story has been injected/);
  });

  it("throws when the injected data carries no compiled story", async () => {
    // 故意构造缺 compiledStory 的注入数据
    globals.MDSTORY = { options: { showHeader: true } } as unknown as TemplateData;
    await expect(useInjected()).rejects.toThrow(/No story has been injected/);
  });

  it("builds a story from the injected compiled story", async () => {
    globals.MDSTORY = { compiledStory: await compiled() };

    const { story } = await useInjected();

    expect(story).toBeInstanceOf(Story);
    expect(story.root.children.map((child) => child.id)).toEqual(["Start"]);
    expect(story.root.walk(["Start", "Nested"])?.title).toBe("Nested");
  });

  it("returns the injected options", async () => {
    globals.MDSTORY = { compiledStory: await compiled(), options: { showHeader: true, count: 42 } };

    const { options } = await useInjected();

    expect(options).toEqual({ showHeader: true, count: 42 });
  });

  it("returns empty options when none were injected", async () => {
    globals.MDSTORY = { compiledStory: await compiled() };

    const { options } = await useInjected();

    expect(options).toEqual({});
  });

  it("works without a location, i.e. without URL parameters", async () => {
    globals.MDSTORY = { compiledStory: await compiled(), options: { showHeader: true } };

    const { options } = await useInjected();

    expect(options).toEqual({ showHeader: true });
  });

  it("lets URL query parameters override the injected options", async () => {
    globals.MDSTORY = { compiledStory: await compiled(), options: { showHeader: true, count: 42 } };
    globals.location = { search: "?showHeader=false&name=hello" };

    const { options } = await useInjected();

    expect(options).toEqual({ showHeader: false, count: 42, name: "hello" });
  });

  it("camel-cases and nests keys coming from the URL", async () => {
    globals.MDSTORY = { compiledStory: await compiled() };
    globals.location = { search: "?show-header=false&theme.dark=true&items.0=a" };

    const { options } = await useInjected();

    expect(options).toEqual({ showHeader: false, theme: { dark: true }, items: ["a"] });
  });

  it("keeps the injected options untouched", async () => {
    const injected = { showHeader: true, nested: { keep: 1 } };
    globals.MDSTORY = { compiledStory: await compiled(), options: injected };
    globals.location = { search: "?showHeader=false&nested.keep=2" };

    const { options } = await useInjected();

    expect(options).not.toBe(injected);
    expect(injected).toEqual({ showHeader: true, nested: { keep: 1 } });
    expect(options).toEqual({ showHeader: false, nested: { keep: 2 } });
  });

  it("ignores an empty query string", async () => {
    globals.MDSTORY = { compiledStory: await compiled(), options: { showHeader: true } };
    globals.location = { search: "" };

    const { options } = await useInjected();

    expect(options).toEqual({ showHeader: true });
  });
});

// ---------------------------------------------------------------------------
// Injected debug flag
// ---------------------------------------------------------------------------

describe("injected debug flag", () => {
  it("logs before each render when the injected flag is true", async () => {
    globals.MDSTORY = { compiledStory: await compiled(), debug: true };
    vi.spyOn(console, "log").mockImplementation(() => {});

    await play((await useInjected()).story);

    expect(debugBlocks().length).toBeGreaterThan(0);
    // The scope is logged as a live object, so browser devtools can fold it.
    expect(debugBlocks().every(([, scope]) => typeof scope === "object" && scope !== null)).toBe(true);
  });

  it("stays silent when the injected flag is false", async () => {
    globals.MDSTORY = { compiledStory: await compiled(), debug: false };
    vi.spyOn(console, "log").mockImplementation(() => {});

    await play((await useInjected()).story);

    expect(debugLogs()).toHaveLength(0);
  });

  it("stays silent when no flag was injected", async () => {
    globals.MDSTORY = { compiledStory: await compiled() };
    vi.spyOn(console, "log").mockImplementation(() => {});

    await play((await useInjected()).story);

    expect(debugLogs()).toHaveLength(0);
  });

  it("honours an explicit debug: true over an injected false", async () => {
    globals.MDSTORY = { compiledStory: await compiled(), debug: false };
    vi.spyOn(console, "log").mockImplementation(() => {});

    await play((await useInjected()).story, true);

    expect(debugBlocks().length).toBeGreaterThan(0);
  });

  it("honours an explicit debug: false over an injected true", async () => {
    globals.MDSTORY = { compiledStory: await compiled(), debug: true };
    vi.spyOn(console, "log").mockImplementation(() => {});

    await play((await useInjected()).story, false);

    expect(debugLogs()).toHaveLength(0);
  });

  it("applies to stories that were not created from the injected data", async () => {
    globals.MDSTORY = { compiledStory: await compiled(), debug: true };
    vi.spyOn(console, "log").mockImplementation(() => {});

    await play(await fromCompiled(await compiled()));

    expect(debugBlocks().length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// debug function
// ---------------------------------------------------------------------------

describe("debug function", () => {
  it("hands the debug info to the function instead of logging it", async () => {
    const seen: DebugInfo[] = [];
    vi.spyOn(console, "log").mockImplementation(() => {});

    const story = await fromCompiled(await compiled());
    await drive(
      story.play({ adapter: "markdown", debug: (info) => void seen.push(info) }),
      () => ({ type: "end" as const }),
    );

    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]).toEqual({ path: "(root)", scope: {} });
    expect(debugLogs()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// resolveTarget
// ---------------------------------------------------------------------------

describe("resolveTarget", () => {
  async function storyFrom(source: string): Promise<Story> {
    return fromCompiled(compileStory(await parseStorySource(source, { base: "/test/story.md" })));
  }

  it("returns null for an end-of-story target", async () => {
    const story = await storyFrom("# A {#a}");

    expect(story.resolveTarget(null, ["a"])).toBeNull();
  });

  it("expands outward from the start node into ancestor subtrees", async () => {
    const story = await storyFrom(
      ["# A {#a}", "## A1 {#a1}", "# B {#b}", "## X {#x}"].join("\n"),
    );

    expect(story.resolveTarget("x", ["a"])).toEqual(["b", "x"]);
    expect(story.resolveTarget("x", ["a", "a1"])).toEqual(["b", "x"]);
    expect(story.resolveTarget("b", ["a", "a1"])).toEqual(["b"]);
  });

  it("locks the innermost ancestor subtree before comparing depth globally", async () => {
    const story = await storyFrom(
      ["# A {#a}", "## A1 {#a1}", "### Deep {#deep}", "#### T {#t}", "# B {#b}", "# T {#t}"].join("\n"),
    );

    expect(story.resolveTarget("t", ["a", "a1"])).toEqual(["a", "a1", "deep", "t"]);
    // From B only the root subtree has a match: the shallowest match wins.
    expect(story.resolveTarget("t", ["b"])).toEqual(["t"]);
  });

  it("picks the BFS-first match inside the locked subtree: shallowest depth, then leftmost tin", async () => {
    const story = await storyFrom(
      ["# A {#a}", "## L {#l}", "### X {#x}", "## R {#r}", "### X {#x}"].join("\n"),
    );

    expect(story.resolveTarget("x", ["a"])).toEqual(["a", "l", "x"]);
  });

  it("matches full paths by suffix sequence, including the start node itself", async () => {
    const story = await storyFrom(
      ["# A {#a}", "## L {#l}", "### X {#x}", "## R {#r}", "### X {#x}"].join("\n"),
    );

    expect(story.resolveTarget("l.x", ["a", "r", "x"])).toEqual(["a", "l", "x"]);
    expect(story.resolveTarget("a.l", ["a", "r", "x"])).toEqual(["a", "l"]);
    expect(story.resolveTarget("x", ["a", "r", "x"])).toEqual(["a", "r", "x"]);
    expect(() => story.resolveTarget("r.l.x", ["a"])).toThrow(/Target not found/);
  });

  it("resolves long (over-threshold) targets by reusing the suffix bucket", async () => {
    const story = await storyFrom(
      [
        "# A {#a}",
        "## B {#b}",
        "### C {#c}",
        "#### D {#d}",
        "# Z {#z}",
        "## B {#b}",
        "### C {#c}",
        "#### D {#d}",
      ].join("\n"),
    );

    expect(story.resolveTarget("a.b.c.d", ["a", "b"])).toEqual(["a", "b", "c", "d"]);
    expect(story.resolveTarget("a.b.c.d", ["z"])).toEqual(["a", "b", "c", "d"]);
    expect(story.resolveTarget("z.b.c.d", ["a", "b"])).toEqual(["z", "b", "c", "d"]);
    expect(story.resolveTarget("b.c.d", ["z", "b"])).toEqual(["z", "b", "c", "d"]);
    expect(() => story.resolveTarget("x.b.c.d", ["z"])).toThrow(/Target not found/);
    expect(() => story.resolveTarget("a.b.c.d.e", ["z"])).toThrow(/Target not found/);
  });

  it("keeps innermost-subtree and BFS priority for long targets", async () => {
    const story = await storyFrom(
      [
        "# A {#a}",
        "## B {#b}",
        "### C {#c}",
        "#### D {#d}",
        "# P {#p}",
        "## A {#a}",
        "### B {#b}",
        "#### C {#c}",
        "##### D {#d}",
      ].join("\n"),
    );

    // Inside T(p) the only candidate is the deeper copy; from the root subtree
    // the shallower candidate wins.
    expect(story.resolveTarget("a.b.c.d", ["p"])).toEqual(["p", "a", "b", "c", "d"]);
    expect(story.resolveTarget("a.b.c.d", ["p", "a"])).toEqual(["p", "a", "b", "c", "d"]);
    expect(story.resolveTarget("a.b.c.d", [])).toEqual(["a", "b", "c", "d"]);
  });

  it("can warm target buckets ahead of time", async () => {
    const story = await storyFrom(["# A {#a}", "## B {#b}", "### C {#c}", "#### D {#d}"].join("\n"));

    story.warmupTargets();
    story.warmupTargets(2);
    story.warmupTargets([1, 4]);

    expect(story.resolveTarget("a.b.c.d", ["a"])).toEqual(["a", "b", "c", "d"]);
  });
});

// ---------------------------------------------------------------------------
// html playback
// ---------------------------------------------------------------------------

describe("html playback", () => {
  it("renders markdown to HTML across a whole play loop", async () => {
    const story = await fromCompiled(
      compileStory(
        await parseStorySource("# Start\n\nHello **world**\n\n{{#nav null}}End{{/nav}}", { base: "/test/story.md" }),
        { format: "html" },
      ),
    );

    const steps = await drive(story.play({ adapter: "html" }), () => ({ type: "continue" as const }));
    const text = steps.map((step) => step.text).join("");

    expect(text).toContain("<h1>Start</h1>");
    expect(text).toContain("<strong>world</strong>");
    expect(text).toContain("<button");
  });
});
