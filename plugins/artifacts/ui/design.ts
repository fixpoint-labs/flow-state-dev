/**
 * A screen design as data: its screens, the sizes each is shown at, and what changed between two.
 *
 * It is one HTML file, a stylesheet for all and a `<section data-screen data-size>` for each screen.
 * Every screen is drawn as a page of its own, so its media queries and `100vh` mean what they will
 * mean in the product.
 */

export interface Size {
  readonly width: number;
  readonly height: number;
}
export interface Screen {
  readonly name: string;
  readonly sizes: readonly Size[];
  /** Its own markup. */
  readonly html: string;
}
export interface Design {
  readonly style: string;
  /** Pictures all screens draw from, such as a set of icons. */
  readonly shared: string;
  readonly screens: readonly Screen[];
}

/** What a design may not hold. No script runs in its frame anyway; these would load, embed or send something. */
const NEVER = "script, iframe, frame, object, embed, base, meta, link, template";
const USUAL: readonly Size[] = [{ width: 1280, height: 800 }];
const within = (n: number, least: number, most: number) => Math.min(most, Math.max(least, n));
const sizesOf = (text: string): readonly Size[] => {
  const sizes = [...text.matchAll(/(\d{2,4})\s*[x×]\s*(\d{2,4})/gi)].map((match) => ({ width: within(Number(match[1]), 240, 2_560), height: within(Number(match[2]), 200, 2_000) }));
  return sizes.length === 0 ? USUAL : sizes;
};

export function readDesign(content: string): Design {
  // A document made this way runs nothing and loads nothing.
  const page = new DOMParser().parseFromString(content, "text/html");
  for (const one of page.querySelectorAll(NEVER)) one.remove();
  // A link would take the frame to an address of the app's.
  // One in a drawing may say `xlink:href`, or be given its address by an animation, which needs no script.
  for (const link of page.querySelectorAll("a, area")) for (const one of [...link.attributes]) if (one.localName === "href") link.removeAttributeNode(one);
  for (const one of page.querySelectorAll("set, animate")) if (/href$/i.test(one.getAttribute("attributeName")?.trim() ?? "")) one.remove();
  const found = [...page.querySelectorAll("section[data-screen]")].filter((one) => one.parentElement?.closest("section[data-screen]") == null);
  const names = new Map<string, number>();
  const screens = found.map((one): Screen => {
    const called = one.getAttribute("data-screen")!.replace(/\s+/g, " ").trim().slice(0, 60) || "Screen";
    const nth = (names.get(called) ?? 0) + 1;
    names.set(called, nth);
    return { name: nth === 1 ? called : `${called} ${nth}`, sizes: sizesOf(one.getAttribute("data-size") ?? ""), html: one.outerHTML };
  });
  return {
    style: [...page.querySelectorAll("style")].filter((one) => one.closest("section[data-screen]") === null).map((one) => one.textContent).join("\n"),
    shared: [...page.querySelectorAll("body > svg")].map((one) => one.outerHTML).join(""),
    screens,
  };
}

/** Nothing runs, and nothing loads but pictures written into the design. */
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";
/**
 * One origin with the page, so the page can measure how tall a screen is, and never `allow-scripts`
 * beside it: the two together would undo the box.
 */
export const STILL = "allow-same-origin";

/** The page one screen is drawn as. */
export const pageOf = ({ style, shared }: Design, screen: Screen): string =>
  `<!doctype html><meta http-equiv="Content-Security-Policy" content="${POLICY}"><style>html,body{margin:0}</style><style>${style}</style>${shared}${screen.html}`;

export const deviceOf = ({ width }: Size): string => (width < 600 ? "Phone" : width < 1_100 ? "Tablet" : "Desktop");

/** The screens at one size, which stand in one line. */
export interface Line {
  readonly size: Size;
  readonly title: string;
  readonly screens: readonly Screen[];
}
export function linesOf({ screens }: Design): Line[] {
  const lines = new Map<string, { size: Size; title: string; screens: Screen[] }>();
  for (const screen of screens)
    for (const size of screen.sizes) {
      const key = `${size.width}×${size.height}`;
      const line = lines.get(key) ?? { size, title: deviceOf(size), screens: [] };
      if (!line.screens.includes(screen)) line.screens.push(screen);
      lines.set(key, line);
    }
  const all = [...lines.values()];
  // Two phones are told apart by their size.
  return all.map((line) => (all.filter((one) => one.title === line.title).length === 1 ? line : { ...line, title: `${line.title} ${line.size.width}×${line.size.height}` }));
}

