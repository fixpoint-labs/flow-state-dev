// FIX-2994.
/**
 * What GitHub says about a coding task's pull request reaches the task, all of
 * it, on the harness kit's coder.
 *
 * Why it matters: a task that opened a pull request waits on it, and each
 * review, comment and check is one message to its session. They arrive
 * together (one poll, or a queue behind a held turn). The first answers the
 * wait; every other one used to be refused as "still running" and yet marked
 * delivered, so review comments were lost and each showed as a red error.
 *
 * On the real engine: the conversation files the task, the scripted run opens
 * pull request 7 (`gh` is a stub on `PATH`), and a sender flow writes each
 * message to the log and dispatches it as a subscription's delivery does.
 */
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_ORG_ID, defineFlow, handler } from "@flow-state-dev/core";
import { dispatchThroughSeam } from "@flow-state-dev/core/internal";
import type { Harness } from "@flow-state-dev/core/harness";
import { createFlowState, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import type { Task } from "@flow-state-dev/orchestration/tasks";
import { workforce } from "@flow-state-dev/workforce/kit";
import { localRepoWorkspaceHost } from "@flow-state-dev/workspace";
import { z } from "zod";
import { harnessStub } from "../src/harness-stub";
import { harnesses } from "../src/kit";
import { seedRepo, workforceFolders } from "./fixtures";

const states: FlowState[] = [];
const dirs: string[] = [];
const PATH = process.env.PATH;

beforeAll(() => {
  const bin = mkdtempSync(join(tmpdir(), "harness-manager-pr-events-gh-"));
  dirs.push(bin);
  // The branch's one pull request, #7, open on every read.
  writeFileSync(
    join(bin, "gh"),
    `#!/usr/bin/env node
const path = process.argv[process.argv.length - 1];
const pr = { number: 7, html_url: "https://github.com/acme/app/pull/7", title: "The change", state: "open", draft: false, merged: false, merged_at: null,
  created_at: new Date().toISOString(), head: { ref: "b", sha: "abc", repo: { full_name: "acme/app" } }, base: { repo: { full_name: "acme/app" } } };
process.stdout.write(JSON.stringify(path.includes("/pulls?") ? [pr] : pr));
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  process.env.PATH = `${bin}${delimiter}${PATH ?? ""}`;
});

afterEach(async () => {
  for (const state of states.splice(0)) await state.dispose().catch(() => undefined);
});

afterAll(() => {
  process.env.PATH = PATH;
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const worker = (name: string, extra: string) => `---\nname: ${name}\ndescription: ${name}.\n${extra}---\nYou are ${name}.`;

/** Starts another flow's internal entries, as a subscription's delivery and a schedule do. */
const senderFlow = defineFlow({
  kind: "event-sender",
  actions: {
    start: {
      block: handler({
        name: "event-sender-start",
        inputSchema: z.object({ flowKind: z.string(), sessionId: z.string(), action: z.string(), payloads: z.array(z.unknown()) }),
        outputSchema: z.array(z.string()),
        execute: async ({ flowKind, sessionId, action, payloads }, ctx) => {
          const started: string[] = [];
          for (const payload of payloads) {
            const outcome = await dispatchThroughSeam(ctx as never, { type: "internal", action, flowKind, session: { id: sessionId }, payload, from: "event-sender" });
            if (!outcome.ok) throw new Error(outcome.detail);
            started.push(outcome.requestId);
          }
          return started;
        },
      }),
    },
  },
} as never)({ id: "event-sender" } as never);

/** An app whose conversation filed one coding task, which ran, opened pull request 7 and now waits on it. `durable` as Workstation runs: the host keeps wakes. */
async function waitingTask(options: { durable?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), "fsd-pr-events-"));
  dirs.push(root);
  const repo = join(root, "repo");
  mkdirSync(repo);
  seedRepo(repo);
  const tree = join(root, "workforce");
  for (const [file, body] of Object.entries({
    "teams/core/workers/lead/WORKER.md": worker("Lead", "delegates:\n  - core.coder\n"),
    "teams/core/workers/coder/WORKER.md": worker("Coder", "flow: coder\nharness: stub\n"),
  })) {
    mkdirSync(join(tree, file, ".."), { recursive: true });
    writeFileSync(join(tree, file), body);
  }
  const stub = harnessStub({ finalMessage: "done" });
  const harness: Harness = { id: "stub", label: "Stub", agent: stub.slot, readiness: async () => ({ ready: true }), pass: [] };
  const workspace = localRepoWorkspaceHost({ root: join(root, "runs"), repo, baseRef: "main", provisionTimeoutMs: 10_000 });
  const state = createFlowState({
    flows: [senderFlow],
    kits: [harnesses({ workspace }), workforce()],
    folders: workforceFolders(tree),
    fill: { [harnesses.slots.harnesses]: [harness] },
    stores: { default: { primary: inMemoryStores() } },
    ...(options.durable === true ? { durable: true } : {}),
  } as never);
  states.push(state);
  await state.ready();
  const router = await state.getRouter();
  const stores = (await state.getRuntime()).stores;
  const post = async (path: string[], body: unknown) => {
    const res = await router.POST(
      new Request(`http://localhost/api/flows/${path.join("/")}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      { params: { path } },
    );
    const answer = (await res.json()) as any;
    expect(res.status, JSON.stringify(answer)).toBeLessThan(300);
    return answer;
  };
  const until = async <T>(read: () => Promise<T>, met: (value: T) => boolean, what: string): Promise<T> => {
    const deadline = Date.now() + 15_000;
    for (;;) {
      const value = await read();
      if (met(value)) return value;
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(value)}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const ended = (requestId: string) => until(() => stores.request.get(requestId), (r) => r !== undefined && r.status !== "in_progress", `request ${requestId}`);
  const send = async (path: string[], input: Record<string, unknown>) => (await ended((await post(path, { userId: "alice", input })).request.id))! as any;

  const conversation = (await post(["agent", "sessions"], { userId: "alice", state: { workerId: "core.lead" } })).session.id as string;
  const sender = (await post(["event-sender", "sessions"], { userId: "alice" })).session.id as string;
  const start = async (flowKind: string, sessionId: string, action: string, payloads: unknown[]): Promise<string[]> => {
    const sent = await send(["event-sender", sender, "actions", "start"], { flowKind, sessionId, action, payloads });
    expect(sent.status, JSON.stringify(sent.result)).toBe("completed");
    return sent.result.output;
  };

  const filed = (await send(["agent", conversation, "actions", "createTask_tasks"], { goal: "Add the export", assignee: "core.coder" })).result?.output;
  expect(filed.ok, JSON.stringify(filed)).toBe(true);
  const task = async () => Object.values(await stores.resourceState.getByPrefix("session", conversation, "tasks/"))[0]!.state as Task;
  const waiting = await until(task, (task) => task.status === "waiting", "the task to wait on its pull request");
  const session = waiting.run!.sessionId!;

  const userKey = `alice:~org:${DEFAULT_ORG_ID}`;
  const message = async (id: string) => (await stores.resourceState.get("user", userKey, `workforce/messages/${id}`))!.state as { status: string; reason?: string };
  /** Deliver `texts` to the task's session, one message each, together. Answers each message's request once it ended, and how the message ended. */
  const deliver = async (texts: readonly string[]) => {
    const ids = texts.map((_, i) => `sub_${i}_${Math.random().toString(16).slice(2)}`);
    for (const [i, id] of ids.entries()) {
      await stores.resourceState.set("user", userKey, `workforce/messages/${id}`, {
        id, from: "service:github", to: "core.coder", text: texts[i]!, exchange: id, fromSession: sender, fromFlow: "event-sender",
        toSession: session, toFlow: "coder", hop: 1, status: "unconfirmed", at: Date.now(),
      } as never, "any");
    }
    const requests = await start("coder", session, "onMessageReceived", ids.map((messageId) => ({ messageId })));
    return Promise.all(ids.map(async (id, i) => {
      const request = (await ended(requests[i]!))!.status;
      const { status, reason } = await message(id);
      return { request, message: status, ...(reason === undefined ? {} : { reason }) };
    }));
  };
  /** The task's entry, rewritten as stored. */
  const rewrite = async (change: (task: Task) => Task) => {
    const [[key, entry]] = Object.entries(await stores.resourceState.getByPrefix("session", conversation, "tasks/"));
    await stores.resourceState.set("session", conversation, key!, change(entry!.state as Task) as never, "any");
  };
  /** Run the conversation's board pass, as its wake does. */
  const pass = () => start("agent", conversation, "dispatch", [{}]);
  return { stub, task, rewrite, until, deliver, pass };
}

const EVENTS = ["Requested changes: rename foo.", "Comment on export.ts: this drops the last row.", "Check build: conclusion failure."];

describe("events about a waiting coding task's pull request, delivered together", () => {
  it("all reach the coding session, in order, in the one turn the first woke, and none is refused", async () => {
    const app = await waitingTask();
    expect(app.stub.runs).toHaveLength(1);

    const delivered = await app.deliver(EVENTS);
    expect(delivered).toEqual(EVENTS.map(() => ({ request: "completed", message: "delivered" })));

    await app.pass();
    await app.until(async () => app.stub.runs.length, (n) => n === 2, "the woken turn");
    await app.until(app.task, (task) => task.status === "waiting", "the task to wait again");
    const prompt = app.stub.runs[1]!.prompt;
    const at = EVENTS.map((text) => prompt.indexOf(text));
    expect(at.every((i) => i >= 0), prompt).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(app.stub.runs).toHaveLength(2);
  }, 60_000);

  it("read in the order they came when they are too long to share one place on the task", async () => {
    const app = await waitingTask();
    // The two middle ones fill a place each, so the last check is on a later steer than the one it supersedes.
    const long = ["Check build, run 1: conclusion failure.", `Review one. ${"a".repeat(7_000)}`, `Review two. ${"b".repeat(7_000)}`, "Check build, run 2: conclusion success."];
    await app.deliver(long);
    expect((await app.task()).steers!.length).toBeGreaterThan(1);
    await app.pass();
    await app.until(async () => app.stub.runs.length, (n) => n === 2, "the woken turn");
    const prompt = app.stub.runs[1]!.prompt;
    const at = long.map((text) => prompt.indexOf(text));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  }, 60_000);

  // A task takes 20 steers and then can't wait on its pull request again, so it fails. A CI run
  // is a message per check: each taking a place would end the task after a few pushes.
  it("take one of the task's steer places, however many arrive before the woken turn", async () => {
    const app = await waitingTask();
    const checks = Array.from({ length: 25 }, (_, i) => `Check ${i}: conclusion success.`);
    const delivered = await app.deliver(checks);
    expect(delivered.every((d) => d.request === "completed" && d.message === "delivered"), JSON.stringify(delivered)).toBe(true);
    const steers = (await app.task()).steers!;
    expect(steers.length).toBeLessThanOrEqual(2);
    for (const check of checks) expect(steers.filter((steer) => steer.message.includes(check))).toHaveLength(1);
  }, 60_000);

  it("ends one the task has no room for refused, saying why, never delivered", async () => {
    const app = await waitingTask();
    // 19 taken places and the wait's own: the event that answers it takes the last.
    await app.rewrite((task) => ({ ...task, steers: Array.from({ length: 19 }, (_, i) => ({ id: `s${i}`, message: `Note ${i}`, from: "user" as const, at: i, takenBy: 1 })) }));
    // Too long to join the first one's place.
    const delivered = await app.deliver(["Requested changes.", "x".repeat(7_990)]);
    expect(delivered).toEqual([
      { request: "completed", message: "delivered" },
      { request: "completed", message: "refused", reason: expect.stringContaining("as many messages as it can") },
    ]);
    expect((await app.task()).steers).toHaveLength(20);
  }, 60_000);
});

// FIX-3352.
/**
 * Red before this: the event's answer left the task `queued` with its turn owed and
 * started nothing. The turn ran only if a pass of the task's board happened to be due
 * later (one kept for the last run's lease), so a task whose last pass ran just before
 * its event stayed queued for good.
 */
describe("a coding task woken by an event about its pull request", () => {
  // With no wakes the delivery starts the turn; with them, its wake does.
  it.each([false, true])("runs, with nothing else starting its board (durable: %s)", async (durable) => {
    const app = await waitingTask({ durable });
    await app.deliver(EVENTS.slice(2));
    await app.until(async () => app.stub.runs.length, (n) => n === 2, "the woken turn");
    expect(app.stub.runs[1]!.prompt).toContain(EVENTS[2]);
    // Again: every wake runs, not only the first.
    await app.until(app.task, (task) => task.status === "waiting", "the task to wait again");
    await app.deliver(EVENTS.slice(0, 1));
    await app.until(async () => app.stub.runs.length, (n) => n === 3, "the second woken turn");
    expect(app.stub.runs[2]!.prompt).toContain(EVENTS[0]);
  }, 60_000);

  // FIX-3543: a task filed before what a coding task takes last changed was refused on its wake, and the refusal
  // spent every attempt, though its input ({ mode } alone) still fit. What it asked for is still what it says.
  it("runs when it was filed under an earlier declaration of what a coding task takes, and its input still fits", async () => {
    const app = await waitingTask();
    await app.rewrite((task) => {
      const stamp = task.metadata?.inputFilledFor as Record<string, unknown>;
      expect(stamp).toMatchObject({ flow: "coder" });
      return { ...task, metadata: { ...task.metadata, inputFilledFor: { ...stamp, declaration: "an-older-declaration" } } };
    });
    await app.deliver(["This branch has conflicts that must be resolved."]);
    await app.until(async () => app.stub.runs.length, (n) => n === 2, "the woken turn");
    expect(app.stub.runs[1]!.prompt).toContain("This branch has conflicts that must be resolved.");
    await app.until(app.task, (task) => task.status === "waiting", "the task to wait again");
  }, 60_000);

  // What it asked for can't be told on a task the coder flow never checked: the wake ends it, once, saying how to go on.
  it("ends, saying how to carry on its work, when it was stored without the coder flow's check", async () => {
    const app = await waitingTask();
    const before = await app.task();
    await app.rewrite((task) => {
      const { inputFilledFor: _stamp, ...metadata } = task.metadata ?? {};
      return { ...task, metadata };
    });
    await app.deliver(["This branch has conflicts that must be resolved."]);
    const ended = await app.until(app.task, (task) => task.status === "failed", "the task to end");
    expect(ended.error).toContain("task_outdated: this task was stored before coding tasks were checked as they're filed");
    expect(ended.error).toContain(`To carry on its work, file a follow-up with createTask({ followUpOf: "${before.id}" })`);
    expect(ended.attempts).toBe(before.attempts + 1);
    expect(app.stub.runs).toHaveLength(1);
  }, 60_000);

  // GitHub sends a review, then its comments, about a second apart. A turn started on the first acts on
  // half a review: seen in the FIX-3316 rehearsal, where it cost a second turn and an extra push.
  it("reads the events that arrive just after the first in the same turn", async () => {
    const app = await waitingTask({ durable: true });
    // The board's own pass, due two seconds after the filing, starts whatever is owed: let it go by.
    await new Promise((resolve) => setTimeout(resolve, 3_500));
    expect(app.stub.runs).toHaveLength(1);
    await app.deliver(EVENTS.slice(0, 1));
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await app.deliver(EVENTS.slice(1));
    await app.until(async () => app.stub.runs.length, (n) => n === 2, "the woken turn");
    for (const text of EVENTS) expect(app.stub.runs[1]!.prompt).toContain(text);
    await app.until(app.task, (task) => task.status === "waiting", "the task to wait again");
    expect((await app.task()).turnOwed).not.toBe(true);
    expect(app.stub.runs).toHaveLength(2);
  }, 60_000);
});
