[English](README.md) | **中文** | [文档](docs/)

# MdStory

基于 Markdown 和 Handlebars 的互动小说脚本格式。

在线演示：<https://mdstory.elvishscout.com>

## 安装

```bash
npm install @elvishscout/mdstory
```

如需全局使用 `mdstory` 命令：

```bash
npm install -g @elvishscout/mdstory
```

## 快速开始

故事文件是一个 Markdown 文档。每个文件是一个 Section，标题层级（`#` `##` `###` …）产生任意深度的嵌套子 Section：

```markdown
---
title: 岔路口
scope:
  name: 旅人
---

# 岔路口

<script>
export default {
  data() {
    return { gold: 10 };
  },
};
</script>

## 森林 {#forest}

### 密林深处 {#path}

一个陌生人朝你走来。

{{input "string" name="旅人"}}

{{#nav "river.bridge"}}过桥{{/nav}}
{{#nav "forest.path"}}走进森林{{/nav}}

## 河流 {#river}

### 老桥 {#bridge}

木桥在你脚下吱嘎作响，{{name}}。

{{#nav "forest.path"}}往回走{{/nav}}
{{#nav null}}走向光明{{/nav}}
```

保存为 `story.md`，运行：

```bash
mdstory play story.md
```

或构建为独立 HTML 文件：

```bash
mdstory build story.md
```

## CLI

```bash
# 在终端中交互式游玩故事
mdstory play my-story.md

# 可选参数：--debug
mdstory play my-story.md --debug

# 非交互式分步游玩（供 agent 使用）；支持 --choice、--input、--state、--reset
mdstory play my-story.md --non-interactive --choice 2 --input name=旅人

# 生成独立 HTML 文件并在浏览器中打开
mdstory build my-story.md

# 可选参数：-o <path>、-t <name|path>、-O <key=value>、--no-open、--debug
mdstory build my-story.md -o dist/story.html -t default -O showHeader=true --debug --no-open

# 以树状图打印故事的章节结构
mdstory overview my-story.md

# 可选参数：-w（累计字数）、-i（显式 #id 后缀）、-d <n>（最大深度）
mdstory overview my-story.md -w -i -d 2

# 将 MdStory 写作 skill 安装到 coding agent
mdstory skills

# 可选参数：-a <name>（指定 agent）、-d <path>（自定义安装目录）、-g（安装到用户目录）、-y（跳过确认）
mdstory skills -a claude
mdstory skills -a claude -g
mdstory skills -d ./my-skills
```

不带 `-g` 时，skill 安装到当前工作区（`.claude/skills`、`.codex/skills` 等）。只要没有给 `-g` 且终端可以交互，CLI 就会询问安装范围，包括传入 `-a` 或 `-d` 的情况；加 `-y` 或终端不可交互时使用工作区。带 `-g` 时，skill 安装到用户目录（`~/.claude/skills`、`~/.codex/skills` 等），当前用户的所有项目都可以使用。自定义 `-d` 路径按当前目录解析。

## Skills

安装 skill 后，在 coding agent 中使用 `/mdstory-write` 创建互动故事：

```
/mdstory-write 写一个发生在废弃空间站上的悬疑故事。玩家发现船员失踪的线索。包含多层嵌套结构和多个结局。
```

agent 会设计故事结构、逐个编写文件、执行检查，并交付完整可玩的故事。

## 指南

### Section 结构

每个文件是一个根 Section，标题层级产生嵌套的子 Section：

| 标题    | 层级 | 关系              |
| ------- | ---- | ----------------- |
| 文件    | 根   | 整个文档          |
| `#`     | 1    | 根的子 Section    |
| `##`    | 2    | `#` 的子 Section  |
| `###`   | 3    | `##` 的子 Section |
| `####+` | 4+   | 以此类推          |

分隔线（`---`、`***`、`___`）同样会开启一个 Section。它没有标题，始终是叶子节点，位于所在 Section 的下一层。紧跟在文本行下面的 `---` 是 setext 标题，不是分隔线；裸写的 `<hr/>` 按普通内容处理。

