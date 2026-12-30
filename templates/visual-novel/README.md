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
- **手动翻页**：没有输入和选项的 section 也会停留，点击画面或按 Enter / 空格翻到下一节；stage 动作尚未跑完时也会照常翻页。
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

### Stage 模型

Stage helper 由 `stagePlugin()` 提供，默认模板与 CLI 不提供。所有 stage helper 只记录动作，不渲染内容。

Section 渲染时，stage helper 按出现顺序记录动作。Step 生成且 session snapshot 保存后，管理器逐个处理动作，将改动写入所属 scope 的 `$stage`，同时生成重放列表。全部改动写完后，管理器按顺序调用宿主适配器。重放不修改 `$stage`。

除 `{{wait}}` 外，重放不等待适配器返回的 Promise。背景切换、sprite 创建与移动可同时进行，被拒绝的 Promise 会作为 stage 错误抛出。`{{wait}}` 通过 `AbortController` 等待。翻页时中止等待，旧重放中的剩余动作仍按顺序调用适配器，完成后调用可选的 `finishAnimations()`，再进入下一节。正常播放与提前翻页得到一致的最终 stage 状态。

`{{stage}}` 在当前 section 创建或替换一层。背景与 sprite 操作写入当前路径上最近的已有层。路径上还没有层时，管理器在故事根节点（`scopes[""]`）隐式建层，因此这些修改会跨一级章节保留。

每个 scope 的 `$stage` 只保存本层增量。未设置 `background` 时继承外层背景，设为 `null` 时清空背景。`sprites` 是按创建顺序保存改动的 Map，包含 `asset` 的条目表示创建或替换，只含位置等字段的条目表示修改，`null` 表示删除。

读取时沿当前路径从外向内合并，遇到 `isolated=true` 就先清空已继承的状态，再合并本层及更内层的改动。删除继承的 sprite 只在本层遮住它。Section 退出后，其层不再参与合并，外层状态自然恢复。最后一层退出时清空背景和 sprite。

Sprite 归属于当前 stage，不因创建或修改它的子 section 退出而删除。同名 sprite 再次创建时，若旧 sprite 可见，先调用 `deleteSprite`，再创建新 sprite 并置于最上层。

`session.save()` 保存当前 section 渲染前的 scope。恢复存档时，管理器沿当前路径合并各层的 `$stage`，通过适配器重建背景与可见 sprite，再重新渲染当前 section。宿主适配器的实际显示与动画状态不写入存档。

### `{{#preset}}` 与 `{{stage}}`

预设是一组按顺序记录的 stage 动作，可在当前 section 及其子 section 中复用：

```markdown
{{#preset "night"}}
{{background night transition="fade" duration=1200}}
{{sprite "hero" hero left="20%" bottom=0 height="80%"}}
{{/preset}}

{{#preset "rainy" use="night"}}
{{wait 600}}
{{move "hero" left="55%" transition="translate"}}
{{/preset}}

{{stage use="night"}}
```

