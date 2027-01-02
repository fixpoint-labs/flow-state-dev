// @vitest-environment happy-dom
/**
 * The Settings screen, drawn against a real folder's server (in process), over the app kit's admin
 * flow: what a person changes there lands in the folder's `settings.json` → `workstation` and the
 * folder's key file (keys are per install) and nothing else, a key is never shown back, and a
 * setting a variable pins is shown but not offered. One section shows at a time; one bar saves the
 * changes made in every section together.
 */
import { vi } from "vitest";
// The app reads the launch environment once, on import: the keys of whoever runs this would show as set.
vi.hoisted(() => {
  for (const name of Object.keys(process.env)) if (name.endsWith("_API_KEY")) delete process.env[name];
});
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { grantTrust, openAppFolder } from "@flow-state-dev/app/host";
import { DIRECT_API_KEY_NAMES } from "@flow-state-dev/core/harness";
import { APP_START_SECRET_HEADER, signInMeta } from "@flow-state-dev/app/react";
import { createClient } from "@flow-state-dev/client";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { scriptedModels } from "../../../labs/test-support/contract";
import { AppProvider } from "../src/app";
import { SettingsScreen } from "../src/components/SettingsScreen";
import { SEARCH_KEYS } from "../src/lib/search-keys";
import { workstationApp } from "../server/app";
import { canReply, enabledModels } from "../server/model-list";
import { DEFAULT_MODEL } from "../server/work-models";
import { workstation } from "../kit.mts";

/** The spelling with a dot, `claude-opus-5.6`, as OpenRouter and Vercel list it. */
const dotted = (model: string) => model.replace(/-(\d+)$/, ".$1");

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  cleanup();
  // The open section is kept in the page's address; each case starts from none.
  window.history.replaceState(null, "", "/");
  for (const step of cleanups.splice(0).reverse()) await step();
});

/** A home of the tests' own: the trust record is under it, and `~/.flow-state/.env`, which holds no keys. */
const HOME = mkdtempSync(join(tmpdir(), "workstation-screens-home-"));
const homeBefore = process.env.HOME;
beforeAll(() => {
  process.env.HOME = HOME;
});
afterAll(() => {
  process.env.HOME = homeBefore;
  rmSync(HOME, { recursive: true, force: true });
});
/** The install's key file, where the screen saves keys: the folder's `.flow-state/.env`. */
const keyFile = (root: string) => join(root, ".flow-state", ".env");

const LOAD = { timeout: 10_000 };
// Each case opens a folder's server: its first read takes seconds under a full suite.
vi.setConfig({ testTimeout: 40_000 });

/** Every file under `dir` whose bytes hold `text`. */
function filesHolding(dir: string, text: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((entry) => join(dir, entry))
    .filter((path) => statSync(path).isFile() && readFileSync(path).includes(text));
}

/** The folder's own `workstation` settings, as saved. */
const savedSettings = (root: string) => (JSON.parse(readFileSync(join(root, ".flow-state", "settings.json"), "utf8")) as { workstation?: Record<string, unknown> }).workstation ?? {};

/** A trusted repository opened in process as `flow-state start` opens it, and `ui` drawn over its server. */
async function drawn(ui: React.ReactElement, { launch = {}, secret, settings, used, scripted = false }: { /** Coding agents that run no model and list two each, in place of the machine's. */ scripted?: boolean; launch?: Record<string, string>; secret?: string; settings?: Record<string, unknown>; /** What the usage view answers for the accounts, in place of the empty folder's none. */ used?: object[] } = {}) {
  const root = mkdtempSync(join(tmpdir(), "workstation-screens-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  mkdirSync(join(root, ".flow-state"));
  writeFileSync(join(root, ".flow-state", "settings.json"), `${JSON.stringify(settings === undefined ? {} : { workstation: settings })}\n`);
  await grantTrust(root, [workstation]);
  const opened = await openAppFolder({ app: "workstation", kit: workstation, workingRoot: root, principals: "single", write: () => {}, ...(secret === undefined ? {} : { startSecret: secret }) });
  const state = await workstationApp({ ...opened, launchEnv: { ...opened.launchEnv, ...launch } }, { modelResolver: scriptedModels({}) as never, ...(scripted ? { scriptedHarnessStepMs: 1 } : {}) });
  cleanups.push(() => state.dispose().catch(() => {}));
  const loopback = createInProcessFetch(state as never) as unknown as typeof fetch;
  const asked: string[] = [];
  const served = (async (input, init) => {
    asked.push(input instanceof Request ? input.url : String(input));
    const answer = await loopback(input, init);
    if (used === undefined || !answer.headers.get("content-type")?.includes("json")) return answer;
    return new Response((await answer.text()).replace('"accounts":[]', `"accounts":${JSON.stringify(used)}`), { status: answer.status, headers: answer.headers });
  }) as typeof fetch;
  const connection = { basePath: "", fetcher: ((input, init) => served(input, secret === undefined ? init : { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), [APP_START_SECRET_HEADER]: secret } })) as typeof fetch };
  const client = createClient({ userId: "you", baseUrl: "", fetcher: connection.fetcher });
  const within = (next: React.ReactElement) => (
    <AppProvider client={client} connection={connection} pollIntervalMs={100}>
      {next}
    </AppProvider>
  );
  const view = render(within(ui));
  return { root, /** Every address the page has read, in order. */ asked, rerender: (next: React.ReactElement) => view.rerender(within(next)) };
}


/** Open the screen's section `name` from its list, once the screen has read the settings. */
const openSection = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }, LOAD));
/** The one bar's Save, which saves every section's changes. */
const saveAll = () => fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
/** The row of the setting `label`, with its Changed mark. */
const drawnSetting = (label: string) => document.querySelector(`[data-setting="${label}"]`)!;