进入深层 Section 时，沿路径从根到目标依次处理每个 Section。每个 Section 进入时先重置 scope，再执行 `data()` 和 `onEnter()`，然后渲染模板，因此祖先模板可以在进入更深的 Section 前通过 `{{#nav}}` 改变跳转。

离开时，`onLeave` 从最深的 Section 依次向祖先触发，随后引擎从共同祖先向外进入目标。

同分支内跳转（例如 `a.b.c` 到 `a.b.d`）只进入新的 `a.b.d`，共同前缀保持已进入状态。跳转到当前 Section 会先离开再重新进入。

**Frontmatter** — 文件顶部的 YAML 块设置元数据和根 Section 的 scope：

```yaml
---
title: 我的故事
author: 小明
scope:
  name: 小明
  flags: {}
---
```

`author` 可以是名字字符串，也可以是 `{ name, email? }`。

**显式 id** — 为每个导航目标写显式 id，使标题改名不影响导航：

```markdown
## 森林 {#forest}

### 密林深处 {#path}
```

同一父 Section 下 id 不能重复，不同父 Section 下可以相同。id 不能包含 `.`。

标题未写 `{#id}` 的 Section 或 `---` 分隔出的无标题 Section 可以用正文开头的 attrs 段落命名：

```markdown
---

{#bridge}

老桥。
```

该段落不会进入模板，只用于命名 Section。正文其他位置的 attrs 段落渲染为空段落，不命名 Section。

### 作用域与变量

每个会话都有独立的根层，由 frontmatter 初始化。每个子 Section 拥有自己的局部层，每次进入时用 `data()` 的返回值初始化。

读取和普通赋值都从当前 Section 向上查找最近的同名变量。如果整条路径上都没有这个变量，`{{set}}`、`{{input}}` 提交和 hook 中的赋值都会在会话根层创建它。例如，`{{set hasKey=true}}` 首次创建的标记可以在后续章节直接使用，无需在 frontmatter 中预先声明。

用 `{{set :name=value}}`、`{{input :name=default}}` 或 `data()` 返回的字段声明局部变量。在离开该 Section 之前，它和它的子 Section 都可以读取和修改这个变量。

```markdown
## 地下城 {#dungeon}

<script>
export default {
  data() {
    return { difficulty: 3 };
  },
  onEnter() {
      // 更新 data() 声明的局部变量
      this.difficulty += 1;
      // 首次进入时在会话根层创建变量
      this.visitedDungeon = true;
    // 修改 root 层的 flags
    this.flags.dungeon = true;
  },
};
</script>
```

局部变量会遮蔽祖先层的同名变量。离开该 Section 后，祖先层的值重新可见。

### 内置 helper

引擎在所有宿主下都注册五个内置 helper：`nav`、`input`、`set`、`eval`、`linebreak`。

#### 导航

用 `{{#nav target}}标签{{/nav}}` 在 Section 间移动：

```markdown
{{#nav "forest.path"}}走进森林{{/nav}}
{{#nav "path"}}路径以 path 结尾的 Section{{/nav}}
{{#nav null}}结束故事{{/nav}}
```

目标按 `.` 拆成 id 序列，Section 从根出发的路径以该序列结尾即匹配。查找从当前 Section 开始逐层向外扩大：当前 Section 的子树、父 Section 的子树，一直到根；最近的含匹配子树决定结果。在该子树内取最浅的匹配，深度相同时取文档顺序最靠左的。`null` 结束故事。目标匹配不到 Section 时，读者选中该选项后抛错。

没有 `{{#nav}}` 的 Section 按深度优先自动前进到下一节。选中当前 Section 会先离开再重新进入。

#### 输入

离开 Section 时所有输入一并提交，提交的值按上面的 scope 写入规则处理。在变量名前加冒号——`{{input "string" :name="小明"}}`——则写入当前 Section 自己的层，拥有该 key 的祖先层保持原值。

