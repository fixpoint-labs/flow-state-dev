// FIX-3191 D2: the child that put settings back starts the next child only once the restart parent
// has noted the recovery mark. With no note, it stops instead: an exit 75 then would start a child
// without the mark, which could put settings back a second time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestRecoveryRestart } from "../src/host/server/restart-parent";

let exits: number[];
let sent: unknown[];
let listeners: ((message: unknown) => void)[];

beforeEach(() => {
  vi.useFakeTimers();
  exits = [];
  sent = [];
  listeners = [];
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    exits.push(code ?? 0);
  }) as never);
  vi.spyOn(process, "on").mockImplementation(((event: string, listener: (message: unknown) => void) => {
    if (event === "message") listeners.push(listener);
    return process;
  }) as never);
  process.send = ((message: unknown) => (sent.push(message), true)) as typeof process.send;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete process.send;
});

describe("the recovery start's ask", () => {
  it("exits 75 once the parent notes the mark", () => {
    void requestRecoveryRestart();
    expect(sent).toEqual([{ fsdevDevRecovering: true }]);
    for (const listener of listeners) listener({ fsdevDevRecoveryNoted: true });
    expect(exits).toEqual([75]);
  });

  it("stops with a failure, never exit 75, when the parent never notes the mark", () => {
    void requestRecoveryRestart();
    vi.advanceTimersByTime(60_000);
    expect(exits).toEqual([1]);
  });
});
