// @vitest-environment happy-dom
/**
 * A worker's tool steps show in its conversation during its turn:
 * a run of them is one line that stays folded, running or done, until the
 * person opens it, and a step whose result says it failed reads "(failed)" in words,
 * drawn in the lab's red. The lines are React's model's, over real-shaped items.
 */
import { cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { drawLines, linesOf, LinesOf } from "./lines";

afterEach(cleanup);

const read = (id: string, path: string, status: string, output?: unknown) => ({
  id,
  type: "tool_output",
  status,
  requestId: "r1",
  itemIndex: 0,
  ts: 0,
  provenance: { blockName: "worker", blockInstanceId: "worker", phase: "main" },
  toolCall: { callId: `c-${id}`, name: "readProjectSource", arguments: JSON.stringify({ path }) },
  ...(output === undefined ? {} : { output }),
});
const ok = (path: string) => ({ kind: "read", status: "ok", path, content: "x" });

/** The conversation's lines for `items`, drawn. */
function draw(items: object[]): HTMLElement {
  return drawLines(linesOf(items)).container;
}

describe("a worker's steps inline", () => {
  it("keeps a running run folded, with the file in flight in its list", () => {
    const run = draw([read("t1", "docs/a.md", "completed", ok("docs/a.md")), read("t2", "docs/b.md", "in_progress")]).querySelector("details")!;
    expect(run.open).toBe(false);
    expect(run.querySelector("summary")?.textContent).toBe("Read 2 files");
    expect([...run.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["· Read docs/a.md", "· Read docs/b.md…"]);
  });

  it("stays folded once it is done", () => {
    const run = draw([read("t1", "docs/a.md", "completed", ok("docs/a.md")), read("t2", "docs/b.md", "completed", ok("docs/b.md"))]).querySelector("details")!;
    expect(run.open).toBe(false);
    expect(run.querySelector("summary")?.textContent).toBe("Read 2 files");
  });

  it("says a refused read failed, in words and in the lab's red", () => {
    const refused = { kind: "refused", reason: "not-a-member", message: "Not a member." };
    const line = draw([read("t1", "docs/a.md", "completed", refused)]).querySelector("[data-step=tool]")!;
    expect(line.textContent).toBe("Read docs/a.md (failed)");
    expect(line.className).toContain("text-destructive");
  });

  it("leaves a run as the person set it while calls start and end", () => {
    const [a, b] = [read("t1", "docs/a.md", "completed", ok("docs/a.md")), read("t2", "docs/b.md", "completed", ok("docs/b.md"))];
    const view = drawLines(linesOf([a, b]));
    const run = () => view.container.querySelector("details")!;
    const running = [a, b, read("t3", "docs/c.md", "in_progress")];
    const done = [a, b, read("t3", "docs/c.md", "completed", ok("docs/c.md"))];
    for (const open of [false, true, false]) {
      run().open = open;
      fireEvent(run(), new Event("toggle"));
      for (const items of [running, done, running]) {
        view.rerender(<LinesOf lines={linesOf(items)} />);
        expect(run().open).toBe(open);
      }
    }
  });

  it("keeps a run the person opened by hand open while its state holds", () => {
    const done = [read("t1", "docs/a.md", "completed", ok("docs/a.md")), read("t2", "docs/b.md", "completed", ok("docs/b.md"))];
    const view = drawLines(linesOf(done));
    const run = view.container.querySelector("details")!;
    run.open = true;
    fireEvent(run, new Event("toggle"));
    // A new object with the same state, as each feed tick hands one.
    view.rerender(<LinesOf lines={linesOf(done)} />);
    expect(view.container.querySelector("details")!.open).toBe(true);
  });
});
