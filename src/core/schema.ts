import { z } from "zod";
import mime from "mime/lite";

import type { HelperFn, HelperMap } from "./adapter.js";
import type { Scope } from "./definitions.js";
import type { SectionModule } from "./section.js";

const AuthorObjectSchema = z.object({
  name: z.string(),
  email: z.email().optional(),
});
const AuthorSchema = z.union([z.string().transform((name) => AuthorObjectSchema.parse({ name })), AuthorObjectSchema]);

/** Validator for {@link Scope}. */
const ScopeSchema: z.ZodType<Scope> = z.record(z.string(), z.any());

const AssetObjectSchema = z.object({
  url: z.string(),
  mime: z.string().optional(),
});
const AssetSchema = z.union([
  z.string().transform((url) => {
    const extension = url.match(/\.[^./\\?#]*(?=[?#]|$)/)?.[0] ?? "";
    return AssetObjectSchema.parse({ url, mime: mime.getType(extension) || undefined });
  }),
  AssetObjectSchema,
]);
const AssetsSchema = z.record(z.string(), AssetSchema);

export const MetadataSchema = z
  .object({
    title: z.string(),
    author: AuthorSchema,
    scope: ScopeSchema,
    assets: AssetsSchema,
  })
  .partial();

/** A referenceable resource file. */
export type Asset = z.infer<typeof AssetSchema>;
/** Named assets available to templates during rendering. */
export type Assets = z.infer<typeof AssetsSchema>;
/** Story metadata (front-matter). */
export type Metadata = z.infer<typeof MetadataSchema>;

/** Validator for {@link HelperMap}. */
const HelperMapSchema = z.record(
  z.string(),
  z.custom<HelperFn>((value) => typeof value === "function"),
) as z.ZodType<HelperMap>;

/** Validator for {@link SectionModule}. */
export const SectionModuleSchema = z
  .object({
    data: z.function(),
    onEnter: z.function(),
    onLeave: z.function(),
    helpers: HelperMapSchema,
  })
  .partial() as z.ZodType<SectionModule>;
