import { describe, it, expect } from "vitest";
import { LayeredScopeView } from "../src/core/session.js";
import type { Scope } from "../src/core/definitions.js";

function makeView(assets?: Scope) {
  const root = { name: "root", items: [1, 2, 3] };
  const leaf = { local: "leaf" };
  return { view: new LayeredScopeView(["a"], [root, leaf], assets), root, leaf };
}

describe("LayeredScopeView context", () => {
  it("cascades reads and writes to the nearest owning layer", () => {
    const { view, root, leaf } = makeView();
    const context = view.context();

    expect(context.name).toBe("root");
    expect(context.local).toBe("leaf");
    expect(context.missing).toBeUndefined();

    context.name = "changed";
    context.fresh = 42;

    expect(root.name).toBe("changed");
    expect(leaf).toEqual({ local: "leaf", fresh: 42 });
  });

  it("answers prototype members, so the context can be compared and stringified", () => {
    const { view } = makeView();
    const context = view.context();

    // Handlebars compares a block's context with the root one (`wrapProgram`)
    // and stringifies the context; both throw on a proxy that only ever
    // answers with scope values.
    expect(1 != context).toBe(true);
    expect(String(context)).toBe("[object Object]");
    expect(`${context}`).toBe("[object Object]");
    expect(context.toString).toBe(Object.prototype.toString);

    // Reachable through the prototype, but never an own property.
    expect("toString" in context).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(context, "toString")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(context, "name")).toBe(true);
  });

  it("keeps scope values ahead of assets and never writes to them", () => {
    const assets = { bg: "asset-bg", name: "asset-name" };
    const { view, leaf } = makeView(assets);
    const context = view.context();

    expect(context.bg).toBe("asset-bg");
    expect(context.name).toBe("root");
    expect(Object.keys(context)).toEqual(["bg", "name", "items", "local"]);

    // A write shadows the asset in the leaf layer; deleting it uncovers the asset again.
    context.bg = "written";
    expect(context.bg).toBe("written");
    expect(leaf.bg).toBe("written");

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
    expect(() => delete (readOnly as Scope).local).toThrow(/cannot delete from the render scope/);
    expect(() => Object.defineProperty(readOnly, "extra", { value: 1 })).toThrow(
      /cannot define a property on the render scope/,
    );
    expect(() => Object.freeze(readOnly)).toThrow(/cannot seal or freeze the render scope/);

    expect(root.name).toBe("changed");
  });
});
