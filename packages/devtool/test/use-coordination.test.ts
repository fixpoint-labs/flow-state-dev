/**
 * The Coordination tab's reads (FIX-3474).
 *
 * What goes wrong here is silent: a list cut at one page, a session that
 * couldn't be read, or another session's answer all draw a plausible log. So
 * each test asserts what the tab says it holds, not only what it asked for.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sessions = { children: vi.fn(), requests: vi.fn() };
const resources = { getResourceManifest: vi.fn(), listCollectionResources: vi.fn() };
const devToolState = { client: { sessions, resources }, workspaceToken: 0 };

vi.mock("../src/react/context/devtool-context", () => ({ useDevTool: () => devToolState }));

import { useCoordination } from "../src/react/hooks/use-coordination";

const started = (id: string) => ({ id, parentSessionId: "s1", createdAt: 1, updatedAt: 1 });
const summary = (id: string) => ({ id, actionName: "work", status: "completed", createdAtMs: 1, startedAtMs: 1, completedAtMs: 2 });
const log = (read: boolean) => ({ flowKind: "f", resources: [{ ref: "messages", kind: "collection", pattern: "workforce/messages/*", client: { state: { read } } }] });
const entry = { id: "m1", from: "lead", to: "otto", text: "hi", fromSession: "s1", toSession: "s2", status: "delivered", at: 1 };

/** Children of `s1`, served `size` to a page. */
function serveChildren(count: number, size: number) {
  const all = Array.from({ length: count }, (_, at) => started(`c${at}`));
  sessions.children.mockImplementation(async (_id: string, options?: { offset?: number }) => all.slice(options?.offset ?? 0, (options?.offset ?? 0) + size));
}
const mount = (sessionId = "s1") =>
  renderHook(({ id, requests }) => useCoordination(id, { requests, runs: null }), { initialProps: { id: sessionId, requests: "" } });

beforeEach(() => {
  sessions.children.mockReset().mockResolvedValue([]);
  sessions.requests.mockReset().mockImplementation(async (id: string) => [summary(`r-${id}`)]);
  resources.getResourceManifest.mockReset().mockResolvedValue({ flowKind: "f", resources: [] });
  resources.listCollectionResources.mockReset().mockResolvedValue({ items: [{ clientData: entry }] });
});

describe("useCoordination", () => {
  it("reads every started session past the first page, and each one's requests", async () => {
    serveChildren(60, 25);
    const { result } = mount();
    await waitFor(() => expect(result.current.reads?.children).toHaveLength(60));
    expect(result.current.reads).toMatchObject({ childrenComplete: true, problems: [] });
    expect(result.current.reads!.children.every((child) => child.requests?.[0]?.id === `r-${child.session.id}`)).toBe(true);
    // A host may cap the page below any size chosen here, and refuses one over its cap.
    for (const [, options] of sessions.children.mock.calls) expect(options ?? {}).not.toHaveProperty("limit");
  });

  it("keeps a session whose requests couldn't be read, and says how many there were", async () => {
    serveChildren(3, 25);
    sessions.requests.mockImplementation(async (id: string) => {
      if (id === "c1") throw new Error("boom");
      return [summary(id)];
    });
    const { result } = mount();
    await waitFor(() => expect(result.current.reads).not.toBeNull());
    expect(result.current.reads!.childrenComplete).toBe(false);
    expect(result.current.reads!.children.map((child) => child.requests === null)).toEqual([false, true, false]);
    expect(result.current.reads!.problems).toEqual([expect.stringMatching(/1 of the 3 sessions.*boom/)]);
  });

  it("says a list cut short by a failed page is cut short", async () => {
    sessions.children.mockImplementation(async (_id: string, options?: { offset?: number }) => {
      if (options?.offset !== undefined) throw new Error("gone");
      return [started("c0")];
    });
    const { result } = mount();
    await waitFor(() => expect(result.current.reads).not.toBeNull());
    expect(result.current.reads).toMatchObject({ childrenComplete: false, problems: [expect.stringContaining("Only the newest 1 ")] });
  });

  it("reads the message log only where the flow lets a browser read it", async () => {
    resources.getResourceManifest.mockResolvedValue(log(false));
    const hidden = mount();
    await waitFor(() => expect(hidden.result.current.reads).not.toBeNull());
    expect(hidden.result.current.reads!.messages).toBeNull();
    expect(resources.listCollectionResources).not.toHaveBeenCalled();
    hidden.unmount();

    resources.getResourceManifest.mockResolvedValue(log(true));
    const open = mount();
    await waitFor(() => expect(open.result.current.reads?.messages?.map((message) => message.id)).toEqual(["m1"]));
  });

  it("names a message log that failed to read, rather than showing no messages", async () => {
    resources.getResourceManifest.mockResolvedValue(log(true));
    resources.listCollectionResources.mockRejectedValue(new Error("nope"));
    const { result } = mount();
    await waitFor(() => expect(result.current.reads).not.toBeNull());
    expect(result.current.reads).toMatchObject({ messages: null, problems: [expect.stringContaining("message log couldn't be read")] });
  });

  it("never shows one session's sessions under another, when the first read answers late", async () => {
    let answer: (children: unknown[]) => void = () => {};
    sessions.children.mockImplementation((id: string, options?: { offset?: number }) => {
      if (options?.offset !== undefined) return Promise.resolve([]);
      return id === "s1" ? new Promise((resolve) => (answer = resolve)) : Promise.resolve([started("mine")]);
    });
    const { result, rerender } = mount();
    rerender({ id: "s9", requests: "" });
    expect(result.current.reads).toBeNull();
    await waitFor(() => expect(result.current.reads?.children.map((child) => child.session.id)).toEqual(["mine"]));
    await act(async () => answer([started("theirs")]));
    expect(result.current.reads!.children.map((child) => child.session.id)).toEqual(["mine"]);
  });

  it("stops paging the message log once its session is left", async () => {
    resources.getResourceManifest.mockImplementation(async (id: string) => (id === "s1" ? log(true) : { flowKind: "f", resources: [] }));
    let answer: (page: unknown) => void = () => {};
    resources.listCollectionResources.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const { rerender } = mount();
    await waitFor(() => expect(resources.listCollectionResources).toHaveBeenCalledTimes(1));
    rerender({ id: "s9", requests: "" });
    await act(async () => answer({ items: [{ clientData: entry }], nextCursor: "2" }));
    expect(resources.listCollectionResources).toHaveBeenCalledTimes(1);
  });

  it("reads once more, not once per change, when the session moves on during a read", async () => {
    const waiting: ((children: unknown[]) => void)[] = [];
    sessions.children.mockImplementation(() => new Promise((resolve) => waiting.push(resolve)));
    const { result, rerender } = mount();
    for (const requests of ["a", "b", "c"]) rerender({ id: "s1", requests });
    expect(waiting).toHaveLength(1);
    await act(async () => waiting[0]!([]));
    // The first read landed, though the session moved on under it, and one more follows.
    expect(result.current.reads).not.toBeNull();
    await waitFor(() => expect(waiting).toHaveLength(2));
    await act(async () => waiting[1]!([]));
    expect(waiting).toHaveLength(2);
    expect(result.current.isLoading).toBe(false);
  });
});