```markdown
{{input "string" name="小明"}}
{{input "number" age=30}}
{{input "boolean" brave=true}}
```

在模板中用 `{{name}}` 引用变量。

#### 赋值

`{{set name=value}}` 接受任意数量的键值对，在 Section 渲染期间写入 scope 变量，不渲染任何内容：

```markdown
{{set greeting="Hello"}}
{{greeting}}，{{name}}。
```

写入按上面的 scope 写入规则处理。标签之后的表达式，以及同一次渲染中后运行的 helper，读到的都是新值。

#### 本层赋值

在 `{{set}}` 的 key 前加冒号，写入当前 Section 自己的层：

```markdown
{{set :greeting="Hello"}}
{{greeting}}，{{name}}。
```

它与 `{{input}}` 的 `:name` 形式使用相同的本层写入规则。

#### 求值

`{{eval "expr"}}` 对渲染上下文求值一个 JavaScript 表达式并渲染其结果。所有 scope 变量都可以按名字访问，assets 位于 scope 之下。上下文只读，未知变量名会抛错：

```markdown
{{eval "gold * 2"}}
{{set total=(eval "gold * 2")}}
```

第二种写法通过 `{{set}}` 写入结果。标签的所有参数在 helper 运行前完成求值，因此表达式读取的是更早的 `{{set}}` 标签写入的值，而不是它自己所在标签写入的值。把这种依赖拆成两个标签：`{{set a=1}}{{set b=(eval "a + 1")}}`。

#### 换行

`{{linebreak N}}` 渲染 N 个换行，省略 N 时为一个。

### Section 模块

