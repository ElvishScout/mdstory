import { describe, it, expect } from "vitest";
import { LayeredScopeView } from "../src/core/session.js";
import type { Scope } from "../src/core/definitions.js";

function makeView(assets?: Scope) {
  const root: Scope = { name: "root", items: [1, 2, 3] };
  const leaf: Scope = { local: "leaf" };
  return { view: new LayeredScopeView(["a"], [root, leaf], assets), root, leaf };
}

describe("LayeredScopeView context", () => {
  it("updates existing owners and creates new context keys at the root", () => {
    const { view, root, leaf } = makeView();
    const context = view.context();

    expect(context.name).toBe("root");
    expect(context.local).toBe("leaf");
    expect(context.missing).toBeUndefined();

    context.name = "changed";
    context.local = "updated";
    context.fresh = 42;

    expect(root.name).toBe("changed");
    expect(root.fresh).toBe(42);
    expect(leaf).toEqual({ local: "updated" });
  });

  it("answers prototype members, so the context can be compared and stringified", () => {
    const { view } = makeView();
    const context = view.context();

    // Handlebars compares a block's context with the root one (`wrapProgram`)
    // and stringifies the context; both throw on a proxy that only ever
    // answers with scope values.
    expect(1 != (context as unknown)).toBe(true);
    expect(String(context)).toBe("[object Object]");
    expect(context.toString).toBe(Object.prototype.toString);

    // Reachable through the prototype, but never an own property.
    expect("toString" in context).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(context, "toString")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(context, "name")).toBe(true);
  });

  it("keeps scope values ahead of assets and never writes to them", () => {
    const assets = { bg: "asset-bg", name: "asset-name" };
    const { view, root, leaf } = makeView(assets);
    const context = view.context();

    expect(context.bg).toBe("asset-bg");
    expect(context.name).toBe("root");
    expect(Object.keys(context)).toEqual(["bg", "name", "items", "local"]);

    // An asset is a read fallback. Assigning its name creates a root variable.
    context.bg = "written";
    expect(context.bg).toBe("written");
    expect(root.bg).toBe("written");

    delete context.bg;
    expect(context.bg).toBe("asset-bg");

    expect(assets).toEqual({ bg: "asset-bg", name: "asset-name" });
    expect(leaf).toEqual({ local: "leaf" });
  });

  it("builds each context once per view", () => {
    const { view } = makeView({ bg: "asset-bg" });

    expect(view.context()).toBe(view.context());
    expect(view.context(false)).toBe(view.context(false));
    expect(view.context()).not.toBe(view.context(false));
  });

  it("hands helpers a live read-only view of the context", () => {
    const { view, root } = makeView({ bg: "asset-bg" });
    const readOnly = view.context(false);

    expect(readOnly.name).toBe("root");
    expect(readOnly.bg).toBe("asset-bg");

    // Live: a write through the view shows up in the read-only view.
    view.set("name", "changed");
    expect(readOnly.name).toBe("changed");

    expect(() => ((readOnly as Scope).name = "x")).toThrow(/cannot write to the render scope/);
    // The refusal points at every built-in helper that does write the scope.
    expect(() => ((readOnly as Scope).name = "x")).toThrow(/\{\{set\}\}/);
    expect(() => delete (readOnly as Scope).local).toThrow(/cannot delete from the render scope/);
    expect(() => Object.defineProperty(readOnly, "extra", { value: 1 })).toThrow(
      /cannot define a property on the render scope/,
    );
    expect(() => Object.freeze(readOnly)).toThrow(/cannot seal or freeze the render scope/);

    expect(root.name).toBe("changed");
  });
});

