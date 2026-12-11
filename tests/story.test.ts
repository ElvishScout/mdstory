import { describe, it, expect, afterEach, vi } from "vitest";
import { parseStorySource } from "../src/core/parser.js";
import { Story, fromParsed, useInjected } from "../src/core/story.js";
import type { ParsedStory } from "../src/core/parser.js";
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

async function parsed(): Promise<ParsedStory> {
  return parseStorySource(SOURCE, { base: "/test/story.md" });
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

// ---------------------------------------------------------------------------
// useInjected
// ---------------------------------------------------------------------------

describe("useInjected", () => {
  it("throws when nothing has been injected", async () => {
    await expect(useInjected()).rejects.toThrow(/No story has been injected/);
  });

  it("throws when the injected data carries no parsed story", async () => {
    // 故意构造缺 parsedStory 的注入数据
    globals.MDSTORY = { options: { showHeader: true } } as unknown as TemplateData;
    await expect(useInjected()).rejects.toThrow(/No story has been injected/);
  });

  it("builds a story from the injected parsed story", async () => {
    globals.MDSTORY = { parsedStory: await parsed() };

    const { story } = await useInjected();

    expect(story).toBeInstanceOf(Story);
    expect(story.root.children.map((child) => child.id)).toEqual(["Start"]);
    expect(story.root.walk(["Start", "Nested"])?.title).toBe("Nested");
  });

  it("returns the injected options", async () => {
    globals.MDSTORY = { parsedStory: await parsed(), options: { showHeader: true, count: 42 } };

    const { options } = await useInjected();

    expect(options).toEqual({ showHeader: true, count: 42 });
  });

  it("returns empty options when none were injected", async () => {
    globals.MDSTORY = { parsedStory: await parsed() };

    const { options } = await useInjected();

    expect(options).toEqual({});
  });

  it("works without a location, i.e. without URL parameters", async () => {
    globals.MDSTORY = { parsedStory: await parsed(), options: { showHeader: true } };

    const { options } = await useInjected();

    expect(options).toEqual({ showHeader: true });
  });

  it("lets URL query parameters override the injected options", async () => {
    globals.MDSTORY = { parsedStory: await parsed(), options: { showHeader: true, count: 42 } };
    globals.location = { search: "?showHeader=false&name=hello" };

    const { options } = await useInjected();

    expect(options).toEqual({ showHeader: false, count: 42, name: "hello" });
  });

  it("camel-cases and nests keys coming from the URL", async () => {
    globals.MDSTORY = { parsedStory: await parsed() };
    globals.location = { search: "?show-header=false&theme.dark=true&items.0=a" };

    const { options } = await useInjected();

    expect(options).toEqual({ showHeader: false, theme: { dark: true }, items: ["a"] });
  });

  it("keeps the injected options untouched", async () => {
    const injected = { showHeader: true, nested: { keep: 1 } };
    globals.MDSTORY = { parsedStory: await parsed(), options: injected };
    globals.location = { search: "?showHeader=false&nested.keep=2" };

    const { options } = await useInjected();

    expect(options).not.toBe(injected);
    expect(injected).toEqual({ showHeader: true, nested: { keep: 1 } });
    expect(options).toEqual({ showHeader: false, nested: { keep: 2 } });
  });

  it("ignores an empty query string", async () => {
    globals.MDSTORY = { parsedStory: await parsed(), options: { showHeader: true } };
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
    globals.MDSTORY = { parsedStory: await parsed(), debug: true };
    vi.spyOn(console, "log").mockImplementation(() => {});

    await play((await useInjected()).story);

    expect(debugLogs().some(([message]) => message === "--- [debug] path:")).toBe(true);
  });

  it("stays silent when the injected flag is false", async () => {
    globals.MDSTORY = { parsedStory: await parsed(), debug: false };
    vi.spyOn(console, "log").mockImplementation(() => {});

    await play((await useInjected()).story);

    expect(debugLogs()).toHaveLength(0);
  });

  it("stays silent when no flag was injected", async () => {
    globals.MDSTORY = { parsedStory: await parsed() };
    vi.spyOn(console, "log").mockImplementation(() => {});

    await play((await useInjected()).story);

    expect(debugLogs()).toHaveLength(0);
  });

  it("honours an explicit debug: true over an injected false", async () => {
    globals.MDSTORY = { parsedStory: await parsed(), debug: false };
    vi.spyOn(console, "log").mockImplementation(() => {});

    await play((await useInjected()).story, true);

    expect(debugLogs().some(([message]) => message === "--- [debug] path:")).toBe(true);
  });

  it("honours an explicit debug: false over an injected true", async () => {
    globals.MDSTORY = { parsedStory: await parsed(), debug: true };
    vi.spyOn(console, "log").mockImplementation(() => {});

    await play((await useInjected()).story, false);

    expect(debugLogs()).toHaveLength(0);
  });

  it("applies to stories that were not created from the injected data", async () => {
    globals.MDSTORY = { parsedStory: await parsed(), debug: true };
    vi.spyOn(console, "log").mockImplementation(() => {});

    await play(await fromParsed(await parsed()));

    expect(debugLogs().some(([message]) => message === "--- [debug] path:")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// html playback
// ---------------------------------------------------------------------------

describe("html playback", () => {
  it("renders markdown to HTML across a whole play loop", async () => {
    const story = await fromParsed(
      await parseStorySource("# Start\n\nHello **world**\n\n{{#nav null}}End{{/nav}}", {
        base: "/test/story.md",
        format: "html",
      }),
    );

    const steps = await drive(story.play({ adapter: "html" }), () => ({ type: "continue" as const }));
    const text = steps.map((step) => step.text).join("");

    expect(text).toContain("<h1>Start</h1>");
    expect(text).toContain("<strong>world</strong>");
    expect(text).toContain("<button");
  });
});
