import { isDangerousKey } from "./object.js";

const hasOwn = (obj: object, key: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(obj, key);

/** Escape `$`-prefixed user keys so they cannot collide with `{ $type, value }` wrappers. */
function escapeKey(key: string): string {
  return key.startsWith("$") ? `$${key}` : key;
}

/** Inverse of {@link escapeKey} for keys read back from a wrapped plain object. */
function unescapeKey(key: string): string {
  return key.startsWith("$$") ? key.slice(1) : key;
}

interface HandlerBase {
  match: (value: any) => boolean;
  wrap: (value: any) => any;
}

interface SinglePhaseHandler extends HandlerBase {
  unwrap: (value: any) => any;
}

/** Two-phase decode for containers that may reference themselves. */
interface TwoPhaseHandler extends HandlerBase {
  create: () => any;
  fill: (target: any, value: any) => void;
}

type Handler = SinglePhaseHandler | TwoPhaseHandler;

const handlers: Record<string, Handler> = {
  Function: {
    match: (value) => typeof value === "function",
    wrap: (value) => value.toString(),
    unwrap: (value) => new Function(`return (${value})`)(),
  },
  Undefined: {
    match: (value) => value === undefined,
    wrap: () => null,
    unwrap: () => undefined,
  },
  Number: {
    match: (value) => (typeof value === "number" || value instanceof Number) && !Number.isFinite(Number(value)),
    wrap: (value) => value.toString(),
    unwrap: (value) => Number(value),
  },
  BigInt: {
    match: (value) => typeof value === "bigint",
    wrap: (value) => value.toString(),
    unwrap: (value) => BigInt(value),
  },
  RegExp: {
    match: (value) => value instanceof RegExp,
    wrap: (value) => ({ pattern: value.source, flags: value.flags }),
    unwrap: (value) => new RegExp(value.pattern, value.flags),
  },
  Set: {
    match: (value) => value instanceof Set,
    wrap: (value) => [...value],
    create: () => new Set(),
    fill: (target: Set<any>, value: any[]) => {
      for (const item of value) {
        target.add(item);
      }
    },
  },
  Map: {
    match: (value) => value instanceof Map,
    wrap: (value) => [...value],
    create: () => new Map(),
    fill: (target: Map<any, any>, value: [any, any][]) => {
      for (const [key, item] of value) {
        target.set(key, item);
      }
    },
  },
  Date: {
    match: (value) => value instanceof Date,
    wrap: (value) => value.toISOString(),
    unwrap: (value) => new Date(value),
  },
  URL: {
    match: (value) => value instanceof URL,
    wrap: (value) => value.href,
    unwrap: (value) => new URL(value),
  },
};

/** Path from the root of a wrapped structure: object keys / array indices. */
export type RefPath = Array<string | number>;

function pathKey(path: RefPath): string {
  return JSON.stringify(path);
}

/**
 * Recursively wrap special JS types into JSON-safe `{ $type, value }` objects.
 * After wrapping, the result can be passed to `JSON.stringify` directly.
 *
 * The result never aliases the input: every plain object and array is rebuilt,
 * every special type becomes a new `{ $type, value }`, and a value no handler
 * claims is copied — so a caller can hand out the result without a second deep
 * copy of its own.
 *
 * Repeated and circular references are replaced by `{ $ref: [...] }` pointing
 * at the first occurrence's path in the wrapped structure, keeping the output
 * acyclic and JSON-serializable.
 */
export function wrap(data: any): any {
  const seen = new WeakMap<object, RefPath>();

  function _wrap(value: any, path: RefPath): any {
    // Check circular references for objects/arrays BEFORE any handler processing
    if (value !== null && typeof value === "object") {
      const previousPath = seen.get(value);
      if (previousPath !== undefined) {
        return { $ref: [...previousPath] };
      }
    }

    // Primitives that can never match any handler — return as-is.
    if (value === null || ["string", "boolean", "symbol"].includes(typeof value)) {
      return value;
    }

    if (Array.isArray(value)) {
      const result: any[] = [];
      seen.set(value, path);
      for (let i = 0; i < value.length; i++) {
        result[i] = _wrap(value[i], [...path, i]);
      }
      return result;
    }

    if (typeof value === "object") {
      const proto = Object.getPrototypeOf(value);
      if (proto === Object.prototype || proto === null) {
        const result: Record<string, any> = {};
        seen.set(value, path);
        for (const key of Object.keys(value)) {
          if (!isDangerousKey(key)) {
            const escapedKey = escapeKey(key);
            result[escapedKey] = _wrap(value[key], [...path, escapedKey]);
          }
        }
        return result;
      }
    }

    for (const [name, handler] of Object.entries(handlers)) {
      if (handler.match(value)) {
        const result: Record<string, any> = { $type: name };
        if (typeof value === "object") {
          seen.set(value, path);
        }
        result.value = _wrap(handler.wrap(value), [...path, "value"]);
        return result;
      }
    }

    // An instance of a class no handler claims: rebuild its own enumerable
    // properties as a plain object, so its nested values are wrapped and kept
    // isolated from the input.
    if (typeof value === "object") {
      const result: Record<string, any> = {};
      seen.set(value, path);
      for (const key of Object.keys(value)) {
        if (!isDangerousKey(key)) {
          const escapedKey = escapeKey(key);
          result[escapedKey] = _wrap((value as Record<string, any>)[key], [...path, escapedKey]);
        }
      }
      return result;
    }

    return value;
  }

  return _wrap(data, []);
}

/**
 * Recursively unwrap `{ $type, value }` objects back into native JS types and
 * resolve `{ $ref: [...] }` paths. Feed it the result of `JSON.parse` on a
 * wrapped structure (or `wrap` directly).
 */
export function unwrap(data: any): any {
  const seen = new WeakMap<object, any>();
  const resolved = new Map<string, any>();

  function _unwrap(value: any, path: RefPath): any {
    if (value === null || typeof value !== "object") {
      return value;
    }

    if (seen.has(value)) {
      return seen.get(value);
    }

    if (Array.isArray(value)) {
      const result: any[] = [];
      seen.set(value, result);
      resolved.set(pathKey(path), result);
      for (let i = 0; i < value.length; i++) {
        result[i] = _unwrap(value[i], [...path, i]);
      }
      return result;
    }

    if (
      hasOwn(value, "$ref") &&
      Array.isArray(value.$ref) &&
      Object.keys(value).length === 1 &&
      value.$ref.every((segment: unknown) => typeof segment === "string" || typeof segment === "number")
    ) {
      const key = pathKey(value.$ref as RefPath);
      if (!resolved.has(key)) {
        throw new Error(`Unresolved reference: ${key}`);
      }
      return resolved.get(key);
    }

    if (typeof value.$type === "string" && "value" in value) {
      const handler = hasOwn(handlers, value.$type) ? handlers[value.$type] : undefined;
      if (handler) {
        if ("create" in handler) {
          // Register the container before its entries so cycles through it resolve.
          const result = handler.create();
          seen.set(value, result);
          resolved.set(pathKey(path), result);
          handler.fill(result, _unwrap(value.value, [...path, "value"]));
          return result;
        }

        const result = handler.unwrap(_unwrap(value.value, [...path, "value"]));
        seen.set(value, result);
        resolved.set(pathKey(path), result);
        return result;
      }
    }

    const result: Record<string, any> = {};
    seen.set(value, result);
    resolved.set(pathKey(path), result);
    for (const key of Object.keys(value)) {
      if (!isDangerousKey(key)) {
        result[unescapeKey(key)] = _unwrap(value[key], [...path, key]);
      }
    }
    return result;
  }

  return _unwrap(data, []);
}
