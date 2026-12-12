import type { Asset, HelperFn } from "../../../../src";
import { createElementHtml, type HtmlAttrs } from "../../../../src/utils";

/** Extra helpers available to stories in the visual novel page. */
export const customHelpers: Record<string, HelperFn> = {
  embed({ args, options }, context) {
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
        text: `<figure>${html}<figcaption>${context.escape(options.label)}</figcaption></figure>`,
        raw: true,
      };
    }
    return { text: html, raw: true };
  },
};
