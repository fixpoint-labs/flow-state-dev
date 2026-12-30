/**
 * `cursorSignIn`: a key in the run's environment answers without the SDK, and
 * no key with no stored login is `none` with its reason.
 *
 * The SDK is mocked so the answer never depends on this machine's own stored
 * login. The `login` path needs a real stored login and is not covered here.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const authStatus = vi.fn<() => Promise<{ status: string; email?: string }>>();
vi.mock("@cursor/sdk", () => ({ Cursor: { auth: { status: authStatus } } }));

import { checkCursorReadiness, cursorSignIn, CURSOR_SIGN_IN_REMEDY } from "../src/sign-in";

describe("cursorSignIn", () => {
  beforeEach(() => {
    authStatus.mockReset();
  });

  it("is `key` for a non-empty CURSOR_API_KEY, without asking the SDK", async () => {
    expect(await cursorSignIn({ CURSOR_API_KEY: "k" })).toEqual({ status: "key" });
    // The key alone answers: a host signed in by key never loads the SDK for this.
    expect(authStatus).not.toHaveBeenCalled();
  });

  it("is `login` when there is no key and the SDK reports a stored login", async () => {
    authStatus.mockResolvedValue({ status: "logged-in" });
    expect(await cursorSignIn({})).toEqual({ status: "login" });
  });

  it("is `none` with its reason when there is no key and the SDK reports no stored login", async () => {
    authStatus.mockResolvedValue({ status: "logged-out" });
    expect(await cursorSignIn({})).toEqual({
      status: "none",
      reason: "no CURSOR_API_KEY in the run's environment and no stored login",
    });
  });

  it("treats an empty CURSOR_API_KEY as no key", async () => {
    authStatus.mockResolvedValue({ status: "logged-out" });
    expect(await cursorSignIn({ CURSOR_API_KEY: "" })).toMatchObject({ status: "none" });
    expect(authStatus).toHaveBeenCalledOnce();
  });
});

describe("checkCursorReadiness", () => {
  beforeEach(() => {
    authStatus.mockReset();
  });

  it("is ready on an API key when CURSOR_API_KEY is set, even beside a stored login", async () => {
    authStatus.mockResolvedValue({ status: "logged-in", email: "a@b.c" });
    expect(await checkCursorReadiness({ CURSOR_API_KEY: "k" })).toEqual({ ready: true, credential: "api-key" });
  });

  it("is ready on a login, naming the email the stored login reports", async () => {
    authStatus.mockResolvedValue({ status: "logged-in", email: "a@b.c" });
    expect(await checkCursorReadiness({})).toEqual({ ready: true, credential: "login", account: "a@b.c" });
  });

  it("is ready on a login with no account when the stored login names no email", async () => {
    authStatus.mockResolvedValue({ status: "logged-in" });
    expect(await checkCursorReadiness({})).toEqual({ ready: true, credential: "login" });
  });

  it("is not ready with the reason and the sign-in remedy when there is neither", async () => {
    authStatus.mockResolvedValue({ status: "logged-out" });
    expect(await checkCursorReadiness({})).toEqual({
      ready: false,
      reason: "Cursor has no sign-in: no CURSOR_API_KEY in the run's environment and no stored login",
      remedy: CURSOR_SIGN_IN_REMEDY,
    });
  });

  it("is not ready, never a throw, when the SDK fails to answer", async () => {
    authStatus.mockRejectedValue(new Error("native module missing"));
    expect(await checkCursorReadiness({})).toEqual({
      ready: false,
      reason: "The Cursor SDK didn't load or answer: native module missing",
      remedy: "Install @cursor/sdk",
    });
  });

  it("is not ready on a key when the SDK can't be loaded: a run needs both", async () => {
    vi.resetModules();
    vi.doMock("@cursor/sdk", () => {
      throw new Error("Cannot find package '@cursor/sdk'");
    });
    try {
      const { checkCursorReadiness: withoutSdk } = await import("../src/sign-in");
      expect(await withoutSdk({ CURSOR_API_KEY: "k" })).toMatchObject({ ready: false, remedy: "Install @cursor/sdk" });
    } finally {
      vi.doUnmock("@cursor/sdk");
      vi.resetModules();
    }
  });
});
