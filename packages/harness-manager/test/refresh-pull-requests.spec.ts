/**
 * A run session's recorded pull requests, read again from GitHub
 * (`refreshRecordedPullRequests` on the server, the coding flow's
 * `refreshPullRequests` action, and `refreshSessionPullRequests` from a page).
 *
 * The record is written when a run sees a pull request and when its task's
 * wait on it wakes. Once the task has ended (failed, cancelled) its follow
 * ends too, so a pull request merged afterwards stayed `open` in the record for
 * good, and a screen listing it said *open* under "Open". What a person relies
 * on: a list that refreshes shows it merged (or closed) and titled, and the
 * record keeps both; one GitHub can't answer for keeps its last sighting, one
 * already ended is never asked about again, and a refresh never wakes a task
 * (it records no new pull request, so no follow is made).
 *
 * `gh` is a stub on `PATH` answering from a state the test sets, as in
 * `await-pull-requests.spec.ts`.
 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ClientHttpError, type CollectionListPage, type ResourceManifest } from "@flow-state-dev/client";
import { OBSERVED_PULL_REQUESTS, pullRequestKey, writePullRequests, type PullRequestCollection } from "@flow-state-dev/core/harness";
import type { BlockContext } from "@flow-state-dev/core/types";
import { readPullRequestStates, refreshRecordedPullRequests, waitedPullRequests } from "../src/await-pull-requests";
import { refreshSessionPullRequests, type RefreshPullRequestsClient } from "../src/browser";
import { REFRESH_PULL_REQUESTS } from "../src/coder-flow-name";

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

describe("refreshRecordedPullRequests", () => {
  it("writes a pull request merged since it was recorded open back as merged, keeping its run's stamp", async () => {
    const { entries, collection, ctx } = recordCollection();
    await seen(collection, 5801, "open");
    setGh({ states: { 5801: "merged" } });

    const done = await refreshRecordedPullRequests(ctx, OPTIONS);

    expect(done.read.map((pr) => [pr.number, pr.state])).toEqual([[5801, "merged"]]);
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
    setGh({ states: { 7: "merged", 8: "open" }, titles: { 7: "Sub-task checklist", 8: "Renamed on GitHub" } });

    await refreshRecordedPullRequests(ctx, OPTIONS);

    expect(entries.get(key(7))).toMatchObject({ state: "merged", title: "Sub-task checklist" });
    expect(entries.get(key(8))?.title).toBe("Pull request 8");
  });

  it("never records a pull request it wasn't already holding, so nothing new is followed", async () => {
    const { entries, collection, ctx } = recordCollection();
    await seen(collection, 7, "open");
    setGh({ states: { 7: "merged" } });

    await refreshRecordedPullRequests(ctx, OPTIONS);

    expect([...entries.keys()]).toEqual([key(7)]);
  });

  it("writes one closed without merging back as closed, and leaves one still open as open", async () => {
    const { entries, collection, ctx } = recordCollection();
    await seen(collection, 7, "open");
    await seen(collection, 8, "open");
    setGh({ states: { 7: "closed", 8: "open" } });

    await refreshRecordedPullRequests(ctx, OPTIONS);

    expect(entries.get(key(7))?.state).toBe("closed");
    expect(entries.get(key(8))?.state).toBe("open");
  });

  it("never asks GitHub again about one recorded merged or closed: neither comes back", async () => {
    const { collection, ctx } = recordCollection();
    await seen(collection, 7, "merged");
    await seen(collection, 8, "closed");
    setGh({ states: {} });

    const done = await refreshRecordedPullRequests(ctx, OPTIONS);

    expect(done.read).toEqual([]);
    expect(ghReads()).toEqual([]);
  });

  it("keeps the last sighting of one GitHub can't answer for, and still writes the others", async () => {
    const { entries, collection, ctx } = recordCollection();
    await seen(collection, 7, "open");
    await seen(collection, 8, "open");
    setGh({ states: { 8: "merged" }, fail: [7] });

    const done = await refreshRecordedPullRequests(ctx, OPTIONS);

    expect(done.unreadable.map((u) => u.key)).toEqual([key(7)]);
    expect(entries.get(key(7))?.state).toBe("open");
    expect(entries.get(key(8))?.state).toBe("merged");
  });

  // An entry's host is whatever link a run's tool output named, so asking it would hand the host's `gh`
  // and its credentials to any server an agent (or a repository it read) wrote into that link.
  it("never asks a host other than GitHub's: not another site, an address, or localhost", async () => {
    const { entries, collection, ctx } = recordCollection();
    for (const host of ["evil.example", "169.254.169.254", "localhost"]) await seenOn(collection, host, 7);
    await seen(collection, 8, "open");
    setGh({ states: { 7: "merged", 8: "merged" } });

    const done = await refreshRecordedPullRequests(ctx, OPTIONS);

    expect(ghReads()).toEqual(["repos/acme/app/pulls/8"]);
    expect(done.unreadable.map((u) => u.key)).toEqual(["evil.example", "169.254.169.254", "localhost"].map((host) => keyOn(host, 7)));
    for (const host of ["evil.example", "169.254.169.254", "localhost"]) expect(entries.get(keyOn(host, 7))?.state).toBe("open");
  });

  it("asks the Enterprise host the operator set as GH_HOST, but never an address even when GH_HOST names one", async () => {
    const before = process.env.GH_HOST;
    try {
      const { entries, collection, ctx } = recordCollection();
      await seenOn(collection, "ghe.acme.test", 7);
      setGh({ states: { 7: "merged" } });
      process.env.GH_HOST = "GHE.acme.test";
      await refreshRecordedPullRequests(ctx, OPTIONS);
      expect(entries.get(keyOn("ghe.acme.test", 7))?.state).toBe("merged");

      writeFileSync(ghLog, "");
      await seenOn(collection, "10.0.0.5", 9);
      process.env.GH_HOST = "10.0.0.5";
      await refreshRecordedPullRequests(ctx, OPTIONS);
      expect(ghReads()).toEqual([]);
    } finally {
      if (before === undefined) delete process.env.GH_HOST;
      else process.env.GH_HOST = before;
    }
  });

  it("asks GitHub nothing once its request is cancelled", async () => {
    const { entries, collection, ctx } = recordCollection();
    await seen(collection, 7, "open");
    setGh({ states: { 7: "merged" } });
    const cancelled = new AbortController();
    cancelled.abort();

    await refreshRecordedPullRequests(ctx, { ...OPTIONS, signal: cancelled.signal });

    expect(ghReads()).toEqual([]);
    expect(entries.get(key(7))?.state).toBe("open");
  });

  it("reads nothing in a session with no record", async () => {
    expect(await refreshRecordedPullRequests({ resources: {} } as unknown as Pick<BlockContext, "resources">, OPTIONS)).toEqual({ read: [], unreadable: [] });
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

/** A client over one run session's record, whose `refreshPullRequests` send runs `onRefresh` against it. */
function pageClient(record: Map<string, Record<string, unknown>>, onRefresh: () => Promise<void>) {
  const sent: Array<{ flow: string; action: string; sessionId: string }> = [];
  const manifest: ResourceManifest = {
    flowKind: "coder",
    resources: [
      { ref: OBSERVED_PULL_REQUESTS, kind: "collection", scope: "session", pattern: `${OBSERVED_PULL_REQUESTS}/**`, hasClientData: true, client: { state: { read: true } } },
    ],
  };
  const lookups: string[] = [];
  const client = {
    sessions: {
      get: async (id: string) => {
        lookups.push(id);
        return { flowId: "coder-instance-1", flowKind: "coder" };
      },
    },
    flow: (address: string) => ({
      send: async (action: string, _input: unknown, options: { sessionId: string }) => {
        sent.push({ flow: address, action, sessionId: options.sessionId });
        const done = onRefresh();
        return { wait: async () => done };
      },
    }),
    resources: {
      getResourceManifest: async () => manifest,
      listCollectionResources: async (): Promise<CollectionListPage> => ({
        items: [...record.entries()].map(([k, data]) => ({ topic: k.slice(`${OBSERVED_PULL_REQUESTS}/`.length), clientData: data })),
      }),
    },
  } as unknown as RefreshPullRequestsClient;
  return { client, sent, lookups };
}

