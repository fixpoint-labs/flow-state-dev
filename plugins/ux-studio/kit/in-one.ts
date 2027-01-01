/** A working idea in one file: the box it runs in loads nothing, so its styles, scripts, pictures and fonts go inside it. */
import { extname } from "node:path";
import { MOST, Refused } from "../ui/rules";
import { TYPES } from "./chrome";

type Read = (path: string) => Promise<Buffer | undefined>;

/** `text` with every match of `find` replaced by what `by` answers. */
async function swap(text: string, find: RegExp, by: (match: RegExpMatchArray) => Promise<string>): Promise<string> {
  let out = "";
  let from = 0;
  for (const match of text.matchAll(find)) {
    out += text.slice(from, match.index) + (await by(match));
    from = match.index + match[0].length;
    if (out.length > MOST.page) break;
  }
  const whole = out + text.slice(from);
  if (whole.length > MOST.page) throw new Refused("Its page is too large to run.");
  return whole;
}
const named = (tag: string, attribute: string): string | undefined => new RegExp(`\\s${attribute}\\s*=\\s*["']?(?:\\./)?([\\w./-]+)`, "i").exec(tag)?.[1];

/** The page `file` with all that `read` has of what it names. */
export async function inOne(file: string, read: Read): Promise<string> {
  const page = await read(file);
  if (page === undefined) throw new Refused("Its page is missing.");
  const text = async (tag: string, attribute: string) => {
    const name = named(tag, attribute);
    return name === undefined ? undefined : (await read(name))?.toString("utf8");
  };
  const styled = await swap(page.toString("utf8"), /<link\b[^>]*>/gi, async ([tag]) => {
    const css = /stylesheet/i.test(tag) ? await text(tag, "href") : undefined;
    // An end tag inside would close it early.
    return css === undefined ? tag : `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>`;
  });
  const whole = await swap(styled, /(<script\b[^>]*?)\ssrc\s*=\s*["']?[^\s"'>]+["']?([^>]*>)\s*<\/script\s*>/gi, async ([tag, start, end]) => {
    const code = await text(tag, "src");
    return code === undefined ? tag : `${start}${end}${code.replace(/<\/script/gi, "<\\/script")}</script>`;
  });
  // Wherever a file is named: an attribute, a style, a script.
  return swap(whole, /(?<=["'(=\s,])(?:\.\/)?((?:assets\/)?[\w-]+\.(?:svg|png|jpe?g|webp|gif|avif|ico|woff2?|ttf|otf))(?=["')\s,#>])/gi, async ([name, path]) => {
    const bytes = await read(path!);
    return bytes === undefined ? name : `data:${TYPES[extname(path!).toLowerCase()]};base64,${bytes.toString("base64")}`;
  });
}
