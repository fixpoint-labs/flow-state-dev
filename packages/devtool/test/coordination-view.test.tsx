/**
 * The Coordination tab as a person uses it (FIX-3474): what is open, what a
 * filter leaves, and where its links lead.
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CoordinationLog } from "../src/react/components/workspace/coordination-view";
import { buildCoordination, type CoordinationInput } from "../src/react/lib/coordination";
import type { TaskStreamItem } from "../src/react/lib/task-collection-state";

const ME = "sess_lead";
type Req = CoordinationInput["requests"][number];
const data = (dataType: string, value: unknown) => ({ id: dataType, type: "data", dataType, value, ts: 1 }) as unknown as TaskStreamItem;
const request = (id: string, startedAt: number, items: TaskStreamItem[], over: Partial<Req> = {}): Req => ({
  id, action: "respond", status: "completed", startedAt, endedAt: startedAt + 5, source: "http", metadata: {}, items, ...over,
});
const stamp = (sessionId: string, requestId: string, taskId?: string) => ({
  source: taskId === undefined ? "internal" : "task",
  metadata: { dispatch: { type: "internal", action: "x", from: { block: "b", lineageId: "l", sessionId, requestId }, ...(taskId === undefined ? {} : { taskId }) } },
});

/** r1 hands five tasks to coder (the last fails) and tells ghost, who doesn't exist. r2 is t0's result. r3 only talks to otto. */
function setup(problems: string[] = []) {
  const ids = ["t0", "t1", "t2", "t3", "t4"];
  const coordination = buildCoordination({
    sessionId: ME,
    requests: [
      request("r1", 10, [
        ...ids.map((taskId) => data("workforce:task", { taskId, title: `Do ${taskId}`, assignee: "coder" })),
        data("workforce:sent", { to: "ghost", text: "Hello?", refused: "No worker is called ghost." }),
      ]),
      request("r2", 30, [data("workforce:result", { taskId: "t0", from: "coder", title: "t0", text: "t0 is done", ending: "completed" })], { action: "onTaskSettled", ...stamp("dsx_t0", "c_t0") }),
      request("r3", 40, [data("workforce:sent", { to: "otto", text: "Morning", messageId: "m1" })]),
    ],
    children: ids.map((taskId, at) => ({
      session: { id: `dsx_${taskId}`, parentSessionId: ME, createdAt: 1, updatedAt: 1, flowId: "tasker-b" },
      requests: [request(`c_${taskId}`, 11 + at, [], { ...stamp(ME, "r1", taskId), status: taskId === "t4" ? "failed" : "completed" })],
    })),
    childrenComplete: true,
    messages: null,
  });
  const onOpenSession = vi.fn();
  const view = render(
    <CoordinationLog coordination={coordination} problems={problems} readAt={0} isLoading={false} onRefresh={vi.fn()} onOpenSession={onOpenSession} />,
  );
  const lines = () => [...view.container.querySelectorAll("[data-event]")].map((line) => line.querySelector(".font-semibold")!.textContent);
  const band = (number: number) => screen.getByRole("button", { name: new RegExp(`^Request ${number},`) });
  const side = () => within(screen.getByRole("complementary", { name: "Coordination detail" }));
  return { onOpenSession, lines, band, side };
}

describe("the Coordination log", () => {
  it("opens the newest request, and another on a click, in the order things happened", () => {
    const { lines, band } = setup();
    expect(lines()).toEqual(["Told otto"]);
    fireEvent.click(band(1));
    // Four alike share a line. The failed one keeps its own.
    expect(lines()).toEqual(["Told ghost", "4 hand-overs to coder", "Handed to coder", "Told otto"]);
    fireEvent.click(band(3));
    expect(lines()).not.toContain("Told otto");
  });

  it("opens a session under the flow instance that owns it", () => {
    const { band, side, onOpenSession } = setup();
    fireEvent.click(band(1));
    fireEvent.click(screen.getByRole("button", { name: /4 hand-overs to coder/ }));
    fireEvent.click(screen.getByRole("button", { name: /Do t2/ }));
    fireEvent.click(side().getByRole("button", { name: "Open session" }));
    expect(onOpenSession).toHaveBeenCalledWith({ id: "dsx_t2", flowId: "tasker-b" });
  });

  it("follows a hand-over to the request its result came back in, and that request back to where it began", () => {
    const { band, side } = setup();
    fireEvent.click(band(1));
    fireEvent.click(screen.getByRole("button", { name: /4 hand-overs to coder/ }));
    fireEvent.click(screen.getAllByRole("button", { name: /Do t0/ }).at(-1)!);
    fireEvent.click(side().getByRole("button", { name: "in #2" }));
    expect(band(2)).toHaveAttribute("aria-expanded", "true");
    expect(band(2)).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "#1" }));
    expect(band(1)).toHaveFocus();
  });

  it("leaves only what failed or is still out under that filter, and says why it was refused", () => {
    const { lines, side } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Problems and still out" }));
    expect(lines()).toEqual(["Told ghost", "Handed to coder"]);
    fireEvent.click(screen.getByRole("button", { name: /Told ghost/ }));
    expect(side().getByText("No worker is called ghost.")).toBeInTheDocument();
  });

  it("shows only the requests a picked worker had a part in", () => {
    const { side } = setup();
    fireEvent.click(side().getByRole("button", { name: "otto" }));
    expect(screen.getAllByRole("button", { name: /^Request \d/ }).map((button) => button.getAttribute("aria-label"))).toEqual(["Request 3, respond"]);
  });

  it("says what couldn't be read", () => {
    setup(["The message log couldn't be read."]);
    expect(screen.getByRole("alert")).toHaveTextContent("The message log couldn't be read.");
  });
});
