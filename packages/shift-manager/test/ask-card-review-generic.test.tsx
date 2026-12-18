// @vitest-environment happy-dom
/**
 * A model's `askUser` review asks for a verdict on work it hands over as the stop's data, with
 * no verdict schema of its own. The card falls back to the free-text question, which draws only
 * the prompt, so the user would answer without seeing the work. The card shows the data beside it.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeLabClient, reviewHold } from "./helpers/ask-hold";

let lab = fakeLabClient(undefined);
vi.mock("../src/lib/lab-data", () => ({ useLab: () => ({ client: lab.client }) }));
vi.mock("@flow-state-dev/react", async (original) => ({ ...(await original<object>()), ...(await import("./helpers/fake-feed")).fakeFeeds([], () => lab.client.sessions.state()) }));
const { AskCard } = await import("../src/components/AskCard");

afterEach(cleanup);

/** A worker's review: the coder's hold with no verdict schema and an ordinary worker flow. */
function workerReview() {
  const hold = reviewHold(true);
  const { resumeSchema: _verdict, ...detail } = hold.detail as unknown as Record<string, unknown>;
  return { ...hold, detail: { ...detail, flowKind: "agent-worker", flowId: "agent-worker" } as unknown as typeof hold.detail };
}

describe("a model's review shows the work it asks about", () => {
  it("draws the stop's data beside the prompt", async () => {
    lab = fakeLabClient({ draft: "The launch moves to Friday." });
    render(<AskCard hold={workerReview()} />);
    const shown = await screen.findByTestId("ask-review-data");
    expect(shown.textContent).toContain("The launch moves to Friday.");
    expect(screen.getByText("Review the run's changes")).toBeTruthy();
  });

  it("control: a review with no data draws no data block", async () => {
    lab = fakeLabClient(undefined);
    render(<AskCard hold={workerReview()} />);
    await screen.findByText("Review the run's changes");
    expect(screen.queryByTestId("ask-review-data")).toBeNull();
  });
});
