/**
 * The Coordination tab's joins (FIX-3474): which request each hand-over,
 * message and result belongs to.
 *
 * A wrong join is invisible: the tab draws a tidy picture either way, and it
 * tells a developer the wrong request did something. So each case sets up two
 * requests that could both be the answer and asserts the right one is named,
 * or that none is when the records don't say.
 *
 * The shapes are what a real conversation board, tasker and message log wrote
 * when run on the engine, cut down to the fields the tab reads.
 */
import { describe, expect, it } from "vitest";
import { buildCoordination, type ChildRead, type CoordinationInput } from "../src/react/lib/coordination";
import { collapseBands, drawnLanes, groupEvents, totals } from "../src/react/lib/coordination-layout";
import { readMessageLogEntry, type MessageLogEntry } from "../src/react/lib/coordination-records";
import type { TaskStreamItem } from "../src/react/lib/task-collection-state";

const ME = "sess_lead";

type Req = CoordinationInput["requests"][number];

const data = (dataType: string, value: unknown, ts = 0) => ({ id: `${dataType}:${ts}`, type: "data", dataType, value, ts }) as unknown as TaskStreamItem;
const filed = (taskId: string, title: string, assignee = "coder", ts = 0) => data("workforce:task", { taskId, title, assignee }, ts);
const result = (taskId: string, ending = "completed", from = "coder") => data("workforce:result", { taskId, from, title: taskId, text: `${taskId} ${ending}`, ending });
const sent = (value: Record<string, unknown>, ts = 0) => data("workforce:sent", value, ts);
const received = (value: Record<string, unknown>) => data("workforce:received", { budget: 5, ...value });
const claimed = (taskId: string) => data("task-change", { collectionId: "tasks", taskId, kind: "claimed", task: { id: taskId, status: "running" } });

function request(id: string, startedAt: number, items: TaskStreamItem[] = [], over: Partial<Req> = {}): Req {
  return { id, action: "respond", status: "completed", startedAt, endedAt: startedAt + 5, source: "http", metadata: {}, items, ...over };
}
/** A request another request dispatched, stamped the way the engine stamps it. */
function dispatched(id: string, startedAt: number, from: { sessionId: string; requestId?: string }, over: Partial<Req> & { taskId?: string } = {}): Req {
  const { taskId, ...rest } = over;
  return request(id, startedAt, rest.items as TaskStreamItem[] | undefined, {
    source: taskId === undefined ? "internal" : "task",
    metadata: { dispatch: { type: "internal", action: "x", from: { block: "b", lineageId: "l", ...from }, ...(taskId === undefined ? {} : { taskId }) } },
    ...rest,
  });
}
function child(id: string, requests: Req[] | null, over: Partial<ChildRead["session"]> = {}): ChildRead {
  return { session: { id, parentSessionId: ME, createdAt: 1, updatedAt: 1, flowId: "tasker", coordinate: "task:onTaskReceived", ...over }, requests };
}
function logged(over: Partial<MessageLogEntry> & { id: string }): MessageLogEntry {
  const entry = readMessageLogEntry({ from: "lead", to: "otto", text: "hi", fromSession: ME, toSession: "wks_otto", toFlow: "agent", status: "delivered", at: 1, ...over });
  if (entry === null) throw new Error("not a log entry");
  return entry;
}
function build(over: Partial<CoordinationInput>) {
  return buildCoordination({ sessionId: ME, requests: [], children: [], childrenComplete: true, messages: [], ...over });
}
/** `request id -> "kind:lane:status"` for every event, so one assertion shows a misplaced one. */
function places(coordination: ReturnType<typeof build>) {
  return Object.fromEntries(
    coordination.bands.map((band) => [band.request?.id ?? "untied", band.events.map((event) => `${event.inbound ? "<" : ">"}${event.kind}:${event.lane}:${event.status}`)]),
  );
}

