import { describe, it, expect, expectTypeOf } from "vitest";
import { parseStorySource } from "../src/core/parser.js";
import { compileStory } from "../src/core/compiler.js";
import { fromCompiled } from "../src/core/story.js";
import { StorySession, type StorySessionState } from "../src/core/session.js";
import { drive } from "./drive.js";

// ---------------------------------------------------------------------------
// StorySession play generator
// ---------------------------------------------------------------------------

async function makeStory(src: string) {
  return fromCompiled(compileStory(await parseStorySource(src, { base: "/test/story.md" })));
}

async function makeHtmlStory(src: string) {
  return fromCompiled(
    compileStory(await parseStorySource(src, { base: "/test/story.md" }), { format: "html" }),
  );
}

const SCRIPT = "<script>\nexport default {};\n</script>";
const SCOPE_SCRIPT = `<script>
export default {
  data() {
    return { count: 0 };
  },
};
</script>`;
const LEAVE_SCRIPT = `<script>
export default {
  onLeave() {
    this.left = true;
  },
};
</script>`;

const OPTIONS = { adapter: "markdown" } as const;
const HTML_OPTIONS = { adapter: "html" } as const;

const RENDER_SET_STORY = `\
---
scope:
  count: 0
---

{{set count=(eval "count + 1")}}

Count is {{count}}.

{{#nav null}}End{{/nav}}
`;

describe("StorySession play generator", () => {
  it("yields the rendered root section first", async () => {
    const story = await makeStory(`\
# Start
${SCRIPT}

Some content.
`);
    const session = story.session();

    const steps = await drive(session.play(OPTIONS), () => ({ type: "end" }));

    expect(steps).toHaveLength(1);
    expect(steps[0].path).toEqual([]);
  });

  it("stops without firing onLeave when the generator is returned", async () => {
    const story = await makeStory(`\
# Start
${LEAVE_SCRIPT}

Some content.
`);
    const session = story.session();

    const gen = session.play(OPTIONS);
    await gen.next(); // root
    const step = await gen.next({ type: "continue" }); // enters Start
    expect(step.done).toBe(false);

    await gen.return();

    expect(session.state).toBe("idle");
    expect(session.data.currentPath).toBe("Start");
    expect(session.save().currentPath).toBe("Start");
    expect(session.save().scopes[""].left).toBeUndefined();
  });

  it("fires onLeave and clears the current path when the story ends normally", async () => {
    const story = await makeStory(`\
# Start
${LEAVE_SCRIPT}

Some content.
`);
    const session = story.session();

    const gen = session.play(OPTIONS);
    await gen.next(); // root
    await gen.next({ type: "continue" }); // enters Start
    const end = await gen.next({ type: "end" });

    expect(end.done).toBe(true);
    expect(session.state).toBe("finished");
    expect(session.data.currentPath).toBeNull();
    const saved = session.save();
    expect(saved.currentPath).toBeNull();
    expect(saved.scopes[""].left).toBe(true);
    expect(saved.scopes.Start.left).toBeUndefined();
  });

  it("exposes the runtime state across completion, restore and replay", async () => {
    const story = await makeStory("Root text.");
    const session = story.session();
    expectTypeOf<Pick<typeof session, "state">>().toEqualTypeOf<{ readonly state: StorySessionState }>();
    expect(session.state).toBe("idle");

    const gen = session.play(OPTIONS);
    expect(session.state).toBe("idle");
    await gen.next();
    expect(session.state).toBe("playing");
    await gen.next({ type: "continue" });
    expect(session.state).toBe("finished");
    expect(story.session(session.save()).state).toBe("idle");

    const replay = session.play(OPTIONS);
    await replay.next();
    expect(session.state).toBe("playing");
    await replay.return();
    expect(session.state).toBe("idle");
  });

  it("throws when next() is called without a result", async () => {
    const story = await makeStory(`\
# Start
${SCRIPT}

Some content.
`);
    const session = story.session();

    const gen = session.play(OPTIONS);
    await gen.next();

    await expect(gen.next()).rejects.toThrow(/StoryDecision/);
    expect(session.state).toBe("idle");
  });

  it("throws when a second generator is started on a live session", async () => {
    const story = await makeStory(`\
# Start
${SCRIPT}

Some content.
`);
    const session = story.session();

    const gen = session.play(OPTIONS);
    await gen.next();

    await expect(session.play(OPTIONS).next()).rejects.toThrow(/already being played/);

    // Once the running generator is returned, the session can be played again.
    await gen.return();
    await expect(session.play(OPTIONS).next()).resolves.toMatchObject({ done: false });
  });
});

