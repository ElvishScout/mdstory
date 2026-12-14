/** JSON primitive types. */
export type JsonPrimitive = number | string | boolean | null;
/** JSON array type. */
export interface JsonArray extends Array<JsonValue> {}
/** JSON object type. */
export interface JsonObject {
  [key: string]: JsonValue;
}
/** Any JSON-serializable value. */
export type JsonValue = JsonPrimitive | JsonArray | JsonObject;

/** A value, or a promise of it. */
export type MaybePromise<T = void> = T | Promise<T>;

/** An object of variable values by their names. */
export type Scope = Record<string, any>;

/**
 * Host-provided environment objects passed to section module hooks as their
 * second argument during playback. Supplied via `PlayOptions.env`; hooks may
 * read and mutate it freely, e.g. to access player services.
 *
 * `env` is provided by the host application on each play loop and is NOT
 * included in save/load — never use it to store story state; use scope
 * variables instead.
 */
export type Env = Record<string, any>;

/**
 * Base options for HTML templates: an open bag of key/value pairs that
 * templates extend with their own keys.
 */
export type TemplateOptions = Record<string, unknown>;
