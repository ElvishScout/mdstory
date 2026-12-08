import type { TemplateData } from "../../../src";

declare global {
  interface Window {
    // 由 mdstory build 注入（见 index.html 的 /* __MDSTORY_SCRIPT__ */）；模板 dev 模式下未定义
    MDSTORY?: TemplateData;
  }
}

export {};
