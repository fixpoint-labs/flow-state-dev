/**
 * A recorded pull request read again from GitHub when the session hears it
 * close (`readClosedPullRequest`, the coding flow's `onClosed`).
 *
 * The record is written when a run sees a pull request and when its task's
 * wait on it wakes. A pull request merged after its task ended stayed `open`
 * in the record for good, and a screen listing it said *open*. Its close
 * reaches the session through the follow's subscription (the routines' poll,
 * or the webhook); what a person relies on: the record then holds it merged
 * (or closed) and titled, only GitHub's own host is asked, and nothing new is
 * recorded, so nothing new is followed.
 *
 * `gh` is a stub on `PATH` answering from a state the test sets, as in
 * `await-pull-requests.spec.ts`.
 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { OBSERVED_PULL_REQUESTS, pullRequestKey, writePullRequests, type PullRequestCollection } from "@flow-state-dev/core/harness";
import type { BlockContext } from "@flow-state-dev/core/types";
import { readClosedPullRequest, readPullRequestStates, refreshOpenPullRequests, waitedPullRequests } from "../src/await-pull-requests";

const PATH = process.env.PATH;
let bin: string;
let ghState: string;
let ghLog: string;

/** Each pull request's state on GitHub; a number in `fail` can't be read. */
const setGh = (state: { states: Record<number, "open" | "merged" | "closed">; titles?: Record<number, string>; fail?: number[] }) => writeFileSync(ghState, JSON.stringify(state));
const ghReads = () => readFileSync(ghLog, "utf8").split("\n").filter((line) => line !== "");

