import path from "node:path";
import fs from "node:fs/promises";

import { defineConfig, type Plugin } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { viteSingleFile } from "vite-plugin-singlefile";

import { parseStorySource, compileStory } from "../../src/index.ts";

const placeholderFile = path.resolve(__dirname, "placeholder.md");

// 把 placeholder.md 解析后按构建时的约定注入为 window.MDSTORY，模板无需感知注入数据：
// - dev：每次请求实时解析，文件变化时整页刷新，保证内容始终最新
// - build：用 `??=` 兜底，产物未被 mdstory build 注入时展示 placeholder，
//   被注入时以注入的数据为准（injectTemplateData 的赋值会覆盖它）
function placeholderStory(): Plugin {
  return {
    name: "placeholder-story",
    async transformIndexHtml() {
      const source = await fs.readFile(placeholderFile, "utf-8");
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
      server.watcher.add(placeholderFile);
      server.watcher.on("change", (changed) => {
        if (path.resolve(changed) === placeholderFile) {
          server.ws.send({ type: "full-reload" });
        }
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [placeholderStory(), svelte(), tailwindcss(), viteSingleFile()],
  base: "./",
});