describe("refreshSessionPullRequests", () => {
  it("asks the run session's coding flow to read its pull requests again, then reads them merged", async () => {
    const { entries, collection, ctx } = recordCollection();
    await seen(collection, 5801, "open");
    setGh({ states: { 5801: "merged" } });
    const record = new Map<string, Record<string, unknown>>();
    const mirror = () => {
      record.clear();
      for (const [k, v] of entries) record.set(`${OBSERVED_PULL_REQUESTS}/${k}`, v);
    };
    mirror();
    const { client, sent } = pageClient(record, async () => {
      await refreshRecordedPullRequests(ctx, OPTIONS);
      mirror();
    });

    const read = await refreshSessionPullRequests(client, "dsx_run");

    expect(sent).toEqual([{ flow: "coder-instance-1", action: REFRESH_PULL_REQUESTS, sessionId: "dsx_run" }]);
    expect(read.map((pr) => [pr.number, pr.state])).toEqual([[5801, "merged"]]);
  });

  it("still reads the record as it stands when the refresh can't be sent", async () => {
    const record = new Map<string, Record<string, unknown>>([
      [`${OBSERVED_PULL_REQUESTS}/${key(7)}`, { host: "github.com", repository: "acme/app", number: 7, url: "https://github.com/acme/app/pull/7", title: "Pull request 7", state: "open" }],
    ]);
    const { client } = pageClient(record, async () => {
      throw new Error("409");
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const read = await refreshSessionPullRequests(client, "dsx_run");

    expect(read.map((pr) => [pr.number, pr.state])).toEqual([[7, "open"]]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("looks a run session's flow up once, however often it refreshes", async () => {
    const { client, sent, lookups } = pageClient(new Map(), async () => {});

    await refreshSessionPullRequests(client, "dsx_run");
    await refreshSessionPullRequests(client, "dsx_run");

    expect(sent).toHaveLength(2);
    expect(lookups).toEqual(["dsx_run"]);
  });

  // Two open pages each send one; the session runs one walk and refuses the other, which is no failure.
  it("says nothing when the refresh is refused because one is already running", async () => {
    const { client } = pageClient(new Map(), async () => {
      throw new ClientHttpError("refreshPullRequests is running", { status: 409, body: null });
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await refreshSessionPullRequests(client, "dsx_run");

    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
