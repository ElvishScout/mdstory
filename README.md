**English** | [中文](README.zh-CN.md) | [Docs](docs/)

# MdStory

An interactive fiction scripting format based on Markdown and Handlebars.

Online demo: <https://mdstory.elvishscout.com>

## Installation

```bash
npm install @elvishscout/mdstory
```

To use `mdstory` globally:

```bash
npm install -g @elvishscout/mdstory
```

## Quick Start

A story file is a Markdown document. Each file is a Section, and heading levels (`#` `##` `###` …) create nested child Sections at any depth:

```markdown
---
title: The Crossing
scope:
  name: traveler
---

# The Crossing

<script>
export default {
  data() {
    return { gold: 10 };
  },
};
</script>

## Forest {#forest}

### Deep Woods {#path}

A stranger approaches you.

{{input "string" name="traveler"}}

{{#nav "river.bridge"}}Cross the bridge{{/nav}}
{{#nav "forest.path"}}Enter the forest{{/nav}}

## River {#river}

### Old Bridge {#bridge}

The wooden bridge creaks under your weight, {{name}}.

{{#nav "forest.path"}}Go back{{/nav}}
{{#nav null}}Cross into the light{{/nav}}
```

Save it as `story.md` and run:

```bash
mdstory play story.md
```

Or build a standalone HTML file:

```bash
mdstory build story.md
```

## CLI

```bash
# Play a story interactively in the terminal
mdstory play my-story.md

# Options: --debug
mdstory play my-story.md --debug

# Step-by-step non-interactive play for agents; options: --choice, --input, --state, --reset
mdstory play my-story.md --non-interactive --choice 2 --input name=Traveler

# Build a standalone HTML file and open it in the browser
mdstory build my-story.md

# Options: -o <path>, -t <name|path>, -O <key=value>, --no-open, --debug
mdstory build my-story.md -o dist/story.html -t default -O showHeader=true --debug --no-open

# Print a tree view of a story's section structure
mdstory overview my-story.md

# Options: -w (word counts), -i (explicit #id suffixes), -d <n> (max depth)
mdstory overview my-story.md -w -i -d 2

# Install MdStory writing skills to coding agents
mdstory skills

# Options: -a <name> (target agent), -d <path> (custom install dir), -g (user directory), -y (skip prompt)
mdstory skills -a claude
mdstory skills -a claude -g
mdstory skills -d ./my-skills
```

Without `-g`, skills install in the current workspace (`.claude/skills`, `.codex/skills`, and so on). The CLI asks for the install scope whenever `-g` is omitted and the terminal is interactive, including when `-a` or `-d` is given; `-y` or a non-interactive terminal uses the workspace. With `-g`, skills install in the user directory (`~/.claude/skills`, `~/.codex/skills`, and so on), so every project of the current user can use them. A custom `-d` path is resolved against the current directory.

## Skills

After installing the skills, use `/mdstory-write` in your coding agent to create interactive stories:

```
/mdstory-write Write a mystery set in an abandoned space station. Include deeply nested sections and multiple endings.
```

The agent designs the structure, writes each file, runs the checks, and delivers a complete playable story.

## Guide

### Section Structure

Each file is a root Section, and heading levels create nested child Sections:

| Heading | Depth | Relationship        |
| ------- | ----- | ------------------- |
| File    | root  | The entire document |
| `#`     | 1     | Child of root       |
| `##`    | 2     | Child of `#`        |
| `###`   | 3     | Child of `##`       |
| `####+` | 4+    | And so on           |

A thematic break (`---`, `***`, `___`) also opens a Section. It has no title, is always a leaf, and sits one level below the Section it appears in. A `---` directly under a line of text is a setext heading, not a separator; a raw `<hr/>` is ordinary content.

Entering a deep Section renders each Section on the path from root to target in order. On entry, a Section resets its scope, runs `data()` and `onEnter()`, and renders its template, so an ancestor template can redirect through `{{#nav}}` before deeper Sections are reached.