describe("the Settings screen", () => {
  it("saves a changed setting to the folder's settings.json, and says it waits for a restart", async () => {
    const { root } = await drawn(<SettingsScreen />);
    const name = await screen.findByLabelText("Team name", undefined, LOAD);
    fireEvent.change(name, { target: { value: "Acme" } });
    // The view keeps polling while a person types: an answer that hasn't changed leaves the edit alone.
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect((name as HTMLInputElement).value).toBe("Acme");
    saveAll();
    await waitFor(() => expect(savedSettings(root).name).toBe("Acme"), LOAD);
    expect(await screen.findByText(/Settings changed since this server started/, undefined, LOAD)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Restart now" })).toBeTruthy();
  });

  // One section at a time is only quicker if nothing typed in one is lost by opening another, and one Save means every change in one write.
  it("counts the changes in every section on one bar, marks each row Changed, and Discard puts them all back", async () => {
    const { root } = await drawn(<SettingsScreen />);
    fireEvent.change(await screen.findByLabelText("Team name", undefined, LOAD), { target: { value: "Acme" } });
    expect(screen.queryByText("Changed")).not.toBeNull();
    await openSection("Coding");
    fireEvent.change(screen.getByLabelText("Setup command"), { target: { value: "pnpm install" } });
    const bar = document.querySelector("[data-settings-bar]")!;
    expect(bar.textContent).toContain("2 unsaved changes in Team, Coding");
    expect(drawnSetting("Setup command").textContent).toContain("Changed");
    expect(drawnSetting("Checks").textContent).not.toContain("Changed");
    await openSection("Team");
    expect((screen.getByLabelText("Team name") as HTMLInputElement).value).toBe("Acme");
    expect(drawnSetting("Team name").textContent).toContain("Changed");
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect((screen.getByLabelText("Team name") as HTMLInputElement).value).toBe("");
    expect(document.querySelector("[data-settings-bar]")).toBeNull();
    expect(savedSettings(root)).toEqual({});
  });

  it("saves the changes made in two sections in one save", async () => {
    const { root } = await drawn(<SettingsScreen />);
    fireEvent.change(await screen.findByLabelText("Team name", undefined, LOAD), { target: { value: "Acme" } });
    await openSection("Coding");
    fireEvent.change(screen.getByLabelText("Setup command"), { target: { value: "pnpm install" } });
    saveAll();
    await waitFor(() => expect(savedSettings(root)).toEqual({ name: "Acme", setup: "pnpm install" }), LOAD);
    await waitFor(() => expect(drawnSetting("Setup command").textContent).not.toContain("Changed"), LOAD);
    expect(document.querySelector("[data-settings-bar]")?.textContent).not.toContain("unsaved");
  });

  it("opens the Plugins screen from Manage elsewhere, saying how many are installed", async () => {
    const opened = vi.fn();
    await drawn(<SettingsScreen onOpenPlugins={opened} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Plugins/ }, LOAD));
    expect(opened).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: /^Plugins/ }).textContent).toContain("0 installed");
    cleanup();
    await drawn(<SettingsScreen />);
    await screen.findByLabelText("Team name", undefined, LOAD);
    expect(screen.queryByRole("button", { name: /^Plugins/ })).toBeNull();
  });

  // A reload (Restart's included) or a link lands on the section that was open, not back on Team.
  it("opens on the section the address names, and keeps the one picked in the address", async () => {
    window.history.replaceState(null, "", "/?screen=settings&section=accounts");
    try {
      await drawn(<SettingsScreen />);
      expect(await screen.findByRole("region", { name: "Harnesses" }, LOAD)).toBeTruthy();
      expect(screen.queryByLabelText("Team name")).toBeNull();
      await openSection("Coding");
      expect(new URLSearchParams(window.location.search).get("section")).toBe("coding");
      expect(new URLSearchParams(window.location.search).get("screen")).toBe("settings");
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("applies a changed list of models at once on a page that holds the start secret, and waits for a restart on one that doesn't", async () => {
    const changeModels = async (root: string) => {
      await openSection("Models");
      const typed = await screen.findByLabelText("Add another model", undefined, LOAD);
      fireEvent.change(typed, { target: { value: "openai/new" } });
      fireEvent.keyDown(typed, { key: "Enter" });
      saveAll();
      await waitFor(() => expect(savedSettings(root).modelsAdded).toEqual(["openai/new"]), LOAD);
      await screen.findByText(/^Saved/, undefined, LOAD);
      await act(() => new Promise((resolve) => setTimeout(resolve, 500))); // The status line reads the server again.
    };
    await changeModels((await drawn(<SettingsScreen />, { secret: "s3cret" })).root);
    expect(screen.queryByText(/Settings changed since this server started/)).toBeNull();
    cleanup();
    await changeModels((await drawn(<SettingsScreen />)).root);
    expect(screen.getByText(/Settings changed since this server started/)).toBeTruthy();
  });

  it("has no setting for the coding agent: each teammate's coders say it", async () => {
    await drawn(<SettingsScreen />);
    await openSection("Coding");
    await screen.findByLabelText("Setup command", undefined, LOAD);
    expect(screen.queryByLabelText("Coding agent")).toBeNull();
  });

  const select = async (label: string) => (await screen.findByLabelText(label, undefined, LOAD)) as HTMLSelectElement;
  const choices = (field: HTMLSelectElement) => [...field.options].map((option) => option.value);

  // Nobody should have to know how a model's id is spelled to choose one: every field that takes a model is a choice.
  it("offers the shipped models in every field that takes a model, and says what an empty one runs on", async () => {
    const { root } = await drawn(<SettingsScreen />);
    const shipped = ["", ...enabledModels({ model: DEFAULT_MODEL }).filter(canReply)];
    await openSection("Accounts");
    expect(choices(await select("Add a backup model"))).toEqual(shipped);
    await openSection("Models");
    const plan = await select("Planning");
    for (const label of ["Team model", "Small helper jobs", "Planning", "Combining sources", "Writing code", "Hard questions"]) {
      const field = await select(label);
      expect(field.tagName).toBe("SELECT");
      expect(choices(field)).toEqual(shipped);
    }
    expect(plan.options[0]!.textContent).toBe("The team's model · GPT-6 Luna");
    fireEvent.change(plan, { target: { value: "anthropic/claude-opus-5-6" } });
    saveAll();
    await waitFor(() => expect(savedSettings(root)).toEqual({ planModel: "anthropic/claude-opus-5-6" }), LOAD);
  });

  // An install saves only what it changed, so it gets the next release's models without anyone adding them.
  it("turns a shipped model off everywhere, saving only that, and on again", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Models");
    const plan = await select("Planning");
    const opus = () => screen.getByRole("checkbox", { name: "Claude Opus 5.6" }) as HTMLInputElement;
    expect(opus().checked).toBe(true);
    fireEvent.click(opus());
    saveAll();
    await waitFor(() => expect(savedSettings(root)).toEqual({ modelsOff: ["anthropic/claude-opus-5-6"] }), LOAD);
    await waitFor(() => expect(choices(plan)).not.toContain("anthropic/claude-opus-5-6"), LOAD);
    await waitFor(() => expect(opus().disabled).toBe(false), LOAD);
    fireEvent.click(opus());
    saveAll();
    await waitFor(() => expect(savedSettings(root)).toEqual({}), LOAD);
    expect((screen.getByRole("checkbox", { name: "GPT-6 Luna" }) as HTMLInputElement).disabled).toBe(true); // The team answers on it.
  });

  // The server refuses to start on either bad id, so adding one would take the next restart down with it.
  it("adds a model we don't ship by its id, refusing one that isn't an id, and removes it", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Models");
    const plan = await select("Planning");
    const box = screen.getByLabelText("Add another model");
    for (const refused of ["intent/chat", "claude-opus-5-6", "openrouter:acme/one"]) {
      fireEvent.change(box, { target: { value: refused } });
      fireEvent.keyDown(box, { key: "Enter" });
      expect(screen.getByRole("alert").textContent).toContain("maker/model");
    }
    fireEvent.change(box, { target: { value: "moonshotai/kimi-k3.1-pro" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    saveAll();
    await waitFor(() => expect(savedSettings(root)).toEqual({ modelsAdded: ["moonshotai/kimi-k3.1-pro"] }), LOAD);
    await waitFor(() => expect(choices(plan)).toContain("moonshotai/kimi-k3.1-pro"), LOAD);
    const remove = () => screen.getByRole("button", { name: "Remove moonshotai/kimi-k3.1-pro" }) as HTMLButtonElement;
    await waitFor(() => expect(remove().disabled).toBe(false), LOAD);
    fireEvent.click(remove());
    saveAll();
    await waitFor(() => expect(savedSettings(root)).toEqual({}), LOAD);
  });

  // Older settings hold typed ids: the screen must not lose one, or show a second row for the same model.
  it("keeps a saved model that isn't enabled as the current choice, and reads either spelling of a version", async () => {
    await drawn(<SettingsScreen />, { settings: { model: "acme/one", planModel: dotted("anthropic/claude-opus-5-6"), codeModel: "openai/gpt-6-2-sol" } });
    await openSection("Models");
    expect((await select("Planning")).selectedOptions[0]!.textContent).toContain("Claude Opus 5.6");
    const code = await select("Writing code");
    // Only Anthropic's versions have two spellings: this is not the shipped openai/gpt-6.2-sol.
    expect(code.value).toBe("openai/gpt-6-2-sol");
    expect(code.selectedOptions[0]!.textContent).toBe("openai/gpt-6-2-sol · not an enabled model");
  });

  // `models` is written by hand: the screen turns its models on and off without rewriting it.
  it("starts the list from the models setting, offers the shipped ones to turn on, and leaves the setting as written", async () => {
    const models = ["openai/gpt-6-luna", "openai/gpt-6.2-sol", "acme/one"];
    const { root } = await drawn(<SettingsScreen />, { settings: { models } });
    await openSection("Models");
    const plan = await select("Planning");
    expect(choices(plan)).toEqual(["", ...models]);
    const tick = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
    expect([tick("GPT-6.2 Sol").checked, tick("acme/one").checked, tick("Claude Opus 5.6").checked]).toEqual([true, true, false]);
    fireEvent.click(tick("acme/one"));
    fireEvent.click(tick("Claude Opus 5.6"));
    saveAll();
    await waitFor(() => expect(savedSettings(root)).toEqual({ models, modelsOff: ["acme/one"], modelsAdded: ["anthropic/claude-opus-5-6"] }), LOAD);
    // Turned back, nothing is left of either change. The screen has read the save once nothing is left to save.
    await waitFor(() => expect([tick("acme/one").disabled, screen.queryByRole("button", { name: "Save changes" })]).toEqual([false, null]), LOAD);
    fireEvent.click(tick("acme/one"));
    fireEvent.click(tick("Claude Opus 5.6"));
    saveAll();
    await waitFor(() => expect(savedSettings(root)).toEqual({ models }), LOAD);
  });

  it("keeps the model the team leaves on the list when we don't ship it", async () => {
    const { root } = await drawn(<SettingsScreen />, { settings: { model: "acme/one" } });
    await openSection("Models");
    fireEvent.change(await select("Team model"), { target: { value: "openai/gpt-6.2-sol" } });
    saveAll();
    await waitFor(() => expect(savedSettings(root)).toEqual({ model: "openai/gpt-6.2-sol", modelsAdded: ["acme/one"] }), LOAD);
  });

  // A folder's copy of a list stops it following the user settings, so only the list that changed is saved.
  it("changes one list without copying the other from the user settings", async () => {
    mkdirSync(join(HOME, ".flow-state"), { recursive: true });
    const userSettings = join(HOME, ".flow-state", "settings.json");
    writeFileSync(userSettings, JSON.stringify({ workstation: { modelsOff: ["anthropic/claude-opus-5-6"], modelsAdded: ["acme/one"] } }));
    cleanups.push(() => rmSync(userSettings, { force: true }));
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Models");
    fireEvent.change(await screen.findByLabelText("Add another model", undefined, LOAD), { target: { value: "acme/two" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    saveAll();
    await waitFor(() => expect(savedSettings(root)).toEqual({ modelsAdded: ["acme/one", "acme/two"] }), LOAD);
  });

  // The folder's list wins over the user settings', so emptying it must save an empty one or the user's comes back.
  it("empties a list the user settings fill", async () => {
    mkdirSync(join(HOME, ".flow-state"), { recursive: true });
    const userSettings = join(HOME, ".flow-state", "settings.json");
    writeFileSync(userSettings, JSON.stringify({ workstation: { backupModels: ["openai/gpt-6.2-sol"] } }));
    cleanups.push(() => rmSync(userSettings, { force: true }));
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Accounts");
    fireEvent.click(await screen.findByRole("button", { name: "Remove GPT-6.2 Sol" }, LOAD));
    saveAll();
    await waitFor(() => expect(savedSettings(root)).toEqual({ backupModels: [] }), LOAD);
    expect(screen.queryByRole("button", { name: "Remove GPT-6.2 Sol" })).toBeNull();
  });

  /** The accounts in the order shown, top first. */
  const orderShown = () => within(screen.getByRole("list", { name: "Order" })).getAllByRole("heading").map((heading) => heading.textContent);

  it("saves the order of accounts as the arrows leave it, with the backup model", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Accounts");
    await screen.findByRole("list", { name: "Order" }, LOAD);
    expect(orderShown()).toEqual(["Your own keys", "OpenRouter", "Vercel AI Gateway"]);
    fireEvent.click(screen.getByRole("button", { name: "Move Vercel AI Gateway up" }));
    expect(orderShown()).toEqual(["Your own keys", "Vercel AI Gateway", "OpenRouter"]);
    for (const value of ["openai/gpt-6.2-sol", "anthropic/claude-opus-5-6"]) fireEvent.change(screen.getByLabelText("Add a backup model"), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Move Claude Opus 5.6 up" }));
    saveAll();
    await waitFor(() => expect(savedSettings(root)).toEqual({ routeOrder: ["direct", "vercel", "openrouter"], backupModels: ["anthropic/claude-opus-5-6", "openai/gpt-6.2-sol"] }), LOAD);
  });

  /** The row for the model `name` in *Enabled models*. */
  const modelEntry = async (name: string) => (await screen.findByRole("checkbox", { name }, LOAD)).closest("li")!;

  it("saves who to try first for a model, and says why a choice can't be followed", async () => {
    const { root } = await drawn(<SettingsScreen />);
    writeFileSync(keyFile(root), "ANTHROPIC_API_KEY=a\nOPENROUTER_API_KEY=o\n");
    await openSection("Models");
    const opus = await modelEntry("Claude Opus 5.6");
    const first = () => screen.getByLabelText("Try first for Claude Opus 5.6");
    fireEvent.change(first(), { target: { value: "vercel" } });
    await waitFor(() => expect(opus.textContent).toContain("Vercel AI Gateway isn't set"), LOAD);
    fireEvent.change(first(), { target: { value: "openrouter" } });
    await waitFor(() => expect(opus.textContent).not.toContain("isn't set"), LOAD);
    saveAll();
    await waitFor(() => expect(savedSettings(root)).toEqual({ routeFirst: { "anthropic/claude-opus-5-6": "openrouter" } }), LOAD);

    await screen.findByText("Saved.", undefined, LOAD);
    await openSection("Accounts");
    fireEvent.click(await screen.findByRole("button", { name: "Never ask OpenRouter" }, LOAD));
    saveAll();
    await waitFor(() => expect(savedSettings(root).routeOrder).toEqual(["direct", "vercel"]), LOAD);
    await openSection("Models");
    const opusAgain = await modelEntry("Claude Opus 5.6");
    await waitFor(() => expect(opusAgain.textContent).toContain("OpenRouter is out of the order"), LOAD);
    expect(savedSettings(root).routeFirst).toEqual({ "anthropic/claude-opus-5-6": "openrouter" });
  });

  // A changed count that won't go away asks the person to save what is already saved.
  it("counts no change once the first account chosen for a model is back to the saved one", async () => {
    await drawn(<SettingsScreen />, { settings: { routeFirst: { "anthropic/claude-opus-5-6": "openrouter", "openai/gpt-6.1-sol": "openrouter" } } });
    await openSection("Models");
    await modelEntry("Claude Opus 5.6");
    const first = screen.getByLabelText("Try first for Claude Opus 5.6");
    fireEvent.change(first, { target: { value: "vercel" } });
    expect(screen.getByText("1 unsaved change")).toBeTruthy();
    fireEvent.change(first, { target: { value: "openrouter" } });
    expect(screen.queryByText("1 unsaved change")).toBeNull();
  });

  // The two settings files can spell one model two ways, and the folder's choice stands.
  it("lets a folder change the first account the user's own settings chose, in either spelling", async () => {
    mkdirSync(join(HOME, ".flow-state"), { recursive: true });
    const userSettings = join(HOME, ".flow-state", "settings.json");
    writeFileSync(userSettings, JSON.stringify({ workstation: { routeFirst: { [dotted("anthropic/claude-opus-5-6")]: "openrouter" } } }));
    cleanups.push(() => rmSync(userSettings, { force: true }));
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Models");
    await modelEntry("Claude Opus 5.6");
    const first = () => screen.getByLabelText<HTMLSelectElement>("Try first for Claude Opus 5.6");
    expect(first().value).toBe("openrouter");
    fireEvent.change(first(), { target: { value: "vercel" } });
    expect(first().value).toBe("vercel");
    saveAll();
    await waitFor(() => expect(savedSettings(root)).toEqual({ routeFirst: { "anthropic/claude-opus-5-6": "vercel" } }), LOAD);
    expect(first().value).toBe("vercel");
  });

  // The user settings sit under the folder's: an empty list has to be saved to turn their models back on.
  it("shows a model the user's own settings turned off as off, and turns it on for this folder", async () => {
    mkdirSync(join(HOME, ".flow-state"), { recursive: true });
    const userSettings = join(HOME, ".flow-state", "settings.json");
    writeFileSync(userSettings, JSON.stringify({ workstation: { modelsOff: [dotted("anthropic/claude-opus-5-6")] } }));
    cleanups.push(() => rmSync(userSettings, { force: true }));
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Models");
    const box = (await screen.findByRole("checkbox", { name: "Claude Opus 5.6" }, LOAD)) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    saveAll();
    await waitFor(() => expect(savedSettings(root)).toEqual({ modelsOff: [] }), LOAD);
  });

  it("moves an account where it is dropped", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Accounts");
    await screen.findByRole("list", { name: "Order" }, LOAD);
    const heading = (name: string) => screen.getByRole("heading", { name });
    fireEvent.dragStart(heading("Vercel AI Gateway").parentElement!);
    fireEvent.dragOver(heading("Your own keys").closest("li")!);
    fireEvent.drop(heading("Your own keys").closest("li")!);
    saveAll();
    await waitFor(() => expect(savedSettings(root).routeOrder).toEqual(["vercel", "direct", "openrouter"]), LOAD);
  });

  // Taking an account out is how a person says never to spend there, so it says so, keeps its key in reach, and comes back.
  it("takes an account out of the order and puts it back, and never leaves the order empty", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Accounts");
    fireEvent.click(await screen.findByRole("button", { name: "Never ask Vercel AI Gateway" }, LOAD));
    expect(screen.getByText("Never asked")).toBeTruthy();
    expect(await screen.findByText("AI_GATEWAY_API_KEY", undefined, LOAD)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Never ask OpenRouter" }));
    expect((screen.getByRole("button", { name: "Never ask Your own keys" }) as HTMLButtonElement).disabled).toBe(true);
    saveAll();
    await waitFor(() => expect(savedSettings(root).routeOrder).toEqual(["direct"]), LOAD);
    // The order can't change while a save is landing.
    const again = () => screen.getByRole("button", { name: "Ask OpenRouter again" }) as HTMLButtonElement;
    await waitFor(() => expect(again().disabled).toBe(false), LOAD);
    fireEvent.click(again());
    expect(orderShown()).toEqual(["Your own keys", "OpenRouter"]);
    saveAll();
    await waitFor(() => expect(savedSettings(root).routeOrder).toEqual(["direct", "openrouter"]), LOAD);
  });

  // One list let a person read "Anthropic" and "Claude Code" as one key: each key sits under its one job.
  it("shows each key in one section, by what uses it", async () => {
    await drawn(<SettingsScreen />);
    await openSection("Accounts");
    await screen.findByText("ANTHROPIC_API_KEY", undefined, LOAD);
    const keysIn = (section: string) => [...screen.getByRole("region", { name: section }).querySelectorAll("p")].map((p) => p.textContent ?? "").filter((text) => /^[A-Z_]+$/.test(text));
    expect(keysIn("Direct API").sort()).toEqual([...DIRECT_API_KEY_NAMES].sort());
    expect(keysIn("Harnesses")).toEqual(["CLAUDE_CODE_API_KEY", "CODEX_API_KEY", "CURSOR_API_KEY"]);
    expect(keysIn("Web search")).toEqual(Object.keys(SEARCH_KEYS));
    expect(keysIn("Other services")).toEqual(["GITHUB_TOKEN"]);
  });

  // Researcher said "Web search has no provider here" and Settings had nowhere to set one.
  it("saves a web search provider's key into the folder's key file", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Accounts");
    fireEvent.click(await screen.findByRole("button", { name: "Add Tavily key" }, LOAD));
    fireEvent.change(screen.getByLabelText("TAVILY_API_KEY"), { target: { value: "tvly-for-search" } });
    fireEvent.click(within(screen.getByRole("form", { name: "Tavily key" })).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(readFileSync(keyFile(root), "utf8").trim()).toBe("TAVILY_API_KEY=tvly-for-search"), LOAD);
    await screen.findByRole("button", { name: "Remove Tavily key" }, LOAD);
  });

  it("saves Claude Code's own key apart from the Anthropic one", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Accounts");
    fireEvent.click(await screen.findByRole("button", { name: "Add Claude Code key" }, LOAD));
    fireEvent.change(screen.getByLabelText("CLAUDE_CODE_API_KEY"), { target: { value: "sk-for-coding" } });
    fireEvent.click(within(screen.getByRole("form", { name: "Claude Code key" })).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(readFileSync(keyFile(root), "utf8").trim()).toBe("CLAUDE_CODE_API_KEY=sk-for-coding"), LOAD);
    await screen.findByRole("button", { name: "Remove Claude Code key" }, LOAD);
  });

  it("says a coding agent with no key and no sign-in isn't set up, and what to do", async () => {
    vi.stubEnv("CODEX_API_KEY", "");
    vi.stubEnv("CODEX_HOME", mkdtempSync(join(HOME, "codex-")));
    try {
      await drawn(<SettingsScreen />);
      await openSection("Accounts");
      const codex = (await screen.findByText("CODEX_API_KEY", undefined, LOAD)).closest("li")!;
      await waitFor(() => expect(codex.textContent).toContain("Not set up"), { timeout: 30_000 });
      expect(codex.textContent).toContain("codex login");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("says a saved check applies only once init confirms it", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Coding");
    fireEvent.change(await screen.findByLabelText("Checks", undefined, LOAD), { target: { value: "pnpm test" } });
    saveAll();
    await waitFor(() => expect(savedSettings(root).checks).toEqual(["pnpm test"]), LOAD);
    expect(await screen.findByText(/apply once you confirm them with flow-state init/, undefined, LOAD)).toBeTruthy();
  });

  /** The keys the server started with, as the Coding section lists them: each name with what it says of it. */
  const listedKeys = () => Object.fromEntries([...document.querySelectorAll("[data-passed-keys] [data-key]")].map((li) => [li.getAttribute("data-key"), li.textContent?.replace(li.getAttribute("data-key")!, "")]));

  // A run that reaches for a key it wasn't handed is denied or told to stop (FIX-3524): the operator must see which names runs get, and which of them the server lacks.
  it("shows the keys coding runs are handed as set on the server or not, never a value, and saves a new name to pass", async () => {
    const secret = `value-${Math.random().toString(36).slice(2)}`;
    vi.stubEnv("FSD_SETTINGS_PASSED_SET", secret);
    vi.stubEnv("FSD_SETTINGS_PASSED_UNSET", undefined);
    try {
      const { root } = await drawn(<SettingsScreen />, { settings: { pass: ["FSD_SETTINGS_PASSED_SET", "FSD_SETTINGS_PASSED_UNSET"] } });
      await openSection("Coding");
      const names = (await screen.findByLabelText("Keys for coding runs", undefined, LOAD)) as HTMLTextAreaElement;
      expect(names.value).toBe("FSD_SETTINGS_PASSED_SET\nFSD_SETTINGS_PASSED_UNSET");
      await waitFor(() => expect(listedKeys()).toEqual({ FSD_SETTINGS_PASSED_SET: "set on the server", FSD_SETTINGS_PASSED_UNSET: "not set on the server" }), LOAD);
      expect(document.body.textContent).not.toContain(secret);
      fireEvent.change(names, { target: { value: `${names.value}\nLINEAR_API_KEY` } });
      saveAll();
      await waitFor(() => expect(savedSettings(root).pass).toEqual(["FSD_SETTINGS_PASSED_SET", "FSD_SETTINGS_PASSED_UNSET", "LINEAR_API_KEY"]), LOAD);
      expect(await screen.findByText(/keys for coding runs, .* apply once you confirm them with flow-state init/, undefined, LOAD)).toBeTruthy();
      expect(filesHolding(root, secret)).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  // Coding off builds no coding agent, yet the operator setting keys up before turning it on still needs each name's state, and must not read the list as handed.
  it("shows each saved key as set on the server or not with coding off, saying no run is handed them", async () => {
    const secret = `value-${Math.random().toString(36).slice(2)}`;
    vi.stubEnv("FSD_SETTINGS_PASSED_SET", secret);
    vi.stubEnv("FSD_SETTINGS_PASSED_UNSET", undefined);
    try {
      await drawn(<SettingsScreen />, { settings: { coding: false, pass: ["FSD_SETTINGS_PASSED_SET", "FSD_SETTINGS_PASSED_UNSET"] } });
      await openSection("Coding");
      await screen.findByLabelText("Keys for coding runs", undefined, LOAD);
      await waitFor(() => expect(listedKeys()).toEqual({ FSD_SETTINGS_PASSED_SET: "set on the server", FSD_SETTINGS_PASSED_UNSET: "not set on the server" }), LOAD);
      const list = document.querySelector("[data-passed-keys]")!.textContent!;
      expect(list).toContain("Coding is off, so no coding run is handed these now.");
      expect(list).not.toContain("Handed to coding runs now");
      expect(document.body.textContent).not.toContain(secret);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("says no coding run is handed a key with coding off and none named", async () => {
    await drawn(<SettingsScreen />, { settings: { coding: false } });
    await openSection("Coding");
    await screen.findByLabelText("Keys for coding runs", undefined, LOAD);
    await waitFor(() => expect(document.querySelector("[data-passed-keys]")?.textContent).toBe("Coding is off, so no coding run is handed a key."), LOAD);
  });

  // Nothing is handed unless named; a direct model key never is, whoever names it.
  it("hands no keys by default, and refuses a key for direct model calls by name", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Coding");
    const names = (await screen.findByLabelText("Keys for coding runs", undefined, LOAD)) as HTMLTextAreaElement;
    expect(names.value).toBe("");
    expect(document.querySelector("[data-passed-keys]")!.textContent).toBe("Coding runs are handed no keys now.");
    fireEvent.change(names, { target: { value: "OPENAI_API_KEY" } });
    saveAll();
    expect((await screen.findByRole("alert", undefined, LOAD)).textContent).toContain("OPENAI_API_KEY is a key for direct model calls");
    expect(savedSettings(root).pass).toBeUndefined();
  });

  it("shows the keys WORKSTATION_PASS names without offering to change them", async () => {
    await drawn(<SettingsScreen />, { launch: { WORKSTATION_PASS: "LINEAR_API_KEY" } });
    await openSection("Coding");
    const names = (await screen.findByLabelText("Keys for coding runs", undefined, LOAD)) as HTMLTextAreaElement;
    expect(names.disabled).toBe(true);
    expect(names.value).toBe("LINEAR_API_KEY");
    expect(drawnSetting("Keys for coding runs").textContent).toContain("Set by WORKSTATION_PASS where Workstation was started");
  });

  /** A setting drawn as a switch, by its label, and whether it is on. */
  const toggle = async (label: string) => (await screen.findByRole("switch", { name: label }, LOAD)) as HTMLButtonElement;
  const isOn = (box: HTMLElement) => box.getAttribute("aria-checked") === "true";

  // Off unless the operator turns it on: on, Claude Code runs read the operator's own ~/.claude.
  it("turns on loading the operator's own Claude Code settings, saved as true, and off again as false", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Coding");
    const box = await toggle("Load my own Claude Code settings");
    expect(isOn(box)).toBe(false);
    fireEvent.click(box);
    saveAll();
    await waitFor(() => expect(savedSettings(root).claudeUserSettings).toBe(true), LOAD);
    // The save lands as the draft's new starting point before the switch is changed again.
    await screen.findByText(/Settings changed since this server started/, undefined, LOAD);
    expect(isOn(box)).toBe(true);
    fireEvent.click(box);
    fireEvent.click(await screen.findByRole("button", { name: "Save changes" }, LOAD));
    await waitFor(() => expect(savedSettings(root).claudeUserSettings).toBe(false), LOAD);
  });

  it("sets where a coding task works and what happens when it finishes, on a worktree and a pull request until then", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Coding");
    const works = (await screen.findByLabelText("Where a coding task works", undefined, LOAD)) as HTMLSelectElement;
    const finishes = screen.getByLabelText("When a task finishes") as HTMLSelectElement;
    expect([works.value, finishes.value]).toEqual(["worktree", "pull-request"]);
    fireEvent.change(finishes, { target: { value: "local-branch" } });
    saveAll();
    await waitFor(() => expect(savedSettings(root).codingLandOn).toBe("local-branch"), LOAD);
  });

  it("asks what happens when a task finishes only while tasks work in a worktree, and saves no change it hid", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Coding");
    const works = (await screen.findByLabelText("Where a coding task works", undefined, LOAD)) as HTMLSelectElement;
    fireEvent.change(screen.getByLabelText("When a task finishes"), { target: { value: "local-branch" } });
    fireEvent.change(works, { target: { value: "current-branch" } });
    expect(screen.queryByLabelText("When a task finishes")).toBeNull();
    expect(screen.getByText("1 unsaved change")).toBeTruthy();
    saveAll();
    await waitFor(() => expect(savedSettings(root).codingWorkIn).toBe("current-branch"), LOAD);
    expect(savedSettings(root).codingLandOn).toBeUndefined();
  });

  // FIX-3520.
  it("chooses each coding agent's models from the ones it lists, saves only those chosen, and takes one back", async () => {
    const { root } = await drawn(<SettingsScreen />, { scripted: true });
    await openSection("Coding");
    const choice = (label: string) => screen.getByLabelText(label) as HTMLSelectElement;
    await waitFor(() => expect([...choice("Codex: Default").options].map((option) => option.textContent)).toEqual(["Its own default (codex m1)", "codex m1", "codex m2"]), LOAD);
    fireEvent.change(choice("Codex: Default"), { target: { value: "codex-m2" } });
    fireEvent.change(choice("Codex: Simple tasks"), { target: { value: "codex-m1" } });
    fireEvent.change(choice("Cursor: Complex tasks"), { target: { value: "cursor-m2" } });
    expect(screen.getByText("1 unsaved change")).toBeTruthy();
    saveAll();
    await waitFor(() => expect(savedSettings(root)).toEqual({ codingModels: { codex: { default: "codex-m2", simple: "codex-m1" }, cursor: { complex: "cursor-m2" } } }), LOAD);
    await screen.findByText(/Settings changed since this server started/, undefined, LOAD);
    await waitFor(() => expect(choice("Cursor: Complex tasks").disabled).toBe(false), LOAD);
    fireEvent.change(choice("Cursor: Complex tasks"), { target: { value: "" } });
    fireEvent.click(await screen.findByRole("button", { name: "Save changes" }, LOAD));
    await waitFor(() => expect(savedSettings(root)).toEqual({ codingModels: { codex: { default: "codex-m2", simple: "codex-m1" } } }), LOAD);
  });

  // Each read of the lists starts every coding agent, so a screen left open must not ask again on a timer.
  it("reads the coding agents' models once while the section stays open", async () => {
    const { asked } = await drawn(<SettingsScreen />, { scripted: true });
    await openSection("Coding");
    const codex = (await screen.findByLabelText("Codex: Default", undefined, LOAD)) as HTMLSelectElement;
    await waitFor(() => expect(codex.options.length).toBe(3), LOAD);
    await act(() => new Promise((resolve) => setTimeout(resolve, 4_000)));
    expect(asked.filter((url) => url.includes("harnesses") && url.includes("models"))).toHaveLength(1);
  });

  it("keeps a saved model its agent no longer lists, and says so", async () => {
    await drawn(<SettingsScreen />, { scripted: true, settings: { codingModels: { codex: { complex: "codex-m0" } } } });
    await openSection("Coding");
    const complex = (await screen.findByLabelText("Codex: Complex tasks", undefined, LOAD)) as HTMLSelectElement;
    await waitFor(() => expect(complex.selectedOptions[0]!.textContent).toMatch(/no longer listed/), LOAD);
    expect(complex.value).toBe("codex-m0");
  });

  it("turns Codex's sandbox on, off until then", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Coding");
    const box = await toggle("Sandbox Codex");
    expect(isOn(box)).toBe(false);
    fireEvent.click(box);
    saveAll();
    await waitFor(() => expect(savedSettings(root).codexSandbox).toBe(true), LOAD);
  });

  it("lets read-only runs read GitHub only once it is switched on", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Coding");
    const box = await toggle("Let read-only runs read GitHub");
    expect(isOn(box)).toBe(false);
    fireEvent.click(box);
    saveAll();
    await waitFor(() => expect(savedSettings(root).githubReads).toBe(true), LOAD);
  });

  it("turns the DevTool on, off until then, with nothing left to confirm in a terminal", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Developer");
    const box = await toggle("Show the DevTool");
    expect(isOn(box)).toBe(false);
    fireEvent.click(box);
    saveAll();
    await waitFor(() => expect(savedSettings(root).devtool).toBe(true), LOAD);
    expect((await within(document.querySelector<HTMLElement>("[data-settings-bar]")!).findByRole("status", undefined, LOAD)).textContent).toBe("Saved.");
  });

  // The user settings sit under the folder's: a switch that only removed the folder's key would leave a user-level true in force.
  it("shows a user-level opt-in as on, and turning it off saves false in the folder to override it", async () => {
    mkdirSync(join(HOME, ".flow-state"), { recursive: true });
    const userSettings = join(HOME, ".flow-state", "settings.json");
    writeFileSync(userSettings, JSON.stringify({ workstation: { claudeUserSettings: true } }));
    cleanups.push(() => rmSync(userSettings, { force: true }));
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Coding");
    const box = await toggle("Load my own Claude Code settings");
    await waitFor(() => expect(isOn(box)).toBe(true), LOAD);
    fireEvent.click(box);
    saveAll();
    await waitFor(() => expect(savedSettings(root).claudeUserSettings).toBe(false), LOAD);
  });

  it("keeps what a person types the moment the screen appears, before React has run its effects", async () => {
    // Type in the same task the fields reach the page: a slow machine leaves that gap open, and an
    // effect that "resets" the draft to the values it mounted with would write over the edit.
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

  it("keeps what a person typed while the settings change elsewhere, as a key's save does", async () => {
    const { root } = await drawn(<SettingsScreen />);
    fireEvent.change(await screen.findByLabelText("Team name", undefined, LOAD), { target: { value: "Acme" } });
    writeFileSync(keyFile(root), "OPENAI_API_KEY=sk-elsewhere\n");
    await openSection("Accounts");
    await screen.findByRole("button", { name: "Remove OpenAI key" }, LOAD);
    await openSection("Team");
    expect((screen.getByLabelText("Team name") as HTMLInputElement).value).toBe("Acme");
  });

  it("shows a setting a variable pins without offering it, naming the variable", async () => {
    await drawn(<SettingsScreen />, { launch: { WORKSTATION_MODEL: "openai/gpt-6-luna" } });
    await openSection("Models");
    const model = (await screen.findByLabelText("Team model", undefined, LOAD)) as HTMLInputElement;
    expect(model.disabled).toBe(true);
    expect(model.value).toBe("openai/gpt-6-luna");
    expect(screen.getByText(/Set by WORKSTATION_MODEL where Workstation was started/)).toBeTruthy();
  });

  // Every pinned field shows what it is pinned to, not a blank or its placeholder.
  it("shows a pinned name and run time limit as the variables set them", async () => {
    await drawn(<SettingsScreen />, { launch: { WORKSTATION_NAME: "Night shift", WORKSTATION_RUN_TIMEOUT_MS: String(45 * 60_000) } });
    const name = (await screen.findByLabelText("Team name", undefined, LOAD)) as HTMLInputElement;
    expect(name.disabled).toBe(true);
    expect(name.value).toBe("Night shift");
    await openSection("Coding");
    const limit = screen.getByLabelText("Run time limit (minutes)") as HTMLInputElement;
    expect(limit.disabled).toBe(true);
    expect(limit.value).toBe("45");
  });

  // Pinned to what the variable says, not to the list it ends in: a model turned off keeps its row, so it can be turned on again.
  it("starts the list from WORKSTATION_MODELS as set, with what Settings turned on and off beside it", async () => {
    const saved = { modelsOff: ["acme/one"], modelsAdded: ["anthropic/claude-opus-5-6"] };
    const { root } = await drawn(<SettingsScreen />, { settings: saved, launch: { WORKSTATION_MODELS: "openai/gpt-6.2-sol,acme/one" } });
    await openSection("Models");
    const tick = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
    await screen.findByRole("checkbox", { name: "acme/one" }, LOAD);
    expect([tick("GPT-6.2 Sol").checked, tick("acme/one").checked, tick("Claude Opus 5.6").checked]).toEqual([true, false, true]);
    fireEvent.click(tick("Claude Opus 5.6"));
    saveAll();
    await waitFor(() => expect(savedSettings(root)).toEqual({ modelsOff: ["acme/one"] }), LOAD);
  });

  it("names the settings file and key file the server sends, not paths it builds itself", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await screen.findByText(join(realpathSync(root), ".flow-state", "settings.json"), undefined, LOAD);
    await openSection("Accounts");
    await screen.findByText(keyFile(realpathSync(root)), undefined, LOAD);
  });

  it("saves a key to the folder's key file, not ~/.flow-state/.env, and shows it as set, never its value", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await openSection("Accounts");
    fireEvent.click(await screen.findByRole("button", { name: "Add OpenAI key" }, LOAD));
    fireEvent.change(screen.getByLabelText("OPENAI_API_KEY"), { target: { value: "sk-from-the-screen" } });
    fireEvent.click(within(screen.getByRole("form", { name: "OpenAI key" })).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(readFileSync(keyFile(root), "utf8")).toMatch(/^OPENAI_API_KEY=sk-from-the-screen$/m), LOAD);
    await screen.findByRole("button", { name: "Remove OpenAI key" }, LOAD);
    expect(document.body.textContent).not.toContain("sk-from-the-screen");
    // Its last four characters say which key it is, with what was used of it.
    const used = () => screen.getByText("OPENAI_API_KEY").closest("li")!.querySelector("[data-key-usage=now]")?.textContent;
    await waitFor(() => expect(used()).toBe("…reen · 0 tokens"), LOAD);
    // Only in the key file: not the settings, the store the server keeps in the folder, or the home folder.
    expect(filesHolding(join(root, ".flow-state"), "sk-from-the-screen")).toEqual([keyFile(root)]);
    expect(filesHolding(HOME, "sk-from-the-screen")).toEqual([]);
  });

  // A run billed to a key, from before endings were kept, must not read as the sign-in's: they are paid for apart.
  it("tells a coding agent's sign-in from runs billed to a key it can't name", async () => {
    const run = (billing: string, tokens: number) => ({ provider: null, harness: "claude-code", key: null, billing, tokens: { input: tokens, output: 0 }, unreported: 0 });
    await drawn(<SettingsScreen />, { used: [run("api-key", 5), run("subscription", 7)] });
    await openSection("Accounts");
    const said = () => [...screen.getByText("CLAUDE_CODE_API_KEY").closest("li")!.querySelectorAll("[data-key-usage]")].map((line) => line.textContent);
    await screen.findByText("CLAUDE_CODE_API_KEY", undefined, LOAD);
    await waitFor(() => expect(said()).toEqual(["7 tokens", "Key not known · 5 tokens"]), LOAD);
  });

  it("offers Sign out only behind flow-state serve's sign-in, posting to its route", async () => {
    await drawn(<SettingsScreen />);
    await screen.findByLabelText("Team name", undefined, LOAD);
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    cleanup();
    const meta = document.head.appendChild(Object.assign(document.createElement("meta"), { name: signInMeta("workstation"), content: "1" }));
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
