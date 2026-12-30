// @vitest-environment happy-dom
/**
 * The Settings screen, drawn against a real folder's server (in process), over the app kit's admin
 * flow: what a person changes there lands in the folder's `settings.json` → `workstation` and the
 * folder's key file (keys are per install) and nothing else, a key is never shown back, and a
 * setting a variable pins is shown but not offered.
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
import { StrictMode } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { scriptedModels } from "../../../labs/test-support/contract";
import { AppProvider } from "../src/app";
import { SettingsScreen } from "../src/components/SettingsScreen";
import { workstationApp } from "../server/app";
import { canReply, enabledModels } from "../server/model-list";
import { DEFAULT_MODEL } from "../server/work-models";
import { workstation } from "../kit.mts";

/** The spelling with a dot, `claude-opus-5.6`, as OpenRouter and Vercel list it. */
const dotted = (model: string) => model.replace(/-(\d+)$/, ".$1");

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  cleanup();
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
async function drawn(ui: React.ReactElement, { launch = {}, secret, settings, used }: { launch?: Record<string, string>; secret?: string; settings?: Record<string, unknown>; /** What the usage view answers for the accounts, in place of the empty folder's none. */ used?: object[] } = {}) {
  const root = mkdtempSync(join(tmpdir(), "workstation-screens-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  mkdirSync(join(root, ".flow-state"));
  writeFileSync(join(root, ".flow-state", "settings.json"), `${JSON.stringify(settings === undefined ? {} : { workstation: settings })}\n`);
  await grantTrust(root, [workstation]);
  const opened = await openAppFolder({ app: "workstation", kit: workstation, workingRoot: root, principals: "single", write: () => {}, ...(secret === undefined ? {} : { startSecret: secret }) });
  const state = await workstationApp({ ...opened, launchEnv: { ...opened.launchEnv, ...launch } }, { modelResolver: scriptedModels({}) as never });
  cleanups.push(() => state.dispose().catch(() => {}));
  const loopback = createInProcessFetch(state as never) as unknown as typeof fetch;
  const served = (async (input, init) => {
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
  return { root, rerender: (next: React.ReactElement) => view.rerender(within(next)) };
}

describe("the Settings screen", () => {
  it("saves a changed setting to the folder's settings.json, and says it waits for a restart", async () => {
    const { root } = await drawn(<SettingsScreen />);
    const name = await screen.findByLabelText("Team name", undefined, LOAD);
    fireEvent.change(name, { target: { value: "Acme" } });
    // The view keeps polling while a person types: an answer that hasn't changed leaves the edit alone.
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect((name as HTMLInputElement).value).toBe("Acme");
    fireEvent.click(within(screen.getByRole("form", { name: "Team" })).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(savedSettings(root).name).toBe("Acme"), LOAD);
    expect(await screen.findByText(/Settings changed since this server started/, undefined, LOAD)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Restart now" })).toBeTruthy();
  });

  it("applies a changed list of models at once on a page that holds the start secret, and waits for a restart on one that doesn't", async () => {
    const changeModels = async (root: string) => {
      const typed = await screen.findByLabelText("Add another model", undefined, LOAD);
      fireEvent.change(typed, { target: { value: "openai/new" } });
      fireEvent.keyDown(typed, { key: "Enter" });
      fireEvent.click(typed.closest("form")!.querySelector("button[type=submit]")!);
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
    await screen.findByLabelText("Setup command", undefined, LOAD);
    expect(screen.queryByLabelText("Coding agent")).toBeNull();
  });

  const group = (name: string) => within(screen.getByRole("form", { name }));
  const save = (name: string) => fireEvent.click(group(name).getByRole("button", { name: "Save" }));
  const select = async (label: string) => (await screen.findByLabelText(label, undefined, LOAD)) as HTMLSelectElement;
  const choices = (field: HTMLSelectElement) => [...field.options].map((option) => option.value);

  // Nobody should have to know how a model's id is spelled to choose one: every field that takes a model is a choice.
  it("offers the shipped models in every field that takes a model, and says what an empty one runs on", async () => {
    const { root } = await drawn(<SettingsScreen />);
    const plan = await select("Planning");
    for (const label of ["Model", "Small helper jobs", "Planning", "Combining sources", "Writing code", "Hard questions", "Add a backup model"]) {
      const field = await select(label);
      expect(field.tagName).toBe("SELECT");
      expect(choices(field)).toEqual(["", ...enabledModels({ model: DEFAULT_MODEL }).filter(canReply)]);
    }
    expect(plan.options[0]!.textContent).toBe("The team's model · GPT-6 Luna");
    fireEvent.change(plan, { target: { value: "anthropic/claude-opus-5-6" } });
    save("Models by type of work");
    await waitFor(() => expect(savedSettings(root)).toEqual({ planModel: "anthropic/claude-opus-5-6" }), LOAD);
  });

  // An install saves only what it changed, so it gets the next release's models without anyone adding them.
  it("turns a shipped model off everywhere, saving only that, and on again", async () => {
    const { root } = await drawn(<SettingsScreen />);
    const plan = await select("Planning");
    const opus = () => screen.getByRole("checkbox", { name: "Claude Opus 5.6" }) as HTMLInputElement;
    expect(opus().checked).toBe(true);
    fireEvent.click(opus());
    save("Team");
    await waitFor(() => expect(savedSettings(root)).toEqual({ modelsOff: ["anthropic/claude-opus-5-6"] }), LOAD);
    await waitFor(() => expect(choices(plan)).not.toContain("anthropic/claude-opus-5-6"), LOAD);
    await waitFor(() => expect(opus().disabled).toBe(false), LOAD);
    fireEvent.click(opus());
    save("Team");
    await waitFor(() => expect(savedSettings(root)).toEqual({}), LOAD);
    expect((screen.getByRole("checkbox", { name: "GPT-6 Luna" }) as HTMLInputElement).disabled).toBe(true); // The team answers on it.
  });

  // The server refuses to start on either bad id, so adding one would take the next restart down with it.
  it("adds a model we don't ship by its id, refusing one that isn't an id, and removes it", async () => {
    const { root } = await drawn(<SettingsScreen />);
    const plan = await select("Planning");
    const box = screen.getByLabelText("Add another model");
    for (const refused of ["intent/chat", "claude-opus-5-6", "openrouter:acme/one"]) {
      fireEvent.change(box, { target: { value: refused } });
      fireEvent.keyDown(box, { key: "Enter" });
      expect(screen.getByRole("alert").textContent).toContain("maker/model");
    }
    fireEvent.change(box, { target: { value: "moonshotai/kimi-k3.1-pro" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    save("Team");
    await waitFor(() => expect(savedSettings(root)).toEqual({ modelsAdded: ["moonshotai/kimi-k3.1-pro"] }), LOAD);
    await waitFor(() => expect(choices(plan)).toContain("moonshotai/kimi-k3.1-pro"), LOAD);
    const remove = () => screen.getByRole("button", { name: "Remove moonshotai/kimi-k3.1-pro" }) as HTMLButtonElement;
    await waitFor(() => expect(remove().disabled).toBe(false), LOAD);
    fireEvent.click(remove());
    save("Team");
    await waitFor(() => expect(savedSettings(root)).toEqual({}), LOAD);
  });

  // Older settings hold typed ids: the screen must not lose one, or show a second row for the same model.
  it("keeps a saved model that isn't enabled as the current choice, and reads either spelling of a version", async () => {
    await drawn(<SettingsScreen />, { settings: { model: "acme/one", planModel: dotted("anthropic/claude-opus-5-6"), codeModel: "openai/gpt-6-2-sol" } });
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
    const plan = await select("Planning");
    expect(choices(plan)).toEqual(["", ...models]);
    const tick = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
    expect([tick("GPT-6.2 Sol").checked, tick("acme/one").checked, tick("Claude Opus 5.6").checked]).toEqual([true, true, false]);
    fireEvent.click(tick("acme/one"));
    fireEvent.click(tick("Claude Opus 5.6"));
    save("Team");
    await waitFor(() => expect(savedSettings(root)).toEqual({ models, modelsOff: ["acme/one"], modelsAdded: ["anthropic/claude-opus-5-6"] }), LOAD);
    // Turned back, nothing is left of either change. The screen has read the save once nothing is left to reset.
    const reset = within(screen.getByRole("form", { name: "Team" })).getByRole("button", { name: "Reset" }) as HTMLButtonElement;
    await waitFor(() => expect([tick("acme/one").disabled, reset.disabled]).toEqual([false, true]), LOAD);
    fireEvent.click(tick("acme/one"));
    fireEvent.click(tick("Claude Opus 5.6"));
    save("Team");
    await waitFor(() => expect(savedSettings(root)).toEqual({ models }), LOAD);
  });

  it("keeps the model the team leaves on the list when we don't ship it", async () => {
    const { root } = await drawn(<SettingsScreen />, { settings: { model: "acme/one" } });
    fireEvent.change(await select("Model"), { target: { value: "openai/gpt-6.2-sol" } });
    save("Team");
    await waitFor(() => expect(savedSettings(root)).toEqual({ model: "openai/gpt-6.2-sol", modelsAdded: ["acme/one"] }), LOAD);
  });

  // A folder's copy of a list stops it following the user settings, so only the list that changed is saved.
  it("changes one list without copying the other from the user settings", async () => {
    mkdirSync(join(HOME, ".flow-state"), { recursive: true });
    const userSettings = join(HOME, ".flow-state", "settings.json");
    writeFileSync(userSettings, JSON.stringify({ workstation: { modelsOff: ["anthropic/claude-opus-5-6"], modelsAdded: ["acme/one"] } }));
    cleanups.push(() => rmSync(userSettings, { force: true }));
    const { root } = await drawn(<SettingsScreen />);
    fireEvent.change(await screen.findByLabelText("Add another model", undefined, LOAD), { target: { value: "acme/two" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    save("Team");
    await waitFor(() => expect(savedSettings(root)).toEqual({ modelsAdded: ["acme/one", "acme/two"] }), LOAD);
  });

  // The folder's list wins over the user settings', so emptying it must save an empty one or the user's comes back.
  it("empties a list the user settings fill", async () => {
    mkdirSync(join(HOME, ".flow-state"), { recursive: true });
    const userSettings = join(HOME, ".flow-state", "settings.json");
    writeFileSync(userSettings, JSON.stringify({ workstation: { backupModels: ["openai/gpt-6.2-sol"] } }));
    cleanups.push(() => rmSync(userSettings, { force: true }));
    const { root } = await drawn(<SettingsScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove GPT-6.2 Sol" }, LOAD));
    save("Direct API");
    await waitFor(() => expect(savedSettings(root)).toEqual({ backupModels: [] }), LOAD);
    expect(screen.queryByRole("button", { name: "Remove GPT-6.2 Sol" })).toBeNull();
  });

  /** The accounts in the order shown, top first. */
  const orderShown = () => within(screen.getByRole("list", { name: "Order" })).getAllByRole("heading").map((heading) => heading.textContent);
  const saveDirect = () => fireEvent.click(within(screen.getByRole("form", { name: "Direct API" })).getByRole("button", { name: "Save" }));

  it("saves the order of accounts as the arrows leave it, with the backup model", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await screen.findByRole("list", { name: "Order" }, LOAD);
    expect(orderShown()).toEqual(["Your own keys", "OpenRouter", "Vercel AI Gateway"]);
    fireEvent.click(screen.getByRole("button", { name: "Move Vercel AI Gateway up" }));
    expect(orderShown()).toEqual(["Your own keys", "Vercel AI Gateway", "OpenRouter"]);
    for (const value of ["openai/gpt-6.2-sol", "anthropic/claude-opus-5-6"]) fireEvent.change(screen.getByLabelText("Add a backup model"), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Move Claude Opus 5.6 up" }));
    saveDirect();
    await waitFor(() => expect(savedSettings(root)).toEqual({ routeOrder: ["direct", "vercel", "openrouter"], backupModels: ["anthropic/claude-opus-5-6", "openai/gpt-6.2-sol"] }), LOAD);
  });

  /** The row for the model `name` in *Enabled models*. */
  const modelEntry = async (name: string) => (await screen.findByRole("checkbox", { name }, LOAD)).closest("li")!;

  it("saves who to try first for a model, and says why a choice can't be followed", async () => {
    const { root } = await drawn(<SettingsScreen />);
    writeFileSync(keyFile(root), "ANTHROPIC_API_KEY=a\nOPENROUTER_API_KEY=o\n");
    const opus = await modelEntry("Claude Opus 5.6");
    const first = () => screen.getByLabelText("Try first for Claude Opus 5.6");
    fireEvent.change(first(), { target: { value: "vercel" } });
    await waitFor(() => expect(opus.textContent).toContain("Vercel AI Gateway isn't set"), LOAD);
    fireEvent.change(first(), { target: { value: "openrouter" } });
    await waitFor(() => expect(opus.textContent).not.toContain("isn't set"), LOAD);
    save("Team");
    await waitFor(() => expect(savedSettings(root)).toEqual({ routeFirst: { "anthropic/claude-opus-5-6": "openrouter" } }), LOAD);

    await within(screen.getByRole("form", { name: "Team" })).findByText("Saved.", undefined, LOAD);
    fireEvent.click(screen.getByRole("button", { name: "Never ask OpenRouter" }));
    saveDirect();
    await waitFor(() => expect(opus.textContent).toContain("OpenRouter is out of the order"), LOAD);
    expect(savedSettings(root).routeFirst).toEqual({ "anthropic/claude-opus-5-6": "openrouter" });
  });

  // The two settings files can spell one model two ways, and the folder's choice stands.
  it("lets a folder change the first account the user's own settings chose, in either spelling", async () => {
    mkdirSync(join(HOME, ".flow-state"), { recursive: true });
    const userSettings = join(HOME, ".flow-state", "settings.json");
    writeFileSync(userSettings, JSON.stringify({ workstation: { routeFirst: { [dotted("anthropic/claude-opus-5-6")]: "openrouter" } } }));
    cleanups.push(() => rmSync(userSettings, { force: true }));
    const { root } = await drawn(<SettingsScreen />);
    await modelEntry("Claude Opus 5.6");
    const first = () => screen.getByLabelText<HTMLSelectElement>("Try first for Claude Opus 5.6");
    expect(first().value).toBe("openrouter");
    fireEvent.change(first(), { target: { value: "vercel" } });
    expect(first().value).toBe("vercel");
    save("Team");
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
    const box = (await screen.findByRole("checkbox", { name: "Claude Opus 5.6" }, LOAD)) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    save("Team");
    await waitFor(() => expect(savedSettings(root)).toEqual({ modelsOff: [] }), LOAD);
  });

  it("moves an account where it is dropped", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await screen.findByRole("list", { name: "Order" }, LOAD);
    const heading = (name: string) => screen.getByRole("heading", { name });
    fireEvent.dragStart(heading("Vercel AI Gateway").parentElement!);
    fireEvent.dragOver(heading("Your own keys").closest("li")!);
    fireEvent.drop(heading("Your own keys").closest("li")!);
    saveDirect();
    await waitFor(() => expect(savedSettings(root).routeOrder).toEqual(["vercel", "direct", "openrouter"]), LOAD);
  });

  // Taking an account out is how a person says never to spend there, so it says so, keeps its key in reach, and comes back.
  it("takes an account out of the order and puts it back, and never leaves the order empty", async () => {
    const { root } = await drawn(<SettingsScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Never ask Vercel AI Gateway" }, LOAD));
    expect(screen.getByText("Never asked")).toBeTruthy();
    expect(await screen.findByText("AI_GATEWAY_API_KEY", undefined, LOAD)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Never ask OpenRouter" }));
    expect((screen.getByRole("button", { name: "Never ask Your own keys" }) as HTMLButtonElement).disabled).toBe(true);
    saveDirect();
    await waitFor(() => expect(savedSettings(root).routeOrder).toEqual(["direct"]), LOAD);
    // The order can't change while a save is landing.
    const again = () => screen.getByRole("button", { name: "Ask OpenRouter again" }) as HTMLButtonElement;
    await waitFor(() => expect(again().disabled).toBe(false), LOAD);
    fireEvent.click(again());
    expect(orderShown()).toEqual(["Your own keys", "OpenRouter"]);
    saveDirect();
    await waitFor(() => expect(savedSettings(root).routeOrder).toEqual(["direct", "openrouter"]), LOAD);
  });

  // One list let a person read "Anthropic" and "Claude Code" as one key: each key sits under its one job.
  it("shows each key in one section, by what uses it", async () => {
    await drawn(<SettingsScreen />);
    await screen.findByText("ANTHROPIC_API_KEY", undefined, LOAD);
    const keysIn = (section: string) => [...screen.getByRole("region", { name: section }).querySelectorAll("p")].map((p) => p.textContent ?? "").filter((text) => /^[A-Z_]+$/.test(text));
    expect(keysIn("Direct API").sort()).toEqual([...DIRECT_API_KEY_NAMES].sort());
    expect(keysIn("Harnesses")).toEqual(["CLAUDE_CODE_API_KEY", "CODEX_API_KEY", "CURSOR_API_KEY"]);
    expect(keysIn("Other services")).toEqual(["GITHUB_TOKEN"]);
  });

  it("saves Claude Code's own key apart from the Anthropic one", async () => {
    const { root } = await drawn(<SettingsScreen />);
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
      const codex = (await screen.findByText("CODEX_API_KEY", undefined, LOAD)).closest("li")!;
      await waitFor(() => expect(codex.textContent).toContain("Not set up"), { timeout: 30_000 });
      expect(codex.textContent).toContain("codex login");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("says a saved check applies only once init confirms it", async () => {
    const { root } = await drawn(<SettingsScreen />);
    fireEvent.change(await screen.findByLabelText("Checks", undefined, LOAD), { target: { value: "pnpm test" } });
    fireEvent.click(within(screen.getByRole("form", { name: "Coding" })).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(savedSettings(root).checks).toEqual(["pnpm test"]), LOAD);
    expect(await screen.findByText(/apply once you confirm them with flow-state init/, undefined, LOAD)).toBeTruthy();
  });

  // Off unless the operator turns it on: on, Claude Code runs read the operator's own ~/.claude.
  it("turns on loading the operator's own Claude Code settings, saved as true, and off again as false", async () => {
    const { root } = await drawn(<SettingsScreen />);
    const box = (await screen.findByLabelText("Load my own Claude Code settings", undefined, LOAD)) as HTMLInputElement;
    expect(box.checked).toBe(false);
    const coding = within(screen.getByRole("form", { name: "Coding" }));
    fireEvent.click(box);
    fireEvent.click(coding.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(savedSettings(root).claudeUserSettings).toBe(true), LOAD);
    // The save lands as the group's new starting point before the box is changed again.
    await screen.findByText(/Settings changed since this server started/, undefined, LOAD);
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    fireEvent.click(await coding.findByRole("button", { name: "Save" }, LOAD));
    await waitFor(() => expect(savedSettings(root).claudeUserSettings).toBe(false), LOAD);
  });

  it("sets where a coding task works and where its work goes, on a worktree and a pull request until then", async () => {
    const { root } = await drawn(<SettingsScreen />);
    const works = (await screen.findByLabelText("Where a coding task works", undefined, LOAD)) as HTMLSelectElement;
    const goes = screen.getByLabelText("Where its work goes") as HTMLSelectElement;
    expect([works.value, goes.value]).toEqual(["worktree", "pull-request"]);
    fireEvent.change(works, { target: { value: "current-branch" } });
    fireEvent.change(goes, { target: { value: "local-branch" } });
    fireEvent.click(within(screen.getByRole("form", { name: "Coding" })).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(savedSettings(root)).toMatchObject({ codingWorkIn: "current-branch", codingLandOn: "local-branch" }), LOAD);
  });

  it("turns Codex's sandbox on, off until then", async () => {
    const { root } = await drawn(<SettingsScreen />);
    const box = (await screen.findByLabelText("Sandbox Codex", undefined, LOAD)) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    fireEvent.click(within(screen.getByRole("form", { name: "Coding" })).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(savedSettings(root).codexSandbox).toBe(true), LOAD);
  });

  it("turns the DevTool on, off until then, with nothing left to confirm in a terminal", async () => {
    const { root } = await drawn(<SettingsScreen />);
    const box = (await screen.findByLabelText("Show the DevTool", undefined, LOAD)) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    const developer = within(screen.getByRole("form", { name: "Developer" }));
    fireEvent.click(developer.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(savedSettings(root).devtool).toBe(true), LOAD);
    expect((await developer.findByRole("status", undefined, LOAD)).textContent).toBe("Saved.");
  });

  // The user settings sit under the folder's: a box that only removed the folder's key would leave a user-level true in force.
  it("shows a user-level opt-in as checked, and unchecking saves false in the folder to override it", async () => {
    mkdirSync(join(HOME, ".flow-state"), { recursive: true });
    const userSettings = join(HOME, ".flow-state", "settings.json");
    writeFileSync(userSettings, JSON.stringify({ workstation: { claudeUserSettings: true } }));
    cleanups.push(() => rmSync(userSettings, { force: true }));
    const { root } = await drawn(<SettingsScreen />);
    const box = (await screen.findByLabelText("Load my own Claude Code settings", undefined, LOAD)) as HTMLInputElement;
    await waitFor(() => expect(box.checked).toBe(true), LOAD);
    fireEvent.click(box);
    fireEvent.click(within(screen.getByRole("form", { name: "Coding" })).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(savedSettings(root).claudeUserSettings).toBe(false), LOAD);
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
    const { root } = await drawn(<SettingsScreen />);
    const name = (await screen.findByLabelText("Team name", undefined, LOAD)) as HTMLInputElement;
    fireEvent.change(name, { target: { value: "Acme" } });
    writeFileSync(keyFile(root), "OPENAI_API_KEY=sk-elsewhere\n");
    await screen.findByRole("button", { name: "Remove OpenAI key" }, LOAD);
    expect(name.value).toBe("Acme");
  });

  it("shows a setting a variable pins without offering it, naming the variable", async () => {
    await drawn(<SettingsScreen />, { launch: { WORKSTATION_MODEL: "openai/gpt-6-luna" } });
    const model = (await screen.findByLabelText("Model", undefined, LOAD)) as HTMLInputElement;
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
    const limit = screen.getByLabelText("Run time limit (minutes)") as HTMLInputElement;
    expect(limit.disabled).toBe(true);
    expect(limit.value).toBe("45");
  });

  // Pinned to what the variable says, not to the list it ends in: a model turned off keeps its row, so it can be turned on again.
  it("starts the list from WORKSTATION_MODELS as set, with what Settings turned on and off beside it", async () => {
    const saved = { modelsOff: ["acme/one"], modelsAdded: ["anthropic/claude-opus-5-6"] };
    const { root } = await drawn(<SettingsScreen />, { settings: saved, launch: { WORKSTATION_MODELS: "openai/gpt-6.2-sol,acme/one" } });
    const tick = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
    await screen.findByRole("checkbox", { name: "acme/one" }, LOAD);
    expect([tick("GPT-6.2 Sol").checked, tick("acme/one").checked, tick("Claude Opus 5.6").checked]).toEqual([true, false, true]);
    fireEvent.click(tick("Claude Opus 5.6"));
    save("Team");
    await waitFor(() => expect(savedSettings(root)).toEqual({ modelsOff: ["acme/one"] }), LOAD);
  });

  it("names the settings file and key file the server sends, not paths it builds itself", async () => {
    const { root } = await drawn(<SettingsScreen />);
    await screen.findByText(join(realpathSync(root), ".flow-state", "settings.json"), undefined, LOAD);
    await screen.findByText(keyFile(realpathSync(root)), undefined, LOAD);
  });

  it("saves a key to the folder's key file, not ~/.flow-state/.env, and shows it as set, never its value", async () => {
    const { root } = await drawn(<SettingsScreen />);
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

  // FIX-3227: the Plugins screen is the app kit's, over the plugin list this screen already reads.
  it("shows a Plugins section that offers an install on a trusted folder", async () => {
    await drawn(<SettingsScreen />);
    const plugins = await screen.findByRole("region", { name: "Plugins" }, LOAD);
    await waitFor(() => expect(plugins.querySelector('input[type="file"]')).not.toBeNull(), LOAD);
  });

  // The desktop stages a dropped pack, then opens `?screen=settings&plugins=preview`: the section requests the
  // guarded flow for the staged preview on open (the kit's tests hold what it does with the answer), and
  // the address forgets the request so a reload doesn't preview again. This in-process server holds no start
  // secret, so the guarded call is refused: a refusal drawn means the call was made; without the request, none is.
  it("opened with plugins=preview, requests the staged preview and takes the request off the address", async () => {
    window.history.replaceState(null, "", "/?screen=settings&plugins=preview");
    try {
      await drawn(<SettingsScreen />);
      const plugins = await screen.findByRole("region", { name: "Plugins" }, LOAD);
      await waitFor(() => expect(plugins.querySelector("[data-plugin-problem]")).not.toBeNull(), LOAD);
      expect(new URLSearchParams(window.location.search).get("plugins")).toBeNull();
      expect(new URLSearchParams(window.location.search).get("screen")).toBe("settings");
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  // Workstation renders under StrictMode, which runs a state initializer twice: reading the request must not also clear it.
  it("opened with plugins=preview under StrictMode, still requests the staged preview", async () => {
    window.history.replaceState(null, "", "/?screen=settings&plugins=preview");
    try {
      await drawn(
        <StrictMode>
          <SettingsScreen />
        </StrictMode>,
      );
      const plugins = await screen.findByRole("region", { name: "Plugins" }, LOAD);
      await waitFor(() => expect(plugins.querySelector("[data-plugin-problem]")).not.toBeNull(), LOAD);
      // The guarded flow's refusal, not the remount's aborted first wait.
      expect(plugins.querySelector("[data-plugin-problem]")?.textContent).not.toMatch(/abort/i);
      expect(new URLSearchParams(window.location.search).get("plugins")).toBeNull();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  // The desktop's Plugins menu opens `?screen=settings&plugins=open`: Settings with its Plugins section
  // brought into view once (the view's polls and any re-render leave the person's scrolling alone),
  // nothing previewed, and the request off the address so a reload doesn't scroll again.
  it("opened with plugins=open, brings the Plugins section into view once, requests no preview, and forgets the request", async () => {
    const scrolled: Element[] = [];
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      scrolled.push(this);
    });
    window.history.replaceState(null, "", "/?screen=settings&plugins=open");
    try {
      const { root, rerender } = await drawn(<SettingsScreen />);
      const plugins = await screen.findByRole("region", { name: "Plugins" }, LOAD);
      await waitFor(() => expect(scrolled).toContain(plugins), LOAD);
      rerender(<SettingsScreen />);
      rerender(<SettingsScreen />);
      // A later settings update, a saved setting and the view's refresh after it, doesn't scroll either.
      fireEvent.change(await screen.findByLabelText("Team name", undefined, LOAD), { target: { value: "Acme" } });
      fireEvent.click(within(screen.getByRole("form", { name: "Team" })).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(savedSettings(root).name).toBe("Acme"), LOAD);
      await screen.findByText(/Settings changed since this server started/, undefined, LOAD);
      await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
      expect(scrolled).toEqual([plugins]);
      expect(plugins.querySelector("[data-plugin-problem]")).toBeNull();
      expect(new URLSearchParams(window.location.search).get("plugins")).toBeNull();
      expect(new URLSearchParams(window.location.search).get("screen")).toBe("settings");
    } finally {
      scrollIntoView.mockRestore();
      window.history.replaceState(null, "", "/");
    }
  });

  it("opened with plugins=preview, opens the preview without scrolling", async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    window.history.replaceState(null, "", "/?screen=settings&plugins=preview");
    try {
      await drawn(<SettingsScreen />);
      const plugins = await screen.findByRole("region", { name: "Plugins" }, LOAD);
      await waitFor(() => expect(plugins.querySelector("[data-plugin-problem]")).not.toBeNull(), LOAD);
      expect(scrollIntoView).not.toHaveBeenCalled();
    } finally {
      scrollIntoView.mockRestore();
      window.history.replaceState(null, "", "/");
    }
  });

  it("opened without the request, requests no preview", async () => {
    await drawn(<SettingsScreen />);
    const plugins = await screen.findByRole("region", { name: "Plugins" }, LOAD);
    await waitFor(() => expect(plugins.querySelector('input[type="file"]')).not.toBeNull(), LOAD);
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(plugins.querySelector("[data-plugin-problem]")).toBeNull();
  });
});
