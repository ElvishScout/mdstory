/// <reference path="../src/cli/modules.d.ts" />
import path from "node:path";
import fs from "node:fs/promises";

import type { Plugin } from "vite";

import { parseStorySource, compileStory } from "../src/index.ts";

/** 插件生效的场景。 */
export type InjectMdstoryMode = "dev" | "build" | "both";

export interface InjectMdstoryOptions {
  /** 要注入的 story 源文件路径，相对路径基于当前工作目录解析。 */
  story: string;
  /** 只在 dev（`vite`）或 build（`vite build`）时生效，默认 `"both"`。 */
  mode?: InjectMdstoryMode;
}

/**
 * 把 story 源文件解析后按构建时的约定注入为 window.MDSTORY，模板无需感知注入数据：
 * - dev：每次请求实时解析，文件变化时整页刷新，保证内容始终最新
 * - build：用 `??=` 兜底，产物未被 mdstory build 注入时展示该 story，
 *   被注入时以注入的数据为准（injectTemplateData 的赋值会覆盖它）
 *
 * `mode` 交给 Vite 的 `apply` 实现：不生效的场景下插件整体不参与，
 * dev 下不监听文件、build 下不注入脚本。
 */
export function injectMdstory(options: InjectMdstoryOptions): Plugin {
  const storyFile = path.resolve(options.story);
  const mode = options.mode ?? "both";

  const plugin: Plugin = {
    name: "vite-inject-mdstory",
    async transformIndexHtml() {
      const source = await fs.readFile(storyFile, "utf-8");
      const compiledStory = compileStory(await parseStorySource(source), { format: "html" });
      // 与 injectTemplateData 一致：转义 `<`，避免 JSON 提前结束 <script>
      const data = JSON.stringify({ compiledStory }).replace(/</g, "\\u003c");
      return [
        {
          tag: "script",
          children: `window.MDSTORY ??= ${data};`,
          injectTo: "head",
        },
      ];
    },
    configureServer(server) {
      server.watcher.add(storyFile);
      server.watcher.on("change", (changed) => {
        if (path.resolve(changed) === storyFile) {
          server.ws.send({ type: "full-reload" });
        }
      });
    },
  };

  if (mode !== "both") {
    plugin.apply = mode === "dev" ? "serve" : "build";
  }

  return plugin;
}
