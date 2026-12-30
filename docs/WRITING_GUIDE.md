# MdStory Writing Guide

MdStory is an interactive fiction format built on Markdown and Handlebars. A story file is a Markdown document: headings form a Section tree, each Section's body is a Handlebars template, and each `<script>` block exports a section module whose hooks and helpers read and write variables.

## 1. Model

| Concept        | Definition                                                                                                                                   |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Section        | A node of the story tree. The file is the root Section; every heading (`#` … `######`) adds a child Section, nested by heading depth.        |
| Template       | The Markdown a Section renders: from its own heading line to its first child heading, or to the next heading of the same or shallower depth. |
| Scope layer    | The variables owned by one Section. The layers from the root to the current Section form a chain.                                            |
| Section module | The default export of a Section's `<script>` blocks: the `data`, `onEnter` and `onLeave` hooks plus optional `helpers`.                      |

Frontmatter, `<script>` and `<style>` lines are removed from every template, along with the attrs-only paragraph that names a Section (§2.2). A heading written for navigation alone (`## {#id}`) is left out of its own template; every other heading line remains in the template and renders as a heading.

Reaching a Section walks down from the root: each Section on the path is initialized and rendered in turn, and each may offer `{{#nav}}` choices that redirect the reader before deeper Sections are reached.

## 2. Document layout

### 2.1 Frontmatter

A YAML block at the top of a file sets metadata. Every field is optional:

```yaml
---
title: My Story
author:
  name: A. Writer
  email: writer@example.com
scope:
  name: Traveler
  flags: {}
assets:
  map: "https://example.com/map.png"
---
```

| Field    | Purpose                                  |
| -------- | ---------------------------------------- |
| `title`  | Story title.                             |
| `author` | Author: a name, or `{ name, email? }`.   |
| `scope`  | Initial variables of the root Section.   |
| `assets` | Named resources referenced by templates. |

Frontmatter blocks in included files merge into the same metadata; a later block overrides an earlier key.

### 2.2 Headings and ids

| Heading | Depth | Parent               |
| ------- | ----- | -------------------- |
| File    | root  | —                    |
| `#`     | 1     | root Section         |
| `##`    | 2     | nearest `#` Section  |
| `###`   | 3     | nearest `##` Section |
| `####`+ | 4–6   | and so on            |

A heading may carry an explicit id: `## Forest {#forest}`, written at the end of the heading line. Without one, the heading text is the id, Markdown markup included; a heading with neither text nor id receives a generated id (`id_0`, `id_1`, … in document order, skipping every id written in the document).

A heading outside blockquotes and lists opens a Section; a heading inside a blockquote or a list is ordinary content. A setext heading (a line of text over `===` or `---`) opens a Section as well.

A thematic break (`---`, `***`, `___`) opens a Section too. It has no title, receives a generated id unless an attrs-only paragraph names it, and is always a leaf: the next heading or separator closes it. It sits one level below the Section it appears in, so it does not close that Section. A `---` directly under a line of text is a setext heading, not a separator. A raw `<hr/>` is ordinary content.

A Section whose heading has no explicit id — a separator Section, or a heading written without `{#id}` — can be named by an attrs-only paragraph that opens its body:

```markdown
---

{#bridge}

The old bridge.
```

That paragraph must be the first block of the body, with nothing but blank lines between it and the heading or separator. It gives the Section its id and is not part of the template. An attrs paragraph anywhere else, one that follows content, one without an id, and one under a Section that already has an explicit id are ordinary content: they render as an empty paragraph and do not name a Section.

- An id containing `.` fails the parse, so a title containing `.` needs an explicit id.
- Two siblings with the same id fail the parse; the same id under different parents is allowed. Since the id defaults to the title, two sibling headings with the same text need explicit ids.
- Give every Section that is a navigation target an explicit id, so renaming its heading keeps navigation working.
- Use short, stable, ASCII ids.

### 2.3 Script and style blocks

`<script>` and `<style>` are standalone blocks without attributes. Each belongs to the Section whose template range contains it. A block with attributes is not recognized and stays in the template as content.

A `<script>` block is an ES module whose default export is the section module:

```markdown
## Dungeon {#dungeon}

<script>
export default {
  data() {
    return { difficulty: 3 };
  },
  onEnter() {
    this.flags.entered = true;
  },
  onLeave({ target }) {
    if (target === "dungeon.exit") {
      this.flags.cleared = true;
    }
  },
};
</script>
```

