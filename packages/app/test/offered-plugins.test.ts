// FIX-3551: the plugins an app's own checkout offers: what is there, how each installed copy stands
// against it, and the updates a start puts in. An installed copy is read by its file, `note.txt`,
// never by the version the list gives, which could be right while the old files run.
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { discoverPlugins, listPlugins } from "../src/admin/plugins";
import { applyStage, previewStage, removePlugin, setUpdates, stageOffered, stageUpload, turnOff, turnOn } from "../src/admin/plugin-changes";
import { packPlugin } from "../src/host/index";
import { updatePlugins, type PluginUpdates } from "../src/host/plugins/offered";
import { restartPutBack } from "../src/host/server/put-back";
import { disablePlugin, enablePlugins, grantTrust, readEnables, readPluginRecords, resolveTrust } from "../src/trust";
import { useSandbox } from "./helpers";
import { lockfile, useLibraryRegistry, type LockedLibrary } from "./library-registry";

const box = useSandbox();
const registry = useLibraryRegistry();
/** The app's own checkout's `plugins/`, and a second checkout's. */
const folder = () => join(box.root, "..", "checkout", "plugins");
const otherFolder = () => join(box.root, "..", "worktree", "plugins");
const scope = () => join(box.root, ".flow-state");
const from = async () => ({ workingRoot: box.root, trust: await resolveTrust(box.root, []) });
/** What the installed copy of `name` holds: what a start would run. */
const runs = (name = "notes") => readFileSync(join(scope(), "plugins", name, "note.txt"), "utf8");

interface Release {
  readonly name?: string;
  readonly flowState?: Record<string, unknown>;
  readonly peers?: Record<string, string>;
  readonly pkg?: Record<string, unknown>;
  readonly files?: Record<string, string>;
}

/** Write a plugin at `version` into `dir`, as a pull would: its note names the version. */
function release(version: string, { name = "notes", flowState = {}, peers = {}, pkg = {}, files = {} }: Release = {}, dir = folder()): string {
  rmSync(join(dir, name), { recursive: true, force: true });
  box.plant(join(dir, name), {
    "package.json": JSON.stringify({ name, version, peerDependencies: { "@flow-state-dev/core": ">=0.0.0", ...peers }, flowState, ...pkg }),
    "note.txt": `${name} ${version}`,
    ...files,
  });
  return join(dir, name);
}

/** Press Install or Update for `name` on the page, and approve it. */
async function install(name = "notes", dir = folder()): Promise<void> {
  await stageOffered(box.root, dir, name, "folder");
  await apply(dir);
}

async function apply(dir = folder()): Promise<void> {
  const shown = await previewStage(await from());
  if (!shown.ok) throw new Error(shown.reason);
  await applyStage(await from(), "single", shown.hash, "folder", (shown.dependencies ?? []).map((dependency) => dependency.hash), [shown.name], { ...quiet, folder: dir });
}

/** Install `name` at `version` from a pack named `file`, as an upload. */
async function installFile(version: string, file: string, release_: Release = {}): Promise<void> {
  const packed = await packPlugin(release(version, release_, join(box.root, "..", "builds")), join(box.root, "..", "out"));
  await stageUpload(box.root, new Blob([readFileSync(packed.file)]).stream(), file);
  await apply();
}

const start = async (recovering = false, dir = folder()): Promise<PluginUpdates> => updatePlugins(await from(), dir, { principals: "single", recovering });
const quiet: PluginUpdates = { folder: "", updated: new Map(), failed: new Map() };
/** How the page's list says `name` stands. */
const standing = async (updates: PluginUpdates = { ...quiet, folder: folder() }, name = "notes") => (await listPlugins(await from(), updates)).find((plugin) => plugin.name === name)?.standing;

beforeEach(async () => {
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  mkdirSync(folder(), { recursive: true });
  await grantTrust(box.root, []);
});