describe("tying a hand-over to the request that made it", () => {
  it("ties a task's first run to the request that filed it, not the board wake that handed it over", () => {
    // One wake takes up both tasks; each was filed by a different request.
    const coordination = build({
      requests: [
        request("r1", 10, [filed("t1", "One")]),
        request("r2", 20, [filed("t2", "Two")]),
        dispatched("wake", 21, { sessionId: ME, requestId: "r2" }, { items: [claimed("t1"), claimed("t2")] }),
      ],
      children: [
        child("dsx_1", [dispatched("c1", 22, { sessionId: ME, requestId: "wake" }, { taskId: "t1" })]),
        child("dsx_2", [dispatched("c2", 23, { sessionId: ME, requestId: "wake" }, { taskId: "t2" })]),
      ],
    });
    expect(places(coordination)).toEqual({ r1: [">handover:coder:done"], r2: [">handover:coder:done"] });
    expect(coordination.bands[0]!.events[0]).toMatchObject({ text: "One", otherRequestId: "c1", session: { id: "dsx_1", flowId: "tasker" } });
  });

  it("folds the session's requests to itself into the one that caused them, and counts them", () => {
    const coordination = build({
      requests: [request("r1", 10), dispatched("w1", 11, { sessionId: ME, requestId: "r1" }), dispatched("w2", 12, { sessionId: ME, requestId: "w1" }, { status: "in_progress" }), request("r2", 13)],
    });
    expect(coordination.bands.map((band) => [band.request!.id, band.number, band.ownRuns, band.ownRunning])).toEqual([["r1", 1, 2, 1], ["r2", 2, 0, 0]]);
    expect(coordination.numberOf.get("w2")).toBe(1);
  });

  it("keeps a failed request to itself in a band of its own", () => {
    const coordination = build({ requests: [request("r1", 10), dispatched("w1", 11, { sessionId: ME, requestId: "r1" }, { status: "failed" })] });
    expect(coordination.bands.map((band) => [band.request!.id, band.cause, band.from])).toEqual([["r1", "outside", undefined], ["w1", "self", "r1"]]);
  });

  it("ties a run with no task by the sending request on its stamp, among several requests of one session", () => {
    const coordination = build({
      requests: [request("r1", 10), request("r2", 20)],
      children: [
        child("dsx_1", [dispatched("c1", 11, { sessionId: ME, requestId: "r1" }), dispatched("c2", 21, { sessionId: ME, requestId: "r2" })], { flowId: "billing", coordinate: "internal:charge" }),
      ],
    });
    expect(places(coordination)).toEqual({ r1: [">handover:billing / charge:done"], r2: [">handover:billing / charge:done"] });
    expect(coordination.lanes.map((lane) => [lane.name, lane.sessions.length])).toEqual([["this session", 1], ["billing / charge", 1]]);
  });

  it("puts a run whose record names no sending request in its own band, and never beside the nearest one", () => {
    const coordination = build({
      requests: [request("r1", 10)],
      children: [child("dsx_1", [dispatched("c1", 11, { sessionId: ME })]), child("dsx_2", null, { status: "active" })],
    });
    expect(places(coordination)).toEqual({ r1: [], untied: [">handover:tasker / onTaskReceived:running", ">handover:tasker / onTaskReceived:done"] });
  });

  it("trusts no stamp on a request that came in over HTTP", () => {
    const forged = { ...dispatched("r1", 10, { sessionId: "sess_other", requestId: "x" }), source: "http" };
    expect(build({ requests: [forged] }).bands[0]).toMatchObject({ cause: "outside", events: [] });
  });

  it("calls a task with no run not started only when every started session was read", () => {
    const requests = [request("r1", 10, [filed("t1", "One")])];
    expect(build({ requests }).bands[0]!.events[0]).toMatchObject({ status: "waiting", lane: "coder" });
    expect(build({ requests, childrenComplete: false }).bands[0]!.events[0]).toMatchObject({ status: "unknown" });
  });
});