describe("LayeredScopeView access methods", () => {
  it("exposes live root and local layers independently of cascading reads", () => {
    const { view, root, leaf } = makeView();
    expect(view.root).toBe(root);
    expect(view.local).toBe(leaf);
    expect(view.local.name).toBeUndefined();

    view.local.name = "shadow";
    view.root.name = "updated";
    expect(view.get("name")).toBe("shadow");
    expect(view.values("name")).toEqual(["updated", "shadow"]);
    view.delete("name", false);
    expect(view.get("name")).toBe("updated");
    expect(view.values("name")).toEqual(["updated"]);
  });

  it("uses a single layer for root and local in the root section", () => {
    const view = new LayeredScopeView([], [{}]);
    expect(view.local).toBe(view.root);
    view.local.count = 1;
    expect(view.values("count")).toEqual([1]);
  });

  it("collects own values from root to local, skipping missing layers, prototypes and assets", () => {
    const root = { key: 0 };
    const inherited = Object.create({ key: "inherited" });
    const layers = [root, {}, inherited, { key: undefined }, { key: null }, { key: 0 }];
    const view = new LayeredScopeView(["a", "b", "c", "d", "e"], layers, { key: "asset", bg: "image" });

    expect(view.values("key")).toStrictEqual([0, undefined, null, 0]);
    expect(view.values("bg")).toEqual([]);
    expect(view.values("missing")).toEqual([]);
    expect(view.values("toString")).toEqual([]);
  });

  it("respects an undefined owner, creates plain keys at the root and explicit locals at the leaf", () => {
    const root = { count: 10 };
    const parent = { count: undefined };
    const leaf = {};
    const view = new LayeredScopeView(["a", "b"], [root, parent, leaf]);

    view.set("count", 1);
    view.set("global", 2);
    view.set("local", 3, false);
    view.set("local", 4);

    expect(root).toEqual({ count: 10, global: 2 });
    expect(parent).toEqual({ count: 1 });
    expect(leaf).toEqual({ local: 4 });
  });

  it("cascades through the layers by default", () => {
    const { view, root, leaf } = makeView();

    expect(view.get("name")).toBe("root");
    expect(view.has("name")).toBe(true);

    view.set("name", "changed");
    expect(root.name).toBe("changed");

    view.delete("name");
    expect(root).not.toHaveProperty("name");
    expect(leaf).toEqual({ local: "leaf" });
  });

  it("reads the leaf layer only with deep: false", () => {
    const { view } = makeView();

    expect(view.get("name", false)).toBeUndefined();
    expect(view.has("name", false)).toBe(false);
    expect(view.get("local", false)).toBe("leaf");
    expect(view.has("local", false)).toBe(true);
  });

  it("writes the leaf layer only with deep: false", () => {
    const { view, root, leaf } = makeView();

    view.set("name", "leaf-name", false);
    expect(leaf.name).toBe("leaf-name");
    expect(root.name).toBe("root");

    // The leaf value shadows the outer owner for a cascading read too.
    expect(view.get("name", false)).toBe("leaf-name");
    expect(view.get("name")).toBe("leaf-name");
  });

  it("deletes from the leaf layer only with deep: false", () => {
    const { view, root, leaf } = makeView();

    // A key the leaf layer does not own is left where it is.
    view.delete("name", false);
    expect(root.name).toBe("root");

    // A key the leaf layer owns goes, uncovering the outer value again.
    view.set("name", "leaf-name", false);
    view.delete("name", false);
    expect(leaf).toEqual({ local: "leaf" });
    expect(view.get("name", false)).toBeUndefined();
    expect(view.get("name")).toBe("root");
  });

  it("ignores dangerous keys on writes and hides them in keys and flat snapshots", () => {
    const root: Scope = {};
    const view = new LayeredScopeView([], [root]);

    for (const key of ["__proto__", "constructor", "prototype"]) {
      view.set(key, { polluted: true });
      expect(view.has(key)).toBe(false);
      expect(view.get(key)).toBeUndefined();
    }
    expect(Object.keys(root)).toEqual([]);
    expect(Object.getPrototypeOf(root)).toBe(Object.prototype);
    expect(view.keys()).toEqual([]);
    expect(view.flat()).toEqual({});
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    // A restored or malformed layer may already own the key; reads and copies still filter it.
    const malformed = JSON.parse('{"__proto__":{"polluted":true},"constructor":"x","prototype":"y","safe":1}');
    const filtered = new LayeredScopeView([], [malformed]);
    for (const key of ["__proto__", "constructor", "prototype"]) {
      expect(filtered.values(key)).toEqual([]);
    }
    expect(filtered.keys()).toEqual(["safe"]);
    expect(filtered.flat()).toEqual({ safe: 1 });
    expect(filtered.get("safe")).toBe(1);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