| helper                                        | 说明                                                                                                                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{{#preset "name"}}...{{/preset}}`            | 在当前 section 的 scope 层定义或更新名为 `name` 的预设；块内的 stage helper 记录为操作序列，不立即执行。`name` 必须是字符串，不能在另一个预设内定义预设。           |
| `{{#preset "name" use="base"}}...{{/preset}}` | 以预设 `base` 操作序列的副本作为新预设的初始内容，块内的操作追加在其后，修改不影响 `base`。预设从当前 section 及其祖先的 scope 层查找；找不到 `base` 时抛错。       |
| `{{stage}}`                                   | 在当前 section 创建或替换一层，默认继承外层的 background 与 sprite。无外层时从空状态开始。                                                                         |
| `{{stage use="name"}}`                        | 创建新 stage，并按顺序应用预设 `name` 的操作序列。预设查找方式与上面相同，找不到预设时抛错。                                                                       |
| `{{stage isolated=true}}`                     | 创建 isolated 的新 stage，不继承外层 stage，从空状态开始。可和 `use` 一起使用。                                                                                     |

预设定义不产生 stage 动作。`{{stage}}`、`{{stage use="..."}}` 与 `{{stage isolated=true}}` 可和其他 stage helper 混写，执行顺序与模板中的出现顺序一致；`use` 与 `isolated` 均可省略。

### `{{background}}`

切换当前 stage 的背景：传入一个 Asset 时设置背景，传入 `null` 时清空背景。

```markdown
{{background cave}}

{{background cave transition="fade"}}

{{background cave transition="fade" duration=1200}}

{{background null}}
```

| 参数           | 说明                                                    |
| -------------- | ------------------------------------------------------- |
| 第一个位置参数 | Scope 中的 Asset 对象，或 `null`                        |
| `transition`   | 切换动画：`"fade"` 渐变；`"none"` 或不传则立即切换      |
| `duration`     | 渐变时长，单位毫秒；只能与 `transition="fade"` 一起使用 |

- 背景铺满整个画面，位于所有 sprite 和文字框下方。
- 背景在动作重放时设置；离开子 section 不会修改外层 stage 的背景，内层 stage 的覆盖随内层退出恢复。顶层 stage 所属 section 退出时清空背景，后续可通过 `{{background}}` 重新设置。
- 除 Asset 与 `null` 之外的任何值（包括不传参数）都会抛错；`transition` 只接受 `"fade"` 与 `"none"`。
- `duration` 必须是正的有限毫秒数，并且必须搭配 `transition="fade"`，否则抛错；不传时默认 600 毫秒。
- 渐变时新背景位于旧背景下方，旧背景逐渐变透明；新背景加载完成之前，旧背景保持不透明，不会闪出空白。

### `{{sprite}}`

在当前 stage 上创建一个具名 sprite，只负责创建；位置、尺寸、过渡和显示状态更新使用 `{{move}}`，删除使用 `{{delete}}`。

```markdown
{{sprite "hero" hero left="20%" bottom=0 height="80%"}}

{{sprite "ghost" hero left="60%" bottom=0 height="80%" show=false}}
```

| 参数                                                     | 说明                                                                        |
| -------------------------------------------------------- | --------------------------------------------------------------------------- |
| 第一个位置参数                                           | Sprite 名称，字符串                                                         |
| 第二个位置参数 / `asset`                                 | Scope 中的 Asset 对象；`asset` 选项优先于位置参数                           |
| `width` / `height` / `left` / `top` / `right` / `bottom` | 尺寸与位置；数字按 CSS 像素（px），字符串原样作为 CSS 值（如 `"20%"`）      |
| `transition`                                             | 位置与尺寸变化的过渡动画：`"translate"` 平滑过渡；`"none"` 或不传则立即变化 |
| `duration`                                               | `"translate"` 过渡时长，单位毫秒；只能与 `transition="translate"` 一起使用  |
| `show`                                                   | 初始是否显示，默认 `true`；`false` 时只记录状态，不调用适配器创建           |

- Sprite 位于背景之上、文字框之下，不接收指针事件，不能拖动；同一 stage 中按创建顺序叠放，后创建的在上层。
- Sprite 必须传入 Asset；生命周期与当前 stage 绑定，创建后使用 `{{move}}` 更新位置、尺寸与显示状态，使用 `{{delete}}` 删除。
- `duration` 必须是正的有限毫秒数，并且必须搭配 `transition="translate"`，否则抛错；不传时默认 400 毫秒。

### `{{move}}`

更新当前 stage 上已有的具名 sprite：移动、缩放、切换过渡或显示/隐藏；只覆盖显式传入的字段。

```markdown
{{move "hero" left="55%" transition="translate"}}

{{move "hero" top="10%" height="60%" transition="translate" duration=800}}

{{move "hero" show=false}}

{{move "hero" show=true}}
```

| 参数                                                     | 说明                                                                       |
| -------------------------------------------------------- | -------------------------------------------------------------------------- |
| 第一个位置参数                                           | Sprite 名称，字符串                                                        |
| `width` / `height` / `left` / `top` / `right` / `bottom` | 新的尺寸与位置；数字按 CSS 像素（px），字符串原样作为 CSS 值               |
| `transition`                                             | 变化动画：`"translate"` 平滑过渡；`"none"` 关闭过渡；不传时沿用已有设置    |
| `duration`                                               | `"translate"` 过渡时长，单位毫秒；只能与 `transition="translate"` 一起使用 |
| `show`                                                   | 显示或隐藏 sprite；隐藏时保留状态                                          |

- `transition="translate"` 会在位置或尺寸字段变化时以缓动过渡，时长由 `duration` 指定，默认 400 毫秒。
- `duration` 必须是正的有限毫秒数，并且必须搭配 `transition="translate"`，否则抛错。
- `show=false` 对可见 sprite 调用适配器的 `deleteSprite` 隐藏并保留状态；隐藏期间的 `{{move}}` 只更新 `$stage` 推演结果，不调用适配器；`show=true` 使用最新状态调用 `createSprite`。
- Sprite 名称不存在时不做任何事；移动不改变 sprite 的叠放顺序或图片。
- 名称不能是保留字（如 `__proto__`、`constructor`、`prototype`）；参数类型错误、未知 `transition` 或非有限数字都会抛错。

### `{{delete}}`

从当前 stage 删除具名 sprite。

```markdown
{{delete "hero"}}
```

| 参数           | 说明                |
| -------------- | ------------------- |
| 第一个位置参数 | Sprite 名称，字符串 |

- 删除不存在的 sprite 不会抛错；可在当前 stage 后续不再需要该 sprite 时提前删除。
- 删除可见 sprite 时调用适配器 `deleteSprite`。删除隐藏中的 sprite 时只在本层记录删除操作。

### `{{wait}}`

暂停 stage 动作队列指定毫秒数，让后续 stage 动作延后执行。

```markdown
{{background hall transition="fade"}}
{{wait 800}}
{{move "hero" left="55%" transition="translate"}}
```

| 参数                        | 说明                       |
| --------------------------- | -------------------------- |
| 第一个位置参数 / `duration` | 等待时长，非负的有限毫秒数 |

- `{{wait}}` 只暂停当前重放中排在它后面的动作，不延迟当前 section 的文字显示，也不阻止玩家翻页。
- 翻页时跳过剩余等待，按顺序执行后续动作。停止播放时取消后续动作，并清理仍在画面上的 sprite。

## 宿主适配器与生命周期

宿主实现 `StageAdapter`，通过 `session.play()` 的 `stageAdapter` 选项传入：

```ts
const stageAdapter = {
  setBackground(asset, options) {
    /* 切换背景 */
  },
  createSprite(name, options) {
    /* 创建 sprite */
  },
  moveSprite(name, options) {
    /* 移动或缩放 sprite */
  },
  deleteSprite(name) {
    /* 删除或隐藏 sprite */
  },
  finishAnimations() {
    /* 立即结束当前动画 */
  },
  start() {
    /* 播放开始：可清空 stage */
  },
  stop() {
    /* 播放结束或停止：可清理宿主资源 */
  },
};

session.play({ adapter: "html", stageAdapter });
```

`finishAnimations`、`start` 与 `stop` 是可选回调；`{{wait}}` 在重放内部计时，不经过适配器。`finishAnimations` 用于立即结束当前动画，停止播放时也会调用。`start` 在播放循环开始、任何动作执行之前调用。`stop` 在播放结束或停止时调用；此时管理器已中止重放并用 `deleteSprite` 清理剩余可见 sprite。

`src/plugins/stage/` 中的 `StageAdapter`、`BackgroundOptions`、`SpriteOptions` 与 `SpriteTransform` 定义了适配器参数类型；`StageManager` 通过 `env.stageManager` 提供给 section hook 与故事自定义 helper，可直接调用 `background`、`createSprite`、`moveSprite`、`deleteSprite`、`wait`、`preset` 与 `stage` 追加动作。

## 故事与播放器

模板通过 `useInjected()` 获取故事，并在挂载播放器前应用 stage 插件：

```ts
const { story } = await useInjected();
const injectedStory = story.use(stagePlugin());
```

应用插件后的故事类型为 `Story<[StagePlugin]>`，`play()` 与 `session().play()` 的选项类型自动要求传入 `StagePlayOptions` 中的 `stageAdapter`。`StoryPlayer` 接收 `Story<[StagePlugin]>` 并负责播放流程、翻页交互与文本表单；stage 渲染与 `StageAdapter` 实现在 `Stage.svelte` 中，当前 section 的文字框、HTML 处理与表单提交由 `TextPanel.svelte` 负责。

## 本地开发

开发模板本身时，使用占位故事启动 Vite：

```bash
cd templates/visual-novel
npm install
npm run dev
```

`vite.config.ts` 将 `placeholder.md` 解析为开发模式下的故事来源；构建产物使用同一套模板代码。占位故事演示了分页、输入、`{{background}}`、`{{sprite}}`、`{{move}}`、`{{delete}}` 与 `{{wait}}`（背景和 sprite 是写在 frontmatter `assets` 里的内联 SVG）。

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
│   │   ├── StoryPlayer.svelte  # 播放流程、翻页交互与文本/stage 组合
│   │   ├── Stage.svelte        # 背景与 sprite 渲染及 StageAdapter 实现
│   │   ├── TextPanel.svelte    # 当前 section 的文字框与表单提交
│   │   └── FcInput.svelte      # <fc-input> 自定义元素
│   ├── lib/
│   │   ├── animations.ts   # 动画管理
│   │   ├── helpers.ts      # 本模板额外的 Handlebars helper（{{embed}}）
│   │   └── utils.ts        # HTML 处理工具
│   ├── assets/icons/       # 组件用到的图标
│   └── app.css             # Tailwind CSS 与文字框样式
└── vite.config.ts          # 解析 placeholder.md 作为 dev 故事来源，打包为单文件
```

Stage、预设、背景、sprite 与对应 helper 封装在项目根目录的 `src/plugins/stage/` 中，由 `stagePlugin()` 注入到故事；宿主通过 `session.play()` 的 `stageAdapter` 选项传入 stage 适配器。

关于 MdStory 的故事语法与 CLI 用法，请参阅[项目根目录的文档](../../README.zh-CN.md)。
