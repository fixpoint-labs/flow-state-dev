// @vitest-environment happy-dom
// FIX-3019.
/**
 * A task's popup shows its own work, and its report once. A run session can
 * hold several tasks (a follow-up runs in the session of the task it follows)
 * and several attempts of one, so the popup reads the items of the task's own
 * requests (the coding board's `requests`), never the whole session and never
 * by matching text. A round ends at its review stop, not at its request: a
 * revise goes on in the same request. The latest round's report is the Result
 * on top; each earlier round is one line that unfolds to its report; each
 * earlier task of the run is one line that opens that task's popup.
 *
 * Red states this guards: the popup reading every item of the run session
 * (the follow-up's popup draws the root task's rounds, and the root's draws the
 * follow-up's answer); rounds split at the request (the revise round's report
 * shows twice); the Result drawn below the steps.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { OutputItem } from "@flow-state-dev/core/items";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PopupView, type Popup } from "../src/components/Popups";
import { lookOf } from "../src/lib/looks";
import { ownItems, taskRounds } from "../src/lib/task-rounds";
import { codingTask, stubServer, TestProvider } from "./stub-server";

afterEach(cleanup);

const ROUND_ONE = "## What changed\nRound one renamed the flag.";
const ROUND_TWO = "## What changed\nRound two kept the old flag working.";
const FOLLOW_UP = "## What changed\nThe follow-up documented the flag.";

let written = 0;
/** An item as the host writes it, in request `requestId`, ordered by when it was written. */
const item = (id: string, requestId: string, body: Record<string, unknown>) => ({ id, requestId, status: "completed", itemIndex: 0, ts: 1_000 + ++written, ...body });
const said = (id: string, requestId: string, text: string) => item(id, requestId, { type: "message", role: "assistant", content: [{ type: "output_text", text }] });
const tool = (id: string, requestId: string) => item(id, requestId, { type: "tool_output", toolCall: { name: "edit", arguments: JSON.stringify({ path: "/work/flags.ts" }) } });
const stop = (id: string, requestId: string, answer: string) => item(id, requestId, { type: "suspension", suspensionId: id, kind: "review", data: { branch: "b", commits: 1, subjects: ["fix"], checks: null, answer } });

/** One run session: the root task's earlier attempt, its two rounds in one request, then the follow-up's request. */
const SESSION = [
  said("a0", "q_a0", "The first attempt ran out of time."),
  tool("e1", "q_a"),
  said("m1", "q_a", ROUND_ONE),
  stop("s1", "q_a", ROUND_ONE),
  said("rv", "q_a", "Revising: keep the old flag."),
  tool("e2", "q_a"),
  said("m2", "q_a", ROUND_TWO),
  stop("s2", "q_a", ROUND_TWO),
  tool("e3", "q_b"),
  said("m3", "q_b", FOLLOW_UP),
];

const run = (requestId: string) => ({ sessionId: "run_s", requestId, attempt: 1, startedAt: 1 });
const ROOT = codingTask({ id: "task_a", title: "Rename the flag", assignee: "coder", status: "done", run: run("q_a"), requests: ["q_a0", "q_a"], detail: { answer: ROUND_TWO, answerCut: false } });
const FOLLOW = codingTask({ id: "task_b", title: "Document the flag", assignee: "coder", status: "done", run: run("q_b"), requests: ["q_b"], detail: { answer: FOLLOW_UP, answerCut: false } });

function openTask(taskId: string, tasks: CodingBoardTask[] = [ROOT, FOLLOW], session: unknown[] = SESSION) {
  const onOpen = vi.fn<(next: Popup) => void>();
  const server = stubServer({ board: { wks: tasks }, items: { run_s: session } });
  render(
    <TestProvider client={server.client}>
      <PopupView popup={{ kind: "task", sessionId: "wks", taskId }} nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={(id) => id === "coder"} onClose={() => {}} onOpen={onOpen} />
    </TestProvider>,
  );
  return { popup: screen.getByRole("dialog"), onOpen };
}

const count = (root: HTMLElement, text: string) => root.textContent!.split(text).length - 1;
/** Opens every earlier round's line, so what they hold is counted too. */
const unfoldRounds = (root: HTMLElement) => {
  for (const button of within(root).queryAllByRole("button", { name: /^Round \d+ report$/ })) fireEvent.click(button);
};

describe("a task's popup reads its own requests", () => {
  it("draws the root task's attempts and rounds, never the follow-up's work", async () => {
    const { popup } = openTask("task_a");
    await within(popup).findByText("The first attempt ran out of time.");
    await within(popup).findByRole("region", { name: "Result" });
    expect(popup.textContent).not.toContain("documented the flag");
    expect(popup.querySelector("[data-earlier-task]")).toBeNull();
  });

  it("draws a follow-up's own work, with the task before it as one line that opens that task's popup", async () => {
    const { popup, onOpen } = openTask("task_b");
    const result = await within(popup).findByRole("region", { name: "Result" });
    await waitFor(() => expect(popup.querySelector("[data-earlier-task]")?.textContent).toBe("Earlier in this run: Rename the flag"));
    expect(count(popup, "The follow-up documented the flag.")).toBe(1);
    expect(result.textContent).toContain("The follow-up documented the flag.");
    // None of the root task's work: no attempt, no round, no answer.
    for (const text of ["first attempt", "Round one", "Round two", "Round 1 report"]) expect(popup.textContent).not.toContain(text);
    fireEvent.click(within(popup.querySelector<HTMLElement>("[data-earlier-task]")!).getByRole("button"));
    expect(onOpen).toHaveBeenCalledWith({ kind: "task", sessionId: "wks", taskId: "task_a" });
  });
});

