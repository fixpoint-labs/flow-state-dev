/**
 * Goal check for FIX-3309: an app opens a workstream by key from its own event, it runs milestone
 * by milestone to a done only a verdict or the person gives, a second user reads where it stands
 * at every step, and their write is refused. Legs, signal and the control are in goal.md.
 *
 * The real engine and its HTTP routes, in process, on durable in-memory stores, with the kit
 * installed through `createFlowState({ kits })`. Two users in one organization. No model: the
 * act and judge blocks are scripted from the fixture, and count every run they make.
 *
 * Run: pnpm tsx goals/workstream-kit/opens-by-key-to-a-checked-done/run.mts
 *      GOAL_FIXTURE=cap-two.json for the second config.
 */
import { defineFlow, handler } from "@flow-state-dev/core";
import type { FlowInstance, ResourceCollectionRef } from "@flow-state-dev/core/types";
import { createFlowState, createInProcessFetch, inMemoryStores } from "@flow-state-dev/engine";
import {
  actOutputSchema,
  defineWorkstream,
  judgementSchema,
  milestoneInputSchema,
  openWorkstream,
  progressKey,
  WORKSTREAM_FLOW,
  WORKSTREAM_PROGRESS_PATTERN,
  workstreamProgress,
  workstreams,
  type MilestoneInput,
  type WorkstreamProgress,
} from "@flow-state-dev/workstreams";
import { z } from "zod";
import { loadFixture } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

interface Fixture {
  workstream: string;
  /** Three milestone names: the work, the review loop, the merge heard as an event. */
  milestones: [string, string, string];
  maxRounds: number;
  /** The event kind the last milestone's judge says done on. */
  doneEvent: string;
  /** The person's verdict at the cap. */
  answer: string;
  key: string;
  title: string;
  head: string;
}
const fixture = loadFixture<Fixture>(import.meta.url, process.env.GOAL_FIXTURE ?? "input.json");
const [WORK, REVIEW, LAST] = fixture.milestones;
const ORG = "acme";
const OWNER = "alice";
const READER = "bob";

/** Every act and judge run, by block and the workstream session it ran in: a real count, not a status. */
const runs = new Map<string, number>();
const ran = (block: string, ctx: { session: { identity: { id: string } } }) => {
  const at = `${block}@${ctx.session.identity.id}`;
  runs.set(at, (runs.get(at) ?? 0) + 1);
};
const count = (block: string, sessionId: string) => runs.get(`${block}@${sessionId}`) ?? 0;
const judgeRuns = (sessionId: string) => count(`${WORK}-judge`, sessionId) + count(`${REVIEW}-judge`, sessionId) + count(`${LAST}-judge`, sessionId);

function act(milestone: string) {
  return handler({
    name: `${milestone}-act`,
    inputSchema: milestoneInputSchema,
    outputSchema: actOutputSchema,
    execute: (input, ctx) => {
      ran(`${milestone}-act`, ctx);
      return `${milestone} on ${String(input.input.head)}`;
    },
  });
}
function judge(milestone: string, verdicts: [string, ...string[]], decide: (input: MilestoneInput) => string) {
  return handler({
    name: `${milestone}-judge`,
    inputSchema: milestoneInputSchema,
    outputSchema: judgementSchema.extend({ verdict: z.enum(verdicts) }),
    execute: (input, ctx) => {
      ran(`${milestone}-judge`, ctx);
      return { verdict: decide(input) as (typeof verdicts)[number], reason: `round ${input.round}` };
    },
  });
}

// The review never approves, so only the person's answer moves it past the cap.
const config = defineWorkstream({
  name: fixture.workstream,
  milestones: {
    [WORK]: { act: act(WORK), judge: judge(WORK, ["ready"], () => "ready"), verdicts: { ready: "next" } },
    [REVIEW]: {
      act: act(REVIEW),
      judge: judge(REVIEW, [fixture.answer, "pushed"], () => "pushed"),
      verdicts: { [fixture.answer]: "next", pushed: { to: REVIEW, maxRounds: fixture.maxRounds } },
    },
    [LAST]: {
      judge: judge(LAST, [fixture.doneEvent, "wait"], (input) => (input.event?.kind === fixture.doneEvent ? fixture.doneEvent : "wait")),
      verdicts: { [fixture.doneEvent]: "done" },
    },
  },
});

