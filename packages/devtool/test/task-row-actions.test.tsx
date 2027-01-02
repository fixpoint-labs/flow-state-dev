/**
 * Changing a task from its row (FIX-1629 BR-9 – BR-15).
 *
 * The row changes a task only through the flow's own actions, dispatched the
 * way the action bar dispatches them. What it has to get right is reading the
 * answer: the dispatch returns a request id and no output, and a refused verb
 * writes nothing, so the tool's `{ ok, error }` lives only on the root trace of
 * the request the row sent. A refusal read as success is the failure these
 * legs exist to catch.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import type { ActionInputSchema } from "@flow-state-dev/client";
import {
  TaskCollectionsView,
  type RowActions,
} from "../src/react/components/workspace/task-collections-view";
import type { Task, TaskStreamItem } from "../src/react/lib/task-collection-state";
import { TaskRowActions } from "../src/react/components/workspace/task-row-actions";

const parked: Task = { id: "task-a", goal: "refund", status: "waiting", feedback: "needs a person" };

function taskItem(task: Task): TaskStreamItem {
  return {
    id: `item_${task.id}`,
    type: "data",
    status: "completed",
    requestId: "req_0",
    itemIndex: 0,
    provenance: { blockName: "board", blockInstanceId: "b:0", phase: "main" },
    ts: 1_000,
    dataType: "task-change",
    value: { collectionId: "issues", taskId: task.id, kind: "review_requested", task },
  } as never as TaskStreamItem;
}

const withTaskId: ActionInputSchema = {
  type: "object",
  fields: { taskId: { type: "string", required: true }, reason: { type: "string", required: false } },
};
const schemas: Record<string, ActionInputSchema> = {
  post: { type: "object", fields: { body: { type: "string", required: true } } },
  answer: {
    type: "object",
    fields: { taskId: { type: "string", required: true }, answer: { type: "string", required: true } },
  },
  dismiss_issues: withTaskId,
};

/** One request as the session's request list reports it: status and recorded result. */
function request(requestId: string, status: string, result?: RowActions["requests"][number]["result"]) {
  return { requestId, status, ...(result === undefined ? {} : { result }) } as RowActions["requests"][number];
}

function Harness(props: Partial<RowActions> & { names?: string[] }) {
  const rowActions: RowActions = {
    names: props.names ?? Object.keys(schemas),
    schemas: props.schemas ?? schemas,
    run: props.run ?? vi.fn(async () => ({ requestId: "req_1" })),
    requests: props.requests ?? [],
  };
  return (
    <TaskCollectionsView
      items={[taskItem(parked)]}
      dispatchRuns={[]}
      truncation="complete"
      onOpenDispatchRun={vi.fn()}
      rowActions={rowActions}
    />
  );
}

function row(): HTMLElement {
  return document.querySelector<HTMLElement>('[data-task-id="task-a"]')!;
}

async function open() {
  await userEvent.click(within(row()).getAllByRole("button")[0]!);
}

describe("the actions a row offers", () => {
  it("BR-9 · lists the flow's actions that take a taskId, and no other", async () => {
    render(<Harness />);
    await open();

    const actions = within(row()).getByRole("group", { name: /actions/i });
    expect(within(actions).getByRole("button", { name: "answer" })).toBeInTheDocument();
    expect(within(actions).getByRole("button", { name: "dismiss_issues" })).toBeInTheDocument();
    expect(within(actions).queryByRole("button", { name: "post" })).toBeNull();
  });

  it("BR-11 · says so, and where to read how, when none qualify", async () => {
    render(<Harness names={["post"]} />);
    await open();

    expect(within(row()).getByText(/no actions that take a task id/i)).toBeInTheDocument();
    const link = within(row()).getByRole("link");
    expect(link.getAttribute("href")).toContain("task-board#changing-tasks-from-outside-a-run");
  });

  it("BR-12 · opens the form with the task's id filled in and locked", async () => {
    render(<Harness />);
    await open();
    await userEvent.click(within(row()).getByRole("button", { name: "dismiss_issues" }));

    const field = row().querySelector<HTMLInputElement>('[data-field="taskId"] input')!;
    expect(field.value).toBe("task-a");
    expect(field.readOnly || field.disabled).toBe(true);
  });
});

