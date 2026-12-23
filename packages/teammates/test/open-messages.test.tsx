// @vitest-environment happy-dom
/**
 * The screen's worker messages read answers only what is open (a message on
 * its way, or one asked to be answered and not answered yet), as workforce's
 * view does: once Lead's message to researcher is answered, nothing of that
 * exchange is open, Lead's line goes back to idle, and no pending line stays.
 * The scripted server answers through the same rule as the view (`isOpenMessage`), so a
 * screen drawn on it can't lean on closed messages the server never sends.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { workerMessagesViewRef } from "@flow-state-dev/workforce/browser";
import { App } from "../src/components/App";
import { scriptedServer, ScriptedProvider } from "./scripted-server";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const LEAD = "teammates.chief-of-staff";

describe("the open messages the screen reads", () => {
  it("drop an exchange once it is answered, so Lead reads idle with nothing pending", async () => {
    const lab = scriptedServer({ speed: 0.05 });
    render(<ScriptedProvider server={lab}><App /></ScriptedProvider>);
    const box = await screen.findByLabelText("Message Lead");
    await act(async () => {
      fireEvent.change(box, { target: { value: "Ask researcher for our launch date, and help me outline the post." } });
      fireEvent.keyDown(box, { key: "Enter" });
    });
    const conversation = () => screen.getByRole("main", { name: "Conversation" });
    const leadStatus = () => screen.getByRole("navigation", { name: "Workers" }).querySelector('[data-worker="Lead"] [data-status]')?.textContent;
    await within(conversation()).findByRole("button", { name: /^Messaged Researcher: / });
    // Answered and read: Lead is idle.
    await waitFor(() => expect(leadStatus()).toMatch(/^Idle/), { timeout: 3000 });
    const open = (await lab.client.view(workerMessagesViewRef(), { worker: LEAD })).value;
    expect(open.map((m) => m.id)).toEqual([]);
    expect(conversation().querySelectorAll("[data-pending]")).toHaveLength(0);
  });

  // The conversation draws them; a sidebar row's status line reads none, so a watch per row would be a read for nothing.
  it("are the open teammate's alone, never one read per sidebar row", async () => {
    const lab = scriptedServer({ speed: 0.05 });
    const view = vi.spyOn(lab.client, "view");
    render(<ScriptedProvider server={lab}><App /></ScriptedProvider>);
    const read = () => view.mock.calls.flatMap(([ref, input]) => (ref.view === workerMessagesViewRef().view ? [(input as { worker: string }).worker] : []));
    // The open conversation has read its messages, and every row's own reads have landed.
    await waitFor(() => {
      expect(read()).toContain(LEAD);
      const statuses = [...screen.getByRole("navigation", { name: "Workers" }).querySelectorAll("[data-worker] [data-status]")];
      expect(statuses.length).toBeGreaterThan(1);
      for (const status of statuses) expect(status.textContent).toMatch(/^Idle/);
    }, { timeout: 3000 });
    expect([...new Set(read())]).toEqual([LEAD]);
  });
});
