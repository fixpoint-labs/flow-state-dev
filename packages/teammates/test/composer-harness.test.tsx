// @vitest-environment happy-dom
/**
 * A coding task asked for on a harness that can't run here fails minutes later,
 * after the teammate has filed it. So the composer says so before you send, and
 * offers the harnesses that can.
 *
 * *Code with* is the coder a conversation's coding tasks run on. A pick made in
 * it goes beside the line, as the `codeWith` field the server writes on the
 * conversation; the line itself goes as typed. Each case fails if the warning
 * stops showing for a harness that can't run, shows for one that can (or whose
 * check got no answer), if the composer adds anything to the line, if a pick
 * is sent anywhere but in the send's fields, if a line with no new pick sends
 * one (it would write over what the conversation holds), or if the picker
 * shows anything but the conversation's own pick once it holds one.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Composer } from "../src/components/Composer";
import { harnessWarning } from "../src/lib/harness";
import type { HarnessReadinessChipRow } from "@flow-state-dev/ui/components/harness-readiness.tsx";

afterEach(cleanup);

const chip = (harness: string, label: string, state: "ready" | "no" | "unanswered"): HarnessReadinessChipRow => ({
  harness,
  label,
  ready: state === "ready",
  reason: state === "no" ? "not signed in" : null,
  remedy: state === "no" ? "Set CURSOR_API_KEY" : null,
  unanswered: state === "unanswered",
});

const CHIPS = [chip("claude-code", "Claude Code", "ready"), chip("codex", "Codex", "ready"), chip("cursor", "Cursor", "no")];

/** Claude Code's models, as the harnesses flow's models view answers them. */
const MODELS = {
  harness: "claude-code",
  defaultModel: "sonnet",
  list: { status: "models" as const, models: [{ id: "sonnet", label: "Sonnet", isDefault: true }, { id: "opus", label: "Opus", isDefault: false }] },
};

describe("harnessWarning", () => {
  it("warns about a harness that can't run, naming the fix and the ones that can", () => {
    const warning = harnessWarning(CHIPS, "cursor");
    expect(warning?.why).toBe("Set CURSOR_API_KEY");
    expect(warning?.ready.map((r) => r.harness)).toEqual(["claude-code", "codex"]);
  });

  it("stays quiet for a ready harness, an unanswered check, and before the chips arrive", () => {
    expect(harnessWarning(CHIPS, "claude-code")).toBeUndefined();
    expect(harnessWarning([chip("cursor", "Cursor", "unanswered")], "cursor")).toBeUndefined();
    expect(harnessWarning(undefined, "cursor")).toBeUndefined();
  });
});

describe("the composer", () => {
  const open = (onSend = vi.fn(async () => {})) => {
    render(
      <Composer sessionId="s1" workerName="Lead" running={false} onStop={() => {}} onSend={onSend} harnesses={CHIPS} defaultHarness="cursor" />,
    );
    return onSend;
  };
  const send = async (line: string) => {
    fireEvent.change(screen.getByLabelText("Message Lead"), { target: { value: line } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send" })));
  };

  // The picker reads like a choice of what the teammate answers on unless it says otherwise; it only picks where coding tasks start.
  it("says the picker chooses where coding tasks start, not the model the teammate replies on", () => {
    render(
      <Composer sessionId="s1" workerName="Lead" running={false} onStop={() => {}} onSend={vi.fn(async () => {})} harnesses={CHIPS} defaultHarness="claude-code" replyModel="openai/gpt-6-luna" />,
    );
    const picker = screen.getByRole("button", { name: "Code with Claude Code, ready" });
    expect(picker.title).toBe("Coding tasks start on this harness. Lead's replies use gpt-6-luna.");
    fireEvent.click(picker);
    expect(screen.getByRole("menu", { name: "Start coding tasks on" })).toBeTruthy();
  });

  it("warns before send when the default harness can't run; the harness picked instead goes beside the line, which is sent as typed", async () => {
    const onSend = open();
    const warning = screen.getByTestId("harness-warning");
    expect(warning.textContent).toContain("Cursor can't run coding tasks here: Set CURSOR_API_KEY");
    fireEvent.click(within(warning).getByRole("button", { name: "Claude Code" }));
    expect(screen.queryByTestId("harness-warning")).toBeNull();
    await send("add day dividers");
    expect(onSend).toHaveBeenCalledWith("add day dividers", [], { codeWith: { harness: "claude-code" } });
  });

  it("shows the pick the conversation holds over the lab's default, and sends no field for it", async () => {
    // After a reload the picker reads the conversation's pick; sending it again would be a write nobody asked for.
    const onSend = vi.fn(async () => {});
    render(
      <Composer sessionId="s1" workerName="Lead" running={false} onStop={() => {}} onSend={onSend} harnesses={CHIPS} defaultHarness="cursor" codeWith={{ harness: "codex", model: "gpt-6-luna" }} />,
    );
    expect(screen.getByRole("button", { name: "Code with Codex, gpt-6-luna, ready" })).toBeTruthy();
    expect(screen.queryByTestId("harness-warning")).toBeNull();
    await send("fix the typo");
    expect(onSend).toHaveBeenCalledWith("fix the typo", []);
  });

  it("lists the current harness's models when opened; a picked model goes beside the next line, once", async () => {
    const onSend = vi.fn(async () => {});
    const readModels = vi.fn(async () => MODELS);
    const view = (codeWith: { harness: string; model?: string } | null) => (
      <Composer sessionId="s1" workerName="Lead" running={false} onStop={() => {}} onSend={onSend} harnesses={CHIPS} defaultHarness="claude-code" codeWith={codeWith} readModels={readModels} />
    );
    const { rerender } = render(view(null));
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Code with Claude Code, ready" })));
    expect(readModels).toHaveBeenCalledWith("claude-code");
    const models = within(screen.getByRole("group", { name: "Claude Code's models" })).getAllByRole("menuitemradio");
    expect(models.map((m) => m.textContent)).toEqual(["Claude Code's default", "Sonnetdefault", "Opus"]);
    fireEvent.click(models[2]!);
    expect(screen.getByRole("button", { name: "Code with Claude Code, opus, ready" })).toBeTruthy();
    await send("add day dividers");
    expect(onSend).toHaveBeenLastCalledWith("add day dividers", [], { codeWith: { harness: "claude-code", model: "opus" } });
    // The conversation holds it now: the next line carries no field.
    rerender(view({ harness: "claude-code", model: "opus" }));
    await send("and the footer");
    expect(onSend).toHaveBeenLastCalledWith("and the footer", []);
    // A pick the server changed since (a re-run on another coder) shows, not the one made here.
    rerender(view({ harness: "codex" }));
    expect(screen.getByRole("button", { name: "Code with Codex, ready" })).toBeTruthy();
  });

  it("drops the model when another harness is picked: a model belongs to the harness it was picked on", async () => {
    const onSend = vi.fn(async () => {});
    render(
      <Composer sessionId="s1" workerName="Lead" running={false} onStop={() => {}} onSend={onSend} harnesses={CHIPS} defaultHarness="cursor" codeWith={{ harness: "claude-code", model: "opus" }} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Code with Claude Code, opus, ready" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Start coding tasks on" })).getByRole("menuitemradio", { name: /Codex/ }));
    await send("fix the typo");
    expect(onSend).toHaveBeenCalledWith("fix the typo", [], { codeWith: { harness: "codex" } });
  });

  it("works from the keyboard: opening focuses the current choice, arrows move, Esc closes back to the trigger", () => {
    // A menu that left focus on its trigger, with no arrow keys, could only be reached by guessing at Tab.
    open();
    const trigger = screen.getByRole("button", { name: /^Code with Cursor/ });
    fireEvent.click(trigger);
    const items = within(screen.getByRole("menu", { name: "Start coding tasks on" })).getAllByRole("menuitemradio");
    expect(document.activeElement).toBe(items[2]);
    fireEvent.keyDown(items[2]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0]!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(items[2]);
    fireEvent.keyDown(items[2]!, { key: "Home" });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0]!, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("sends a line as typed, with no field, when nothing was picked", async () => {
    const onSend = open();
    await send("how is it going?");
    expect(onSend).toHaveBeenCalledWith("how is it going?", []);
  });
});

