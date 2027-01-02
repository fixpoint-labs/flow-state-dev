// @vitest-environment happy-dom
/**
 * The Plugins screen. What each case guards:
 *
 * - **Nothing changes on a click.** A switch or a Remove only joins the batch the bar at the top
 *   counts; the guarded flow is called once, on *Review and restart*'s Approve, with every change
 *   in it, then the restart. A switch flipped back takes its change out.
 * - **Each row says what it is.** Grouped by category, with its version, what it adds
 *   (the rail tabs and pages its kit filled, the teammates it came with), who needs it, and a plugin
 *   that is enabled but doesn't load marked, with its reason and a way to review it.
 * - **The panel.** One plugin's switch, what it adds, what it needs and what stops without it, and
 *   the enable it is held to.
 * - **Install shows before it applies, and applies what it shows.** A pack is uploaded and
 *   previewed in the app kit's approval with the changes waiting: the full hash, each tree it pulls
 *   in, each library, and an install-script switch off until turned on. Its one Apply names the
 *   hashes shown and the scripts allowed, and makes exactly the changes listed.
 * - **Several installs, one restart.** The server stages one pack at a time, so a waiting pack is
 *   staged again right before its own Apply when another took its place, and never applied as anything the person wasn't shown.
 *
 * The server is stood in for at the client's fetch (`stub-server.ts`); the guarded flow's real
 * actions are `packages/app`'s admin tests'.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider } from "../src/app";
import { PluginsScreen } from "../src/components/PluginsScreen";
import { lookOf } from "../src/lib/looks";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { rosterEntry } from "./scripted-server";
import { stubServer, type Posted } from "./stub-server";

afterEach(cleanup);
beforeEach(() => {
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

const LOAD = { timeout: 5_000 };
vi.setConfig({ testTimeout: 15_000 });

const nameOf = (posted: Posted) => posted.path.split("/").at(-1)!;
/** The guarded and admin calls the page made, in order. Reads of a view are left out. */
const adminCalls = (posts: readonly Posted[]) =>
  posts.filter((posted) => posted.path.includes("app-admin") && !posted.path.includes("/views/")).map((posted) => ({ action: nameOf(posted), input: posted.body.input }));

const settings = (plugins: unknown[] = [], over: Record<string, unknown> = {}) => ({
  app: null,
  plugins,
  changed: false,
  canRestart: true,
  lastFailure: null,
  folderSettingsFile: "/w/.flow-state/settings.json",
  canStageGit: true,
  folderTrusted: true,
  ...over,
});
const listed = (name: string, state: string, over: Record<string, unknown> = {}) => ({ name, scope: "folder", key: `plugins.${name}`, state, problem: null, config: null, value: null, ...over });

/** A folder with Artifacts (a rail tab and a teammate, needed by Notes), Notes (needs Artifacts), Weekly Report (off) and Gallery (changed since it was added). */
const FOLDER = [
  listed("artifacts", "ready", { category: "productivity", version: "0.8.0", enabled: { hash: "aaaa1111bbbb", source: "pack artifacts-0.8.0.fsd-plugin" }, stopsLoading: ["notes"] }),
  listed("notes", "ready", { category: "productivity", version: "0.2.0", enabled: { hash: "cccc2222" }, needs: ["artifacts"] }),
  listed("weekly-report", "refused", { category: "connectors", version: "0.2.4", problem: "weekly-report isn't enabled." }),
  listed("models-gallery", "refused", { scope: "user", version: "0.2.2", enabled: { hash: "dddd3333" }, problem: "Its files changed since it was added, so it isn't loaded." }),
];
const CONTEXT = { plugins: { "workstation.maker": "artifacts" } };
/** What each plugin adds to the rail, as the start recorded it. */
const ADDS = { artifacts: [{ kind: "sidebar", key: "artifacts", title: "Artifacts", icon: "layers" }] };

function server(answers: Record<string, unknown>) {
  const all: Record<string, unknown> = { context: CONTEXT, adds: ADDS, ...answers };
  return stubServer({ answer: (posted) => (typeof all[nameOf(posted)] === "function" ? (all[nameOf(posted)] as (posted: Posted) => unknown)(posted) : all[nameOf(posted)]) });
}

function drawn(stand: ReturnType<typeof stubServer>, { strict = false, workers }: { strict?: boolean; workers?: readonly RosterEntry[] } = {}) {
  const ui = <PluginsScreen workers={workers} defaults={{ model: "openai/gpt-6-luna" }} nameOf={(id) => (id === "workstation.maker" ? "Maker" : id)} lookOf={(id) => lookOf({ id, name: id })} />;
  return render(
    <AppProvider client={stand.client} connection={{ basePath: "", fetcher: stand.fetcher }} pollIntervalMs={100}>
      {strict ? <StrictMode>{ui}</StrictMode> : ui}
    </AppProvider>,
  );
}