describe("what came back", () => {
  it("links a result to the hand-over it ends, and a failed task fails its hand-over though its request completed", () => {
    const coordination = build({
      requests: [
        request("r1", 10, [filed("t1", "One")]),
        dispatched("r2", 30, { sessionId: "dsx_1", requestId: "c1" }, { action: "onTaskSettled", items: [result("t1", "errored")] }),
      ],
      children: [child("dsx_1", [dispatched("c1", 11, { sessionId: ME, requestId: "r1" }, { taskId: "t1" })])],
    });
    expect(places(coordination)).toEqual({ r1: [">handover:coder:failed"], r2: ["<result:coder:failed"] });
    expect(coordination.bands[0]!.events[0]!.backIn).toBe("r2");
    expect(coordination.bands[1]).toMatchObject({ cause: "failure", from: "r1", startedBy: "coder's failed task" });
    // Drawn twice, failed once.
    expect(totals(coordination.bands.flatMap((band) => band.events)).failed).toBe(1);
  });

  it("gives an earlier attempt its own ending, and the task's ending to the last one", () => {
    const coordination = build({
      requests: [request("r1", 10, [filed("t1", "One")]), dispatched("r2", 40, { sessionId: "dsx_1" }, { items: [result("t1")] })],
      children: [child("dsx_1", [dispatched("c1", 11, { sessionId: ME, requestId: "r1" }, { taskId: "t1", status: "failed" }), dispatched("c2", 20, { sessionId: ME, requestId: "r1" }, { taskId: "t1" })])],
    });
    expect(coordination.bands[0]!.events.map((event) => [event.status, event.backIn])).toEqual([["failed", undefined], ["done", "r2"]]);
  });

  it("reads a plain dispatch back from a started session as its reply, linked both ways", () => {
    const coordination = build({
      requests: [request("r1", 10), dispatched("r2", 30, { sessionId: "dsx_1", requestId: "c1" }, { action: "receive" })],
      children: [child("dsx_1", [dispatched("c1", 11, { sessionId: ME, requestId: "r1" })])],
    });
    expect(places(coordination)).toEqual({ r1: [">handover:tasker / onTaskReceived:done"], r2: ["<reply:tasker / onTaskReceived:done"] });
    expect(coordination.bands[0]!.events[0]!.backIn).toBe("r2");
    expect(coordination.bands[1]!.from).toBe("r1");
  });

  it("takes a reply back to the request whose run sent it, when one session ran for several", () => {
    const requests = (from?: string) => [
      request("r1", 10),
      request("r2", 20),
      dispatched("r3", 30, { sessionId: "dsx_1", ...(from === undefined ? {} : { requestId: from }) }, { action: "receive" }),
    ];
    const children = [child("dsx_1", [dispatched("c1", 11, { sessionId: ME, requestId: "r1" }), dispatched("c2", 21, { sessionId: ME, requestId: "r2" })])];
    const back = (from?: string) => build({ requests: requests(from), children }).bands[2]!;
    expect(back("c1").from).toBe("r1");
    expect(back("c2").from).toBe("r2");
    // Either could have caused it, so neither is named.
    expect(back().cause).toBe("reply");
    expect(back().from).toBeUndefined();
  });

  it("names a timer as what woke a request, and says who set it isn't recorded", () => {
    const woken = request("r1", 10, [], { source: "internal", metadata: { wake: { entry: "dispatch", dueAt: 9 } } });
    expect(build({ requests: [woken] }).bands[0]).toMatchObject({ cause: "timer", startedBy: expect.stringContaining("isn't recorded") });
  });
});

