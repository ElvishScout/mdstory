# MdStory 视觉小说模板

MdStory 内置的视觉小说网页播放器模板，基于 Svelte 5 + TypeScript + Vite + Tailwind CSS 构建。

```bash
npx mdstory build story.md -t visual-novel
```

## 播放行为

与默认模板相比，本模板是全屏的单页播放器：

- **全屏显示**：页面本身不滚动，内容过长时只在文字框内部滚动。
- **不保留历史**：只显示当前 section，翻页后上一节的内容被替换。
- **文字位于页面中下方**：文字框底边固定在画面中下方，不随文字高度变化；内容变多时向上生长，超过下半屏后在框内滚动。
- **不自动翻页**：连续的无输入、无选项的 section 也会停留，只有点击画面（或按 Enter / 空格）才翻到下一节。
- **选项**：当前页有选项时只有点击选项才会前进，点击画面其它位置不会翻页，也不会跳过选择。
- **故事结束**：最后一节留在画面上，其中的输入与选项被禁用。

本模板没有标题栏、存档与读档，也不接受模板选项。

## 分页

视觉小说常把一段话拆成好几页。在 section 里用顶层的分隔线（Markdown 的 `---`、`***`、`___`）把内容拆开：分隔线之后的正文成为一个无标题的子 section，播放时单独翻到它。

```markdown
她推开门，屋里没有人。

---

桌上的茶还冒着热气。

---

「有人吗？」她轻声问。
```

- `---` 前后要空行，否则 Markdown 会把它当成上一行的标题下划线。
- 分隔线本身不显示；紧跟在标题后面的分隔线让标题独占一页。
- 只有顶层的分隔线才算分页，嵌在引用、列表等容器里的照常显示；裸写的 `<hr/>` 不算，照常显示。
- 每一页都是一个独立的 section：有自己的 scope 层（进入时清空），其中的 `<script>` 在翻到这一页时执行，`{{input}}` 在离开这一页时提交。所以后面一页能看到前面一页填的值。
- 连续、首尾的分隔线会留下空页。

## 额外的 Handlebars helper

本模板在 MdStory 内置 helper 之外，还提供了与默认模板相同的 `{{embed}}`，用于嵌入外部资源（渲染为 `<object>` 元素）：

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

### {{preset}} / {{stage}}

舞台状态按 section 的 scope 层保存，并随 section 生命周期自动恢复。子 section 默认继承外层的舞台，内层同名设置覆盖外层设置，离开后恢复；`isolated` 会切断向外层的继承。

```markdown
{{#preset "night"}}
{{background night transition="fade" duration=1200}}
{{/preset}}

{{stage use="night"}}

{{stage isolated=true}}
```

| helper                  | 说明                                                                       |
| ----------------------- | -------------------------------------------------------------------------- |
| `{{#preset "name"}}...{{/preset}}` | 在当前 section 的 scope 中定义名为 `name` 的预设；块内 helper 写入预设    |
| `{{stage use="name"}}`  | 以预设 `name` 的副本开始当前 section 的舞台；预设可由外层 section 定义，且不受 `isolated` 影响 |
| `{{stage isolated=true}}` | 当前 section 使用独立舞台，`snapshot()` 不再向外层 scope 穿透              |

`StageManager.snapshot()` 返回当前位置合并后的 `Stage` 快照（深拷贝），供播放器读取当前背景。

### {{background}}

切换页面背景：本模板独有，默认模板与 CLI 都不提供。传入一个 Asset 即切换背景，传入 `null` 清空背景；helper 本身不渲染任何内容。

```markdown
{{background cave}}

{{background cave transition="fade"}}

{{background cave transition="fade" duration=1200}}

{{background null}}
```

| 参数           | 说明                                                     |
| -------------- | -------------------------------------------------------- |
| 第一个位置参数 | scope 中的 Asset 对象，或 `null`                         |
| `transition`   | 切换动画：`"fade"` 渐变；`"none"` 或不传则立即切换       |
| `duration`     | 渐变时长，单位毫秒；只能与 `transition="fade"` 一起用    |

- 背景铺满整个画面，位于文字框之下。
- 背景属于当前 stage：没有新的 `{{background}}` 覆盖时一直保持；覆盖它的 stage 随 section 离开后恢复外层；重新开始播放时清空。
- 除 Asset 与 `null` 之外的任何值（包括不传参数）都会抛错；`transition` 目前只接受 `"fade"` 与 `"none"`。
- `duration` 必须是正数（毫秒），且必须搭配 `transition="fade"`，否则抛错；不传时默认 600 毫秒。
- 渐变的做法：把新背景垫在旧背景下面，再让上面的旧背景逐渐变透明；新背景加载完成之前，旧背景保持不透明，不会闪出空白。

舞台与背景能力通过 `env.stageManager` 提供，所以也可以在 hook 或故事自定义 helper 里直接调用：

```js
export default {
  onEnter(_param, env) {
    env.stageManager.stage({ use: "night" });
    env.stageManager.background(this.bg, { transition: "fade", duration: 1200 });
  },
};
```

`env.stageManager` 只存在于本模板的播放器中；其它宿主传入的 `env` 里没有它。

## 故事与选项

模板通过 `useInjected()` 拿到要播放的故事：

```ts
const { story } = await useInjected();
```

`story` 是已构建好的 `Story`，交给 `StoryPlayer` 即可。

## 本地开发

开发模板本身时，使用占位故事启动 Vite：

```bash
cd templates/visual-novel
npm install
npm run dev
```

`vite.config.ts` 会解析 `placeholder.md` 作为 dev 下的故事来源，模板代码与构建产物完全一致。占位故事演示了分页、输入与 `{{background}}`（三张背景是写在 frontmatter `assets` 里的内联 SVG）。

修改 `placeholder.md` 或 `src/` 下的源码，Vite 会热更新。

构建产物（`mdstory build` 实际使用的模板）：

```bash
npm run build
```

产物输出到 `dist/index.html`，CSS/JS 会被内联为单文件；直接打开时展示 placeholder 故事。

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
│   │   ├── helpers.ts      # 本模板额外的 Handlebars helper
│   │   ├── env.ts          # 本模板通过 env 暴露给故事的服务
│   │   ├── stage.ts        # 舞台、预设与背景状态管理
│   │   └── utils.ts        # HTML 处理工具
│   ├── assets/icons/       # 组件用到的图标
│   └── app.css             # Tailwind CSS 与文字框样式
└── vite.config.ts          # 解析 placeholder.md 作为 dev 故事来源，打包为单文件
```

关于 MdStory 的故事语法与 CLI 用法，请参阅项目根目录的文档。
