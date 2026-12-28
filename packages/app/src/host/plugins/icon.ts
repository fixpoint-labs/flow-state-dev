// FIX-3368.
/**
 * A plugin's icon: the file `package.json` → `flowState.icon` names, read as a `data:` address a page
 * draws in an `<img>`. An image drawn so runs no script and loads nothing, so an SVG is safe to show
 * before the plugin is approved. `pack` refuses an icon that can't be shown; everywhere else one
 * leaves the plugin with the page's own mark, since a picture is no reason to stop a plugin.
 */
import { lstatSync, readFileSync } from "node:fs";
import { extname, join, posix } from "node:path";

/** The largest icon a plugin may carry: every one is sent with each read of the plugin list. */
const MAX_ICON_BYTES = 32 * 1024;

/** A hidden file or folder on the way: Plugin Builder never copies one, so a plugin with its icon there couldn't be changed. */
const HIDDEN = /(^|\/)\./;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

/**
 * The icon at `icon`, a path in the plugin at `dir`, as a `data:` address.
 *
 * @throws Error naming the file, when it is outside the plugin, missing, a link, past 32 KB, or not the SVG or PNG its name says.
 */
export function readPluginIcon(dir: string, icon: string): string {
  const refuse = (why: string) => new Error(`"${icon}" is flowState.icon in package.json, and ${why}.`);
  if (icon.includes("\\") || posix.isAbsolute(icon) || posix.normalize(icon) !== icon || icon.startsWith("../") || HIDDEN.test(icon)) throw refuse("isn't a path in the plugin, such as icon.svg");
  const type = extname(icon).toLowerCase();
  if (type !== ".svg" && type !== ".png") throw refuse("isn't an .svg or a .png file");
  const file = join(dir, icon);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat === undefined) throw refuse("there is no such file");
  if (!stat.isFile()) throw refuse("isn't a regular file");
  if (stat.size > MAX_ICON_BYTES) throw refuse(`is ${Math.ceil(stat.size / 1024)} KB: an icon is at most ${MAX_ICON_BYTES / 1024} KB`);
  const bytes = readFileSync(file);
  // Again on what was read: a plugin in development can change under this.
  if (bytes.length > MAX_ICON_BYTES) throw refuse(`is past ${MAX_ICON_BYTES / 1024} KB`);
  if (type === ".png") {
    if (!bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) throw refuse("isn't a PNG image");
    return `data:image/png;base64,${bytes.toString("base64")}`;
  }
  const text = bytes.toString("utf8");
  // A browser draws an SVG file as an image only when it names its namespace.
  if (!/<svg[\s>]/.test(text) || !text.includes(SVG_NAMESPACE)) throw refuse(`isn't an SVG image with xmlns="${SVG_NAMESPACE}"`);
  return `data:image/svg+xml;base64,${bytes.toString("base64")}`;
}

/** {@link readPluginIcon} for a page: `undefined` for a plugin that names none, or one that can't be shown. */
export function shownPluginIcon(dir: string, icon: unknown): string | undefined {
  if (typeof icon !== "string") return undefined;
  try {
    return readPluginIcon(dir, icon);
  } catch {
    return undefined;
  }
}