// ---------------------------------------------------------------------------
// StorySession root scope
// ---------------------------------------------------------------------------

describe("StorySession root scope", () => {
  const SCOPED = `\
---
scope:
  flags: {}
  items: []
---
# Start
<script>
export default {
  onEnter() {
    this.items.push("letter");
    this.flags.done = true;
  },
};
</script>

{{items.length}} {{flags.done}}
`;

  /** Plays the story once: enters Start, then ends. */
  const playOnce = (session: StorySession) =>
    drive(session.play(OPTIONS), (step) => (step.path.length === 0 ? { type: "continue" as const } : { type: "end" as const }));

  it("gives every session its own copy of the story scope", async () => {
    const story = await makeStory(SCOPED);

    const first = story.session();
    const second = story.session();
    first.data.scopes[""].items.push("letter");
    first.data.scopes[""].flags.done = true;

    expect(second.data.scopes[""]).toEqual({ flags: {}, items: [] });
    expect(story.metadata.scope).toEqual({ flags: {}, items: [] });
  });

  it("replays a story from a clean scope", async () => {
    const story = await makeStory(SCOPED);

    const first = story.session();
    await playOnce(first);
    const second = story.session();
    await playOnce(second);

    // Each run starts from the story scope and leaves exactly one letter behind.
    expect(first.data.scopes[""]).toMatchObject({ items: ["letter"], flags: { done: true } });
    expect(second.data.scopes[""]).toMatchObject({ items: ["letter"], flags: { done: true } });
    expect(story.metadata.scope).toEqual({ flags: {}, items: [] });
  });
});

// ---------------------------------------------------------------------------
// Sections opened by a separator
// ---------------------------------------------------------------------------

describe("sections opened by a separator", () => {
  it("gives each page its own layer and hooks", async () => {
    const story = await makeStory(`\
# Start

<script>
export default {
  onEnter() {
    this.fromStart = "start";
  },
};
</script>

first

---

<script>
export default {
  onEnter() {
    this.local = "second";
  },
};
</script>

second {{fromStart}} {{local}}
`);

    const steps = await drive(story.session().play(OPTIONS), () => ({ type: "continue" as const }));

    // The root, Start with its own body, then the page the separator opens.
    expect(steps.map((step) => step.path.length)).toEqual([0, 1, 2]);
    expect(steps[1].text).toContain("first");
    expect(steps[1].text).not.toContain("second");
    expect(steps[2].text.trim()).toBe("second start second");
  });

  it("shares new hook variables across pages and keeps data() variables local", async () => {
    const story = await makeStory(`\
# Start

---

<script>
export default {
  data() {
    return { local: "" };
  },
  onEnter() {
    this.local = "first";
    this.shared = "shared";
  },
};
</script>

first

---

second {{shared}} {{local}}
`);

    const steps = await drive(story.session().play(OPTIONS), () => ({ type: "continue" as const }));

    expect(steps.map((step) => step.path.length)).toEqual([0, 1, 2, 2]);
    expect(steps[3].text.trim()).toBe("second shared");
  });

  it("shares submitted inputs across pages without a frontmatter declaration", async () => {
    const story = await makeStory(`\
# Start

---

{{input "string" name="hero"}}

---

hello {{name}}
`);

    const steps = await drive(story.session().play(OPTIONS), (step) =>
      step.inputs.length ? { type: "continue", data: { inputs: { name: "ada" } } } : { type: "continue" },
    );

    expect(steps[3].text.trim()).toBe("hello ada");
  });
});

// ---------------------------------------------------------------------------
// StorySession env
// ---------------------------------------------------------------------------

