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

MdStory 文件是一个 Markdown 文档。每个文件是一个 Section，标题层级（`#` `##` `###` …）产生嵌套子 Section，支持无限层级：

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

不带 `-g` 时安装到工作区（当前目录下的 `.claude/skills`、`.codex/skills` 等）。只要没给 `-g` 且终端能应答就会询问安装范围——传了 `-a` 或 `-d` 也一样；加 `-y` 或非 TTY 时默认工作区。带 `-g` 时安装到用户目录（`~/.claude/skills`、`~/.codex/skills` 等），当前用户的所有项目都能使用。自定义 `-d` 路径始终相对当前目录解析。

## Skills

安装 skill 后，在 coding agent 中使用 `/mdstory-write` 创建互动故事：

```
/mdstory-write 写一个发生在废弃空间站上的悬疑故事。玩家发现船员失踪的线索。包含多层嵌套结构和多个结局。
```

agent 会设计故事结构、逐章编写、执行检查清单，并交付完整可玩的故事。

## 指南

### Section 结构

MdStory 中一切皆是 **Section**——文件本身是根 Section，标题层级产生嵌套：

| 标题    | 层级 | 关系              |
| ------- | ---- | ----------------- |
| 文件    | 根   | 整个文档          |
| `#`     | 1    | 根的子 Section    |
| `##`    | 2    | `#` 的子 Section  |
| `###`   | 3    | `##` 的子 Section |
| `####+` | 4+   | 以此类推          |

**进入**：跳转到深层 Section 时，沿路径从外向内（根 → 中层 → 目标）依次渲染模板。每个 Section 进入时 scope 重置、`data()` 执行、`onEnter()` 执行。祖先模板中的 `{{#nav}}` 可在此拦截跳转。

**离开**：`onLeave` 从内向外（最深层 → 祖先）依次触发，随后引擎从共同祖先向外进入目标。

**同分支内跳转**：已在某分支内部时（如 `a.b.c` → `a.b.d`），共同前缀不重进，只进新的 `a.b.d`。跳转到当前 Section 会先离开再重进（"刷新"当前场景）。

**Frontmatter** — 文件顶部的 YAML 块，设置元数据和根 Section 初始 scope：

```yaml
---
title: 我的故事
scope:
  name: 小明
  flags: {}
---
```

**显式 id**：推荐为 Section 写显式 id，避免改名导致导航失效：

```markdown
## 森林 {#forest}

### 密林深处 {#path}
```

同一个父 Section 下 id 不能重复，不同父 Section 下可以相同。

标题没有带 id 的 Section（`---` 分隔出的无标题 Section，或标题没写 `{#id}`）可以用正文开头的 attrs 段落命名：

```markdown
---

{#bridge}

老桥。
```

该段落不会进入模板。正文其他位置的 attrs 段落只是普通内容，不会命名 Section。

### 内置 helper

引擎在所有宿主下都注册五个内置 helper：`nav`、`input`、`set`、`eval`、`linebreak`。

#### 导航

用 `{{#nav target}}标签{{/nav}}` 在 Section 间移动：

```markdown
{{#nav "forest.path"}} 路径以 forest.path 结尾的 Section {{/nav}}
{{#nav "path"}} 路径以 path 结尾的 Section {{/nav}}
{{#nav null}} 结束故事 {{/nav}}
```

目标按 `.` 拆成 id 序列，Section 从根出发的路径以该序列结尾即匹配。查找从当前 Section 起逐层向外：先是它自己的子树，再是父 Section 的子树，一直到根，由最近的、含匹配的子树决定结果。在该子树内取最浅的匹配，深度相同时取文档顺序最靠左的。`null` 结束故事；找不到匹配时，在读者选中该选项时抛错。

无 `{{#nav}}` 的 Section 自动按深度优先前进到下一节。选中当前 Section 会先离开再重进（"刷新"）。

#### 输入

`input` 不会暂停故事；离开 Section 时所有输入与导航目标一并提交。变量自动写入拥有该 key 的最近 scope 层，没有层拥有时写入当前 Section 的层：

```markdown
{{input "string" name="小明"}}
{{input "number" age=30}}
{{input "boolean" brave=true}}
```

