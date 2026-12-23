---
name: mdstory-write
description: Write interactive fiction using the MdStory format — Markdown + Handlebars with branching narratives, variables, and section modules. Covers Section-based structure, nesting, navigation, inputs, hooks, includes, and best practices.
---

# MdStory 写作

MdStory 用 Markdown + Handlebars 写互动小说：标题层级构成 Section 树，每个 Section 的正文是模板，`<script>` 块导出 section module，包含 `data`、`onEnter`、`onLeave` 三个 hook 与可选的 `helpers`。

格式规则以 @!#PACKAGE_ROOT/docs/WRITING_GUIDE.md 为准，本技能只规定写作流程与检查标准。

## 流程

1. 读参考：@!#PACKAGE_ROOT/docs/WRITING_GUIDE.md，以及 @!#PACKAGE_ROOT/examples/compact/ 下的完整示例。
2. 确认设定：主题、篇幅、分支结构、结局数量。
3. 设计结构：列出 Section 层级、id、分支点与结局；分文件时先定主入口与 `!include` 关系。
4. 写主入口：frontmatter（`title`、`scope`、`assets`）、根 Section 的 module、`!include`。
5. 逐个写 Section 文件，每写完一个执行文件级检查。
6. 全部文件写完后执行全篇终检，通过后交付。

## 检查

文件级检查在每个文件写完后执行，全篇终检在全部文件写完后执行。逐条列出结果，问题项修复后重新检查对应项，全部通过才进入下一步。

### 文件级检查

| 检查项              | 判定标准                                                                                                                                                                                      |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 导航目标存在        | 本文件每个 `{{#nav}}` 的目标在本文件或已列入计划的文件中存在；跨分支跳转写完整路径                                                                                                            |
| id 显式且合法       | 作为导航目标的标题都带 `{#id}`；无标题 Section（`---` 分隔）用紧随其后的 `{#id}` 段落命名；id 不含 `.`；同一父 Section 下不重复                                                               |
| 变量有定义          | 模板读取的每个变量（`{{var}}`、`{{#if var}}`、`{{#each var}}`）在 frontmatter `scope`、某处 `data()`、`assets` 或本 Section 的 `{{input}}` 中有定义；给对象属性赋值前，该对象已在祖先层初始化 |
| 块闭合              | `{{#if}}`、`{{#each}}` 与 `{{/if}}`、`{{/each}}` 成对，嵌套层级正确                                                                                                                           |
| input 形态          | type 为 `string`、`number` 或 `boolean`，只有一个 `name=default` 对，默认值类型与 type 一致                                                                                                   |
| set/scope/eval 形态 | `{{set}}` 与 `{{scope}}` 只写 `name=value` 对；`{{eval}}` 只传一个字符串表达式；依赖同一标签内 `{{set}}` 写入值的表达式拆成两个标签                                                           |
| hook 职责           | `data()` 只返回本 Section 的初始变量，不写 `this`；进入时的状态修改在 `onEnter()`，离开时的结算在 `onLeave()`                                                                                 |
| 块标签独立          | `<script>` 与 `<style>` 单独成块，标签不带属性                                                                                                                                                |
| include 可用        | 每个 `!include` 独占一行、路径带引号，目标文件存在且不构成循环                                                                                                                                |

### 全篇终检

| 检查项       | 判定标准                                                                                                                                                         |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 跨文件可达   | 所有 `{{#nav}}` 目标在合并 include 后的 Section 树中真实存在                                                                                                     |
| Section 可达 | 从入口出发沿 `{{#nav}}` 与自动前进遍历，每个 Section 至少被一条路径到达                                                                                          |
| 结局可达     | 每条路径最终到达 `{{#nav null}}`，或走到最后一个 Section 结束                                                                                                    |
| 无死循环     | nav 链路中不存在无条件循环；带状态的循环能由 hook 修改分支条件跳出                                                                                               |
| 状态分层     | 需要跨多次进入保留的变量放在祖先层，不放在每次进入都会清空的子 Section 的 `data()` 里                                                                            |
| 变量一致     | 同一变量名全篇类型与语义一致，命名风格统一                                                                                                                       |
| 保留名       | 没有变量名为 `$type`                                                                                                                                             |
| 故事 helper  | `helpers` 不使用 `scope`、`set`、`eval`、`input`、`nav`、`linebreak`；返回字符串、`{ text, raw?, navs?, inputs? }` 或不返回；只在声明它的 Section 及其后代中使用 |
| 类名唯一     | HTML 输出下所有 Section 的 `<style>` 作用于整页，类名全篇不重复                                                                                                  |
| include 完整 | 主入口的 `!include` 覆盖全部文件，递归链路完整                                                                                                                   |

### 报告格式

```
## 检查报告：{文件名 或 全篇终检}

### 通过项
- [x] 检查项

### 问题项
- [ ] 检查项 → 具体问题：{变量名 / nav 目标 / Section id}

### 修复记录
- {修复位置}：{修复内容}

**结论：{文件级 / 全篇}检查通过，N 项通过，M 项已修复。**
```

## CLI

```
node !#PACKAGE_ROOT/dist/cli/index.js overview <story.md> [-i] [-w] [-d <n>]
node !#PACKAGE_ROOT/dist/cli/index.js play <story.md> [--debug]
```

- `overview` 打印 Section 树：`-i` 显示显式 id，`-w` 显示累计字数（含子 Section），`-d` 限制深度；无标题的 Section 并入最近的有标题祖先显示。终检时用它核对 id、层级与字数分布。
- `play` 在终端试玩：`--debug` 在每次渲染前打印当前路径与合并后的 scope，用来核对变量。
- 命令因环境问题无法执行时跳过，改用人工核对。
