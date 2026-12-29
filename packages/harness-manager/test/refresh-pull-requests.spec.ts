/**
 * The harnesses flow's `refreshPullRequests`, on a real engine: every pull
 * request the caller's run sessions still record as open is read again from
 * GitHub and written back to its own session's record, so one whose close the
 * follow missed stops reading open. Only the caller's sessions are reached.
 *
 * Red before this: no such action, and a record that said `open` stayed `open`
 * after GitHub said merged, whatever a page did.
 *
 * `gh` is a stub on `PATH` answering from the states the test sets.
 */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@flow-state-dev/client";
import { defineFlow, handler } from "@flow-state-dev/core";
import { OBSERVED_PULL_REQUESTS, observedPullRequestsCollection, writePullRequests, type PullRequestCollection } from "@flow-state-dev/core/harness";
import { createFlowState, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import { workforce } from "@flow-state-dev/workforce/kit";
import { z } from "zod";
import { refreshPullRequests } from "../src/browser";
import { harnesses } from "../src/kit";
import { workforceFolders } from "./fixtures";

const PATH = process.env.PATH;
let bin: string;
let ghState: string;
let ghLog: string;
const states: FlowState[] = [];

const setGh = (state: Record<number, "open" | "merged" | "closed">) => writeFileSync(ghState, JSON.stringify(state));
const ghReads = () => readFileSync(ghLog, "utf8").split("\n").filter((line) => line !== "");

beforeAll(() => {
  bin = mkdtempSync(join(tmpdir(), "harness-manager-refresh-flow-"));
  ghState = join(bin, "state.json");
  ghLog = join(bin, "calls.log");
  writeFileSync(ghLog, "");
  writeFileSync(
    join(bin, "gh"),
    `#!/usr/bin/env node
const fs = require("node:fs");
const path = process.argv[process.argv.length - 1];
fs.appendFileSync(${JSON.stringify(ghLog)}, path + "\\n");
const n = Number(/pulls\\/(\\d+)$/.exec(path)[1]);
const s = JSON.parse(fs.readFileSync(${JSON.stringify(ghState)}, "utf8"))[n] ?? "open";
process.stdout.write(JSON.stringify({
  number: n, html_url: "https://github.com/acme/app/pull/" + n, title: "Pull request " + n,
  state: s === "open" ? "open" : "closed", merged: s === "merged", merged_at: null,
  head: { ref: "b", sha: "abc", repo: { full_name: "acme/app" } }, base: { repo: { full_name: "acme/app" } },
}));
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  process.env.PATH = `${bin}${delimiter}${PATH ?? ""}`;
});

afterEach(async () => {
  writeFileSync(ghLog, "");
  await Promise.all(states.splice(0).map((state) => state.dispose()));
});

afterAll(() => {
  process.env.PATH = PATH;
  rmSync(bin, { recursive: true, force: true });
});

/** A run session's stand-in: it records pull requests open, and reads its record back. */
const runFlow = defineFlow({
  kind: "run-stand-in",
  actions: {
    record: {
      inputSchema: z.object({ numbers: z.array(z.number()) }),
      block: handler({
        name: "record",
        inputSchema: z.object({ numbers: z.array(z.number()) }),
        resources: { [OBSERVED_PULL_REQUESTS]: observedPullRequestsCollection },
        execute: async ({ numbers }, ctx) => {
          const refs = numbers.map((number) => ({ host: "github.com", owner: "acme", name: "app", number, url: `https://github.com/acme/app/pull/${number}`, state: "open" as const }));
          await writePullRequests(ctx.resources[OBSERVED_PULL_REQUESTS] as unknown as PullRequestCollection, refs, { source: "tool", requestId: "req-1" });
          return {};
        },
      }),
    },
    read: {
      inputSchema: z.object({}),
      block: handler({
        name: "read",
        inputSchema: z.object({}),
        resources: { [OBSERVED_PULL_REQUESTS]: observedPullRequestsCollection },
        execute: async (_input, ctx) =>
          Object.fromEntries((await ctx.resources[OBSERVED_PULL_REQUESTS].list()).map((ref) => [String(ref.state.number), ref.state.state])),
      }),
    },
  },
} as never)({ id: "run-stand-in" });

async function host() {
  const tree = join(mkdtempSync(join(tmpdir(), "harness-manager-refresh-team-")), "workforce");
  mkdirSync(join(tree, "teams/core/workers/lead"), { recursive: true });
  writeFileSync(join(tree, "teams/core/workers/lead/WORKER.md"), "---\nname: Lead\ndescription: Lead.\n---\nYou are Lead.");
  const state = createFlowState({
    kits: [harnesses({}), workforce()],
    flows: [runFlow as never],
    folders: workforceFolders(tree),
    stores: { default: { primary: inMemoryStores() } },
  } as never);
  states.push(state);
  await state.ready();
  const router = await state.getRouter();
  return (userId: string) =>
    createClient({
      userId,
      fetcher: async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(new URL(String(input instanceof Request ? input.url : input), "http://localhost"), init);
        const path = new URL(request.url).pathname.replace(/^\/api\/flows\//, "").split("/").map(decodeURIComponent);
        return request.method === "GET" ? router.GET(request, { params: { path } }) : router.POST(request, { params: { path } });
      },
    });
}

/** Run `action` in session `sessionId` of the stand-in run flow, as `client`, and return its output. */
async function run(client: ReturnType<typeof createClient>, sessionId: string, action: string, input: unknown) {
  const sent = await client.flow("run-stand-in").send(action, input, { sessionId });
  const settled = await sent.result({ timeoutMs: 10_000 });
  expect(settled.status, JSON.stringify(settled.error)).toBe("completed");
  return settled.output as Record<string, string>;
}

describe("refreshPullRequests, on the harnesses flow", () => {
  it("writes each of the caller's sessions' missed merges and closes back, and reads no one else's", async () => {
    const as = await host();
    const alice = as("alice");
    const bob = as("bob");
    await run(alice, "run-a", "record", { numbers: [6524] });
    await run(alice, "run-b", "record", { numbers: [6606, 6933] });
    await run(bob, "run-c", "record", { numbers: [77] });
    setGh({ 6524: "merged", 6606: "closed", 6933: "open", 77: "merged" });

    expect(await refreshPullRequests(alice)).toEqual({ read: 3, unreadable: 0 });

    expect(await run(alice, "run-a", "read", {})).toEqual({ 6524: "merged" });
    expect(await run(alice, "run-b", "read", {})).toEqual({ 6606: "closed", 6933: "open" });
    // Bob's record is his: alice's pass never asked about it, and it still reads open.
    expect(ghReads().some((line) => line.endsWith("/77"))).toBe(false);
    expect(await run(bob, "run-c", "read", {})).toEqual({ 77: "open" });

    // A second pass asks only about the one still open.
    writeFileSync(ghLog, "");
    expect(await refreshPullRequests(alice)).toEqual({ read: 1, unreadable: 0 });
    expect(ghReads()).toEqual(["repos/acme/app/pulls/6933"]);
  });
});
