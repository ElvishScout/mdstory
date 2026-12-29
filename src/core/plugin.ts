import type { Env } from "./definitions.js";
import type { PlayOptions, StoryGenerator, StoryStep } from "./session.js";
import type { Story } from "./story.js";

/** @internal Phantom key carrying a plugin's {@link PluginTypes} declaration. */
export declare const PLUGIN_TYPES: unique symbol;

/**
 * Playback type extensions a {@link Plugin} can contribute to a {@link Story}.
 *
 * When multiple plugins are applied, `playOptions`, `env`, `step`, and
 * `return` are intersected across the plugin list.
 */
export interface PluginTypes {
  /** Extra options merged into {@link PlayOptions} when calling `play()`. */
  playOptions?: object;
  /** Environment fields injected by the plugin into the play loop's `env`. */
  env?: Env;
  /** Extra fields attached to every {@link StoryStep} yielded by `play()`. */
  step?: object;
  /** Value returned by the play generator once the story ends. */
  return?: unknown;
}

/**
 * A plugin extends a story with host- or template-specific capabilities before
 * playback. `handle` receives the story and typically augments it in place; if
 * it returns a story instance, {@link Story.use} returns that instance instead.
 *
 * `TTypes` declares the plugin's playback type extensions so `Story<T>` can
 * derive its `session()` and `play()` signatures from the plugin list `T` alone.
 */
export interface Plugin<TTypes extends PluginTypes = {}> {
  /** @internal */
  readonly [PLUGIN_TYPES]?: TTypes;
  handle: (story: Story<any>) => Story<any> | void;
}

type IsAny<T> = 0 extends 1 & T ? true : false;

type ExtractPluginTypes<P extends Plugin> = NonNullable<P[typeof PLUGIN_TYPES]>;

type SinglePluginPlayOptions<P extends Plugin> =
  ExtractPluginTypes<P> extends { playOptions: infer O extends object } ? O : unknown;

type SinglePluginEnv<P extends Plugin> =
  ExtractPluginTypes<P> extends { env: infer E extends Env } ? E : unknown;

type SinglePluginStep<P extends Plugin> =
  ExtractPluginTypes<P> extends { step: infer S extends object } ? S : unknown;

type SinglePluginReturn<P extends Plugin> =
  "return" extends keyof ExtractPluginTypes<P>
    ? ExtractPluginTypes<P>["return" & keyof ExtractPluginTypes<P>]
    : unknown;

type IntersectWrapped<W> = [W] extends [never]
  ? unknown
  : [W] extends [(arg: infer I) => void]
    ? I
    : unknown;

type ArrayPluginPlayOptions<P> = P extends Plugin
  ? ExtractPluginTypes<P> extends { playOptions: infer O extends object }
    ? (arg: O) => void
    : never
  : never;

type ArrayPluginEnv<P> = P extends Plugin
  ? ExtractPluginTypes<P> extends { env: infer E extends Env }
    ? (arg: E) => void
    : never
  : never;

type ArrayPluginStep<P> = P extends Plugin
  ? ExtractPluginTypes<P> extends { step: infer S extends object }
    ? (arg: S) => void
    : never
  : never;

type ArrayPluginReturn<P> = P extends Plugin
  ? "return" extends keyof ExtractPluginTypes<P>
    ? (arg: ExtractPluginTypes<P>["return" & keyof ExtractPluginTypes<P>]) => void
    : never
  : never;

/** Extra `play()` options contributed by a plugin list `T`. */
export type StoryPluginPlayOptions<T extends readonly Plugin[]> =
  IsAny<T> extends true
    ? Record<string, any>
    : T extends readonly []
      ? unknown
      : T extends readonly [infer Head extends Plugin, ...infer Tail extends readonly Plugin[]]
        ? SinglePluginPlayOptions<Head> & StoryPluginPlayOptions<Tail>
        : IntersectWrapped<ArrayPluginPlayOptions<T[number]>>;

/** Environment fields injected into the play loop by a plugin list `T`. */
export type StoryPluginEnv<T extends readonly Plugin[]> =
  IsAny<T> extends true
    ? any
    : T extends readonly []
      ? unknown
      : T extends readonly [infer Head extends Plugin, ...infer Tail extends readonly Plugin[]]
        ? SinglePluginEnv<Head> & StoryPluginEnv<Tail>
        : IntersectWrapped<ArrayPluginEnv<T[number]>>;

/** Extra step fields contributed to every yielded {@link StoryStep} by a plugin list `T`. */
export type StoryPluginStep<T extends readonly Plugin[]> =
  IsAny<T> extends true
    ? unknown
    : T extends readonly []
      ? unknown
      : T extends readonly [infer Head extends Plugin, ...infer Tail extends readonly Plugin[]]
        ? SinglePluginStep<Head> & StoryPluginStep<Tail>
        : IntersectWrapped<ArrayPluginStep<T[number]>>;

/** Generator return value contributed by a plugin list `T` (`unknown` when no plugin specifies one). */
export type StoryPluginReturn<T extends readonly Plugin[]> =
  IsAny<T> extends true
    ? unknown
    : T extends readonly []
      ? unknown
      : T extends readonly [infer Head extends Plugin, ...infer Tail extends readonly Plugin[]]
        ? SinglePluginReturn<Head> & StoryPluginReturn<Tail>
        : IntersectWrapped<ArrayPluginReturn<T[number]>>;

/** Effective `play()` options for a story with plugins `T` and host environment `E`. */
export type StoryPlayOptions<T extends readonly Plugin[] = [], E extends Env = Env> = PlayOptions<
  E,
  StoryPluginEnv<T>
> &
  StoryPluginPlayOptions<T>;

/** Effective yielded step type for a story with plugins `T`. */
export type StoryPlayStep<T extends readonly Plugin[] = []> = StoryStep & StoryPluginStep<T>;

/** Effective generator return type for a story with plugins `T`. */
export type StoryPlayReturn<T extends readonly Plugin[] = []> = StoryPluginReturn<T>;

/** Effective play generator returned by `play()` for a story with plugins `T`. */
export type StoryPlayGenerator<T extends readonly Plugin[] = []> = StoryGenerator<
  StoryPlayStep<T>,
  StoryPlayReturn<T>
>;