describe("what the folder offers", () => {
  it("lists each plugin in it with no registration, whether it is installed, and why one can't be", async () => {
    release("1.0.0", { pkg: { description: "Keeps notes." } });
    release("1.0.0", { name: "tally" });
    box.plant(folder(), { "README.md": "not a plugin", "tools/run.sh": "nor this" });
    box.plant(join(folder(), "misnamed"), { "package.json": readFileSync(join(folder(), "tally", "package.json"), "utf8") });
    release("1.0.0", { name: "future", peers: { "@flow-state-dev/core": ">=99.0.0" } });
    await install("tally");
    const listed = await discoverPlugins(await from(), folder());
    expect(listed.map(({ name, installed }) => [name, installed])).toEqual([["future", false], ["misnamed", false], ["notes", false], ["tally", true]]);
    expect(listed.find(({ name }) => name === "notes")).toEqual({ name: "notes", version: "1.0.0", description: "Keeps notes.", installed: false });
    expect(listed.find(({ name }) => name === "misnamed")!.problem).toContain('names "tally", not "misnamed"');
    expect(listed.find(({ name }) => name === "future")!.problem).toContain("not compatible");
    expect(JSON.stringify(listed)).not.toContain(folder());
  });

  it("names why a plugin that loads the project's files can't be installed on this project: a link, which no install takes", async () => {
    release("1.0.0", { name: "skills", flowState: { workingRoot: { "workforce/org/skills/": ".claude/skills/" } } });
    box.plant(box.root, { ".agents/skills/a/SKILL.md": "a" });
    mkdirSync(join(box.root, ".claude"));
    symlinkSync("../.agents/skills", join(box.root, ".claude", "skills"));
    expect((await discoverPlugins(await from(), folder()))[0]!.problem).toMatch(/link/);
  });

  it("is staged by name only: a path, or a plugin that isn't there, is refused", async () => {
    release("1.0.0");
    release("1.0.0", { name: "elsewhere" }, otherFolder());
    for (const name of ["../../worktree/plugins/elsewhere", join(otherFolder(), "elsewhere"), "elsewhere"]) {
      await expect(stageOffered(box.root, folder(), name, "folder")).rejects.toThrow(/is offered here/);
    }
  });

  it("installs the files that ship, and no others", async () => {
    release("1.0.0", { pkg: { files: ["note.txt"] }, files: { "test/a.test.ts": "", "screenshot.png": "" } });
    await install();
    expect(existsSync(join(scope(), "plugins", "notes", "test"))).toBe(false);
    expect(existsSync(join(scope(), "plugins", "notes", "screenshot.png"))).toBe(false);
    expect((await listPlugins(await from()))[0]).toMatchObject({ state: "ready", version: "1.0.0" });
  });
});

