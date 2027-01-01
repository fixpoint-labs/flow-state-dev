/** Copies a page out of the browser, so a coding agent can redraw it without the app. */

export interface Copied {
  /** The page's markup without its scripts, a tag to a line. Empty when it couldn't be copied. */
  readonly html: string;
  /** Every style rule the page has, in order. */
  readonly css: string;
  readonly assets: readonly { readonly name: string; readonly base64: string }[];
}

/**
 * Runs in the photographed page, sent there as text: it may use nothing from this file or any other.
 * Images and fonts come along as files beside the page, up to the limits.
 */
export async function copyPage(most: { assets: number; assetBytes: number }): Promise<Copied & { title: string }> {
  const assets: { name: string; base64: string }[] = [];
  const names = new Map<string, Promise<string>>();
  const kinds: Record<string, string> = { "image/svg+xml": "svg", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif", "image/x-icon": "ico", "font/woff2": "woff2", "font/woff": "woff", "font/ttf": "ttf", "font/otf": "otf" };
  /** Fetch `address` once and answer the file it was kept as, or the address when it can't be. */
  const keep = (address: string): Promise<string> => {
    if (address === "" || address.startsWith("data:") || address.startsWith("#")) return Promise.resolve(address);
    const known = names.get(address);
    if (known !== undefined) return known;
    const kept = (async () => {
      if (names.size >= most.assets) return address;
      const at = names.size;
      try {
        const answer = await fetch(address, { signal: AbortSignal.timeout(4000) });
        const bytes = new Uint8Array(await answer.arrayBuffer());
        if (!answer.ok || bytes.length > most.assetBytes) return address;
        const type = (answer.headers.get("content-type") ?? "").split(";")[0]!.trim();
        const end = kinds[type] ?? /\.([a-z0-9]{2,5})(?:$|\?)/i.exec(address)?.[1]?.toLowerCase();
        if (end === undefined || !Object.values(kinds).includes(end)) return address;
        let text = "";
        for (let from = 0; from < bytes.length; from += 0x8000) text += String.fromCharCode(...bytes.subarray(from, from + 0x8000));
        const name = `assets/${at}.${end}`;
        assets.push({ name, base64: btoa(text) });
        return name;
      } catch {
        return address;
      }
    })();
    names.set(address, kept);
    return kept;
  };
  const absolute = (address: string, base: string) => {
    try {
      return address.startsWith("data:") || address.startsWith("#") ? address : new URL(address, base).href;
    } catch {
      return "";
    }
  };
  /** `css` with each `url(…)` kept as a file. */
  const withFiles = async (css: string, base: string) => {
    const found = [...css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)/g)];
    let out = "";
    let from = 0;
    for (const one of found) {
      const name = await keep(absolute(one[1] ?? one[2] ?? one[3] ?? "", base));
      out += `${css.slice(from, one.index)}url("${name.replace(/"/g, "%22")}")`;
      from = one.index + one[0].length;
    }
    return out + css.slice(from);
  };
  const rulesOf = async (sheet: CSSStyleSheet, base: string): Promise<string> => {
    let rules: CSSRule[] = [];
    try {
      rules = [...sheet.cssRules];
    } catch {
      // Another site's sheet: its rules can't be read here, but its text can often be fetched.
      if (sheet.href === null) return "";
      const text = await fetch(sheet.href, { signal: AbortSignal.timeout(4000) }).then((answer) => (answer.ok ? answer.text() : ""), () => "");
      return withFiles(text, sheet.href);
    }
    const out: string[] = [];
    for (const rule of rules) {
      const inner = (rule as CSSImportRule).styleSheet;
      if (rule instanceof CSSImportRule) {
        const text = inner === null ? "" : await rulesOf(inner, inner.href ?? base);
        out.push(rule.media.mediaText === "" ? text : `@media ${rule.media.mediaText} {\n${text}\n}`);
      } else out.push(await withFiles(rule.cssText, base));
    }
    return out.join("\n");
  };
  let css = "";
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) {
    if (sheet.disabled) continue;
    const text = await rulesOf(sheet, sheet.href ?? document.baseURI);
    css += sheet.media.mediaText === "" ? `${text}\n` : `@media ${sheet.media.mediaText} {\n${text}\n}\n`;
  }

  const copy = document.documentElement.cloneNode(true) as HTMLElement;
  const live = [...document.documentElement.querySelectorAll("*")];
  const copied = [...copy.querySelectorAll("*")];
  for (let at = 0; at < live.length; at += 1) {
    const from = live[at]!;
    let to = copied[at]!;
    if (from instanceof HTMLImageElement) {
      to.setAttribute("src", await keep(from.currentSrc || from.src));
      to.removeAttribute("srcset");
      to.removeAttribute("loading");
    } else if (from instanceof HTMLSourceElement) to.removeAttribute("srcset");
    else if (from instanceof HTMLCanvasElement) {
      // What a script drew is kept as a picture of it.
      const image = document.createElement("img");
      for (const one of from.attributes) image.setAttribute(one.name, one.value);
      const box = from.getBoundingClientRect();
      image.style.width = `${box.width}px`;
      image.style.height = `${box.height}px`;
      try {
        image.src = from.toDataURL("image/webp", 0.8);
      } catch {
        // Drawn with another site's image: it can't be read.
      }
      to.replaceWith(image);
      to = image;
    } else if (from instanceof HTMLInputElement) {
      if (from.type === "checkbox" || from.type === "radio") to.toggleAttribute("checked", from.checked);
      else if (from.type !== "password" && from.type !== "file") to.setAttribute("value", from.value);
    } else if (from instanceof HTMLTextAreaElement) to.textContent = from.value;
    else if (from instanceof HTMLOptionElement) to.toggleAttribute("selected", from.selected);
    const style = to.getAttribute("style");
    if (style !== null && style.includes("url(")) to.setAttribute("style", await withFiles(style, document.baseURI));
  }
  for (const one of copy.querySelectorAll("script, noscript, template, base, link, style, iframe, object, embed, meta[http-equiv]")) one.remove();
  for (const one of copy.querySelectorAll("*")) for (const { name } of [...one.attributes]) if (name.startsWith("on") || name === "nonce" || name === "integrity") one.removeAttribute(name);
  const head = copy.querySelector("head")!;
  const link = document.createElement("link");
  link.setAttribute("rel", "stylesheet");
  link.setAttribute("href", "styles.css");
  head.append(link);
  // A line break inside a tag changes nothing on the page, and keeps lines short enough to read and edit.
  const html = `<!doctype html>\n${copy.outerHTML}`.replace(/<\/?[a-zA-Z](?:"[^"]*"|'[^']*'|[^'">])*>/g, (tag) => `${tag.slice(0, -1)}\n>`);
  return { html, css, assets, title: document.title };
}
