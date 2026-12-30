// @vitest-environment happy-dom
// FIX-2901.
/**
 * `PullRequestCheckLine` keeps its age current with no new answer: a poller
 * that stopped shows only as a time that keeps growing, then *late*. A line
 * that worked its age out once would read *Checked just now* forever.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { PullRequestCheckLine } from "../src/react/components/PullRequestCheckLine";
import type { ViewedRoutine } from "../src/routines/listed-routine";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const T0 = Date.parse("2026-11-09T10:00:00Z");
const MINUTE = 60_000;

const follow: ViewedRoutine = {
  id: "event:s1",
  name: "github:acme/api#7",
  worker: "eng.follower",
  paused: false,
  trigger: { event: { provider: "github", thread: "github:acme/api#7", screens: [], interest: "" } },
  follow: { taskId: "t1", poll: { everyMinutes: 5, checkedAt: new Date(T0).toISOString() } }
};

describe("PullRequestCheckLine", () => {
  it("ages on its own clock, and reads late past two intervals, from one answer", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let now = T0 + 2 * MINUTE;
    const clock = () => now;
    const { container } = render(createElement(PullRequestCheckLine, { follows: [follow], clock }));
    const line = () => container.querySelector("[data-pull-request-check]")!;
    expect(line().textContent).toBe("Checked 2 min ago · every 5 min");
    now = T0 + 7 * MINUTE;
    act(() => void vi.advanceTimersByTime(15_000));
    expect(line().textContent).toBe("Checked 7 min ago · every 5 min");
    now = T0 + 12 * MINUTE;
    act(() => void vi.advanceTimersByTime(15_000));
    expect(line().getAttribute("data-pull-request-check")).toBe("late");
    expect(line().textContent).toBe("Checked 12 min ago · every 5 min · late");
  });
});
