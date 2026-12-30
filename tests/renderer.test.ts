import { describe, it, expect, vi } from "vitest";
import { renderTemplate } from "../src/core/renderer.js";
import { compileTemplate } from "../src/core/compiler.js";
import type { RenderOptions } from "../src/core/renderer.js";
import type { HelperFn, HelperParam, RenderAdapter } from "../src/core/adapter.js";
import type { Scope } from "../src/core/definitions.js";
import { LayeredScopeView } from "../src/core/session.js";

const plainAdapter: RenderAdapter = {
  format: "markdown",
  controls: {
    input: (field) => `[in ${field.name}:${field.type}:${String(field.value)}]`,
    nav: (choice) => `[to ${String(choice.target)}:${choice.text}]`,
    linebreak: (count) => "\n".repeat(count),
  },
};

/** Precompiles `template` for the format the options render with, then renders it. */
function render(template: string, scope: Scope, options: RenderOptions = {}) {
  const { adapter } = options;
  const format = typeof adapter === "object" ? adapter.format : (adapter ?? "markdown");
  return renderTemplate(compileTemplate(template, format), scope, options);
}

describe("renderTemplate built-in controls", () => {
  it("collects inputs and navs and renders them through the adapter", () => {
    const result = render(
      `{{input "number" age=18}}{{input "boolean" brave=true}}{{#nav "t"}}go{{/nav}}{{#nav null}}end{{/nav}}`,
      {},
      { adapter: plainAdapter },
    );

    expect(result.inputs).toEqual([
      { name: "age", type: "number", value: 18 },
      { name: "brave", type: "boolean", value: true },
    ]);
    expect(result.navs).toEqual([
      { target: "t", text: "go" },
      { target: null, text: "end" },
    ]);
    expect(result.text).toBe("[in age:number:18][in brave:boolean:true][to t:go][to null:end]");
  });

  it("defaults the input type to string and the linebreak count to one", () => {
    const result = render(`{{input name="x"}}{{linebreak}}`, {}, { adapter: plainAdapter });

    expect(result.inputs).toEqual([{ name: "name", type: "string", value: "x" }]);
    expect(result.text).toBe("[in name:string:x]\n");
  });

  it("marks an input declared with a colon prefix as local to the current layer", () => {
    const result = render(`{{input "number" :age=18}}`, {}, { adapter: plainAdapter });

    expect(result.inputs).toEqual([{ name: "age", type: "number", value: 18, local: true }]);
    expect(result.text).toBe("[in age:number:18]");
  });

  it("ends the story only for an explicit null target", () => {
    const result = render(`{{#nav}}go{{/nav}}{{#nav null}}end{{/nav}}`, {}, { adapter: plainAdapter });

    expect(result.navs).toEqual([
      { target: "", text: "go" },
      { target: null, text: "end" },
    ]);
  });

  it("submits the end of the story as a field of its own", () => {
    const text = render('{{#nav null}}end{{/nav}}{{#nav "a"}}go{{/nav}}', {}, { adapter: "html" }).text;

    expect(text).toContain('<button name="@end" type="submit">end</button>');
    expect(text).toContain('<button name="@target" type="submit" value="a">go</button>');
  });

  it("ignores an input without a name", () => {
    const result = render(`{{input "string"}}`, {}, { adapter: plainAdapter });

    expect(result.inputs).toEqual([]);
    expect(result.text).toBe("");
  });
});

