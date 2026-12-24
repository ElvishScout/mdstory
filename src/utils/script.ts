import type { HelperMap } from "../core/adapter.js";
import type { SectionModule } from "../core/section.js";
import { isDangerousKey } from "./object.js";

function getScriptModuleId(index: number, sectionPath?: string[]) {
  let moduleId = "section";
  if (sectionPath && sectionPath.length) {
    moduleId += `.${sectionPath.join(".")}`;
  }
  moduleId += `.index.${index}`;
  return moduleId;
}

async function importScriptModule(script: string, id?: string): Promise<SectionModule> {
  if (!script.trim()) {
    return {};
  }

  const uint8 = new TextEncoder().encode(script);
  const binary = String.fromCharCode(...uint8);
  const url = "data:text/javascript;charset=utf-8;base64," + btoa(binary) + (id ? `#id_${id}` : "");
  const module = (await import(/* @vite-ignore */ url)) as { default?: SectionModule };
  return module.default ?? {};
}

/**
 * Imports every `<script>` block of one section and merges their default
 * exports into a single {@link SectionModule}. A later block overrides a hook
 * of the same name; `helpers` maps are combined instead.
 */
export async function mergeScripts(scripts: string[], sectionPath?: string[]): Promise<SectionModule> {
  const modules = await Promise.all(
    scripts.map(async (script, i) => {
      const moduleId = getScriptModuleId(i, sectionPath);
      return await importScriptModule(script, moduleId);
    }),
  );

  const merged: SectionModule = {};
  const helperMaps: HelperMap[] = [];
  for (const { helpers, ...hooks } of modules) {
    for (const [name, hook] of Object.entries(hooks)) {
      if (!isDangerousKey(name)) {
        (merged as Record<string, unknown>)[name] = hook;
      }
    }
    if (helpers) {
      helperMaps.push(helpers);
    }
  }
  if (helperMaps.length) {
    const combined: HelperMap = {};
    for (const helperMap of helperMaps) {
      for (const [name, fn] of Object.entries(helperMap)) {
        if (isDangerousKey(name)) {
          throw new Error(`Custom helper name is reserved by MdStory: ${name}`);
        }
        combined[name] = fn;
      }
    }
    merged.helpers = combined;
  }
  return merged;
}