// FIX-3258: with coding off, the composer offers no coder and says why coding is off.
describe("the composer with coding off", () => {
  it("has no Code with picker or harness warning, and says coding is off, why and what to do", () => {
    render(
      <Composer sessionId="s1" workerName="Lead" running={false} onStop={() => {}} onSend={vi.fn(async () => {})} harnesses={CHIPS} defaultHarness="cursor" codingOff={{ reason: "git isn't installed", remedy: "Install it and restart." }} />,
    );
    expect(screen.queryByRole("button", { name: /^Code with/ })).toBeNull();
    expect(screen.queryByTestId("harness-warning")).toBeNull();
    expect(screen.getByTestId("coding-off").textContent).toBe("Coding is off: git isn't installed. Install it and restart.");
  });
});

// FIX-3258 D3: Teammates sets no implicit coding agent. With nothing chosen the picker marks none and
// the composer says to pick one in Code with, naming the ready agents; a pick goes beside the line.
describe("the composer with no coding agent chosen", () => {
  it("marks no agent and asks for a pick in Code with, offering the ready ones", async () => {
    const onSend = vi.fn(async () => {});
    render(<Composer sessionId="s1" workerName="Lead" running={false} onStop={() => {}} onSend={onSend} harnesses={CHIPS} />);
    expect(screen.queryByTestId("harness-warning")).toBeNull();
    const ask = screen.getByTestId("harness-unchosen");
    expect(ask.textContent).toContain("No coding agent is chosen. Pick one in Code with:");
    expect(within(ask).getAllByRole("button").map((b) => b.textContent)).toEqual(["Claude Code", "Codex"]);
    fireEvent.click(screen.getByRole("button", { name: /^Code with/ }));
    expect(within(screen.getByRole("menu", { name: "Start coding tasks on" })).queryByText("default")).toBeNull();
    fireEvent.click(within(ask).getByRole("button", { name: "Codex" }));
    expect(screen.queryByTestId("harness-unchosen")).toBeNull();
    fireEvent.change(screen.getByLabelText("Message Lead"), { target: { value: "fix the typo" } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send" })));
    expect(onSend).toHaveBeenCalledWith("fix the typo", [], { codeWith: { harness: "codex" } });
  });

  it("with none ready, says none is ready instead of offering one", () => {
    render(<Composer sessionId="s1" workerName="Lead" running={false} onStop={() => {}} onSend={vi.fn(async () => {})} harnesses={[chip("cursor", "Cursor", "no")]} />);
    expect(screen.getByTestId("harness-unchosen").textContent).toBe("No coding agent is chosen, and none is ready here. Cursor: Set CURSOR_API_KEY.");
  });
});
