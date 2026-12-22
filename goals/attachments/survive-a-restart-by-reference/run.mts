/**
 * Goal check, FIX-824 (the FIX-2516 kill line): a file sent to a running local
 * server comes back byte for byte after a restart, to the people who can read
 * its session and to no one else, while every session read carries only a
 * reference to it. See goal.md.
 *
 *   Server A: `host.mts`, a local server on on-disk SQLite that names no
 *             `blobs` slot, run in a scratch working directory. Alice uploads
 *             ten fresh PNGs and a readable PDF of exactly 20 MB through the upload
 *             route, then sends one message naming all eleven into a session.
 *             The server is crashed (SIGKILL to its process group).
 *   Server B: a fresh process on the same store and folder. Through the read
 *             route only: each file's bytes hash-equal what was uploaded; the
 *             session read is small, holds the eleven references and no
 *             base64; Bob's read of each id is a 404.
 *   Repo:     no store adapter changed, no package gained a dependency.
 *
 * One goal-DSL leg; its tags are bare (`reads`, `session-read`, `other-user`,
 * `repo`). Controls (same command), each a load-time patch that reaches the
 * host through the environment:
 *   `GOAL_CONTROL=memory-blobs`: the engine's default puts a durable
 *     profile's files in memory, as it would if blobs ignored where the
 *     sessions live. `reads` must fail.
 *   `GOAL_CONTROL=owner-blind`: the route guard stops comparing the caller
 *     with the session's owner, so a file is served to whoever names its id.
 *     `other-user` must fail.
 *
 * Run: pnpm tsx goals/attachments/survive-a-restart-by-reference/run.mts
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { createClient, type ClientFetch } from "@flow-state-dev/client";
import { parseBlobRef } from "@flow-state-dev/core/attachments";
import { makePdf } from "../../../packages/engine/test/blobs/pdf-fixture.ts";
import { REPO_ROOT, crashAndRestart, goalTmpDir, type Host, type ModulePatch, type StartHostOptions } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";

/** Files in memory whatever the sessions do: the default D1 rejected's opposite, for the control. */
const MEMORY_BLOBS: ModulePatch[] = [
  {
    module: "packages/engine/src/flowstate/resolve-slots.ts",
    from: "return storesPersist\\(stores\\)",
    to: "return false",
  },
];

/** The guard serves another user's session, and so its files: the check `other-user` exists for. */
const OWNER_BLIND: ModulePatch[] = [
  {
    module: "packages/engine/src/routes/route-auth.ts",
    from: "effective\\.kind === \"session\" && owner !== undefined && principal\\.userId !== owner",
    to: "false",
  },
  {
    module: "packages/engine/src/routes/route-auth.ts",
    from: "if \\(owner !== undefined && principal\\.userId !== owner\\)",
    to: "if (false)",
  },
];

const PORT = 4_000 + Math.floor(Math.random() * 1_000);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const SCRATCH = goalTmpDir("survive-a-restart-by-reference");
const DB = join(SCRATCH, "store.sqlite");
const HOST = join(REPO_ROOT, "goals", "attachments", "survive-a-restart-by-reference", "host.mts");
const TSX = join(REPO_ROOT, "node_modules", ".bin", "tsx");
const PDF_BYTES = 20 * 1024 * 1024;
const SESSION_READ_LIMIT = 20 * 1024;

/** Start the server in the scratch folder, on the shared store, and wait for it to answer. A control's patch reaches it through the environment. */
function serve(host: (options: StartHostOptions) => Promise<Host>): Promise<Host> {
  // The working directory is the scratch folder, so the default `.flow-state/data/app/blobs` lands there.
  return host({
    name: "the host",
    command: TSX,
    args: [HOST],
    cwd: SCRATCH,
    env: { ...process.env, PORT: String(PORT), GOAL_DB: DB },
    port: PORT,
    ready: "/healthz",
    timeoutMs: 30_000,
    onOutput: (chunk) => process.stderr.write(chunk),
  });
}

/** A fetch as `user`: the host reads who is asking from `x-user`. */
const as =
  (user: string): ClientFetch =>
  (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set("x-user", user);
    return fetch(input, { ...init, headers });
  };

const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** A fresh PNG-shaped file: the signature, then random bytes, so no two runs share one. */
function freshPng(): Uint8Array {
  const body = randomBytes(64 * 1024 + Math.floor(Math.random() * 64 * 1024));
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), body]));
}

/** A readable one-page PDF of exactly `PDF_BYTES`, new random bytes on every call. */
const freshPdf = (): Uint8Array => makePdf(["goal"], { padTo: PDF_BYTES });

