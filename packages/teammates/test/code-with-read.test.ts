// @vitest-environment happy-dom
/**
 * The conversation's *Code with* pick is read off the session when the
 * conversation opens. A send or a re-run that writes a pick while that read
 * is still out is the newer word: the read's answer, taken before the write,
 * must not put the old pick back in the picker.
 */
import { createElement, type ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Client } from "@flow-state-dev/client";
import { useAppClient } from "../src/app";
import { useCodeWith } from "../src/lib/code-with";
import { TestProvider } from "./stub-server";

describe("the conversation's Code with pick, read when it opens", () => {
  it("shows what the session holds, and never puts it over a pick written while the read was out", async () => {
    let answer!: (session: { id: string; flowKind: string; state: Record<string, unknown> }) => void;
    const client = { sessions: { get: () => new Promise((resolve) => (answer = resolve)) } } as unknown as Client;
    const wrapper = ({ children }: { children: ReactNode }) => createElement(TestProvider, { client }, children);
    const { result } = renderHook(() => ({ shown: useCodeWith("wks_cos"), conversations: useAppClient().conversations }), { wrapper });
    expect(result.current.shown).toBeUndefined();

    // A send writes the pick before the read answers with the session as it was.
    act(() => result.current.conversations.setPick("wks_cos", { harness: "codex" }));
    await act(async () => answer({ id: "wks_cos", flowKind: "agent", state: { codeWith: { harness: "cursor" } } }));
    expect(result.current.shown).toEqual({ harness: "codex" });
  });

  it("shows the session's pick when nothing was written meanwhile", async () => {
    const client = { sessions: { get: async (id: string) => ({ id, flowKind: "agent", state: { codeWith: { harness: "cursor" } } }) } } as unknown as Client;
    const wrapper = ({ children }: { children: ReactNode }) => createElement(TestProvider, { client }, children);
    const { result } = renderHook(() => useCodeWith("wks_cos"), { wrapper });
    await act(async () => {});
    expect(result.current).toEqual({ harness: "cursor" });
  });
});
