import { describe, it, expect } from "vitest";
import { ScopeView } from "../src/core/session.js";
import type { Scope } from "../src/core/definitions.js";

function makeView() {
  const root = { name: "root", items: [1, 2, 3] };
  const leaf = { local: "leaf" };
  return { view: new ScopeView(["a"], [root, leaf]), root, leaf };
}

describe("ScopeView proxies", () => {
  it("cascades reads and writes to the nearest owning layer", () => {
    const { view, root, leaf } = makeView();
    const proxy = view.proxy();

    expect(proxy.name).toBe("root");
    expect(proxy.local).toBe("leaf");
    expect(proxy.missing).toBeUndefined();

    proxy.name = "changed";
    proxy.fresh = 42;

    expect(root.name).toBe("changed");
    expect(leaf).toEqual({ local: "leaf", fresh: 42 });
  });

  it("answers prototype members, so the proxy can be compared and stringified", () => {
    const { view } = makeView();
    const proxy = view.proxy();

    // Handlebars compares a block's context with the root one (`wrapProgram`)
    // and stringifies the context; both throw on a proxy that only ever
    // answers with scope values.
    expect(1 != proxy).toBe(true);
    expect(String(proxy)).toBe("[object Object]");
    expect(`${proxy}`).toBe("[object Object]");
    expect(proxy.toString).toBe(Object.prototype.toString);

    // Reachable through the prototype, but never an own property.
    expect("toString" in proxy).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(proxy, "toString")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(proxy, "name")).toBe(true);
  });

  it("keeps scope values ahead of assets and never writes to them", () => {
    const { view, leaf } = makeView();
    const assets = { bg: "asset-bg", name: "asset-name" };
    const context = view.context(assets);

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

  it("reuses the hook proxy when there are no assets", () => {
    const { view } = makeView();

    expect(view.context()).toBe(view.proxy());
  });

  it("builds one context per view and assets object", () => {
    const { view } = makeView();
    const assets = { bg: "asset-bg" };

    expect(view.context(assets)).toBe(view.context(assets));
    expect(view.context(assets)).not.toBe(view.context());
    expect(view.context({ bg: "other" })).not.toBe(view.context(assets));
  });

  it("hands helpers a live read-only view of the context", () => {
    const { view, root } = makeView();
    const assets = { bg: "asset-bg" };
    const readOnly = view.readOnly(assets);

    expect(readOnly).toBe(view.readOnly(assets));
    expect(readOnly).not.toBe(view.context(assets));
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
