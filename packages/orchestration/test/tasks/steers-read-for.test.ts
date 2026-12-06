// FIX-2795; FIX-2899.
/**
 * Which steers a stopped request gives back: the ones its own read took, as
 * the take recorded (`takenFor`). A steer that records no request is never
 * given back, whatever its read's `takenIn` label says, so a stop of one
 * request never gives back a steer another one is answering.
 */
import { describe, expect, it } from "vitest";
import { untakenBy } from "../../src/tasks/steers";

const steer = (id: string, takenIn: string | undefined) => ({
  id,
  message: `steer ${id}`,
  from: "user" as const,
  at: 1,
  ...(takenIn !== undefined ? { takenBy: 1, takenIn } : {}),
});

describe("the steers a stopped request gives back", () => {
  it("are the ones the take recorded for it, whatever the read's name says", () => {
    const took = (id: string, takenIn: string, takenFor: string) => ({ ...steer(id, takenIn), takenFor });
    const task = { attempts: 1, steers: [took("a", "turn-1", "req_1"), took("b", "step:req_1", "req_2")] };
    const back = untakenBy(task as never, "req_1") as typeof task;
    expect(back.steers.map((s) => [s.id, "takenBy" in s ? s.takenBy : undefined, "takenFor" in s])).toEqual([
      ["a", undefined, false],
      ["b", 1, true],
    ]);
  });

  it("never include a steer whose take recorded no request, even one its read's label names", () => {
    // An old record, stored before the take named its request: abandoned, not read off `takenIn`.
    const task = { attempts: 1, steers: [steer("a", "step:req_1"), steer("b", "live:req_1:2:0")] };
    expect(untakenBy(task as never, "req_1")).toBe(task);
  });

  it("leave the task as it was when its read took none", () => {
    const task = { attempts: 1, steers: [steer("b", "step:req_10")] };
    expect(untakenBy(task as never, "req_1")).toBe(task);
  });
});
