/**
 * A run-scoped workspace belongs to one request, never to a request id.
 *
 * The bash tool's `scope: "run"` workspace on the local provider is a
 * directory on disk, one per request, shared by that request's blocks. A
 * request id is the caller's to choose and is not a secret, so another user in
 * the same tenant can learn one from a 202 and send it on their own call. What
 * that must get them is an empty workspace of their own, whether the first
 * user's request is still on record or session retention has already deleted
 * it.
 *
 * A run's folder is removed when its request ends, but not every request gets
 * there: one whose process died leaves its folder until the next start-up
 * sweep, and that leftover outlives the record. So each case plants Alice's
 * note back in her folder after her request ended, as such a request would
 * have left it, and the second case is the one a key on the id alone gets
 * wrong.
 *
 * Every assertion reads what Bob's OWN command printed. His command tags its
 * output (`BOB_SAW:`), so an item of Alice's that a replay happened to carry
 * can never pass for his run reading her file.
 */
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineFlow, handler } from "@flow-state-dev/core";
import { createBashBlocks, releaseBashSandbox } from "@flow-state-dev/tools/bash";
import { z } from "zod";
import { shortenRetentionGrace, startTwoUserServer, waitFor, type TwoUserServer } from "./harness";

const provider = { type: "local", scope: "run" } as const;
const { bashCommand } = createBashBlocks({ provider });

const SECRET = "alice-secret-7f3a";
/** Alice writes her note and reads it back, so her run provably wrote it, then names her folder. */
const ALICE_WRITES = `echo ${SECRET} > note.txt && cat note.txt && pwd`;
/** Alice, retrying her own request, reads what her first attempt left. */
const ALICE_READS = "printf ALICE_SAW: && (cat note.txt 2>/dev/null || echo NO_FILE)";
/** Bob reads whatever is there, then leaves a note of his own over it. */
const BOB_READS = "printf BOB_SAW: && (cat note.txt 2>/dev/null || echo NO_FILE) && echo bob > note.txt";

const scratch = defineFlow({
  kind: "scratch",
  // Evict every completed request older than 1ms when the next one in the
  // session completes: the smallest retention that frees an id.
  session: { retention: { maxAge: "1ms" } },
  // The documented cleanup wiring: release the sandbox when the request ends.
  // The directory goes after the request's last drain, not here.
  request: {
    hooks: { requestFinished: [handler({
      name: "scratch-release",
      execute: async (_input, ctx) => {
        await releaseBashSandbox(provider, ctx);
      }
    })] }
  },
  actions: {
    run: {
      inputSchema: z.object({ command: z.string() }),
      block: bashCommand
    }
  }
});

let server: TwoUserServer;
let home: string;
let cwd: string;

beforeEach(async () => {
  home = process.cwd();
  // A directory per case, so one case's files never count in another's.
  cwd = await mkdtemp(join(tmpdir(), "fsd-run-workspace-"));
  process.chdir(cwd); // run workspaces land under `.flow-state/data/app/workspaces/` here
  server = await startTwoUserServer([scratch()]);
});

afterEach(async () => {
  await server.close();
  process.chdir(home);
  await rm(cwd, { recursive: true, force: true });
});

type Caller = ReturnType<TwoUserServer["as"]>;

/**
 * Run `command` as `caller`, wait for it to settle, and return its id and
 * replay. With `until`, also wait for the replay to carry that text: a retry
 * of a request already on record reads "completed" from its first attempt
 * until the retry's own items land.
 */
async function run(
  caller: Caller,
  sessionId: string,
  command: string,
  requestId?: string,
  until?: string
) {
  const response = await caller(`/scratch/${sessionId}/actions/run`, {
    method: "POST",
    body: JSON.stringify({ input: { command }, ...(requestId === undefined ? {} : { requestId }) })
  });
  expect(response.status).toBe(202);
  const { request } = (await response.json()) as { request: { id: string } };
  const status = await waitFor(async () => {
    const res = await caller(`/scratch/requests/${request.id}/status`);
    if (res.status !== 200) return undefined;
    const body = (await res.json()) as { status: string };
    return body.status === "in_progress" ? undefined : body.status;
  }, `request ${request.id} to settle`);
  expect(status).toBe("completed");
  const text = await waitFor(async () => {
    // The command's output is the block's result, which rides on its
    // block_trace; a plain client stream withholds trace items. The trace
    // also carries the command itself, so wait on the output field, not on
    // marker text the command contains.
    const stream = await caller(`/scratch/requests/${request.id}/stream?include=trace`);
    const body = await stream.text();
    return until === undefined || body.includes(`"stdout":"${until}`) ? body : undefined;
  }, `request ${request.id} to show ${until ?? "its replay"}`);
  return { id: request.id, text };
}

