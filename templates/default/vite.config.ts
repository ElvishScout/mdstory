import path from "node:path";

import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { viteSingleFile } from "vite-plugin-singlefile";

import { injectMdstory } from "../../plugins/vite-inject-mdstory.ts";

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    injectMdstory({ story: path.resolve(__dirname, "placeholder.md") }),
    svelte(),
    tailwindcss(),
    viteSingleFile(),
  ],
  base: "./",
});