每个 `<script>` 块都是一个 ES 模块，其 default export 是 section module，包含生命周期 hook `data`、`onEnter`、`onLeave`，以及可选的 `helpers`（见[故事内定义 helper](#故事内定义-helper)）。hook 在每次进入时执行，Section 的 scope 绑定为 `this`，同时作为 `scope` 参数传入：

| Hook      | 签名                       | 时机                       |
| --------- | -------------------------- | -------------------------- |
| `data`    | `({ scope }, env)`         | 每次进入时（先重置 scope） |
| `onEnter` | `({ scope }, env)`         | `data()` 返回后            |
| `onLeave` | `({ scope, target }, env)` | 离开 Section / 故事结束时  |

`this` 是包裹各 scope 层的 Proxy。读取时查找最近的同名变量，找不到再回退到故事的 `assets`。`this.health = 50` 会更新最近的同名变量，找不到时在会话根层创建。给嵌套属性赋值（如 `this.flags.x = true`）需要先初始化 `flags` 对象。参数中的 `scope` 与 `this` 是同一个对象。箭头函数可以通过 `scope` 访问随后渲染模板时使用的上下文。

`env` 是 hook 的第二个参数，保存宿主通过 `PlayOptions.env` 提供的对象，在一次 play 循环期间由所有 hook 和 helper 共享。宿主每次 play 都会重新提供 `env`，它不参与存档/读档；故事状态存放在 scope 变量中。`target` 是导航目标的点分路径，故事结束时为 `null`。

**示例**：

```markdown
## 地下城 {#dungeon}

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

### 宝箱 {#chest}

<script>
export default {
  onLeave() {
    this.chestOpened = true;
  },
};
</script>

{{#if chestOpened}}
宝箱是空的。
{{else}}
你找到了 50 枚金币！
{{/if}}
```

### 自定义 Adapter 与 Helper

渲染由两个互不依赖的部分组成：

- **Adapter**：把内置控件（`input`、`nav`、`linebreak`）和周围的 Markdown 转换为输出。通过 `PlayOptions.adapter` 传入 `"markdown"`、`"html"` 或自定义 `RenderAdapter`，默认为 `"markdown"`。
- **Helper**：通过 `PlayOptions.helpers` 传入的额外 Handlebars helper。引擎始终注册五个内置 helper，自定义 helper 使用内置 helper 的名字时会被拒绝。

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

// play() 每次把一幕渲染好的内容交给宿主。
const player = story.play({ adapter: terminalAdapter, helpers });

let step = await player.next();
while (!step.done) {
  // step.value 是 { text, inputs, navs, path }——渲染它并收集玩家的回答。
  const decision: StoryDecision = await ask(step.value);
  step = await player.next(decision);
}

// player.return() 可提前停止；需要存档/读档时改用 story.session()。
```

helper 以 `fn.call(scope, param, env)` 的方式调用，同步执行。

`param` 同时包含模板调用传入的参数和当前 Section 的渲染上下文：

| 属性        | 类型                                | 说明                                                              |
| ----------- | ----------------------------------- | ----------------------------------------------------------------- |
| `args`      | `any[]`                             | 模板传入的位置参数，已求值。                                      |
| `options`   | `Record<string, any>`               | 模板传入的命名参数（hash），已求值。                              |
| `children`  | `(() => string) \| undefined`       | 按当前上下文渲染并修剪块内容；行内调用为 `undefined`。            |
| `otherwise` | `(() => string) \| undefined`       | 同样方式渲染 `{{else}}` 分支；没有该分支时为 `undefined`。        |
| `scope`     | `Readonly<Record<string, unknown>>` | 渲染上下文的实时只读视图（scope → assets），同时也绑定为 `this`。 |
| `format`    | `"markdown" \| "html"`              | 当前 adapter 的输出格式。                                         |
| `escape`    | `(value: unknown) => string`        | 按当前格式转义一个值。                                            |

`children` 与 `otherwise` 是惰性的：helper 调用之前，分支内的内容不会执行；每个分支最多渲染一次，重复调用返回同一结果。helper 没有调用的分支不会贡献 `inputs` 与 `navs`。

`env` 是宿主环境，来自 `PlayOptions.env`，与 hook 收到的是同一个对象，默认为空对象。

`HelperOutput` 可以是按当前格式转义后插入的字符串，也可以是对象：

| 属性     | 类型           | 说明                                        |
| -------- | -------------- | ------------------------------------------- |
| `text`   | `string`       | 插入模板的标记或文本。                      |
| `raw`    | `boolean`      | 为 `true` 时原样插入 `text`，默认 `false`。 |
| `navs`   | `NavChoice[]`  | 交给 session 的导航选项。                   |
| `inputs` | `InputField[]` | 交给 session 的输入字段。                   |

贡献的 `navs` 与 `inputs` 在所有 adapter 下都会到达宿主与 session；可见的控件由 `text` 决定。helper 不返回任何值时渲染为空。

`scope` 是实时读取的：同一次渲染中更早写入的值（`{{set}}`，或 helper 自己渲染的分支）已经可见，assets 位于 scope 之下同样可读。写入、删除与改变对象形状都会抛错；状态修改属于 hook、`{{input}}` 或 `{{set}}`。返回 Promise 会渲染为空；需要等待的工作由宿主或 section module 的 hook 预先完成。

在模板中使用自定义 helper 与内置 helper 一样：

```markdown
{{#spoiler}}凶手是管家。{{/spoiler}}
```

### 故事内定义 helper

故事可以在 Section 的 `<script>` 中声明自己的 helper。它们在解析时注册，因此在所有宿主下都可用——CLI、构建出的网页以及任何自定义宿主。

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

- helper 的作用域与变量一致：Section 能看到自己与祖先声明的 helper，同名时自己的 helper 遮蔽祖先的；祖先与兄弟 Section 看不到。
- `set`、`eval`、`input`、`nav`、`linebreak` 为保留名。
- 契约与宿主 helper 相同：同步执行，以 `fn.call(scope, param, env)` 调用。
- 故事内的 helper 优先于宿主的同名 helper；宿主 helper 提供故事没有声明的名字。

## 更多资源

- [Examples](./examples/) — 完整故事示例
- [文档](./docs/) — [写作规范](docs/WRITING_GUIDE.md)
- [在线演示](https://mdstory.elvishscout.com)
