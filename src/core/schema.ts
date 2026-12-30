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

export function inferAssetMime(url: string): string | undefined {
  const extension = url.match(/\.[^./\\?#]*(?=[?#]|$)/)?.[0] ?? "";
  return mime.getType(extension) || undefined;
}

const AssetObjectSchema = z.object({
  url: z.string(),
  mime: z.string().optional(),
  embed: z.boolean().optional(),
});
const AssetSchema = z.union([
  z.string().transform((url) => AssetObjectSchema.parse({ url, mime: inferAssetMime(url) })),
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

/** Validated front matter before the parser resolves asset URLs. */
export type SourceMetadata = z.infer<typeof MetadataSchema>;
/** A referenceable resource file. */
export type Asset = Omit<z.infer<typeof AssetSchema>, "embed">;
/** Named assets available to templates during rendering. */
export type Assets = Record<string, Asset>;
/** Story metadata (front-matter). */
export type Metadata = Omit<SourceMetadata, "assets"> & { assets?: Assets };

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
