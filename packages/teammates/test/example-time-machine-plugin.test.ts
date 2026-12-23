/**
 * The `time-machine` example plugin in the real Teammates host: what is packed, how the past is put
 * together from what conversations recorded, and the links a user makes. Its screens:
 * `example-time-machine-ui.test.tsx`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { type Links, MOST_LINKS, NO_LINKS, tie } from "../../../plugins/time-machine/kit/links";
import {
  find,
  firstDay,
  historyOf,
  isEmpty,
  keyTarget,
  leadsOf,
  ledTo,
  momentAt,
  MONTH,
  recordOfRow,
  recordsOf,
  saidBefore,
  since,
  span,
  startOfDay,
  stateAt,
  stopsOf,
} from "../../../plugins/time-machine/ui/rules";
import { sampleMonth, sampleName } from "../../../plugins/time-machine/ui/sample";
import { summaryOf, updateOf } from "../../../plugins/time-machine/ui/words";
import { callTool, closePlugins, openPlugin, type OpenedPlugin, packExample, say, scriptedModel } from "./example-plugin-host";

const SLUG = "time-machine";
afterEach(closePlugins);

const T = new Date(2026, 5, 10, 9, 0).getTime();
const HOUR = 3_600_000;
/** One copy of a task, in the item a conversation keeps it in. `ts` is the item's own time, which the rules must not trust. */
const copy = (kind: string, task: Record<string, unknown>, turn = "r1", ts = T) => ({ type: "data", dataType: "task-change", requestId: turn, ts, value: { collectionId: "tasks", taskId: task.id, kind, task: { title: "Move it", goal: "Move it", assignee: "teammates.writer", createdAt: T, ...task } } });
const message = (id: string, words: string, at: number, turn = "r1", more = {}) => ({ type: "message", role: "user", id, requestId: turn, ts: at, content: [{ type: "output_text", text: words }], ...more });
const hold = (id: string, openedAt: number, kind = "question") => ({ id, actor: "user", openedAt, source: { kind: "task", closedBy: [{ by: "answer" }] }, ask: { kind, title: "Short name", prompt: `Ask ${id}?` } });
const steer = (id: string, at: number, answers: string | undefined, from = "user", words = "No, skip it.") => ({ id: `s-${id}`, message: words, from, at, ...(answers === undefined ? {} : { answers }) });
const history = (...items: unknown[]) => historyOf([recordsOf("home", items, true, "teammates.chief-of-staff")]);

