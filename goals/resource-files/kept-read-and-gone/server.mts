/**
 * One server process of the app. `MODE=shared` is one of two on `serve()`,
 * sharing a SQLite file and the blob store of another process, and nothing
 * else. `MODE=wiped` is the app on Vercel, whose adapter says the disk doesn't
 * last, with the default store on that disk.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createFlowState, localBlobStores } from "@flow-state-dev/engine";
import { serve } from "@flow-state-dev/node";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { servePeer } from "../../lib/peers.mts";
import { flows, remoteBlobs, resolvePrincipal } from "./app.mts";

const wiped = process.env.MODE === "wiped";
const app = createFlowState({
  flows,
  resolvePrincipal,
  stores: {
    default: {
      primary: sqliteStores({ filename: process.env.GOAL_DB! }),
      blobs: wiped ? localBlobStores({ rootDir: process.env.BLOB_DIR! }) : remoteBlobs(process.env.BLOB_URL!),
    },
  },
});

if (wiped) {
  process.env.VERCEL = "1";
  const { createVercelHandler } = await import("@flow-state-dev/vercel");
  const { GET, POST } = createVercelHandler(() => app.getRouter());
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const answer = await (request.method === "POST" ? POST : GET)(
        new Request(`http://127.0.0.1${request.url}`, {
          method: request.method,
          headers: request.headers as Record<string, string>,
          ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
        }),
        { params: Promise.resolve({ path: request.url!.split("?")[0]!.replace(/^\/api\/flows\/?/, "").split("/").map(decodeURIComponent) }) },
      );
      response.writeHead(answer.status, Object.fromEntries(answer.headers));
      response.end(Buffer.from(await answer.arrayBuffer()));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servePeer({ port: () => (server.address() as AddressInfo).port, stop: async () => (server.closeAllConnections(), server.close(), await app.dispose()) });
} else {
  const handle = await serve(app, { port: 0, host: "127.0.0.1", staticDir: process.env.STATIC_DIR, handleSignals: false, shutdownGraceMs: 500 });
  servePeer({ port: () => handle.port, stop: () => handle.close() });
}