const drawnPlugin = (name: string) => document.querySelector(`[data-plugin-row="${name}"]`) as HTMLElement;

describe("the Plugins screen", () => {
  it("lists each plugin under its category, with its version, what it adds, who needs it, and what needs a look", async () => {
    drawn(server({ settings: settings(FOLDER) }));
    await screen.findByRole("region", { name: "Productivity" }, LOAD);
    // Connectors first, a category nobody is in left out, and a plugin that names none last. A plugin that is off keeps its place.
    const groups = [...document.querySelectorAll("[data-plugin-category]")].map((el) => [el.getAttribute("aria-label"), [...el.querySelectorAll("[data-plugin-row]")].map((plugin) => plugin.getAttribute("data-plugin-row"))]);
    expect(groups).toEqual([["Connectors", ["weekly-report"]], ["Productivity", ["artifacts", "notes"]], ["Other", ["models-gallery"]]]);
    expect(drawnPlugin("models-gallery").textContent).toContain("your own");
    expect(screen.getByText("What extends this team: 4 installed, 2 on. A change applies on the restart you approve.")).toBeTruthy();
    await waitFor(() => expect(drawnPlugin("artifacts").textContent).toContain("Rail tab"), LOAD);
    expect(drawnPlugin("artifacts").textContent).toContain("artifacts · 0.8.0");
    expect(drawnPlugin("artifacts").textContent).toContain("TeammateMaker");
    expect(drawnPlugin("artifacts").textContent).toContain("Needed by Notes");
    expect(within(drawnPlugin("artifacts")).getByRole("switch", { name: "Artifacts on" }).getAttribute("aria-checked")).toBe("true");
    expect(within(drawnPlugin("weekly-report")).getByRole("switch", { name: "Weekly Report on" }).getAttribute("aria-checked")).toBe("false");
    // Enabled, but its files changed: marked, with why, and reviewed rather than switched.
    expect(drawnPlugin("models-gallery").textContent).toContain("Needs a look");
    expect(drawnPlugin("models-gallery").textContent).toContain("Its files changed since it was added");
    expect(within(drawnPlugin("models-gallery")).queryByRole("switch")).toBeNull();
    expect(within(drawnPlugin("models-gallery")).getByRole("button", { name: "Review and turn on" })).toBeTruthy();
    // The filter counts and narrows.
    fireEvent.click(screen.getByRole("tab", { name: /Needs a look/ }));
    expect(drawnPlugin("artifacts")).toBeNull();
    expect(drawnPlugin("models-gallery")).not.toBeNull();
  });

  it("marks a plugin a start turned off, with why, and offers to review it and turn it on, though it has no enable", async () => {
    const broken = listed("notes", "refused", { broken: true, problem: "Turned off, because the app couldn't start with it: no export named moved" });
    drawn(server({ settings: settings([broken]) }));
    await screen.findByRole("button", { name: "Review and turn on" }, LOAD);
    expect(drawnPlugin("notes").textContent).toContain("Needs a look");
    expect(drawnPlugin("notes").textContent).toContain("no export named moved");
  });

  it("changes nothing on a switch: the change waits in the bar, a switch flipped back takes it out, and Discard drops them all", async () => {
    const stand = server({ settings: settings(FOLDER) });
    drawn(stand);
    fireEvent.click(await screen.findByRole("switch", { name: "Notes on" }, LOAD));
    const bar = await screen.findByText(/1 change waits for your approval/);
    expect(bar.closest("[data-plugin-waiting]")?.textContent).toContain("Notes turns off when Workstation restarts.");
    expect(drawnPlugin("notes").textContent).toContain("Off on restart");
    fireEvent.click(within(drawnPlugin("notes")).getByRole("switch", { name: "Notes on" }));
    expect(screen.queryByText(/waits for your approval/)).toBeNull();
    fireEvent.click(within(drawnPlugin("notes")).getByRole("switch", { name: "Notes on" }));
    await screen.findByText(/1 change waits/);
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.queryByText(/waits for your approval/)).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(adminCalls(stand.posts)).toEqual([]);
  });

  it("makes every change in the batch on Review and restart's one Approve", async () => {
    const stand = server({ settings: settings(FOLDER), turnPluginOff: { ok: true }, turnPluginOn: { ok: true, hash: "eeee4444", files: ["package.json"], workingRootFiles: [] } });
    drawn(stand);
    fireEvent.click(await screen.findByRole("switch", { name: "Notes on" }, LOAD));
    // Turning one on shows its tree first: the approval enables it by that hash.
    fireEvent.click(within(drawnPlugin("weekly-report")).getByRole("switch", { name: "Weekly Report on" }));
    await screen.findByText(/2 changes wait for your approval/, undefined, LOAD);
    expect(adminCalls(stand.posts)).toEqual([{ action: "turnPluginOn", input: { scope: "folder", name: "weekly-report" } }]);
    fireEvent.click(screen.getByRole("button", { name: "Review and restart" }));
    const review = await screen.findByRole("dialog", { name: "Review and restart" });
    fireEvent.click(within(review).getByRole("button", { name: "Approve and restart" }));
    await waitFor(() => expect(adminCalls(stand.posts).map((call) => call.action)).toEqual(["turnPluginOn", "turnPluginOff", "turnPluginOn", "restart"]), LOAD);
    expect(adminCalls(stand.posts)[2]!.input).toEqual({ scope: "folder", name: "weekly-report", hash: "eeee4444" });
  });

  it("shows a connector's tools in its plugin's panel, each with what a teammate may do, and saves a choice at once", async () => {
    const tools = [
      { name: "add_note", title: "Add a note", description: "Adds a note.", readOnly: false, permission: "ask" },
      { name: "list_notes", title: "List notes", description: "Lists the notes.", readOnly: true, permission: "allow" },
    ];
    let status = "failed";
    const stand = server({
      settings: settings([listed("notes-service", "ready", { category: "connectors" })]),
      adds: { "notes-service": [{ kind: "connector", key: "notes", title: "Notes" }] },
      show: () => ({ title: "Notes", status, problem: status === "failed" ? "Notes can't be reached." : null, tools: status === "connected" ? tools : [] }),
      // Reports the new try as under way, as a slow service does; the page has to look again by itself.
      connect: () => ((status = "connecting"), setTimeout(() => (status = "connected"), 300), { problem: null }),
      setPermission: (posted: Posted) => {
        const { tool, permission } = posted.body.input as { tool: string; permission: string };
        tools.find(({ name }) => name === tool)!.permission = permission;
        return { permission };
      },
    });
    drawn(stand);
    fireEvent.click(await within(await screen.findByRole("region", { name: "Connectors" }, LOAD)).findByText("Notes Service"));
    await screen.findByText("Notes can't be reached.", undefined, LOAD);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    const changes = await screen.findByRole("region", { name: "Can change things" }, LOAD);
    expect(within(screen.getByRole("region", { name: "Only read" })).getByRole<HTMLSelectElement>("combobox", { name: "List notes" }).value).toBe("allow");
    const choice = within(changes).getByRole<HTMLSelectElement>("combobox", { name: "Add a note" });
    expect(choice.value).toBe("ask");
    await waitFor(() => expect(choice.disabled).toBe(false), LOAD);
    fireEvent.change(choice, { target: { value: "allow" } });
    await waitFor(() => expect(tools[0]!.permission).toBe("allow"), LOAD);
    await waitFor(() => expect([choice.value, choice.disabled]).toEqual(["allow", false]), LOAD);
    // Nothing joins the changes that wait for a restart.
    expect(screen.queryByText(/waits for your approval/)).toBeNull();
  });

  /** A plugin whose connector takes a sign-in, signed in or not by `status`. */
  const signInServer = (status: () => string, answers: Record<string, unknown> = {}) =>
    server({
      settings: settings([listed("notes-service", "ready", { category: "connectors" })]),
      adds: { "notes-service": [{ kind: "connector", key: "notes", title: "Notes" }] },
      show: () => ({ title: "Notes", status: status(), signsIn: true, problem: null, tools: status() === "connected" ? [{ name: "list_notes", title: "List notes", description: "", readOnly: true, permission: "allow" }] : [] }),
      ...answers,
    });
  const STATE = "notes.0f8fad5b-d9cb-469f-a165-70867728950e";

  it("signs in on the service's own page, sees it end in another window, and signs out", async () => {
    let status = "signed-out";
    const went = vi.spyOn(window.location, "assign").mockImplementation(() => {});
    const stand = signInServer(() => status, { startSignIn: { page: "https://notes.example/authorize" }, signOut: () => ((status = "signed-out"), { signedIn: false }) });
    drawn(stand);
    fireEvent.click(await within(await screen.findByRole("region", { name: "Connectors" }, LOAD)).findByText("Notes Service"));
    fireEvent.click(await screen.findByRole("button", { name: "Sign in to Notes" }, LOAD));
    await waitFor(() => expect(went).toHaveBeenCalledWith("https://notes.example/authorize"), LOAD);
    went.mockRestore();
    expect(stand.posts.find((posted) => nameOf(posted) === "startSignIn")!.body.input).toEqual({ connector: "notes", returnTo: `${window.location.origin}/` });
    await screen.findByText("Finish signing in to Notes in your browser.");
    // The desktop app's own page never leaves: the sign-in ends in the browser.
    status = "connected";
    await screen.findByRole("region", { name: "Only read" }, LOAD);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await screen.findByRole("button", { name: "Sign in to Notes" }, LOAD);
  });

  it("finishes the sign-in the address came back with, once, opens that plugin and connects it, and takes the answer off the address", async () => {
    window.history.replaceState(null, "", `/?worker=lead&code=abc&state=${STATE}&iss=https%3A%2F%2Fnotes.example`);
    let status = "signed-out";
    const stand = signInServer(() => status, { finishSignIn: () => ((status = "connecting"), { signedIn: true }), connect: () => ((status = "connected"), { problem: null }) });
    drawn(stand, { strict: true });
    await screen.findByRole("region", { name: "Notes Service" }, LOAD);
    await screen.findByRole("region", { name: "Only read" }, LOAD);
    expect(stand.posts.filter((posted) => nameOf(posted) === "finishSignIn").map((posted) => posted.body.input)).toEqual([{ connector: "notes", state: STATE, code: "abc", issuer: "https://notes.example" }]);
    expect(window.location.search).toBe("?worker=lead");
  });

  it("asks again for a connection that is still down", async () => {
    let asked = 0;
    let status = "connecting";
    const stand = signInServer(() => status, { connect: () => (++asked === 2 && (status = "connected"), { problem: null }) });
    drawn(stand);
    fireEvent.click(await within(await screen.findByRole("region", { name: "Connectors" }, LOAD)).findByText("Notes Service"));
    await screen.findByRole("region", { name: "Only read" }, { timeout: 10_000 });
    expect(asked).toBe(2);
  });

  it("says so when the person stopped the sign-in, and sends nothing", async () => {
    window.history.replaceState(null, "", `/?error=access_denied&state=${STATE}`);
    const stand = signInServer(() => "signed-out");
    drawn(stand);
    expect((await screen.findByRole("alert", undefined, LOAD)).textContent).toBe("The sign-in was stopped, so nothing changed.");
    await screen.findByRole("button", { name: "Sign in to Notes" }, LOAD);
    expect(stand.posts.filter((posted) => nameOf(posted) === "finishSignIn")).toEqual([]);
    expect(window.location.search).toBe("");
  });

  it("edits a teammate the plugin came with from its panel: one on no list has no other place to, and is offered no list", async () => {
    drawn(server({ settings: settings(FOLDER) }), { workers: [rosterEntry({ id: "workstation.maker", name: "Maker", userSession: "none", shownSettings: ["model"] })] });
    fireEvent.click(await within(await screen.findByRole("region", { name: "Productivity" }, LOAD)).findByText("Artifacts"));
    fireEvent.click(await screen.findByRole("button", { name: "Edit Maker" }, LOAD));
    const form = await screen.findByRole("dialog", { name: "Edit Maker" }, LOAD);
    expect(within(form).getByLabelText("Model for Maker")).toBeTruthy();
    expect(within(form).queryByLabelText("List for Maker")).toBeNull();
  });

  it("opens one plugin's panel: its switch, what it adds, what it needs, what stops without it, and its enable", async () => {
    drawn(server({ settings: settings(FOLDER) }));
    fireEvent.click(await within(await screen.findByRole("region", { name: "Productivity" }, LOAD)).findByText("Artifacts"));
    const panel = await screen.findByRole("region", { name: "Artifacts" });
    expect(within(panel).getByText("artifacts · 0.8.0 · this folder")).toBeTruthy();
    expect(within(panel).getByText("Loads when Workstation starts. Turning it off applies on the restart you approve.")).toBeTruthy();
    expect(within(panel).getByText("Rail tab")).toBeTruthy();
    expect(within(panel).getByText("Maker")).toBeTruthy();
    expect(within(panel).getByText("No other plugin.")).toBeTruthy();
    expect(within(panel).getByText("Notes needs it, and stops loading when Artifacts is turned off.")).toBeTruthy();
    expect(within(panel).getByText("aaaa1111")).toBeTruthy();
    expect(within(panel).getByText("pack artifacts-0.8.0.fsd-plugin")).toBeTruthy();
    // Notes names the plugin it needs, and that nothing needs it.
    fireEvent.click(screen.getByRole("button", { name: /^Notes/ }));
    const notes = await screen.findByRole("region", { name: "Notes" });
    expect(within(notes).getByText("Nothing else needs Notes, so it is safe to turn off.")).toBeTruthy();
    expect(within(notes).getAllByText("Artifacts").length).toBeGreaterThan(0);
  });

  it("sets a plugin's key on its own panel, through the keys route, and shows only that plugin's keys", async () => {
    const keys = [{ name: "GITHUB_TOKEN", from: null, ending: null }, { name: "NOTES_API_KEY", from: null, ending: null, plugins: [{ plugin: "notes", title: "OpenAI", sentTo: "https://api.notes.example/v1" }] }];
    const stand = server({ settings: settings([listed("notes", "ready", { version: "0.2.0", enabled: { hash: "cccc2222" }, keys: [{ name: "NOTES_API_KEY" }] })]), keys: { keys, keyFile: "/w/.flow-state/.env" } });
    const saved: unknown[] = [];
    const fetcher = stand.fetcher;
    stand.fetcher = (async (url: string, init?: RequestInit) => {
      if (!String(url).endsWith("/api/flows/app-admin-keys")) return fetcher(url, init);
      saved.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    drawn(stand);
    fireEvent.click(await within(await screen.findByRole("region", { name: "Other" }, LOAD)).findByText("Notes"));
    const panel = await screen.findByRole("region", { name: "Notes" });
    expect(await within(panel).findByText('Notes uses it and calls it "OpenAI". It says it sends it to api.notes.example.', undefined, LOAD)).toBeTruthy();
    expect(within(panel).queryByText("GITHUB_TOKEN")).toBeNull();
    // The title is the plugin's word, so the row and its button go by the variable: no plugin's key passes for OpenAI's.
    fireEvent.click(within(panel).getByRole("button", { name: "Add NOTES_API_KEY key" }));
    fireEvent.change(within(panel).getByLabelText("NOTES_API_KEY"), { target: { value: " notes-secret " } });
    fireEvent.click(within(panel).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved).toEqual([{ keys: { NOTES_API_KEY: "notes-secret" } }]), LOAD);
  });

  /** A stand-in whose upload route takes any pack, and the preview and Apply that follow it. */
  const installing = (preview: Record<string, unknown>, answers: Record<string, unknown> = {}) => {
    const stand = server({ settings: settings(FOLDER), previewPlugin: { ok: true, replaces: {}, safeMode: true, ...preview }, applyPlugin: { ok: true }, ...answers });
    // The upload is a route of its own, outside the guarded flow's actions.
    const fetcher = stand.fetcher;
    const uploads: string[] = [];
    stand.fetcher = (async (url: string, init?: RequestInit) => {
      if (!String(url).includes("app-admin-plugin-upload")) return fetcher(url, init);
      uploads.push(String(url));
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    return { stand, uploads };
  };
  const pickPack = async (name: string) => {
    fireEvent.click(await screen.findByRole("button", { name: "Install plugin" }, LOAD));
    const dialog = await screen.findByRole("dialog", { name: "Install plugins" });
    fireEvent.change(within(dialog).getByLabelText("Plugin packs"), { target: { files: [new File([new Uint8Array(2048)], name)] } });
    const approval = await waitFor(() => {
      const drawn = dialog.querySelector<HTMLElement>("[data-plugin-approval]");
      if (drawn === null) throw new Error("no approval drawn yet");
      return drawn;
    }, LOAD);
    return { dialog, approval };
  };

  it("installs a pack only on Approve, showing the full hash, each library and the tree it pulls in, with install scripts off until allowed", async () => {
    const { stand, uploads } = installing({
      name: "decision-log",
      version: "0.3.0",
      files: ["kit/index.ts", "package.json"],
      workingRootFiles: [],
      hash: "4b9e1c7a99",
      source: "pack decision-log-0.3.0.fsd-plugin",
      libraries: [{ name: "better-sqlite3", version: "11.0.0", installScript: true }],
      dependencies: [{ name: "tally", version: "2.1.3", hash: "7a7a7a7a7a", files: ["notes/tally.md"], source: "npm:tally@2.1.3", turnsOn: false, pulledInBy: ["decision-log"], libraries: [{ name: "left-pad", version: "1.3.0", installScript: false }] }],
    });
    drawn(stand);
    const { dialog, approval } = await pickPack("decision-log-0.3.0.fsd-plugin");
    expect(uploads).toHaveLength(1);
    expect(within(dialog).getByText("decision-log-0.3.0.fsd-plugin · 2 KB")).toBeTruthy();
    // What the person approves: the whole hash, the pulled-in tree by its own hash and files, every library by name and version.
    expect(approval.querySelector('[data-change-kind="install"] [data-hash]')?.getAttribute("data-hash")).toBe("4b9e1c7a99");
    expect(approval.querySelector('[data-dependency="tally"] [data-hash]')?.getAttribute("data-hash")).toBe("7a7a7a7a7a");
    expect(approval.querySelector('[data-dependency="tally"] [data-file="notes/tally.md"]')).not.toBeNull();
    expect(approval.querySelector('[data-library="better-sqlite3"]')?.textContent).toBe("better-sqlite3 11.0.0 (install script)");
    expect(approval.querySelector('[data-library="left-pad"]')?.textContent).toBe("left-pad 1.3.0");
    const scripts = approval.querySelector('[data-scripts-switch="decision-log"] input') as HTMLInputElement;
    expect(scripts.checked).toBe(false);
    expect(adminCalls(stand.posts).map((call) => call.action)).toEqual(["previewPlugin"]);
    fireEvent.click(scripts);
    fireEvent.click(within(approval).getByRole("button", { name: "Approve and restart" }));
    await waitFor(() => expect(adminCalls(stand.posts).map((call) => call.action)).toEqual(["previewPlugin", "applyPlugin", "restart"]), LOAD);
    expect(adminCalls(stand.posts)[1]!.input).toEqual({ hash: "4b9e1c7a99", scope: "folder", dependencies: ["7a7a7a7a7a"], scripts: ["decision-log"] });
  });

  it("names the keys an install asks for, its own and a pulled-in plugin's, and where each says it goes", async () => {
    const { stand } = installing({
      name: "notes-sync",
      version: "1.0.0",
      files: ["package.json"],
      workingRootFiles: [],
      hash: "4b9e1c7a99",
      source: "pack notes-sync-1.0.0.fsd-plugin",
      keys: [{ name: "NOTES_API_KEY", title: "Notes", sentTo: "https://api.notes.example/v1" }],
      dependencies: [{ name: "tally", version: "2.1.3", hash: "7a7a", files: [], turnsOn: false, pulledInBy: ["notes-sync"], keys: [{ name: "TALLY_TOKEN" }] }],
    });
    drawn(stand);
    const { approval } = await pickPack("notes-sync-1.0.0.fsd-plugin");
    expect(approval.querySelector('[data-plugin-keys="notes-sync"]')?.textContent).toBe('notes-sync asks for a key: NOTES_API_KEY ("Notes"). It says it sends it to api.notes.example.');
    expect(approval.querySelector('[data-plugin-keys="tally"]')?.textContent).toBe("tally asks for a key: TALLY_TOKEN. It doesn't say where it sends it.");
  });

  it("shows the changes waiting in the install's approval, and makes exactly what it shows", async () => {
    const { stand } = installing({ name: "standup", version: "0.1.0", files: ["package.json"], workingRootFiles: [], hash: "ffff5555", source: "pack standup-0.1.0.fsd-plugin" });
    drawn(stand);
    // Remove waits in the bar; the install's approval lists it before the install, and its Approve makes both.
    fireEvent.click(await screen.findByRole("switch", { name: "Notes on" }, LOAD));
    await screen.findByText(/1 change waits/);
    const { approval } = await pickPack("standup-0.1.0.fsd-plugin");
    expect([...approval.querySelectorAll("[data-change-kind]")].map((el) => `${el.getAttribute("data-change-kind")}:${el.getAttribute("data-plugin")}`)).toEqual(["off:notes", "install:standup"]);
    fireEvent.click(within(approval).getByRole("button", { name: "Approve and restart" }));
    await waitFor(() => expect(adminCalls(stand.posts).map((call) => call.action)).toEqual(["previewPlugin", "turnPluginOff", "applyPlugin", "restart"]), LOAD);
  });

  it("drops a previewed install on Discard, so a reopen shows none and a later review makes none", async () => {
    const { stand } = installing({ name: "standup", version: "0.1.0", files: ["package.json"], workingRootFiles: [], hash: "ffff5555", source: "pack standup-0.1.0.fsd-plugin" }, { turnPluginOff: { ok: true } });
    drawn(stand);
    const { approval } = await pickPack("standup-0.1.0.fsd-plugin");
    fireEvent.click(within(approval).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Install plugins" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Install plugin" }));
    expect((await screen.findByRole("dialog", { name: "Install plugins" })).querySelector("[data-plugin-approval]")).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The next review makes only what it lists.
    fireEvent.click(within(drawnPlugin("notes")).getByRole("switch", { name: "Notes on" }));
    fireEvent.click(await screen.findByRole("button", { name: "Review and restart" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Review and restart" })).getByRole("button", { name: "Approve and restart" }));
    await waitFor(() => expect(adminCalls(stand.posts).map((call) => call.action)).toEqual(["previewPlugin", "turnPluginOff", "restart"]), LOAD);
  });

  /** A stand-in that stages one pack at a time, as the server does: a preview answers the last one sent, and Apply takes only that one's hash. */
  const oneSlot = (packs: Record<string, Record<string, unknown>>, answers: Record<string, unknown> = {}) => {
    let slot = "";
    const applied: string[] = [];
    const stand = server({
      settings: settings(FOLDER),
      previewPlugin: () => (packs[slot]!.ok === false ? packs[slot] : { ok: true, version: "1.0.0", files: ["package.json"], workingRootFiles: [], hash: `hash-${slot}`, source: slot, replaces: {}, safeMode: true, ...packs[slot] }),
      applyPlugin: (posted: Posted) => {
        const { hash } = posted.body.input as { hash: string };
        if (hash !== `hash-${slot}`) throw new Error(`The staged plugin changed: it is ${slot}, not ${hash}.`);
        applied.push(slot);
        return { ok: true };
      },
      ...answers,
    });
    const fetcher = stand.fetcher;
    stand.fetcher = (async (url: string, init?: RequestInit) => {
      if (!String(url).includes("app-admin-plugin-upload")) return fetcher(url, init);
      slot = new URL(String(url), "http://x").searchParams.get("name")!;
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    return { stand, applied };
  };
  const pick = async (...names: string[]) => {
    if (screen.queryByRole("dialog") === null) fireEvent.click(await screen.findByRole("button", { name: "Install plugin" }, LOAD));
    const dialog = await screen.findByRole("dialog", { name: "Install plugins" });
    fireEvent.change(within(dialog).getByLabelText("Plugin packs"), { target: { files: names.map((name) => new File(["x"], name)) } });
    return dialog;
  };
  const shownChanges = (within: HTMLElement) => [...within.querySelectorAll("[data-change-kind]")].map((el) => `${el.getAttribute("data-change-kind")}:${el.getAttribute("data-plugin")}`);

  it("installs several packs picked at once on one Approve, each as it was shown, then restarts once", async () => {
    const { stand, applied } = oneSlot({
      a: { name: "alpha" },
      // Needs alpha, which comes in the same batch, and a plugin nothing brings.
      b: { name: "beta", waiting: [{ name: "alpha", from: "file:../alpha", by: "beta" }, { name: "gamma", from: "file:../gamma", by: "beta" }] },
    });
    drawn(stand);
    const dialog = await pick("a", "b");
    await waitFor(() => expect(shownChanges(dialog)).toEqual(["install:alpha", "install:beta"]), LOAD);
    expect([...dialog.querySelectorAll("[data-waiting]")].map((el) => el.getAttribute("data-waiting"))).toEqual(["gamma"]);
    expect(applied).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve and restart" }));
    await waitFor(() => expect(adminCalls(stand.posts).filter((call) => call.action === "restart")).toHaveLength(1), LOAD);
    expect(applied).toEqual(["a", "b"]);
  });

  it("keeps a pack waiting when the dialog closes, so another joins it, and one can be taken out again", async () => {
    const { stand, applied } = oneSlot({ a: { name: "alpha" }, b: { name: "artifacts", version: "0.9.0" }, c: { name: "gamma" } });
    drawn(stand);
    const dialog = await pick("a", "c");
    await waitFor(() => expect(shownChanges(dialog)).toEqual(["install:alpha", "install:gamma"]), LOAD);
    fireEvent.click(within(dialog).getByRole("button", { name: "Don't install Gamma" }));
    await waitFor(() => expect(shownChanges(dialog)).toEqual(["install:alpha"]));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText(/1 change waits/)).toBeTruthy();
    const again = await pick("b");
    await waitFor(() => expect(shownChanges(again)).toEqual(["install:alpha", "install:artifacts"]), LOAD);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // An installed plugin's update shows on its own row.
    expect(drawnPlugin("artifacts").textContent).toContain("Installs on restart");
    fireEvent.click(screen.getByRole("button", { name: "Review and restart" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Review and restart" })).getByRole("button", { name: "Approve and restart" }));
    await waitFor(() => expect(applied).toEqual(["a", "b"]), LOAD);
  });

  it("names a pack that doesn't read, with why, and keeps the others", async () => {
    const { stand } = oneSlot({ a: { name: "alpha" }, bad: { ok: false, reason: "package.json is missing." }, c: { name: "gamma" } });
    drawn(stand);
    const dialog = await pick("a", "bad", "c");
    await waitFor(() => expect(shownChanges(dialog)).toEqual(["install:alpha", "install:gamma"]), LOAD);
    expect(dialog.querySelector('[data-pack-unread="bad"]')?.textContent).toBe("bad wasn't added: package.json is missing.");
  });

  it("applies nothing that wasn't shown: a pack that now pulls in another tree stops there, and stays waiting", async () => {
    const pulls = (hash: string) => [{ name: "tally", version: "2.0.0", hash, files: [], turnsOn: false, pulledInBy: ["beta"] }];
    const packs: Record<string, Record<string, unknown>> = { a: { name: "alpha", dependencies: pulls("shown") }, b: { name: "beta", dependencies: pulls("shown") } };
    const { stand, applied } = oneSlot(packs);
    drawn(stand);
    const dialog = await pick("a", "b");
    await waitFor(() => expect(shownChanges(dialog)).toEqual(["install:alpha", "install:beta"]), LOAD);
    // alpha's tally is in by then, so alpha no longer names it; beta's is a tree nobody saw.
    packs.a = { name: "alpha" };
    packs.b = { name: "beta", dependencies: pulls("unseen") };
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve and restart" }));
    expect(await within(dialog).findByText(/beta now pulls in tally 2\.0\.0, which wasn't shown/, undefined, LOAD)).toBeTruthy();
    expect(applied).toEqual(["a"]);
    expect(adminCalls(stand.posts).find((call) => call.action === "applyPlugin")?.input).toEqual({ hash: "hash-a", scope: "folder" });
    expect(shownChanges(dialog)).toEqual(["install:beta"]);
    expect(adminCalls(stand.posts).some((call) => call.action === "restart")).toBe(false);
  });

  it("starts each plugin's settings from its own saved value: a field typed for one never carries into the next", async () => {
    const config = { type: "object", properties: { city: { type: "string", title: "City" } } };
    drawn(server({ settings: settings([listed("alpha", "ready", { config }), listed("beta", "ready", { config })]) }));
    fireEvent.click(await within(await screen.findByRole("region", { name: "Other" }, LOAD)).findByText("Alpha"));
    const alpha = await screen.findByRole("region", { name: "Alpha" });
    /** The plugin's one settings field, in its panel's form. */
    const city = (panel: HTMLElement) => waitFor(() => panel.querySelector<HTMLInputElement>("[data-plugin-settings-panel] form input")!, LOAD);
    fireEvent.change(await city(alpha), { target: { value: "typed-for-alpha" } });
    fireEvent.click(screen.getByRole("button", { name: /^Beta/ }));
    const beta = await screen.findByRole("region", { name: "Beta" });
    expect((await city(beta)).value).toBe("");
  });

  it("offers no install on a folder that isn't trusted, and says why", async () => {
    drawn(server({ settings: settings([listed("far", "untrusted", { problem: "/w is not a trusted folder, so its plugins aren't read." })], { folderTrusted: false }) }));
    expect(await screen.findByText(/This folder isn't trusted, so no plugin installs into it/, undefined, LOAD)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Install plugin" })).toBeNull();
    expect(drawnPlugin("far").textContent).toContain("Not read");
  });

  // The desktop stages a dropped pack, then opens `?screen=plugins&plugins=preview`: the install dialog
  // opens at the staged preview, and the address forgets the request so a reload doesn't preview again.
  for (const strict of [false, true]) {
    it(`opened with plugins=preview${strict ? " under StrictMode" : ""}, opens the install dialog at the staged preview and takes the request off the address`, async () => {
      window.history.replaceState(null, "", "/?screen=plugins&plugins=preview");
      try {
        const stand = server({ settings: settings(FOLDER), previewPlugin: { ok: true, name: "standup", version: "0.1.0", files: ["package.json"], workingRootFiles: [], hash: "ffff5555", source: "pack standup-0.1.0.fsd-plugin", replaces: {}, safeMode: true } });
        drawn(stand, { strict });
        const dialog = await screen.findByRole("dialog", { name: "Install plugins" }, LOAD);
        expect(await within(dialog).findByText(/Install standup 0\.1\.0/, undefined, LOAD)).toBeTruthy();
        expect(new URLSearchParams(window.location.search).get("plugins")).toBeNull();
        expect(new URLSearchParams(window.location.search).get("screen")).toBe("plugins");
        expect(dialog.querySelector("[data-plugin-problem]")).toBeNull();
        // Only the server holds it, and reading another pack would replace it there.
        expect((within(dialog).getByRole("button", { name: "Add more packs" }) as HTMLButtonElement).disabled).toBe(true);
      } finally {
        window.history.replaceState(null, "", "/");
      }
    });
  }

  it("opened without the request, previews nothing", async () => {
    const stand = server({ settings: settings(FOLDER) });
    drawn(stand);
    await screen.findByRole("region", { name: "Productivity" }, LOAD);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(adminCalls(stand.posts)).toEqual([]);
  });
});