describe("the past, from what was recorded", () => {
  const FAILED = [
    message("m1", "Move it, please", T - 1_000),
    copy("added", { id: "t", status: "waiting", updatedAt: T, holds: [hold("q", T)] }),
    copy("answered", { id: "t", status: "queued", updatedAt: T + HOUR, holds: [hold("q", T)], steers: [steer("a", T + HOUR, "q")] }, "r2"),
    copy("metadata_changed", { id: "t", status: "failed", updatedAt: T + 9 * HOUR, startedAt: T + 2 * HOUR, completedAt: T + 8 * HOUR, error: "No backup.", holds: [hold("q", T)], steers: [steer("a", T + HOUR, "q")] }, "r3"),
  ];

  it("says how a task stood at each time: waiting, then under way, then failed", () => {
    const past = history(...FAILED);
    expect([T - 1, T, T + HOUR, T + 2 * HOUR, T + 7 * HOUR, T + 8 * HOUR].map((at) => stateAt(past.tasks[0]!, at))).toEqual([undefined, "waiting", "queued", "working", "working", "failed"]);
    const before = momentAt(past, [], T + HOUR / 2);
    expect(before.open.map((one) => one.prompt)).toEqual(["Ask q?"]);
    expect(before.work[0]).toMatchObject({ onYou: true });
    expect(before.decided).toEqual([]);
    const after = momentAt(past, [], T + HOUR);
    expect(after.open).toEqual([]);
    expect(after.work[0]).toMatchObject({ state: "queued", onYou: false });
    expect(after.decided).toMatchObject([{ words: "No, skip it.", about: "Ask q?" }]);
  });

  it("dates a state by the task's own times, not by the item it came in", () => {
    // Claimed and finished in one turn: the item keeps the first time and the last state.
    const past = history(copy("claimed", { id: "t", status: "done", updatedAt: T + 5 * HOUR, startedAt: T + HOUR, completedAt: T + 5 * HOUR }, "r1", T + HOUR));
    expect(stateAt(past.tasks[0]!, T + 4 * HOUR)).toBe("working");
    expect(stateAt(past.tasks[0]!, T + 5 * HOUR)).toBe("done");
  });

  it("follows a failure back to the answer in the same task, then to the message that started it", () => {
    const past = history(...FAILED);
    const failure = past.failures[0]!;
    expect(failure).toMatchObject({ at: T + 8 * HOUR, why: "No backup." });
    expect(leadsOf(past, [], failure).map((lead) => [lead.tie, lead.said.words])).toEqual([
      ["answer", "No, skip it."],
      ["message", "Move it, please"],
    ]);
    // What the user linked wins, and stops being a guess.
    const linked = leadsOf(past, [{ failure: failure.key, said: "message:m1" }], failure)[0]!;
    expect(linked).toMatchObject({ tie: "linked", said: { words: "Move it, please" } });
    expect(ledTo(past, []).get("steer:s-a")).toEqual([failure]);
  });

  it("goes up to the task a failed one was part of, and offers nothing said afterwards", () => {
    const past = history(
      ...FAILED.slice(0, 3),
      copy("errored", { id: "part", parent: "t", status: "failed", updatedAt: T + 4 * HOUR, createdAt: T + 3 * HOUR, completedAt: T + 4 * HOUR, error: "x" }),
      message("late", "Why did it fail?", T + 5 * HOUR, "r9"),
    );
    const failure = past.failures.find((one) => one.task === "part")!;
    expect(leadsOf(past, [], failure)[0]).toMatchObject({ tie: "above", said: { words: "No, skip it." } });
    expect(saidBefore(past, failure).map((one) => one.words)).toEqual(["No, skip it.", "Move it, please"]);
    expect(leadsOf(past, [{ failure: failure.key, said: "message:late" }], failure)[0]!.tie).toBe("above");
  });

  it("never counts an answer that wasn't the user's as theirs", () => {
    for (const from of ["board", "filer", "service"]) {
      const past = history(copy("answered", { id: "t", status: "queued", updatedAt: T + HOUR, holds: [hold("q", T)], steers: [steer("a", T + HOUR, "q", from)] }));
      expect(past.said).toEqual([]);
      expect(past.questions[0]!.end).toEqual({ at: T + HOUR, how: "closed" });
    }
  });

  it("keeps the first failure of a task tried again, and says which try it was on", () => {
    const past = history(
      copy("errored", { id: "t", status: "failed", updatedAt: T + 2 * HOUR, startedAt: T + HOUR, completedAt: T + 2 * HOUR, attempts: 1, error: "First." }),
      copy("claimed", { id: "t", status: "running", updatedAt: T + 4 * HOUR, startedAt: T + HOUR, attempts: 2 }, "r2"),
      copy("metadata_changed", { id: "t", status: "done", updatedAt: T + 5 * HOUR, startedAt: T + HOUR, completedAt: T + 5 * HOUR, attempts: 2 }, "r3"),
    );
    expect(past.failures.map((one) => one.why)).toEqual(["First."]);
    expect(stateAt(past.tasks[0]!, T + 3 * HOUR)).toBe("failed");
    expect(momentAt(past, [], T + 4 * HOUR).work[0]).toMatchObject({ state: "working", n: 2 });
    expect(stateAt(past.tasks[0]!, T + 5 * HOUR)).toBe("done");
  });

  it("doesn't call a try that was taken up again by itself a failure", () => {
    const past = history(
      copy("retried", { id: "t", status: "queued", updatedAt: T + 2 * HOUR, attempts: 2, feedback: "It broke." }),
      copy("claimed", { id: "t", status: "running", updatedAt: T + 3 * HOUR, startedAt: T + HOUR, attempts: 2 }, "r2"),
    );
    expect(past.failures).toEqual([]);
    expect(momentAt(past, [], T + 4 * HOUR).work[0]).toMatchObject({ state: "working", n: 2 });
  });

  it("reads a No that stopped its task as the user's, with its note, and a teammate's stop as nobody's", () => {
    const stopped = (cancelledVia: string) => history(copy("cancelled", { id: "t", status: "cancelled", updatedAt: T + HOUR, completedAt: T + HOUR, cancelledVia, error: 'No to "Ask q?": Too risky.', holds: [hold("q", T, "approval")] }));
    const past = stopped("action");
    expect(past.said).toMatchObject([{ kind: "no", words: "Too risky.", about: "Ask q?", at: T + HOUR }]);
    expect(past.questions[0]!.end).toMatchObject({ how: "answered", at: T + HOUR });
    expect(stopped("tool").said).toEqual([]);
    expect(stopped("tool").questions[0]!.end).toMatchObject({ how: "closed" });
  });

  it("closes an open question when its task stops, also when the task is tried again", () => {
    const past = history(
      copy("added", { id: "t", status: "waiting", updatedAt: T, holds: [hold("q", T)] }),
      copy("cancelled", { id: "t", status: "cancelled", updatedAt: T + HOUR, completedAt: T + HOUR, cancelledVia: "tool", holds: [hold("q", T)] }, "r2"),
      copy("retried", { id: "t", status: "queued", updatedAt: T + 2 * HOUR }, "r3"),
      copy("claimed", { id: "t", status: "running", updatedAt: T + 3 * HOUR, startedAt: T + 3 * HOUR }, "r4"),
    );
    expect(past.questions[0]!.end).toEqual({ at: T + HOUR, how: "closed" });
    expect(momentAt(past, [], T + 4 * HOUR)).toMatchObject({ open: [], work: [{ state: "working", onYou: false }] });
  });

  it("says a task waits when it waits for something other than the user", () => {
    const past = history(...FAILED.slice(1, 3), copy("claimed", { id: "t", status: "waiting", updatedAt: T + 3 * HOUR, startedAt: T + 2 * HOUR, holds: [hold("q", T)], steers: [steer("a", T + HOUR, "q")] }, "r3"));
    expect(momentAt(past, [], T + 4 * HOUR).work[0]).toMatchObject({ state: "waiting", onYou: false });
  });

  it("keeps saying it waits when the answer didn't free it", () => {
    const held = (updatedAt: number, more = {}) => copy("answered", { id: "t", status: "waiting", updatedAt, holds: [hold("q", T)], ...more }, `r${updatedAt}`);
    const steers = [steer("a", T + HOUR, "q")];
    expect(momentAt(history(held(T), held(T + HOUR, { steers })), [], T + 2 * HOUR).work[0]).toMatchObject({ state: "waiting", onYou: false });
  });

  it("knows the message that filed a task when the same turn changed it again", () => {
    const past = history(message("m1", "Do it", T - 1_000), copy("metadata_changed", { id: "t", status: "failed", createdAt: T, updatedAt: T + 3_000, startedAt: T + 1_000, completedAt: T + 3_000 }));
    expect(leadsOf(past, [], past.failures[0]!)[0]).toMatchObject({ tie: "message", said: { words: "Do it" } });
  });

  it("reads a yes, a no and an unanswered request in a conversation", () => {
    const stop = (id: string) => ({ type: "suspension", suspensionId: id, reason: "user_approval", kind: "approval", message: `Hire ${id}?`, ts: T, requestId: "r" });
    const resume = (id: string, resolution: string, resumeData?: unknown) => ({ type: "suspension_resume", suspensionId: id, resolution, resolvedAt: T + HOUR, resumeData, ts: T + HOUR, requestId: "r" });
    const past = history(stop("a"), resume("a", "approved", { approved: true }), stop("b"), resume("b", "rejected", { note: "Too many." }), stop("c"), resume("c", "timed_out"), stop("d"));
    expect(past.said.map((one) => [one.kind, one.words, one.about])).toEqual([
      ["yes", "Yes", "Hire a?"],
      ["no", "Too many.", "Hire b?"],
    ]);
    expect(momentAt(past, [], T + 2 * HOUR).open.map((one) => one.prompt)).toEqual(["Hire d?"]);
  });

  it("keeps a review's verdict and its note, so a request for changes never reads as done", () => {
    const review = (id: string, resumeData: unknown) => [
      { type: "suspension", suspensionId: id, kind: "form", reason: "user_input", message: `Review ${id}?`, ts: T, requestId: "r" },
      { type: "suspension_resume", suspensionId: id, resolution: "submitted", resolvedAt: T + HOUR, resumeData, ts: T + HOUR, requestId: "r" },
    ];
    const past = history(...review("a", { verdict: "revise", words: "Shorten the intro." }), ...review("b", { value: { verdict: "accepted" } }), ...review("c", { verdict: "accepted", words: "Nice.", land: true }), ...review("d", { other: 1 }));
    expect(past.said.map((one) => one.words)).toEqual(["Changes needed: Shorten the intro.", "Accepted", "Accepted: Nice.", "Done"]);
  });

  it("tells what changed since a time: only what came after it, with each task as it stands now", () => {
    const past = history(
      ...FAILED,
      copy("done", { id: "old", title: "Older", status: "done", createdAt: T - 2 * HOUR, updatedAt: T - HOUR, completedAt: T - HOUR }, "r4"),
      copy("done", { id: "new", title: "Newer", status: "done", createdAt: T - 2 * HOUR, updatedAt: T + 3 * HOUR, completedAt: T + 3 * HOUR }, "r5"),
      copy("claimed", { id: "on", title: "Going on", status: "running", createdAt: T - 2 * HOUR, updatedAt: T - HOUR, startedAt: T - HOUR }, "r6"),
      copy("added", { id: "w", title: "Held up", status: "waiting", createdAt: T - 2 * HOUR, updatedAt: T - 2 * HOUR, holds: [hold("w", T - 2 * HOUR)] }, "r7"),
    );
    const now = T + 10 * HOUR;
    const all = since(past, [], T - HOUR / 2, now);
    expect(all.finished.map((one) => one.task.title)).toEqual(["Newer"]);
    expect(all.failed).toMatchObject([{ failure: { why: "No backup." }, state: "failed" }]);
    expect(all.decided.map((one) => one.words)).toEqual(["No, skip it."]);
    // Under way and waiting are told as of now, however long ago they began, and never twice.
    expect(all.work.map((one) => one.task.title)).toEqual(["Going on"]);
    expect(all.open.map((one) => one.prompt)).toEqual(["Ask w?"]);
    expect(summaryOf(all)).toBe("1 decision, 1 finished, 1 failed, 1 under way, 1 waiting on you.");
    const later = since(past, [], T + 9 * HOUR, now);
    expect([later.finished, later.failed, later.decided]).toEqual([[], [], []]);
    expect(later.open).toHaveLength(1);
  });

  it("says a failed task was taken up again, instead of calling it failed still", () => {
    const past = history(copy("errored", { id: "t", status: "failed", updatedAt: T + HOUR, completedAt: T + HOUR, error: "Gone." }), copy("done", { id: "t", status: "done", updatedAt: T + 3 * HOUR, completedAt: T + 3 * HOUR }, "r2"));
    const all = since(past, [], T - 1, T + 4 * HOUR);
    expect(all.failed).toMatchObject([{ failure: { why: "Gone." }, state: "done" }]);
    expect(updateOf(all, T - 1, T + 4 * HOUR, () => undefined, false)).toContain("now finished");
  });

  it("finds a decision by its words or by what was asked, and a question once", () => {
    const month = sampleMonth(T);
    const found = (query: string) => find(month, query, T - MONTH).map((one) => one.key);
    expect(found("hours HURRY")).toEqual(["backup"]);
    expect(found("FREE month")).toEqual(["q-gift"]);
    expect(found("no backup to restore")).toEqual(["move"]);
    expect(found("  ")).toEqual([]);
    expect(find(month, "region", T - 10 * 24 * HOUR)).toEqual([]);
  });

  it("writes an update to paste, and marks a sample as one", () => {
    const month = sampleMonth(T);
    const week = since(month, [], startOfDay(T - 7 * 24 * HOUR), T);
    const update = updateOf(week, T - 7 * 24 * HOUR, T, sampleName, true);
    expect(update).toContain("Sample data, not real.");
    expect(update).toMatch(/\*\*Decided\*\*\n- Rebuild the missing customers .* “From invoices\./);
    expect(update).toMatch(/\*\*Failed\*\*\n- Move the customer list: 214 customers are missing/);
    expect(update).toMatch(/\*\*Waiting on me\*\*\n- Should we offer them a free month\? \(Writer, since/);
    expect(updateOf(week, T, T, sampleName, false)).not.toContain("Sample");
  });

  it("ties a stop to its task when only the stop still names it", () => {
    // The task's one item for the turn holds its last state, where the stop is gone.
    const past = history(
      { type: "suspension", suspensionId: "s", reason: "user_approval", kind: "approval", message: "Drop the table?", ts: T + HOUR, requestId: "r1", taskId: "t" },
      { type: "suspension_resume", suspensionId: "s", resolution: "approved", resolvedAt: T + 2 * HOUR, resumeData: { approved: true }, ts: T + 2 * HOUR, requestId: "r1", taskId: "t" },
      copy("errored", { id: "t", status: "failed", updatedAt: T + 3 * HOUR, startedAt: T + 60_000, completedAt: T + 3 * HOUR, error: "Gone." }),
    );
    expect(momentAt(past, [], T + HOUR).work[0]).toMatchObject({ onYou: true });
    expect(leadsOf(past, [], past.failures[0]!)[0]).toMatchObject({ tie: "answer", said: { kind: "yes", about: "Drop the table?", who: "teammates.writer" } });
  });

  it("leaves out lines the app delivered, and what a task run was told", () => {
    const items = [message("typed", "Hello", T), message("sent", "From teammates.lead: note this", T, "r2", { agentName: "teammates.lead", itemVisibility: { client: false } }), message("work", "Do this", T, "r3", { taskId: "t" })];
    expect(history(...items).said.map((one) => one.words)).toEqual(["Hello"]);
    expect(historyOf([recordsOf("run", items, false)]).said).toEqual([]);
  });

  it("knows a task from the live list alone, and says when an answer's time wasn't recorded", () => {
    const listed = { id: "t", ownerSessionId: "home", title: "Old one", status: "done", createdAt: T, updatedAt: T + 3 * HOUR, startedAt: T + HOUR, completedAt: T + 2 * HOUR, holds: [hold("q", T)], steers: [{ id: "s", answers: "q" }] };
    const past = historyOf([recordOfRow(listed)]);
    expect(past.tasks[0]).toMatchObject({ sessionId: "home", title: "Old one" });
    expect(past.questions[0]!.end).toMatchObject({ at: T + 2 * HOUR, loose: true });
    expect(past.said).toEqual([]);
  });

  it("has nothing to show for messages alone", () => {
    expect(isEmpty(history(message("m", "Hello", T)))).toBe(true);
    expect(isEmpty(history(...FAILED))).toBe(false);
  });

  it("covers 30 days at most, from the start of a day, and stops at each change in between", () => {
    const past = history(...FAILED);
    const [from, now] = [startOfDay(T), T + 20 * HOUR];
    expect(firstDay(past, T + 30 * HOUR)).toBe(startOfDay(T));
    // In its first hours it starts just before the first thing, not at midnight.
    expect(T - firstDay(past, T + 16 * HOUR)).toBe(HOUR + 1_063);
    expect(firstDay(past, T + 2 * MONTH)).toBe(startOfDay(T + MONTH));
    const stops = stopsOf(past, []);
    expect(keyTarget("ArrowLeft", now, from, now, stops)).toBe(T + 8 * HOUR);
    expect(keyTarget("ArrowLeft", T + 8 * HOUR, from, now, stops)).toBe(T + HOUR);
    expect(keyTarget("ArrowLeft", T, from, now, stops)).toBe(from);
    expect(keyTarget("ArrowRight", T + 8 * HOUR, from, now, stops)).toBeNull();
    expect(keyTarget("PageDown", now, from, now, stops)).toBe(now - 24 * HOUR);
    expect(keyTarget("PageDown", T, from, now, stops)).toBe(from);
    expect(keyTarget("Home", now, T - 60_000, now, stops)).toBe(T - 60_000);
    expect(keyTarget("a", now, from, now, stops)).toBeUndefined();
    expect([span(1_000), span(60 * 60_000), span(3 * HOUR), span(182 * HOUR)]).toEqual(["moments", "60 minutes", "3 hours", "8 days"]);
  });

  it("has a sample whose failure goes back to its answer, eight days earlier", () => {
    const month = sampleMonth(T);
    const failure = month.failures[0]!;
    const lead = leadsOf(month, [], failure)[0]!;
    expect(lead.said.words).toContain("Skip the backup");
    expect(span(failure.at - lead.said.at)).toBe("8 days");
    expect(stateAt(month.tasks.find((task) => task.key === failure.task)!, lead.said.at)).toBe("working");
    // Nothing in it lies ahead of the day it is shown on.
    expect(Math.max(...stopsOf(month, []).map((stop) => stop.at))).toBeLessThan(T);
  });
});

const shown = async (app: OpenedPlugin, user?: string) => (await app.client(user).view(viewRef(SLUG, "show"), {} as never)).value as Links;
let turns = 0;
const link = async (app: OpenedPlugin, failure: string, said: string | null) => (await app.client().flow(SLUG).send("link", { failure, said }, { sessionId: `link-${(turns += 1)}` })).result();

describe("time-machine plugin", () => {
  it("is packed as committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
  });

  it("adds a sidebar row and a sheet that build", async () => {
    const app = await openPlugin(SLUG);
    for (const [slot, key] of [["sectionItems", "workers/time-machine"], ["sheets", "time-machine/main"]] as const) {
      const fill = (await app.fills(slot)).find((one) => one.key === key);
      expect(fill).toBeDefined();
      expect(fill!.error).toBeUndefined();
    }
  });

  it("reads what Teammates itself recorded: the message, the task it led to, and the question left open", async () => {
    const ask = { kind: "question", prompt: "Run the backup first?" };
    const { resolver } = scriptedModel([callTool("createTask", { assignee: "teammates.writer", title: "Move the list", goal: "Move it.", askUser: [ask] }), say("Filed.")]);
    let app = await openPlugin(SLUG, { model: resolver });
    const workforce = createWorkforceClient(app.client());
    const session = await workforce.ensureWorkerSession({ worker: "teammates.chief-of-staff" });
    const { requestId } = await workforce.send(session.id, "Move the list, please");
    expect((await app.client().flow(session.flowId ?? session.flowKind).request(requestId).result()).status).toBe("completed");

    app = await app.restart();
    const page = await app.client().sessions.state(session.id, { includeItems: true, itemTypes: ["data", "message", "suspension", "suspension_resume"] });
    const past = historyOf([recordsOf(session.id, page.items ?? [], true)]);
    expect(past.said.map((one) => one.words)).toEqual(["Move the list, please"]);
    const [task] = past.tasks;
    expect(task).toMatchObject({ title: "Move the list" });
    const filed = stopsOf(past, []).find((stop) => stateAt(task!, stop.at) !== undefined)!.at;
    expect(past.said[0]!.at).toBeLessThanOrEqual(filed);
    expect(momentAt(past, [], filed - 1).work).toEqual([]);
    expect(momentAt(past, [], Date.now())).toMatchObject({ open: [{ prompt: ask.prompt }], work: [{ state: "waiting", onYou: true }] });
  });

  it("keeps a user's links over a restart, one per failure, and loses none made at once", async () => {
    let app = await openPlugin(SLUG);
    await Promise.all([link(app, "a", "1"), link(app, "b", "2"), link(app, "c", "3")]);
    await link(app, "a", "4");
    await link(app, "b", null);
    app = await app.restart();
    const { links } = await shown(app);
    expect(Object.fromEntries(links.map((one) => [one.failure, one.said]))).toEqual({ a: "4", c: "3" });
    expect((await shown(app, "bob")).links).toEqual([]);
    expect((await link(app, "a", "x".repeat(201))).status).not.toBe("completed");
  });

  it("holds a bounded number of links, and drops the oldest", () => {
    const many = Array.from({ length: MOST_LINKS + 5 }, (_, i) => ({ failure: `f${i}`, said: "s" })).reduce(tie, NO_LINKS);
    expect(many.links).toHaveLength(MOST_LINKS);
    expect(many.links[0]!.failure).toBe("f5");
  });
});
