/**
 * Which files the OS or a drop hands the app are plugin packs. One reading for every OS: macOS's
 * `open-file` and a Dock drop give a path, Windows and Linux give `argv` (first launch, or a second
 * instance), and a drop onto the window is the navigation to its `file:` address. Only a pack's
 * file name goes on to the page; its path stays in the main process.
 */
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Reads what a path is (`statSync` outside a test). */
type Stat = (path: string) => { isFile(): boolean };

/**
 * A pack's file name ends in this: the app kit's `PLUGIN_ARCHIVE_EXTENSION` (what `pack` writes and
 * the upload route takes). The desktop goal packs one with the command, so a drift fails it.
 */
// TODO(FIX-3156 D3): becomes `.fsd-plugin` with the app kit's rename.
export const PACK_EXTENSION = ".fsd-plugin.tgz";

/** Whether `path` names a pack, by its file name alone; {@link packPath} is the whole check. */
export const isPack = (path: string) => path.toLowerCase().endsWith(PACK_EXTENSION);

/**
 * The one door every pack comes through (argv, macOS's `open-file`, a drop, the picker): `path`
 * when it names a pack the app may read, else `undefined`. A UNC path (`\\host\…`, `//host/…`) is
 * refused by its spelling first, since a stat of one is already a connection to that host; then
 * the name; then only a regular file is taken (not a folder, device or pipe).
 */
export function packPath(path: string, stat: Stat = statSync): string | undefined {
  if (/^[\\/]{2}/.test(path) || !isPack(path)) return undefined;
  try {
    return stat(path).isFile() ? path : undefined;
  } catch {
    return undefined;
  }
}

/** The packs among a process's arguments. */
export function packsInArgv(argv: readonly string[], stat: Stat = statSync): string[] {
  return argv.filter((arg) => !arg.startsWith("-") && packPath(arg, stat) !== undefined);
}

/** A pack's file name, as the page is told it: never the folder it is in. */
export function packName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/**
 * The pack a drop onto the window opens (the window would navigate to it), or `undefined`. An
 * address with a host is none, on every OS: on Windows it would be a UNC path, read over SMB.
 */
export function packOfDrop(url: string, stat: Stat = statSync): string | undefined {
  let path: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "file:" || parsed.host !== "") return undefined;
    // Throws for an address no local path names here (an encoded slash).
    path = fileURLToPath(parsed);
  } catch {
    return undefined;
  }
  return packPath(path, stat);
}
