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

async function nodePath() {
  return isBrowser() ? null : dynamicImport("node:path");
}

async function nodeFs() {
  return isBrowser() ? null : dynamicImport("node:fs/promises");
}

function isUrl(path: string) {
  return /^https?:\/\//.test(path);
}

export async function normalizePath(path: string, base?: string) {
  if (isUrl(path)) {
    return new URL(path).toString();
  }
  if (base && isUrl(base)) {
    return new URL(path, base).toString();
  }
  const location = browserLocation();
  if (location) {
    return new URL(path, base ?? location.href).toString();
  }
  const pathModule = (await nodePath())!;
  if (base) {
    const baseDir = /[/\\]$/.test(base) ? base : pathModule.dirname(base);
    return pathModule.resolve(baseDir, path);
  }
  return pathModule.resolve(path);
}

export async function loadSource(normalizedPath: string) {
  if (isUrl(normalizedPath)) {
    return await (await fetch(normalizedPath)).text();
  }
  return (await (await nodeFs())!.readFile(normalizedPath, "utf-8")) as string;
}
