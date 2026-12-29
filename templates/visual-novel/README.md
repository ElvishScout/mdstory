# MdStory 视觉小说模板

MdStory 内置的视觉小说网页播放器模板，使用 Svelte 5、TypeScript、Vite 与 Tailwind CSS 构建。

```bash
npx mdstory build story.md -t visual-novel
```

## 播放行为

本模板是全屏的单页播放器：

- **全屏显示**：页面本身不滚动，内容过长时在文字框内部滚动。
- **不保留历史**：只显示当前 section，翻页时替换上一节的内容。
- **文字框位置固定**：文字框底边固定在页面中下方，不随文字高度变化；内容增加时向上扩展，超过下半屏后在框内滚动。
- **手动翻页**：没有输入和选项的 section 也会停留，点击画面或按 Enter / 空格翻到下一节。
- **选项**：当前页有选项时，只有点击选项才会前进，点击画面其它位置不翻页。
- **空内容**：文本为空或只有空白的 section 不显示文字框。
- **空 section**：文本为空白、没有输入、没有选项且有子 section 时自动跳过，直接进入第一个子 section。
- **故事结束**：最后一节留在画面上，其中的输入与选项被禁用。

本模板没有标题栏、存档与读档，也不接受模板选项。

## 分页

视觉小说常把一段文字拆成多页。在 section 中使用 Markdown 分隔线（`---`、`***`、`___`）：分隔线之后的正文成为一个无标题的子 section，播放时单独翻页。

```markdown
她推开门，屋里没有人。

---

桌上的茶还冒着热气。

---

「有人吗？」她轻声问。
```

- 分隔线前后需要空行；`---` 直接写在文本行下面会被解析为 setext 标题，而不是分隔线。
- 分隔线本身不显示；紧跟在标题后面的分隔线让标题独占一页。
- 裸写的 `<hr/>` 按普通内容显示。
- 每个分页都是独立的 section：有自己的 scope 层（进入时清空），其中的 `<script>` 在翻到这一页时执行，`{{input}}` 在离开这一页时提交，后续页面可以读取前面页面填写的值。
- 连续的分隔线或首尾的分隔线会留下空页。

## 额外的 Handlebars helper

在 MdStory 内置 helper 之外，本模板提供以下 helper。

### `{{embed}}`

与默认模板相同，嵌入外部资源并渲染为 `<object>` 元素：

```markdown
{{embed "image.png"}}

{{embed "chart.svg" width=400 height=300 label="流程图"}}

{{embed url="https://example.com/file.pdf" mime="application/pdf"}}
```

| 参数               | 说明                                                |
| ------------------ | --------------------------------------------------- |
| 第一个位置参数     | 资源 URL 或 scope 中的 Asset 对象                   |
| `url`              | 资源地址，可覆盖位置参数                            |
| `mime`             | MIME 类型                                           |
| `width` / `height` | 尺寸                                                |
| `label`            | 若提供，则包装在 `<figure>` 中并显示 `<figcaption>` |

### `{{#preset}}` 与 `{{stage}}`

舞台状态保存在 section 的 scope 层中，并随 section 的进入和离开恢复。子 section 继承外层舞台，同名设置覆盖外层；离开子 section 后恢复外层舞台。`isolated` 切断向外层的继承。

```markdown
{{#preset "night"}}
{{background night transition="fade" duration=1200}}
{{/preset}}

{{#preset "rainy" use="night"}}
{{background rain}}
{{/preset}}

{{stage use="night"}}

{{stage isolated=true}}

{{stage use="rainy" isolated=true}}
```

