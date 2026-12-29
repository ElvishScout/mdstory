import { describe, it, expect, expectTypeOf } from "vitest";
import { fromSource, Story } from "../src/core/story.js";
import type { Plugin } from "../src/core/plugin.js";
import type { StoryGenerator, StorySession, StoryStep } from "../src/core/session.js";

interface AudioService {
  playTrack(track: string): void;
}

type AudioPlugin = Plugin<{
  playOptions: { audio: AudioService };
  env: { currentAudio: AudioService };
}>;

type MetricsPlugin = Plugin<{
  playOptions: { runId: string };
  step: { stepIndex: number };
  return: { runId: string; totalSteps: number };
}>;

type TagPlugin = Plugin<{
  step: { tag: string };
  return: { finishedTag: string };
}>;

type OutcomePlugin = Plugin<{
  return: { outcome: "ok" } | { outcome: "aborted" };
}>;

function audioPlugin(): AudioPlugin {
  return {
    handle(story) {
      const oldSession = story.session;
      story.session = function (savedData) {
        const session = oldSession.call(story, savedData);
        const oldPlay = session.play;
        session.play = function (options) {
          const audio = options.audio as AudioService;
          return oldPlay.call(session, {
            ...options,
            env: { ...options.env, currentAudio: audio },
          });
        };
        return session;
      };
    },
  };
}

function metricsPlugin(): MetricsPlugin {
  return {
    handle(story) {
      const oldSession = story.session;
      story.session = function (savedData) {
        const session = oldSession.call(story, savedData);
        const oldPlay = session.play;
        session.play = async function* (options) {
          const runId = options.runId as string;
          const gen = oldPlay.call(session, options);
          let stepIndex = 0;
          let iter = await gen.next();
          while (!iter.done) {
            const decision = yield { ...iter.value, stepIndex: stepIndex++ };
            iter = await gen.next(decision);
          }
          const base = typeof iter.value === "object" && iter.value !== null ? iter.value : {};
          return { ...base, runId, totalSteps: stepIndex };
        };
        return session;
      };
    },
  };
}

function tagPlugin(tag: string): TagPlugin {
  return {
    handle(story) {
      const oldSession = story.session;
      story.session = function (savedData) {
        const session = oldSession.call(story, savedData);
        const oldPlay = session.play;
        session.play = async function* (options) {
          const gen = oldPlay.call(session, options);
          let iter = await gen.next();
          while (!iter.done) {
            const decision = yield { ...iter.value, tag };
            iter = await gen.next(decision);
          }
          const base = typeof iter.value === "object" && iter.value !== null ? iter.value : {};
          return { ...base, finishedTag: tag };
        };
        return session;
      };
    },
  };
}