Several `<script>` blocks in one Section are merged into one module: a later block overrides a hook of the same name, and their `helpers` maps are combined. Scripts load as standalone modules when the story is parsed, so they cannot import other files by relative path, and a script that fails to load fails the parse.

A section module may also export `helpers`: Handlebars helpers visible to the Section that declares them and to all its descendants.

```markdown
<script>
export default {
  helpers: {
    coins({ args: [amount] }) {
      return `${amount} gold coin${amount === 1 ? "" : "s"}`;
    },
  },
};
</script>
```

Helpers are scoped like variables: a Section sees its own helpers and those of its ancestors, and its own helper shadows an ancestor's helper of the same name. Ancestors and siblings do not see them. `set`, `eval`, `input`, `nav` and `linebreak` are reserved; a reserved name fails the parse. A story helper shadows a host helper of the same name.

A helper runs synchronously, called as `fn.call(scope, param, env)`; a promise it returns renders as nothing. `this` and `param.scope` are the same read-only view of the render context: reads resolve scope, then assets, at the moment the helper runs, so a value written earlier in the same render (§7.3) is visible, while writes, deletes and shape changes throw. `param` also carries `args`, `options`, `children`, `otherwise`, `format` and `escape`. `children` and `otherwise` render the block content and the `{{else}}` branch: nothing inside a branch runs until the helper calls it, each branch renders at most once, and a branch the helper never calls contributes no inputs and no navs. A helper returns a string, an object `{ text, raw?, navs?, inputs? }`, or nothing. `text` is escaped for the output format unless `raw` is `true`; `navs` and `inputs` reach the host and the session in every adapter.

## 3. Scope

### 3.1 Layers, reads and writes

A hook sees the render context as `this` and as the `scope` parameter: one object, the one the Section's template renders against. Reads walk up the scope layers and then fall back to the story's assets (§9.1).

| Operation                            | Key exists on the active path  | Key not owned by any layer    |
| ------------------------------------ | ------------------------------ | ----------------------------- |
| read `this.key`                      | nearest owning layer           | matching asset or `undefined` |
| `this.key = value`                   | writes to the nearest owner    | writes to the root layer      |
| `delete this.key`                    | deletes from the owning layer  | no effect                     |
| `{{set name=value}}`                 | writes to the nearest owner    | writes to the root layer      |
| `{{set :name=value}}`                | writes to the current layer    | writes to the current layer   |
| `{{input name=default}}` submission  | writes to the nearest owner    | writes to the root layer      |
| `{{input :name=default}}` submission | writes to the current layer    | writes to the current layer   |
| `data()` return value                | merged into the current layer  | merged into the current layer |

New variables are global to the current session by default. A key returned by `data()` or declared with `:name` shadows an ancestor key for the rest of the Section's stay. Ordinary writes in that Section and its descendants update the nearest declaration.

Nested objects are read through the chain before they are written: initialize an object such as a flag bag in the frontmatter `scope` or in an ancestor's `data()` before a descendant assigns a property to it.

```js
// the root scope holds flags: {}
this.flags.started = true; // updates flags in the root layer
this.hasKey = true; // creates hasKey in the root layer if no scope defines it
```

One variable name denotes one thing, in one naming style, across the whole story.

### 3.2 Reset on entry

The root layer comes from the frontmatter `scope`, is never cleared, and receives the root Section's `data()` return value on entry.

Every other Section's layer is cleared each time the Section is entered, before `data()` runs. Variables that must survive repeated entries belong in an ancestor layer.

### 3.3 Serialization

Saving a session stores the scope layers and the current position. Layer values are serialized to JSON: `Date`, `Map`, `Set`, `RegExp`, `BigInt`, `URL`, `undefined` and non-finite numbers are restored on load. Functions are stored by their source text (`toString()`) and restored with `new Function()`: closures, bound or native functions, and outer-scope references are not preserved. Symbols cannot be saved: JSON serialization drops them, so the saved session does not preserve them.

While a play loop is suspended waiting for a decision, `save()` stores the scope layers from before the current Section's template rendered. Loading re-renders that Section once from those layers, so render-time writes such as `{{set}}` are not applied twice. The live session keeps its post-render state.

## 4. Hooks

