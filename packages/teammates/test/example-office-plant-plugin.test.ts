/** The `office-plant` plugin in the real Teammates host: what is packed, and what its rules make of Teammates' own inbox. Its screens: `example-office-plant-ui.test.tsx`. */
import { afterEach, describe, expect, it } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import { doneIn, failedOf, finishedOf, type Inbox, lineOf, lookOf, MOST_FLOWERS, MOST_LEAVES, questionsOf, SPROUT, summaryOf, underWayOf, whyOf } from "../../../plugins/office-plant/ui/rules";
import { type Pose, poseOf, shapesOf, step } from "../../../plugins/office-plant/ui/pose";
import { closePlugins, openPlugin, packExample } from "./example-plugin-host";

const SLUG = "office-plant";
const NOON = new Date(2026, 5, 10, 12).getTime();
const HOUR = 3_600_000;
const taskOf = (over: Partial<Inbox["tasks"][number]>): Inbox["tasks"][number] => ({ id: "t", boardRef: "b", ownerSessionId: "s", title: "Write it", assignee: "teammates.writer", owner: "@teammates.chief-of-staff", status: "waiting", error: null, deps: [], startedAt: null, updatedAt: null, completedAt: null, holds: [], ...over });
const waiting = (count: number, since = NOON) => Array.from({ length: count }, () => ({ since }));

afterEach(closePlugins);

describe("office-plant plugin", () => {
  it("is packed as committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
  });

  it("adds a sidebar row and a sheet that build, and reads a view Teammates has", async () => {
    const app = await openPlugin(SLUG);
    for (const [slot, key] of [["sectionItems", "workers/office-plant"], ["sheets", "office-plant/main"]] as const) {
      const fill = (await app.fills(slot)).find((one) => one.key === key);
      expect(fill).toBeDefined();
      expect(fill!.error).toBeUndefined();
    }
    const inbox = (await app.client().view(viewRef("workforce-roster", "inbox"), { done: true } as never)).value;
    expect(inbox).toEqual({ items: [], tasks: [] });
  });
});

describe("what the plant looks like", () => {
  it("curls one leaf for each question, and never more than it has", () => {
    expect([0, 1, 2, 3].map((count) => lookOf(waiting(count), 12, 0).curled)).toEqual([0, 1, 2, 3]);
    const sprout = lookOf(waiting(20), 0, 0);
    expect(sprout).toMatchObject({ leaves: SPROUT, curled: SPROUT, questions: 20 });
    expect(lineOf(sprout)).toBe("20 questions wait");
  });

  it("only grows as more tasks finish, up to a full plant", () => {
    const leaves = Array.from({ length: 400 }, (_, finished) => lookOf([], finished, 0).leaves);
    expect(leaves[0]).toBe(SPROUT);
    expect(leaves[1]).toBe(SPROUT + 1);
    expect(leaves.every((count, i) => i === 0 || count >= leaves[i - 1]!)).toBe(true);
    expect(leaves.at(-1)).toBe(MOST_LEAVES);
    expect(lookOf([], 40, 12).flowers).toBe(MOST_FLOWERS);
    // Every one of them can be seen: no two flowers sit on each other.
    const { flowers } = shapesOf(poseOf(lookOf([], 40, 12)));
    expect(flowers).toHaveLength(MOST_FLOWERS);
    for (const a of flowers) for (const b of flowers) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(6);
    expect(shapesOf(poseOf(lookOf(waiting(1), 40, 12))).flowers).toHaveLength(0);
  });

  it("counts done tasks only, and today from midnight here", () => {
    const task = (status: string, completedAt: number | null) => taskOf({ status, completedAt });
    const midnight = new Date(NOON).setHours(0, 0, 0, 0);
    const inbox: Inbox = { items: [], tasks: [task("done", midnight), task("done", midnight - 1), task("done", null), task("cancelled", NOON), task("failed", NOON), task("running", null)] };
    expect(finishedOf(inbox, NOON)).toEqual({ finished: 3, today: 1 });
    // The flower is gone the next day with nothing new read.
    expect(finishedOf(inbox, NOON + 24 * HOUR).today).toBe(0);
  });

  it("says why, in the words that fit the count", () => {
    expect(whyOf(lookOf(waiting(1, NOON - 3 * HOUR), 5, 0), NOON)).toEqual({ title: "1 question waits on you", reason: "It has waited 3 hours. The plant droops until it’s answered." });
    expect(whyOf(lookOf([{ since: NOON }, { since: NOON - 72 * HOUR }], 5, 0), NOON).reason).toContain("The oldest has waited 3 days.");
    expect(whyOf(lookOf([], 0, 0), NOON).title).toBe("Nothing finished yet");
    expect(whyOf(lookOf([], 14, 2), NOON).reason).toBe("Nothing waits on you. 14 tasks finished, 2 of them today.");
    expect(whyOf(lookOf([], 1, 1), NOON).reason).toBe("Nothing waits on you. 1 task finished, today.");
  });

  it("bends lower with each of the first three questions, and settles where it should", () => {
    const top = (pose: Pose) => Number(/ (-?[\d.]+)$/.exec(shapesOf(pose).stem)![1]);
    const poses = [0, 1, 2, 3].map((count) => poseOf(lookOf(waiting(count), 12, 0)));
    const heights = poses.map(top);
    expect(heights.every((y, i) => i === 0 || y > heights[i - 1]! + 3)).toBe(true);

    // Whatever is on screen when things change again, the plant goes on from there.
    const [at, speed] = [[...poses[3]!], poses[3]!.map(() => 0)];
    let steps = 0;
    while (step(at, speed, poses[0]!, 1 / 120) && steps < 1_000) steps += 1;
    expect(steps).toBeLessThan(240);
    at.forEach((value, i) => expect(value).toBeCloseTo(poses[0]![i]!, 1));
  });
});

