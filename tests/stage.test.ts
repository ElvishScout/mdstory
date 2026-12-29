import { describe, it, expect } from "vitest";
import { parseStorySource } from "../src/core/parser.js";
import { compileStory } from "../src/core/compiler.js";
import { fromCompiled } from "../src/core/story.js";
import { sameBackgroundAsset, StageManager, stagePlugin, type Stage } from "../src/plugins/stage/index.js";

async function makeStory(body: string) {
  const source = `---
assets:
  dawn: "https://example.com/dawn.png"
  night: "https://example.com/night.png"
  memory: "https://example.com/memory.png"
---
${body}`;
  const story = await fromCompiled(
    compileStory(await parseStorySource(source, { base: "/test/story.md" }), { format: "html" }),
  );
  return story.use(stagePlugin());
}

/** Plays with the stage plugin and records the stage snapshot at every yielded step. */
async function play(body: string) {
  const story = await makeStory(body);
  const session = story.session();
  const snapshots: Array<{ path: string[]; stage: Stage }> = [];
  const gen = session.play({ adapter: "html" });

  let result = await gen.next();
  while (!result.done) {
    snapshots.push({ path: result.value.path, stage: result.value.stage });
    result = await gen.next({ type: "continue" });
  }

  return { session, snapshots, finalStage: result.value };
}

