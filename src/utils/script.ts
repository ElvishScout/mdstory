import type { HelperMap } from "../core/adapter.js";
import type { SectionModule } from "../core/section.js";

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
    Object.assign(merged, hooks);
    if (helpers) {
      helperMaps.push(helpers);
    }
  }
  if (helperMaps.length) {
    merged.helpers = Object.assign({}, ...helperMaps);
  }
  return merged;
}
