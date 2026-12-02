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

/** Opens `path` as a regular file without following a link at its end, with the file's stat, or says why not. The caller closes the handle. */
export async function openRegularFile(
  path: string,
  { expectInode }: Pick<Expected, "expectInode"> = {},
): Promise<{ handle: FileHandle; stat: BigIntStats } | RegularFileRefusal> {
  let handle: FileHandle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return "missing";
    if (code === "ELOOP") return "not-regular";
    throw err;
  }
  const stat = await handle.stat({ bigint: true });
  let refusal: RegularFileRefusal | null = null;
  if (!stat.isFile()) refusal = "not-regular";
  else if (expectInode && (stat.ino !== expectInode.ino || stat.dev !== expectInode.dev)) refusal = "changed";
  if (refusal === null) return { handle, stat };
  await handle.close();
  return refusal;
}

/**
 * `path`'s bytes, read as {@link openRegularFile} opens it, or why not. A file
 * over `maxBytes` (by `expectSize`, else by its stat once open) is refused
 * unread; one not that size by the time it's read is `"changed"`. Nothing past
 * the expected size and one byte is read.
 */
export async function readRegularFileBounded(
  path: string,
  { maxBytes, expectSize, expectInode }: Expected & { maxBytes: number },
): Promise<Buffer | RegularFileRefusal> {
  if (expectSize !== undefined && expectSize > BigInt(maxBytes)) return "too-large";
  const opened = await openRegularFile(path, { expectInode });
  if (typeof opened === "string") return opened;
  const { handle, stat } = opened;
  try {
    const size = expectSize ?? stat.size;
    if (size > BigInt(maxBytes)) return "too-large";
    // Sized to the file, never to the cap: one byte past it tells a file that grew since.
    const into = Buffer.alloc(Number(size) + 1);
    let read = 0;
    while (read < into.length) {
      const { bytesRead } = await handle.read(into, read, into.length - read, null);
      if (bytesRead === 0) break;
      read += bytesRead;
    }
    if (BigInt(read) !== size) return "changed";
    return into.subarray(0, read);
  } finally {
    await handle.close();
  }
}
