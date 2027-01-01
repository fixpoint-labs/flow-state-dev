// FIX-2725 D2.
/**
 * The coding board view: a conversation's coding board, served at user scope
 * on the harness kit's `harnesses` flow, read through the router as a client
 * reads it.
 *
 * Why it matters: a screen draws a conversation's coding tasks from this one
 * answer, with no action run in another session and no read per card. Each
 * task's harness is its worker's `harness:` setting until its run reports
 * one; a failed task carries why; another user's conversation answers
 * nothing; and the board is heard on the conversation's board notices, an
 * empty board included, so the first task filed reaches the screen.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createFlowState, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import { observedPullRequestsCollection, planKeySegment } from "@flow-state-dev/core/harness";
import { declaredIndexes } from "@flow-state-dev/core/types";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";
import type { Harness } from "@flow-state-dev/core/harness";
import { scriptedHarness } from "../src/scripted-harness";
import { harnesses } from "../src/kit";
import { HarnessRunChangesRefused } from "../src/run-changes";
import { workforceFolders } from "./fixtures";

const states: FlowState[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const state of states.splice(0)) await state.dispose().catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const worker = (name: string, extra: string) => `---\nname: ${name}\ndescription: ${name}.\n${extra}---\nYou are ${name}.`;

function team(): string {
  const dir = join(mkdtempSync(join(tmpdir(), "fsd-coding-board-")), "workforce");
  dirs.push(dirname(dir));
  const files = {
    "teams/core/workers/lead/WORKER.md": worker("Lead", "delegates:\n  - core.codex\n"),
    "teams/core/workers/codex/WORKER.md": worker("Codex", "flow: coder\nharness: codex\n"),
  };
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
  return dir;
}

const harness: Harness = { id: "codex", label: "Codex", agent: scriptedHarness({ stepEveryMs: 1 }).slot, readiness: async () => ({ ready: true }), pass: [] };
const workspace = localWorkspaceHost({ root: join(tmpdir(), "fsd-coding-board-runs"), remotes: { allow: [] }, source: () => ({ kind: "repo", repo: tmpdir() }) });

async function boot() {
  const state = createFlowState({
    kits: [harnesses({ workspace }), workforce()], folders: workforceFolders(team()),
    fill: { [harnesses.slots.harnesses]: [harness] },
    stores: { default: { primary: inMemoryStores() } },
  });
  states.push(state);
  await state.ready();
  const router = await state.getRouter();
  const post = async (path: string[], body: unknown) => {
    const res = await router.POST(
      new Request(`http://localhost/api/flows/${path.join("/")}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      { params: { path } },
    );
    return { status: res.status, body: (await res.json()) as any };
  };
  const board = async (userId: string, sessionId: string) => {
    const answer = await post(["harnesses", "views", "codingBoard"], { userId, input: { sessionId } });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    return answer.body as { output: any[]; hears: Array<{ topic: Record<string, unknown>; kinds: string[] }> };
  };
  const stores = (await state.getRuntime()).stores;
  return { post, board, stores };
}

describe("the recorded work view", () => {
  it("answers a run's pull requests, read in its own session, and none of another run's", async () => {
    const { post, stores } = await boot();
    const created = await post(["coder", "sessions"], { userId: "alice", state: { workerId: "core.codex" } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const session = created.body.session.id as string;
    const opened = (requestId: string, number: number) => ({ url: `https://example.test/pr/${number}`, number, title: `PR ${number}`, requestId, firstSeenAt: number, host: null, repository: null, state: null, branch: null, source: "tool" });
    await stores.resourceState.set("session", session, "observed-pull-requests/a", opened("req_1", 7) as never, "any");
    await stores.resourceState.set("session", session, "observed-pull-requests/b", opened("req_2", 9) as never, "any");
    const answer = await post(["coder", session, "views", "recordedWork"], { userId: "alice", input: { requestId: "req_1" } });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(answer.body.output).toEqual({ plan: null, pullRequests: { rows: [{ number: 7, url: "https://example.test/pr/7", title: "PR 7" }], truncated: false } });
  });

  it("answers a run's pull requests in a session whose earlier runs opened more than the cap", async () => {
    const { post, stores } = await boot();
    const created = await post(["coder", "sessions"], { userId: "alice", state: { workerId: "core.codex" } });
    const session = created.body.session.id as string;
    const opened = (requestId: string, number: number) => ({ url: `https://example.test/pr/${number}`, number, title: `PR ${number}`, requestId, firstSeenAt: number, host: null, repository: null, state: null, branch: null, source: "tool" });
    // Earlier runs' records come first in the listing and fill the cap.
    for (let n = 0; n < 205; n++) {
      await stores.resourceState.set("session", session, `observed-pull-requests/a${String(n).padStart(3, "0")}`, opened("req_old", n) as never, "any");
    }
    await stores.resourceState.set("session", session, "observed-pull-requests/z", opened("req_new", 999) as never, "any");
    const answer = await post(["coder", session, "views", "recordedWork"], { userId: "alice", input: { requestId: "req_new" } });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(answer.body.output.pullRequests).toEqual({ rows: [{ number: 999, url: "https://example.test/pr/999", title: "PR 999" }], truncated: false });
    // The run's rows are found by the run, not by listing every run's: the collection declares the index.
    expect(declaredIndexes(observedPullRequestsCollection as never).map((index) => index.name)).toEqual(["requestId"]);
  });
});

describe("the run changes view", () => {
  it("is served on the coding worker flow, in a run's own session, so a review can open a file's patch", async () => {
    const { post } = await boot();
    const created = await post(["coder", "sessions"], { userId: "alice", state: { workerId: "core.codex" } });
    const session = created.body.session.id as string;
    // A session that ran no task has no changes: refused by the view, not a missing route.
    const answer = await post(["coder", session, "views", "changes"], { userId: "alice", input: { path: "a.ts" } });
    expect(answer.status, JSON.stringify(answer.body)).toBe(422);
    expect(answer.body.message).toBe(new HarnessRunChangesRefused("not-started").message);
  });
});

describe("the recorded work view, past its cap", () => {
  it("says a plan and a run's pull requests were cut at 200, so a screen never shows a partial answer as whole", async () => {
    const { post, stores } = await boot();
    const created = await post(["coder", "sessions"], { userId: "alice", state: { workerId: "core.codex" } });
    const session = created.body.session.id as string;
    const segment = planKeySegment("req_big");
    for (let n = 0; n < 201; n++) {
      const at = String(n).padStart(3, "0");
      await stores.resourceState.set("session", session, `observed-plan/${segment}/inv/${at}`, { title: `Step ${at}`, status: "pending" } as never, "any");
      await stores.resourceState.set("session", session, `observed-pull-requests/p${at}`, { url: `https://example.test/pr/${n}`, number: n, title: null, requestId: "req_big", firstSeenAt: n, host: null, repository: null, state: null, branch: null, source: "tool" } as never, "any");
    }
    const answer = await post(["coder", session, "views", "recordedWork"], { userId: "alice", input: { requestId: "req_big" } });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(answer.body.output.plan.rows).toHaveLength(200);
    expect(answer.body.output.plan.truncated).toBe(true);
    expect(answer.body.output.pullRequests.rows).toHaveLength(200);
    expect(answer.body.output.pullRequests.truncated).toBe(true);
  });
});

describe("the coding board view", () => {
  it("answers a conversation's coding tasks with the worker's harness, and nothing of another user's", async () => {
    const { post, board, stores } = await boot();
    const created = await post(["agent", "sessions"], { userId: "alice", state: { workerId: "core.lead" } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const conversation = created.body.session.id as string;

    // Empty, and heard on the owner's change topic for the boards, so a task filed later is heard.
    const empty = await board("alice", conversation);
    expect(empty.output).toEqual([]);
    expect(empty.hears.some((hearing) => typeof hearing.topic.resource === "string" && hearing.topic.resource.startsWith("/sessions/") && hearing.topic.resource.endsWith("/tasks/**"))).toBe(true);

    const filed = await post(["agent", conversation, "actions", "createTask_tasks"], { userId: "alice", input: { goal: "Fix the build", assignee: "core.codex", held: true } });
    expect(filed.status, JSON.stringify(filed.body)).toBe(202);
    for (let i = 0; i < 100 && (await stores.request.get(filed.body.request.id))?.status === "in_progress"; i += 1) await new Promise((r) => setTimeout(r, 10));

    const [task] = (await board("alice", conversation)).output;
    expect(task).toMatchObject({ goal: "Fix the build", assignee: "core.codex", harness: "codex", review: null, landed: null, error: null, pullRequests: [], asks: [], runFlow: null });

    // Bob asking for alice's conversation: nothing, and no topic of hers.
    const bobs = await board("bob", conversation);
    expect(bobs.output).toEqual([]);
    expect(bobs.hears.map((hearing) => hearing.topic)).not.toContainEqual(expect.objectContaining({ id: conversation }));

    // A past run that reported another harness shows that harness, and its review, whatever the
    // worker's setting is now and whether the worker is still on the roster.
    const stored = await stores.resourceState.getByPrefix("session", conversation, "tasks/");
    const [key, record] = Object.entries(stored).find(([, value]) => (value.state as { id?: string }).id === task.id)!;
    const ranOn = (harness: string) => ({ requests: [{ requestId: "req_past", settled: [], live: null, harness, harnessModel: null, model: null, writer: "w1", admittedAt: 1, recovered: null }] });
    await stores.resourceState.set("session", conversation, key, { ...(record.state as object), status: "done", output: { review: "accepted" }, spend: ranOn("claude") } as never, "any");
    const [past] = (await board("alice", conversation)).output;
    expect(past).toMatchObject({ harness: "claude", review: "accepted" });
    await stores.resourceState.set("session", conversation, key, { ...(record.state as object), assignee: "core.gone", status: "done", output: { review: "deadline" }, spend: ranOn("claude") } as never, "any");
    const [gone] = (await board("alice", conversation)).output;
    expect(gone).toMatchObject({ harness: "claude", review: "deadline" });

    // A task with a run names the flow its run's session runs on, so a screen reads that run's own
    // stream without looking the session up; a run whose session is gone names none.
    const runIn = (sessionId: string) => ({ ...(record.state as object), status: "running", run: { sessionId, requestId: "req_now", attempt: 1 } });
    await stores.resourceState.set("session", conversation, key, runIn(conversation) as never, "any");
    expect((await board("alice", conversation)).output[0]).toMatchObject({ runFlow: "agent" });
    await stores.resourceState.set("session", conversation, key, runIn("sess_gone") as never, "any");
    expect((await board("alice", conversation)).output[0]).toMatchObject({ runFlow: null });
  });

  it("carries each task's pull requests from its run session's record, heard when that record changes, so a screen reads none per run session", async () => {
    const { post, board, stores } = await boot();
    const conversation = (await post(["agent", "sessions"], { userId: "alice", state: { workerId: "core.lead" } })).body.session.id as string;
    const run = (await post(["coder", "sessions"], { userId: "alice", state: { workerId: "core.codex" } })).body.session.id as string;
    for (const goal of ["Fix the build", "Write the notes"]) {
      const filed = await post(["agent", conversation, "actions", "createTask_tasks"], { userId: "alice", input: { goal, assignee: "core.codex", held: true } });
      for (let i = 0; i < 100 && (await stores.request.get(filed.body.request.id))?.status === "in_progress"; i += 1) await new Promise((r) => setTimeout(r, 10));
    }
    const stored = Object.entries(await stores.resourceState.getByPrefix("session", conversation, "tasks/"));
    const [key, record] = stored.find(([, value]) => (value.state as { goal?: string }).goal === "Fix the build")!;
    await stores.resourceState.set("session", conversation, key, { ...(record.state as object), status: "failed", run: { sessionId: run, requestId: "req_1", attempt: 1 } } as never, "any");
    const recorded = (number: number, state: string | null, title: string | null) => ({ host: "github.com", repository: "acme/app", number, url: `https://github.com/acme/app/pull/${number}`, title, state, branch: null, requestId: "req_1", source: "tool", firstSeenAt: number });
    await stores.resourceState.set("session", run, "observed-pull-requests/github.com/acme/app/7", recorded(7, "open", null) as never, "any");
    // A row a line can't draw (no link) is left out, as the direct read leaves it out.
    await stores.resourceState.set("session", run, "observed-pull-requests/github.com/acme/app/8", { ...recorded(8, "open", null), url: null } as never, "any");

    const read = await board("alice", conversation);
    const byGoal = (goal: string) => read.output.find((task) => task.goal === goal);
    expect(byGoal("Fix the build").recordedPullRequests).toEqual([{ host: "github.com", repository: "acme/app", number: 7, url: "https://github.com/acme/app/pull/7", title: null, state: "open" }]);
    // A task with no run recorded none.
    expect(byGoal("Write the notes").recordedPullRequests).toEqual([]);
    // Heard on the owner's change topic for the records: a merge its follow writes later wakes this read, with no poll.
    expect(read.hears.some((hearing) => typeof hearing.topic.resource === "string" && hearing.topic.resource.startsWith("/sessions/") && hearing.topic.resource.endsWith("/observed-pull-requests/**"))).toBe(true);

    // The follow hears the merge and writes it: the next read says so, though the task's status never changed.
    await stores.resourceState.set("session", run, "observed-pull-requests/github.com/acme/app/7", recorded(7, "merged", "Fix the build") as never, "any");
    expect((await board("alice", conversation)).output.find((task) => task.goal === "Fix the build").recordedPullRequests).toEqual([
      { host: "github.com", repository: "acme/app", number: 7, url: "https://github.com/acme/app/pull/7", title: "Fix the build", state: "merged" },
    ]);

    // Another user's read of the conversation carries nothing of the run session's record.
    expect((await board("bob", conversation)).output).toEqual([]);
  });
});

describe("the coding board view, for one open task", () => {
  /** A conversation with `goals` filed on its board, and its entries as stored. */
  async function filed(goals: string[]) {
    const { post, stores } = await boot();
    const created = await post(["agent", "sessions"], { userId: "alice", state: { workerId: "core.lead" } });
    const conversation = created.body.session.id as string;
    for (const goal of goals) {
      const filing = await post(["agent", conversation, "actions", "createTask_tasks"], { userId: "alice", input: { goal, assignee: "core.codex", held: true } });
      expect(filing.status, JSON.stringify(filing.body)).toBe(202);
      for (let i = 0; i < 100 && (await stores.request.get(filing.body.request.id))?.status === "in_progress"; i += 1) await new Promise((r) => setTimeout(r, 10));
    }
    const entries = Object.entries(await stores.resourceState.getByPrefix("session", conversation, "tasks/")).map(([key, record]) => ({ key, entry: record.state as { id: string } }));
    const write = (key: string, entry: object) => stores.resourceState.set("session", conversation, key, entry as never, "any");
    const read = async (input: Record<string, unknown> = {}) => {
      const answer = await post(["harnesses", "views", "codingBoard"], { userId: "alice", input: { sessionId: conversation, ...input } });
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      return answer.body.output as Array<{ id: string; status: string; error: string | null; detail: unknown }>;
    };
    return { entries, write, read, post, stores };
  }

  it("names the run working under a task's filed work, at any depth, whatever parks the task, and none while that work only waits", async () => {
    const { entries, write, read, post, stores } = await filed(["Build the plugin"]);
    const [{ key, entry }] = entries as [(typeof entries)[number]];
    const parentId = entry.id;
    const children = { id: "board:children", actor: "system", openedAt: 1, source: { kind: "board" }, ask: { kind: "children", prompt: "Waits on work it filed." } };
    // Parked on what it filed: no lease of its own.
    await write(key, { ...entry, status: "waiting", holds: [children], leaseUntil: undefined });
    // Its run session files on its own board: a child there, and a grandchild under that child.
    const created = await post(["agent", "sessions"], { userId: "alice", state: { workerId: "core.lead" } });
    const runSession = created.body.session.id as string;
    const child = { ...entry, id: "child", parent: parentId, holds: [children], status: "waiting" };
    const grandchild = { ...entry, id: "grandchild", parent: "child", holds: undefined, status: "queued" };
    const put = (task: Record<string, unknown> & { id: string }) => stores.resourceState.set("session", runSession, `tasks/${task.id}`, task as never, "any");
    await put(child);
    await put(grandchild);
    type Seen = { id: string; filedWork?: { leaseUntil: number; statusNote: string | null } | null };
    const parent = async () => ((await read()) as unknown as Seen[]).find((task) => task.id === parentId)!;
    // Filed work that is only queued or held: nothing works under it.
    expect((await parent()).filedWork).toBeNull();
    // The grandchild's run holds a lease: the parent reads it, with that run's note.
    const leaseUntil = Date.now() + 60_000;
    await put({ ...grandchild, status: "running", leaseUntil, statusNote: "Reading ui/topics-harness.ts", startedAt: 100 });
    expect((await parent()).filedWork).toEqual({ leaseUntil, statusNote: "Reading ui/topics-harness.ts" });
    // A steer takes the children hold off and owes the parent a turn while its work runs on: still read.
    await write(key, { ...entry, status: "queued", holds: undefined, turnOwed: true, leaseUntil: undefined });
    expect((await parent()).filedWork).toEqual({ leaseUntil, statusNote: "Reading ui/topics-harness.ts" });
    // A second run under it renews later but started earlier: the lease is the latest, the note stays the last-started run's.
    await put({ ...entry, id: "sibling", parent: parentId, holds: undefined, status: "running", leaseUntil: leaseUntil + 30_000, statusNote: "Running the tests", startedAt: 50 });
    expect((await parent()).filedWork).toEqual({ leaseUntil: leaseUntil + 30_000, statusNote: "Reading ui/topics-harness.ts" });
    // The last-started run stops renewing while its sibling runs on: it is stuck, so it lends neither its lease nor its note.
    await put({ ...grandchild, status: "running", leaseUntil: Date.now() - 1_000, statusNote: "Reading ui/topics-harness.ts", startedAt: 100 });
    expect((await parent()).filedWork).toEqual({ leaseUntil: leaseUntil + 30_000, statusNote: "Running the tests" });
  });

  it("carries the answer of the task its input names, cut as getTask cuts it, and on no other entry or read", async () => {
    const { entries, write, read } = await filed(["Fix the build", "Write the notes"]);
    const [long, short] = entries;
    // One answer past getTask's cut, one a coding run's `answer` under it.
    const text = "a".repeat(20_005);
    await write(long!.key, { ...long!.entry, status: "done", output: text });
    await write(short!.key, { ...short!.entry, status: "done", output: { answer: "Fixed: the lockfile was stale." } });

    // The board read carries no answer: every entry's detail is null.
    expect((await read()).map((entry) => entry.detail)).toEqual([null, null]);
    // Named, every entry still comes back, and only the named one carries its answer.
    const longRead = await read({ taskId: long!.entry.id });
    expect(longRead).toHaveLength(2);
    expect(longRead.find((entry) => entry.id === long!.entry.id)!.detail).toEqual({ answer: text.slice(0, 20_000), answerCut: true });
    expect(longRead.find((entry) => entry.id === short!.entry.id)!.detail).toBeNull();
    const shortRead = await read({ taskId: short!.entry.id });
    expect(shortRead.find((entry) => entry.id === short!.entry.id)!.detail).toEqual({ answer: "Fixed: the lockfile was stale.", answerCut: false });
    expect(shortRead.find((entry) => entry.id === long!.entry.id)!.detail).toBeNull();
  });

  // FIX-3019.
  it("reads the open task's answer as the run's report, for a task stored before the report was too", async () => {
    const { entries, write, read } = await filed(["Fix the build", "Write the notes"]);
    const [coding, other] = entries;
    // Today's stored shape: a coding run's output with its answer, and no report of its own.
    const answer = "Fixed the build.\n\n## What changed\nThe lockfile is fresh.\n\n## Checks\n- passed: pnpm install";
    await write(coding!.key, { ...coding!.entry, status: "done", output: { answer, review: "accepted" } });
    await write(other!.key, { ...other!.entry, status: "done", output: { answer } });

    const opened = await read({ taskId: coding!.entry.id });
    expect(opened.find((entry) => entry.id === coding!.entry.id)).toMatchObject({
      report: { lead: "Fixed the build.", changed: "The lockfile is fresh.", checks: [{ status: "passed", text: "pnpm install" }], notes: [], extra: [] },
    });
    // Bounded as the answer is: no other entry, and no read without a task named, carries a report.
    expect(opened.find((entry) => entry.id === other!.entry.id)).toMatchObject({ report: null });
    expect((await read()).map((entry) => (entry as { report?: unknown }).report)).toEqual([null, null]);
    // An answer with none of the report's headings has no report.
    await write(coding!.key, { ...coding!.entry, status: "done", output: { answer: "Fixed it." } });
    expect((await read({ taskId: coding!.entry.id })).find((entry) => entry.id === coding!.entry.id)).toMatchObject({ report: null });
  });

  // FIX-3511.
  it("keeps a long answer's report on the card when the answer is past getTask's cut", async () => {
    const { entries, write, read } = await filed(["Review the pull requests"]);
    const [{ key, entry }] = entries as [(typeof entries)[number]];
    // The output now carries a run's whole answer, so one can be past the card's cut.
    const list = Array.from({ length: 1_200 }, (_, i) => `- PR #${i + 1}: reviewed`).join("\n");
    const answer = `Reviewed them all.\n\n${list}\n\n## What changed\nNothing: a review.\n\n## Checks\n- passed: gh pr list`;
    expect(answer.length).toBeGreaterThan(20_000);
    await write(key, { ...entry, status: "done", output: { answer } });
    const opened = (await read({ taskId: entry.id }))[0]! as unknown as { detail: { answer: string; answerCut: boolean }; report: unknown };
    expect(opened.detail.answerCut).toBe(true);
    expect(opened.detail.answer.length).toBeLessThanOrEqual(20_000);
    expect(opened.detail.answer).toMatch(/^Reviewed them all\./);
    // A head cut would have no report to read: the card's keeps it.
    expect(opened.report).toMatchObject({ changed: "Nothing: a review.", checks: [{ status: "passed", text: "gh pr list" }] });
  });

  // FIX-3019.
  it("names the open task's requests, every attempt's once, so a screen shows only that task's items of a shared run session", async () => {
    const { entries, write, read } = await filed(["Fix the build", "Follow up"]);
    const [first, second] = entries;
    const spent = (requestId: string) => ({ requestId, settled: [], live: null, harness: null, harnessModel: null, model: null, writer: null, admittedAt: null, recovered: null });
    // A retried task: its first attempt's request, its second's (admitted twice), and the run it is on now.
    await write(first!.key, { ...first!.entry, status: "running", attempts: 2, run: { sessionId: "run_s", requestId: "req_3", attempt: 2, startedAt: 1 }, spend: { requests: [spent("req_1"), spent("req_2"), { ...spent("req_2"), writer: "w2" }] } });
    const requestsOf = (all: Array<{ id: string }>, id: string) => (all.find((entry) => entry.id === id) as { requests?: unknown } | undefined)?.requests;
    const opened = await read({ taskId: first!.entry.id });
    expect(requestsOf(opened, first!.entry.id)).toEqual(["req_1", "req_2", "req_3"]);
    // Bounded as the answer is: only the named task carries them.
    expect(requestsOf(opened, second!.entry.id)).toBeNull();
    // A task with no run and no spend has none.
    expect(requestsOf(await read({ taskId: second!.entry.id }), second!.entry.id)).toEqual([]);
  });

  it("carries no answer while a retried task runs again: the output it kept is its last attempt's", async () => {
    const { entries, write, read } = await filed(["Fix the build"]);
    const [{ key, entry }] = entries as [(typeof entries)[number]];
    // Answered once, then failed and retried: the board keeps the earlier output on the entry.
    await write(key, { ...entry, status: "running", attempts: 2, output: { answer: "The first attempt's answer." } });
    expect((await read({ taskId: entry.id }))[0]!.detail).toEqual({ answer: null, answerCut: false });
    await write(key, { ...entry, status: "done", attempts: 2, output: { answer: "The second attempt's answer." } });
    expect((await read({ taskId: entry.id }))[0]!.detail).toEqual({ answer: "The second attempt's answer.", answerCut: false });
  });

  it("gives each task its title and its status as stored, from one taskView of the row with its asks", async () => {
    const { entries, write, read } = await filed(["Fix the build"]);
    const [{ key, entry }] = entries as [(typeof entries)[number]];
    type Seen = { title: string; status: string; asks: unknown[] };
    const seen = async () => (await read())[0] as unknown as Seen;
    // Filed with no title: the screen's words are its goal. Filed held: it waits on its release.
    expect(await seen()).toMatchObject({ title: "Fix the build", status: "waiting" });
    // Its own title wins over the goal.
    await write(key, { ...entry, title: "Build fix", status: "queued", holds: undefined });
    expect(await seen()).toMatchObject({ title: "Build fix", status: "queued" });
    // A question for you: it waits, and its ask says it is on you.
    const question = { id: "q1", actor: "user", openedAt: 1, source: { kind: "task", closedBy: [{ by: "answer" }] }, ask: { kind: "question", prompt: "EU or US?" } };
    await write(key, { ...entry, status: "waiting", holds: [question] });
    const waiting = await seen();
    expect(waiting.status).toBe("waiting");
    expect(waiting.asks).toHaveLength(1);
    // Nothing holds it: running. Ended: done, whatever hold it kept.
    await write(key, { ...entry, status: "running", holds: [] });
    expect((await seen()).status).toBe("running");
    await write(key, { ...entry, status: "done", holds: [question] });
    expect((await seen()).status).toBe("done");
  });

  it("names the reason a cancelled task was cancelled with, as it names why a failed one failed", async () => {
    const { entries, write, read } = await filed(["Fix the build"]);
    const [{ key, entry }] = entries as [(typeof entries)[number]];
    await write(key, { ...entry, status: "cancelled", error: "Not needed any more" });
    expect((await read())[0]).toMatchObject({ status: "cancelled", error: "Not needed any more" });
    // A completed task's stale error is still none.
    await write(key, { ...entry, status: "done", error: "a stale error" });
    expect((await read())[0]).toMatchObject({ status: "done", error: null });
  });
});

// FIX-2796: a review card opens a changed file's diff in place, with no pull request to link to,
// by calling this view in the run's session. The coder flow must serve it there.
describe("the run changes view", () => {
  it("is served on a coding run's session, reading the task that session ran", async () => {
    const { post } = await boot();
    const created = await post(["coder", "sessions"], { userId: "alice", state: { workerId: "core.codex" } });
    const session = created.body.session.id as string;
    const answer = await post(["coder", session, "views", "changes"], { userId: "alice", input: { path: "src/a.ts" } });
    // The view ran and looked for the session's task: this session ran none, so it says so, rather than the flow having no such view.
    expect(JSON.stringify(answer.body)).toContain("This session ran no coding task");
  });
});
