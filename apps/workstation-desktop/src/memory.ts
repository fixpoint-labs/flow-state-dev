import { readFileSync } from "node:fs";

/** The folder a `desktop.json` holds, or `undefined` when there is none or it doesn't read. */
export function folderIn(file: string): string | undefined {
  try {
    const { folder } = JSON.parse(readFileSync(file, "utf8")) as { folder?: unknown };
    return typeof folder === "string" ? folder : undefined;
  } catch {
    return undefined;
  }
}
