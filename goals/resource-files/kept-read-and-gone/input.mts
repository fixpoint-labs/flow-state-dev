/** The files this goal saves, made from a seed so the runner and a server that never spoke agree on every byte. */
import { createCipheriv, createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";

/** `size` bytes no text decoder gives back: a cipher's output, keyed by `seed`. */
export function randomBytes(seed: string, size: number): Uint8Array {
  const key = createHash("sha256").update(seed).digest();
  return new Uint8Array(createCipheriv("aes-256-ctr", key, Buffer.alloc(16)).update(Buffer.alloc(size)));
}

/** A real PNG, `width` by 9, of random grey pixels. */
export function randomPng(seed: string, width: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(9, 4);
  header.set([8, 0, 0, 0, 0], 8);
  const pixels = randomBytes(seed, width * 9);
  const rows = Buffer.concat(Array.from({ length: 9 }, (_, y) => Buffer.concat([Buffer.from([0]), pixels.subarray(y * width, (y + 1) * width)])));
  return new Uint8Array(
    Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]),
  );
}

/** One file to save: its seed, its type, and its size, or its width for a real picture. */
export type Made = { seed: string; mediaType: string; filename: string; size?: number; width?: number };

/** The bytes of one file. */
export const bytesOf = (file: Made): Uint8Array => (file.width !== undefined ? randomPng(file.seed, file.width) : randomBytes(file.seed, file.size!));