Leaving fires `onLeave` from the deepest Section through its ancestors, then the engine enters the target from the common ancestor outward.

Jumping within a branch (for example `a.b.c` to `a.b.d`) enters only the new `a.b.d`; the shared prefix stays entered. Jumping to the current Section leaves and re-enters it.

**Frontmatter** — YAML at the top of a file sets metadata and the root Section's scope:

```yaml
---
title: My Story
author: Alice
scope:
  name: Alice
  flags: {}
---
```

`author` accepts a name or `{ name, email? }`.

**Explicit IDs** — Give every navigation target an explicit id so renaming its heading does not break navigation:

```markdown
## Forest {#forest}

### Deep Woods {#path}
```

IDs are unique among siblings; the same id under different parents is allowed. An id must not contain `.`.

A separator Section or a heading written without `{#id}` can be named by an attrs-only paragraph that opens its body:

```markdown
---

{#bridge}

The old bridge.
```

The paragraph is removed from the template and names the Section. An attrs paragraph elsewhere in a body renders as an empty paragraph and does not name a Section.

### Scope & Variables

Each session has its own root layer, initialized from frontmatter. Every child Section has a local layer, initialized by the values returned from `data()` each time the Section is entered.

Reads and ordinary writes use the nearest layer that defines the key. If no layer defines it, `{{set}}`, submitted `{{input}}` values and assignments in hooks create it in the session root. For example, `{{set hasKey=true}}` makes a new flag available in later chapters without a frontmatter declaration.

Use `{{set :name=value}}`, `{{input :name=default}}` or a key returned from `data()` to declare a local variable. The Section and its descendants can read and update that variable until the Section exits.

```markdown
## The Dungeon {#dungeon}

<script>
export default {
  data() {
    return { difficulty: 3 };
  },
  onEnter() {
    // Update the local variable declared by data()
    this.difficulty += 1;
    // Create a session variable on the first visit
    this.visitedDungeon = true;
    // Modify flags in the root layer
    this.flags.dungeon = true;
  },
};
</script>
```

A local declaration shadows an ancestor's value of the same name. Leaving the Section reveals the ancestor's value again.

### Built-in helpers

The engine registers five built-in helpers in every host: `nav`, `input`, `set`, `eval` and `linebreak`.

#### Navigation

Use `{{#nav target}}label{{/nav}}` to move between Sections:

```markdown
{{#nav "forest.path"}}Enter the forest{{/nav}}
{{#nav "path"}}Any Section whose path ends with path{{/nav}}
{{#nav null}}End the story{{/nav}}
```

A target is split on `.` into a sequence of ids, and a Section matches when its path from the root ends with that sequence. The search starts at the current Section and widens one ancestor at a time: its own subtree, then its parent's subtree, up to the root. The nearest subtree containing a match decides the result. Inside that subtree the shallowest match wins, and the leftmost match in document order breaks a tie. `null` ends the story. A target that matches no Section throws when the reader chooses it.

Sections without `{{#nav}}` auto-advance depth-first. Selecting the current Section leaves and re-enters it.

#### Inputs

Inputs are submitted together when the Section is left, and submitted values follow the scope write rule above. Prefix a variable name with `:` — `{{input "string" :name="Alice"}}` — to write to the current Section's own layer; an ancestor layer that owns the key keeps its value.

```markdown
{{input "string" name="Alice"}}
{{input "number" age=30}}
{{input "boolean" brave=true}}
```

Reference variables with `{{name}}`.

#### Assignment

`{{set name=value}}` takes any number of pairs, writes scope variables while the Section renders, and renders nothing:

```markdown
{{set greeting="Hello"}}
{{greeting}}, {{name}}.
```

Writes follow the scope write rule above. Expressions after the tag and helpers that run later in the same render read the new value.

#### Local assignment

Prefix a key with `:` in `{{set}}` to write to the current Section's own layer:

