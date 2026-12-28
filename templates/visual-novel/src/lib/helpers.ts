import type { Asset, HelperMap } from "../../../../src";
import { createElementHtml, type HtmlAttrs } from "../../../../src/utils";
import type { VisualNovelEnv } from "./env";
import type { BackgroundTransition } from "./stage";

function isAsset(value: unknown): value is Asset {
  return typeof value === "object" && value !== null && typeof (value as Asset).url === "string";
}

/** Extra helpers available to stories in the visual novel page. */
export const customHelpers: HelperMap<VisualNovelEnv> = {
  embed({ args, options, escape }) {
    let asset = args[0] as Asset | string | undefined;
    if (typeof asset === "string") {
      asset = { url: asset };
    }
    const attrs: HtmlAttrs = {
      width: options.width,
      height: options.height,
      data: options.url ?? asset?.url,
      type: options.mime ?? asset?.mime,
    };
    const html = createElementHtml("object", attrs);
    if (options.label !== undefined) {
      return {
        text: `<figure>${html}<figcaption>${escape(options.label)}</figcaption></figure>`,
        raw: true,
      };
    }
    return { text: html, raw: true };
  },
  preset({ args, options, children }, env) {
    const name = args[0];
    const use = options.use;
    if (typeof name !== "string") {
      throw new Error("{{preset}} expects a preset name");
    }
    if (use !== undefined && typeof use !== "string") {
      throw new Error("{{preset}} use must be a string");
    }
    env.stageManager.preset(
      name,
      () => {
        children?.();
      },
      { use },
    );
    return undefined;
  },
  stage({ options }, env) {
    const use = options.use;
    if (use !== undefined && typeof use !== "string") {
      throw new Error("{{stage}} use must be a string");
    }
    const isolated = options.isolated;
    if (isolated !== undefined && typeof isolated !== "boolean") {
      throw new Error("{{stage}} isolated must be a boolean");
    }
    env.stageManager.stage({ use, isolated });
    return undefined;
  },
  /**
   * Switches the page background to an asset; `null` clears it. Renders nothing.
   * `transition="fade"` crossfades from the background on screen; `"none"`, like
   * leaving it out, switches instantly. `duration` is the length of the fade in
   * milliseconds.
   */
  background({ args, options }, env) {
    const asset = args[0];
    if (asset !== null && !isAsset(asset)) {
      throw new Error("{{background}} expects an asset or null");
    }
    const transition = options.transition as BackgroundTransition | undefined;
    if (transition !== undefined && transition !== "none" && transition !== "fade") {
      throw new Error('{{background}} transition must be "none" or "fade"');
    }
    const duration = options.duration as number | undefined;
    if (duration !== undefined && (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0)) {
      throw new Error("{{background}} duration must be a positive number of milliseconds");
    }
    if (duration !== undefined && transition !== "fade") {
      throw new Error('{{background}} duration needs transition="fade"');
    }
    env.stageManager.background(asset, { transition, duration });
    return undefined;
  },
};