describe("renderTemplate set helper", () => {
  it("writes each hash entry into the scope and lets later expressions see it", () => {
    const scope: Scope = { n: 1 };

    const result = render(`{{set n=2 fresh="x"}}{{n}}|{{fresh}}`, scope, { adapter: plainAdapter });

    expect(result.text).toBe("2|x");
    expect(scope).toEqual({ n: 2, fresh: "x" });
  });

  it("updates a local owner and creates an unprefixed key at the root", () => {
    const root = { n: 1 };
    const leaf = { n: 0 };
    const view = new LayeredScopeView(["a"], [root, leaf]);

    renderTemplate(compileTemplate(`{{set n=2 fresh=3}}`, "markdown"), view, { adapter: plainAdapter });

    expect(root).toEqual({ n: 1, fresh: 3 });
    expect(leaf).toEqual({ n: 2 });
  });

  it("writes to the section scope even inside a block", () => {
    const scope: Scope = { items: [1, 2] };

    const result = render(`{{#each items}}{{set last=this}}{{/each}}{{last}}`, scope, { adapter: plainAdapter });

    expect(result.text).toBe("2");
    expect(scope.last).toBe(2);
  });

  it("renders nothing", () => {
    const result = render(`a{{set n=2}}b`, {}, { adapter: plainAdapter });

    expect(result.text).toBe("ab");
  });

  it("resolves local and plain keys independently in the same set tag", () => {
    const root = { n: 1 };
    const leaf = {};
    const view = new LayeredScopeView(["a"], [root, leaf]);

    const result = renderTemplate(compileTemplate(`{{set :n=2 fresh=3}}{{n}}|{{fresh}}`, "markdown"), view, {
      adapter: plainAdapter,
    });

    expect(result.text).toBe("2|3");
    expect(root).toEqual({ n: 1, fresh: 3 });
    expect(leaf).toEqual({ n: 2 });
  });

  it("renders nothing for a colon-prefixed key", () => {
    const result = render(`a{{set :n=2}}b`, {}, { adapter: plainAdapter });

    expect(result.text).toBe("ab");
  });

  it("lets the expressions and the helpers that follow read a colon-prefixed value", () => {
    const root = { n: 1 };
    const leaf = {};
    const view = new LayeredScopeView(["a"], [root, leaf]);
    const helpers: Record<string, HelperFn> = {
      probe: (p) => String(p.scope.n),
    };

    const result = renderTemplate(compileTemplate(`{{set :n=2}}{{n}}|{{probe}}`, "markdown"), view, {
      adapter: plainAdapter,
      helpers,
    });

    expect(result.text).toBe("2|2");
    expect(root).toEqual({ n: 1 });
  });

  it("writes a colon-prefixed key to the leaf layer even inside a block", () => {
    const root = { items: [1, 2] };
    const leaf = {};
    const view = new LayeredScopeView(["a"], [root, leaf]);
    const template = compileTemplate(`{{#each items}}{{set :last=this}}{{/each}}{{last}}`, "markdown");

    // A block changes the context Handlebars renders against, not the view.
    const result = renderTemplate(template, view, { adapter: plainAdapter });

    expect(result.text).toBe("2");
    expect(root).toEqual({ items: [1, 2] });
    expect(leaf).toEqual({ last: 2 });
  });
});

describe("renderTemplate eval helper", () => {
  it("computes a JavaScript expression out of the scope and writes it through set", () => {
    const scope: Scope = { a: 1, b: 2 };

    const result = render(`{{set total=(eval "a + b")}}{{total}}`, scope, { adapter: plainAdapter });

    expect(result.text).toBe("3");
    expect(scope.total).toBe(3);
  });

  it("evaluates template literals", () => {
    const result = render('{{set d=(eval "`${a} + ${b} = ${a + b}`")}}{{d}}', { a: 1, b: 2 });

    expect(result.text).toBe("1 + 2 = 3");
  });

  it("reads assets underneath the scope", () => {
    const result = render(`{{set c=(eval "a + bg")}}|{{c}}`, { a: 1 }, { assets: { bg: 2 } });

    expect(result.text).toBe("|3");
  });

  it("renders the value when called on its own", () => {
    expect(render(`{{eval "a + b"}}`, { a: 1, b: 2 }).text).toBe("3");
  });

  it("sees what an earlier set tag wrote, but not what its own tag writes", () => {
    // Handlebars resolves every argument of a call before the helper runs.
    expect(render(`{{set a=1}}{{set b=(eval "a + 1")}}{{b}}`, {}).text).toBe("2");
    expect(render(`{{set a=1 b=(eval "typeof a")}}|{{b}}`, {}).text).toBe("|undefined");
  });

  it("throws on an unknown name, as JavaScript does", () => {
    expect(() => render(`{{eval "nope + 1"}}`, {})).toThrow(ReferenceError);
  });

  it("refuses to write to the scope", () => {
    const scope: Scope = { a: 1 };

    expect(() => render(`{{eval "a = 2"}}`, scope)).toThrow(/cannot write to the render scope/);
    expect(scope).toEqual({ a: 1 });
  });

  it("takes exactly one string expression", () => {
    expect(() => render(`{{eval}}`, {})).toThrow(/takes one string expression/);
    expect(() => render(`{{eval "a" "b"}}`, {})).toThrow(/takes one string expression/);
    expect(() => render(`{{eval a}}`, { a: 1 })).toThrow(/takes one string expression/);
  });
});