```markdown
{{set :greeting="Hello"}}
{{greeting}}, {{name}}.
```

This uses the same current-layer write as `:name` in `{{input}}`.

#### Evaluation

`{{eval "expr"}}` evaluates a JavaScript expression against the render context and renders its value. Every scope variable is in reach by name, with the assets underneath. The context is read-only, and an unknown name throws:

```markdown
{{eval "gold * 2"}}
{{set total=(eval "gold * 2")}}
```

The second form writes the result through `{{set}}`. A tag resolves all of its arguments before its helper runs, so an expression reads values written by earlier `{{set}}` tags, not values written by its own tag. Write `{{set a=1}}{{set b=(eval "a + 1")}}` to split such a dependency into two tags.

#### Line breaks

`{{linebreak N}}` renders `N` line breaks, one when `N` is omitted.

### Section modules

Each `<script>` block is an ES module whose default export is the section module: the lifecycle hooks `data`, `onEnter` and `onLeave`, plus optional `helpers` (see [Story-defined helpers](#story-defined-helpers)). Hooks run on every entry, with the Section's scope bound as `this` and passed as the `scope` parameter:

| Hook      | Signature                  | When                            |
| --------- | -------------------------- | ------------------------------- |
| `data`    | `({ scope }, env)`         | Every entry (scope reset first) |
| `onEnter` | `({ scope }, env)`         | After `data()` returns          |
| `onLeave` | `({ scope, target }, env)` | Leaving Section / story end     |

`this` is a proxy over the scope layers. Reads find the nearest key and then fall back to the story's `assets`. Assignments such as `this.health = 50` update the nearest owner or create the variable in the session root. A nested assignment such as `this.flags.x = true` requires an existing `flags` object. The `scope` parameter is the same object. Arrow functions can use `scope` to access the context that the Section's template will read.

`env` is the second hook argument. It holds host-provided objects from `PlayOptions.env`, shared by all hooks and helpers for one play loop. The host supplies it again on every play and it is not included in save/load; store story state in scope variables. `target` is the dot-separated navigation destination, or `null` when the story ends.

**Example**:

```markdown
## The Dungeon {#dungeon}

<script>
export default {
  data() {
    return { difficulty: 3 };
  },
  onEnter() {
    this.flags.entered = true;
  },
};
</script>

### Treasure Chest {#chest}

<script>
export default {
  onLeave() {
    this.chestOpened = true;
  },
};
</script>

{{#if chestOpened}}
The chest is empty.
{{else}}
You found 50 gold pieces!
{{/if}}
```

### Custom Adapters and Helpers

Rendering uses two independent pieces:

- **Adapter** — converts the built-in controls (`input`, `nav`, `linebreak`) and surrounding Markdown into output. Pass `"markdown"`, `"html"` or a custom `RenderAdapter` through `PlayOptions.adapter`; it defaults to `"markdown"`.
- **Helpers** — extra Handlebars helpers passed through `PlayOptions.helpers`. The engine always registers the five built-in helpers, and a custom helper with a built-in name is rejected.

```ts
import { fromSource, type HelperFn, type RenderAdapter, type StoryDecision } from "@elvishscout/mdstory";

const story = await fromSource(source);

const terminalAdapter: RenderAdapter = {
  format: "markdown",
  controls: {
    input: ({ name, type }) => `[${type}:${name}]`,
    nav: ({ target, text }) => `[${text} -> ${target ?? "end"}]`,
    linebreak: (count) => "\n".repeat(count),
  },
};

const helpers: Record<string, HelperFn> = {
  spoiler({ children }) {
    return { text: `<span class="spoiler">${children?.() ?? ""}</span>`, raw: true };
  },
  choice({ args: [target], escape }) {
    return {
      text: `<button name="@target" value="${escape(target)}">Jump</button>`,
      raw: true,
      navs: [{ target: target as string, text: "Jump" }],
    };
  },
};

// play() hands the host one rendered section at a time.
const player = story.play({ adapter: terminalAdapter, helpers });

let step = await player.next();
while (!step.done) {
  // step.value is { text, inputs, navs, path } — render it and collect the answer.
  const decision: StoryDecision = await ask(step.value);
  step = await player.next(decision);
}

// player.return() stops early; use story.session() when the host needs save/load.
```

A helper is called as `fn.call(scope, param, env)` and runs synchronously.

`param` carries the arguments supplied by the template call and the rendering context of the Section:

| Property    | Type                                | Description                                                                       |
| ----------- | ----------------------------------- | --------------------------------------------------------------------------------- |
| `args`      | `any[]`                             | Positional arguments from the template, already resolved.                         |
| `options`   | `Record<string, any>`               | Named arguments from the template hash, already resolved.                         |
| `children`  | `(() => string) \| undefined`       | Renders the block content with the current context, trimmed; `undefined` inline.  |
| `otherwise` | `(() => string) \| undefined`       | Renders the `{{else}}` branch the same way; `undefined` when the block has none.  |
| `scope`     | `Readonly<Record<string, unknown>>` | Live read-only view of the render context (scope → assets), also bound as `this`. |
| `format`    | `"markdown" \| "html"`              | Format of the active adapter.                                                     |
| `escape`    | `(value: unknown) => string`        | Escapes a value for the active format.                                            |

`children` and `otherwise` are lazy: nothing inside a branch runs until the helper calls it, and each branch renders at most once however often it is called. A branch the helper never calls contributes no `inputs` and no `navs`.

`env` is the host environment from `PlayOptions.env`, the same object hooks receive; it defaults to an empty object.

`HelperOutput` is a string escaped for the active format, or an object:

| Property | Type           | Description                                          |
| -------- | -------------- | ---------------------------------------------------- |
| `text`   | `string`       | Markup or text inserted into the template.           |
| `raw`    | `boolean`      | Insert `text` without escaping. Defaults to `false`. |
| `navs`   | `NavChoice[]`  | Navigation choices contributed to the session.       |
| `inputs` | `InputField[]` | Input fields contributed to the session.             |

Contributed `navs` and `inputs` reach the host and the session in every adapter; the visible control is whatever `text` contains. A helper that returns nothing renders nothing.

`scope` is read live: a value written earlier in the same render (`{{set}}`, or a branch the helper itself renders) is already visible, and assets are readable underneath the scope. Writes, deletes and shape changes throw; state changes belong in hooks, `{{input}}` or `{{set}}`. A returned promise renders as nothing; work that has to wait is prepared by the host or by a section module hook.

Use helpers in templates like built-ins:

```markdown
{{#spoiler}}The butler did it.{{/spoiler}}
```

### Story-defined helpers

A story declares its own helpers in a Section's `<script>`. They are registered when the story is parsed, so they work in every host — the CLI, the built page and any custom host.

```markdown
---
title: My Story
---

# My Story

<script>
export default {
  data() {
    return { gold: 10 };
  },
  helpers: {
    coins({ args: [amount] }) {
      return `${amount} gold coin${amount === 1 ? "" : "s"}`;
    },
  },
};
</script>

You carry {{coins gold}}.
```

- Helpers follow the same scope chain as variables: a Section sees its own helpers and those of its ancestors, and its own helper shadows an ancestor helper of the same name. Ancestors and siblings do not see it.
- `set`, `eval`, `input`, `nav` and `linebreak` are reserved.
- The contract matches host helpers: synchronous, called as `fn.call(scope, param, env)`.
- A story helper takes precedence over a host helper of the same name; host helpers provide the names a story does not declare.

## More Resources

- [Examples](./examples/) — full working stories
- [Docs](./docs/) — [Writing Guide](docs/WRITING_GUIDE.md)
- [Online Demo](https://mdstory.elvishscout.com)
