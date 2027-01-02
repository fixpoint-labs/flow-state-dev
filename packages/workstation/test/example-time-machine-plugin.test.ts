/**
 * The `time-machine` example plugin in the real Workstation host: what is packed, how the past is put
 * together from what conversations recorded, and the links a user makes. Its screens:
 * `example-time-machine-ui.test.tsx`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { createInboxClient, type InboxItem } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { type Links, MOST_LINKS, NO_LINKS, tie } from "../../../plugins/time-machine/kit/links";
import {
  causesOf,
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
  recordsOfOpen,
  saidBefore,
  since,
  span,
  startOfDay,
  stateAt,
  stopsOf,
} from "../../../plugins/time-machine/ui/rules";
import { sampleMonth, sampleName } from "../../../plugins/time-machine/ui/sample";
import { answerAfter, contextOf, stateWords, stopOf, summaryOf, updateOf } from "../../../plugins/time-machine/ui/words";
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
const nameOf = (id: string | undefined) => (id === undefined ? undefined : id.endsWith("writer") ? "Writer" : "Filer");
const paste = (all: ReturnType<typeof since>) => updateOf({ since: all, from: T, now: T + 24 * HOUR, nameOf, titleOf: () => undefined, sample: false });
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
    const before = momentAt(past, T + HOUR / 2);
    expect(before.open.map((one) => one.prompt)).toEqual(["Ask q?"]);
    expect(before.work[0]).toMatchObject({ onYou: true });
    expect(before.decided).toEqual([]);
    const after = momentAt(past, T + HOUR);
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
    // The message started the whole, not the part that failed.
    expect(leadsOf(past, [], failure).at(-1)).toMatchObject({ tie: "aboveMessage", of: "Move it" });
  });

  it("never counts an answer that wasn't the user's as theirs", () => {
    for (const from of ["board", "service"]) {
      const past = history(copy("answered", { id: "t", status: "queued", updatedAt: T + HOUR, holds: [hold("q", T)], steers: [steer("a", T + HOUR, "q", from)] }));
      expect(past.said).toEqual([]);
      expect(past.questions[0]!.end).toEqual({ at: T + HOUR, how: "closed" });
    }
  });

  it("tells an answer the teammate passed on as theirs, in the words on record", () => {
    const past = history(copy("answered", { id: "t", status: "queued", updatedAt: T + HOUR, holds: [{ ...hold("q", T), midway: true }], steers: [steer("a", T + HOUR, "q", "filer", "Sans, the user says.")] }));
    expect(past.said).toMatchObject([{ kind: "passed", words: "Sans, the user says." }]);
    expect(contextOf(past.said[0]!, nameOf)).toBe("Filer answered Writer: Ask q?");
    expect(answerAfter(past.questions[0]!, T, nameOf)).toBe("Filer answered 60 minutes later");
    // Whether the user told it to isn't on record, so it isn't counted as theirs.
    expect(summaryOf(since(past, T, T + 2 * HOUR), T + 2 * HOUR)).toContain("1 answered by a teammate");
    expect(summaryOf(since(past, T, T + 2 * HOUR), T + 2 * HOUR)).not.toContain("decision");
  });

  it("shows every answer in a failed task and picks none, with words that answered nothing after them", () => {
    const past = history(
      copy("metadata_changed", { id: "t", status: "failed", updatedAt: T + 9 * HOUR, completedAt: T + 9 * HOUR, error: "No backup.", holds: [hold("q", T), hold("c", T)], steers: [steer("a", T + HOUR, "q"), steer("b", T + 2 * HOUR, "c", "user", "Green."), steer("w", T + 3 * HOUR, undefined, "user", "Thanks!")] }),
    );
    const failure = past.failures[0]!;
    expect(causesOf(past, [], failure).map((one) => [one.tie, one.said.words])).toEqual([
      ["answer", "Green."],
      ["answer", "No, skip it."],
      ["word", "Thanks!"],
    ]);
    expect([...ledTo(past, []).keys()].sort()).toEqual(["steer:s-a", "steer:s-b", "steer:s-w"]);
    // The user can say which it was.
    expect(causesOf(past, [{ failure: failure.key, said: "steer:s-a" }], failure).map((one) => one.said.words)).toEqual(["No, skip it."]);
    // A thank-you is no decision.
    const all = since(past, T, T + 10 * HOUR);
    expect([all.decided.length, all.told.length]).toEqual([2, 1]);
    expect(paste(all)).not.toContain("Thanks!");
  });

  it("knows a task was at work again after an answer from when that turn began, not only from its end", () => {
    const run = { sessionId: "run", attempt: 1, startedAt: T + HOUR };
    const answered = { id: "t", status: "queued", updatedAt: T + 3 * HOUR, startedAt: T + HOUR, run };
    const [home, own] = [recordsOf("home", [copy("answered", answered)], true, "teammates.chief-of-staff"), (ts: number) => recordsOf("run", [copy("completed", { ...answered, status: "done", updatedAt: T + 9 * HOUR, completedAt: T + 9 * HOUR }, "r2", ts)], false)];
    const past = historyOf([home, own(T + 4 * HOUR)]);
    expect([T + 3.5 * HOUR, T + 5 * HOUR, T + 9 * HOUR].map((at) => stateAt(past.tasks[0]!, at))).toEqual(["queued", "working", "done"]);
    expect(stateWords({ state: "queued", onYou: false }, past.tasks[0]!, T + 3.5 * HOUR)).toBe("Queued again");
  });

  it("names who asked: the filer for a question filed with the task, the teammate at work for one asked midway", () => {
    const past = history(copy("claimed", { id: "t", status: "waiting", updatedAt: T, holds: [hold("q", T), { ...hold("m", T), midway: true }] }));
    expect(past.questions.map((one) => nameOf(one.who))).toEqual(["Filer", "Writer"]);
  });

  it("shows a past day with the title and teammate a task had then", () => {
    const past = history(copy("added", { id: "t", status: "queued", updatedAt: T }), copy("settings_changed", { id: "t", title: "Move it all", assignee: "teammates.researcher", status: "queued", updatedAt: T + 2 * HOUR }, "r2"));
    expect(momentAt(past, T + HOUR).work[0]!.task).toMatchObject({ title: "Move it", who: "teammates.writer" });
    expect(momentAt(past, T + 3 * HOUR).work[0]!.task).toMatchObject({ title: "Move it all", who: "teammates.researcher" });
  });

  it("says how a task was stopped: by the user, by a No, by a teammate, or with one it waited for", () => {
    const stopped = (more: object, holds: unknown[] = []) => {
      const past = history(copy("cancelled", { id: "t", status: "cancelled", updatedAt: T + HOUR, completedAt: T + HOUR, holds, ...more }));
      return stopOf(past.tasks[0]!, T + HOUR, nameOf, (id) => (id === "x" ? "Book the hall" : undefined));
    };
    expect(stopped({ cancelledVia: "action" })).toBe("You stopped it");
    expect(stopped({ cancelledVia: "action", error: 'No to "Ask q?": Too risky.' }, [hold("q", T, "approval")])).toBe("You said no: “Too risky.”");
    expect(stopped({ cancelledVia: "tool", error: "Not needed." })).toBe("Filer stopped it: “Not needed.”");
    expect(stopped({ causedBy: "x", error: "dep x was cancelled" })).toBe("It waited for “Book the hall”, which was stopped first");
    expect(stopped({ causedBy: "x", error: "dep x failed" })).toBe("It waited for “Book the hall”, which failed first");
    expect(stopped({})).toBeUndefined();
  });

  it("keeps a failure of an earlier day standing until it is taken up again", () => {
    const past = history(copy("errored", { id: "t", status: "failed", updatedAt: T, completedAt: T, error: "x" }), copy("done", { id: "d", status: "done", updatedAt: T, completedAt: T }));
    expect(momentAt(past, T + 48 * HOUR)).toMatchObject({ before: 1, work: [{ state: "failed" }] });
  });

  it("pastes no link, picture or HTML that came from a task's title", () => {
    const past = history(copy("done", { id: "t", title: "[a](javascript:x) <img src=x>", status: "done", updatedAt: T + 1, completedAt: T + 1 }));
    expect(paste(since(past, T, T + HOUR))).toContain("[a]\\(javascript:x) \\<img src=x>");
  });

  it("keeps the first failure of a task tried again, and says which try it was on", () => {
    const past = history(
      copy("errored", { id: "t", status: "failed", updatedAt: T + 2 * HOUR, startedAt: T + HOUR, completedAt: T + 2 * HOUR, attempts: 1, error: "First." }),
      copy("claimed", { id: "t", status: "running", updatedAt: T + 4 * HOUR, startedAt: T + HOUR, attempts: 2 }, "r2"),
      copy("metadata_changed", { id: "t", status: "done", updatedAt: T + 5 * HOUR, startedAt: T + HOUR, completedAt: T + 5 * HOUR, attempts: 2 }, "r3"),
    );
    expect(past.failures.map((one) => one.why)).toEqual(["First."]);
    expect(stateAt(past.tasks[0]!, T + 3 * HOUR)).toBe("failed");
    expect(momentAt(past, T + 4 * HOUR).work[0]).toMatchObject({ state: "working", n: 2 });
    expect(stateAt(past.tasks[0]!, T + 5 * HOUR)).toBe("done");
  });

  it("doesn't call a try that was taken up again by itself a failure", () => {
    const past = history(
      copy("retried", { id: "t", status: "queued", updatedAt: T + 2 * HOUR, attempts: 2, feedback: "It broke." }),
      copy("claimed", { id: "t", status: "running", updatedAt: T + 3 * HOUR, startedAt: T + HOUR, attempts: 2 }, "r2"),
    );
    expect(past.failures).toEqual([]);
    expect(momentAt(past, T + 4 * HOUR).work[0]).toMatchObject({ state: "working", n: 2 });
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
    expect(momentAt(past, T + 4 * HOUR)).toMatchObject({ open: [], work: [{ state: "working", onYou: false }] });
  });

  it("says a task waits when it waits for something other than the user", () => {
    const past = history(...FAILED.slice(1, 3), copy("claimed", { id: "t", status: "waiting", updatedAt: T + 3 * HOUR, startedAt: T + 2 * HOUR, holds: [hold("q", T)], steers: [steer("a", T + HOUR, "q")] }, "r3"));
    expect(momentAt(past, T + 4 * HOUR).work[0]).toMatchObject({ state: "waiting", onYou: false });
  });

  it("keeps saying it waits when the answer didn't free it", () => {
    const held = (updatedAt: number, more = {}) => copy("answered", { id: "t", status: "waiting", updatedAt, holds: [hold("q", T)], ...more }, `r${updatedAt}`);
    const steers = [steer("a", T + HOUR, "q")];
    expect(momentAt(history(held(T), held(T + HOUR, { steers })), T + 2 * HOUR).work[0]).toMatchObject({ state: "waiting", onYou: false });
  });

  it("knows the message that filed a task when the same turn changed it again", () => {
    const past = history(message("m1", "Do it", T - 1_000), copy("metadata_changed", { id: "t", status: "failed", createdAt: T, updatedAt: T + 3_000, startedAt: T + 1_000, completedAt: T + 3_000 }));
    expect(leadsOf(past, [], past.failures[0]!)[0]).toMatchObject({ tie: "message", said: { words: "Do it" } });
  });

  it("never takes a later message for the one that started a task, however soon it came", () => {
    const failed = (turn: string, ts: number, kind = "metadata_changed") => copy(kind, { id: "t", status: "failed", updatedAt: T + 9_000, completedAt: T + 9_000 }, turn, ts);
    const said = [message("m1", "Wipe the list", T - 500), message("m2", "Lovely weather", T + 1_000, "r2")];
    for (const first of [failed("r1", T, "added"), failed("r1", T + 5)]) {
      const past = history(...said, first, failed("r2", T + 2_000));
      expect(leadsOf(past, [], past.failures[0]!).map((one) => one.said.words)).toEqual(["Wipe the list"]);
    }
    // Only the later turn is left: then nothing is claimed.
    const past = history(...said, failed("r2", T + 2_000));
    expect(leadsOf(past, [], past.failures[0]!)).toEqual([]);
  });

  it("knows a request still open in a conversation too old to be read", () => {
    const open = { id: "x", task: null, holds: [{ id: "h", source: { kind: "suspension", sessionId: "old", suspensionId: "s1" }, ask: { kind: "approval", prompt: "Post the advert?" }, openedAt: T, detail: { workerId: "teammates.writer" } }] };
    const past = historyOf(recordsOfOpen([open]));
    expect(momentAt(past, T + 45 * 24 * HOUR).open).toMatchObject([{ prompt: "Post the advert?", who: "teammates.writer" }]);
    expect(find(past, "advert", T + 15 * 24 * HOUR)).toHaveLength(1);
  });

  it("reads a yes, a no and an unanswered request in a conversation", () => {
    const stop = (id: string) => ({ type: "suspension", suspensionId: id, reason: "user_approval", kind: "approval", message: `Hire ${id}?`, ts: T, requestId: "r" });
    const resume = (id: string, resolution: string, resumeData?: unknown) => ({ type: "suspension_resume", suspensionId: id, resolution, resolvedAt: T + HOUR, resumeData, ts: T + HOUR, requestId: "r" });
    const past = history(stop("a"), resume("a", "approved", { approved: true }), stop("b"), resume("b", "rejected", { note: "Too many." }), stop("c"), resume("c", "timed_out"), stop("d"));
    expect(past.said.map((one) => [one.kind, one.words, one.about])).toEqual([
      ["yes", "Yes", "Hire a?"],
      ["no", "Too many.", "Hire b?"],
    ]);
    expect(momentAt(past, T + 2 * HOUR).open.map((one) => one.prompt)).toEqual(["Hire d?"]);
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
    const all = since(past, T - HOUR / 2, now);
    expect(all.finished.map((one) => one.task.title)).toEqual(["Newer"]);
    expect(all.failed).toMatchObject([{ failure: { why: "No backup." }, state: "failed" }]);
    expect(all.decided.map((one) => one.words)).toEqual(["No, skip it."]);
    // Under way and waiting are told as of now, however long ago they began, and never twice.
    expect(all.work.map((one) => one.task.title)).toEqual(["Going on"]);
    expect(all.open.map((one) => one.prompt)).toEqual(["Ask w?"]);
    expect(summaryOf(all, now)).toBe("1 decision, 1 finished, 1 failed, 1 under way, 1 waiting on you.");
    const later = since(past, T + 9 * HOUR, now);
    expect([later.finished, later.failed, later.decided]).toEqual([[], [], []]);
    expect(later.open).toHaveLength(1);
  });

  it("says a failed task was taken up again, instead of calling it failed still", () => {
    const past = history(copy("errored", { id: "t", status: "failed", updatedAt: T + HOUR, completedAt: T + HOUR, error: "Gone." }), copy("done", { id: "t", status: "done", updatedAt: T + 3 * HOUR, completedAt: T + 3 * HOUR }, "r2"));
    const all = since(past, T - 1, T + 4 * HOUR);
    expect(all.failed).toMatchObject([{ failure: { why: "Gone." }, state: "done" }]);
    expect(summaryOf(all, T + 4 * HOUR)).toBe("1 finished, 1 failed and tried again.");
    expect(paste(all)).toContain("now finished");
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
    const week = since(month, startOfDay(T - 7 * 24 * HOUR), T);
    const options = { since: week, from: T - 7 * 24 * HOUR, now: T, nameOf: sampleName, titleOf: () => undefined };
    const update = updateOf({ ...options, sample: true });
    expect(update).toContain("Sample data, not real.");
    expect(update).toMatch(/\*\*Decided\*\*\n- Rebuild the missing customers .* “From invoices\./);
    expect(update).toMatch(/\*\*Failed\*\*\n- Move the customer list: 214 customers are missing/);
    expect(update).toMatch(/\*\*Waiting on me\*\*\n- Should we offer them a free month\? \(Writer, since/);
    expect(updateOf({ ...options, sample: false })).not.toContain("Sample");
    // Read by others, so what is missing from it must be in it.
    expect(updateOf({ ...options, sample: false, gaps: "1 conversation couldn’t be read." })).toContain("_1 conversation couldn’t be read._");
  });

  it("ties a stop to its task when only the stop still names it", () => {
    // The task's one item for the turn holds its last state, where the stop is gone.
    const past = history(
      { type: "suspension", suspensionId: "s", reason: "user_approval", kind: "approval", message: "Drop the table?", ts: T + HOUR, requestId: "r1", taskId: "t" },
      { type: "suspension_resume", suspensionId: "s", resolution: "approved", resolvedAt: T + 2 * HOUR, resumeData: { approved: true }, ts: T + 2 * HOUR, requestId: "r1", taskId: "t" },
      copy("errored", { id: "t", status: "failed", updatedAt: T + 3 * HOUR, startedAt: T + 60_000, completedAt: T + 3 * HOUR, error: "Gone." }),
    );
    expect(momentAt(past, T + HOUR).work[0]).toMatchObject({ onYou: true });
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
    // Nor does an older copy, still without the answer, make it one that nobody answered.
    const asked = copy("asked", { id: "t", status: "waiting", updatedAt: T, holds: [hold("q", T)] });
    expect(historyOf([recordsOf("home", [asked], true), recordOfRow(listed)]).questions[0]!.end).toMatchObject({ how: "closed", loose: true });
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

  it("adds one page with its own rail tab, that builds", async () => {
    const app = await openPlugin(SLUG);
    const page = (await app.fills("pages")).find((one) => one.key === "time-machine");
    expect(page).toBeDefined();
    expect(page!.error).toBeUndefined();
  });

  it("reads what Workstation itself recorded: the message, the task it led to, and the question left open", async () => {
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
    expect(momentAt(past, filed - 1).work).toEqual([]);
    expect(momentAt(past, Date.now())).toMatchObject({ open: [{ prompt: ask.prompt }], work: [{ state: "waiting", onYou: true }] });
  });

  it("shows a question that was skipped or withdrawn as closed without an answer, never as one the user gave", async () => {
    const step = async ({ messages }: { messages: { role: string; content: unknown }[] }) => {
      const last = JSON.stringify(messages.at(-1)!.content);
      const asks = (prompt: string) => callTool("askUser", { questions: [{ kind: "question", prompt }] });
      if (last.includes("Set it up")) return asks("Which region?");
      if (last.includes("Paint it")) return asks("Which color?");
      // The id of a waiting question is in what the teammate is told.
      if (last.includes("close that")) return callTool("cancelQuestion", { id: /- ([\w-]{6}): Which color\?/.exec(JSON.stringify(messages))![1] });
      return say("Fine.");
    };
    const model = { modelId: "scripted/asks", generate: step, generateStep: step };
    const app = await openPlugin(SLUG, { model: Object.assign(() => model, { resolveId: (id: string) => id }) as unknown as ModelResolver });
    const workforce = createWorkforceClient(app.client());
    const session = await workforce.ensureWorkerSession({ worker: "teammates.chief-of-staff" });
    const read = async () => {
      const page = await app.client().sessions.state(session.id, { includeItems: true, itemTypes: ["data", "message", "suspension", "suspension_resume"] });
      return historyOf([recordsOf(session.id, page.items ?? [], true)]);
    };
    const until = (check: (past: Awaited<ReturnType<typeof read>>) => void) => vi.waitFor(async () => check(await read()), { timeout: 10_000, interval: 100 });
    const open = (past: Awaited<ReturnType<typeof read>>) => momentAt(past, Date.now()).open.map((one) => one.prompt);

    await workforce.send(session.id, "Set it up");
    await until((past) => expect(open(past)).toEqual(["Which region?"]));
    const { items } = (await app.client().view(viewRef("workforce-roster", "inbox"), {} as never)).value as { items: InboxItem<unknown>[] };
    await createInboxClient(app.client()).answer(items[0]!, { skipped: true });
    await until((past) => expect(open(past)).toEqual([]));
    await workforce.send(session.id, "Paint it");
    await until((past) => expect(open(past)).toEqual(["Which color?"]));
    await workforce.send(session.id, "Never mind, close that");
    await until((past) => expect(open(past)).toEqual([]));

    const past = await read();
    expect(past.questions.map((one) => [one.prompt, one.end?.how, one.end?.said])).toEqual([
      ["Which region?", "closed", undefined],
      ["Which color?", "closed", undefined],
    ]);
    expect(momentAt(past, Date.now()).decided).toEqual([]);
  }, 40_000);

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
