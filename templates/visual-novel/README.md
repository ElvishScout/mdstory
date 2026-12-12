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

视觉小说常把一段话拆成好几页。在 section 里用顶层的分隔线（Markdown 的 `---`、`***`，或直接写 `<hr/>`）把内容拆开，渲染结果仍属同一个 section，但会被拆成多页，点击挨个展示；翻到最后一页后再点击，才进入下一个 section。

```markdown
她推开门，屋里没有人。

---

桌上的茶还冒着热气。

---

「有人吗？」她轻声问。
```

- `---` 前后要空行，否则 Markdown 会把它当成上一行的标题下划线。
- 分隔线前后各自成页，section 的标题也算内容：紧跟在标题后面的分隔线会让标题独占一页。
- 分隔线本身不显示；首尾或连续的分隔线不会留下空白页。
- 只有顶层的分隔线才算分页，嵌在引用、列表等容器里的 `<hr>` 照常显示。
- 各页同属一个表单：翻页不会提交，在最后一页提交时，前面各页填写的输入会一并提交。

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

`vite.config.ts` 会解析 `placeholder.md` 作为 dev 下的故事来源，模板代码与构建产物完全一致。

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
│   │   └── utils.ts        # HTML 处理工具
│   ├── assets/icons/       # 组件用到的图标
│   └── app.css             # Tailwind CSS 与文字框样式
└── vite.config.ts          # 解析 placeholder.md 作为 dev 故事来源，打包为单文件
```

关于 MdStory 的故事语法与 CLI 用法，请参阅项目根目录的文档。