describe("StorySession env", () => {
  const ENV_SCRIPT = `<script>
export default {
  onEnter(_param, env) {
    env.touched = true;
  },
  helpers: {
    probe(_param, env) {
      return env.touched ? "touched" : "untouched";
    },
  },
};
</script>`;

  it("shares one env object between hooks and helpers of a play loop", async () => {
    const story = await makeStory(`\
# Start
${ENV_SCRIPT}

{{probe}}
`);
    const session = story.session();
    const env: Record<string, unknown> = {};
    let calls = 0;

    const steps = await drive(session.play({ ...OPTIONS, env }), () => {
      calls++;
      // The root section renders first; advancing from it enters the first section.
      return calls === 1 ? { type: "continue" as const } : { type: "end" as const };
    });

    expect(steps.at(-1)?.text).toContain("touched");
    expect(env).toEqual({ touched: true });
  });

  it("clears the env once the play loop is over", async () => {
    const story = await makeStory(`\
# Start
${SCRIPT}

Some content.
`);
    const session = story.session();

    await drive(session.play({ ...OPTIONS, env: { marker: 1 } }), () => ({ type: "end" }));

    expect(session.env).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// StorySession save / restore
// ---------------------------------------------------------------------------

describe("StorySession save / restore", () => {
  it("save() returns JSON-stringifiable data", async () => {
    const story = await makeStory(`\
# Start
${SCRIPT}

Some content.
`);
    const session = story.session();

    // Advance the session to initialise scopes
    await drive(session.play(OPTIONS), () => ({ type: "end" }));

    const saved = session.save();
    const json = JSON.stringify(saved);
    const parsed = JSON.parse(json);

    // Should have scope structure
    expect(parsed.scopes).toBeDefined();
    expect(parsed.currentPath).toBeNull();
  });

  it("session(savedData) restores scope state", async () => {
    const story = await makeStory(`\
# Start
${SCRIPT}

Some content.
`);
    // First session: set some scope state
    const session1 = story.session();
    await drive(session1.play(OPTIONS), () => ({ type: "end" }));

    const saved = session1.save();

    // Second session: restore from saved data
    const session2 = story.session(saved);
    const saved2 = session2.save();

    expect(saved2.scopes).toEqual(saved.scopes);
    expect(saved2.currentPath).toBe(saved.currentPath);
  });

  it("restored session is isolated from the original session", async () => {
    const story = await makeStory(`\
# Start
${SCOPE_SCRIPT}

Some content.
`);
    // First session: set some scope state
    const session1 = story.session();
    let calls = 0;
    await drive(session1.play(OPTIONS), () => {
      calls++;
      if (calls === 1) {
        return { type: "continue" as const, data: { inputs: { count: 42 } } };
      }
      return { type: "end" as const };
    });
    const saved = session1.save();
    expect(saved.scopes[""].count).toBe(42);

    const session2 = story.session(saved);
    await drive(session2.play(OPTIONS), () => ({ type: "continue" as const, data: { inputs: { count: 99 } } }));

    expect(session2.save().scopes.Start.count).toBe(99);
    expect(session1.save().scopes[""].count).toBe(42);
    expect(session1.save().scopes.Start.count).toBe(0);
  });

  it("saves a coherent position while the generator is suspended", async () => {
    const story = await makeStory(`\
# Start
${SCRIPT}

Some content.
`);
    const session = story.session();

    const gen = session.play(OPTIONS);
    await gen.next(); // root
    await gen.next({ type: "continue" }); // enters Start

    // Suspended at a yield: the saved position matches the section on screen.
    expect(session.save().currentPath).toBe("Start");
  });

  it("saves the pre-render scope snapshot while suspended without touching live state", async () => {
    const story = await makeStory(RENDER_SET_STORY);
    const session = story.session();

    const gen = session.play(OPTIONS);
    const first = await gen.next();
    expect(first.done).toBe(false);
    if (!first.done) {
      expect(first.value.text).toContain("Count is 1.");
    }
    expect(session.data.scopes[""].count).toBe(1);
    expect(session.save().scopes[""].count).toBe(0);
    // Saving must not roll the live session back.
    expect(session.data.scopes[""].count).toBe(1);
    await gen.return();
    // Stopping at the decision point keeps the checkpoint available.
    const stopped = session.save();
    expect(stopped.scopes[""].count).toBe(0);
    expect(stopped.currentPath).toBe("");
  });

  it("saves the previous checkpoint while a transition is in flight", async () => {
    const story = await makeStory(`\
# Start {#start}

Start text.

{{#nav "next"}}Next{{/nav}}

# Next {#next}
<script>
export default {
  async onEnter() {
    await new Promise((resolve) => setTimeout(resolve, 20));
    this.loaded = true;
  },
};
</script>

Next text.

{{#nav null}}End{{/nav}}
`);
    const session = story.session();
    const gen = session.play(OPTIONS);
    await gen.next(); // root
    const start = await gen.next({ type: "continue" }); // Start
    expect(start.done).toBe(false);

    const pending = gen.next({ type: "continue", data: { target: "next" } });
    const mid = session.save();
    expect(mid.currentPath).toBe("start");

    const next = await pending;
    expect(next.done).toBe(false);
    const after = session.save();
    expect(after.currentPath).toBe("next");
    await gen.return();
  });

  it("keeps the previous checkpoint when a decision throws", async () => {
    const story = await makeStory(`\
---
scope:
  count: 0
---

# Start {#start}

{{set count=(eval "count + 1")}}

Start {{count}}.

{{#nav "missing"}}Go{{/nav}}
`);
    const session = story.session();
    const gen = session.play(OPTIONS);
    await gen.next(); // root
    const start = await gen.next({ type: "continue" });
    expect(start.done).toBe(false);

    await expect(gen.next({ type: "continue", data: { target: "missing" } })).rejects.toThrow(
      /Target not found: missing/,
    );

    const saved = session.save();
    expect(saved.currentPath).toBe("start");
    expect(saved.scopes[""].count).toBe(0);
  });

  it("renders a restored section once instead of repeating its render-time writes", async () => {
    const story = await makeStory(RENDER_SET_STORY);
    const session1 = story.session();
    const gen1 = session1.play(OPTIONS);
    await gen1.next();
    const saved = session1.save();
    await gen1.return();

    const session2 = story.session(saved);
    const gen2 = session2.play(OPTIONS);
    const restored = await gen2.next();
    expect(restored.done).toBe(false);
    if (!restored.done) {
      expect(restored.value.text).toContain("Count is 1.");
      expect(restored.value.text).not.toContain("Count is 2.");
    }
    expect(session2.data.scopes[""].count).toBe(1);
    // Suspended again: saving keeps the same pre-render snapshot.
    expect(session2.save().scopes[""].count).toBe(0);
    await gen2.return();
  });

  it("loads a markdown save in an HTML story without repeating render-time writes", async () => {
    const markdownStory = await makeStory(RENDER_SET_STORY);
    const session1 = markdownStory.session();
    const gen1 = session1.play(OPTIONS);
    await gen1.next();
    const saved = session1.save();
    await gen1.return();

    const htmlStory = await makeHtmlStory(RENDER_SET_STORY);
    const session2 = htmlStory.session(saved);
    const gen2 = session2.play(HTML_OPTIONS);
    const restored = await gen2.next();
    expect(restored.done).toBe(false);
    if (!restored.done) {
      expect(restored.value.text).toContain("Count is 1");
      expect(restored.value.text).not.toContain("Count is 2");
    }
    expect(session2.data.scopes[""].count).toBe(1);
    await gen2.return();
  });

  it("constructor clones input data without mutating or sharing it", async () => {
    const story = await makeStory("# Start\n\nContent.");
    const data = {
      scopes: {
        "": { nested: { count: 1 } },
        Start: {},
      },
      currentPath: "Start",
    };

    const session = new StorySession(story, data);
    session.data.scopes[""].nested.count = 2;
    session.data.scopes.Start.added = true;

    expect(data.scopes[""].nested.count).toBe(1);
    expect(data.scopes.Start).toEqual({});
  });

  it("fromSaved restores wrapped special values", async () => {
    const story = await makeStory(`\
# Start
<script>
export default {
  data() {
    return { when: new Date("2024-01-01T00:00:00.000Z") };
  },
};
</script>

Content.
`);
    const session1 = story.session();
    const gen1 = session1.play(OPTIONS);
    await gen1.next(); // root
    await gen1.next({ type: "continue" }); // Start
    const saved = session1.save();
    await gen1.return();

    const session2 = StorySession.fromSaved(story, saved);
    expect(session2.data.scopes.Start.when).toBeInstanceOf(Date);
    expect((session2.data.scopes.Start.when as Date).toISOString()).toBe("2024-01-01T00:00:00.000Z");
  });

  it("constructor clones live data including special values", async () => {
    const story = await makeStory("# Start\n\nContent.");
    const when = new Date("2024-01-01T00:00:00.000Z");
    const session = new StorySession(story, {
      scopes: { "": { when } },
      currentPath: null,
    });
    expect(session.data.scopes[""].when).toBeInstanceOf(Date);
    expect(session.data.scopes[""].when).not.toBe(when);
    expect((session.data.scopes[""].when as Date).toISOString()).toBe("2024-01-01T00:00:00.000Z");
  });

  it("rejects malformed saved data and missing sections or layers", async () => {
    const story = await makeStory("# Start {#start}\n\nContent.");

    expect(() => StorySession.fromSaved(story, null as never)).toThrow(/must be an object/);
    expect(() => StorySession.fromSaved(story, [] as never)).toThrow(/must be an object/);
    expect(() =>
      StorySession.fromSaved(story, { scopes: { "": [] }, currentPath: null } as never),
    ).toThrow(/scope layer/);
    expect(() =>
      StorySession.fromSaved(story, { scopes: { "": {} }, currentPath: "Missing" } as never),
    ).toThrow(/Saved section not found: Missing/);
    expect(() =>
      StorySession.fromSaved(story, { scopes: { "": {} }, currentPath: "start" } as never),
    ).toThrow(/Saved scope layer missing for section: start/);
  });

  it("accepts saved data with only scopes and currentPath", async () => {
    const story = await makeStory("# Start {#start}\n\nContent.");
    const saved = { scopes: { "": {}, start: {} }, currentPath: "start" };
    expect(() => story.session(saved as never)).not.toThrow();
  });

  it("filters reserved scope-layer names when restoring session data", async () => {
    const story = await makeStory("# Start\n\nSome content.");
    const scopes = JSON.parse('{"":{"safe":1},"__proto__":{"polluted":true},"constructor":{"x":1}}');

    const session = new StorySession(story, { scopes, currentPath: null });

    expect(Object.keys(session.data.scopes)).toEqual([""]);
    expect(Object.getPrototypeOf(session.data.scopes)).toBe(Object.prototype);
    expect(session.data.scopes[""].safe).toBe(1);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// StorySession hook context
// ---------------------------------------------------------------------------

describe("StorySession hook context", () => {
  it("lets hooks read assets underneath the scope, through the context the template renders against", async () => {
    const story = await makeStory(`\
---
assets:
  bg: asset-bg
  name: asset-name
scope:
  name: scope-name
---

<script>
export default {
  onEnter() {
    this.seen = this.bg.url + "|" + this.name;
    this.name = "hook-name";
  },
};
</script>

{{seen}}|{{bg.url}}|{{name}}
`);

    const steps = await drive(story.session().play(OPTIONS), () => ({ type: "end" }));

    // The scope shadows the asset of the same name, and the hook write lands in
    // the scope layer — the template that follows reads the very same context.
    const bg = story.assets.bg.url;
    expect(steps[0].text).toContain(`${bg}|scope-name|${bg}|hook-name`);
    expect(story.assets.name.url).toMatch(/asset-name$/);
  });

  it("filters dangerous keys returned from data()", async () => {
    const story = await makeStory(`\
# Start
<script>
export default {
  data() {
    return { ["__proto__"]: { polluted: true }, constructor: "ctor", prototype: "proto", safe: 1 };
  },
};
</script>

Some content.
`);
    const session = story.session();

    await drive(session.play(OPTIONS), (step) => (step.path.length ? { type: "end" } : { type: "continue" }));

    const layer = session.data.scopes.Start;
    expect(layer).toEqual({ safe: 1 });
    expect(Object.getPrototypeOf(layer)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Scope writes across sections
// ---------------------------------------------------------------------------

describe("scope writes in a play loop", () => {
  it("shares the active view with plugins and keeps explicit path lookups independent", async () => {
    const story = await makeStory(`
# Parent {#parent}

{{set :label="parent"}}

## Child {#child}

{{set :label="child"}}{{probe}}`);
    const session = story.session();
    const root = session.layeredScope();
    expect(root.local).toBe(root.root);
    root.local.label = "root";

    const gen = session.play({
      ...OPTIONS,
      helpers: {
        probe({ scope }) {
          const view = session.layeredScope();
          expect(view.context(false)).toBe(scope);
          expect(view.values("label")).toEqual(["root", "parent", "child"]);
          expect(session.layeredScope(["parent"]).local.label).toBe("parent");
          expect(session.layeredScope()).toBe(view);
          return undefined;
        },
      },
    });
    await gen.next();
    await gen.next({ type: "continue" });
    await gen.next({ type: "continue" });
    expect(session.layeredScope().local.label).toBe("child");
    await gen.return();
  });

  it("keeps new keys across chapters and save/load while respecting nearer declarations", async () => {
    const story = await makeStory(`\
# Chapter {#chapter}

{{set :count=1}}

## Chest {#chest}

{{set hasKey=true count=2}}
{{input "string" name=""}}
{{input "string" :note=""}}

# Door {#door}

{{#if hasKey}}Welcome, {{name}}!{{/if}}
`);
    const session = story.session();
    const gen = session.play(OPTIONS);
    await gen.next(); // root
    await gen.next({ type: "continue" }); // chapter
    await gen.next({ type: "continue" }); // chest
    expect(session.save().scopes[""]).toEqual({});
    expect(session.data.scopes[""]).toEqual({ hasKey: true });
    expect(session.data.scopes.chapter.count).toBe(2);

    const inputs = { name: "Ada", note: "private", ":hint": "local" };
    const door = await gen.next({ type: "continue", data: { inputs } });
    const expectedDoor = { done: false, value: { path: ["door"], text: expect.stringContaining("Welcome, Ada!") } };
    expect(door).toMatchObject(expectedDoor);
    expect(session.data.scopes["chapter.chest"]).toEqual({ note: "private", hint: "local" });
    const saved = session.save();
    expect(saved.scopes[""]).toEqual({ hasKey: true, name: "Ada" });
    await gen.return();

    const resumed = story.session(saved).play(OPTIONS);
    expect(await resumed.next()).toMatchObject(expectedDoor);
    await resumed.return();
    expect(story.session().data.scopes[""]).toEqual({});
  });

  it("writes a colon-prefixed set into the section's own layer, leaving the owning ancestor untouched", async () => {
    const story = await makeStory(`\
---
scope:
  name: root
---
# A {#a}

{{set :name="a"}}[{{name}}]

## A1 {#a1}

[{{name}}]

# B {#b}

{{set name="b"}}[{{name}}]
`);
    const session = story.session();

    const steps = await drive(session.play(OPTIONS), () => ({ type: "continue" as const }));

    expect(steps.map((step) => step.path)).toEqual([[], ["a"], ["a", "a1"], ["b"]]);
    // The leaf write shadows the root value for the section and its descendants.
    expect(steps[1].text).toContain("[a]");
    expect(steps[2].text).toContain("[a]");
    // B does not see A's layer, so {{set}} writes the root layer that owns the key.
    expect(steps[3].text).toContain("[b]");

    expect(session.save().scopes).toEqual({ "": { name: "b" }, a: { name: "a" }, "a.a1": {}, b: {} });
  });

  it("writes a colon-prefixed input into the section's own layer when submitted", async () => {
    const story = await makeStory(`\
---
scope:
  name: root
---
# A {#a}

{{input "string" :name="hero"}}

# B {#b}

[{{name}}]
`);
    const session = story.session();

    const steps = await drive(session.play(OPTIONS), (step) =>
      step.inputs.length ? { type: "continue", data: { inputs: { name: "ada" } } } : { type: "continue" },
    );

    // The section's layer takes the submitted value; the root layer keeps its own.
    expect(steps[1].inputs).toEqual([{ name: "name", type: "string", value: "hero", local: true }]);
    expect(session.save().scopes[""]).toEqual({ name: "root" });
    expect(session.save().scopes.a).toEqual({ name: "ada" });
    // B does not see A's layer, so it still reads the root value.
    expect(steps.find((step) => step.path.join(".") === "b")?.text).toContain("[root]");
  });
});

// ---------------------------------------------------------------------------
// Navigation choices
// ---------------------------------------------------------------------------

describe("navigation choices", () => {
  const STORY = '# a {#a}\n\n{{#nav}}go{{/nav}}\n{{#nav null}}end{{/nav}}\n';

  it("keeps the selected branch when auto-advancing through its parent", async () => {
    const story = await makeHtmlStory(`\
# 序章
## 雾中的信号 {#intro}

{{#nav "tower"}}登上灯塔{{/nav}}
{{#nav "boat"}}划向暗礁{{/nav}}

# 转折
## 空荡的灯室 {#tower}
## 十年前的渔船 {#boat}
`);
    const steps = await drive(story.play(HTML_OPTIONS), (step) => {
      if (!step.navs.length) return { type: "continue" };
      const data = new FormData();
      data.set("@target", step.navs[1].target!);
      return { type: "continue", data };
    });

    expect(steps.map((step) => step.path.join("."))).toEqual(["", "序章", "序章.intro", "转折", "转折.boat"]);
  });

  it("resumes a deep jump after saving at an intermediate input", async () => {
    const story = await makeStory(`\
# Port {#port}

{{input "string" name=""}}

## Docks {#docks}
### Tower {#tower}
### Boat {#boat}

Hello {{name}}.
`);
    const session = story.session();
    const gen = session.play(OPTIONS);
    await gen.next();
    await gen.next({ type: "continue", data: { target: "boat" } });
    const saved = session.save();
    await gen.return();

    const resumed = story.session(saved);
    const player = resumed.play(OPTIONS);
    expect(await player.next()).toMatchObject({ value: { path: ["port"] } });
    await player.next({ type: "continue", data: { inputs: { name: "Ada" } } });
    expect(await player.next({ type: "continue" })).toMatchObject({
      value: { path: ["port", "docks", "boat"], text: expect.stringContaining("Hello Ada.") },
    });
    expect(resumed.save()).not.toHaveProperty("pendingTarget");
    expect((await player.next({ type: "continue" })).done).toBe(true);
  });

  it("only restores a pending jump to an existing descendant", async () => {
    const story = await makeStory("# Port {#port}\n## Boat {#boat}\n# Tower {#tower}");
    const saved = { currentPath: "port", scopes: { "": {}, port: {} } };
    for (const pendingTarget of ["port", "tower", "port.missing"]) {
      expect(() => story.session({ ...saved, pendingTarget })).toThrow(/Invalid pending target/);
    }
  });

  it("lets an intermediate section redirect or end a pending jump", async () => {
    const story = await makeStory("# Port {#port}\n## Tower {#tower}\n## Boat {#boat}");
    for (const target of ["tower", null]) {
      const gen = story.play(OPTIONS);
      await gen.next();
      expect(await gen.next({ type: "continue", data: { target: "boat" } })).toMatchObject({
        value: { path: ["port"] },
      });
      const result = await gen.next({ type: "continue", data: { target } });
      expect(result).toMatchObject(target === null ? { done: true } : { value: { path: ["port", "tower"] } });
      await gen.return();
    }
  });

  it("throws when a choice without a target is picked", async () => {
    const gen = (await makeStory(STORY)).session().play(OPTIONS);
    await gen.next(); // root
    const atA = await gen.next({ type: "continue" });
    if (atA.done) {
      throw new Error("Expected a step, but the story ended.");
    }
    expect(atA.value.navs).toEqual([
      { target: "", text: "go" },
      { target: null, text: "end" },
    ]);

    await expect(gen.next({ type: "continue", data: { target: "" } })).rejects.toThrow(/Target not found/);
  });

  it("ends the story for an @end field", async () => {
    const gen = (await makeStory(STORY)).session().play(OPTIONS);
    await gen.next(); // root
    await gen.next({ type: "continue" });

    const data = new FormData();
    data.set("@end", "1");
    expect((await gen.next({ type: "continue", data })).done).toBe(true);
  });

  it("throws for an empty @target field", async () => {
    const gen = (await makeStory(STORY)).session().play(OPTIONS);
    await gen.next(); // root
    await gen.next({ type: "continue" });

    const data = new FormData();
    data.set("@target", "");
    await expect(gen.next({ type: "continue", data })).rejects.toThrow(/Target not found/);
  });
});
