// @vitest-environment happy-dom
/**
 * What a viewer has seen (`lib/unread`) and cleared (`lib/cleared`), kept in this browser. Two tabs share the
 * store: a mark made in one must outlive a mark made in the other, or read lines count as new again and a
 * cleared failure comes back.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCleared } from "../src/lib/cleared";
import { useSeen } from "../src/lib/unread";

const SEEN = "workstation.seenUpTo";
const CLEARED = "workstation.cleared";
const stored = (key: string) => JSON.parse(window.localStorage.getItem(key) ?? "null") as unknown;

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("what a viewer has seen", () => {
  it("keeps the marks another tab made since this one opened", () => {
    const [one, two] = [renderHook(() => useSeen()), renderHook(() => useSeen())];
    act(() => one.result.current[1]("a", 1));
    act(() => two.result.current[1]("b", 2));
    expect(stored(SEEN)).toEqual({ a: 1, b: 2 });
  });

  it("starts empty from a stored value that is no record", () => {
    window.localStorage.setItem(SEEN, "null");
    const { result } = renderHook(() => useSeen());
    act(() => result.current[1]("a", 1));
    expect(result.current[0]).toEqual({ a: 1 });
  });

  it("holds every mark while the browser blocks its storage, and saves them with the first it takes", () => {
    const blocked = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new Error("blocked");
    });
    const { result } = renderHook(() => useSeen());
    act(() => result.current[1]("a", 1));
    act(() => result.current[1]("b", 2));
    expect(result.current[0]).toEqual({ a: 1, b: 2 });
    blocked.mockRestore();
    act(() => result.current[1]("c", 3));
    expect(stored(SEEN)).toEqual({ a: 1, b: 2, c: 3 });
  });

  it("keeps a mark a full store refused over the older one it still holds", () => {
    window.localStorage.setItem(SEEN, JSON.stringify({ a: 1 }));
    const { result } = renderHook(() => useSeen());
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    act(() => result.current[1]("a", 5));
    act(() => result.current[1]("b", 2));
    expect(result.current[0]).toEqual({ a: 5, b: 2 });
    full.mockRestore();
    act(() => result.current[1]("c", 3));
    expect(stored(SEEN)).toEqual({ a: 5, b: 2, c: 3 });
  });
});

describe("the failed tasks a viewer cleared", () => {
  it("keep the marks another tab made since this one opened, on this conversation or another", () => {
    const [one, two, other] = [renderHook(() => useCleared("s")), renderHook(() => useCleared("s")), renderHook(() => useCleared("t"))];
    act(() => one.result.current[1](["x@1"]));
    act(() => two.result.current[1](["y@1"]));
    act(() => other.result.current[1](["z@1"]));
    expect(stored(CLEARED)).toEqual({ s: ["x@1", "y@1"], t: ["z@1"] });
  });

  it("start empty from a stored value that is no record", () => {
    window.localStorage.setItem(CLEARED, "null");
    const { result } = renderHook(() => useCleared("s"));
    expect([...result.current[0]]).toEqual([]);
  });
});
