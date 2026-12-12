/**
 * Convert a data URL to a Blob, so it can be served via URL.createObjectURL.
 * Supports both base64 and percent-encoded data URLs.
 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const commaIndex = dataUrl.indexOf(",");
  const header = dataUrl.slice(0, commaIndex);
  const data = dataUrl.slice(commaIndex + 1);
  const mime = /^data:([^;,]*)/.exec(header)?.[1] ?? "";

  if (header.endsWith(";base64")) {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }

  return new Blob([decodeURIComponent(data)], { type: mime });
}

/**
 * Replace <input> with <fc-input> custom elements.
 * The browser upgrades <fc-input> to the FcInput Svelte web component.
 */
export function processHtml(html: string, disabled?: boolean): string {
  const doc = new DOMParser().parseFromString(html, "text/html");

  for (const input of doc.querySelectorAll("input")) {
    if (disabled) {
      input.disabled = true;
    }

    const fcInput = doc.createElement("fc-input");
    for (const attr of input.attributes) {
      fcInput.setAttribute(attr.name, attr.value);
    }
    input.replaceWith(fcInput);
  }

  if (disabled) {
    for (const button of doc.querySelectorAll("button")) {
      button.disabled = true;
    }
  }

  return doc.body.innerHTML;
}

/** One page of a section: the markup shown at once, and whether it holds a button. */
export interface Page {
  html: string;
  /** Whether the page shows a button — such a page is left by clicking a button, not by clicking anywhere. */
  hasButtons: boolean;
}

/**
 * Split rendered section HTML into pages at every top-level `<hr>`.
 *
 * A story writes the separator as Markdown (`---` / `***`) or as raw `<hr/>`;
 * both render to a top-level `<hr>`. The pages still belong to the one section
 * they were rendered from; the player only shows them one at a time. The
 * separator itself is dropped, and so are the empty pages a stray separator
 * would leave behind — a section without any content still gets one (empty) page.
 */
export function splitPages(html: string): Page[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const pages: Page[] = [];
  let current = doc.createElement("div");

  const flush = () => {
    if (current.textContent?.trim() || current.querySelector("*")) {
      pages.push({ html: current.innerHTML, hasButtons: current.querySelector("button") !== null });
    }
    current = doc.createElement("div");
  };

  for (const node of [...doc.body.childNodes]) {
    if (node.nodeName === "HR") {
      flush();
    } else {
      current.append(node);
    }
  }
  flush();

  return pages.length ? pages : [{ html: "", hasButtons: false }];
}
