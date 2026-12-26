/** The `security-review` plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import type { GeneratorModel, GeneratorModelResult } from "@flow-state-dev/core/types";
import { FlowProvider } from "@flow-state-dev/react";
import { closePlugins, loadScreen, openPlugin } from "./example-plugin-host";

// The shared host leaves the data folder to the process's own. Here it is the project's, as in the app.
vi.mock("../host.mts", async (original) => {
  const host = await original<typeof import("../host.mts")>();
  return { ...host, openTeammates: (options: Parameters<typeof host.openTeammates>[0]) => host.openTeammates({ ...options, dataRoot: join(options.workdir!, ".flow-state/data/teammates") }) };
});

const SLUG = "security-review";
const key = process.env.OPENAI_API_KEY;
beforeAll(() => provideHostLibraries({}));
beforeEach(() => void (process.env.OPENAI_API_KEY = "test"));
afterEach(async () => {
  cleanup();
  localStorage.clear();
  key === undefined ? delete process.env.OPENAI_API_KEY : (process.env.OPENAI_API_KEY = key);
  await closePlugins();
});
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

async function draw(model?: GeneratorModel) {
  const [app, Sheet, Launch] = await Promise.all([openPlugin(SLUG, model === undefined ? {} : { model: Object.assign(() => model, { resolveId: (id: string) => id }) }), loadScreen(SLUG, "main-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
  const file = join(dirname(process.env.HOME!), "repo/src/go.ts");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, 'app.get("/go", (req, res) => res.redirect(req.query.to));\n');
  render(
    <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
      <Launch />
      <Sheet />
    </FlowProvider>,
  );
  return app;
}

describe("security-review screens", () => {
  it("shows a labelled sample that sends nothing, and removes it in one press", async () => {
    await draw();
    fireEvent.click(await screen.findByRole("button", { name: "Show me a sample" }));
    expect(screen.getByText("Sample.")).toBeTruthy();
    press(/Sign-in sends people to any address/);
    expect(screen.getByText(/The file changed since the last look/)).toBeTruthy();
    // The answer is played: the sample has no server behind it. It keeps to the rules all the same.
    const path = screen.getByLabelText("Path");
    fireEvent.change(path, { target: { value: "/pricing" } });
    press("Send request");
    expect((await within(screen.getByRole("article")).findAllByText(/an address you chose, localhost:3000\/pricing/)).length).toBeGreaterThan(0);
    expect(within(screen.getByRole("article")).getByText("Unconfirmed")).toBeTruthy();
    fireEvent.change(path, { target: { value: "/login/done" } });
    press("Send request again");
    expect(await within(screen.getByRole("article")).findByText("Confirmed")).toBeTruthy();
    press("All findings");
    fireEvent.click(screen.getByRole("tab", { name: "Report" }));
    expect(screen.getByText("Security review of lantern-invoices")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Coverage" }));
    expect(screen.getByText("Never covered")).toBeTruthy();
    press("Remove sample");
    expect(await screen.findByRole("button", { name: "Review repo" })).toBeTruthy();
  });

  it("keeps what is open in the page's address", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadScreen<{ item?: string; openPage: (key: string, item?: string) => void }>(SLUG, "main-page.tsx")]);
    const opened: (string | undefined)[] = [];
    function Address() {
      const [item, setItem] = useState<string>();
      return <Page item={item} openPage={(key, next) => (expect(key).toBe(SLUG), opened.push(next), setItem(next))} />;
    }
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Address />
      </FlowProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Show me a sample" }));
    // The page is the main area already.
    expect(screen.queryByRole("button", { name: "Full window" })).toBeNull();
    press(/Sign-in sends people to any address/);
    expect(screen.getByRole("article")).toBeTruthy();
    press("All findings");
    fireEvent.click(screen.getByRole("tab", { name: "Report" }));
    expect(screen.getByText("Security review of lantern-invoices")).toBeTruthy();
    press("Remove sample");
    expect(opened).toEqual([expect.stringMatching(/^sr-/), undefined, "report", undefined]);
  });

  it("reviews the project, asks for the app before a request, and keeps a decision", async () => {
    const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
      const finding = JSON.stringify(options.messages).includes("You review a project's own source");
      const answer = finding
        ? { findings: [{ check: "redirect", severity: "medium", title: "Links can send people anywhere", path: "src/go.ts", quote: "res.redirect(req.query.to)", line: 1, why: "It isn't checked.", steps: [], fix: "Check it.", route: "/go", param: "to" }] }
        : { says: "holds", why: "Nothing checks it.", path: "", quote: "" };
      return { text: JSON.stringify(answer), finishReason: "stop" } as GeneratorModelResult;
    };
    await draw({ modelId: "scripted/readers", generate: step, generateStep: step });
    await screen.findByRole("button", { name: "Show me a sample" });
    // The files were written after the first read of the folder.
    fireEvent.click(await screen.findByRole("button", { name: "Review repo" }, { timeout: 9_000 }));
    fireEvent.click(await screen.findByRole("button", { name: /Links can send people anywhere/ }, { timeout: 9_000 }));
    // The address comes first, and only for an app that is the user's own.
    fireEvent.change(screen.getByLabelText(/Where does your app answer/), { target: { value: "example.com" } });
    expect((screen.getByRole("button", { name: "Use this address" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/This is my own app/));
    press("Use this address");
    expect((await screen.findByRole("alert")).textContent).toContain("Only an app on this computer");
    fireEvent.change(screen.getByLabelText(/Where does your app answer/), { target: { value: "localhost:1" } });
    press("Use this address");
    // The exact request is on screen before it can be sent.
    expect((await screen.findByText(/GET http:\/\/localhost:1\/go\?to=/)).textContent).toContain("security-review.invalid");
    fireEvent.click(await screen.findByRole("button", { name: "Send request" }));
    expect((await screen.findAllByText(/Nothing answers at http:\/\/localhost:1/, {}, { timeout: 9_000 })).length).toBeGreaterThan(0);

    press("Accept the risk");
    const form = screen.getByLabelText(/Why is the risk acceptable/);
    expect((screen.getByRole("button", { name: "Accept the risk" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(form, { target: { value: "Internal tool" } });
    press("Accept the risk");
    await waitFor(() => expect(within(screen.getByRole("article")).getByText("Risk accepted")).toBeTruthy());
    await waitFor(() => expect(screen.getByText("Nothing open")).toBeTruthy(), { timeout: 12_000 });
  }, 40_000);
});