| Hook      | Parameters                 | Runs                                                 |
| --------- | -------------------------- | ---------------------------------------------------- |
| `data`    | `({ scope }, env)`         | on every entry, after the Section's layer is cleared |
| `onEnter` | `({ scope }, env)`         | on every entry, after `data()`                       |
| `onLeave` | `({ scope, target }, env)` | when the Section is left, including at story end     |

- `data()` returns the variables of the Section's own layer and reads ancestors through `this`; state changes belong in `onEnter()` and `onLeave()`.
- `onEnter()` applies the state changes of the current visit.
- `onLeave()` settles state for the Section being left. `target` is the resolved destination as a dot-separated path from the first heading below the root, or `null` when the story ends.
- Hooks may be `async`.
- A function or method shorthand can use `this`; an arrow function reads the context from the `scope` parameter.
- `env`, the second argument of every hook and every helper, holds host-provided objects shared by the whole play loop. The host supplies it on every play and it is not saved; story state goes into scope variables.

## 5. Navigation

### 5.1 The nav helper

```markdown
{{#nav "forest.path"}}Enter the forest{{/nav}}
{{#nav "path"}}Any Section whose path ends with path{{/nav}}
{{#nav null}}End the story{{/nav}}
```

### 5.2 Target resolution

A target is split on `.` into a sequence of ids. A Section matches when its path from the root ends with that sequence, so `"b"` matches `a.b` and `x.y.b`, while `"a.b"` matches `a.b` and not `x.a.b`.

The search starts at the current Section and widens one ancestor at a time: its own subtree, then its parent's, and so on up to the root. The nearest subtree holding a match decides the result; inside it the shallowest match wins, and the leftmost one in document order breaks a tie.

`null` ends the story. A target that matches nothing throws when the reader picks it.

### 5.3 Auto-advance

A rendered Section without `{{#nav}}` gives the reader no choice. Once its inputs are submitted, immediately when it has none, the engine moves to the next Section in depth-first order: the first child, otherwise the next sibling, otherwise the next Section after an ancestor. After the last Section the story ends.

### 5.4 Enter and leave order

Entering walks from the deepest Section shared with the current position down to the target, one Section per step. Each entered Section clears its own layer, runs `data()` and `onEnter()`, renders, and collects the reader's choice.

Leaving walks from the current Section up to the deepest Section shared with the target, firing `onLeave` in that order.

| Jump                         | Leave                     | Enter               |
| ---------------------------- | ------------------------- | ------------------- |
| `a.b.c` → `a.b.d`            | `a.b.c`                   | `a.b.d`             |
| `a.b.c` → `x.y.z`            | `a.b.c`, `a.b`, `a`       | `x`, `x.y`, `x.y.z` |
| `a.b.c` → `a.b.c` (re-enter) | `a.b.c`                   | `a.b.c`             |
| `a.b.c` → `null` (story end) | `a.b.c`, `a.b`, `a`, root | —                   |

## 6. Input

```markdown
{{input "string" name="Traveler"}}
{{input "number" age=18}}
{{input "boolean" brave=false}}
```

The positional argument is the type: `string` (the default), `number` or `boolean`. One `name=default` pair names the variable and its initial value; when a call has several pairs, the first pair is used and the rest are ignored. Prefix the name with `:` — `{{input "string" :name="Traveler"}}` — to write to the current Section's own layer instead.

Inputs are submitted when the reader leaves the Section and are written by the rule of §3.1. `onLeave` runs after that, so it reads the submitted values. A submitted string keeps its text, a number is parsed with `Number()` and becomes `null` when empty, and a boolean is `true` only when checked.

## 7. Template syntax

### 7.1 Interpolation

```markdown
Hello, {{name}}. You have {{gold}} gold coins.
```

HTML output escapes `{{value}}`; `{{{value}}}` inserts raw HTML. Reader input reaches the page through these variables, so raw insertion of a reader-provided value is a script-injection risk. Terminal output does not escape.

### 7.2 Conditionals and loops

```markdown
{{#if hasKey}}
The door opens.
{{else if hasLockpick}}
You pick the lock.
{{else}}
The door is locked tight.
{{/if}}

{{#each inventory}}
- {{this}}
{{/each}}
```

Templates use standard Handlebars: an undefined variable renders as empty and counts as falsy. An unknown variable or an unregistered helper renders as nothing and logs a warning to the console.

### 7.3 Built-in helpers