describe("messages", () => {
  it("adds from the log whether a message arrived, was refused, and where it landed", () => {
    const requests = [
      request("r1", 10, [sent({ to: "otto", text: "a", messageId: "m1" }, 11), sent({ to: "otto", text: "b", messageId: "m2" }, 12), sent({ to: "ghost", text: "c", refused: "no such worker" }, 13), sent({ to: "otto", text: "d", messageId: "m4" }, 14)]),
    ];
    const messages = [
      logged({ id: "m1", at: 11, deliveredAs: "o1" }),
      logged({ id: "m2", at: 12, status: "undeliverable", reason: "session-not-found" }),
      logged({ id: "m4", at: 14, status: "unconfirmed" }),
    ];
    const [band] = build({ requests, messages }).bands;
    expect(band!.events.map((event) => [event.text, event.status, event.reason, event.otherRequestId])).toEqual([
      ["a", "done", undefined, "o1"],
      ["b", "refused", "session-not-found", undefined],
      ["c", "refused", "no such worker", undefined],
      ["d", "waiting", undefined, undefined],
    ]);
    // With no log, what became of a sent message isn't known, and isn't called arrived.
    expect(build({ requests, messages: null }).bands[0]!.events.map((event) => event.status)).toEqual(["unknown", "unknown", "refused", "unknown"]);
  });

  it("draws a question once, with its answer beside it, and folds the request that only carried the answer", () => {
    const question = { to: { session: "wks_otto" }, text: "Ready?", messageId: "m1" };
    const coordination = build({
      requests: [
        request("r1", 10, [sent({ ...question, wait: { status: "waiting" } }, 11), sent({ ...question, wait: { status: "answered", reply: "Yes" } }, 18)]),
        dispatched("landing", 17, { sessionId: "wks_otto", requestId: "o1" }, { action: "onMessageReceived", items: [received({ id: "m2", from: "otto", text: "Yes", inReplyTo: "m1" })] }),
      ],
      messages: [logged({ id: "m1", at: 11, answeredBy: "m2" }), logged({ id: "m2", from: "otto", to: "lead", fromSession: "wks_otto", fromFlow: "agent", toSession: ME, text: "Yes", inReplyTo: "m1", at: 17, deliveredAs: "landing" })],
    });
    expect(places(coordination)).toEqual({ r1: [">question:otto:done", "<reply:otto:done"] });
    expect(coordination.bands[0]!.events[0]).toMatchObject({ at: 11, endedAt: 17, text: "Ready?" });
    expect(coordination.lanes[0]!.name).toBe("lead");
  });

  it("keeps an unanswered question out, and says when its wait gave up", () => {
    const waited = (status: string) => build({ requests: [request("r1", 10, [sent({ to: "otto", text: "?", messageId: "m1", wait: { status } })])], messages: null }).bands[0]!.events[0]!;
    expect(waited("waiting")).toMatchObject({ kind: "question", status: "waiting" });
    expect(waited("running")).toMatchObject({ status: "waiting", reason: expect.stringContaining("no answer") });
  });

  it("draws a question still being waited for once, though its line names no message yet", () => {
    // The same words went to someone else too: only the one sent to otto is this question's.
    const coordination = build({
      requests: [request("r1", 10, [sent({ to: "otto", text: "Ready?", wait: { status: "waiting" } }, 11)], { status: "suspended" }), request("r2", 20)],
      messages: [logged({ id: "m0", to: "ann", toSession: "wks_ann", text: "Ready?", at: 5 }), logged({ id: "m1", text: "Ready?", at: 11, deliveredAs: "o1" })],
    });
    expect(places(coordination)).toEqual({ r1: [">question:otto:waiting"], r2: [], untied: [">message:ann:done"] });
    expect(coordination.bands[0]!.events[0]).toMatchObject({ messageId: "m1", otherRequestId: "o1" });
  });

  it("puts a waited question before its answer, though its line is stamped when the wait ends", () => {
    const coordination = build({
      requests: [request("r1", 10, [sent({ to: "otto", text: "Ready?", messageId: "m1", wait: { status: "answered", reply: "Yes" } }, 40)])],
      messages: [logged({ id: "m1", at: 11, answeredBy: "m2" }), logged({ id: "m2", from: "otto", to: "lead", fromSession: "wks_otto", toSession: ME, text: "Yes", inReplyTo: "m1", at: 30 })],
    });
    expect(places(coordination)).toEqual({ r1: [">question:otto:done", "<reply:otto:done"] });
    expect(coordination.bands[0]!.events[0]).toMatchObject({ at: 11, endedAt: 30 });
  });

  it("does not count a message landing in a started session as a second hand-over", () => {
    const coordination = build({
      requests: [
        request("r1", 10, [filed("t1", "One")]),
        dispatched("r2", 20, { sessionId: "dsx_1", requestId: "c1" }, { action: "onMessageReceived", items: [received({ id: "m1", from: "coder", text: "Which?" }), sent({ to: "coder", text: "That", messageId: "m2", inReplyTo: "m1" }, 21)] }),
      ],
      children: [child("dsx_1", [dispatched("c1", 11, { sessionId: ME, requestId: "r1" }, { taskId: "t1", status: "in_progress" }), dispatched("c2", 22, { sessionId: ME, requestId: "r2" }, { action: "onMessageReceived" })])],
      messages: [logged({ id: "m2", from: "lead", to: "coder", toSession: "dsx_1", inReplyTo: "m1", deliveredAs: "c2" })],
    });
    expect(places(coordination)).toEqual({ r1: [">handover:coder:running"], r2: ["<message:coder:done", ">reply:coder:done"] });
    // Its question goes back to the request that handed it the task.
    expect(coordination.bands[1]).toMatchObject({ cause: "message", from: "r1" });
  });

  it("ties a turn's closing answer, which only the log holds, to the request it answered from", () => {
    const coordination = build({
      requests: [request("r1", 10), dispatched("r2", 20, { sessionId: "wks_otto" }, { action: "onMessageReceived", items: [received({ id: "m1", from: "otto", text: "Status?" })] })],
      messages: [
        logged({ id: "m1", from: "otto", to: "lead", fromSession: "wks_otto", toSession: ME, deliveredAs: "r2" }),
        logged({ id: "m2", to: "otto", inReplyTo: "m1", boardOnly: true, status: "unconfirmed", at: 25, text: "Nearly done" } as never),
        // Another conversation of the same user's, in the same log.
        logged({ id: "m9", fromSession: "sess_else", toSession: "wks_else" }),
      ],
    });
    expect(places(coordination)).toEqual({ r1: [], r2: ["<message:otto:done", ">reply:otto:done"] });
  });
});