describe("a run that used a sub-agent", () => {
  it("draws the run's steps, with the sub-agent's marker among them", async () => {
    // As a Claude Code run writes it: a container that names no component, then the sub-agent's own steps, owned by it.
    const agent = "q_c:agent:subagent:t1";
    const session = [
      said("c1", "q_c", "Looking around first."),
      item("c2", "q_c", { type: "container", blockName: "Explore", label: "Sub-agent: Explore", provenance: { blockName: "Explore", blockInstanceId: agent, phase: "main" } }),
      { ...tool("c3", "q_c"), ownedBy: agent },
      said("c4", "q_c", "The sub-agent is back."),
    ];
    const task = codingTask({ id: "task_c", title: "Look around", assignee: "coder", status: "done", run: run("q_c"), requests: ["q_c"] });
    const { popup } = openTask("task_c", [task], session);
    await within(popup).findByText("Looking around first.");
    await within(popup).findByText("The sub-agent is back.");
  });
});

describe("a task's rounds", () => {
  it("puts the latest round's report on top, once, and each earlier round on one line that unfolds to its report", async () => {
    const { popup } = openTask("task_a");
    const result = await within(popup).findByRole("region", { name: "Result" });
    const round = await within(popup).findByRole("region", { name: "Round 1 report" });
    // Result first, then the steps, the round line among them after its round's work.
    expect(result.compareDocumentPosition(round) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(round.compareDocumentPosition(within(popup).getByText("Revising: keep the old flag.")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(count(popup, "Round one renamed the flag.")).toBe(0);
    unfoldRounds(popup);
    expect(round.textContent).toContain("Round one renamed the flag.");
    expect(count(popup, "Round one renamed the flag.")).toBe(1);
    // Nothing repeats the top report, rounds unfolded.
    expect(count(popup, "Round two kept the old flag working.")).toBe(1);
  });

  it("splits rounds at review stops, not at requests: two stops in one request are two rounds", () => {
    const own = ownItems(SESSION as unknown as OutputItem[], ["q_a"]);
    const { items, earlier } = taskRounds(own, "result", ROUND_TWO);
    expect(earlier.map((r) => [r.n, r.stop, r.review.answer])).toEqual([[1, "s1", ROUND_ONE]]);
    // Each round's report is left for its place: round 1's for its line, round 2's for the Result.
    expect(items.map((i) => i.id)).toEqual(["e1", "s1", "rv", "e2", "s2"]);
  });

  it("control: a running round keeps its last message among the steps, and a message with steps after it is a step", () => {
    const own = ownItems(SESSION as unknown as OutputItem[], ["q_b"]);
    expect(taskRounds(own, null).items.map((i) => i.id)).toEqual(["e3", "m3"]);
    const mid = [said("x1", "q_c", "Looking first."), tool("x2", "q_c")] as unknown as OutputItem[];
    expect(taskRounds(mid, "result", "Looking first.").items.map((i) => i.id)).toEqual(["x1", "x2"]);
  });

  it("keeps an ended task's last message among the steps when its stored answer is something else", () => {
    // A worker's output can differ from its last message ("Done, see the summary" over a structured output):
    // the Result shows the output, so the message stays in the steps rather than vanish from the popup.
    const own = [said("y1", "q_d", "Done, see the summary.")] as unknown as OutputItem[];
    expect(taskRounds(own, "result", "## Summary\nThree pull requests are ready.").items.map((i) => i.id)).toEqual(["y1"]);
    expect(taskRounds(own, "result", "Done, see the summary.").items).toEqual([]);
    // A short answer that only starts the message is not the message: the rest would vanish.
    const longer = [said("y2", "q_d", "Done. I couldn't run the migration tests, so they still need a run.")] as unknown as OutputItem[];
    expect(taskRounds(longer, "result", "Done.").items.map((i) => i.id)).toEqual(["y2"]);
  });
});

describe("a keyed item written again by a later task", () => {
  // A keyed item keeps its first place in the session while its request moves to the latest writer
  // (the registry's `groupItemsByRequest` note): it is the later task's, and drawn once, there.
  it("belongs to the task whose request wrote it last", () => {
    const rewritten = { ...said("plan", "q_b", "The plan, as the follow-up left it."), ts: 1 } as unknown as OutputItem;
    const session = [rewritten, ...(SESSION as unknown as OutputItem[])];
    expect(ownItems(session, ["q_a0", "q_a"]).some((i) => i.id === "plan")).toBe(false);
    expect(ownItems(session, ["q_b"]).filter((i) => i.id === "plan")).toHaveLength(1);
  });
});
