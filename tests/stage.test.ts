import { describe, it, expect } from "vitest";
import { parseStorySource } from "../src/core/parser.js";
import { compileStory } from "../src/core/compiler.js";
import { fromCompiled } from "../src/core/story.js";
import type { StoryStep } from "../src/core/session.js";
import {
  StageManager,
  stagePlugin,
  type StageAdapter,
} from "../src/plugins/stage/index.js";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function makeBaseStory(body: string) {
  const source = `---
assets:
  dawn: "https://example.com/dawn.png"
  night: "https://example.com/night.png"
  memory: "https://example.com/memory.png"
---
${body}`;
  return fromCompiled(
    compileStory(await parseStorySource(source, { base: "/test/story.md" }), { format: "html" }),
  );
}

async function makeStory(body: string) {
  const story = await makeBaseStory(body);
  return story.use(stagePlugin());
}

interface RecordedCall {
  method: string;
  args: unknown[];
}

function createMockAdapter() {
  const calls: RecordedCall[] = [];
  const adapter: StageAdapter = {
    start() {
      calls.push({ method: "start", args: [] });
    },
    stop() {
      calls.push({ method: "stop", args: [] });
    },
    setBackground(asset, options) {
      calls.push({ method: "background", args: [asset?.url ?? null, options] });
    },
    createSprite(name, options) {
      calls.push({ method: "createSprite", args: [name, options] });
    },
    moveSprite(name, options) {
      calls.push({ method: "moveSprite", args: [name, options] });
    },
    deleteSprite(name) {
      calls.push({ method: "deleteSprite", args: [name] });
    },
  };
  return { adapter, calls };
}

/** Plays with a mock host adapter and returns every yielded step and the adapter calls. */
async function play(body: string, adapter?: StageAdapter) {
  const mock = adapter ? undefined : createMockAdapter();
  const stageAdapter = adapter ?? mock!.adapter;
  const calls = mock?.calls;
  const story = await makeStory(body);
  const session = story.session();
  const steps: StoryStep[] = [];
  const gen = session.play({ adapter: "html", stageAdapter });

  let result = await gen.next();
  while (!result.done) {
    steps.push(result.value);
    result = await gen.next({ type: "continue" });
  }

  return { session, steps, calls: calls ?? [], adapter: stageAdapter };
}

