/**
 * A file a run wrote, opened and read the one way every reader here uses:
 * never through a link at its end, only when it is a regular file (the one a
 * listing described, when the caller has one), and never past a byte cap.
 *
 * Node has no `openat`, so a folder on the path swapped for a link is the
 * caller's to check first; this holds the file itself.
 */

import { constants, type BigIntStats } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";

/** Why a file wasn't read: not there, not a regular file, past the cap, or not the file (or size) the caller listed. */
export type RegularFileRefusal = "missing" | "not-regular" | "too-large" | "changed";

/** What the caller already knows of the file: its size, and its device and inode from a stat. */
interface Expected {
  expectSize?: bigint;
  expectInode?: Pick<BigIntStats, "dev" | "ino">;
}

/** Opens `path` as a regular file without following a link at its end, or says why not. The caller closes the handle. */
export async function openRegularFile(path: string, { expectInode }: Expected = {}): Promise<FileHandle | RegularFileRefusal> {
  let handle: FileHandle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return "missing";
    if (code === "ELOOP") return "not-regular";
    throw err;
  }
  const opened = await handle.stat({ bigint: true });
  const refusal = !opened.isFile() ? "not-regular" : expectInode && (opened.ino !== expectInode.ino || opened.dev !== expectInode.dev) ? "changed" : null;
  if (refusal === null) return handle;
  await handle.close();
  return refusal;
}

/**
 * `path`'s bytes, read as {@link openRegularFile} opens it and never past
 * `maxBytes`, or why not. With `expectSize`, a file not that size by the time
 * it's read is `"changed"`.
 */
export async function readRegularFileBounded(
  path: string,
  { maxBytes, ...expected }: Expected & { maxBytes: number },
): Promise<Buffer | RegularFileRefusal> {
  const handle = await openRegularFile(path, expected);
  if (typeof handle === "string") return handle;
  try {
    // One byte past the cap tells a file that grew from one that's exactly at it.
    const into = Buffer.alloc(maxBytes + 1);
    let read = 0;
    while (read < into.length) {
      const { bytesRead } = await handle.read(into, read, into.length - read, null);
      if (bytesRead === 0) break;
      read += bytesRead;
    }
    if (read > maxBytes) return "too-large";
    if (expected.expectSize !== undefined && BigInt(read) !== expected.expectSize) return "changed";
    return into.subarray(0, read);
  } finally {
    await handle.close();
  }
}
