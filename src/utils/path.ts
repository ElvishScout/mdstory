function dynamicImport(specifier: string) {
  return import(/* @vite-ignore */ specifier) as Promise<any>;
}

/**
 * The browser `location`, or `undefined` outside a browser. Read through a cast
 * so this module type-checks in Node-only projects without the DOM lib.
 */
function browserLocation() {
  const { window } = globalThis as { window?: { location?: { href?: unknown } } };
  const location = window?.location;
  return typeof location?.href === "string" ? (location as { href: string }) : undefined;
}

function isBrowser() {
  return browserLocation() !== undefined;
}

/**
 * Node modules are imported once and kept: `normalizePath` runs for every
 * `!include()` target and every asset URL, and a dynamic `import()` per call
 * costs far more than the resolution it precedes.
 *
 * The first import is still guarded by {@link isBrowser}, so a browser bundle
 * never pulls `node:path`, `node:url` or `node:fs` in.
 */
let nodePathModule: Promise<any> | null = null;
let nodeUrlModule: Promise<any> | null = null;
let nodeFsModule: Promise<any> | null = null;

async function nodePath() {
  return isBrowser() ? null : (nodePathModule ??= dynamicImport("node:path"));
}

async function nodeUrl() {
  return isBrowser() ? null : (nodeUrlModule ??= dynamicImport("node:url"));
}

async function nodeFs() {
  return isBrowser() ? null : (nodeFsModule ??= dynamicImport("node:fs/promises"));
}

/**
 * Whether `path` already carries a URL scheme (`https:`, `file:`, `data:` …).
 * A Windows drive letter is a path, not a scheme.
 */
export function hasUrlScheme(path: string): boolean {
  return /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(path) && !/^[a-zA-Z]:[\\/]/.test(path);
}

/**
 * Normalizes any path or URL a story writes into one canonical URL: a scheme
 * (`http(s):`, `data:` …) is kept as it is, a path in a browser is resolved
 * against the page, and a local file becomes a `file://` URL.
 *
 * `base` is the path or URL the target was written in. It is taken as a file,
 * unless it ends with a separator — the rule `!include()` targets follow.
 */
export async function normalizePath(path: string, base?: string) {
  if (hasUrlScheme(path)) {
    return new URL(path).toString();
  }

  const location = browserLocation();
  if (location) {
    return new URL(path, base ?? location.href).toString();
  }

  if (base && hasUrlScheme(base) && !base.startsWith("file:")) {
    return new URL(path, base).toString();
  }

  const pathModule = (await nodePath())!;
  const { fileURLToPath, pathToFileURL } = (await nodeUrl())!;
  const basePath = base === undefined ? undefined : base.startsWith("file:") ? fileURLToPath(base) : base;
  // `base` is a file unless it ends with a separator; a `file://` URL says so with a trailing `/`.
  const baseIsDirectory = base !== undefined && /[/\\]$/.test(base);
  const baseDir = basePath === undefined || baseIsDirectory ? basePath : pathModule.dirname(basePath);
  const resolved = baseDir === undefined ? pathModule.resolve(path) : pathModule.resolve(baseDir, path);
  const url = pathToFileURL(resolved).toString();
  // A target written as a directory stays one.
  return /[/\\]$/.test(path) && !url.endsWith("/") ? `${url}/` : url;
}

/**
 * Reads the source text behind a path {@link normalizePath} already
 * normalized: fetched over `http(s)`, read from disk for a `file://` URL.
 */
export async function loadSource(normalizedPath: string) {
  if (/^https?:/.test(normalizedPath)) {
    return await (await fetch(normalizedPath)).text();
  }
  const { fileURLToPath } = (await nodeUrl())!;
  const path = normalizedPath.startsWith("file:") ? fileURLToPath(normalizedPath) : normalizedPath;
  return (await (await nodeFs())!.readFile(path, "utf-8")) as string;
}

/** Reads an asset as raw bytes so binary files survive embedding unchanged. */
export async function loadAsset(url: string): Promise<{ base64: string; contentType?: string }> {
  if (url.startsWith("file:") && !isBrowser()) {
    const fs = (await nodeFs())!;
    return { base64: await fs.readFile(new URL(url), "base64") };
  }

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
  }
  const contentType = response.headers.get("content-type")?.split(";", 1)[0].trim();
  const bytes = new Uint8Array(await response.arrayBuffer());
  // Bound the argument count and encode whole triples so only the final chunk can need padding.
  const chunkSize = 3 * 8192;
  let base64 = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    base64 += btoa(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return { base64, contentType };
}
