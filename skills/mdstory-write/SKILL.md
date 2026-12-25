---
name: mdstory-write
description: Write interactive fiction using the MdStory format — Markdown + Handlebars with branching narratives, variables, and section modules. Covers Section-based structure, nesting, navigation, inputs, hooks, includes, and best practices.
---

# MdStory 写作

MdStory 用 Markdown 与 Handlebars 写互动小说：标题层级构成 Section 树，每个 Section 的正文是模板，`<script>` 块导出 section module，其中包含 `data`、`onEnter`、`onLeave` 三个 hook 和可选的 `helpers`。

格式规则见 @%PACKAGE_ROOT%/docs/WRITING_GUIDE.md。内置模板位于 @%PACKAGE_ROOT%/templates/，各模板目录下的 README.md 说明该模板的播放行为、额外 Handlebars helper 与模板选项。本技能规定写作流程与检查标准。除非开发 MdStory 本身或编写自定义模板，不阅读 MdStory 源码和模板源码。

## 流程

1. 阅读格式参考：@%PACKAGE_ROOT%/docs/WRITING_GUIDE.md，以及 @%PACKAGE_ROOT%/examples/compact/ 下的完整示例；针对某个内置模板写作时，阅读 @%PACKAGE_ROOT%/templates/{模板名}/README.md。
2. 确认设定：主题、篇幅、分支结构、结局数量。
3. 设计结构：列出 Section 层级、id、分支点与结局；分文件时确定主入口与 `!include` 关系。
4. 编写主入口：frontmatter（`title`、`author`、`scope`、`assets`）、根 Section module、`!include`。
5. 逐个编写 Section 文件，每完成一个执行文件级检查。
6. 全部文件完成后执行全篇终检，通过后交付。

## 检查

文件级检查在每个文件写完后执行，全篇终检在全部文件写完后执行。逐条列出结果，修复问题项后重新检查对应项，全部通过后进入下一步。

### 文件级检查

| 检查项        | 判定标准                                                                                                                                                                                                  |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 导航目标存在  | 本文件每个 `{{#nav}}` 的目标在本文件或已列入计划的文件中存在；跨分支跳转使用完整路径                                                                                                                      |
| id 显式       | 作为导航目标的标题带 `{#id}`；作为导航目标又没有显式 `{#id}` 的 Section 用紧随其后的 `{#id}` 段落命名                                                                                                     |
| 变量有定义    | 模板读取的每个变量（`{{var}}`、`{{#if var}}`、`{{#each var}}`）在 frontmatter `scope`、某处 `data()` / `onEnter()`、`assets`、`{{input}}` 或 `{{set}}` 中有定义；给对象属性赋值前，该对象已在祖先层初始化 |
| input 形态    | type 为 `string`、`number` 或 `boolean`，只有一个 `name=default` 或 `:name=default` 对，默认值类型与 type 一致                                                                                            |
| set/eval 形态 | `{{set}}` 只写 `name=value` 或 `:name=value` 对；`{{eval}}` 只传一个字符串表达式；依赖同一标签内 `{{set}}` 写入值的表达式拆成两个标签                                                                     |
| hook 职责     | `data()` 只返回本 Section 的初始变量，不写 `this`；进入时的状态修改在 `onEnter()`，离开时的结算在 `onLeave()`                                                                                             |

### 全篇终检

| 检查项       | 判定标准                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------ |
| 跨文件可达   | 所有 `{{#nav}}` 目标在合并 include 后的 Section 树中真实存在                               |
| Section 可达 | 从入口出发沿 `{{#nav}}` 与自动前进遍历，每个 Section 至少被一条路径到达                    |
| 结局可达     | 每条路径最终到达 `{{#nav null}}`，或走到最后一个 Section 结束                              |
| 无死循环     | nav 链路中不存在无条件循环；带状态的循环能由 hook 修改分支条件跳出                         |
| 状态分层     | 需要跨多次进入保留的变量放在祖先层，不放在每次进入都会清空的子 Section 的 `data()` 里      |
| 变量一致     | 同一变量名全篇类型与语义一致，命名风格统一                                                 |
| 故事 helper  | 返回字符串、`{ text, raw?, navs?, inputs? }` 或不返回；只在声明它的 Section 及其后代中使用 |
| 类名唯一     | HTML 输出下所有 Section 的 `<style>` 作用于整页，类名全篇不重复                            |
| include 完整 | 主入口的 `!include` 覆盖全部文件，递归链路完整                                             |

### 报告格式

```
## 检查报告：{文件名 或 全篇终检}

### 通过项
- [x] 检查项

### 问题项
- [ ] 检查项 → 具体问题：{变量名 / nav 目标 / Section id}

### 修复记录
- {修复位置}：{修复内容}

结论：{文件级 / 全篇}检查通过，N 项通过，M 项已修复。
```

## CLI

```
node %PACKAGE_ROOT%/dist/cli/index.js overview <story.md> [-i] [-w] [-d <n>]
node %PACKAGE_ROOT%/dist/cli/index.js play <story.md> [--debug]
node %PACKAGE_ROOT%/dist/cli/index.js play <story.md> --non-interactive [--choice <n>] [--input <name=value>]... [--state <file>] [--reset] [--debug]
```

- `overview` 打印 Section 树：`-i` 在标题后显示显式 id（id 与标题相同时省略），`-w` 显示累计字数（含子 Section），`-d` 限制深度；无标题的 Section 并入最近的有标题祖先显示。终检时用它核对 id、层级与字数分布。
- `play` 在终端试玩。`--non-interactive` 供 agent 分步游玩：首次调用输出当前 Section，出现选项时用 `--choice <序号>`（从 1 开始）选择，出现输入项时用 `--input <name=value>` 提交（可重复，未提交字段使用默认值）；不带决策参数再次调用会重印当前 Section。进度默认保存在系统临时目录，`--state <file>` 指定状态文件，`--reset` 重新开始；故事结束后状态自动清除。
- 两种模式都支持 `--debug`：每次渲染前把当前路径与合并后的 scope 以块状格式打印到 stderr，用来核对变量。
- 命令因环境问题无法执行时跳过该项，改用人工核对。
