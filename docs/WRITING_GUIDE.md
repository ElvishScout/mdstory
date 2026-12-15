# MdStory Writing Guide

MdStory is an interactive fiction format. A story is a Markdown document: headings form a tree of Sections, the body of each Section is a Handlebars template, and `<script>` blocks export a section module — lifecycle hooks and helpers — that read and write variables.

## 1. Model

| Concept        | Definition                                                                                                                                                                   |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Section        | A node of the story tree. The file is the root Section; every heading (`#` … `######`) adds a child Section. Nesting follows heading depth relative to the previous heading. |
| Template       | The Markdown a Section renders: from its own heading line to its first child heading, or to the next heading of the same or shallower depth.                                 |
| Scope layer    | The variables owned by one Section. The layers from the root to the current Section form a chain.                                                                            |
| Section module | The default export of a Section's `<script>` blocks: the `data`, `onEnter` and `onLeave` hooks plus optional `helpers`.                                                      |

`<script>`, `<style>` and frontmatter lines are removed from templates. A heading without text (`## {#id}`) is excluded from its own template.

Reaching a Section means walking down from the root: every Section on the path is initialized and rendered in turn, and each of them may offer `{{#nav}}` choices that redirect the reader before the deeper Sections are reached.

## 2. Document layout

### 2.1 Frontmatter

A YAML block at the top of a file sets metadata:

```yaml
---
title: My Story
author: A. Writer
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
| `author` | Author name.                             |
| `email`  | Author contact.                          |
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

A heading may carry an explicit id: `## Forest {#forest}`. Without one, the heading text becomes the id. A heading with neither text nor id receives a generated id.

- Ids must not contain `.`; a title containing `.` needs an explicit id.
- Two siblings with the same id fail the parse. The same id under different parents is allowed.
- Give every Section that is a navigation target an explicit id, so that renaming the heading does not break navigation.

A top-level thematic break (`---`, `***`, `___`) opens a Section too. It has no title, receives a generated id, and is always a leaf: the next heading or separator closes it. It sits one level below the Section it appears in, so it never closes that Section. A separator inside a blockquote or a list, and a raw `<hr/>`, are ordinary content.

### 2.3 Script and style blocks

`<script>` and `<style>` are standalone blocks with no attributes. Both belong to the Section whose template range contains them.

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

Several `<script>` blocks in one Section are merged into one module, and a later block overrides a hook of the same name. Scripts run as standalone modules when the story is parsed, so they cannot import other files by relative path, and a script that fails to load fails the parse.

A `<script>` block may also export `helpers`: Handlebars helpers used by this Section's template and by every descendant Section.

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

Helpers are scoped like variables: a Section sees its own helpers and those of its ancestors, and its own shadow an ancestor's helper of the same name. Ancestors and siblings do not see them. `set`, `eval`, `input`, `nav` and `linebreak` are reserved. A story helper also shadows a host helper of the same name.

A helper is called as `fn.call(scope, param, env)` and runs synchronously. `this` is a live read-only view of the render context (scope, then assets), also available as `param.scope`: reads happen when the helper runs, so a value written earlier in the same render (`{{set}}`) is already visible, and every write throws. `param` also carries `args`, `options`, `children`, `otherwise`, `format` and `escape`. `children` and `otherwise` are functions that render the block content and the `{{else}}` branch: nothing inside a branch runs until the helper calls it, each branch renders at most once, and a branch the helper never calls contributes no inputs and no navs. `env` is the host environment, the same object the hooks receive. A helper returns a string or `{ text, raw?, navs?, inputs? }`; `text` is escaped for the output format unless `raw` is `true`. A helper that returns nothing renders nothing.

## 3. Scope

### 3.1 Layers, reads and writes

Hooks see the render context as `this` and as the `scope` parameter — the same object, and the one the Section's template renders against. Reads walk up the scope layers and then fall back to the story's assets.

| Operation              | Key owned by an ancestor layer | Key not owned by any layer    |
| ---------------------- | ------------------------------ | ----------------------------- |
| read `this.key`        | nearest owning layer           | `undefined`                   |
| `this.key = value`     | writes to the owning layer     | writes to the current layer   |
| `delete this.key`      | deletes from the owning layer  | no effect                     |
| `{{input}}` submission | writes to the owning layer     | writes to the current layer   |
| `data()` return value  | merged into the current layer  | merged into the current layer |

A key returned by `data()` therefore shadows an ancestor key for the rest of the Section's stay, and later `this.key = value` in that Section updates the local layer.

Nested objects are read through the chain before they are written: initialize an object such as `flags` in the frontmatter `scope` or in an ancestor's `data()` before a descendant assigns a property to it.

```js
// root scope holds flags: {}
this.flags.started = true; // updates flags in the root layer
this.localCount = 1; // creates localCount in the current layer
```

### 3.2 Reset on entry

The root layer comes from the frontmatter `scope`, is never cleared, and receives the root Section's `data()` return value on entry.

Every other Section's layer is cleared each time the Section is entered, before `data()` runs. Variables that must survive repeated entries belong in an ancestor layer.

### 3.3 Serialization

Saving a session stores every layer and the current position. Layer values are serialized to JSON: `Date`, `Map`, `Set`, `RegExp`, `BigInt`, `URL`, `undefined` and non-finite numbers are restored on load, functions are dropped. `$type` is reserved by the serializer and must not be used as a variable name. `env` is not saved.

