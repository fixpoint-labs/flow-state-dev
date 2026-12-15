// @vitest-environment happy-dom
/**
 * A message sent into a running task by its filer or the board shows in the
 * task's dialog as a folded line under who sent it, not as the worker's own
 * words. Orchestration writes such a message as an assistant line led by
 * "Message from …:" for the run, marked with who sent it for a screen; drawn
 * as the worker's prose it read as something the worker said.
 *
 * Why it matters: the dialog is where you read what the worker did. A filer's
 * correction drawn in the worker's own typography is a wall of text nobody
 * sent, as far as the screen says.
 */
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { steerLineLead, steerLineMetadata } from "@flow-state-dev/orchestration/steer-line";
import { Steps } from "../src/components/Steps";
import { linesOf, message } from "./lines";
import { TestProvider } from "./stub-server";

afterEach(cleanup);

const CORRECTION = "Correction: drop the scroll-to-top margin change from this task. Keep this task's scope to the Delegates section only.";

/**
 * A steer as `showTakenSteers` writes it, by the same public pair it writes with: the lead for the run,
 * the marker for the screen. Orchestration's own test proves the emit uses exactly these.
 */
async function steer(id: string, from: "filer" | "board", words: string): Promise<object> {
  return { ...message(id, "r1", "assistant", `${steerLineLead(from)}${words}`), agentName: from, metadata: steerLineMetadata({ from, words }) };
}

/** The task dialog's transcript for `items`. */
function dialog(items: object[]): HTMLElement {
  return render(
    <TestProvider>
      <Steps lines={linesOf(items)} nameOf={(id) => id} empty="" />
    </TestProvider>
  ).container;
}

describe("a message sent into a running task", () => {
  it("is a folded line naming the filer, its words a click away, with no 'Message from' lead", async () => {
    const view = dialog([
      message("a1", "r1", "assistant", "Locating where to add the Delegates section."),
      await steer("s1", "filer", CORRECTION),
      message("a2", "r1", "assistant", "Focusing on the Delegates section only."),
    ]);
    const fold = view.querySelector<HTMLElement>('[data-line="steer"]')!;
    expect(fold).not.toBeNull();
    expect(fold.dataset.from).toBe("filer");
    const toggle = within(fold).getByRole("button");
    expect(toggle.textContent).toContain("From the task's filer");
    // Folded: one line of preview, not the message drawn whole.
    expect(fold.querySelector("[data-entry=assistant]")).toBeNull();
    expect(fold.querySelector("[data-part=preview]")!.textContent).toBe(CORRECTION);
    fireEvent.click(toggle);
    expect(fold.querySelector("[data-entry=assistant]")!.textContent).toBe(CORRECTION);
    expect(view.textContent).not.toContain("Message from");
    // The worker's own lines stay its prose, around the folded one.
    expect([...view.querySelectorAll("[data-entry=assistant]")].map((p) => p.textContent)).toEqual([
      "Locating where to add the Delegates section.",
      expect.stringContaining(CORRECTION),
      "Focusing on the Delegates section only.",
    ]);
  });

  it("names the board for the board's message", async () => {
    const fold = dialog([await steer("s1", "board", "Pause until the review lands.")]).querySelector<HTMLElement>('[data-line="steer"]')!;
    expect(fold.dataset.from).toBe("board");
    expect(within(fold).getByRole("button").textContent).toContain("From the board");
    expect(fold.textContent).not.toContain("Message from");
  });

  // A user's steer is a `user` line with their words alone: it stays your bubble.
  it("leaves a user's steer as their own line", () => {
    const view = dialog([{ ...message("u1", "r1", "user", "Keep it small."), agentName: "user" }]);
    expect(view.querySelector('[data-line="steer"]')).toBeNull();
    expect(view.querySelector("[data-entry=user]")!.textContent).toBe("Keep it small.");
  });
});