describe("a start after a pull", () => {
  it("runs the new version of a plugin installed from the folder, and says what it had", async () => {
    release("1.0.0");
    await install();
    release("1.1.0");
    expect((await standing())!.update).toEqual({ version: "1.1.0", older: false, why: "next-start" });
    expect(runs()).toBe("notes 1.0.0");
    const updates = await start();
    expect(runs()).toBe("notes 1.1.0");
    expect((await listPlugins(await from(), updates))[0]).toMatchObject({ state: "ready", version: "1.1.0", standing: { updatedFrom: "1.0.0", changed: false } });
    // And the next one after it: an update keeps following.
    release("1.2.0");
    await start();
    expect(runs()).toBe("notes 1.2.0");
  });

  it("never goes back to an older version, and takes the same version with other files as no update", async () => {
    release("1.1.0");
    await install();
    release("1.0.0");
    await start();
    release("1.1.0", { files: { "note.txt": "other files" } });
    await start();
    expect(runs()).toBe("notes 1.1.0");
    expect((await standing())!.update).toBeUndefined();
  });

  it("keeps a copy someone changed, by hand or by a Plugin Builder draft, and offers the new version as one that replaces the changes", async () => {
    release("1.0.0");
    await install();
    box.plant(scope(), { "plugins/notes/note.txt": "my own words" });
    release("1.1.0");
    await start();
    expect(runs()).toBe("my own words");
    expect(await standing()).toMatchObject({ changed: true, update: { version: "1.1.0", why: "changed" } });

    // Turned on again by its new hash, it loads, and it is still someone's own copy.
    await disablePlugin(await from(), "folder", "notes");
    const { hash } = await turnOn(await from(), "single", "folder", "notes", undefined);
    await turnOn(await from(), "single", "folder", "notes", hash);
    await start();
    expect(runs()).toBe("my own words");

    await stageOffered(box.root, folder(), "notes", "folder");
    expect(await previewStage(await from(), { ...quiet, folder: folder() })).toMatchObject({ ok: true, offered: { scope: "folder", replacesChanges: true } });
    await apply();
    expect(runs()).toBe("notes 1.1.0");
    release("1.2.0");
    await start();
    expect(runs()).toBe("notes 1.2.0");
  });

  it("keeps a Plugin Builder copy whose files are exactly as it was approved, through off and on too", async () => {
    release("1.0.0");
    await install();
    const { hash } = (await readEnables(scope())).notes!;
    await enablePlugins(await from(), [{ scope: "folder", name: "notes", hash, source: "plugin-builder:notes" }]);
    await disablePlugin(await from(), "folder", "notes");
    await turnOn(await from(), "single", "folder", "notes", hash);
    release("1.1.0");
    await start();
    expect(runs()).toBe("notes 1.0.0");
    expect(await standing()).toMatchObject({ changed: true, update: { why: "changed" } });
  });

  it("leaves one alone whose updates were turned off, through off and on and a replacement, until they are turned on", async () => {
    release("1.0.0");
    await install();
    await setUpdates(await from(), "single", "folder", "notes", false);
    release("1.1.0");
    await start();
    expect(runs()).toBe("notes 1.0.0");
    expect(await standing()).toMatchObject({ autoUpdate: false, update: { version: "1.1.0", why: "paused" } });
    await install();
    const { hash } = (await readEnables(scope())).notes!;
    await turnOff(await from(), "single", "folder", "notes");
    await turnOn(await from(), "single", "folder", "notes", hash);
    release("1.2.0");
    await start();
    expect(runs()).toBe("notes 1.1.0");
    await setUpdates(await from(), "single", "folder", "notes", true);
    await start();
    expect(runs()).toBe("notes 1.2.0");
  });

  it("doesn't touch a plugin that is off, and offers it the version", async () => {
    release("1.0.0");
    await install();
    await disablePlugin(await from(), "folder", "notes", "it threw");
    release("1.1.0");
    await start();
    expect(runs()).toBe("notes 1.0.0");
    expect((await standing())!.update).toMatchObject({ version: "1.1.0", why: "off" });
  });

  it("keeps what is kept of a plugin until it is removed", async () => {
    release("1.0.0");
    await install();
    await setUpdates(await from(), "single", "folder", "notes", false);
    await removePlugin(await from(), "single", "folder", "notes");
    expect(await readPluginRecords(scope())).toEqual({});
  });

  it("updates nothing in a folder that isn't trusted", async () => {
    release("1.0.0");
    await install();
    release("1.1.0");
    await updatePlugins({ workingRoot: box.root, trust: { trusted: false } }, folder(), { principals: "single", recovering: false });
    expect(runs()).toBe("notes 1.0.0");
  });

  it("follows only the checkout it was installed from", async () => {
    release("1.0.0");
    await install();
    release("1.5.0", {}, otherFolder());
    await start(false, otherFolder());
    expect(runs()).toBe("notes 1.0.0");
    expect((await standing({ ...quiet, folder: otherFolder() }))!.update).toMatchObject({ version: "1.5.0", why: "checkout" });
  });

  it("updates a plugin and the one it needs in one start, whichever comes first", async () => {
    const needs = (range: string) => ({ name: "board", peers: { notes: range } });
    release("1.0.0");
    release("1.0.0", needs(">=1.0.0"));
    await install();
    await install("board");
    release("2.0.0");
    release("2.0.0", needs(">=2.0.0"));
    await start();
    expect([runs(), runs("board")]).toEqual(["notes 2.0.0", "board 2.0.0"]);
  });
});

