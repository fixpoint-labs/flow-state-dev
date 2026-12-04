/** What this run proves is `goal.md` beside this file. */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { createClient, type Client } from "@flow-state-dev/client";
import { ATTACHMENTS, parseBlobRef } from "@flow-state-dev/core/attachments";
import type { FileContent } from "@flow-state-dev/core/items";
import { makePdf } from "../../../packages/engine/test/blobs/pdf-fixture.ts";
import { REPO_ROOT, crashAndRestart, refuseIfAnswering, stopProcessGroup } from "../../lib/index.mts";
import { goal, here } from "../../lib/goal.mts";

const PORT = 5_000 + Math.floor(Math.random() * 1_000);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const TSX = join(REPO_ROOT, "node_modules", ".bin", "tsx");
const LIST_LIMIT = 5 * 1024;
const BASE64_RUN = /[A-Za-z0-9+/=]{1024,}/g;

/** Alice's client; the host reads who is asking from `x-user`. */
const alice = (): Client =>
  createClient({
    userId: "alice",
    baseUrl: ORIGIN,
    fetcher: (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("x-user", "alice");
      return fetch(input, { ...init, headers });
    },
  });

/** A fresh PNG-shaped file: the signature, then random bytes, so no two runs share one. */
const freshPng = (): Uint8Array =>
  new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(16 * 1024 + Math.floor(Math.random() * 16 * 1024))]));

type Sent = { file: FileContent; requestId: string };

/** Upload two PNGs and a readable 32 KB PDF to `flow`, send the PNGs in one turn and the PDF in the next. */
async function sendTwoTurns(client: Client, flow: string): Promise<{ sessionId: string; sent: Sent[] }> {
  const handle = client.flow(flow);
  const sessionId = (await handle.createSession()).id;
  const pngs = [
    await handle.upload({ data: freshPng(), mediaType: "image/png", filename: "first.png" }),
    await handle.upload({ data: freshPng(), mediaType: "image/png", filename: "second.png" }),
  ];
  const pdf = await handle.upload({ data: makePdf(["notes"], { padTo: 32 * 1024 }), mediaType: "application/pdf", filename: "notes.pdf" });
  const sent: Sent[] = [];
  for (const [message, files] of [["two screenshots", pngs], ["and the notes", [pdf]]] as const) {
    const request = await handle.send("send", { message }, { sessionId, attachments: [...files] });
    const { status } = await request.wait({ pollMs: 100, timeoutMs: 30_000 });
    if (status !== "completed") throw new Error(`setup: ${flow} "${message}" ended ${status}`);
    for (const file of files) sent.push({ file, requestId: request.id });
  }
  return { sessionId, sent };
}

/** The session's list through the client's collection route; a session with none reads as empty. */
async function listOf(client: Client, sessionId: string): Promise<{ wire: string; entries: Array<Record<string, unknown>> }> {
  try {
    const page = await client.resources.listCollectionResources(sessionId, ATTACHMENTS, { limit: 100 });
    return { wire: JSON.stringify(page), entries: page.items.map((item) => ({ topic: item.topic, ...(item.clientData as Record<string, unknown>) })) };
  } catch (err) {
    if (/\b404\b/.test(String(err))) return { wire: "", entries: [] };
    throw err;
  }
}

const readStatus = async (file: FileContent): Promise<number> =>
  (await fetch(`${ORIGIN}/api/flows/blobs/${parseBlobRef(file.data)}`, { headers: { "x-user": "alice" } })).status;