describe("renderTemplate custom helpers", () => {
  it("passes resolved args, hash options and rendered block content", () => {
    const seen: HelperParam[] = [];
    const helpers: Record<string, HelperFn> = {
      probe(param) {
        seen.push(param);
        return "";
      },
    };

    render(`{{probe "a" gold=gold}}{{#probe}}inner {{name}}{{/probe}}`, { name: "N", gold: 3 }, { helpers });

    expect(seen[0].args).toEqual(["a"]);
    expect(seen[0].options).toEqual({ gold: 3 });
    expect(seen[0].children).toBeUndefined();
    expect(seen[1].args).toEqual([]);
    expect(seen[1].options).toEqual({});
    expect(seen[1].children?.()).toBe("inner N");
  });

  it("renders a branch only when the helper calls it", () => {
    const order: string[] = [];
    const helpers: Record<string, HelperFn> = {
      outer: (param) => (order.push("outer"), param.otherwise?.() ?? ""),
      inner: () => (order.push("inner"), "IN"),
      other: () => (order.push("other"), "OTHER"),
    };

    const result = render(`{{#outer}}.{{inner}}{{else}}.{{other}}{{/outer}}`, {}, { helpers });

    expect(order).toEqual(["outer", "other"]);
    expect(result.text).toBe(".OTHER");
  });

  it("leaves an uncalled branch out of the collected inputs and navs", () => {
    const helpers: Record<string, HelperFn> = {
      outer: (param) => param.children?.() ?? "",
    };

    const result = render(
      `{{#outer}}{{#nav "t"}}go{{/nav}}{{else}}{{#nav "u"}}skip{{/nav}}{{/outer}}`,
      {},
      { helpers },
    );

    expect(result.navs).toEqual([{ target: "t", text: "go" }]);
  });

  it("renders a branch at most once", () => {
    let calls = 0;
    const helpers: Record<string, HelperFn> = {
      outer: (param) => {
        param.children?.();
        param.children?.();
        return "";
      },
      inner: () => (calls++, ""),
    };

    render(`{{#outer}}.{{inner}}{{/outer}}`, {}, { helpers });

    expect(calls).toBe(1);
  });

  it("hands block helpers a branch whose body is a single helper", () => {
    const helpers: Record<string, HelperFn> = {
      outer: (param) => param.children?.() ?? "",
      inner: () => "inner",
    };

    expect(render(`{{#outer}}{{inner}}{{/outer}}`, {}, { helpers }).text).toBe("inner");
  });

  it("exposes the section scope, the format and an escaping function", () => {
    let param: HelperParam | undefined;
    const helpers: Record<string, HelperFn> = {
      probe(p) {
        param = p;
        return "";
      },
    };

    render(`{{probe}}`, { name: "N" }, { adapter: "html", helpers });

    expect(param?.format).toBe("html");
    expect(param?.scope).toEqual({ name: "N" });
    expect(param?.escape("<b>")).toBe("&lt;b&gt;");
  });

  it("binds the section scope as `this` and passes env as the second argument", () => {
    const env = { player: "host" };
    let self: unknown;
    let param: HelperParam | undefined;
    let seenEnv: unknown;
    const helpers: Record<string, HelperFn> = {
      probe(p, e) {
        self = this;
        param = p;
        seenEnv = e;
        return "";
      },
    };

    render(`{{probe}}`, { name: "N" }, { helpers, env });

    expect(self).toBe(param?.scope);
    expect(seenEnv).toBe(env);
  });

  it("defaults env to an empty object", () => {
    let seenEnv: unknown;
    const helpers: Record<string, HelperFn> = {
      probe(_param, env) {
        seenEnv = env;
        return "";
      },
    };

    render(`{{probe}}`, {}, { helpers });

    expect(seenEnv).toEqual({});
  });

  it("escapes returned text by default and inserts it raw on request", () => {
    const helpers: Record<string, HelperFn> = {
      escaped: () => "<b>escaped</b>",
      raw: () => ({ text: "<b>raw</b>", raw: true }),
    };

    const result = render(`{{escaped}}{{raw}}`, {}, { adapter: "html", helpers });

    expect(result.text).toContain("&lt;b&gt;escaped&lt;/b&gt;");
    expect(result.text).toContain("<b>raw</b>");
  });

  it("collects navs and inputs contributed by a helper", () => {
    const helpers: Record<string, HelperFn> = {
      choice: ({ args: [target] }) => ({
        text: "",
        navs: [{ target: target as string, text: "jump" }],
        inputs: [{ name: "age", type: "number", value: 18 }],
      }),
    };

    const result = render(`{{choice "t"}}`, {}, { helpers });

    expect(result.navs).toEqual([{ target: "t", text: "jump" }]);
    expect(result.inputs).toEqual([{ name: "age", type: "number", value: 18 }]);
  });

  it("ignores and reports a call to a helper nobody registered", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = render(`a{{unknown "x" k=1}}b{{#unknown "x"}}{{#nav "t"}}go{{/nav}}{{/unknown}}c`, {}, {});

    expect(result.text).toBe("abc");
    expect(result.navs).toEqual([]);
    expect(result.inputs).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Unknown helper "unknown"'));
    warn.mockRestore();
  });

  it("ignores and reports an unknown variable", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(render("a{{missing}}b", {}).text).toBe("ab");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Unknown variable "missing"'));
    warn.mockRestore();
  });

  it("reports an unknown expression once per template, not once per render", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const template = compileTemplate(`a{{missing}}b{{unknown "x"}}c`, "markdown");

    renderTemplate(template, {});
    renderTemplate(template, {});
    renderTemplate(template, {});

    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Unknown variable "missing"'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Unknown helper "unknown"'));

    // Another template using the same names still reports them.
    renderTemplate(compileTemplate(`{{missing}}`, "markdown"), {});
    expect(warn).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });

  it("leaves an argument-less unknown block to Handlebars' own fallback", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(render("{{#unknown}}x{{/unknown}}", {}).text).toBe("");
    expect(render("{{#unknown}}x{{else}}y{{/unknown}}", {}).text).toBe("y");
    expect(render('{{#unknown}}{{#nav "t"}}go{{/nav}}{{/unknown}}', {}).navs).toEqual([]);
    warn.mockRestore();
  });

  it("sees a value a branch writes while the helper runs", () => {
    const helpers: Record<string, HelperFn> = {
      probe(p) {
        const before = p.scope.last;
        p.children?.();
        return `${String(before)}>${String(p.scope.last)}`;
      },
    };

    const result = render(`{{#probe}}{{set last=2}}{{/probe}}`, {}, { helpers });

    expect(result.text).toBe("undefined>2");
  });

  it("refuses writes to the render scope from a custom helper", () => {
    const helpers: Record<string, HelperFn> = {
      write(p) {
        (p.scope as Scope).name = "changed";
        return "";
      },
      remove(p) {
        delete (p.scope as Scope).name;
        return "";
      },
      freeze(p) {
        Object.freeze(p.scope);
        return "";
      },
    };
    const scope: Scope = { name: "N" };

    expect(() => render(`{{write}}`, scope, { helpers })).toThrow(/cannot write to the render scope/);
    expect(() => render(`{{remove}}`, scope, { helpers })).toThrow(/cannot delete from the render scope/);
    expect(() => render(`{{freeze}}`, scope, { helpers })).toThrow(/cannot seal or freeze the render scope/);
    expect(scope).toEqual({ name: "N" });
  });

  it("rejects custom helpers that shadow a built-in or dangerous name", () => {
    for (const name of ["set", "eval", "input", "nav", "linebreak", "__proto__", "constructor", "prototype"]) {
      expect(() => render(`x`, {}, { helpers: { [name]: () => "" } })).toThrow(/reserved/);
    }
  });
});