describe("a new version that asks for something new waits for a yes", () => {
  const key = { name: "NOTES_API_KEY", sentTo: "https://api.notes.example" };
  /** The copy stays, and its row says what the new one asks for. */
  const waits = async (asks: RegExp) => {
    await start();
    expect(runs()).toBe("notes 1.0.0");
    expect((await standing())!.update).toMatchObject({ version: "1.1.0", why: "asks", asks: [expect.stringMatching(asks)] });
    await install();
    expect(runs()).toBe("notes 1.1.0");
  };

  it("a key it didn't take", async () => {
    release("1.0.0");
    await install();
    release("1.1.0", { flowState: { keys: [key] } });
    await waits(/NOTES_API_KEY.*api\.notes\.example/);
  });

  it("a key it now sends elsewhere; the same key to the same place asks nothing", async () => {
    release("1.0.0", { flowState: { keys: [key] } });
    await install();
    release("1.1.0", { flowState: { keys: [{ ...key, sentTo: "https://other.example" }] } });
    await waits(/NOTES_API_KEY.*other\.example/);
    release("1.2.0", { flowState: { keys: [{ ...key, sentTo: "https://other.example" }] } });
    await start();
    expect(runs()).toBe("notes 1.2.0");
  });

  it("another plugin that isn't on; one already on asks nothing", async () => {
    release("1.0.0", { name: "tally" });
    release("1.0.0");
    await install();
    release("1.1.0", { peers: { tally: "file:../tally" } });
    await waits(/the plugin tally/);
    await install("tally");
    release("1.2.0", { peers: { tally: ">=1.0.0" } });
    await start();
    expect(runs()).toBe("notes 1.2.0");
    await turnOff(await from(), "single", "folder", "tally");
    release("1.3.0", { peers: { tally: ">=1.0.0" } });
    await start();
    expect(runs()).toBe("notes 1.2.0");
    expect((await standing())!.update!.asks).toEqual([expect.stringContaining("the plugin tally")]);
  });

  it("files it loads from the project, every time", async () => {
    box.plant(box.root, { "AGENTS.md": "the project's" });
    const flowState = { workingRoot: { "workforce/org/references/agents.md": "AGENTS.md" } };
    release("1.0.0", { flowState });
    await install();
    release("1.1.0", { flowState });
    await waits(/files it loads from your project/);
  });

  describe("libraries", () => {
    beforeEach(() => void vi.stubEnv("FSD_TEST_ONLY_LOOPBACK_PLUGIN_REGISTRY", registry.url));
    const withLibrary = (version: string, library: LockedLibrary): Release => {
      const dependencies = { [library.name]: library.version };
      return {
        pkg: { dependencies },
        files: { "package-lock.json": lockfile({ name: "notes", version, dependencies, peerDependencies: { "@flow-state-dev/core": ">=0.0.0" } }, [library]) },
      };
    };

    it("asks when they change, and not when only the plugin's own version in the lockfile does", async () => {
      const one = await registry.publish("stamp", "1.0.0", { "index.js": "1" });
      const two = await registry.publish("stamp", "1.0.1", { "index.js": "2" });
      release("1.0.0", withLibrary("1.0.0", one));
      await install();
      release("1.0.5", withLibrary("1.0.5", one));
      await start();
      expect(runs()).toBe("notes 1.0.5");
      release("1.1.0", withLibrary("1.1.0", two));
      await start();
      expect(runs()).toBe("notes 1.0.5");
      expect((await standing())!.update!.asks).toEqual(["different libraries"]);
    });

    it("asks for one with an install script, though the same one was allowed before", async () => {
      const scripted = await registry.publish("scripted", "1.0.0", { "index.js": "1" }, { postinstall: "true" });
      release("1.0.0", withLibrary("1.0.0", scripted));
      await install();
      release("1.1.0", withLibrary("1.1.0", scripted));
      await waits(/install script: scripted/);
    });

    it("keeps the version it has when its libraries can't be fetched, says why, and doesn't stop the start", async () => {
      const stamp = await registry.publish("stamp", "1.0.0", { "index.js": "1" });
      release("1.0.0", withLibrary("1.0.0", stamp));
      await install();
      release("1.1.0", withLibrary("1.1.0", stamp));
      // No npm to fetch them with, as offline.
      vi.stubEnv("PATH", "/nonexistent");
      const updates = await start();
      expect(runs()).toBe("notes 1.0.0");
      expect((await standing(updates))!.failure).toBeTruthy();
    });
  });

  it("and one this app can't run stays out, with why", async () => {
    release("1.0.0");
    await install();
    release("1.1.0", { peers: { "@flow-state-dev/core": ">=99.0.0" } });
    const updates = await start();
    expect(runs()).toBe("notes 1.0.0");
    expect(await standing(updates)).toMatchObject({ failure: expect.stringContaining("not compatible"), update: { problem: expect.stringContaining("not compatible") } });
  });
});

