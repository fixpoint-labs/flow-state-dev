// @vitest-environment happy-dom
/**
 * The Settings and Kits screens, drawn against a real app folder's server (in process): what a
 * person changes there lands in the folder's files and nothing else, a key is never shown back, a
 * setting a variable pins is shown but not offered, and a kit file is read and shown before it is
 * installed. Kits' screens are drawn in a boundary: one that throws says which kit, in its place.
 * The page's runtime gives a kit every name `@flow-state-dev/teammates/ui` exports.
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
import { UI_EXPORTS } from "../sdk/ui";
import { AppProvider } from "../src/app";
import { KitsScreen } from "../src/components/KitsScreen";
import { SettingsScreen } from "../src/components/SettingsScreen";
import { KitScreen, KitScreensProvider } from "../src/components/kit-ui/screens";
import { KIT_UI } from "../src/components/kit-ui/runtime";
import { offerKitFile } from "../src/lib/incoming-kit";
import { initAppFolder } from "../server/init";
import { createKit, packKit } from "../server/kits/share";
import { openTeammatesApp } from "../server/open";
import { readSettings } from "../server/settings";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  cleanup();
  for (const step of cleanups.splice(0).reverse()) await step();
});

const LOAD = { timeout: 10_000 };
// Each case opens an app folder's server: its first read takes seconds under a full suite.
vi.setConfig({ testTimeout: 40_000 });

/** An app folder opened in process, and `ui` drawn over its server. */
async function drawn(ui: React.ReactElement, { env = {}, before, restart }: { env?: Record<string, string>; before?: (appDir: string) => Promise<unknown> | void; restart?: () => void } = {}) {
  const root = mkdtempSync(join(tmpdir(), "teammates-screens-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const appDir = join(root, "app");
  await initAppFolder(appDir);
  await before?.(appDir);
  const app = await openTeammatesApp(appDir, { env: { PATH: process.env.PATH, ...env }, modelResolver: scriptedModels({}) as never, ...(restart === undefined ? {} : { restart }) });
  cleanups.push(() => app.state.dispose().catch(() => {}));
  const loopback = createInProcessFetch(app.state as never) as unknown as typeof fetch;
  const connection = { basePath: "", fetcher: ((input, init) => loopback(input, init)) as typeof fetch };
  const client = createClient({ userId: app.settings.user, baseUrl: "", fetcher: connection.fetcher });
  render(
    <AppProvider client={client} connection={connection} pollIntervalMs={100}>
      <KitScreensProvider>{ui}</KitScreensProvider>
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

  it("follows the server to the port a saved change moves it to, when Restart now starts it there", async () => {
    // The server the restart starts, on the port the person saves: something that answers there. A
    // browser takes the page's no-cors probe's opaque answer; happy-dom wants the header to let it through.
    const next = createServer((_, res) => res.writeHead(200, { "access-control-allow-origin": "*" }).end("ok"));
    await new Promise<void>((done) => next.listen(0, "127.0.0.1", done));
    cleanups.push(() => new Promise<void>((done) => next.close(() => done())));
    const port = (next.address() as AddressInfo).port;
    const { happyDOM } = window as unknown as { happyDOM: { setURL(url: string): void } };
    const before = window.location.href;
    happyDOM.setURL("http://127.0.0.1:4400/?screen=settings");
    cleanups.push(() => happyDOM.setURL(before));
    const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});
    cleanups.push(() => assign.mockRestore());
    // The old server never comes back: a restart that moved the port leaves nothing at the page's address.
    await drawn(<SettingsScreen />, { restart: () => {} });
    fireEvent.change(await screen.findByLabelText("Port", undefined, LOAD), { target: { value: String(port) } });
    fireEvent.click(within(screen.getByRole("form", { name: "Server" })).getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Restart now" }, LOAD));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`http://127.0.0.1:${port}/?screen=settings`), { timeout: 10_000 });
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

describe("the Kits screen", () => {
  it("lists the kits and turns one off", async () => {
    const { appDir } = await drawn(<KitsScreen onOpenPage={() => {}} />, { before: (dir) => createKit(dir, "standup", { description: "Runs the daily standup." }) });
    const card = await screen.findByRole("article", { name: "standup" }, LOAD);
    expect(within(card).getByText("Runs the daily standup.")).toBeTruthy();
    expect(within(card).getByRole("link", { name: "Export standup" }).getAttribute("href")).toBe("api/flows/teammates-kits/standup.teammates-kit");
    expect(within(screen.getByRole("article", { name: "starter" })).queryByRole("button", { name: /Remove/ })).toBeNull();
    fireEvent.click(within(card).getByRole("switch", { name: "Run standup" }));
    await waitFor(() => expect(readSettings(appDir).disabledKits).toEqual(["standup"]), LOAD);
    await waitFor(() => expect(within(screen.getByRole("article", { name: "standup" })).getByRole("switch").getAttribute("aria-checked")).toBe("false"), LOAD);
  });

  it("reads an offered kit file and shows what it adds before installing it", async () => {
    const { appDir, root } = await drawn(<KitsScreen onOpenPage={() => {}} />);
    const friend = join(root, "friend");
    await initAppFolder(friend);
    await createKit(friend, "standup", { description: "Runs the daily standup." });
    const packed = await packKit(friend, "standup", join(root, "packed"));
    await screen.findByRole("article", { name: "starter" }, LOAD);

    act(() => offerKitFile(new File([readFileSync(packed.file)], "standup-0.1.0.teammates-kit")));
    const offer = await screen.findByRole("region", { name: "Install standup?" }, LOAD);
    expect(within(offer).getByText("1 teammate")).toBeTruthy();
    expect(within(offer).getByText(packed.sha256)).toBeTruthy();
    // Nothing is written until Install.
    expect(readSettings(appDir).disabledKits).toBeUndefined();
    expect(screen.queryByRole("article", { name: "standup" })).toBeNull();

    fireEvent.click(within(offer).getByRole("button", { name: "Install" }));
    expect(await screen.findByRole("article", { name: "standup" }, LOAD)).toBeTruthy();
    expect(readFileSync(join(appDir, "kits", "kits.lock.json"), "utf8")).toContain(packed.sha256);
  });

  it("says why a file isn't a kit, writing nothing", async () => {
    await drawn(<KitsScreen onOpenPage={() => {}} />);
    await screen.findByRole("article", { name: "starter" }, LOAD);
    act(() => offerKitFile(new File(["not a kit"], "notes.txt")));
    expect(await screen.findByText(/notes.txt isn't a kit/, undefined, LOAD)).toBeTruthy();
  });
});

describe("kits' screens in the page", () => {
  it("draws a screen that throws as a box naming its kit, in its place", async () => {
    const Broken = () => {
      throw new Error("no data yet");
    };
    const quiet = console.error;
    console.error = () => {};
    cleanups.push(() => void (console.error = quiet));
    render(<KitScreen screen={{ key: "kit:notes/today", kit: "notes", id: "today", label: "Today", component: Broken }} props={{}} />);
    const box = screen.getByRole("alert");
    expect(box.textContent).toContain("Today, from the notes kit, stopped.");
    expect(box.textContent).toContain("no data yet");
  });

  it("gives a kit every name the UI SDK exports", () => {
    expect(Object.keys(KIT_UI).sort()).toEqual([...UI_EXPORTS].sort());
  });
});