describe("renderTemplate root context", () => {
  it("stringifies and compares the context like any other object", () => {
    // The root context is a proxy over the scope; Handlebars compares a
    // block's context with it and stringifies it, which would throw on a
    // proxy that only answered with scope values.
    expect(render("{{this}}", { name: "N" }).text).toBe("[object Object]");
    expect(render("{{#each items}}{{this}}:{{../name}} {{/each}}", { items: [1, 2], name: "N" }).text).toBe("1:N 2:N ");
  });

  it("lists the scope keys and keeps prototype members out of reach", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(render("{{#each this}}{{@key}} {{/each}}", { a: 1, b: 2 }).text).toBe("a b ");
    expect(render("{{toString}}{{constructor}}", {}).text).toBe("");

    warn.mockRestore();
  });

  it("reads assets underneath the scope and lets scope values shadow them", () => {
    const result = render("{{bg}}|{{name}}", { name: "scope" }, { assets: { bg: "asset", name: "asset" } });

    expect(result.text).toBe("asset|scope");
  });

  it("hands helpers a live read-only view of the render context", () => {
    let param: HelperParam | undefined;
    const helpers: Record<string, HelperFn> = {
      probe(p) {
        param = p;
        return "";
      },
    };

    const result = render(`{{set fresh="x"}}{{probe}}{{bg}}`, { name: "N" }, { helpers, assets: { bg: "asset" } });

    // Helpers read what the render has written so far, assets included — the
    // very context the template itself renders against.
    expect(result.text).toBe("asset");
    expect(param?.scope).toEqual({ bg: "asset", name: "N", fresh: "x" });
    expect(param?.scope.bg).toBe("asset");
  });
});