变量名前加冒号——`{{input "string" :name="小明"}}`——则始终写入当前 Section 自己的层，拥有该 key 的祖先层保持原值。

模板中用 `{{name}}` 引用变量。

#### 赋值

`{{set name=value}}` 在 Section 渲染期间写入 scope 变量，可以写多对，不渲染任何内容：

```markdown
{{set greeting="Hello"}}
{{greeting}}，{{name}}。
```

每个 key 写入拥有它的最近 scope 层，没有层拥有时写入当前 Section 的层。这个标签之后的表达式，以及同一次渲染中后运行的 helper，读到的都是新值。

#### 本层赋值

在 `{{set}}` 的 key 前加冒号，即可始终写入当前 Section 自己的层——拥有该 key 的祖先层保持原值：

```markdown
{{set :greeting="Hello"}}
{{greeting}}，{{name}}。
```

#### 求值

`{{eval "expr"}}` 对渲染上下文求值一个 JavaScript 表达式并渲染其结果。所有 scope 变量按名字取用，assets 垫在下面；上下文只读，未知变量名会抛错：

```markdown
{{eval "gold * 2"}}
{{set total=(eval "gold * 2")}}
```

第二种写法通过 `{{set}}` 写入结果。一个标签的所有参数在 helper 运行前就求值完毕，所以表达式读到的是更早的 `{{set}}` 标签写入的值，而不是它自己这个标签写入的值：写成 `{{set a=1}}{{set b=(eval "a + 1")}}`。

#### 换行

`{{linebreak N}}` 渲染 N 个换行，省略 N 时为一个。

### Section 模块

