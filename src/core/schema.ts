import { z } from "zod";
import mime from "mime/lite";

import type { HelperFn } from "./adapter.js";
import type { SectionHooks } from "./section.js";

export const ScopeSchema = z.record(z.any());

const AssetObjectSchema = z.object({
  url: z.string(),
  mime: z.string().optional(),
});

export const AssetSchema = z.union([
  z.string().transform((url) => {
    const extension = url.match(/\.[^./\\?#]*(?=[?#]|$)/)?.[0] ?? "";
    return AssetObjectSchema.parse({ url, mime: mime.getType(extension) || undefined });
  }),
  AssetObjectSchema,
]);
export const AssetsSchema = z.record(AssetSchema);
export const MetadataSchema = z.object({
  title: z.string().optional(),
  author: z.string().optional(),
  email: z.string().optional(),
  scope: ScopeSchema.optional(),
  assets: AssetsSchema.optional(),
});

const hookShape = {
  data: z.function(),
  onEnter: z.function(),
  onLeave: z.function(),
};

export const SectionHooksSchema = z.object(hookShape).partial() as z.ZodType<SectionHooks>;

/** Custom helpers exported by a section script. */
export const StoryHelpersSchema = z.record(z.function()) as z.ZodType<Record<string, HelperFn>>;

/** Section script: hooks plus optional custom helpers. */
export const SectionScriptSchema = z.object({ ...hookShape, helpers: StoryHelpersSchema }).partial();
