/** The `linear` example plugin's page, built as the app builds it, over the real host and a stand-in for Linear. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FlowProvider } from "@flow-state-dev/react";
import { callTool, closePlugins, loadScreen, openPlugin, say, scriptedModel } from "./example-plugin-host";
import { linearStandIn, type StandIn } from "./linear-stand-in";

const SLUG = "linear";
const KEY = "lin_api_stand_in_0123456789";
let linear: StandIn;
beforeEach(async () => {
  // The host runs in this test's DOM, whose fetch would hold its calls to Linear to a page's same-origin rule.
  (window as unknown as { happyDOM: { settings: { fetch: { disableSameOriginPolicy: boolean } } } }).happyDOM.settings.fetch.disableSameOriginPolicy = true;
  linear = await linearStandIn(KEY);
  // The plugin only ever calls Linear's own address; here the stand-in answers for it.
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => real(String(input) === "https://mcp.linear.app/mcp" ? linear.url : input, init));
});
afterEach(async () => {
  cleanup();
  await closePlugins();
  await linear.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function show(key: string, steps = [say("Two issues.")]) {
  vi.stubEnv("LINEAR_API_KEY", key);
  const { resolver, calls } = scriptedModel(steps);
  const [app, Page] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadScreen<{ openTeammate: (id: string) => void }>(SLUG, "main-page.tsx")]);
  const openTeammate = vi.fn();
  render(
    <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
      <Page openTeammate={openTeammate} />
    </FlowProvider>,
  );
  return { openTeammate, calls };
}

describe("linear page", () => {
  it("says how to add a key before anything else, and where the key is sent", async () => {
    await show("");
    expect(await screen.findByText(/It needs a key first, which is sent to mcp\.linear\.app and nowhere else/, undefined, { timeout: 5_000 })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ask" })).toBeNull();
    expect(linear.calls).toEqual([]);
  });

  it("says whose Linear it is, and hands a question to Linear Assistant", async () => {
    const { openTeammate, calls } = await show(KEY);
    expect(await screen.findByText("Connected to Linear as Sam Rivera", undefined, { timeout: 5_000 })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Ask Linear Assistant"), { target: { value: "What's late?" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    await vi.waitFor(() => expect(openTeammate).toHaveBeenCalledWith("linear.assistant"), { timeout: 5_000 });
    await vi.waitFor(() => expect(calls[0]?.prompt).toContain("What's late?"), { timeout: 5_000 });
  });

  it("shows a change that waits, exactly as it will be sent, and takes the answer", async () => {
    const text = "Ships on **Friday**\n```\nnot the end";
    await show(KEY, [callTool("mcp__linear__PostComment", { body: text, target: { type: "Issue", id: linear.issues[1]!.id } }), say("Posted.")]);
    fireEvent.change(await screen.findByLabelText("Ask Linear Assistant", undefined, { timeout: 5_000 }), { target: { value: "Comment" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    const approve = await screen.findByRole("button", { name: "Approve" }, { timeout: 8_000 });
    expect(document.querySelector("pre")!.textContent).toBe(`ENG-2 Send receipts by email\n\n${text}`);
    expect(linear.issues[1]!.comments).toEqual([]);
    fireEvent.click(approve);
    expect(await screen.findByText("Commented on", { exact: false }, { timeout: 8_000 })).toBeTruthy();
    await vi.waitFor(() => expect(linear.issues[1]!.comments).toEqual([{ by: "Sam Rivera", text }]), { timeout: 5_000 });
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("says so when Linear doesn't accept the key, and tries again on request", async () => {
    linear.set.refuse = true;
    await show(KEY);
    expect(await screen.findByText(/didn't accept the key/, undefined, { timeout: 5_000 })).toBeTruthy();
    linear.set.refuse = false;
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByText("Connected to Linear as Sam Rivera", undefined, { timeout: 5_000 })).toBeTruthy();
    expect(document.body.textContent).not.toContain(KEY);
  });
});
