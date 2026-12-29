/**
 * The blob store, as a hosted one would be: its own process and its own disk,
 * reached over the network. Each method of `BlobStore` is one HTTP call. The
 * runner asks this process how many files it holds, by counting them on disk.
 */
import { readdirSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { deserialize, serialize } from "node:v8";
import { localBlobStores } from "@flow-state-dev/engine";
import { servePeer } from "../../lib/peers.mts";

const rootDir = process.env.BLOB_DIR!;
const { blobs } = await localBlobStores({ rootDir }).resolve({} as never);

const server = createServer((request, response) => {
  void (async () => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const method = request.url!.slice(1) as "put";
    try {
      const value = await (blobs![method] as (...args: unknown[]) => unknown)(...(deserialize(Buffer.concat(chunks)) as unknown[]));
      response.end(serialize({ value }));
    } catch (error) {
      response.statusCode = 500;
      response.end(serialize({ error: (error as Error).message }));
    }
  })();
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

servePeer({
  port: () => (server.address() as AddressInfo).port,
  held: () => readdirSync(rootDir).filter((name) => name.endsWith(".bin")).length,
  stop: () => void server.close(),
});