| Helper                         | Purpose                                              |
| ------------------------------ | ---------------------------------------------------- |
| `{{set name=value}}`           | writes scope variables, renders nothing              |
| `{{set :name=value}}`          | writes into the Section's own layer, renders nothing |
| `{{eval "expr"}}`              | evaluates a JavaScript expression, renders its value |
| `{{#nav target}}label{{/nav}}` | navigation choice                                    |
| `{{input type name=default}}`  | reader input field                                   |
| `{{linebreak N}}`              | `N` line breaks, one when `N` is omitted             |

```markdown
{{set total=(eval "a + b")}}
You have {{total}} gold coins.
```

`{{set}}` takes any number of `name=value` pairs and writes each one while the Section renders, by the rule of §3.1. Prefix a key with `:` to write to the current Section's own layer: an ancestor layer that owns the key keeps its value. The expressions that follow it, and the helpers that run later in the same render, read the new value.

`{{eval}}` takes one string and evaluates it as a JavaScript expression against the render context: every scope variable is in reach by name, with the assets underneath. The context is read-only, so an expression cannot assign to a scope variable, and an unknown name throws a `ReferenceError`. The value is the helper's value: `{{eval "a + b"}}` renders the sum and `{{set total=(eval "a + b")}}` writes it. Handlebars resolves every argument of a tag before its helper runs, so an expression reads the context as it was when its own tag started: a value written by an earlier `{{set}}` tag is visible, one written by the same tag is not. Split such a dependency into two tags: `{{set a=1}}{{set b=(eval "a + 1")}}`.

A host can register extra helpers. The page templates add `{{embed}}`; the visual-novel template also adds `{{#preset}}`, `{{stage}}`, `{{background}}`, `{{sprite}}`, `{{move}}`, `{{delete}}` and `{{wait}}`. A story declares its own helpers in a `<script>` block (§2.3).

### 7.4 Markdown

Rendered Markdown supports attribute syntax (`{.class}`, `{#id}`) and `==highlight==`, and passes inline HTML through.

## 8. Include

```markdown
!include("./chapters/intro.md")
!include("/shared/prologue.md")
!include("https://example.com/stories/ending.md")
```

An `!include` occupies a whole line and takes a quoted path. The path is resolved against the file or URL that contains it, and `http(s)` targets are fetched. A cycle throws.

Included text is spliced in before parsing, so heading levels in the included file determine nesting relative to the surrounding headings.

## 9. Assets and styles

### 9.1 Assets

```yaml
assets:
  map: "https://example.com/map.png"
  bgm: { url: "https://example.com/audio.mp3", mime: "audio/mpeg" }
  bg: { url: "./img/bg.png", embed: true }
```

A plain string infers its MIME type from the file extension. Asset URLs follow the same rules as `!include` targets. URLs with a scheme such as `https:` or `data:` keep that scheme. Relative and root-relative paths resolve against the file that declares them.

Set `embed: true` to read the resource during parsing and store a Base64 data URL in `bg.url`. The parser uses the explicit `mime`, then the response's `Content-Type`, then the file extension, falling back to `application/octet-stream`. If the resource cannot be read, parsing fails. Omit `embed` or set it to `false` to keep the resolved URL without loading the resource. The parser discards `embed` in both cases.

Templates read `{{map.url}}` and `{{map.mime}}`. Hooks and helpers read them through the same context. A scope variable of the same name shadows an asset, and a write to an asset's name lands in the scope.

### 9.2 Styles

```html
<style>
  .clue {
    color: #ffd700;
  }
</style>
```

The default HTML page applies the `<style>` blocks of every Section to the whole page, so class names are unique across the story. Terminal play ignores styles.

## 10. Minimal story

```markdown
---
title: Example Story
scope:
  name: Traveler
  flags: {}
---

# Example Story

<script>
export default {
  data() {
    return { gold: 10 };
  },
};
</script>

## Chapter One {#chapter1}

<script>
export default {
  onEnter() {
    this.flags.lastChapter = "chapter1";
  },
};
</script>

### Start {#start}

<script>
export default {
  data() {
    return {
      greeting: this.gold >= 10 ? "You look well prepared." : "You need more resources.",
    };
  },
  onLeave({ target }) {
    this.flags.lastTarget = target;
  },
};
</script>

Hello, {{name}}. {{greeting}}

{{#nav null}}The End{{/nav}}
```