describe("the day", () => {
  const start = new Date(NOON).setHours(0, 0, 0, 0);
  const at = (id: string, completedAt: number | null, over = {}) => taskOf({ id, title: id, status: "done", completedAt, ...over });
  const ids = (tasks: readonly { title: string }[]) => tasks.map((one) => one.title);

  it("puts each finished task in its own day, newest first", () => {
    const inbox: Inbox = { items: [], tasks: [at("first", start), at("late", start - 1), at("new", NOON), at("old", start - 6 * 24 * HOUR), at("older", start - 6 * 24 * HOUR - 1), at("undated", null), at("off", NOON, { status: "cancelled" })] };
    expect(ids(doneIn(inbox, "today", NOON))).toEqual(["new", "first"]);
    expect(ids(doneIn(inbox, "yesterday", NOON))).toEqual(["late"]);
    expect(ids(doneIn(inbox, "week", NOON))).toEqual(["new", "first", "late", "old"]);
  });

  it("lists what failed this week and leaves out what was tried again", () => {
    const inbox: Inbox = { items: [], tasks: [at("broke", null, { status: "failed", updatedAt: NOON, error: "\n Timed out \n at x" }), at("again", null, { status: "running", updatedAt: NOON, error: "Timed out" }), at("long ago", NOON - 30 * 24 * HOUR, { status: "failed" })] };
    expect(failedOf(inbox, NOON)).toMatchObject([{ title: "broke", error: "Timed out" }]);
  });

  it("lists what is under way, the longest first, without what waits on you", () => {
    const open = (id: string, status: string, startedAt: number | null, over = {}) => taskOf({ id, title: id, status, startedAt, ...over });
    const inbox: Inbox = { items: [], tasks: [open("next", "queued", null), open("new", "running", NOON), open("old", "running", NOON - HOUR), open("asks", "waiting", NOON - HOUR, { holds: [{ id: "h", ask: {} }] }), open("over", "done", NOON)] };
    expect(ids(underWayOf(inbox))).toEqual(["old", "new", "next"]);
  });

  it("keeps one task on one line of the copied update, and says when nothing was finished", () => {
    const [done] = doneIn({ items: [], tasks: [at("Tidy\nthe  notes", NOON)] }, "today", NOON);
    expect(summaryOf({ period: "today", done: [done!], failed: [], working: [], questions: [] }, () => null)).toBe("**Finished, today**\n- Tidy the notes");
    expect(summaryOf({ period: "week", done: [], failed: [], working: [], questions: [] }, () => null)).toBe("**Finished, last 7 days**\nNothing.");
  });
});

describe("the questions", () => {
  const source = { kind: "task" as const, flowId: "agent", sessionId: "s", action: "updateTask_tasks", taskId: "t" };
  const stop = { kind: "suspension" as const, flowId: "agent", sessionId: "s", requestId: "r", suspensionId: "p" };
  const hold = (id: string, kind: string, over: object = {}) => ({ id, source, ask: { kind, prompt: `${id}?` }, openedAt: NOON, answerable: true, ...over });
  const about = { board: "b", taskId: "t", title: "Write it", assignee: "teammates.writer" };
  const read = (holds: ReturnType<typeof hold>[], rules: Inbox["tasks"][number]["holds"] = [], task: typeof about | null = about) =>
    questionsOf({ items: [{ task, holds }], tasks: [taskOf({ holds: rules })] });

  it("counts three questions on one task as three, oldest first", () => {
    const three = read([hold("b", "question"), hold("a", "question", { openedAt: NOON - 1 }), hold("c", "question")]);
    expect(three.map((one) => one.id)).toEqual(["a", "b", "c"]);
    expect(three.every((one) => one.how === "words" && one.from === "teammates.writer" && one.holder === "teammates.chief-of-staff")).toBe(true);
  });

  it("counts the unfinished tasks behind a question, straight or through another, on its own board", () => {
    const holds = [hold("a", "question")];
    const tasks = [taskOf({}), taskOf({ id: "next", deps: ["t"] }), taskOf({ id: "then", deps: ["next"] }), taskOf({ id: "off", deps: ["t"], status: "cancelled" }), taskOf({ id: "else", boardRef: "c", deps: ["t"] }), taskOf({ id: "free" })];
    expect(questionsOf({ items: [{ task: about, holds }], tasks })[0]!.behind).toBe(2);
    expect(read(holds)[0]!.behind).toBe(0);
  });

  it("knows when a No ends the task, and says so when it can't know", () => {
    const own = (onReject?: string) => read([hold("a", "approval")], [{ id: "a", ask: onReject === undefined ? {} : { onReject } }])[0]!.no;
    expect(own("continue")).toBe("goes on");
    expect(own("cancel")).toBe("ends");
    expect(own()).toBe("ends");
    expect(read([hold("a", "approval", { source: stop })])[0]!.no).toBe("may end");
    expect(read([hold("a", "approval", { source: stop })], [], null)[0]!.no).toBe("goes on");
  });

  it("leaves to its conversation what words can't answer", () => {
    const how = (kind: string, over: object = {}) => read([hold("a", kind, { source: stop, ...over })])[0]!.how;
    expect(how("input", { detail: { shape: "question" } })).toBe("words");
    expect(how("input", { detail: { shape: "form" } })).toBe("elsewhere");
    expect(how("input")).toBe("elsewhere");
    expect(how("review")).toBe("elsewhere");
    expect(how("approval", { answerable: false })).toBe("elsewhere");
    expect(how("approval", { source: { ...stop, flowId: null } })).toBe("elsewhere");
  });
});