await goal("attachments › a session keeps a list of its files", { model: "n/a", issue: "FIX-2634" })
  .control("skip-record", {
    // The block runs, declares its list, and records none of the turn's files.
    patches: [
      {
        module: "packages/core/src/helpers/record-attachments.ts",
        from: "for \\(const file of ctx\\.request\\.attachments\\)",
        to: "for (const file of [] as typeof ctx.request.attachments)",
      },
    ],
    mustFail: ["list"],
    alsoRed: [],
  })
  .setup(async ({ scratch, defer, until }) => {
    defer(() => rmSync(scratch, { recursive: true, force: true }));
    const startHost = async (): Promise<ChildProcess> => {
      await refuseIfAnswering(ORIGIN);
      // The working directory is the scratch folder, so the default `.fsdev/blobs` lands there.
      const child = spawn(TSX, [here(import.meta.url, "host.mts")], {
        cwd: scratch,
        env: { ...process.env, PORT: String(PORT), GOAL_DB: join(scratch, "store.sqlite") },
        stdio: ["ignore", "inherit", "inherit"],
        detached: true,
      });
      const healthy = () => fetch(`${ORIGIN}/healthz`).then((r) => r.ok, () => false);
      if (await until(healthy, (up) => up, { ms: 30_000 })) return child;
      stopProcessGroup(child, "SIGKILL");
      throw new Error("the host never answered /healthz");
    };

    // Server A: two turns of files into each flow. Then the crash, and Server B on the same store.
    let host = await startHost();
    defer(() => stopProcessGroup(host, "SIGKILL"));
    const withBlock = await sendTwoTurns(alice(), "with-block");
    const withoutBlock = await sendTwoTurns(alice(), "without-block");
    host = await crashAndRestart(host, startHost);

    const reader = alice();
    return { reader, withBlock, withoutBlock, listed: await listOf(reader, withBlock.sessionId) };
  })
  .it("after the restart, with-block lists each file sent, with its name, type and turn", ({ listed, withBlock, over, equal, fail, evidence }) => {
    const entries = over("list · with-block's entries after the restart", listed.entries);
    equal("list", entries.length, 3, "entries after the restart");
    for (const { file, requestId } of withBlock.sent) {
      const entry = entries.find((e) => e.ref === file.data);
      if (entry === undefined) {
        fail("list", `no entry for ${file.filename}`);
        continue;
      }
      const got = { topic: entry.topic, filename: entry.filename, mediaType: entry.mediaType, requestId: entry.requestId };
      equal("list", got, { topic: parseBlobRef(file.data), filename: file.filename, mediaType: file.mediaType, requestId }, `${file.filename}`);
    }
    evidence(`SIGKILL and restart on the same SQLite store; with-block lists ${entries.length} entries`);
  })
  .it("the list holds references, not bytes", ({ listed, check, evidence }) => {
    const base64Runs = listed.wire.match(BASE64_RUN) ?? [];
    check("size", listed.wire.length < LIST_LIMIT, `the list is ${listed.wire.length} bytes, expected under ${LIST_LIMIT}`);
    check("size", base64Runs.length === 0, `the list holds ${base64Runs.length} base64 run(s) over 1 KB`);
    evidence(`${listed.wire.length} bytes, ${base64Runs.length} base64 runs`);
  })
  .it("the same flow without the block has no list and still serves its files", async ({ reader, withBlock, withoutBlock, over, check, equal, evidence }) => {
    const declaredIn = async (sessionId: string) =>
      (await reader.resources.getResourceManifest(sessionId)).resources.filter(
        (r) => r.ref === ATTACHMENTS || (r as { pattern?: string }).pattern === `${ATTACHMENTS}/*`,
      );
    // The manifest read can see the list at all: with-block's names it.
    check("without", (await declaredIn(withBlock.sessionId)).length === 1, "with-block's manifest does not name the list, so its absence below shows nothing");
    equal("without", await declaredIn(withoutBlock.sessionId), [], "without-block's declared list");
    const reads = over("without · without-block's reads", await Promise.all(withoutBlock.sent.map(({ file }) => readStatus(file))));
    equal("without", reads, [200, 200, 200], "without-block's reads");
    evidence(`without-block declares no list, reads ${JSON.stringify(reads)}`);
  })
  .it("deleting with-block's session takes its list and its files", async ({ reader, withBlock, over, equal, check, evidence }) => {
    await reader.sessions.delete(withBlock.sessionId);
    const after = await listOf(reader, withBlock.sessionId);
    equal("delete", after.entries.length, 0, "entries left after the session delete");
    const reads = over("delete · with-block's reads after the delete", await Promise.all(withBlock.sent.map(({ file }) => readStatus(file))));
    check("delete", reads.every((status) => status === 404), `reads answered ${JSON.stringify(reads)}, expected all 404`);
    evidence(`after the session delete ${after.entries.length} entries, reads ${JSON.stringify(reads)}`);
  })
  .run();