describe("running one", () => {
  it("BR-13 · dispatches through the panel's action path with the taskId fixed", async () => {
    const run = vi.fn(async () => ({ requestId: "req_1" }));
    render(<Harness run={run} />);
    await open();
    await userEvent.click(within(row()).getByRole("button", { name: "dismiss_issues" }));
    await userEvent.click(within(row()).getByRole("button", { name: "Add reason" }));
    await userEvent.type(row().querySelector<HTMLTextAreaElement>('[data-field="reason"] textarea')!, "dupe");
    await userEvent.click(within(row()).getByRole("button", { name: /^run$/i }));

    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith("dismiss_issues", { taskId: "task-a", reason: "dupe" });
  });

  async function submitted(requests: RowActions["requests"], dispatch: Awaited<ReturnType<RowActions["run"]>> = { requestId: "req_1" }) {
    const run = vi.fn(async () => dispatch);
    const { rerender } = render(<Harness run={run} />);
    await open();
    await userEvent.click(within(row()).getByRole("button", { name: "dismiss_issues" }));
    await userEvent.click(within(row()).getByRole("button", { name: /^run$/i }));
    rerender(<Harness run={run} requests={requests} />);
    return row().querySelector<HTMLElement>("[data-outcome]");
  }

  it("BR-14 · reports success when the tool answered ok", async () => {
    const outcome = await submitted([request("req_1", "completed", { output: { ok: true } })]);
    expect(outcome?.getAttribute("data-outcome")).toBe("ok");
  });

  it("BR-15 · reports a refusal returned as a value, in the tool's words, never as success", async () => {
    const error = 'terminal_task_write_declined: task "task-a" is cancelled, which is terminal.';
    const outcome = await submitted([
      request("req_1", "completed", { output: { ok: false, error, taskId: "task-a" } }),
    ]);
    expect(outcome?.getAttribute("data-outcome")).toBe("refused");
    expect(outcome?.textContent).toContain(error);
  });

  it("BR-15 · reports a failed request with its error", async () => {
    const outcome = await submitted([
      request("req_1", "failed", { error: { code: "execution_error", message: "board-not-declared: not this session" } }),
    ]);
    expect(outcome?.getAttribute("data-outcome")).toBe("failed");
    expect(outcome?.textContent).toContain("board-not-declared");
  });

  it("shows what the action returned when it answered ok", async () => {
    const outcome = await submitted([request("req_1", "completed", { output: { ok: true, taskId: "task-a" } })]);
    expect(outcome?.getAttribute("data-outcome")).toBe("ok");
    expect(outcome?.textContent).toContain('{"ok":true,"taskId":"task-a"}');
  });

  it("says no result was recorded for a finished request that has none, never done or refused", async () => {
    const outcome = await submitted([request("req_1", "completed")]);
    expect(outcome?.getAttribute("data-outcome")).toBe("unknown");
    expect(outcome?.textContent).toBe("No result recorded for this request.");
  });

  it("says a return value that could not be recorded is unknown", async () => {
    const outcome = await submitted([request("req_1", "completed", { outputNotRecorded: true })]);
    expect(outcome?.getAttribute("data-outcome")).toBe("unknown");
    expect(outcome?.textContent).toBe("Finished, but its return value couldn't be recorded.");
  });

  it("BR-15 · shows a dispatch that threw, and keeps the form filled for a retry", async () => {
    const outcome = await submitted([], { error: "Network down" });
    expect(outcome?.getAttribute("data-outcome")).toBe("failed");
    expect(outcome?.textContent).toContain("Network down");
    expect(row().querySelector<HTMLInputElement>('[data-field="taskId"] input')?.value).toBe("task-a");
  });

  it("does not show the previous run's answer as the answer to the next one", async () => {
    // Run once and see it succeed; run again on the now-settled task. Until the
    // second run's own answer is in, the row must not still say "Done", or a
    // refusal would read as success for as long as the dispatch takes.
    let release: (value: { requestId: string }) => void = () => {};
    const run = vi
      .fn<RowActions["run"]>()
      .mockResolvedValueOnce({ requestId: "req_1" })
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    const answered = [request("req_1", "completed", { output: { ok: true } })];
    const { rerender } = render(<Harness run={run} requests={answered} />);
    await open();
    await userEvent.click(within(row()).getByRole("button", { name: "dismiss_issues" }));
    await userEvent.click(within(row()).getByRole("button", { name: /^run$/i }));
    expect(row().querySelector("[data-outcome]")?.getAttribute("data-outcome")).toBe("ok");

    await userEvent.click(within(row()).getByRole("button", { name: /^run$/i }));
    expect(row().querySelector("[data-outcome]")?.getAttribute("data-outcome")).toBe("pending");

    release({ requestId: "req_2" });
    const refused = { output: { ok: false, error: "terminal_task_write_declined" } };
    rerender(<Harness run={run} requests={[...answered, request("req_2", "completed", refused)]} />);
    await screen.findByText(/Refused: terminal_task_write_declined/);
  });

  it("BR-16 · sends a second submit while the first is in flight, and gives each its own answer", async () => {
    // Two submits on one task may race; the server says which one lost. The
    // row holds no lock of its own, and neither answer hides the other.
    const releases: Array<(value: { requestId: string }) => void> = [];
    const run = vi.fn<RowActions["run"]>(() => new Promise((resolve) => releases.push(resolve)));
    const { rerender } = render(<Harness run={run} />);
    await open();
    await userEvent.click(within(row()).getByRole("button", { name: "dismiss_issues" }));
    await userEvent.click(within(row()).getByRole("button", { name: /^run$/i }));
    await userEvent.click(within(row()).getByRole("button", { name: "answer" }));
    await userEvent.type(row().querySelector<HTMLTextAreaElement>('[data-field="answer"] textarea')!, "yes");
    await userEvent.click(within(row()).getByRole("button", { name: /^run$/i }));
    expect(run).toHaveBeenCalledTimes(2);

    // The later one comes back first; the earlier one is still owed its answer.
    releases[1]!({ requestId: "req_2" });
    releases[0]!({ requestId: "req_1" });
    rerender(
      <Harness
        run={run}
        requests={[
          request("req_1", "completed", { output: { ok: true } }),
          request("req_2", "completed", { output: { ok: false, error: "task is cancelled" } }),
        ]}
      />
    );
    await screen.findByText(/Refused: task is cancelled/);
    const outcomes = [...row().querySelectorAll<HTMLElement>("[data-submission]")].map((line) => [
      line.getAttribute("data-submission"),
      line.querySelector("[data-outcome]")?.getAttribute("data-outcome"),
    ]);
    expect(outcomes).toEqual([
      ["answer", "refused"],
      ["dismiss_issues", "ok"],
    ]);
  });

  it("reads only the request it sent, not an older one on the same session", async () => {
    const outcome = await submitted([
      request("req_old", "completed", { output: { ok: true } }),
      request("req_1", "in_progress"),
    ]);
    expect(outcome?.getAttribute("data-outcome")).toBe("pending");
  });
});

describe("an action that stops being this row's", () => {
  it("drops the picked action's form, and cannot run it with this row's id", async () => {
    // A board's tools can move off this row after it was picked (a board the
    // flow names comes into view). Its form must not stay up and submit this
    // row's task id to another board's ledger.
    const run = vi.fn(async () => ({ requestId: "req_1" }));
    const props = { taskId: "task-a", schemas, run, requests: [] };
    const { rerender } = render(<TaskRowActions {...props} actions={["answer", "dismiss_issues"]} />);
    await userEvent.click(screen.getByRole("button", { name: "dismiss_issues" }));
    expect(document.querySelector('[data-field="taskId"]')).not.toBeNull();

    rerender(<TaskRowActions {...props} actions={["answer"]} />);
    expect(document.querySelector('[data-field="taskId"]')).toBeNull();
    expect(screen.queryByRole("button", { name: /^run$/i })).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });
});

