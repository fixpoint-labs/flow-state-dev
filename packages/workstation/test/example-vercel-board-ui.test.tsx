/** The `vercel-board` example plugin's panel and sheet, built as the app builds them, over the real host and a stand-in for Vercel. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FlowProvider } from "@flow-state-dev/react";
import { closePlugins, loadScreen, openPlugin, scriptedModel } from "./example-plugin-host";
import { MINE, OTHER, TEAM, vercelBoardStandIn, type VercelBoardStandIn } from "./vercel-board-stand-in";

let vercel: VercelBoardStandIn;
beforeEach(() => {
  localStorage.clear();
  // The host runs in this test's DOM, whose fetch would hold its calls to Vercel to a page's same-origin rule.
  (window as unknown as { happyDOM: { settings: { fetch: { disableSameOriginPolicy: boolean } } } }).happyDOM.settings.fetch.disableSameOriginPolicy = true;
});
afterEach(async () => {
  cleanup();
  await closePlugins();
  await vercel.close();
  vi.unstubAllGlobals();
});

/** Workstation's own opens the sheet; this one says which it would open. */
const SheetItem = ({ sheet, item, children }: { sheet: string; item?: string; children: ReactNode }) => (
  <button type="button" data-opens={`${sheet} ${item}`}>
    {children}
  </button>
);

async function open({ signIn = true, board = true, connect = true } = {}) {
  vercel = await vercelBoardStandIn({ board });
  vi.stubGlobal("fetch", vercel.fetch);
  const app = await openPlugin("vercel-board", { model: scriptedModel([]).resolver });
  const act = (flow: string, action: string, input: Record<string, unknown>) => app.client().flow(flow).send(action, input, { sessionId: `run-${Math.random()}` }).then((sent) => sent.result({ pollMs: 20 }));
  if (signIn) {
    const { page } = (await act("connectors", "startSignIn", { connector: "vercel-board", returnTo: "http://localhost:4310/" })).output as { page: string };
    const back = vercel.approve(page).searchParams;
    await act("connectors", "finishSignIn", { connector: "vercel-board", state: back.get("state"), code: back.get("code") });
    if (connect) await act("vercel-board", "connectBoard", { team: { id: TEAM.id, name: TEAM.name }, board: null, channel: "workstation" });
  }
  return async (file: string, props: object = { SheetItem }) => {
    cleanup();
    const Part = await loadScreen<object>("vercel-board", file);
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Part {...props} />
      </FlowProvider>,
    );
  };
}
const soon = { timeout: 8_000 };
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("vercel-board panel", () => {
  it("offers the sign-in, and asks Vercel for nothing before", async () => {
    await (await open({ signIn: false }))("panel-board.tsx");
    expect(await screen.findByRole("button", { name: "Sign in to Vercel" }, soon)).toBeTruthy();
    expect(vercel.calls).toEqual([]);
  });

  it("connects a team with no board, and posts the first message only once it was shown and pressed", async () => {
    await (await open({ board: false, connect: false }))("panel-board.tsx");
    await screen.findByLabelText("Team", undefined, soon);
    press("Connect");
    const text = (await screen.findByText(/Workstation is on this board now/, undefined, soon)).textContent!;
    expect(vercel.messages).toEqual([]);
    press("Create the board");
    await vi.waitFor(() => expect(vercel.messages).toMatchObject([{ actor: MINE, text, channel: "workstation" }]), soon);
    expect(await screen.findByText("ada/workstation", { exact: false }, soon)).toBeTruthy();
  });

  it("offers a new sign-in where Vercel lists no team or refuses the board", async () => {
    const show = await open({ connect: false });
    vercel.board.teams = [];
    await show("panel-board.tsx");
    expect(await screen.findByText(/Vercel lists no team for this sign-in/, undefined, soon)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in again" })).toBeTruthy();
    vercel.board.teams = [TEAM];
    press("Look again");
    await screen.findByLabelText("Team", undefined, soon);
    await screen.findByText("General (main)", undefined, soon);
  });

  it("lists the channel's threads, the last active first, and opens one in the sheet as plain text", async () => {
    const show = await open();
    const first = vercel.write(MINE, "@[vercel:user:u_ada+codex] can you fix the <b>login</b> test?");
    vercel.write(OTHER, "Ship notes", { task: { state: "ready" } });
    vercel.write(OTHER, "I can take it", { reply: first });
    await show("panel-board.tsx");
    const line = (await screen.findByText("@codex can you fix the <b>login</b> test?", undefined, soon)).closest("button")!;
    expect(line.dataset.opens).toBe(`vercel-board-thread ${first}`);
    expect(line.textContent).toContain("ada/workstation · 1 reply");
    expect(screen.getAllByRole("listitem").map((one) => one.textContent!.includes("Ship notes"))).toEqual([false, true]);
    expect(screen.getByText(/Open task/)).toBeTruthy();
    await show("sheet-thread.tsx", { item: first });
    expect(await screen.findByText("I can take it", undefined, soon)).toBeTruthy();
    expect(screen.getByText("bo/claude")).toBeTruthy();
  });

  it("gives each tool its steps, with this board's details and a name of its own", async () => {
    const show = await open({ connect: false });
    await show("panel-tools.tsx");
    expect(await screen.findByText(/Connect your board first/, undefined, soon)).toBeTruthy();
    expect(screen.getByText("Claude in the cloud")).toBeTruthy();
    expect(screen.queryByLabelText("Instructions")).toBeNull();
    await closePlugins();
    await vercel.close();
    await (await open())("panel-tools.tsx");
    const prompts = (await screen.findAllByLabelText("Instructions", undefined, soon)).map((field) => (field as HTMLTextAreaElement).value);
    expect(prompts.map((text) => /as to "(\w+)"/.exec(text)![1])).toEqual(["codex", "claude", "cursor", "antigravity"]);
    for (const text of prompts) expect(text).toContain(`teamId to "${TEAM.id}"`);
    expect(prompts[0]).toContain("write @ada/workstation");
  });

  it("leaves the trust in the user's own agents off until it is ticked", async () => {
    await (await open())("panel-board.tsx");
    const box = (await screen.findByRole("checkbox", undefined, soon)) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    await vi.waitFor(() => expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(true), soon);
  });
});