/** The app: its own flow opens a workstream from its own event; a reader's flow tries a write. */
async function boot() {
  const record = handler({
    name: "record",
    inputSchema: z.object({ key: z.string() }),
    outputSchema: z.object({ sessionId: z.string(), adopted: z.boolean() }),
    execute: async (input, ctx) => {
      const opened = await openWorkstream(ctx, {
        workstream: fixture.workstream,
        key: input.key,
        title: fixture.title,
        input: { key: input.key, head: fixture.head },
      });
      return { sessionId: opened.sessionId, adopted: opened.adopted };
    },
  });
  const forge = handler({
    name: "forge",
    inputSchema: z.object({ owner: z.string(), session: z.string() }),
    outputSchema: z.object({ wrote: z.boolean(), error: z.string().optional() }),
    resources: { progress: workstreamProgress },
    execute: async (input, ctx) => {
      const progress = (ctx.resources as unknown as { progress: ResourceCollectionRef<WorkstreamProgress> }).progress;
      try {
        await progress.upsert(progressKey(input.owner, input.session), { status: "done", milestone: LAST });
        return { wrote: true };
      } catch (error) {
        return { wrote: false, error: String((error as Error).message).slice(0, 200) };
      }
    },
  });
  const stores = inMemoryStores();
  const state = createFlowState({
    flows: [
      defineFlow({ kind: "recorder", actions: { record: { block: record } } } as never)() as unknown as FlowInstance,
      defineFlow({ kind: "reader", resources: { progress: workstreamProgress }, actions: { forge: { block: forge } } } as never)() as unknown as FlowInstance,
    ],
    kits: [workstreams({ workstreams: [config] })],
    stores: { default: { primary: stores } },
    durable: true,
    resolvePrincipal: (context: any) => {
      const user = context.request?.headers.get("x-user");
      return typeof user === "string" ? { userId: user, orgId: ORG } : null;
    },
  } as never);
  const fetchIn = createInProcessFetch(state);
  const runtime = await state.getRuntime();
  const raw = (await stores.resolve(["primary"] as never)).request!;
  const provider = runtime.runtimeConfig.durabilityProvider!;

  const call = async (method: "GET" | "POST", user: string, path: string, body?: unknown) => {
    const response = await fetchIn(`/api/flows/${path}`, {
      method,
      headers: { "content-type": "application/json", "x-user": user },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, json: text ? JSON.parse(text) : undefined };
  };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const requestsOf = async (user: string, sessionId: string) =>
    ((await call("GET", user, `sessions/${sessionId}/requests?include_result_output=true`)).json?.requests ?? []) as any[];

  /** Run an action as a client does and answer its output, or throw with how it ended. */
  const act = async (user: string, flow: string, sessionId: string, action: string, input: unknown) => {
    const sent = await call("POST", user, `${flow}/${sessionId}/actions/${action}`, { userId: user, input });
    const id = sent.json?.request?.id;
    if (id === undefined) throw new Error(`${action}: ${sent.status} ${JSON.stringify(sent.json)}`);
    for (let i = 0; i < 4000; i++) {
      const found = (await requestsOf(user, sessionId)).find((r) => r.id === id);
      if (found?.status === "completed") return found.result?.output;
      if (["failed", "errored", "aborted"].includes(found?.status)) throw new Error(`${action}: ${found.status} ${JSON.stringify(found.result?.error)}`);
      await sleep(5);
    }
    throw new Error(`${action} never finished`);
  };
  const session = async (user: string, flow: string) => {
    const created = await call("POST", user, `${flow}/sessions`, { userId: user });
    if (created.status >= 400) throw new Error(JSON.stringify(created.json));
    return created.json.session.id as string;
  };
  /** Until nothing in the session runs: every request finished or stopped for the person. */
  const quiet = async (user: string, sessionId: string) => {
    for (let i = 0; i < 4000; i++) {
      const live = (await requestsOf(user, sessionId)).filter((r) => !["completed", "failed", "aborted", "suspended"].includes(r.status));
      if (live.length === 0) return;
      await sleep(5);
    }
    throw new Error(`session ${sessionId} never went quiet`);
  };
  /** The person's open questions on one workstream, as the engine lists the stops that wait for a user. */
  const questions = async (sessionId: string) => {
    const pending = await provider.listSuspended({ status: "pending" });
    const mine: Array<{ requestId: string; suspensionId: string; message: string }> = [];
    for (const stop of pending as any[]) {
      if ((await runtime.stores.request.get(stop.requestId))?.sessionId === sessionId) mine.push(stop);
    }
    return mine;
  };
  /** Answer a question through the answer route, and wait for the workstream to move on from it. */
  const answer = async (user: string, stop: { requestId: string; suspensionId: string }, verdict: string, sessionId: string) => {
    const answered = await call("POST", user, `${WORKSTREAM_FLOW}/requests/${stop.requestId}/answer`, { suspensionId: stop.suspensionId, action: "submit", data: { verdict } });
    if (answered.status >= 400) throw new Error(`answer: ${answered.status} ${JSON.stringify(answered.json)}`);
    for (let i = 0; i < 4000; i++) {
      const status = (await runtime.stores.request.get(stop.requestId))?.status;
      const still = (await questions(sessionId)).some((q) => q.suspensionId === stop.suspensionId);
      if (!still && status !== "in_progress" && status !== "suspended") return quiet(user, sessionId);
      if (!still && status === "suspended" && (await questions(sessionId)).length > 0) return quiet(user, sessionId);
      await sleep(5);
    }
    throw new Error("the answered workstream never moved on");
  };
  /** What a user reads through the browser's resource route: every workstream's entry. */
  const entries = async (user: string) => {
    const { status, json } = await call("GET", user, `resources/org/${encodeURIComponent(WORKSTREAM_PROGRESS_PATTERN)}/entries`);
    if (status !== 200) throw new Error(`entries as ${user}: ${status} ${JSON.stringify(json)}`);
    return (json.items as Array<{ storageKey: string; value: WorkstreamProgress }>).map((item) => ({ storageKey: item.storageKey, ...item.value }));
  };
  const entryOf = async (user: string, sessionId: string) => (await entries(user)).find((e) => e.storageKey.endsWith(`/${sessionId}`));
  /** Alice's workstream sessions, from the session store's own list. */
  const workstreamSessions = () => runtime.stores.session.list({ flowKind: WORKSTREAM_FLOW, userId: OWNER, parentage: "all" });

  return { state, raw, act, session, quiet, questions, answer, entryOf, workstreamSessions };
}

type App = Awaited<ReturnType<typeof boot>>;

await goal("workstream-kit › it opens by key to a checked done", { model: "n/a", issue: "FIX-3309" })
  .control("finish-writes-done", {
    patches: [
      {
        module: "packages/workstreams/src/flow.ts",
        from: "return \\{ stopped: read\\(ctx\\)\\.question !== null \\};",
        to: 'await write(ctx, { status: "done", stoppedBecause: "done" }); return { stopped: true };',
      },
    ],
    mustFail: ["b:done-only-after-verdict"],
    alsoRed: ["b:finish-refused", "b:answer-moves-on", "b:milestones-readable"],
  })
  .setup(async ({ defer }) => {
    const app = await boot();
    defer(() => app.state.dispose());
    const recording = await app.session(OWNER, "recorder");
    return { app, recording };
  })
  .leg("a", "one workstream per key per recording session, opened once", async ({ app, recording, check, equal, evidence }: { app: App; recording: string } & any) => {
    // The app's event, then the same event again.
    const first = await app.act(OWNER, "recorder", recording, "record", { key: fixture.key });
    await app.quiet(OWNER, first.sessionId);
    const judgedOnce = judgeRuns(first.sessionId);
    const again = await app.act(OWNER, "recorder", recording, "record", { key: fixture.key });
    await app.quiet(OWNER, first.sessionId);
    equal("same-session", again, { sessionId: first.sessionId, adopted: true }, "the repeat open's landing");
    check("repeat-runs-no-judge", judgeRuns(first.sessionId) === judgedOnce && judgedOnce > 0, `judge runs ${judgedOnce} after the open, ${judgeRuns(first.sessionId)} after the repeat`);

    // Two opens of another key at once run one opening turn.
    const both = `${fixture.key}/both`;
    const [x, y] = await Promise.all([
      app.act(OWNER, "recorder", recording, "record", { key: both }),
      app.act(OWNER, "recorder", recording, "record", { key: both }),
    ]);
    await app.quiet(OWNER, x.sessionId);
    check("concurrent-one-turn", x.sessionId === y.sessionId && count(`${WORK}-act`, x.sessionId) === 1, `sessions ${x.sessionId} / ${y.sessionId}, opening acts ${count(`${WORK}-act`, x.sessionId)}`);

    // An open whose enqueue failed: the session is born, the turn never ran; the retry runs it.
    const retried = `${fixture.key}/retried`;
    const set = app.raw.set;
    let refused = false;
    app.raw.set = async function (this: typeof app.raw, ...args: Parameters<typeof set>) {
      const record = args[1] as { flowKind?: string; actionName?: string };
      if (!refused && record.flowKind === WORKSTREAM_FLOW && record.actionName === "open") {
        refused = true;
        throw new Error("the request store is down");
      }
      return set.apply(this, args);
    };
    const failed = await app.act(OWNER, "recorder", recording, "record", { key: retried }).then(() => "opened", (e: Error) => e.message);
    app.raw.set = set;
    const retry = await app.act(OWNER, "recorder", recording, "record", { key: retried });
    await app.quiet(OWNER, retry.sessionId);
    check(
      "retry-runs-turn",
      refused && /dispatch-rejected/.test(failed) && retry.adopted === true && count(`${WORK}-act`, retry.sessionId) === 1,
      `first try: ${failed.slice(0, 120)}; retry adopted ${retry.adopted}, opening acts ${count(`${WORK}-act`, retry.sessionId)}`,
    );

    // The same key from a second session of the app is a second workstream.
    const other = await app.act(OWNER, "recorder", await app.session(OWNER, "recorder"), "record", { key: fixture.key });
    check("second-session-own", other.sessionId !== first.sessionId && other.adopted === false, `second session's workstream ${other.sessionId}, first's ${first.sessionId}`);
    const listed = (await app.workstreamSessions()).map((s: { id: string }) => s.id).sort();
    equal("one-session-per-key", listed, [first.sessionId, x.sessionId, retry.sessionId, other.sessionId].sort(), "alice's workstream sessions in the store");
    evidence(`store lists ${listed.length} workstream sessions for 3 keys in one recording session and 1 key in another; judge runs for ${fixture.key} stayed at ${judgedOnce} across the repeat open`);
    (globalThis as any).workstreamSession = first.sessionId;
  })
  .leg("b", "runs to a done only a verdict gives, read by a second user at every step", async ({ app, check, equal, evidence }: { app: App } & any) => {
    const sessionId = (globalThis as any).workstreamSession as string;
    const reads: WorkstreamProgress[] = [];
    const read = async () => {
      const entry = await app.entryOf(READER, sessionId);
      if (entry !== undefined) reads.push(entry);
      return entry;
    };

    // At its cap it asks the person, and the second user reads that question while it waits.
    const [stop] = await app.questions(sessionId);
    const asked = await read();
    check("asks-at-cap", stop !== undefined && count(`${REVIEW}-act`, sessionId) === fixture.maxRounds, `a question: ${stop?.message ?? "none"}; ${REVIEW} ran ${count(`${REVIEW}-act`, sessionId)} of ${fixture.maxRounds}`);
    check("question-readable", asked?.question !== null && asked?.question === stop?.message && asked?.milestone === REVIEW, `bob read question ${JSON.stringify(asked?.question)} at ${asked?.milestone}`);

    // An event while it is asked is kept, not lost and not judged yet.
    await app.act(OWNER, WORKSTREAM_FLOW, sessionId, "event", { kind: fixture.doneEvent });
    const kept = await read();
    check("event-kept", kept?.status === "open" && kept.question !== null && count(`${LAST}-judge`, sessionId) === 0, `after the event: ${kept?.status}, question ${kept?.question !== null}, ${LAST} judged ${count(`${LAST}-judge`, sessionId)}`);

    // A finish now is refused: done is a verdict, not a write.
    const finished = await app.act(OWNER, WORKSTREAM_FLOW, sessionId, "finish", {}).catch((e: Error) => ({ error: e.message }));
    const beforeForge = await read();
    check("finish-refused", typeof finished?.refused === "string" && finished?.status !== "done", `finish answered ${JSON.stringify(finished).slice(0, 200)}`);

    // The second user's write is refused, and the entry is unchanged.
    const forged = await app.act(READER, "reader", await app.session(READER, "reader"), "forge", { owner: OWNER, session: sessionId });
    const after = await read();
    check(
      "write-refused",
      forged?.wrote === false && JSON.stringify(after) === JSON.stringify(beforeForge),
      `bob's upsert: ${JSON.stringify(forged).slice(0, 200)}; entry ${JSON.stringify(after) === JSON.stringify(beforeForge) ? "unchanged" : "changed"}`,
    );

    // The person's answer is the verdict; the kept event is judged after it.
    const beforeAnswer = reads.map((r) => r.status);
    if (stop !== undefined) await app.answer(OWNER, stop, fixture.answer, sessionId);
    const done = await read();
    check("answer-moves-on", done?.status === "done" && done.question === null, `after the answer: ${done?.status}, question ${JSON.stringify(done?.question)}`);
    const history = done?.history ?? [];
    const lastVerdict = history.lastIndexOf(`${LAST}: ${fixture.doneEvent} (round 1)`);
    check(
      "done-only-after-verdict",
      beforeAnswer.every((s) => s === "open") && done?.status === "done" && lastVerdict >= 0 && history[lastVerdict + 1] === "done",
      `bob's reads before the answer: ${beforeAnswer.join(", ")}; last lines: ${JSON.stringify(history.slice(-3))}`,
    );
    equal("milestones-readable", fixture.milestones.filter((m) => history.includes(`entered ${m}`)), fixture.milestones, "the milestones bob's read of the history shows entered");
    evidence(`bob read ${reads.length} times through GET /resources/org/…/entries: ${reads.map((r) => `${r.milestone}/${r.status}${r.question ? "/asked" : ""}`).join(" → ")}`);
  })
  .run();
