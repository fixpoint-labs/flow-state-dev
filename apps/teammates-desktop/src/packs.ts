/**
 * Which files the OS or a drop hands the app are plugin packs. One reading for every OS: macOS's
 * `open-file` and a Dock drop give a path, Windows and Linux give `argv` (first launch, or a second
 * instance), and a drop onto the window is the navigation to its `file:` address. Only a pack's
 * file name goes on to the page; its path stays in the main process.
 */
import { fileURLToPath } from "node:url";

/**
 * A pack's file name ends in this: the app kit's `PLUGIN_ARCHIVE_EXTENSION` (what `pack` writes and
 * the upload route takes). The desktop goal packs one with the command, so a drift fails it.
 */
// TODO(FIX-3156 D3): becomes `.fsd-plugin` with the app kit's rename.
export const PACK_EXTENSION = ".fsd-plugin.tgz";

/** Whether `path` names a pack, by its file name: the one check every way a file arrives goes through. */
export const isPack = (path: string) => path.toLowerCase().endsWith(PACK_EXTENSION);

/** The packs among a process's arguments. */
export function packsInArgv(argv: readonly string[]): string[] {
  return argv.filter((arg) => !arg.startsWith("-") && isPack(arg));
}

/** A pack's file name, as the page is told it: never the folder it is in. */
export function packName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** The pack a drop onto the window opens (the window would navigate to it), or `undefined`. */
export function packOfDrop(url: string): string | undefined {
  let path: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "file:") return undefined;
    // Throws for an address no local path names here: a host (outside Windows), an encoded slash.
    path = fileURLToPath(parsed);
  } catch {
    return undefined;
  }
  return isPack(path) ? path : undefined;
}
