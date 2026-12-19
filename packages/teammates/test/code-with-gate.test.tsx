// @vitest-environment happy-dom
// FIX-3294.
/**
 * *Code with* picks the coder a conversation's coding tasks start on. Only a
 * teammate that can start coding tasks (one whose delegates include a worker
 * that takes them) starts any, so only its conversation shows the picker, and
 * the "can't run here" warning that goes with it. Anywhere else the pick would
 * change nothing while telling the user it chose the coder. Each case fails if
 * the picker or its warning shows for a teammate that hands nothing to a coder
 * (a built-in one or one the user hired), or stops showing for the one that does.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Client } from "@flow-state-dev/client";
import { App } from "../src/components/App";
import { scriptedServer, ScriptedProvider } from "./scripted-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

/** The lab with Cursor, the default coder, unable to run: the warning shows wherever the picker does. */
function lab() {
  const server = scriptedServer({ speed: 0.05 });
  const client = {
    ...server.client,
    view: async (ref: { view: string }, input: unknown, options?: unknown) => {
      const read = await server.client.view(ref as never, input as never, options as never);
      if (ref.view !== "readiness") return read;
      const chips = (read.value as { harness: string }[]).map((chip) => (chip.harness === "cursor" ? { ...chip, ready: false, reason: "Cursor has no key", remedy: "Set CURSOR_API_KEY" } : chip));
      return { ...read, value: chips };
    },
  } as unknown as Client;
  render(<ScriptedProvider server={server} client={client}><App /></ScriptedProvider>);
  return server;
}

const open = async (name: string) => {
  const entry = await waitFor(() => {
    const found = screen.getByRole("navigation", { name: "Workers" }).querySelector<HTMLElement>(`[data-worker="${name}"]`);
    expect(found).not.toBeNull();
    return found!;
  });
  await act(async () => void fireEvent.click(entry));
  await screen.findByLabelText(`Message ${name}`);
};

const codeWith = () => screen.queryByRole("button", { name: /^Code with/ });

describe("Code with", () => {
  it("shows, with its warning, in the conversation of the teammate that starts coding tasks", async () => {
    lab();
    await open("Lead");
    await waitFor(() => expect(codeWith()).not.toBeNull());
    expect(screen.getByTestId("harness-warning").textContent).toContain("Set CURSOR_API_KEY");
  });

  it("doesn't show, nor its warning, for teammates that hand nothing to a coder", async () => {
    lab();
    // Lead's conversation draws the picker first, so the others are read once the harness list is in.
    await open("Lead");
    await waitFor(() => expect(codeWith()).not.toBeNull());
    for (const name of ["Researcher", "Writer"]) {
      await open(name);
      expect(codeWith()).toBeNull();
      expect(screen.queryByTestId("harness-warning")).toBeNull();
    }
  });

  it("doesn't show for a teammate the user hired", async () => {
    const server = lab();
    await open("Lead");
    await waitFor(() => expect(codeWith()).not.toBeNull());
    await act(async () => void (await server.hire({ name: "Analyst", role: "Reads the numbers.", instructions: "Read the numbers." })));
    await open("Analyst");
    expect(codeWith()).toBeNull();
    expect(screen.queryByTestId("harness-warning")).toBeNull();
  });
});