| helper                                        | 说明                                                                                                                                                             |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{{#preset "name"}}...{{/preset}}`            | 在当前 section 的 scope 层定义或更新名为 `name` 的预设；块内的舞台 helper 写入该预设。`name` 必须是字符串，不能在另一个预设内定义预设。                          |
| `{{#preset "name" use="base"}}...{{/preset}}` | 以预设 `base` 的副本作为新预设的初始舞台：未在块内覆盖的设置继承自 `base`，修改不会影响 `base`。预设从当前 section 及其祖先的 scope 层查找；找不到基预设时抛错。 |
| `{{stage use="name"}}`                        | 以预设 `name` 的副本作为当前 section 的舞台。预设从当前 section 及其祖先的 scope 层查找，不受 `isolated` 影响；找不到预设时抛错。                                |
| `{{stage isolated=true}}`                     | 当前 section 使用独立舞台，继承合并在这一层停止，不再读取外层舞台。                                                                                              |

`isolated=true` 可以与 `use` 同时使用，以预设作为初始舞台并切断外层继承。`{{stage}}` 不带参数时在当前 section 的层中创建空舞台，仍继承外层设置。

### `{{background}}`

切换当前舞台的背景：传入一个 Asset 时设置背景，传入 `null` 时清空背景。helper 本身不渲染任何内容，默认模板与 CLI 都不提供该 helper。

```markdown
{{background cave}}

{{background cave transition="fade"}}

{{background cave transition="fade" duration=1200}}

{{background null}}
```

| 参数           | 说明                                                    |
| -------------- | ------------------------------------------------------- |
| 第一个位置参数 | scope 中的 Asset 对象，或 `null`                        |
| `transition`   | 切换动画：`"fade"` 渐变；`"none"` 或不传则立即切换      |
| `duration`     | 渐变时长，单位毫秒；只能与 `transition="fade"` 一起使用 |

- 背景铺满整个画面，位于文字框之下。
- 背景属于当前 stage：没有新的 `{{background}}` 覆盖时保持当前值；子 section 的覆盖随离开恢复外层；重新开始播放时清空。
- 除 Asset 与 `null` 之外的任何值（包括不传参数）都会抛错；`transition` 只接受 `"fade"` 与 `"none"`。
- `duration` 必须是正的有限毫秒数，并且必须搭配 `transition="fade"`，否则抛错；不传时默认 600 毫秒。
- 渐变时新背景位于旧背景下方，旧背景逐渐变透明；新背景加载完成之前，旧背景保持不透明，不会闪出空白。

### `{{sprite}}`

在舞台上放置、更新或隐藏具名立绘：传入 Asset 时设置图片，其余属性按需覆盖。helper 本身不渲染任何内容，默认模板与 CLI 都不提供该 helper。

```markdown
{{sprite "hero" hero left="20%" bottom=0 height="80%" transition="translate"}}

{{sprite "hero" left="55%"}}

{{sprite "hero" show=false}}

{{sprite "hero" null}}
```

| 参数                                                     | 说明                                                                        |
| -------------------------------------------------------- | --------------------------------------------------------------------------- |
| 第一个位置参数                                           | 立绘名称，字符串                                                            |
| 第二个位置参数 / `asset`                                 | scope 中的 Asset 对象，或 `null`；`asset` 选项优先于位置参数                |
| `width` / `height` / `left` / `top` / `right` / `bottom` | 尺寸与位置；数字按 CSS 像素（px），字符串原样作为 CSS 值（如 `"20%"`）      |
| `show`                                                   | 是否显示，默认 `true`；`false` 时不渲染                                     |
| `transition`                                             | 位置与尺寸变化的过渡动画：`"translate"` 平滑过渡；`"none"` 或不传则立即变化 |

- 立绘位于背景之上、文字框之下，不接收指针事件，不能拖动；同一舞台中按名称出现顺序叠放，后出现的在上。
- 同名立绘在同一个舞台层内按字段合并：后续 `{{sprite}}` 只覆盖显式传入的字段。舞台快照跨层按名称合并，子 section 修改同名立绘只影响该子 section，离开后恢复外层；重新开始播放时清空。
- 传入 `null` 作为资源会清除该立绘的图片，不再显示；`show=false` 隐藏立绘但保留已设置的图片与位置尺寸，之后 `show=true` 会恢复显示。
- `transition="translate"` 会在位置或尺寸字段变化时（包括离开子 section 恢复外层值时）以 400 毫秒缓动过渡；显示与隐藏立即生效。
- 立绘名称不能是保留字（如 `__proto__`、`constructor`、`prototype`）；参数类型错误、未知 `transition` 或非有限数字都会抛错。

## 故事与选项

模板通过 `useInjected()` 获取要播放的故事，并在挂载播放器前应用舞台插件：

```ts
const { story } = await useInjected();
const injectedStory = story.use(stagePlugin());
```

`StoryPlayer` 接收应用了 `stagePlugin()` 的 `StageStory`。

## 本地开发

开发模板本身时，使用占位故事启动 Vite：

```bash
cd templates/visual-novel
npm install
npm run dev
```

`vite.config.ts` 将 `placeholder.md` 解析为开发模式下的故事来源；构建产物使用同一套模板代码。占位故事演示了分页、输入、`{{background}}` 与 `{{sprite}}`（背景和立绘是写在 frontmatter `assets` 里的内联 SVG）。

修改 `placeholder.md` 或 `src/` 下的源码时，Vite 会热更新。

构建模板产物（`mdstory build` 使用的模板）：

```bash
npm run build
```

产物输出到 `dist/index.html`，CSS/JS 内联为单文件；直接打开时显示占位故事。

## 文件结构

```
templates/visual-novel/
├── index.html              # HTML 入口
├── placeholder.md          # 本地开发时的占位故事
├── src/
│   ├── main.ts             # 挂载应用
│   ├── App.svelte          # 顶层：调用 useInjected() 并挂载播放器
│   ├── components/
│   │   ├── StoryPlayer.svelte  # 单节渲染与翻页交互
│   │   └── FcInput.svelte      # <fc-input> 自定义元素
│   ├── lib/
│   │   ├── helpers.ts      # 本模板额外的 Handlebars helper（{{embed}}）
│   │   └── utils.ts        # HTML 处理工具
│   ├── assets/icons/       # 组件用到的图标
│   └── app.css             # Tailwind CSS 与文字框样式
└── vite.config.ts          # 解析 placeholder.md 作为 dev 故事来源，打包为单文件
```

舞台、预设、背景、立绘与对应 helper 封装在项目根目录的 `src/plugins/stage/` 中，由 `stagePlugin()` 注入到故事。

关于 MdStory 的故事语法与 CLI 用法，请参阅[项目根目录的文档](../../README.zh-CN.md)。
