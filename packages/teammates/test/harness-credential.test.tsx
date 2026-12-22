// @vitest-environment happy-dom
/**
 * The harnesses list says, for each harness that can run, what its runs sign
 * in with: a login (with the account, when the harness names one) or an API
 * key. A harness that can't tell says nothing extra rather than a guess, and
 * one that isn't ready says nothing about a credential at all. Each case fails
 * if the wrong kind shows, if an account shows on a key, or if a guess shows
 * for an unknown.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { HarnessesPill } from "../src/components/HarnessesPill";
import { markPick } from "../src/lib/harness";
import type { HarnessReadinessChipRow } from "@flow-state-dev/ui/components/harness-readiness.tsx";

afterEach(cleanup);

const chip = (harness: string, label: string, fields: Partial<HarnessReadinessChipRow> = {}): HarnessReadinessChipRow => ({
  harness,
  label,
  ready: true,
  reason: null,
  remedy: null,
  unanswered: false,
  credential: null,
  account: null,
  ...fields,
});

/** What the entry for `harness` says. */
const entryText = (harness: string) => document.querySelector(`[data-harness="${harness}"]`)?.textContent ?? "";

describe("the harnesses list, credential", () => {
  it("shows Login with the account for a login, and API key for a key", () => {
    render(
      <HarnessesPill
        rows={[
          chip("claude-code", "Claude Code", { credential: "login", account: "me@example.com" }),
          chip("codex", "Codex", { credential: "api-key" }),
        ]}
      />,
    );
    expect(entryText("claude-code")).toContain("Login · me@example.com");
    expect(entryText("codex")).toContain("API key");
    expect(entryText("codex")).not.toContain("Login");
  });

  it("shows Login alone when the login names no account", () => {
    render(<HarnessesPill rows={[chip("cursor", "Cursor", { credential: "login" })]} />);
    expect(screen.getByText("Login")).toBeTruthy();
  });

  it("shows nothing extra when the harness can't tell, or isn't ready", () => {
    render(
      <HarnessesPill
        rows={[
          chip("codex", "Codex"),
          chip("cursor", "Cursor", { ready: false, reason: "no sign-in", remedy: "Set CURSOR_API_KEY" }),
        ]}
      />,
    );
    for (const harness of ["codex", "cursor"]) {
      expect(entryText(harness)).not.toMatch(/Login|API key/);
    }
  });

  it("puts the credential on its own line under a name that never wraps, with the state beside the two", () => {
    render(<HarnessesPill rows={[chip("claude-code", "Claude Code", { credential: "login", account: "someone.with.a.long.name@example.com" })]} />);
    const entry = document.querySelector('[data-harness="claude-code"]')!;
    const name = screen.getByText("Claude Code");
    const credential = entry.querySelector("[data-credential]")!;
    // Name and credential stack in one column; the state is not in it.
    expect(name.parentElement).toBe(credential.parentElement);
    expect(name.parentElement!.textContent).not.toContain("ready");
    expect(name.className).toContain("whitespace-nowrap");
    // The whole account is in the line; only CSS truncates it, when there is no room.
    expect(credential.textContent).toBe("Login · someone.with.a.long.name@example.com");
    expect(credential.getAttribute("title")).toBe("Login · someone.with.a.long.name@example.com");
  });

  it("keeps a harness with no credential on one line", () => {
    render(<HarnessesPill rows={[chip("codex", "Codex")]} />);
    expect(document.querySelector('[data-harness="codex"] [data-credential]')).toBeNull();
  });

  it("reads rows from a view that predates the field, as unknown", () => {
    const { credential: _c, account: _a, ...legacy } = chip("codex", "Codex");
    render(<HarnessesPill rows={[legacy]} />);
    expect(entryText("codex")).not.toMatch(/Login|API key/);
  });
});

// The notch names the agent a conversation's filings take: a pick there wins over the setting's mark, which the app reads for every conversation.
describe("the agent a conversation marks", () => {
  const entries = [
    { harness: "cursor", label: "Cursor", ready: true, chosen: true },
    { harness: "codex", label: "Codex", ready: false, chosen: false },
  ] as HarnessReadinessChipRow[];
  const marked = (pick: string | undefined) => markPick(entries, pick)?.filter((entry) => entry.chosen).map((entry) => entry.harness);

  it("is the conversation's own pick when it holds one, over the setting's", () => {
    expect(marked("codex")).toEqual(["codex"]);
  });

  it("is the setting's mark when the conversation holds no pick, and none when neither chooses", () => {
    expect(marked(undefined)).toEqual(["cursor"]);
    expect(markPick(entries.map((entry) => ({ ...entry, chosen: false })), undefined)?.some((entry) => entry.chosen)).toBe(false);
  });
});