## 4. Hooks

| Hook      | Parameters                 | Runs                                                 |
| --------- | -------------------------- | ---------------------------------------------------- |
| `data`    | `({ scope }, env)`         | on every entry, after the Section's layer is cleared |
| `onEnter` | `({ scope }, env)`         | on every entry, after `data()`                       |
| `onLeave` | `({ scope, target }, env)` | when the Section is left, including at story end     |

- `data()` returns the variables of the Section's own layer and reads ancestors through `this`; state changes belong in `onEnter()` and `onLeave()`.
- `onEnter()` applies the state changes of the current visit.
- `onLeave()` settles state. `target` is the resolved destination as a dot-separated path from the first heading below the root, or `null` when the story ends.
- Hooks may be `async`.
- Functions declared with `function` or method shorthand can use `this`; arrow functions use the `scope` parameter.
- `env`, the second argument of every hook and of every helper, holds host-provided objects shared by the whole play loop. Story state goes into scope variables.

## 5. Navigation

### 5.1 The nav helper

```markdown
{{#nav "path"}}A sibling of the current Section{{/nav}}
{{#nav "forest.path"}}A multi-segment path{{/nav}}
{{#nav null}}End the story{{/nav}}
```

### 5.2 Target resolution

| Target                  | Resolution                                                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------------- |
| `"a.b"` (multi-segment) | absolute from the root, then relative to the current Section, then relative to each ancestor                   |
| `"b"` (single segment)  | a child of the current Section, then a sibling, then the first match in a depth-first search of the whole tree |
| `null` or `""`          | the story ends                                                                                                 |
| omitted                 | the story ends                                                                                                 |

A target that resolves nowhere throws when the reader picks it. The single-segment search takes the first match in document order, so write the full path for jumps across branches.

### 5.3 Auto-advance

A rendered Section without `{{#nav}}` gives the reader no choice. Once its inputs are submitted — immediately when it has none — the engine moves to the next Section in depth-first order: the first child, otherwise the next sibling, otherwise the next Section after an ancestor. After the last Section the story ends.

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

The positional argument is the type: `string` (the default), `number` or `boolean`. A single `name=default` pair names the variable and its initial value; further pairs are ignored.

Inputs are submitted when the reader leaves the Section, written by the same rule as `this.key = value`, and only then does `onLeave` run — so `onLeave` reads the submitted values. A submitted string keeps its text, a number is parsed with `Number()` and becomes `null` when empty, and a boolean is `true` only when checked.

## 7. Template syntax

### 7.1 Interpolation

```markdown
Hello, {{name}}. You have {{gold}} gold coins.
```

HTML output escapes `{{value}}`; `{{{value}}}` inserts raw HTML. Reader input reaches the page through these variables, so raw insertion of reader-provided values is a script-injection risk. Terminal output does not escape.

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

Templates use standard Handlebars: an undefined variable renders as empty and counts as falsy.

### 7.3 Built-in helpers

| Helper                         | Purpose                                     |
| ------------------------------ | ------------------------------------------- |
| `{{set name=value}}`           | writes scope variables, renders nothing     |
| `{{eval "expr"}}`              | evaluates a JavaScript expression, renders its value |
| `{{#nav target}}label{{/nav}}` | navigation choice                           |
| `{{input type name=default}}`  | reader input field                          |
| `{{linebreak N}}`              | `N` line breaks, one when `N` is omitted    |

`{{set}}` takes any number of `name=value` pairs and writes each one while the Section renders: the expressions that follow it already see the new value, and so do the helpers that run afterwards. A write lands in the layer that already owns the key, or in the Section's own layer otherwise — the same rule hooks follow (§3.1).

`{{eval}}` takes one string and evaluates it as a JavaScript expression against the render context: every scope variable is in reach by name, with the assets underneath. Its value is the helper's value, so `{{set total=(eval "a + b")}}` writes the sum and `{{eval "a + b"}}` renders it. The context is read-only — an expression cannot assign to a scope variable — and an unknown name throws, as it would in JavaScript. Every argument of a tag is resolved before its helper runs, so an expression sees the variables an earlier `{{set}}` tag wrote, never one its own tag writes: write `{{set a=1}}{{set b=(eval "a + 1")}}`, not `{{set a=1 b=(eval "a + 1")}}`.

A host can register extra helpers — the default web page adds `{{embed}}` — and a story can declare its own in a `<script>` block (§2.3).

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
  bg: "./img/bg.png"
```

A plain string infers its MIME type from the file extension. Every asset URL is normalized the same way an `!include` target is: a URL that carries a scheme (`https:`, `data:`, …) stays a URL, while a path — relative or starting at a root — is resolved against the story file. Assets sit underneath the scope: templates read `{{map.url}}` and `{{map.mime}}`, hooks and helpers read them through the same context, a scope variable of the same name takes precedence, and nothing ever writes to an asset.

### 9.2 Styles

```html
<style>
  .clue {
    color: #ffd700;
  }
</style>
```

The default HTML page applies the `<style>` blocks of every Section to the whole page, so class names are unique across the story. Terminal play ignores styles.

## 10. Conventions

- Ids are short, stable and ASCII.
- One variable name denotes one thing, in one naming style, across the whole story.

## 11. Minimal story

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