/** The repo-side "not done if" lines: no store adapter changed, no dependency added. Each failure is `repo`. */
function repoCheck(fail: LegContext["fail"]): void {
  const base = execFileSync("git", ["merge-base", "HEAD", "origin/main"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  const untouched = ["packages/store-sqlite", "packages/store-postgres", "packages/engine/src/stores/filesystem", "packages/engine/src/stores/memory"];
  const changed = execFileSync("git", ["diff", "--name-only", base, "--", ...untouched], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  if (changed !== "") fail("repo", `store adapters changed: ${changed.split("\n").join(", ")}`);
  const manifests = execFileSync("git", ["diff", "--name-only", base, "--", "packages/*/package.json"], { cwd: REPO_ROOT, encoding: "utf8" })
    .trim()
    .split("\n")
    .filter(Boolean);
  for (const manifest of manifests) {
    const read = (ref: string | undefined): Record<string, string> => {
      try {
        const text = ref === undefined
          ? execFileSync("cat", [manifest], { cwd: REPO_ROOT, encoding: "utf8" })
          : execFileSync("git", ["show", `${ref}:${manifest}`], { cwd: REPO_ROOT, encoding: "utf8" });
        return (JSON.parse(text) as { dependencies?: Record<string, string> }).dependencies ?? {};
      } catch {
        return {};
      }
    };
    const before = read(base);
    const added = Object.keys(read(undefined)).filter((name) => !(name in before));
    if (added.length > 0) fail("repo", `${manifest} gained dependencies: ${added.join(", ")}`);
  }
}

await goal("attachments › survive a restart by reference", { model: "n/a", issue: "FIX-824" })
  .control("memory-blobs", { patches: MEMORY_BLOBS, mustFail: ["reads"] })
  .control("owner-blind", { patches: OWNER_BLIND, mustFail: ["other-user"] })
  .it("eleven files come back byte for byte after a crash, to their owner only, and every session read holds references", async ({ host: start, defer, fail, over, evidence }) => {
    defer(() => rmSync(SCRATCH, { recursive: true, force: true }));
    // --- Server A: upload eleven files, send them in one message -------------
    const host = await serve(start);
    const alice = createClient({ userId: "alice", baseUrl: ORIGIN, fetcher: as("alice") });
    const files = [
      ...Array.from({ length: 10 }, (_, i) => ({ bytes: freshPng(), mediaType: "image/png", filename: `shot-${i + 1}.png` })),
      { bytes: freshPdf(), mediaType: "application/pdf", filename: "report.pdf" },
    ];
    const uploaded = [];
    for (const f of files) {
      uploaded.push({ ...f, attachment: await alice.upload({ data: f.bytes, mediaType: f.mediaType, filename: f.filename }) });
    }
    const session = await alice.flow("chat").createSession();
    const attachments = uploaded.map((u) => u.attachment);
    // By hand, as the spec's client example does: the reference list beside the input.
    const sent = await fetch(`${ORIGIN}/api/flows/chat/${session.id}/actions/send`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-user": "alice" },
      body: JSON.stringify({ input: { message: "here are the files", files: attachments }, attachments }),
    });
    if (sent.status !== 202) throw new Error(`setup: the send answered ${sent.status}: ${await sent.text()}`);
    const requestId = ((await sent.json()) as { request: { id: string } }).request.id;
    const ended = await alice.flow("chat").request(requestId).wait({ timeoutMs: 30_000 });
    if (ended.status !== "completed") throw new Error(`setup: the send ended ${ended.status}`);

    // --- The crash, and Server B on the same store and folder ----------------
    await crashAndRestart(host.child, () => serve(start));

    // reads: every file, through the read route, as its session's owner.
    const ids = over("reads · the eleven references", uploaded.map((u) => parseBlobRef(u.attachment.data)).filter((id): id is string => id !== undefined));
    let matched = 0;
    for (const [index, id] of ids.entries()) {
      const read = await fetch(`${ORIGIN}/api/flows/blobs/${id}`, { headers: { "x-user": "alice" } });
      if (read.status !== 200) {
        fail("reads", `${uploaded[index]!.filename} answered ${read.status} after the restart`);
        continue;
      }
      const got = sha(new Uint8Array(await read.arrayBuffer()));
      if (got !== sha(uploaded[index]!.bytes)) fail("reads", `${uploaded[index]!.filename} came back different (sha256 ${got.slice(0, 12)}…)`);
      else matched += 1;
    }
    if (ids.length !== 11) fail("reads", `${ids.length} references to read, expected 11`);

    // session-read: what a reload reads, measured as it crosses the wire.
    const sessionRead =
      (await (await fetch(`${ORIGIN}/api/flows/sessions/${session.id}`, { headers: { "x-user": "alice" } })).text()) +
      (await (await fetch(`${ORIGIN}/api/flows/sessions/${session.id}/requests`, { headers: { "x-user": "alice" } })).text());
    const refsInRead = new Set(over("session-read · references in it", ids.filter((id) => sessionRead.includes(id))));
    const base64Runs = sessionRead.match(/[A-Za-z0-9+/=]{1024,}/g) ?? [];
    if (sessionRead.length >= SESSION_READ_LIMIT) fail("session-read", `${sessionRead.length} bytes, expected under ${SESSION_READ_LIMIT}`);
    if (refsInRead.size !== 11) fail("session-read", `holds ${refsInRead.size} of the 11 references`);
    if (base64Runs.length > 0) fail("session-read", `holds ${base64Runs.length} base64 run(s) over 1 KB`);

    // other-user: Bob, signed in, reads each id and is told there is no such file.
    const bobStatuses = over(
      "other-user · Bob's reads",
      await Promise.all(ids.map(async (id) => (await fetch(`${ORIGIN}/api/flows/blobs/${id}`, { headers: { "x-user": "bob" } })).status)),
    );
    const served = bobStatuses.filter((status) => status !== 404);
    if (served.length > 0) fail("other-user", `Bob's reads answered ${JSON.stringify(bobStatuses)}, expected all 404`);

    // repo: the kill line's "no new dependency, no store adapter changed".
    repoCheck(fail);

    evidence(
      `crashed and restarted on the same SQLite store; ${matched}/11 files read back sha256-equal through the read route ` +
      `(10 PNGs, a ${PDF_BYTES}-byte PDF); session read ${sessionRead.length} bytes with ${refsInRead.size} references and no base64 run; ` +
      `Bob's 11 reads all 404; no store adapter changed, no dependency added`,
    );
  })
  .run();