每个 `<script>` 块都是一个 ES 模块，其 default export 就是 **section module**：生命周期 hook `data` / `onEnter` / `onLeave`，以及可选的 `helpers`（见[故事内定义 helper](#故事内定义-helper)）。hook 在每次进入 Section 时执行，Section 的分层 scope 绑定为函数的 `this`：

| Hook      | 签名                       | 时机                       |
| --------- | -------------------------- | -------------------------- |
| `data`    | `({ scope }, env)`         | 每次进入时（scope 先重置） |
| `onEnter` | `({ scope }, env)`         | `data()` 返回后            |
| `onLeave` | `({ scope, target }, env)` | 离开 Section / 故事结束时  |

`this` 是一个包裹各 scope 层的 Proxy——读取时沿层级向上查找最近的 key，找不到再回退到故事的 `assets`；写入时修改拥有该 key 的那一层。`this.flags.x = true`、`this.health = 50` 都能正确持久化。参数中的 `scope` 与 `this` 是同一个对象，为兼容性保留——箭头函数无法接收 `this` 绑定，但可以从参数中解构 `scope`。它同时也是该 Section 模板渲染所用的根上下文，hook 与随后的模板读的是同一个对象。

`env` 是 hook 的第二个参数，是宿主应用提供的对象（库 API 中来自 `PlayOptions.env`），在一次 play 循环期间被所有 hook 与 helper 共享。它在每次 play 时由宿主重新提供，**不会**被 save/load 保存——不要用 `env` 保存故事状态，故事状态请放在 scope 变量中。`target` 是导航目标的点分路径，故事结束时为 `null`。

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

## 作用域与变量

MdStory 的变量存储在 **scope** 中。每个 Section 拥有一层 scope，文件根 Section 的 scope 来自 frontmatter；子 Section 的 scope 在每次进入时由 `data()` 初始化。

从根到当前 Section 的 scope 形成层级。读取变量时沿层级向上查找最近的 key；写入时修改拥有该 key 的那一层，若找不到则写入当前 Section 自己的层。

```markdown
## 地下城 {#dungeon}

<script>
export default {
  data() {
    return { difficulty: 3 };
  },
  onEnter() {
    // 写入当前层
    this.entered = true;
    // 向上查找并修改 root scope 中的 flags
    this.flags.dungeon = true;
  },
};
</script>
```

> **注意**：scope 中不要包含名为 `$type` 的 key。MdStory 在存档/读档时内部使用 `$type` 标记特殊类型。

## 自定义 Adapter 与 Helper

渲染拆成两个互不依赖的部分：

- **Adapter**：决定内置控件（`input`、`nav`、`linebreak`）以及周围 Markdown 如何变成输出。通过 `PlayOptions.adapter` 传入 `"markdown"`、`"html"` 或自定义 `RenderAdapter`，默认为 `"markdown"`。
- **Helper**：额外的 Handlebars helper，通过 `PlayOptions.helpers` 传入。它们只做加法：内置五个 helper（`set`、`eval`、`input`、`nav`、`linebreak`）始终由引擎注册，自定义 helper 若与内置同名会被拒绝。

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

// player.return() 可提前停止；需要 save/load 时改用 story.session()。
```

helper 以 `fn.call(scope, param, env)` 的方式调用，同步执行。

`param` 同时包含模板调用传入的内容与当前 Section 的渲染上下文：

| 属性        | 类型                                | 说明                                                          |
| ----------- | ----------------------------------- | ------------------------------------------------------------- |
| `args`      | `any[]`                             | 模板传入的位置参数，已求值。                                  |
| `options`   | `Record<string, any>`               | 模板传入的命名参数，已求值。                                  |
| `children`  | `(() => string) \| undefined`       | 按当前上下文渲染并修剪块内容；行内调用为 `undefined`。        |
| `otherwise` | `(() => string) \| undefined`       | 同样方式渲染 `{{else}}` 分支；没有该分支时为 `undefined`。    |
| `scope`     | `Readonly<Record<string, unknown>>` | 渲染上下文的实时只读视图（scope → assets），同时也是 `this`。 |
| `format`    | `"markdown" \| "html"`              | 当前 adapter 的输出格式。                                     |
| `escape`    | `(value: unknown) => string`        | 按当前格式转义一个值。                                        |

`children` 与 `otherwise` 是惰性的：helper 调用之前，分支内的内容不会执行；每个分支最多渲染一次，重复调用返回同一结果。helper 没有调用的分支不会贡献 `inputs` 与 `navs`。

`env` 是宿主环境（来自 `PlayOptions.env`），与 hook 拿到的是同一个对象，默认为空对象。

`HelperOutput` 可以是字符串（按当前格式转义后插入），也可以是对象：

| 属性     | 类型           | 说明                                        |
| -------- | -------------- | ------------------------------------------- |
| `text`   | `string`       | 插入模板的标记或文本。                      |
| `raw`    | `boolean`      | 为 `true` 时原样插入 `text`，默认 `false`。 |
| `navs`   | `NavChoice[]`  | 交给 session 的导航选项。                   |
| `inputs` | `InputField[]` | 交给 session 的输入字段。                   |

贡献的 `navs` 与 `inputs` 在所有 adapter 下都会到达宿主与 session；可见的控件仍由 `text` 决定。helper 不返回任何值时，渲染为空。

`scope` 是实时读取的：同一次渲染中更早写入的值（`{{set}}`，或 helper 自己渲染的分支）已经可见，assets 垫在 scope 之下同样可读。helper 不能修改它——写入、删除与改变对象形状都会抛错，状态修改属于 hook、`{{input}}` 或 `{{set}}`——也不能异步：返回 Promise 会渲染为空，需要等待的事情得由宿主或 section module 的 hook 预先完成。

在模板中使用自定义 helper 与内置 helper 一样：

```markdown
{{#spoiler}}凶手是管家。{{/spoiler}}
```

### 故事内定义 helper

故事可以在 Section 的 `<script>` 里声明自己的 helper。它们在解析时注册，因此在所有宿主下都可用——CLI、构建出的网页以及任何自定义宿主。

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

- helper 的作用域与变量一致：Section 能看到自己与祖先声明的 helper，同名时自己的遮蔽祖先的；祖先与兄弟 Section 看不到。
- `set`、`eval`、`input`、`nav`、`linebreak` 为保留名。
- 契约与宿主 helper 相同：同步，以 `fn.call(scope, param, env)` 调用。
- 故事内的 helper 优先于宿主的同名 helper；宿主 helper 只补齐故事没有声明的名字。

## 更多资源

- [Examples](./examples/) — 完整故事示例
- [文档](./docs/) — [写作规范](docs/WRITING_GUIDE.md)
- [在线演示](https://mdstory.elvishscout.com)