describe("keeping a busy session short", () => {
  const hands = (count: number, over: (at: number) => Partial<Req> = () => ({})) =>
    build({
      requests: [request("r1", 10, Array.from({ length: count }, (_, at) => filed(`t${at}`, `Task ${at}`)))],
      children: Array.from({ length: count }, (_, at) => child(`dsx_${at}`, [dispatched(`c${at}`, 11 + at, { sessionId: ME, requestId: "r1" }, { taskId: `t${at}`, ...over(at) })])),
    });

  it("groups four alike, and never puts a failure or an unanswered one in the group", () => {
    const { bands } = hands(6, (at) => (at === 1 ? { status: "failed" } : at === 2 ? { status: "in_progress" } : {}));
    expect(groupEvents(bands[0]!.events).map((line) => [line.event.status, line.group?.length])).toEqual([["done", 5], ["failed", undefined]]);
    expect(groupEvents(hands(3).bands[0]!.events).every((line) => line.group === undefined)).toBe(true);
  });

  it("makes one band of three back-to-back results from one worker, broken by a failure", () => {
    const settled = (id: string, at: number, ending = "completed") => dispatched(id, at, { sessionId: "dsx_1" }, { action: "onTaskSettled", items: [result(`t${id}`, ending)] });
    const { bands } = build({ requests: [request("r1", 1), settled("a", 2), settled("b", 3), settled("c", 4), settled("d", 5, "errored"), settled("e", 6)] });
    expect(collapseBands(bands).map((drawn) => drawn.bands.map((band) => band.number))).toEqual([[1], [2, 3, 4], [5], [6]]);
  });

  it("keeps the busiest lanes and folds the rest, losing no worker", () => {
    const coordination = build({
      requests: [request("r1", 10, Array.from({ length: 9 }, (_, worker) => Array.from({ length: worker + 1 }, (_, at) => sent({ to: `w${worker}`, text: "x", messageId: `m${worker}.${at}` }))).flat())],
    });
    const lanes = drawnLanes(coordination, false);
    expect(lanes.map((lane) => lane.name)).toEqual(["this session", "w5", "w6", "w7", "w8", "5 more"]);
    expect(lanes.at(-1)!.members).toEqual(["w0", "w1", "w2", "w3", "w4"]);
    expect(drawnLanes(coordination, true)).toHaveLength(10);
  });
});
