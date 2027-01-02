/** The `try-it` plugin's section, built as the page builds it. The coding board is a stand-in; the plugin's own flow is the real one. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FlowProvider } from "@flow-state-dev/react";
import type { Run } from "../../../plugins/try-it/ui/rules";
import { closePlugins, loadFill, onPage, openPlugin } from "./example-plugin-host";

const SLUG = "try-it";
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await closePlugins();
});

const SETUP = { install: "pnpm install", start: "pnpm run dev", files: [] as string[] };
const RUN: Omit<Run, "folder"> = { taskId: "t1", branch: "workstation/a-banner", sha: "a".repeat(40), subject: "Add a banner", step: "running", log: "ready", pages: [{ port: 5005, on: ["127.0.0.1"] }], problem: null, at: 1 };
const TASK = { id: "t1", status: "waiting", harness: "claude-code", result: { branch: "workstation/a-banner" }, destination: { workIn: "worktree", landOn: "local-branch", pullRequest: null as number | null } };
const NOW = { setup: SETUP as typeof SETUP | null, guess: SETUP, commit: { sha: "a".repeat(40), subject: "Add a banner" } as { sha: string; subject: string } | null, run: null as Omit<Run, "folder"> | null };

/** The section under task `t1`, where the board and the server answer `task` and `now`. Presses go to the real flow. */
async function draw({ task = TASK, now = NOW }: { task?: object; now?: object } = {}) {
  for (const name of Object.keys(process.env)) if (/^(FSDEV_|WORKSTATION_)|_API_KEY$/.test(name)) vi.stubEnv(name, "");
  const { fetcher } = await openPlugin(SLUG);
  const server = { now, held: undefined as Promise<void> | undefined };
  const sent: { action: string; input: unknown }[] = [];
  vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const action = /\/try-it\/.*actions\/(\w+)/.exec(url)?.[1];
    if (action !== undefined) sent.push({ action, input: (JSON.parse(String(init?.body)) as { input: unknown }).input });
    const answer = await fetcher(input as string, init);
    if (action === undefined) await server.held;
    const value = url.includes("codingBoard") ? [task] : /try-it\/views\/now/.test(url) ? server.now : undefined;
    return value === undefined || !answer.ok ? answer : Response.json({ ...((await answer.json()) as object), output: value });
  }) as typeof fetch);
  const Section = await loadFill<{ sessionId: string; taskId: string }>(SLUG, "section.tsx");
  const Page = await onPage(({ open }: { open: boolean }) => (open ? <Section sessionId="s1" taskId="t1" /> : null));
  const page = (open: boolean) => <FlowProvider userId="alice"><Page open={open} /></FlowProvider>;
  const view = render(page(true));
  return { sent, view, server, show: (open: boolean) => view.rerender(page(open)) };
}

describe("the try-it section", () => {
  it("says what it does before it runs anything, and takes how the project starts", async () => {
    const { sent } = await draw({ now: { ...NOW, setup: null } });
    fireEvent.click(await screen.findByRole("button", { name: "Set it up" }));
    screen.getByText(/with your access to it/);
    expect(screen.getByLabelText<HTMLInputElement>("Command that starts the app").value).toBe("pnpm run dev");
    expect(sent).toEqual([]);
    fireEvent.change(screen.getByLabelText("Command that starts the app"), { target: { value: "a && b" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and run the app" }));
    // Refused by the server in words, what was typed is still there, and nothing was started.
    await screen.findByText(/Write one command/);
    expect(screen.getByLabelText<HTMLInputElement>("Command that starts the app").value).toBe("a && b");
    expect(sent.map(({ action }) => action)).toEqual(["save"]);
  });

  it("opens the running app away from Workstation's own name", async () => {
    await draw({ now: { ...NOW, run: RUN, commit: { sha: "b".repeat(40), subject: "Make it blue" } } });
    const link = await screen.findByRole<HTMLAnchorElement>("link", { name: "Open the app" });
    expect(new URL(link.href).port).toBe("5005");
    expect(new URL(link.href).hostname).not.toBe(window.location.hostname);
    expect(link.rel).toContain("noopener");
    screen.getByText(/newer commit: “Make it blue”/);
    screen.getByRole("button", { name: "Run the newest" });
    screen.getByRole("button", { name: "Stop the app" });
  });

  // Stopping what it last showed could stop another app.
  it("shows what it last showed when opened again, and takes no press until that is read anew", async () => {
    const { server, show } = await draw({ now: { ...NOW, run: RUN } });
    const stop = () => screen.getByRole<HTMLButtonElement>("button", { name: "Stop the app" });
    await waitFor(() => expect(stop().disabled).toBe(false));
    show(false);
    let go = () => {};
    server.held = new Promise((done) => (go = done));
    server.now = { ...NOW, run: { ...RUN, taskId: "t2", subject: "The other one" } };
    show(true);
    expect(stop().disabled).toBe(true);
    go();
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Run the app" }).disabled).toBe(false));
    expect(screen.queryByRole("button", { name: "Stop the app" })).toBeNull();
  });

  it("warns that a pull request can be somebody else's code, and that another app will stop", async () => {
    await draw({ task: { ...TASK, destination: { ...TASK.destination, pullRequest: 12 } }, now: { ...NOW, run: { ...RUN, taskId: "t2", subject: "The other one" } } });
    await screen.findByText(/pull request 12/);
    screen.getByText(/“The other one”.*stops it/);
    screen.getByRole("button", { name: "Run the app" });
  });

  it("shows why it failed, with what was printed", async () => {
    await draw({ now: { ...NOW, run: { ...RUN, step: "failed", pages: [], problem: "It ended early.", log: "Cannot find module" } } });
    await screen.findByText("It ended early.");
    screen.getByText("Cannot find module");
    screen.getByRole("button", { name: "Try again" });
  });

  it.each([
    ["a task that isn't coding", { task: { ...TASK, result: { branch: null } } }],
    ["work in the user's current branch", { task: { ...TASK, destination: { ...TASK.destination, workIn: "current-branch" } } }],
    ["a coder that is still at work", { task: { ...TASK, status: "running" } }],
    ["a branch that is gone", { now: { ...NOW, commit: null } }],
  ])("draws nothing for %s", async (_what, given) => {
    const { view } = await draw(given);
    // The mark the stylesheet hides Workstation's frame by.
    await waitFor(() => expect(view.container.querySelector(".ti-none")).not.toBeNull());
    await new Promise((done) => setTimeout(done, 300));
    expect(view.container.textContent).toBe("");
  });
});
