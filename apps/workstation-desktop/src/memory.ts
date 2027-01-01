/**
 * What the app keeps between launches, in its `desktop.json`: the team folder it opened last, and
 * the ports that folder's page was served on. The browser keeps a page's choices (pins, theme, what
 * is read) by its address, port included, so the next launch asks for the same port.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** What a `desktop.json` holds. */
export interface Memory {
  readonly folder?: string;
  /** The first one served on first: tried in this order, so a port that was busy once is gone back to. */
  readonly ports: readonly number[];
}

const isPort = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0 && (value as number) <= 65535;

/** What `file` holds; nothing of it when there is no file or it doesn't read. */
export function memoryIn(file: string): Memory {
  try {
    const { folder, ports } = JSON.parse(readFileSync(file, "utf8")) as { folder?: unknown; ports?: unknown };
    return { ...(typeof folder === "string" ? { folder } : {}), ports: Array.isArray(ports) ? ports.filter(isPort) : [] };
  } catch {
    return { ports: [] };
  }
}

/**
 * The team folder opened last, or `undefined` before the first run finished. With none in `userData`
 * (Electron's per-app folder), it reads the file the app kept beside that folder under its old name,
 * "Teammates". Found from `userData`, not the account's app-data folder, so an app started with a
 * `--user-data-dir` of its own never opens the account's real team folder.
 */
export function rememberedFolder(userData: string): string | undefined {
  return memoryIn(join(userData, "desktop.json")).folder ?? memoryIn(join(dirname(userData), "Teammates", "desktop.json")).folder;
}

/** Keep `folder` in `file`. Another folder's ports go: its page's choices aren't this one's. */
export function rememberFolder(file: string, folder: string): void {
  const had = memoryIn(file);
  write(file, { folder, ports: had.folder === folder ? had.ports : [] });
}

/** Keep the `port` that `folder`'s page is served on in `file`, after the ones it has. */
export function rememberPort(file: string, folder: string, port: number): void {
  const had = memoryIn(file);
  const ports = had.folder === folder ? had.ports : [];
  if (had.folder !== folder || !ports.includes(port)) write(file, { folder, ports: [...ports, port] });
}

function write(file: string, memory: Memory): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(memory)}\n`);
}