describe("visual novel stage plugin", () => {
  it("starts an isolated stage from a preset and does not leak it to siblings", async () => {
    const { snapshots } = await play(`\
{{#preset "day"}}
{{background dawn}}
{{/preset}}

# Scene {#scene}

{{stage use="day" isolated=true}}

scene text

## Child {#child}

{{background night}}

child text

# After {#after}

after text`);

    expect(snapshots.map((entry) => entry.path)).toEqual([[], ["scene"], ["scene", "child"], ["after"]]);
    expect(snapshots[0].stage.background).toBeUndefined();
    expect(snapshots[1].stage.background?.asset?.url).toContain("dawn.png");
    expect(snapshots[2].stage.background?.asset?.url).toContain("night.png");
    expect(snapshots[3].stage.background).toBeUndefined();
  });

  it("inherits the outer stage and restores it when a child stage layer is left", async () => {
    const { snapshots } = await play(`\
# Outer {#outer}

{{stage}}
{{background dawn}}

outer text

## Inner {#inner}

{{background night}}

inner text

## Restored {#restored}

restored text`);

    expect(snapshots.map((entry) => entry.path)).toEqual([[], ["outer"], ["outer", "inner"], ["outer", "restored"]]);
    expect(snapshots[1].stage.background?.asset?.url).toContain("dawn.png");
    expect(snapshots[2].stage.background?.asset?.url).toContain("night.png");
    expect(snapshots[3].stage.background?.asset?.url).toContain("dawn.png");
  });

  it("keeps transition options when clearing a background", async () => {
    const { snapshots } = await play(`\
# Outer {#outer}

{{stage}}
{{background dawn}}

outer text

## Inner {#inner}

{{background null transition="fade" duration=250}}

inner text

## Restored {#restored}

restored text`);

    expect(snapshots[2].stage.background).toEqual({
      asset: null,
      transition: "fade",
      duration: 250,
    });
    expect(snapshots[3].stage.background?.asset?.url).toContain("dawn.png");
  });

  it("writes hook changes to the section being left", async () => {
    const { session } = await play(`\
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

## Inner {#inner}

{{stage}}
{{background night}}

inner text

# Other {#other}

other text`);

    const scopes = session.data.scopes as Record<string, any>;
    expect(scopes.outer.$stage.background.asset.url).toContain("memory.png");
    expect(scopes["outer.inner"].$stage.background.asset.url).toContain("night.png");
  });

  it("returns the final stage after the last onLeave hooks run", async () => {
    const { snapshots, finalStage } = await play(`\
# End

{{stage}}
{{background dawn}}

<script>
export default {
  onLeave(_param, env) {
    env.stageManager.background(null, { transition: "fade", duration: 300 });
  },
};
</script>

end text`);

    expect(snapshots[1].stage.background?.asset?.url).toContain("dawn.png");
    expect(finalStage.stage.background).toEqual({
      asset: null,
      transition: "fade",
      duration: 300,
    });
  });

  it("restores its stage state from a saved session", async () => {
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
    const session1 = story.session();
    const gen1 = session1.play({ adapter: "html" });
    await gen1.next(); // root
    const scene = await gen1.next({ type: "continue" });
    expect(scene.done).toBe(false);
    if (!scene.done) {
      expect(scene.value.stage.background?.asset?.url).toContain("dawn.png");
    }
    const saved = session1.save();
    await gen1.return();

    const session2 = story.session(saved);
    const gen2 = session2.play({ adapter: "html" });
    const restored = await gen2.next();
    expect(restored.done).toBe(false);
    if (!restored.done) {
      expect(restored.value.text).toContain("scene text");
      expect(restored.value.stage.background?.asset?.url).toContain("dawn.png");
    }

    const child = await gen2.next({ type: "continue", data: { target: "scene.child" } });
    expect(child.done).toBe(false);
    if (!child.done) {
      expect(child.value.text).toContain("child text");
      expect(child.value.stage.background?.asset?.url).toContain("dawn.png");
    }
    await gen2.return();
  });

  it("defines a preset from another preset via use without changing the base", async () => {
    const { snapshots } = await play(`\
{{#preset "day"}}
{{background dawn}}
{{/preset}}

{{#preset "rainy" use="day"}}
{{background night}}
{{/preset}}

{{#preset "copy" use="day"}}
{{/preset}}

# Rainy {#rainy}

{{stage use="rainy"}}

rainy text

# Copy {#copy}

{{stage use="copy"}}

copy text`);

    expect(snapshots[1].stage.background?.asset?.url).toContain("night.png");
    expect(snapshots[2].stage.background?.asset?.url).toContain("dawn.png");
  });

  it("clones the base preset when defining a preset with use", async () => {
    const story = await makeStory("");
    const manager = new StageManager(story.session());
    const dawn = { url: "https://example.com/dawn.png" };
    const night = { url: "https://example.com/night.png" };

    manager.preset("day", () => manager.background(dawn));
    manager.preset("copy", undefined, { use: "day" });
    manager.preset("day", () => manager.background(night));

    expect(manager.stage({ use: "copy" }).background?.asset?.url).toBe(dawn.url);
    expect(manager.stage({ use: "day" }).background?.asset?.url).toBe(night.url);
  });

  it("rejects a preset definition that uses an unknown preset", async () => {
    const story = await makeStory("");
    const manager = new StageManager(story.session());

    expect(() => manager.preset("broken", undefined, { use: "missing" })).toThrow("Unknown stage preset: missing");
    expect(() => manager.stage({ use: "broken" })).toThrow("Unknown stage preset: broken");
  });

  it("rejects dangerous preset names without polluting Object.prototype", async () => {
    const story = await makeStory("");
    const manager = new StageManager(story.session());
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
    const manager = new StageManager(story.session());
    const url = "https://example.com/named.png";

    expect(() => manager.stage({ use: "valueOf" })).toThrow("Unknown stage preset: valueOf");

    manager.preset("toString", () => manager.background({ url }));
    const stage = manager.stage({ use: "toString" });
    expect(stage.background?.asset?.url).toBe(url);
    expect(manager.snapshot().background?.asset?.url).toBe(url);
  });

  it("compares backgrounds only by their effective asset", () => {
    const dawn = { url: "https://example.com/dawn.png" };
    const night = { url: "https://example.com/night.png" };

    expect(sameBackgroundAsset(undefined, undefined)).toBe(true);
    expect(sameBackgroundAsset(undefined, { asset: null, transition: "fade" })).toBe(true);
    expect(sameBackgroundAsset({ asset: dawn }, { asset: { url: dawn.url }, transition: "fade", duration: 1200 })).toBe(
      true,
    );
    expect(sameBackgroundAsset({ asset: dawn }, { asset: night })).toBe(false);
    expect(sameBackgroundAsset({ asset: null }, { asset: night })).toBe(false);
  });

  it("places and updates sprites through the sprite helper", async () => {
    const { snapshots } = await play(`\
# Scene {#scene}

{{stage}}
{{sprite "hero" dawn left=10 top="20%" width=200 show=true transition="translate"}}

scene text`);

    expect(snapshots[1].stage.sprites?.hero).toMatchObject({
      asset: { url: "https://example.com/dawn.png" },
      left: 10,
      top: "20%",
      width: 200,
      show: true,
      transition: "translate",
    });
  });

  it("merges sprites per name across stage layers", async () => {
    const { snapshots } = await play(`\
# Outer {#outer}

{{stage}}
{{sprite "hero" dawn left=10}}
{{sprite "friend" dawn top=20}}

outer text

## Inner {#inner}

{{sprite "hero" dawn left=100 show=false}}
{{sprite "scenery" asset=night bottom=0}}

inner text

## Restored {#restored}

restored text`);

    expect(snapshots[1].stage.sprites?.hero).toMatchObject({ left: 10 });
    expect(snapshots[1].stage.sprites?.hero).not.toHaveProperty("top");
    expect(snapshots[1].stage.sprites?.friend).toMatchObject({ top: 20 });
    expect(snapshots[2].stage.sprites?.hero).toMatchObject({
      left: 100,
      show: false,
      asset: { url: "https://example.com/dawn.png" },
    });
    expect(snapshots[2].stage.sprites?.friend).toMatchObject({ top: 20 });
    expect(snapshots[2].stage.sprites?.scenery).toMatchObject({
      bottom: 0,
      asset: { url: "https://example.com/night.png" },
    });
    expect(snapshots[3].stage.sprites?.hero).toMatchObject({ left: 10 });
    expect(snapshots[3].stage.sprites?.scenery).toBeUndefined();
  });

  it("supports sprites in presets and isolates inherited sprites", async () => {
    const { snapshots } = await play(`\
{{#preset "day"}}
{{sprite "hero" dawn left=10}}
{{/preset}}

# Outer {#outer}

{{stage use="day"}}

outer text

# Isolated {#isolated}

{{stage isolated=true}}
{{sprite "hero" night left=20}}

isolated text`);

    expect(snapshots[1].stage.sprites?.hero).toMatchObject({
      left: 10,
      asset: { url: "https://example.com/dawn.png" },
    });
    expect(snapshots[2].stage.sprites?.hero).toMatchObject({
      left: 20,
      asset: { url: "https://example.com/night.png" },
    });
  });

  it("rejects dangerous sprite names without polluting Object.prototype", async () => {
    const story = await makeStory("");
    const manager = new StageManager(story.session());
    const prototype = Object.prototype as Record<string, any>;
    const asset = { url: "https://example.com/dawn.png" };

    try {
      for (const name of ["__proto__", "constructor", "prototype"]) {
        expect(() => manager.sprite(name, { asset }), name).toThrow(`Sprite name is reserved: ${name}`);
      }
      expect(prototype.asset).toBeUndefined();
      expect(prototype.sprites).toBeUndefined();
    } finally {
      delete prototype.asset;
      delete prototype.sprites;
    }
  });

  it("rejects invalid sprite helper arguments", async () => {
    const cases = [
      `{{sprite}}`,
      `{{sprite "hero" 123}}`,
      `{{sprite "hero" dawn transition="fade"}}`,
      `{{sprite "hero" dawn show="yes"}}`,
      `{{sprite "hero" dawn width=true}}`,
    ];
    for (const call of cases) {
      await expect(play(`# Scene {#scene}\n\n{{stage}}\n${call}\n\nscene text`), call).rejects.toThrow(/\{\{sprite\}\}/);
    }
  });
});
