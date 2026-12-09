/** File writes an app folder needs: whole or not at all, and private when they hold a secret. */
import { chmodSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";

/**
 * Write `content` to `file` through a temporary file beside it and a rename, so a reader never
 * sees half a file and a crash leaves the old one. `mode` sets the permissions (`0o600` for keys).
 */
export function writeFileAtomic(file: string, content: string | Uint8Array, mode?: number): void {
  mkdirSync(dirname(file), { recursive: true });
  const temp = join(dirname(file), `.${randomBytes(6).toString("hex")}.tmp`);
  writeFileSync(temp, content, mode === undefined ? undefined : { mode });
  if (mode !== undefined) chmodSync(temp, mode);
  renameSync(temp, file);
}
