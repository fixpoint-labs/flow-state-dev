// @vitest-environment happy-dom
/**
 * The Settings screen, drawn against a real app folder's server (in process): what a person changes
 * there lands in the folder's settings and keys and nothing else, a key is never shown back, and a
 * setting a variable pins is shown but not offered.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@flow-state-dev/client";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scriptedModels } from "../../../labs/test-support/contract";
import { AppProvider } from "../src/app";
import { SettingsScreen } from "../src/components/SettingsScreen";
import { initAppFolder } from "../server/init";
import { openTeammatesApp } from "../server/open";
import { readSettings } from "../server/settings";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  cleanup();
  for (const step of cleanups.splice(0).reverse()) await step();
});

const LOAD = { timeout: 10_000 };
/** The page's stylesheet, as a build names it: a content hash only that build has. */
const STYLESHEET = "/assets/index-t3ammat5.css";
// Each case opens an app folder's server: its first read takes seconds under a full suite.
vi.setConfig({ testTimeout: 40_000 });

/** An app folder opened in process, and `ui` drawn over its server. */
async function drawn(ui: React.ReactElement, { env = {}, restart }: { env?: Record<string, string>; restart?: () => void } = {}) {
  const root = mkdtempSync(join(tmpdir(), "teammates-screens-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const appDir = join(root, "app");
  await initAppFolder(appDir);
  const app = await openTeammatesApp(appDir, { env: { PATH: process.env.PATH, ...env }, modelResolver: scriptedModels({}) as never, ...(restart === undefined ? {} : { restart }) });
  cleanups.push(() => app.state.dispose().catch(() => {}));
  const loopback = createInProcessFetch(app.state as never) as unknown as typeof fetch;
  const connection = { basePath: "", fetcher: ((input, init) => loopback(input, init)) as typeof fetch };
  const client = createClient({ userId: app.settings.user, baseUrl: "", fetcher: connection.fetcher });
  render(
    <AppProvider client={client} connection={connection} pollIntervalMs={100}>
      {ui}
    </AppProvider>,
  );
  return { appDir, root };
}

describe("the Settings screen", () => {
  it("saves a changed setting to teammates.json, and says it waits for a restart", async () => {
    const { appDir } = await drawn(<SettingsScreen />);
    const name = await screen.findByLabelText("Team name", undefined, LOAD);
    fireEvent.change(name, { target: { value: "Acme" } });
    // The view keeps polling while a person types: an answer that hasn't changed leaves the edit alone.
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect((name as HTMLInputElement).value).toBe("Acme");
    fireEvent.click(within(screen.getByRole("form", { name: "Team" })).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(readSettings(appDir).name).toBe("Acme"), LOAD);
    expect(await screen.findByText(/Restart Teammates where it runs to apply them/, undefined, LOAD)).toBeTruthy();
  });

  /**
   * Save the port of a server `answer` runs, then *Restart now*, on a page that loads its stylesheet
   * from `STYLESHEET`. The old server never comes back: a restart that moved the port leaves nothing at
   * the page's address. Resolves with the page's `location.assign` spy.
   */
  async function restartOnto(answer: Parameters<typeof createServer>[1]) {
    // A browser takes a cross-origin answer it can't read without asking; happy-dom wants the header first.
    const next = createServer((req, res) => (res.setHeader("access-control-allow-origin", "*"), answer!(req, res)));
    await new Promise<void>((done) => next.listen(0, "127.0.0.1", done));
    cleanups.push(() => new Promise<void>((done) => next.close(() => done())));
    const port = (next.address() as AddressInfo).port;
    const { happyDOM } = window as unknown as { happyDOM: { setURL(url: string): void } };
    const before = window.location.href;
    happyDOM.setURL("http://127.0.0.1:4400/?screen=settings");
    cleanups.push(() => happyDOM.setURL(before));
    const own = Object.assign(document.createElement("link"), { rel: "stylesheet", href: STYLESHEET });
    document.head.append(own);
    cleanups.push(() => own.remove());
    const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});
    cleanups.push(() => assign.mockRestore());
    await drawn(<SettingsScreen />, { restart: () => {} });
    fireEvent.change(await screen.findByLabelText("Port", undefined, LOAD), { target: { value: String(port) } });
    fireEvent.click(within(screen.getByRole("form", { name: "Server" })).getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Restart now" }, LOAD));
    return { assign, port };
  }

  it("follows the server to the port a saved change moves it to, when Restart now starts Teammates there", async () => {
    // Teammates on the new port serves the page's own stylesheet, the file only its build has.
    const { assign, port } = await restartOnto((req, res) => (req.url === STYLESHEET ? res.writeHead(200, { "content-type": "text/css" }).end("body{}") : res.writeHead(404).end()));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`http://127.0.0.1:${port}/?screen=settings`), { timeout: 10_000 });
  });

  // Teammates failed to take the port, and the supervisor put it back where it was; another app holds
  // the new one, and answers its own health route but has no file of Teammates' build.
  it("doesn't follow to the new port when what answers there isn't Teammates", async () => {
    const { assign } = await restartOnto((req, res) => (req.url === "/healthz" ? res.writeHead(200, { "content-type": "text/plain" }).end("ok") : res.writeHead(404, { "content-type": "text/html" }).end("<h1>Not found</h1>")));
    await act(() => new Promise((resolve) => setTimeout(resolve, 4_000)));
    expect(assign).not.toHaveBeenCalled();
  });

  it("keeps what a person types the moment the screen appears, before React has run its effects", async () => {
    // Type in the same task the fields reach the page: a slow machine leaves that gap open, and an
    // effect that "resets" the group to the values it mounted with would write over the edit.
    const typed = new Promise<HTMLInputElement>((resolve) => {
      const watcher = new MutationObserver(() => {
        const name = document.querySelector<HTMLInputElement>('input[aria-label="Team name"]');
        if (name === null) return;
        watcher.disconnect();
        fireEvent.change(name, { target: { value: "Acme" } });
        resolve(name);
      });
      watcher.observe(document.body, { childList: true, subtree: true });
    });
    await drawn(<SettingsScreen />);
    const name = await typed;
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(name.value).toBe("Acme");
  });

  it("keeps what a person typed while the settings change elsewhere, as another group's save does", async () => {
    const { appDir } = await drawn(<SettingsScreen />);
    const name = (await screen.findByLabelText("Team name", undefined, LOAD)) as HTMLInputElement;
    fireEvent.change(name, { target: { value: "Acme" } });
    writeFileSync(join(appDir, ".env.local"), "OPENAI_API_KEY=sk-elsewhere\n");
    await screen.findByRole("button", { name: "Remove OpenAI key" }, LOAD);
    expect(name.value).toBe("Acme");
  });

  it("shows a setting a variable pins without offering it, naming the variable", async () => {
    await drawn(<SettingsScreen />, { env: { TEAMMATES_MODEL: "openai/gpt-6-luna" } });
    const model = (await screen.findByLabelText("Model", undefined, LOAD)) as HTMLInputElement;
    expect(model.disabled).toBe(true);
    expect(model.value).toBe("openai/gpt-6-luna");
    expect(screen.getByText(/Set by TEAMMATES_MODEL where Teammates was started/)).toBeTruthy();
  });

  it("saves a key to .env.local and shows it as set, never its value", async () => {
    const { appDir } = await drawn(<SettingsScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Add OpenAI key" }, LOAD));
    fireEvent.change(screen.getByLabelText("OPENAI_API_KEY"), { target: { value: "sk-from-the-screen" } });
    fireEvent.click(within(screen.getByRole("form", { name: "OpenAI key" })).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(readFileSync(join(appDir, ".env.local"), "utf8")).toMatch(/^OPENAI_API_KEY=sk-from-the-screen$/m), LOAD);
    await screen.findByRole("button", { name: "Remove OpenAI key" }, LOAD);
    expect(document.body.textContent).not.toContain("sk-from-the-screen");
  });

  it("offers Sign out only behind teammates serve's sign-in, posting to its route", async () => {
    await drawn(<SettingsScreen />);
    await screen.findByLabelText("Team name", undefined, LOAD);
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    cleanup();
    const meta = document.head.appendChild(Object.assign(document.createElement("meta"), { name: "teammates-sign-in", content: "1" }));
    try {
      await drawn(<SettingsScreen />);
      const out = await screen.findByRole("button", { name: "Sign out" }, LOAD);
      expect(out.closest("form")!.getAttribute("action")).toBe("sign-out");
      expect(out.closest("form")!.getAttribute("method")).toBe("post");
    } finally {
      meta.remove();
    }
  });
});
