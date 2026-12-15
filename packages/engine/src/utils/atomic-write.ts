/**
 * Atomic file write utility using write-to-temp + rename.
 *
 * On POSIX systems, rename() is atomic — a crash mid-write leaves
 * the previous valid file intact (or no file if it didn't exist yet).
 */
import { open, rename, writeFile } from "node:fs/promises";

export type AtomicWriteFileOptions = {
  /** Whether to fsync before rename. Default: false. */
  fsync?: boolean;
  /** The new file's permissions, such as `0o600` for a file that holds a secret (the umask still applies). */
  mode?: number;
};

/** Write `content` to `targetPath` through a temporary file beside it and a rename. */
export async function atomicWriteFile(
  targetPath: string,
  content: string | Buffer,
  options?: AtomicWriteFileOptions
): Promise<void> {
  const tempPath = `${targetPath}.tmp-${process.pid}-${Date.now()}-${Math.random()
    .toString(16)
    .slice(2)}`;

  await writeFile(tempPath, content, {
    encoding: typeof content === "string" ? "utf8" : undefined,
    mode: options?.mode
  });

  if (options?.fsync === true) {
    const fd = await open(tempPath, "r");
    try {
      await fd.sync();
    } finally {
      await fd.close();
    }
  }

  await rename(tempPath, targetPath);
}
