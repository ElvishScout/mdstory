import { describe, it, expect } from "vitest";
import { parseStorySource } from "../src/core/parser.js";
import { compileStory } from "../src/core/compiler.js";
import { fromCompiled } from "../src/core/story.js";
import { drive } from "./drive.js";

async function makeStory(src: string) {
  return fromCompiled(compileStory(await parseStorySource(src, { base: "/test/story.md" })));
}

const SHOUT = `<script>
export default {
  helpers: {
    shout({ args: [text] }) {
      return String(text).toUpperCase();
    },
  },
};
</script>`;

describe("story-defined helpers", () => {
  it("makes a section's helpers visible in its own template", async () => {
    const story = await makeStory(`# A {#a}

${SHOUT}

{{shout "hi"}}
`);

    expect(story.root.walk(["a"])!.render({}).text).toContain("HI");
  });

  it("makes them visible in descendant sections", async () => {
    const story = await makeStory(`# A {#a}

${SHOUT}

## B {#b}

### C {#c}

{{shout "hi"}}
`);

    expect(story.root.walk(["a", "b", "c"])!.render({}).text).toContain("HI");
  });

  it("hides them from ancestors and siblings", async () => {
    const story = await makeStory(`# A {#a}

{{shout "hi"}}

## B {#b}

${SHOUT}

{{shout "hi"}}

## C {#c}

{{shout "hi"}}
`);

    expect(story.root.walk(["a", "b"])!.render({}).text).toContain("HI");
    expect(story.root.walk(["a"])!.render({}).text).not.toContain("HI");
    expect(story.root.walk(["a", "c"])!.render({}).text).not.toContain("HI");
  });

  it("lets an inner section shadow an ancestor helper of the same name", async () => {
    const story = await makeStory(`# A {#a}

<script>
export default { helpers: { tone: () => "outer" } };
</script>

{{tone}}

## B {#b}

<script>
export default { helpers: { tone: () => "inner" } };
</script>

{{tone}}

### C {#c}

{{tone}}
`);

    expect(story.root.walk(["a"])!.render({}).text).toContain("outer");
    expect(story.root.walk(["a", "b"])!.render({}).text).toContain("inner");
    expect(story.root.walk(["a", "b", "c"])!.render({}).text).toContain("inner");
  });

  it("allows sibling sections to declare the same name", async () => {
    const story = await makeStory(`# A {#a}

<script>
export default { helpers: { tone: () => "a" } };
</script>

{{tone}}

# B {#b}

<script>
export default { helpers: { tone: () => "b" } };
</script>

{{tone}}
`);

    expect(story.root.walk(["a"])!.render({}).text).toContain("a");
    expect(story.root.walk(["b"])!.render({}).text).toContain("b");
  });

  it("combines helpers from several script blocks in one section", async () => {
    const story = await makeStory(`# A {#a}

<script>
export default { helpers: { a: () => "A" } };
</script>

<script>
export default { helpers: { b: () => "B" } };
</script>

{{a}}{{b}}
`);

    expect(story.root.walk(["a"])!.render({}).text).toContain("AB");
  });

  it("lets story helpers shadow host helpers of the same name", async () => {
    const story = await makeStory(`# A {#a}

${SHOUT}

{{shout "hi"}}
`);

    expect(story.root.walk(["a"])!.render({}, { helpers: { shout: () => "host" } }).text).toContain("HI");
  });

  it("keeps host helpers available for names the story does not declare", async () => {
    const story = await makeStory(`# A {#a}

{{host}}
`);

    expect(story.root.walk(["a"])!.render({}, { helpers: { host: () => "host" } }).text).toContain("host");
  });

  it("makes story helpers available during play", async () => {
    const story = await makeStory(`# A {#a}

${SHOUT}

{{shout "hi"}}
`);

    const rendered: string[] = [];
    await drive(story.play({ adapter: "markdown" }), ({ text }) => {
      rendered.push(text);
      // The root section renders first; advancing from it enters the first section.
      return rendered.length === 1 ? { type: "continue" as const } : { type: "end" as const };
    });

    expect(rendered.some((text) => text.includes("HI"))).toBe(true);
  });

  it("rejects reserved helper names", async () => {
    for (const name of ["set", "eval", "input", "nav", "linebreak", "__proto__", "constructor", "prototype"]) {
      await expect(
        makeStory(`# A {#a}

<script>
export default { helpers: { ["${name}"]: () => "" } };
</script>
`),
      ).rejects.toThrow(/reserved/);
    }
  });
});