describe("renderTemplate formats", () => {
  it("renders markdown templates verbatim and html templates escaped", () => {
    expect(render("{{value}}", { value: "<b>" }).text).toBe("<b>");
    expect(render("{{value}}", { value: "<b>" }, { adapter: "html" }).text).toContain("&lt;b&gt;");
  });

  it("rejects a template precompiled for another format", () => {
    const template = compileTemplate("{{value}}", "markdown");
    expect(() => renderTemplate(template, {}, { adapter: "html" })).toThrow(/precompiled for "markdown"/);
  });

  it("does not serve a stale delegate when a precompiled template is mutated", () => {
    const template = compileTemplate("{{value}}", "html");
    expect(renderTemplate(template, { value: "<b>" }, { adapter: "html" }).text).toContain("&lt;b&gt;");

    Object.assign(template, compileTemplate("{{value}}", "markdown"));
    expect(renderTemplate(template, { value: "<b>" }, { adapter: "markdown" }).text).toBe("<b>");
  });
});

describe("renderTemplate link safety", () => {
  const link = (url: string) => render("[t]({{url}})", { url }, { adapter: "html" }).text;

  it("drops targets markdown-it would have refused", () => {
    expect(link("javascript:alert(1)")).toBe("<p><a>t</a></p>\n");
    expect(link("vbscript:x")).toBe("<p><a>t</a></p>\n");
    expect(link("data:text/html,<script>alert(1)</script>")).toBe("<p><a>t</a></p>\n");
  });

  it("keeps ordinary and image data targets", () => {
    expect(link("https://e.com/a?b=1")).toContain('href="https://e.com/a');
    expect(link("data:image/png;base64,AAA")).toContain('href="data:image/png;base64,AAA"');
  });
});