export interface ScreenChange {
  readonly name: string;
  readonly is: "same" | "changed" | "new" | "gone";
  readonly before?: Screen;
  readonly after?: Screen;
}
/** Screen by screen, by name: in the order of the newer design, with those it lost after. */
export function compareDesigns(before: Design, after: Design): ScreenChange[] {
  const styled = restyled(before, after);
  const changes = after.screens.map((screen): ScreenChange => {
    const was = before.screens.find((one) => one.name === screen.name);
    if (was === undefined) return { name: screen.name, is: "new", after: screen };
    return { name: screen.name, is: was.html === screen.html && !styled(screen) ? "same" : "changed", before: was, after: screen };
  });
  return [...changes, ...before.screens.filter((one) => !after.screens.some((screen) => screen.name === one.name)).map((screen): ScreenChange => ({ name: screen.name, is: "gone", before: screen }))];
}

/** Which screens the stylesheet draws another way now. A screen it can't tell of counts as changed. */
function restyled(before: Design, after: Design): (screen: Screen) => boolean {
  if (before.shared !== after.shared) return () => true;
  if (before.style === after.style) return () => false;
  let old: Rule[];
  let fresh: Rule[];
  try {
    [old, fresh] = [rulesOf(before.style), rulesOf(after.style)];
  } catch {
    return () => true;
  }
  const missing = (from: readonly Rule[], other: readonly Rule[]) => {
    const there = new Set(other.map((rule) => rule.text));
    return from.filter((rule) => !there.has(rule.text));
  };
  const [gone, added] = [missing(old, fresh), missing(fresh, old)];
  // The rules both have can look different in another order, whatever else changed.
  const kept = (rules: readonly Rule[], less: readonly Rule[]) => rules.filter((rule) => !less.includes(rule)).map((rule) => rule.text).join("\n");
  if (kept(old, gone) !== kept(fresh, added)) return () => true;
  const changed = [...gone, ...added];
  return (screen) => {
    const root = new DOMParser().parseFromString(screen.html, "text/html").body;
    return changed.some(({ selector }) => {
      if (selector === undefined || /:root|\b(html|body)\b/.test(selector)) return true;
      try {
        // `:hover` and `::before` are about a moment or a part of what the rest of it finds.
        return root.querySelector(selector.replace(/::?(before|after|hover|focus|focus-visible|focus-within|active|placeholder|marker|selection)\b/g, "")) !== null;
      } catch {
        return true;
      }
    });
  };
}
interface Rule {
  readonly text: string;
  readonly selector?: string;
}
function rulesOf(style: string): Rule[] {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(style);
  const read = (rules: CSSRuleList, around: string): Rule[] =>
    [...rules].flatMap((rule): Rule[] => {
      if (rule instanceof CSSStyleRule) return [{ text: around + rule.cssText, selector: rule.selectorText }];
      if (rule instanceof CSSMediaRule) return read(rule.cssRules, `${around}@media ${rule.conditionText} `);
      return [{ text: around + rule.cssText }];
    });
  return read(sheet.cssRules, "");
}

export const quoted = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
/** Every screen on one page, to send to someone who only has a browser. */
export function boardPage(content: string, title: string): string {
  const design = readDesign(content);
  const lines = linesOf(design).map(
    ({ size, title: device, screens }) =>
      `<h2>${quoted(device)} <small>${size.width} × ${size.height}</small></h2><div>${screens
        .map((screen) => `<figure><figcaption>${quoted(screen.name)}</figcaption><iframe title="${quoted(screen.name)}" sandbox="${STILL}" width="${size.width}" height="${size.height}" srcdoc="${quoted(pageOf(design, screen))}"></iframe></figure>`)
        .join("")}</div>`,
  );
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${quoted(title)}</title>
<style>body{margin:0;padding:32px;background:#eceae5;color:#22211c;font:15px/1.4 system-ui,sans-serif}h1{font-size:24px}h2{margin:40px 0 12px;font-size:17px}small{font-weight:400;color:#6b675b}div{display:flex;gap:32px;align-items:flex-start}figure{margin:0}figcaption{margin-bottom:8px}iframe{display:block;border:0;border-radius:8px;background:#fff;box-shadow:0 1px 6px #0002}</style></head>
<body><h1>${quoted(title)}</h1>${lines.join("")}
<script>document.querySelectorAll("iframe").forEach(function(f){function fit(){try{f.height=Math.max(f.height,f.contentDocument.documentElement.scrollHeight)}catch(e){}}f.addEventListener("load",fit);fit()})</script></body></html>`;
}