describe("procedural stage plugin", () => {
  it("creates the implicit stage at the root even when the first action is deeply nested", async () => {
    const { session, calls } = await play(`
# One {#one}

## Scene {#scene}

{{background dawn}}
{{sprite "hero" dawn left=10}}

# Two {#two}

{{move "hero" left=20}}

# Three {#three}

{{stage}}
{{background null}}

# Four {#four}

restored`);

    const scopes = session.data.scopes;
    expect(scopes["one.scene"].$stage).toBeUndefined();
    expect(scopes.one.$stage).toBeUndefined();
    expect(scopes.two.$stage).toBeUndefined();
    expect(scopes.three.$stage).toEqual({ background: null });
    expect(scopes.four.$stage).toBeUndefined();
    expect(scopes[""].$stage.sprites.get("hero").left).toBe(20);
    expect(calls[2].args[1]).toMatchObject({ left: 10 });
    expect(calls[3].args).toEqual(["hero", { left: 20 }]);
    expect(calls.map((call) => [call.method, call.args[0]])).toEqual([
      ["start", undefined],
      ["background", "https://example.com/dawn.png"],
      ["createSprite", "hero"],
      ["moveSprite", "hero"],
      ["background", null],
      ["background", "https://example.com/dawn.png"],
      ["background", null],
      ["deleteSprite", "hero"],
      ["stop", undefined],
    ]);
  });

  it("saves only local sprite changes and resolves them again after a JSON round trip", async () => {
    const story = await makeStory(`
{{sprite "a" dawn left=1 top=2}}
{{sprite "b" night}}
{{sprite "c" memory}}

# Inner {#inner}

{{stage}}
{{move "a" left=3}}
{{delete "b"}}

## Child {#child}

{{stage}}
{{move "a" top=4}}
{{move "b" left=5}}

# After {#after}

restored`);
    const session = story.session();
    const gen = session.play({ adapter: "html", stageAdapter: {} });
    await gen.next();
    await gen.next({ type: "continue" });
    await gen.next({ type: "continue" });
    const patches = session.data.scopes.inner.$stage.sprites;
    expect([...patches]).toEqual([["a", { left: 3 }], ["b", null]]);
    const saved = JSON.parse(JSON.stringify(session.save()));
    await gen.return();

    const resumed = story.session(saved);
    const { adapter, calls } = createMockAdapter();
    const next = resumed.play({ adapter: "html", stageAdapter: adapter });
    await next.next();
    const child = resumed.data.scopes["inner.child"].$stage;
    expect([...child.sprites]).toEqual([["a", { top: 4 }]]);
    expect(calls.filter((call) => call.method === "createSprite").map((call) => call.args[0])).toEqual(["a", "c"]);
    expect(calls[3]).toEqual({ method: "moveSprite", args: ["a", { left: 3, top: 4 }] });
    await next.next({ type: "continue" });
    expect(resumed.data.scopes.after.$stage).toBeUndefined();
    expect(calls.slice(4)).toEqual([
      { method: "deleteSprite", args: ["c"] },
      { method: "moveSprite", args: ["a", { left: 1, top: 2 }] },
      { method: "createSprite", args: ["b", expect.anything()] },
      { method: "createSprite", args: ["c", expect.anything()] },
    ]);
    await next.return();
  });

  it("replaces a layer in place and restores inheritance after an isolated stage", async () => {
    const { calls, session } = await play(`
{{sprite "root" dawn}}

# Scene {#scene}

{{stage isolated=true}}
{{sprite "local" night}}
{{stage}}
{{move "root" left=5}}`);
    expect(calls.slice(1, -1).map((call) => [call.method, call.args[0]])).toEqual([
      ["createSprite", "root"],
      ["deleteSprite", "root"],
      ["createSprite", "local"],
      ["deleteSprite", "local"],
      ["createSprite", "root"],
      ["moveSprite", "root"],
      ["deleteSprite", "root"],
    ]);
    expect([...session.data.scopes.scene.$stage.sprites]).toEqual([["root", { left: 5 }]]);
    expect(session.data.scopes[""].$stage.sprites.get("root").left).toBeUndefined();
  });

  it("stops during a wait by cleaning up only sprites already on screen", async () => {
    const story = await makeStory(`
{{sprite "visible" dawn}}
{{wait 5000}}
{{delete "visible"}}
{{sprite "future" night}}`);
    const { adapter, calls } = createMockAdapter();
    const session = story.session();
    const gen = session.play({ adapter: "html", stageAdapter: adapter });
    await gen.next();
    expect(session.data.scopes[""].$stage.sprites.get("visible")).toBeNull();
    expect(session.data.scopes[""].$stage.sprites.get("future").asset.url).toContain("night.png");
    await gen.return();
    expect(calls.slice(1)).toEqual([
      { method: "createSprite", args: ["visible", expect.anything()] },
      { method: "deleteSprite", args: ["visible"] },
      { method: "stop", args: [] },
    ]);
  });

  it("preserves stacking order on reveal and raises a replacement until its layer exits", async () => {
    const story = await makeStory(`
{{sprite "10" dawn show=false}}
{{sprite "2" night}}
{{move "10" show=true}}

# Replace {#replace}

{{stage}}
{{sprite "10" memory}}

# Restore {#restore}

restored`);
    const visible = new Map<string, string>();
    const gen = story.session().play({
      adapter: "html",
      stageAdapter: {
        createSprite(name, { asset }) {
          visible.set(name, asset.url);
        },
        deleteSprite(name) {
          visible.delete(name);
        },
      },
    });
    await gen.next();
    expect([...visible.keys()]).toEqual(["10", "2"]);
    await gen.next({ type: "continue" });
    expect([...visible.keys()]).toEqual(["2", "10"]);
    expect(visible.get("10")).toContain("memory.png");
    await gen.next({ type: "continue" });
    expect([...visible.keys()]).toEqual(["10", "2"]);
    expect(visible.get("10")).toContain("dawn.png");
    await gen.return();
    expect(visible.size).toBe(0);
  });

  it("commits the entire layer before dispatch and keeps host mutations out of it", async () => {
    const story = await makeStory(`
{{background dawn}}
{{sprite "hero" night left=10}}
{{move "hero" left=20}}`);
    const session = story.session();
    const positions: number[] = [];
    const gen = session.play({
      adapter: "html",
      stageAdapter: {
        setBackground(asset) {
          positions.push(session.data.scopes[""].$stage.sprites.get("hero").left);
          asset!.url = "changed";
        },
        createSprite(_name, options) {
          options.asset.url = "changed";
        },
        moveSprite(_name, options) {
          options.left = 99;
        },
      },
    });
    await gen.next();
    await gen.return();
    expect(positions).toEqual([20]);
    const layer = session.data.scopes[""].$stage;
    expect(layer.background.url).toContain("dawn.png");
    expect(layer.sprites.get("hero")).toMatchObject({ asset: { url: "https://example.com/night.png" }, left: 20 });
  });

  it("sends background and sprite operations to the host adapter in order", async () => {
    const { calls, steps } = await play(`\
# Scene {#scene}

{{background dawn transition="fade" duration=250}}
{{sprite "hero" dawn left=10 top="20%" width=200 transition="translate" duration=300}}
{{move "hero" left="55%" transition="translate" duration=800}}
{{delete "hero"}}

scene text`);

    expect(steps.map((step) => step.path)).toEqual([[], ["scene"]]);
    expect(calls.map((call) => call.method)).toEqual([
      "start",
      "background",
      "createSprite",
      "moveSprite",
      "deleteSprite",
      "background",
      "stop",
    ]);
    expect(calls[1].args).toEqual(["https://example.com/dawn.png", { transition: "fade", duration: 250 }]);
    expect(calls[2].args[0]).toBe("hero");
    expect(calls[2].args[1]).toMatchObject({
      asset: { url: "https://example.com/dawn.png" },
      left: 10,
      top: "20%",
      width: 200,
      transition: "translate",
      duration: 300,
    });
    expect(calls[3].args).toEqual([
      "hero",
      { left: "55%", top: "20%", width: 200, transition: "translate", duration: 800 },
    ]);
    expect(calls[4].args).toEqual(["hero"]);
    expect(calls[5].args[0]).toBeNull();
  });

  it("keeps transition options when clearing a background and omits empty options", async () => {
    const { calls } = await play(`\
# Scene {#scene}

{{background dawn}}
{{background null transition="fade" duration=250}}

scene text`);

    expect(calls).toEqual([
      { method: "start", args: [] },
      { method: "background", args: ["https://example.com/dawn.png", undefined] },
      { method: "background", args: [null, { transition: "fade", duration: 250 }] },
      { method: "stop", args: [] },
    ]);
  });

  it("does not wait for adapter action promises before starting the next action", async () => {
    const events: string[] = [];
    const never = () => new Promise<void>(() => {});
    const adapter: StageAdapter = {
      setBackground(asset) {
        events.push(`background:${asset?.url.split("/").pop() ?? "null"}`);
        return never();
      },
      createSprite(name) {
        events.push(`create:${name}`);
        return never();
      },
      moveSprite(name) {
        events.push(`move:${name}`);
        return never();
      },
      deleteSprite(name) {
        events.push(`delete:${name}`);
        return never();
      },
    };

    const story = await makeStory(`\
# Scene {#scene}

{{background dawn}}
{{sprite "hero" dawn}}
{{background night}}
{{move "hero" left=10}}
{{delete "hero"}}

scene text`);
    const gen = story
      .session()
      .play({ adapter: "html", stageAdapter: adapter });
    await gen.next(); // root
    const scene = await gen.next({ type: "continue" });
    expect(scene.done).toBe(false);

    expect(events).toEqual([
      "background:dawn.png",
      "create:hero",
      "background:night.png",
      "move:hero",
      "delete:hero",
    ]);

    const done = await gen.next({ type: "continue" });
    expect(done.done).toBe(true);
  });

  it("does not wait for an earlier move promise before starting the next move", async () => {
    const createDeferred = () => {
      let resolve!: () => void;
      const promise = new Promise<void>((res) => {
        resolve = res;
      });
      return { promise, resolve };
    };
    const first = createDeferred();
    const second = createDeferred();
    const moved: string[] = [];
    const adapter: StageAdapter = {
      setBackground() {},
      createSprite() {},
      deleteSprite() {},
      moveSprite(name) {
        moved.push(name);
        return name === "a" ? first.promise : second.promise;
      },
    };

    const story = await makeStory(`\
# Scene {#scene}

{{sprite "a" dawn}}
{{sprite "b" night}}
{{move "a" left=10 transition="translate" duration=500}}
{{move "b" left=20 transition="translate" duration=500}}

scene text`);
    const gen = story
      .session()
      .play({ adapter: "html", stageAdapter: adapter });
    await gen.next(); // root
    const scene = await gen.next({ type: "continue" });
    expect(scene.done).toBe(false);
    await delay(5);
    expect(moved).toEqual(["a", "b"]);

    const done = await gen.next({ type: "continue" });
    expect(done.done).toBe(true);
    first.resolve();
    second.resolve();
  });

  it("delays actions after wait while the section remains open", async () => {
    const events: Array<{ method: string; at: number }> = [];
    const adapter: StageAdapter = {
      start() {
        events.push({ method: "start", at: Date.now() });
      },
      stop() {
        events.push({ method: "stop", at: Date.now() });
      },
      setBackground() {
        events.push({ method: "background", at: Date.now() });
        return new Promise<void>(() => {});
      },
      createSprite() {
        events.push({ method: "createSprite", at: Date.now() });
      },
      deleteSprite() {},
      moveSprite() {},
    };

    const story = await makeStory(`\
# Scene {#scene}

{{background dawn}}
{{wait 40}}
{{sprite "hero" dawn}}

scene text`);
    const gen = story
      .session()
      .play({ adapter: "html", stageAdapter: adapter });
    await gen.next(); // root
    const scene = await gen.next({ type: "continue" });
    expect(scene.done).toBe(false);
    await delay(70);
    await gen.next({ type: "continue" });

    const background = events.find((event) => event.method === "background")!;
    const create = events.find((event) => event.method === "createSprite")!;
    expect(events.map((event) => event.method)).toEqual([
      "start",
      "background",
      "createSprite",
      "background",
      "stop",
    ]);
    expect(create.at - background.at).toBeGreaterThanOrEqual(30);
  });

  it("aborts waits and continues replaying remaining actions on a page turn", async () => {
    const calls: Array<{ method: string; name?: string; options?: unknown }> = [];
    const adapter: StageAdapter = {
      start() {
        calls.push({ method: "start" });
      },
      stop() {
        calls.push({ method: "stop" });
      },
      setBackground(_asset, options) {
        calls.push({ method: "background", options });
      },
      createSprite(name) {
        calls.push({ method: "createSprite", name });
      },
      moveSprite() {},
      deleteSprite(name) {
        calls.push({ method: "deleteSprite", name });
      },
    };

    const story = await makeStory(`\
# First {#first}

{{sprite "outer" dawn}}
{{wait 200}}
{{sprite "late" night}}
{{background night}}

first text

# Second {#second}

{{sprite "inner" dawn}}

second text`);
    const gen = story
      .session()
      .play({ adapter: "html", stageAdapter: adapter });
    await gen.next(); // root
    await gen.next({ type: "continue" }); // first
    await delay(10);

    const started = Date.now();
    const second = await gen.next({ type: "continue" });
    expect(second.done).toBe(false);
    expect(Date.now() - started).toBeLessThan(150);
    await delay(10);
    await gen.next({ type: "continue" });

    expect(calls).toEqual([
      { method: "start" },
      { method: "createSprite", name: "outer" },
      { method: "createSprite", name: "late" },
      { method: "background", options: undefined },
      { method: "createSprite", name: "inner" },
      { method: "background", options: undefined },
      { method: "deleteSprite", name: "outer" },
      { method: "deleteSprite", name: "late" },
      { method: "deleteSprite", name: "inner" },
      { method: "stop" },
    ]);
  });

  it("replays remaining actions after aborting waits instead of coalescing a diff", async () => {
    const calls: string[] = [];
    const adapter: StageAdapter = {
      start() {
        calls.push("start");
      },
      stop() {
        calls.push("stop");
      },
      setBackground(asset) {
        calls.push(`background:${asset?.url.split("/").pop() ?? null}`);
      },
      createSprite(name) {
        calls.push(`create:${name}`);
      },
      moveSprite(name) {
        calls.push(`move:${name}`);
      },
      deleteSprite(name) {
        calls.push(`delete:${name}`);
      },
    };

    const story = await makeStory(`\
# Scene {#scene}

{{background dawn}}
{{wait 200}}
{{background night}}
{{sprite "hero" dawn left=10}}
{{wait 200}}
{{move "hero" left="50%" show=false}}

scene text`);
    const gen = story
      .session()
      .play({ adapter: "html", stageAdapter: adapter });
    await gen.next(); // root
    const scene = await gen.next({ type: "continue" });
    expect(scene.done).toBe(false);
    await delay(5);
    expect(calls).toEqual(["start", "background:dawn.png"]);

    const done = await gen.next({ type: "continue" });
    expect(done.done).toBe(true);
    // Remaining actions are replayed after the wait aborts: late background and
    // the create/delete pair run in order, then section cleanup and stop.
    expect(calls).toEqual([
      "start",
      "background:dawn.png",
      "background:night.png",
      "create:hero",
      "delete:hero",
      "background:null",
      "stop",
    ]);
  });

  it("supports hiding and showing sprites through move using delete and create", async () => {
    const { calls } = await play(`\
# Scene {#scene}

{{sprite "hero" dawn left=10}}
{{move "hero" left="20%" show=false}}
{{move "hero" top=30}}
{{move "hero" top=30 show=true}}
{{move "hero" left="40%" transition="translate" duration=300}}

scene text`);

    expect(calls.map((call) => call.method)).toEqual([
      "start",
      "createSprite",
      "deleteSprite",
      "createSprite",
      "moveSprite",
      "deleteSprite",
      "stop",
    ]);
    expect(calls[1].args[1]).toMatchObject({
      asset: { url: "https://example.com/dawn.png" },
      left: 10,
    });
    expect(calls[2].args).toEqual(["hero"]);
    expect(calls[3].args[0]).toBe("hero");
    expect(calls[3].args[1]).toMatchObject({
      asset: { url: "https://example.com/dawn.png" },
      left: "20%",
      top: 30,
    });
    expect(calls[4].args[1]).toMatchObject({
      left: "40%",
      top: 30,
      transition: "translate",
      duration: 300,
    });
  });

  it("keeps sprites on the stage across section changes until the play stops", async () => {
    const calls: Array<{ method: string; name?: string }> = [];
    const adapter: StageAdapter = {
      start() {
        calls.push({ method: "start" });
      },
      stop() {
        calls.push({ method: "stop" });
      },
      setBackground() {},
      createSprite(name) {
        calls.push({ method: "createSprite", name });
      },
      moveSprite() {},
      deleteSprite(name) {
        calls.push({ method: "deleteSprite", name });
      },
    };

    const story = await makeStory(`\
# Parent {#parent}

{{stage}}
{{sprite "parent" dawn}}

parent text

## One {#one}

{{sprite "child" night}}

one text

## Two {#two}

{{move "child" left=20}}

two text

# Other {#other}

{{delete "parent"}}

other text`);
    const gen = story
      .session()
      .play({ adapter: "html", stageAdapter: adapter });
    await gen.next(); // root
    await gen.next({ type: "continue" }); // parent
    await delay(5);
    await gen.next({ type: "continue" }); // one
    await delay(5);
    await gen.next({ type: "continue" }); // two (one leaves)
    await delay(5);
    expect(calls).toEqual([
      { method: "start" },
      { method: "createSprite", name: "parent" },
      { method: "createSprite", name: "child" },
    ]);
    await gen.next({ type: "continue" }); // other (parent and two leave)
    await delay(5);
    await gen.next({ type: "continue" }); // end

    expect(calls).toEqual([
      { method: "start" },
      { method: "createSprite", name: "parent" },
      { method: "createSprite", name: "child" },
      { method: "deleteSprite", name: "parent" },
      { method: "deleteSprite", name: "child" },
      { method: "stop" },
    ]);
  });

  it("deletes remaining sprites on return() before stopping the adapter", async () => {
    const calls: string[] = [];
    const adapter: StageAdapter = {
      start() {
        calls.push("start");
      },
      stop() {
        calls.push("stop");
      },
      setBackground() {},
      createSprite() {
        calls.push("createSprite");
      },
      moveSprite() {},
      deleteSprite() {
        calls.push("deleteSprite");
      },
    };

    const story = await makeStory(`\
# Scene {#scene}

{{sprite "hero" dawn}}

scene text`);
    const gen = story
      .session()
      .play({ adapter: "html", stageAdapter: adapter });
    await gen.next(); // root
    await gen.next({ type: "continue" }); // scene
    await delay(5);
    expect(calls).toEqual(["start", "createSprite"]);
    await gen.return();
    expect(calls).toEqual(["start", "createSprite", "deleteSprite", "stop"]);
  });

  it("does not block the current step on wait and cancels pending actions on return()", async () => {
    const calls: string[] = [];
    const adapter: StageAdapter = {
      start() {
        calls.push("start");
      },
      stop() {
        calls.push("stop");
      },
      setBackground() {
        calls.push("background");
      },
      createSprite() {
        calls.push("createSprite");
      },
      moveSprite() {
        calls.push("moveSprite");
      },
      deleteSprite() {
        calls.push("delete");
      },
    };

    const story = await makeStory(`\
# Scene {#scene}

{{wait 500}}
{{background dawn}}

scene text`);
    const session = story.session();
    const gen = session.play({ adapter: "html", stageAdapter: adapter });

    const root = await gen.next();
    expect(root.done).toBe(false);

    const started = Date.now();
    const scene = await gen.next({ type: "continue" });
    expect(scene.done).toBe(false);
    expect(Date.now() - started).toBeLessThan(200);
    expect(calls).toEqual(["start"]);

    const returnStarted = Date.now();
    await gen.return();
    expect(Date.now() - returnStarted).toBeLessThan(200);
    await delay(20);
    expect(calls).toEqual(["start", "stop"]);
  });

  it("replays the last leave hook through its wait before clearing the stage and stopping", async () => {
    const { calls } = await play(`
# Scene {#scene}

{{stage}}
{{background dawn}}

<script>
export default {
  onLeave(_param, { stageManager }) {
    stageManager.background(this.night);
    stageManager.wait(1);
    stageManager.createSprite("last", { asset: this.memory });
  },
};
</script>

scene text`);
    expect(calls.map(({ method, args }) => [method, args[0]])).toEqual([
      ["start", undefined],
      ["background", "https://example.com/dawn.png"],
      ["background", "https://example.com/night.png"],
      ["createSprite", "last"],
      ["background", null],
      ["deleteSprite", "last"],
      ["stop", undefined],
    ]);
  });

  it("runs onLeave hook actions before the next section's helpers", async () => {
    const { calls } = await play(`\
# Outer {#outer}

{{stage}}
{{background dawn}}

<script>
export default {
  onLeave(_param, env) {
    env.stageManager.background(this.memory);
  },
};
</script>

outer text

# Other {#other}

{{background night}}

other text`);

    expect(calls.map((call) => call.method)).toEqual([
      "start",
      "background",
      "background",
      "background",
      "background",
      "background",
      "stop",
    ]);
    expect(calls.slice(1, 6).map((call) => call.args[0])).toEqual([
      "https://example.com/dawn.png",
      "https://example.com/memory.png",
      null,
      "https://example.com/night.png",
      null,
    ]);
  });

  it("keeps a leave action on the old view when the same section is entered again", async () => {
    const story = await makeStory(`
# Scene {#scene}

{{stage}}
{{background dawn}}

<script>
export default {
  onLeave(_param, env) {
    env.stageManager.background(this.memory);
  },
};
</script>

scene text`);
    const session = story.session();
    const { adapter, calls } = createMockAdapter();
    const gen = session.play({ adapter: "html", stageAdapter: adapter });
    await gen.next();
    await gen.next({ type: "continue" });
    const first = session.layeredScope();
    await gen.next({ type: "continue", data: { target: "scene" } });
    const second = session.layeredScope();

    expect(first.local).not.toBe(second.local);
    expect(first.root).toBe(second.root);
    expect(first.local.$stage.background.url).toContain("memory.png");
    expect(second.local.$stage.background.url).toContain("dawn.png");
    expect(calls.filter((call) => call.method === "background").map((call) => call.args[0])).toEqual([
      "https://example.com/dawn.png",
      "https://example.com/memory.png",
      null,
      "https://example.com/dawn.png",
    ]);
    await gen.return();
  });

  it("resolves each preset by name from the nearest layer that defines it", async () => {
    const { calls } = await play(`
{{#preset "sky"}}{{background dawn}}{{/preset}}
{{#preset "cast"}}{{sprite "hero" memory}}{{/preset}}

# Chapter {#chapter}

{{#preset "sky"}}{{background night}}{{/preset}}

## Scene {#scene}

{{#preset "local" use="cast"}}{{move "hero" left=30}}{{/preset}}
{{stage use="sky"}}
{{stage use="local"}}

# After {#after}

{{stage use="sky"}}`);
    expect(calls.filter((call) => call.method === "background").map((call) => call.args[0])).toEqual([
      "https://example.com/night.png",
      null,
      "https://example.com/dawn.png",
      null,
    ]);
    expect(calls).toContainEqual({ method: "moveSprite", args: ["hero", { left: 30 }] });
  });

  it("records preset actions and applies them only when the stage uses the preset", async () => {
    const { adapter, calls } = createMockAdapter();
    const story = await makeStory(`\
{{#preset "day"}}
{{background dawn}}
{{sprite "hero" dawn left=10}}
{{/preset}}

# Scene {#scene}

{{stage use="day"}}

scene text`);
    const session = story.session();
    const gen = session.play({ adapter: "html", stageAdapter: adapter });

    const root = await gen.next();
    expect(root.done).toBe(false);
    await delay(10);
    expect(calls.map((call) => call.method)).toEqual(["start"]);

    const scene = await gen.next({ type: "continue" });
    expect(scene.done).toBe(false);
    await delay(10);
    expect(calls.map((call) => call.method)).toEqual(["start", "background", "createSprite"]);
    expect(calls[1].args[0]).toBe("https://example.com/dawn.png");
    expect(calls[2].args[0]).toBe("hero");

    const done = await gen.next({ type: "continue" });
    expect(done.done).toBe(true);
    expect(calls.map((call) => call.method)).toEqual([
      "start",
      "background",
      "createSprite",
      "background",
      "deleteSprite",
      "stop",
    ]);
    expect(calls[3].args[0]).toBeNull();
  });

  it("starts an empty stage after the previous section's explicit stage exits", async () => {
    const { calls, session } = await play(`\
# First {#first}

{{stage}}
{{background dawn}}
{{sprite "hero" dawn}}
{{sprite "ghost" night show=false}}

first text

# Second {#second}

{{stage}}

second text`);

    expect(calls.map((call) => call.method)).toEqual([
      "start",
      "background",
      "createSprite",
      "background",
      "deleteSprite",
      "stop",
    ]);
    expect(calls[1].args[0]).toBe("https://example.com/dawn.png");
    expect(calls[2].args[0]).toBe("hero");
    expect(calls[3].args[0]).toBeNull();
    expect(calls[4].args[0]).toBe("hero");
    expect(session.data.scopes.second.$stage).toEqual({});
  });

  it("clears the background and sprites when a top-level stage section exits", async () => {
    const { calls, session } = await play(`\
# First {#first}

{{stage}}
{{background dawn}}
{{sprite "hero" dawn}}

first text

# Second {#second}

second text`);

    expect(calls.map((call) => call.method)).toEqual([
      "start",
      "background",
      "createSprite",
      "background",
      "deleteSprite",
      "stop",
    ]);
    expect(calls[1].args[0]).toBe("https://example.com/dawn.png");
    expect(calls[2].args[0]).toBe("hero");
    expect(calls[3].args[0]).toBeNull();
    expect(calls[4].args[0]).toBe("hero");
    expect(session.data.scopes.second.$stage).toBeUndefined();
  });

  it("inherits an outer stage in a non-isolated inner stage without mutating the outer stage", async () => {
    const { calls, session } = await play(`\
# Outer {#outer}

{{stage}}
{{background dawn}}
{{sprite "hero" dawn left=10}}

outer text

## Inner {#inner}

{{stage}}
{{background night}}
{{move "hero" left=20}}
{{sprite "extra" night left=30}}

inner text

## Restored {#restored}

restored text`);

    expect(calls.map((call) => call.method)).toEqual([
      "start",
      "background",
      "createSprite",
      "background",
      "moveSprite",
      "createSprite",
      "background",
      "deleteSprite",
      "moveSprite",
      "background",
      "deleteSprite",
      "stop",
    ]);
    expect(calls[1].args[0]).toBe("https://example.com/dawn.png");
    expect(calls[2].args[0]).toBe("hero");
    expect(calls[3].args[0]).toBe("https://example.com/night.png");
    expect(calls[4].args).toEqual(["hero", { left: 20 }]);
    expect(calls[5].args[0]).toBe("extra");
    expect(calls[6].args[0]).toBe("https://example.com/dawn.png");
    expect(calls[7].args[0]).toBe("extra");
    expect(calls[8].args).toEqual(["hero", { left: 10 }]);
    expect(calls[9].args[0]).toBeNull();
    expect(calls[10].args[0]).toBe("hero");
    const outer = session.data.scopes.outer.$stage;
    expect(outer.background.url).toContain("dawn.png");
    expect(outer.sprites.get("hero").left).toBe(10);
    expect(outer.sprites.has("extra")).toBe(false);
  });

  it("starts an isolated inner stage empty and restores the outer stage when it exits", async () => {
    const { calls } = await play(`\
# Outer {#outer}

{{stage}}
{{background dawn}}
{{sprite "hero" dawn left=10}}

outer text

## Inner {#inner}

{{stage isolated=true}}
{{background night}}
{{sprite "extra" night}}

inner text

## Restored {#restored}

restored text`);

    expect(calls.map((call) => call.method)).toEqual([
      "start",
      "background",
      "createSprite",
      "background",
      "deleteSprite",
      "background",
      "createSprite",
      "background",
      "deleteSprite",
      "createSprite",
      "background",
      "deleteSprite",
      "stop",
    ]);
    expect(calls[3].args[0]).toBeNull();
    expect(calls[4].args[0]).toBe("hero");
    expect(calls[5].args[0]).toBe("https://example.com/night.png");
    expect(calls[6].args[0]).toBe("extra");
    expect(calls[7].args[0]).toBe("https://example.com/dawn.png");
    expect(calls[8].args[0]).toBe("extra");
    expect(calls[9].args[0]).toBe("hero");
    expect(calls[10].args[0]).toBeNull();
    expect(calls[11].args[0]).toBe("hero");
  });

  it("applies a preset on top of an inherited non-isolated outer stage", async () => {
    const { calls } = await play(`\
{{#preset "rainy"}}
{{background night}}
{{move "hero" left=40}}
{{/preset}}

# Outer {#outer}

{{stage}}
{{background dawn}}
{{sprite "hero" dawn left=10}}

outer text

## Inner {#inner}

{{stage use="rainy"}}

inner text`);

    expect(calls.map((call) => call.method)).toEqual([
      "start",
      "background",
      "createSprite",
      "background",
      "moveSprite",
      "background",
      "deleteSprite",
      "stop",
    ]);
    expect(calls[3].args[0]).toBe("https://example.com/night.png");
    expect(calls[4].args).toEqual(["hero", { left: 40 }]);
    expect(calls[5].args[0]).toBeNull();
    expect(calls[6].args[0]).toBe("hero");
  });

  it("reads stage fields through all non-isolated ancestor layers", async () => {
    const { calls } = await play(`\
# Outer {#outer}

{{stage}}
{{background dawn}}
{{sprite "hero" dawn left=10}}

outer text

## Middle {#middle}

{{stage}}
{{background night}}

middle text

### Inner {#inner}

{{stage}}
{{move "hero" left=20}}

inner text

### MiddleAfter {#middle-after}

middle after

## After {#after}

after text`);

    expect(calls.map((call) => call.method)).toEqual([
      "start",
      "background",
      "createSprite",
      "background",
      "moveSprite",
      "moveSprite",
      "background",
      "background",
      "deleteSprite",
      "stop",
    ]);
    expect(calls[1].args[0]).toBe("https://example.com/dawn.png");
    expect(calls[3].args[0]).toBe("https://example.com/night.png");
    expect(calls[4].args).toEqual(["hero", { left: 20 }]);
    expect(calls[5].args).toEqual(["hero", { left: 10 }]);
    expect(calls[6].args[0]).toBe("https://example.com/dawn.png");
    expect(calls[7].args[0]).toBeNull();
  });

  it("stops stage inheritance at an isolated layer", async () => {
    const { steps, session, calls } = await play(`\
# Outer {#outer}

{{stage}}
{{background dawn}}
{{sprite "hero" dawn left=10}}

outer text

## Middle {#middle}

{{stage}}
{{background night}}

middle text

### Cut {#cut}

{{stage isolated=true}}

cut text

#### Inner {#inner}

{{stage}}
{{background memory}}
{{move "hero" left=20}}

inner text`);

    expect(steps.map((step) => step.path)).toContainEqual(["outer", "middle", "cut", "inner"]);
    expect(session.data.scopes["outer.middle.cut"].$stage).toEqual({ isolated: true });
    const inner = session.data.scopes["outer.middle.cut.inner"].$stage;
    expect(inner.background.url).toContain("memory.png");
    expect(inner.sprites).toBeUndefined();
    expect(calls.filter((call) => call.method === "moveSprite")).toHaveLength(0);
    expect(calls.filter((call) => call.method === "createSprite")).toHaveLength(1);
  });

  it("starts a new preset stage with {{stage use=...}} and clears the previous stage first", async () => {
    const { calls } = await play(`\
{{#preset "day"}}
{{background dawn}}
{{sprite "hero" dawn}}
{{/preset}}

# First {#first}

{{stage}}
{{background night}}
{{sprite "old" night}}

first text

# Second {#second}

{{stage use="day"}}

second text`);

    expect(calls.map((call) => call.method)).toEqual([
      "start",
      "background",
      "createSprite",
      "background",
      "deleteSprite",
      "background",
      "createSprite",
      "background",
      "deleteSprite",
      "stop",
    ]);
    expect(calls[1].args[0]).toBe("https://example.com/night.png");
    expect(calls[2].args[0]).toBe("old");
    expect(calls[3].args[0]).toBeNull();
    expect(calls[4].args[0]).toBe("old");
    expect(calls[5].args[0]).toBe("https://example.com/dawn.png");
    expect(calls[6].args[0]).toBe("hero");
    expect(calls[7].args[0]).toBeNull();
    expect(calls[8].args[0]).toBe("hero");
  });

  it("clones the base preset when defining a preset with use", async () => {
    const story = await makeStory("");
    const { adapter, calls } = createMockAdapter();
    const manager = new StageManager(story.session(), adapter);
    await manager.start();
    const dawn = { url: "https://example.com/dawn.png" };
    const night = { url: "https://example.com/night.png" };

    manager.preset("day", () => manager.background(dawn));
    manager.preset("copy", undefined, { use: "day" });
    manager.preset("day", () => manager.background(night));

    manager.stage({ use: "copy" });
    await manager.flush();
    expect(calls.filter((call) => call.method === "background").map((call) => call.args[0])).toEqual([
      "https://example.com/dawn.png",
    ]);

    calls.length = 0;
    manager.stage({ use: "day" });
    await manager.flush();
    expect(calls.filter((call) => call.method === "background").map((call) => call.args[0])).toEqual([
      null,
      "https://example.com/dawn.png",
      "https://example.com/night.png",
    ]);
    await manager.stop();
  });

  it("rejects a preset definition that uses an unknown preset", async () => {
    const story = await makeStory("");
    const { adapter } = createMockAdapter();
    const manager = new StageManager(story.session(), adapter);

    expect(() => manager.preset("broken", undefined, { use: "missing" })).toThrow(
      "Unknown stage preset: missing",
    );
    expect(() => manager.stage({ use: "broken" })).toThrow("Unknown stage preset: broken");
  });

  it("rejects dangerous preset names without polluting Object.prototype", async () => {
    const story = await makeStory("");
    const { adapter } = createMockAdapter();
    const manager = new StageManager(story.session(), adapter);
    const prototype = Object.prototype as Record<string, any>;

    try {
      for (const name of ["__proto__", "constructor", "prototype"]) {
        expect(
          () => manager.preset(name, () => manager.background({ url: "https://example.com/polluted.png" })),
          name,
        ).toThrow(`Preset name is reserved: ${name}`);
        expect(() => manager.stage({ use: name }), name).toThrow(`Preset name is reserved: ${name}`);
        expect(() => manager.preset("derived", undefined, { use: name }), name).toThrow(
          `Preset name is reserved: ${name}`,
        );
      }
      expect(prototype.background).toBeUndefined();
    } finally {
      delete prototype.background;
    }
  });

  it("treats other Object.prototype member names as ordinary own preset names", async () => {
    const story = await makeStory("");
    const { adapter, calls } = createMockAdapter();
    const manager = new StageManager(story.session(), adapter);
    const url = "https://example.com/named.png";

    expect(() => manager.stage({ use: "valueOf" })).toThrow("Unknown stage preset: valueOf");

    manager.preset("toString", () => manager.background({ url }));
    manager.stage({ use: "toString" });
    await manager.flush();
    const background = calls.find((call) => call.method === "background");
    expect(background?.args[0]).toBe(url);
  });

  it("syncs a path change on flush even when no helpers ran", async () => {
    const story = await makeBaseStory("");
    const session = story.session();
    const gen = session.play({ adapter: "html" });
    await gen.next();
    const { adapter, calls } = createMockAdapter();
    const manager = new StageManager(session, adapter);
    session.layeredScope().root.$stage = { background: { url: "https://example.com/dawn.png" } };

    await manager.start();
    await gen.next({ type: "end" });
    await manager.flush();
    await manager.flush();

    expect(calls.map(({ method, args }) => [method, args[0]])).toEqual([
      ["start", undefined],
      ["background", "https://example.com/dawn.png"],
      ["background", null],
    ]);
    await manager.stop();
  });

  it("keeps a pending replay ahead of the path change committed by flush", async () => {
    const story = await makeBaseStory("");
    const session = story.session();
    const gen = session.play({ adapter: "html" });
    await gen.next();
    const { adapter, calls } = createMockAdapter();
    const manager = new StageManager(session, adapter);
    manager.wait(1);
    manager.background({ url: "https://example.com/dawn.png" });
    manager.commitStep();

    await gen.next({ type: "end" });
    await manager.flush();
    expect(calls.map(({ method, args }) => [method, args[0]])).toEqual([
      ["background", "https://example.com/dawn.png"],
      ["background", null],
    ]);
    await manager.stop();
  });

  it("keeps standalone sprites across flushes and cleans them up on stop", async () => {
    const story = await makeStory("");
    const { adapter, calls } = createMockAdapter();
    const manager = new StageManager(story.session(), adapter);
    await manager.start();

    manager.createSprite("hero", { asset: { url: "https://example.com/dawn.png" } });
    await manager.flush();
    await manager.flush();
    expect(calls.map((call) => call.method)).toEqual(["start", "createSprite"]);

    await manager.stop();
    expect(calls.map((call) => call.method)).toEqual(["start", "createSprite", "deleteSprite", "stop"]);
  });

  it("rejects dangerous sprite names without polluting Object.prototype", async () => {
    const story = await makeStory("");
    const { adapter } = createMockAdapter();
    const manager = new StageManager(story.session(), adapter);
    const prototype = Object.prototype as Record<string, any>;
    const asset = { url: "https://example.com/dawn.png" };

    try {
      for (const name of ["__proto__", "constructor", "prototype"]) {
        expect(() => manager.createSprite(name, { asset }), name).toThrow(`Sprite name is reserved: ${name}`);
        expect(() => manager.moveSprite(name, { left: 1 }), name).toThrow(`Sprite name is reserved: ${name}`);
        expect(() => manager.deleteSprite(name), name).toThrow(`Sprite name is reserved: ${name}`);
      }
      expect(prototype.asset).toBeUndefined();
      expect(prototype.sprites).toBeUndefined();
    } finally {
      delete prototype.asset;
      delete prototype.sprites;
    }
  });

  it("rejects invalid stage helper arguments", async () => {
    const cases: Array<[string, RegExp]> = [
      [`{{background}}`, /\{\{background\}\}/],
      [`{{background dawn transition="slide"}}`, /\{\{background\}\}/],
      [`{{background dawn duration=100}}`, /\{\{background\}\}/],
      [`{{background dawn transition="fade" duration=0}}`, /\{\{background\}\}/],
      [`{{sprite}}`, /\{\{sprite\}\}/],
      [`{{sprite "hero"}}`, /\{\{sprite\}\}/],
      [`{{sprite "hero" 123}}`, /\{\{sprite\}\}/],
      [`{{sprite "hero" dawn width=true}}`, /\{\{sprite\}\}/],
      [`{{sprite "hero" dawn transition="fade"}}`, /\{\{sprite\}\}/],
      [`{{sprite "hero" dawn duration=100}}`, /\{\{sprite\}\}/],
      [`{{sprite "hero" dawn transition="translate" duration=0}}`, /\{\{sprite\}\}/],
      [`{{sprite "hero" dawn show="yes"}}`, /\{\{sprite\}\}/],
      [`{{move}}`, /\{\{move\}\}/],
      [`{{move "hero" left=true}}`, /\{\{move\}\}/],
      [`{{move "hero" transition="fade"}}`, /\{\{move\}\}/],
      [`{{move "hero" duration=100}}`, /\{\{move\}\}/],
      [`{{move "hero" left=10 transition="translate" duration="slow"}}`, /\{\{move\}\}/],
      [`{{move "hero" show="yes"}}`, /\{\{move\}\}/],
      [`{{delete}}`, /\{\{delete\}\}/],
      [`{{wait}}`, /\{\{wait\}\}/],
      [`{{wait -1}}`, /\{\{wait\}\}/],
      [`{{wait "soon"}}`, /\{\{wait\}\}/],
      [`{{stage use=123}}`, /\{\{stage\}\}/],
      [`{{stage isolated="yes"}}`, /\{\{stage\}\}/],
    ];
    for (const [call, pattern] of cases) {
      await expect(
        play(`# Scene {#scene}\n\n${call}\n\nscene text`),
        call,
      ).rejects.toThrow(pattern);
    }
  });

  it("allows omitting the host stage adapter at runtime", async () => {
    const story = await makeStory(`\
# Scene {#scene}

scene text`);
    // @ts-expect-error stageAdapter is required in play options.
    const gen = story.session().play({ adapter: "html" });
    const root = await gen.next();
    expect(root.done).toBe(false);
    const scene = await gen.next({ type: "continue" });
    expect(scene.done).toBe(false);
    await gen.return();
  });

  it("ignores stageAdapter passed through env", async () => {
    const story = await makeStory(`\
# Scene {#scene}

{{background dawn}}

scene text`);
    const { adapter, calls } = createMockAdapter();
    // @ts-expect-error stageAdapter must be passed in play options, not env.
    const gen = story.session().play({ adapter: "html", env: { stageAdapter: adapter } });
    const root = await gen.next();
    expect(root.done).toBe(false);
    const scene = await gen.next({ type: "continue" });
    expect(scene.done).toBe(false);
    await gen.return();
    expect(calls).toEqual([]);
  });

  it("skips missing optional stage adapter methods", async () => {
    const calls: string[] = [];
    const adapter: StageAdapter = {
      setBackground() {
        calls.push("background");
      },
    };

    const story = await makeStory(`\
# Scene {#scene}

{{background dawn}}
{{sprite "hero" dawn}}
{{move "hero" left=10}}
{{delete "hero"}}

scene text`);
    const gen = story.session().play({ adapter: "html", stageAdapter: adapter });
    await gen.next(); // root
    const scene = await gen.next({ type: "continue" });
    expect(scene.done).toBe(false);
    await gen.return();
    expect(calls).toEqual(["background"]);
  });

  it("projects each step into $stage after saving the render checkpoint", async () => {
    const story = await makeStory(`\
# First {#first}

{{background dawn}}
{{wait 100}}
{{background night}}
{{sprite "hero" dawn left=10}}

first text

# Second {#second}

second text`);
    const session = story.session();
    const { adapter } = createMockAdapter();
    const gen = session.play({ adapter: "html", stageAdapter: adapter });
    await gen.next(); // root
    const first = await gen.next({ type: "continue" });
    expect(first.done).toBe(false);

    const projected = session.data.scopes[""].$stage;
    expect(projected.background.url).toContain("night.png");
    expect(projected.sprites.get("hero").asset.url).toContain("dawn.png");
    expect(projected.sprites.get("hero").left).toBe(10);
    expect(session.data.scopes.first.$stage).toBeUndefined();

    const saved = session.save();
    // save() keeps every active scope as it was before rendering this section.
    expect(saved.scopes[""].$$stage).toBeUndefined();
    expect(saved.scopes.first.$$stage).toBeUndefined();
    await gen.return();
  });

  it("calls finishAnimations after remaining actions replay and before the next section's actions", async () => {
    const calls: string[] = [];
    const adapter: StageAdapter = {
      start() {},
      finishAnimations() {
        calls.push("finishAnimations");
      },
      setBackground(asset) {
        calls.push(`background:${asset?.url.split("/").pop() ?? null}`);
      },
      createSprite(name) {
        calls.push(`create:${name}`);
      },
      moveSprite(name) {
        calls.push(`move:${name}`);
      },
      deleteSprite(name) {
        calls.push(`delete:${name}`);
      },
    };

    const story = await makeStory(`\
# First {#first}

{{stage}}
{{wait 200}}
{{sprite "hero" dawn}}

first text

# Second {#second}

{{background night}}

second text`);
    const gen = story
      .session()
      .play({ adapter: "html", stageAdapter: adapter });
    await gen.next(); // root
    await gen.next({ type: "continue" }); // first
    const second = await gen.next({ type: "continue" });
    expect(second.done).toBe(false);

    expect(calls).toEqual([
      "create:hero",
      "finishAnimations",
      "delete:hero",
      "background:night.png",
    ]);
    await gen.return();
  });

  it("rejects the play generator when an adapter action promise rejects", async () => {
    const adapter: StageAdapter = {
      setBackground() {
        return Promise.reject(new Error("stage failed"));
      },
      createSprite() {},
      moveSprite() {},
      deleteSprite() {},
    };

    const story = await makeStory(`\
# Scene {#scene}

{{background dawn}}

scene text`);
    const gen = story
      .session()
      .play({ adapter: "html", stageAdapter: adapter });
    await gen.next(); // root
    const scene = await gen.next({ type: "continue" });
    expect(scene.done).toBe(false);
    await expect(gen.next({ type: "continue" })).rejects.toThrow("stage failed");
  });

  it("restores the root stage and reprojects the resumed section", async () => {
    const story = await makeStory(`\
# Parent {#parent}

{{background dawn}}

parent text

## Child {#child}

child text`);
    const first = createMockAdapter();
    const session1 = story.session();
    const gen1 = session1.play({ adapter: "html", stageAdapter: first.adapter });
    await gen1.next(); // root
    await gen1.next({ type: "continue" }); // parent
    const child = await gen1.next({ type: "continue" }); // child
    expect(child.done).toBe(false);
    const saved = session1.save();
    await gen1.return();

    const second = createMockAdapter();
    const session2 = story.session(saved);
    const gen2 = session2.play({ adapter: "html", stageAdapter: second.adapter });
    const restored = await gen2.next();
    expect(restored.done).toBe(false);
    if (!restored.done) {
      expect(restored.value.text).toContain("child text");
    }
    await delay(5);
    expect(second.calls[0].method).toBe("start");
    expect(second.calls[1].method).toBe("background");
    expect(second.calls[1].args[0]).toBe("https://example.com/dawn.png");
    await gen2.return();
  });

  it("replays the resumed section's stage helpers from a saved session", async () => {
    const story = await makeStory(`\
{{#preset "day"}}
{{background dawn}}
{{/preset}}

# Scene {#scene}

{{stage use="day"}}

scene text

{{#nav "scene.child"}}next{{/nav}}

## Child {#child}

child text

{{#nav null}}end{{/nav}}
`);
    const first = createMockAdapter();
    const session1 = story.session();
    const gen1 = session1.play({ adapter: "html", stageAdapter: first.adapter });
    await gen1.next(); // root
    const scene = await gen1.next({ type: "continue" });
    expect(scene.done).toBe(false);
    expect(first.calls.some((call) => call.method === "background")).toBe(true);
    const saved = session1.save();
    expect((saved.scopes.scene as any).$stage).toBeUndefined();
    await gen1.return();

    const second = createMockAdapter();
    const session2 = story.session(saved);
    const gen2 = session2.play({ adapter: "html", stageAdapter: second.adapter });
    const restored = await gen2.next();
    expect(restored.done).toBe(false);
    if (!restored.done) {
      expect(restored.value.text).toContain("scene text");
    }
    await delay(5);
    expect(second.calls.map((call) => call.method)).toEqual(["start", "background"]);
    expect(second.calls[1].args[0]).toBe("https://example.com/dawn.png");

    const child = await gen2.next({ type: "continue", data: { target: "scene.child" } });
    expect(child.done).toBe(false);
    if (!child.done) {
      expect(child.value.text).toContain("child text");
    }
    await gen2.return();
  });
});