describe("a copy installed from a file", () => {
  it.each([
    ["1.0.0", "notes-1.0.0+2.fsd-plugin", false],
    ["2.1.2", "notes-2.1.2.fsd-plugin", true],
  ])("at %s never updates by itself, is offered the folder's 1.0.0, and follows it once it takes it", async (version, file, older) => {
    await installFile(version, file, { files: { "note.txt": "a trial build" } });
    release("1.0.0");
    await start();
    expect(runs()).toBe("a trial build");
    const listed = (await listPlugins(await from(), { ...quiet, folder: folder() }))[0]!;
    expect(listed).toMatchObject({ version, source: file, standing: { follows: false, update: { version: "1.0.0", older, why: "file" } } });
    await install();
    expect(runs()).toBe("notes 1.0.0");
    release("1.0.1");
    await start();
    expect(runs()).toBe("notes 1.0.1");
  });

  it("takes a plugin out of the folder's hands again when it replaces one that followed it", async () => {
    release("1.0.0");
    await install();
    await installFile("1.0.0", "notes-1.0.0+3.fsd-plugin", { files: { "note.txt": "a trial build" } });
    release("1.1.0");
    await start();
    expect(runs()).toBe("a trial build");
  });
});

describe("the start after a failed restart", () => {
  it("installs no update, and a plugin that restart updated is off, offered again, and not called changed", async () => {
    release("1.0.0");
    release("1.0.0", { name: "tally" });
    await install();
    await install("tally");
    const hooks = restartPutBack({ app: "note-app", workingRoot: box.root, principals: "single", dataRoot: join(scope(), "data", "note-app") });
    await hooks.onReady();
    release("1.1.0");
    await hooks.onOldChildExited();
    await start();
    expect(runs()).toBe("notes 1.1.0");
    await hooks.onRestartFailed("something else broke");
    release("1.1.0", { name: "tally" });

    await start(true);
    expect(runs("tally")).toBe("tally 1.0.0");
    expect((await readEnables(scope())).notes).toBeUndefined();
    expect(await standing()).toMatchObject({ changed: false, update: { version: "1.1.0", why: "undone" } });
    // Turned on by its switch, it follows the folder again: the next version is no one's edit of this one.
    const { hash } = await turnOn(await from(), "single", "folder", "notes", undefined, { ...quiet, folder: folder() });
    await turnOn(await from(), "single", "folder", "notes", hash, { ...quiet, folder: folder() });
    expect((await listPlugins(await from()))[0]).toMatchObject({ name: "notes", state: "ready" });
    release("1.2.0");
    await start();
    expect(runs()).toBe("notes 1.2.0");
  });
});