/**
 * The folder Alice's run worked in, as her command printed it. Checks the
 * request end removed it, then puts her note back as a request that died
 * before its end would have left it.
 */
async function leaveAliceFolderBehind(replay: string): Promise<string> {
  const printed = new RegExp(`"stdout":"${SECRET}\\\\n([^"\\\\]+)\\\\n"`).exec(replay);
  expect(printed).not.toBeNull();
  const folder = printed![1]!;
  expect(folder.startsWith(join(cwd, ".flow-state", "data", "app", "workspaces", "run"))).toBe(true);
  await waitFor(async () => (existsSync(folder) ? undefined : true), `${folder} to be removed at request end`);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "note.txt"), `${SECRET}\n`);
  return folder;
}

/**
 * Every file under the run workspaces' root whose content is exactly `text`,
 * once the root holds only what `leaveAliceFolderBehind` left in `folder`. A
 * request reads "completed" before its own folder is removed, so a read made
 * right away can list a file that is gone when it opens it.
 */
async function filesHolding(text: string, folder: string): Promise<string[]> {
  const root = join(cwd, ".flow-state", "data", "app", "workspaces", "run");
  return waitFor(async () => {
    const hits: string[] = [];
    try {
      for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        if (!entry.parentPath.startsWith(folder)) return undefined;
        const file = join(entry.parentPath, entry.name);
        if ((await readFile(file, "utf8")).trim() === text) hits.push(file);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    return hits;
  }, "the other runs' folders to be removed");
}

describe("a run workspace, when another user sends the same request id", () => {
  it("while the first request is on record: Bob gets his own request and an empty workspace", async () => {
    const alice = server.as("alice");
    const bob = server.as("bob");

    const a = await run(alice, "s_alice", ALICE_WRITES);
    expect(a.text).toContain(`"stdout":"${SECRET}`); // Alice's run really wrote it
    const folder = await leaveAliceFolderBehind(a.text);

    const b = await run(bob, "s_bob", BOB_READS, a.id, "BOB_SAW:");
    expect(b.id).not.toBe(a.id);
    expect(b.text).toContain("BOB_SAW:NO_FILE");
    expect(b.text).not.toContain(`BOB_SAW:${SECRET}`);

    // Bob's request ending removed his folder and left Alice's alone.
    expect(await filesHolding(SECRET, folder)).toHaveLength(1);

    // Alice retrying her own request, still on record, is the same request
    // and finds the file in her folder; its end then removes that folder.
    const again = await run(alice, "s_alice", ALICE_READS, a.id, "ALICE_SAW:");
    expect(again.id).toBe(a.id);
    expect(again.text).toContain(`ALICE_SAW:${SECRET}`);
    await waitFor(async () => (existsSync(folder) ? undefined : true), `${folder} to be removed at the retry's end`);
  });

  it("after retention deleted the first request: Bob runs under that id and still sees an empty workspace", async () => {
    const alice = server.as("alice");
    const bob = server.as("bob");
    // Retention spares a request for a window after its run finishes; keep
    // it short so the polling below sees a real eviction.
    shortenRetentionGrace();

    const a = await run(alice, "s_alice", ALICE_WRITES);
    expect(a.text).toContain(`"stdout":"${SECRET}`);
    const folder = await leaveAliceFolderBehind(a.text);

    // Real retention, over HTTP: each later request Alice completes in her
    // session evicts her older completed ones. Poll until her first id is
    // gone rather than trusting a sleep. Her record goes; her leftover stays.
    await waitFor(async () => {
      await run(alice, "s_alice", "true");
      const status = await alice(`/scratch/requests/${a.id}/status`);
      return status.status === 404 ? true : undefined;
    }, `retention to delete ${a.id}`);

    const b = await run(bob, "s_bob", BOB_READS, a.id, "BOB_SAW:");
    // The id is free, so Bob's request really is under Alice's old id: the
    // case asks the key, not the owner check in front of it.
    expect(b.id).toBe(a.id);
    expect(b.text).toContain("BOB_SAW:NO_FILE");
    expect(b.text).not.toContain(`BOB_SAW:${SECRET}`);

    // Bob's write landed in his own workspace: Alice's note is intact.
    expect(await filesHolding(SECRET, folder)).toHaveLength(1);
  });
});