beforeAll(() => {
  bin = mkdtempSync(join(tmpdir(), "harness-manager-refresh-prs-"));
  ghState = join(bin, "state.json");
  ghLog = join(bin, "calls.log");
  writeFileSync(ghLog, "");
  writeFileSync(
    join(bin, "gh"),
    `#!/usr/bin/env node
const fs = require("node:fs");
const path = process.argv[process.argv.length - 1];
fs.appendFileSync(${JSON.stringify(ghLog)}, path + "\\n");
const state = JSON.parse(fs.readFileSync(${JSON.stringify(ghState)}, "utf8"));
const read = /pulls\\/(\\d+)$/.exec(path);
if (read === null) { process.stderr.write("unexpected gh call: " + path + "\\n"); process.exit(1); }
const n = Number(read[1]);
if ((state.fail ?? []).includes(n)) { process.stderr.write("gh: not logged in\\n"); process.exit(1); }
const s = state.states[n] ?? "open";
const title = (state.titles ?? {})[n] ?? "Pull request " + n;
process.stdout.write(JSON.stringify({
  number: n, html_url: "https://github.com/acme/app/pull/" + n, title,
  state: s === "open" ? "open" : "closed", merged: s === "merged",
  merged_at: s === "merged" ? "2026-11-28T03:03:26Z" : null,
  head: { ref: "b", sha: "abc", repo: { full_name: "acme/app" } }, base: { repo: { full_name: "acme/app" } },
}));
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  process.env.PATH = `${bin}${delimiter}${PATH ?? ""}`;
});

afterEach(() => writeFileSync(ghLog, ""));

afterAll(() => {
  process.env.PATH = PATH;
  rmSync(bin, { recursive: true, force: true });
});

/** An in-memory record collection with the slice the record's readers and writer use. */
function recordCollection() {
  const entries = new Map<string, Record<string, unknown>>();
  const collection = {
    async getOptional(key: string) {
      const state = entries.get(key);
      return state === undefined ? undefined : { state };
    },
    async upsert(key: string, patch: Record<string, unknown>) {
      entries.set(key, { ...(entries.get(key) ?? {}), ...patch });
    },
    async list() {
      return [...entries.values()].map((state) => ({ state }));
    },
  };
  return { entries, collection, ctx: { resources: { [OBSERVED_PULL_REQUESTS]: collection } } as unknown as Pick<BlockContext, "resources"> };
}

/** Record pull request `number` of acme/app as a run saw it, in `state`. */
async function seen(collection: unknown, number: number, state: "open" | "merged" | "closed") {
  await writePullRequests(
    collection as PullRequestCollection,
    [{ host: "github.com", owner: "acme", name: "app", number, url: `https://github.com/acme/app/pull/${number}`, title: `Pull request ${number}`, state }],
    { source: "tool", requestId: "req-1" },
  );
}

/** Record pull request `number` of acme/app on `host`, seen open. */
async function seenOn(collection: unknown, host: string, number: number) {
  await writePullRequests(
    collection as PullRequestCollection,
    [{ host, owner: "acme", name: "app", number, url: `https://${host}/acme/app/pull/${number}`, title: `Pull request ${number}`, state: "open" }],
    { source: "tool", requestId: "req-1" },
  );
}

const keyOn = (host: string, number: number) => pullRequestKey({ host, owner: "acme", name: "app", number });
const key = (number: number) => keyOn("github.com", number);
const OPTIONS = { cwd: tmpdir(), timeoutMs: 10_000 };

describe("readClosedPullRequest, the close of a followed pull request heard by its session", () => {
  it("writes a pull request merged since it was recorded open back as merged, keeping its run's stamp", async () => {
    const { entries, collection, ctx } = recordCollection();
    await seen(collection, 5801, "open");
    setGh({ states: { 5801: "merged" } });

    await readClosedPullRequest(ctx, key(5801), OPTIONS);

    expect(entries.get(key(5801))).toMatchObject({ state: "merged", requestId: "req-1" });
  });

  // A pull request recorded from a bare link has no title, so a list named it by its repository.
  it("fills in the title GitHub names for one recorded without one, and leaves a recorded title as it is", async () => {
    const { entries, collection, ctx } = recordCollection();
    await writePullRequests(
      collection as unknown as PullRequestCollection,
      [{ host: "github.com", owner: "acme", name: "app", number: 7, url: "https://github.com/acme/app/pull/7", state: "open" }],
      { source: "tool", requestId: "req-1" },
    );
    await seen(collection, 8, "open");
    setGh({ states: { 7: "merged", 8: "closed" }, titles: { 7: "Sub-task checklist", 8: "Renamed on GitHub" } });

    await readClosedPullRequest(ctx, key(7), OPTIONS);
    await readClosedPullRequest(ctx, key(8), OPTIONS);

    expect(entries.get(key(7))).toMatchObject({ state: "merged", title: "Sub-task checklist" });
    expect(entries.get(key(8))).toMatchObject({ state: "closed", title: "Pull request 8" });
  });

  it("reads only the pull request that closed, and records none it wasn't holding", async () => {
    const { entries, collection, ctx } = recordCollection();
    await seen(collection, 7, "open");
    await seen(collection, 8, "open");
    setGh({ states: { 7: "merged", 8: "merged" } });

    await readClosedPullRequest(ctx, key(7), OPTIONS);
    await readClosedPullRequest(ctx, key(9), OPTIONS);

    expect(ghReads()).toEqual(["repos/acme/app/pulls/7"]);
    expect(entries.get(key(8))?.state).toBe("open");
    expect([...entries.keys()]).toEqual([key(7), key(8)]);
  });

  // The close already said how it ended: a read that fails must not leave the record reading open.
  it("writes how the close said it ended when GitHub can't answer, and keeps the recorded title", async () => {
    const { entries, collection, ctx } = recordCollection();
    await seen(collection, 7, "open");
    await seen(collection, 8, "open");
    setGh({ states: {}, fail: [7, 8] });

    await readClosedPullRequest(ctx, key(7), { ...OPTIONS, outcome: "merged" });
    await readClosedPullRequest(ctx, key(8), { ...OPTIONS, outcome: "closed" });

    expect(entries.get(key(7))).toMatchObject({ state: "merged", title: "Pull request 7" });
    expect(entries.get(key(8))?.state).toBe("closed");
  });

  it("prefers what GitHub says over the close's word when it can answer, and ignores a word it doesn't know", async () => {
    const { entries, collection, ctx } = recordCollection();
    await seen(collection, 7, "open");
    setGh({ states: { 7: "merged" }, titles: { 7: "Real title" } });
    await readClosedPullRequest(ctx, key(7), { ...OPTIONS, outcome: "closed" });
    expect(entries.get(key(7))?.state).toBe("merged");

    await seen(collection, 8, "open");
    setGh({ states: {}, fail: [8] });
    await expect(readClosedPullRequest(ctx, key(8), { ...OPTIONS, outcome: "abandoned" })).rejects.toThrow();
    expect(entries.get(key(8))?.state).toBe("open");
  });

  it("throws when GitHub can't answer, and the record keeps what it had", async () => {
    const { entries, collection, ctx } = recordCollection();
    await seen(collection, 7, "open");
    setGh({ states: {}, fail: [7] });

    await expect(readClosedPullRequest(ctx, key(7), OPTIONS)).rejects.toThrow();
    expect(entries.get(key(7))?.state).toBe("open");
  });

  // An entry's host is whatever link a run's tool output named, so asking it would hand the host's `gh`
  // and its credentials to any server an agent (or a repository it read) wrote into that link.
  it("never asks a host other than GitHub's, but still writes how its close said it ended", async () => {
    const { entries, collection, ctx } = recordCollection();
    await seenOn(collection, "evil.example", 7);
    await readClosedPullRequest(ctx, keyOn("evil.example", 7), { ...OPTIONS, outcome: "merged" });
    expect(ghReads()).toEqual([]);
    expect(entries.get(keyOn("evil.example", 7))?.state).toBe("merged");
  });

  it("never asks a host other than GitHub's: not another site, an address, or localhost", async () => {
    const { entries, collection, ctx } = recordCollection();
    for (const host of ["evil.example", "169.254.169.254", "localhost"]) await seenOn(collection, host, 7);
    setGh({ states: { 7: "merged" } });

    for (const host of ["evil.example", "169.254.169.254", "localhost"]) {
      await expect(readClosedPullRequest(ctx, keyOn(host, 7), OPTIONS)).rejects.toThrow(host);
      expect(entries.get(keyOn(host, 7))?.state).toBe("open");
    }
    expect(ghReads()).toEqual([]);
  });

  it("asks the Enterprise host the operator set as GH_HOST, but never an address even when GH_HOST names one", async () => {
    const before = process.env.GH_HOST;
    try {
      const { entries, collection, ctx } = recordCollection();
      await seenOn(collection, "ghe.acme.test", 7);
      setGh({ states: { 7: "merged" } });
      process.env.GH_HOST = "GHE.acme.test";
      await readClosedPullRequest(ctx, keyOn("ghe.acme.test", 7), OPTIONS);
      expect(entries.get(keyOn("ghe.acme.test", 7))?.state).toBe("merged");

      writeFileSync(ghLog, "");
      await seenOn(collection, "10.0.0.5", 9);
      process.env.GH_HOST = "10.0.0.5";
      await expect(readClosedPullRequest(ctx, keyOn("10.0.0.5", 9), OPTIONS)).rejects.toThrow();
      expect(ghReads()).toEqual([]);
    } finally {
      if (before === undefined) delete process.env.GH_HOST;
      else process.env.GH_HOST = before;
    }
  });

  it("reads nothing in a session with no record", async () => {
    await readClosedPullRequest({ resources: {} } as unknown as Pick<BlockContext, "resources">, key(7), OPTIONS);
    expect(ghReads()).toEqual([]);
  });
});

// The task's wait reads the same record, so the same agent-written host must not reach the host's `gh` there either.
describe("readPullRequestStates, a task's wait reading its pull requests", () => {
  it("never asks a host other than GitHub's, and calls the read unreadable", async () => {
    const { collection, ctx } = recordCollection();
    await seenOn(collection, "evil.example", 7);
    setGh({ states: { 7: "merged" } });

    const prs = await waitedPullRequests(ctx, [keyOn("evil.example", 7)]);
    const read = await readPullRequestStates(ctx, prs, OPTIONS);

    expect(prs).toHaveLength(1);
    expect(read).toEqual({ unreadable: expect.stringContaining("evil.example") });
    expect(ghReads()).toEqual([]);
  });
});

/**
 * The user's run sessions, each with its own record, as `ctx.resources` reaches
 * them across sessions (`acrossSessions().list`, one page per session) and by one
 * session (`at({ session })`).
 */
function userRecords(sessions: readonly string[]) {
  const records = new Map(sessions.map((session) => [session, recordCollection()] as const));
  const resources = {
    acrossSessions: () => ({
      [OBSERVED_PULL_REQUESTS]: {
        async list(query: { after?: string } = {}) {
          const at = query.after === undefined ? 0 : sessions.indexOf(query.after) + 1;
          const session = sessions[at]!;
          const entries = [...records.get(session)!.entries.entries()].map(([key, value]) => ({ session, key, value }));
          return { entries, ...(at + 1 < sessions.length ? { next: session } : {}) };
        },
      },
    }),
    at: ({ session }: { session: string }) => records.get(session)!.ctx.resources,
  };
  return { records, ctx: { resources } as unknown as Pick<BlockContext, "resources"> };
}

// FIX-3442: a close the follow heard but couldn't deliver (or one nothing heard) left the entry `open` for good,
// and the Workstation list said *open* for a pull request merged days before. Restart and Refresh run this pass.
describe("refreshOpenPullRequests, every one of the user's still-open pull requests read again", () => {
  it("writes each session's missed merge or close back to that session's own record", async () => {
    const { records, ctx } = userRecords(["run-a", "run-b"]);
    await seen(records.get("run-a")!.collection, 6524, "open");
    await seen(records.get("run-b")!.collection, 6606, "open");
    await seen(records.get("run-b")!.collection, 6933, "open");
    setGh({ states: { 6524: "merged", 6606: "closed", 6933: "open" } });

    const done = await refreshOpenPullRequests(ctx, OPTIONS);

    expect(done).toEqual({ read: 3, unreadable: 0 });
    expect(records.get("run-a")!.entries.get(key(6524))).toMatchObject({ state: "merged", requestId: "req-1" });
    expect(records.get("run-b")!.entries.get(key(6606))).toMatchObject({ state: "closed" });
    expect(records.get("run-b")!.entries.get(key(6933))).toMatchObject({ state: "open" });
    // Nothing crosses sessions: each record holds only what it held.
    expect([...records.get("run-a")!.entries.keys()]).toEqual([key(6524)]);
  });

  it("never asks GitHub about an entry already merged or closed", async () => {
    const { records, ctx } = userRecords(["run-a"]);
    await seen(records.get("run-a")!.collection, 1, "merged");
    await seen(records.get("run-a")!.collection, 2, "closed");
    await seen(records.get("run-a")!.collection, 3, "open");
    setGh({ states: { 3: "merged" } });

    await refreshOpenPullRequests(ctx, OPTIONS);

    expect(ghReads()).toEqual(["repos/acme/app/pulls/3"]);
  });

  it("counts one GitHub can't read and still writes the others", async () => {
    const { records, ctx } = userRecords(["run-a"]);
    await seen(records.get("run-a")!.collection, 4, "open");
    await seen(records.get("run-a")!.collection, 5, "open");
    setGh({ states: { 5: "merged" }, fail: [4] });

    const done = await refreshOpenPullRequests(ctx, OPTIONS);

    expect(done).toEqual({ read: 1, unreadable: 1 });
    expect(records.get("run-a")!.entries.get(key(4))).toMatchObject({ state: "open" });
    expect(records.get("run-a")!.entries.get(key(5))).toMatchObject({ state: "merged" });
  });

  it("never asks a host other than GitHub's", async () => {
    const { records, ctx } = userRecords(["run-a"]);
    await seenOn(records.get("run-a")!.collection, "evil.example", 7);

    expect(await refreshOpenPullRequests(ctx, OPTIONS)).toEqual({ read: 0, unreadable: 1 });
    expect(ghReads()).toEqual([]);
  });
});