describe("Story<T> plugin list type derivation", () => {
  it("preserves base Story and StorySession signatures when no plugins are applied", async () => {
    const story = await fromSource("# Scene\n\nHello");

    expectTypeOf(story).toEqualTypeOf<Story<[]>>();
    expectTypeOf(story).toEqualTypeOf<Story>();

    const session = story.session();
    expectTypeOf(session).toEqualTypeOf<StorySession<[]>>();
    expectTypeOf(session).toEqualTypeOf<StorySession>();

    const gen = session.play({ adapter: "markdown" });
    expectTypeOf(gen).toEqualTypeOf<StoryGenerator<StoryStep, unknown>>();
    await gen.return();
  });

  it("derives play options and plugin-injected env from a single plugin", async () => {
    const tracks: string[] = [];
    const audio: AudioService = {
      playTrack(track) {
        tracks.push(track);
      },
    };

    const base = await fromSource(`# Scene\n\n{{bgm "intro"}}Hello`);
    const story = base.use(audioPlugin());

    expectTypeOf(story).toEqualTypeOf<Story<[AudioPlugin]>>();
    expectTypeOf(story.session()).toEqualTypeOf<StorySession<[AudioPlugin]>>();

    if (false as boolean) {
      // @ts-expect-error audio option is required on story.play()
      story.play({ adapter: "markdown" });
      // @ts-expect-error audio option is required on story.session().play()
      story.session().play({ adapter: "markdown" });
    }

    const gen = story.play({
      adapter: "markdown",
      audio,
      env: { prefix: "ost:" },
      helpers: {
        bgm({ args }, env) {
          expectTypeOf(env.prefix).toEqualTypeOf<string>();
          expectTypeOf(env.currentAudio).toEqualTypeOf<AudioService>();
          env.currentAudio.playTrack(`${env.prefix}${String(args[0])}`);
          return undefined;
        },
      },
    });

    let iter = await gen.next();
    while (!iter.done) {
      iter = await gen.next({ type: "continue" });
    }

    expect(tracks).toEqual(["ost:intro"]);
  });

  it("composes playOptions, env, step and return types across multiple plugins", async () => {
    const tracks: string[] = [];
    const audio: AudioService = {
      playTrack(track) {
        tracks.push(track);
      },
    };

    const base = await fromSource(`# One\n\n{{ping}}First\n\n# Two\n\nSecond`);
    const story: Story<[AudioPlugin, MetricsPlugin, TagPlugin]> = base
      .use(audioPlugin())
      .use(metricsPlugin())
      .use(tagPlugin("chapter-1"));

    if (false as boolean) {
      // @ts-expect-error missing runId from MetricsPlugin
      story.play({ adapter: "markdown", audio });
      // @ts-expect-error missing audio from AudioPlugin
      story.session().play({ adapter: "markdown", runId: "r1" });
    }

    const session = story.session();
    expectTypeOf(session).toEqualTypeOf<StorySession<[AudioPlugin, MetricsPlugin, TagPlugin]>>();

    const gen = session.play({
      adapter: "markdown",
      audio,
      runId: "run-42",
      helpers: {
        ping(_param, env) {
          expectTypeOf(env.currentAudio).toEqualTypeOf<AudioService>();
          env.currentAudio.playTrack("chime");
          return "";
        },
      },
    });

    const recordedSteps: Array<{ path: string[]; stepIndex: number; tag: string }> = [];
    let iter = await gen.next();
    while (!iter.done) {
      expectTypeOf(iter.value.stepIndex).toEqualTypeOf<number>();
      expectTypeOf(iter.value.tag).toEqualTypeOf<string>();
      expectTypeOf(iter.value.text).toEqualTypeOf<string>();
      recordedSteps.push({
        path: iter.value.path,
        stepIndex: iter.value.stepIndex,
        tag: iter.value.tag,
      });
      iter = await gen.next({ type: "continue" });
    }

    expectTypeOf(iter.value).toEqualTypeOf<{ runId: string; totalSteps: number } & { finishedTag: string }>();
    expect(recordedSteps).toEqual([
      { path: [], stepIndex: 0, tag: "chapter-1" },
      { path: ["One"], stepIndex: 1, tag: "chapter-1" },
      { path: ["Two"], stepIndex: 2, tag: "chapter-1" },
    ]);
    expect(iter.value).toEqual({
      runId: "run-42",
      totalSteps: 3,
      finishedTag: "chapter-1",
    });
    expect(tracks).toEqual(["chime"]);
  });

  it("preserves union return types within a single plugin and handles bare Plugin", async () => {
    const noopPlugin: Plugin = {
      handle() {
        // Augments in place and returns void.
      },
    };
    const base = await fromSource("# Scene\n\nHi");
    const withNoop = base.use(noopPlugin);
    expectTypeOf(withNoop).toEqualTypeOf<Story<[Plugin]>>();

    const gen = withNoop.play({ adapter: "markdown" });
    expectTypeOf(gen).toEqualTypeOf<StoryGenerator<StoryStep, unknown>>();
    await gen.return();

    type OutcomeStory = Story<[OutcomePlugin]>;
    type OutcomeGen = ReturnType<OutcomeStory["play"]>;
    expectTypeOf<OutcomeGen>().toEqualTypeOf<
      StoryGenerator<StoryStep, { outcome: "ok" } | { outcome: "aborted" }>
    >();

    // Non-tuple array plugin type parameter also derives the merged playback types.
    type ArrayStory = Story<(AudioPlugin | MetricsPlugin)[]>;
    if (false as boolean) {
      const arrayStory = null as unknown as ArrayStory;
      // @ts-expect-error requires both audio and runId
      arrayStory.play({ adapter: "markdown", audio: { playTrack() {} } });
    }
  });

  it("uses the story instance returned by plugin.handle when provided", async () => {
    const base = await fromSource("# Original\n\nText");
    const replacement = await fromSource("# Replacement\n\nText");
    const swapPlugin: Plugin = {
      handle() {
        return replacement;
      },
    };

    const result = base.use(swapPlugin);
    expect(result).toBe(replacement);
  });
});