// Markdown is rendered at parse time, before Handlebars — these lock in what
// that order does and does not guarantee.
describe("markdown is rendered before handlebars", () => {
  const html = { adapter: "html" } as const;

  it("renders the template's own markdown to HTML", () => {
    const { text } = render("# Title\n\nSome **bold** text.", {}, html);

    expect(text).toContain("<h1>Title</h1>");
    expect(text).toContain("<strong>bold</strong>");
  });

  it("keeps markdown syntax in interpolated values literal", () => {
    const { text } = render("{{value}}", { value: "**not bold**" }, html);

    expect(text).toContain("**not bold**");
    expect(text).not.toContain("<strong>");
  });

  it("keeps markdown syntax returned by a helper literal", () => {
    const helpers: Record<string, HelperFn> = {
      md: () => ({ text: "**raw**", raw: true }),
      escaped: () => "**escaped**",
    };

    const { text } = render("{{md}}{{escaped}}", {}, { ...html, helpers });

    expect(text).toContain("**raw**");
    expect(text).toContain("**escaped**");
    expect(text).not.toContain("<strong>");
  });

  it("hands block helpers already-rendered HTML as their children", () => {
    let children: string | undefined;
    const helpers: Record<string, HelperFn> = {
      probe: ({ children: inner }) => {
        children = inner?.();
        return "";
      },
    };

    render("{{#probe}}**bold**{{/probe}}", {}, { ...html, helpers });

    expect(children).toBe("<strong>bold</strong>");
  });

  it("keeps string arguments intact through markdown rendering", () => {
    const result = render('{{#nav "a.b"}}go{{/nav}}', {}, html);

    expect(result.navs).toEqual([{ target: "a.b", text: "go" }]);
  });

  it("keeps a string argument containing a closing brace intact", () => {
    let args: unknown[] = [];
    const helpers: Record<string, HelperFn> = {
      probe: (param) => {
        args = param.args;
        return "";
      },
    };

    render('{{probe "a}}b"}}', {}, { ...html, helpers });

    expect(args).toEqual(["a}}b"]);
  });

  it("keeps block tags that wrap block-level markdown, leaving no empty paragraph", () => {
    const { text } = render("{{#if show}}\n\n- a\n- b\n\n{{/if}}", { show: true }, html);

    expect(text).toContain("<ul>");
    expect(text).toContain("<li>a</li>");
    expect(text).not.toContain("<p></p>");
  });

  it("drops the whole block when its condition is false", () => {
    const { text } = render("{{#if show}}\n\n- a\n\n{{/if}}", { show: false }, html);

    expect(text).not.toContain("<ul>");
    expect(text).not.toContain("<p></p>");
  });

  it("applies heading attributes from markdown-it-attrs", () => {
    expect(render("# Title {#tid}", {}, html).text).toContain('<h1 id="tid">');
  });

  it("keeps triple-stash raw and comments out of the output", () => {
    const { text } = render("{{{value}}}{{!-- }} --}}tail", { value: "<b>x</b>" }, html);

    expect(text).toContain("<b>x</b>");
    expect(text).toContain("tail");
    expect(text).not.toContain("--}}");
  });

  it("leaves markdown templates as markdown", () => {
    expect(render("**bold** {{value}}", { value: "**x**" }).text).toBe("**bold** **x**");
  });
});
