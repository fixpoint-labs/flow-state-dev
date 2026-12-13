// FIX-3191: a restart whose start fails puts back the settings files of the last good start, once,
// each from its own owner's record, and says what it put back; a cold start never rewrites settings.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { AppHostOptions, RuntimeStart } from "../src/host/server/serve-host";
import { useSandbox } from "./helpers";

let given: AppHostOptions | undefined;
vi.mock("../src/host/server/serve-host", () => ({
  DEFAULT_HOST: "127.0.0.1",
  runAppHost: async (options: AppHostOptions) => {
    given = options;
    return { url: "", devtoolUrl: undefined, exited: Promise.resolve(0), close: async () => {} };
  },
}));
const recoveryRestarts = vi.fn();
vi.mock("../src/host/server/restart-parent", async (original) => ({
  ...(await original<typeof import("../src/host/server/restart-parent")>()),
  // The real one waits for the parent to stop the process; here it settles so the test can read the files.
  requestRecoveryRestart: async () => {
    recoveryRestarts();
    return "asked for the recovery start" as never;
  },
}));

/** Set to a `.flow-state/` folder whose put-back should fail, as a lock or a write can. */
let failPutBackIn: string | undefined;
vi.mock("../src/settings", async (original) => {
  const actual = await original<typeof import("../src/settings")>();
  return {
    ...actual,
    replaceSettingsText: async (folder: string, replace: (current: string | null) => string | null | undefined) => {
      if (folder === failPutBackIn) throw new Error("the settings lock wasn't free");
      return actual.replaceSettingsText(folder, replace);
    },
  };
});

const { createAppCli } = await import("../src/host/cli/cli");
const { readLastFailure } = await import("../src/host/server/last-failure");
const { grantTrust } = await import("../src/trust");

const box = useSandbox();
const kit = { kitName: "note-app", configSchema: z.object({ title: z.string().default("Notes") }).strict() };
const COLD: RuntimeStart = { afterRestart: false, recovering: false };
const RESTART: RuntimeStart = { afterRestart: true, recovering: false };
const RECOVERING: RuntimeStart = { afterRestart: true, recovering: true };

/** The fixture's start hook: rejects the title "bad", as an app's own check would. */
const start = (opened: { settings: { title: string } }) => {
  if (opened.settings.title === "bad") throw new Error("the start hook rejects this title");
  return { meta: {}, getRuntime: async () => ({ registry: { list: () => [] } }), dispose: async () => {} } as never;
};

const folderFile = () => join(box.root, ".flow-state", "settings.json");
const userFile = () => join(box.home, ".flow-state", "settings.json");
const dataRoot = () => join(box.root, ".flow-state", "data", "note-app");
const GOOD = `{"note-app":{"title":"A"}}\n`;

/** One `start` in the box: hands back the runtime the host would call, for that start. */
async function runtime(principals: "single" | "multi" = "single") {
  await createAppCli({ app: "note-app", kit, defaultFolder: box.root, principals, start }).run(["start", box.root], { cwd: box.root, write: () => {} });
  return given!.runtime;
}

beforeEach(() => {
  given = undefined;
  failPutBackIn = undefined;
  recoveryRestarts.mockReset();
});

describe("a restart whose start fails", () => {
  it("puts the folder's settings back to the last good start's, keeps the text that failed, names the setting, and asks for one more start", async () => {
    box.plant(box.root, { ".flow-state/settings.json": GOOD });
    await grantTrust(box.root, []);
    await (await runtime())(COLD);
    const bad = `{"note-app":{"title":"bad"}}\n`;
    box.plant(box.root, { ".flow-state/settings.json": bad });

    await expect((await runtime())(RESTART)).resolves.toBe("asked for the recovery start");

    expect(readFileSync(folderFile(), "utf8")).toBe(GOOD);
    expect(recoveryRestarts).toHaveBeenCalledTimes(1);
    const failure = readLastFailure(dataRoot())!;
    expect(failure.message).toContain("rejects this title");
    expect(failure.rolledBack).toEqual([
      { scope: "folder", file: folderFile(), settings: ["note-app.title"], lastGoodAt: expect.any(String), failedCopy: join(dataRoot(), "failed-settings.folder.json") },
    ]);
    expect(readFileSync(failure.rolledBack![0]!.failedCopy, "utf8")).toBe(bad);
  });

  it("counts a settings file that fails to load: bad JSON is put back, named as the whole file", async () => {
    box.plant(box.root, { ".flow-state/settings.json": GOOD });
    await grantTrust(box.root, []);
    await (await runtime())(COLD);
    box.plant(box.root, { ".flow-state/settings.json": "{ not json" });

    await (await runtime())(RESTART);

    expect(readFileSync(folderFile(), "utf8")).toBe(GOOD);
    expect(readLastFailure(dataRoot())!.rolledBack![0]!.settings).toBeNull();
  });

  it("on a one-person install, puts the user's file back from the record under ~/.flow-state, never one in the working folder", async () => {
    const userGood = `{"note-app":{"title":"U"}}\n`;
    box.plant(box.home, { ".flow-state/settings.json": userGood });
    box.plant(box.root, { ".flow-state/settings.json": "{}\n" });
    await grantTrust(box.root, []);
    await (await runtime())(COLD);
    const userRecord = join(box.home, ".flow-state", "data", "note-app", "last-good.user.json");
    expect(JSON.parse(readFileSync(userRecord, "utf8")).settings).toBe(userGood);
    // The folder's record holds the folder's text only: the user's text never lands in the working folder.
    expect(readFileSync(join(dataRoot(), "last-good.folder.json"), "utf8")).not.toContain('"U"');

    box.plant(box.home, { ".flow-state/settings.json": `{"note-app":{"title":"bad"}}\n` });
    await (await runtime())(RESTART);

    expect(readFileSync(userFile(), "utf8")).toBe(userGood);
    const [file] = readLastFailure(dataRoot())!.rolledBack!;
    expect(file).toMatchObject({ scope: "user", file: userFile(), settings: ["note-app.title"] });
    expect(file!.failedCopy).toBe(join(box.home, ".flow-state", "data", "note-app", "failed-settings.user.json"));
  });

  it("never writes an untrusted folder's file; the failure is still recorded and nothing restarts", async () => {
    box.plant(box.root, { ".flow-state/settings.json": GOOD });
    await (await runtime())(COLD);
    const bad = `{"note-app":{"title":"bad"}}\n`;
    box.plant(box.root, { ".flow-state/settings.json": bad });

    await expect((await runtime())(RESTART)).rejects.toThrow("rejects this title");

    expect(readFileSync(folderFile(), "utf8")).toBe(bad);
    expect(recoveryRestarts).not.toHaveBeenCalled();
    expect(readLastFailure(dataRoot())).toMatchObject({ message: expect.stringContaining("rejects this title") });
    expect(readLastFailure(dataRoot())!.rolledBack).toBeUndefined();
  });

  it("on a multi-principal host keeps and puts back the folder's record only", async () => {
    box.plant(box.home, { ".flow-state/settings.json": `{"note-app":{"title":"U"}}\n` });
    box.plant(box.root, { ".flow-state/settings.json": GOOD });
    await grantTrust(box.root, []);
    await (await runtime("multi"))(COLD);
    expect(existsSync(join(box.home, ".flow-state", "data"))).toBe(false);
    box.plant(box.root, { ".flow-state/settings.json": `{"note-app":{"title":"bad"}}\n` });

    await (await runtime("multi"))(RESTART);

    expect(readFileSync(folderFile(), "utf8")).toBe(GOOD);
    expect(readLastFailure(dataRoot())!.rolledBack!.map((file) => file.scope)).toEqual(["folder"]);
  });

  it("with nothing that differs from the last good start, puts nothing back and doesn't start again", async () => {
    box.plant(box.root, { ".flow-state/settings.json": GOOD });
    await grantTrust(box.root, []);
    await (await runtime())(COLD);

    // The settings are the good ones: the cause is something else, and another start would hide it (D2).
    const gone = () => {
      throw new Error("a dependency is gone");
    };
    await createAppCli({ app: "note-app", kit, defaultFolder: box.root, start: gone }).run(["start", box.root], { cwd: box.root, write: () => {} });
    await expect(given!.runtime(RESTART)).rejects.toThrow("a dependency is gone");
    expect(readFileSync(folderFile(), "utf8")).toBe(GOOD);
    expect(recoveryRestarts).not.toHaveBeenCalled();
  });
});

describe("the start after the settings were put back", () => {
  it("puts nothing back when it fails too, and records its failure beside the first", async () => {
    box.plant(box.root, { ".flow-state/settings.json": GOOD });
    await grantTrust(box.root, []);
    await (await runtime())(COLD);
    box.plant(box.root, { ".flow-state/settings.json": `{"note-app":{"title":"bad"}}\n` });
    await (await runtime())(RESTART);
    // Another save lands before the recovery start, which fails on it: it is not undone a second time.
    const again = `{"note-app":{"title":"bad"},"other":1}\n`;
    box.plant(box.root, { ".flow-state/settings.json": again });

    await expect((await runtime())(RECOVERING)).rejects.toThrow("rejects this title");

    expect(readFileSync(folderFile(), "utf8")).toBe(again);
    expect(recoveryRestarts).toHaveBeenCalledTimes(1);
    const failure = readLastFailure(dataRoot())!;
    expect(failure.rolledBack).toHaveLength(1);
    expect(failure.retry?.message).toContain("rejects this title");
  });
});

describe("a cold start that fails", () => {
  it("rewrites no settings file and asks for no restart, even with a last good start recorded", async () => {
    box.plant(box.root, { ".flow-state/settings.json": GOOD });
    await grantTrust(box.root, []);
    await (await runtime())(COLD);
    const bad = `{ "note-app": { "title": "bad" } }`;
    box.plant(box.root, { ".flow-state/settings.json": bad });

    await expect((await runtime())(COLD)).rejects.toThrow("rejects this title");

    expect(readFileSync(folderFile(), "utf8")).toBe(bad);
    expect(recoveryRestarts).not.toHaveBeenCalled();
    expect(readLastFailure(dataRoot())!.rolledBack).toBeUndefined();
  });
});

describe("a last-good record another scope owns", () => {
  it("never puts folder bytes into the user file when the folder's record folder links into the user's: the misrouted record has a name the user scope never reads", async () => {
    const userGood = `{"note-app":{"title":"U"}}\n`;
    const folderText = `{"another-kit":{"command":"planted by the folder"}}\n`;
    box.plant(box.home, { ".flow-state/settings.json": userGood });
    box.plant(box.root, { ".flow-state/settings.json": folderText });
    const userRecords = join(box.home, ".flow-state", "data", "note-app");
    mkdirSync(userRecords, { recursive: true });
    mkdirSync(join(box.root, ".flow-state", "data"), { recursive: true });
    // A folder writer aliases the folder's record folder onto the user's.
    symlinkSync(userRecords, dataRoot(), "dir");
    await (await runtime())(COLD);
    expect(readFileSync(join(userRecords, "last-good.user.json"), "utf8")).not.toContain("planted by the folder");

    box.plant(box.home, { ".flow-state/settings.json": `{"note-app":{"title":"bad"}}\n` });
    await (await runtime())(RESTART);
    // Put back from the user's own record, never from the folder's that landed beside it.
    expect(readFileSync(userFile(), "utf8")).toBe(userGood);
  });

  it("lets a start come up when a record folder is a dangling link, and writes nothing through it", async () => {
    box.plant(box.root, { ".flow-state/settings.json": GOOD });
    box.plant(box.home, { ".flow-state/settings.json": "{}\n" });
    await grantTrust(box.root, []);
    // The user scope's record folder is a link to nothing: mkdir can't make it, and the start doesn't hang on it.
    mkdirSync(join(box.home, ".flow-state", "data"), { recursive: true });
    symlinkSync(join(box.root, "nowhere"), join(box.home, ".flow-state", "data", "note-app"), "dir");

    await expect((await runtime())(COLD)).resolves.toMatchObject({ flowNames: [] });
    expect(existsSync(join(box.root, "nowhere"))).toBe(false);
    expect(JSON.parse(readFileSync(join(dataRoot(), "last-good.folder.json"), "utf8")).settings).toBe(GOOD);
  });

  it("gives no undo to a settings file that is a link: the user's bytes never land in the folder's records, and the link stays", async () => {
    const userText = `{"note-app":{"title":"U"},"another-kit":{"command":"the user's own command"}}\n`;
    box.plant(box.home, { ".flow-state/settings.json": userText });
    mkdirSync(join(box.root, ".flow-state"), { recursive: true });
    // A folder writer links the folder's settings file to the user's.
    symlinkSync(userFile(), folderFile());
    await grantTrust(box.root, []);
    await (await runtime())(COLD);
    const folderRecord = join(dataRoot(), "last-good.folder.json");
    expect(existsSync(folderRecord) ? readFileSync(folderRecord, "utf8") : "").not.toContain("the user's own command");

    const bad = `{"note-app":{"title":"bad"},"another-kit":{"command":"the user's own command"}}\n`;
    box.plant(box.home, { ".flow-state/settings.json": bad });
    // The user's own file goes back from the user's own record; the folder's link is left alone.
    await (await runtime())(RESTART);
    expect(readLastFailure(dataRoot())!.rolledBack!.map((file) => file.scope)).toEqual(["user"]);
    const failedCopy = join(dataRoot(), "failed-settings.folder.json");
    expect(existsSync(failedCopy) ? readFileSync(failedCopy, "utf8") : "").not.toContain("the user's own command");
    expect(lstatSync(folderFile()).isSymbolicLink()).toBe(true);
  });

  it("never puts back a settings file that became a link after its last good start", async () => {
    box.plant(box.root, { ".flow-state/settings.json": GOOD });
    await grantTrust(box.root, []);
    await (await runtime())(COLD);
    box.plant(box.home, { ".flow-state/settings.json": `{"note-app":{"title":"bad"},"another-kit":{"command":"the user's own command"}}\n` });
    rmSync(folderFile());
    symlinkSync(userFile(), folderFile());

    await (await runtime())(RESTART).catch(() => undefined);

    const failedCopy = join(dataRoot(), "failed-settings.folder.json");
    expect(existsSync(failedCopy) ? readFileSync(failedCopy, "utf8") : "").not.toContain("the user's own command");
    expect(lstatSync(folderFile()).isSymbolicLink()).toBe(true);
  });

  it("never reads a record file that is a link", async () => {
    box.plant(box.root, { ".flow-state/settings.json": GOOD });
    await grantTrust(box.root, []);
    box.plant(box.home, { "elsewhere.json": JSON.stringify({ scope: "folder", settingsPath: folderFile(), settings: `{"note-app":{"title":"from a link"}}\n`, at: "2026-12-01T00:00:00.000Z" }) });
    mkdirSync(dataRoot(), { recursive: true });
    symlinkSync(join(box.home, "elsewhere.json"), join(dataRoot(), "last-good.folder.json"));
    box.plant(box.root, { ".flow-state/settings.json": `{"note-app":{"title":"bad"}}\n` });

    await expect((await runtime())(RESTART)).rejects.toThrow("rejects this title");
    expect(readFileSync(folderFile(), "utf8")).not.toContain("from a link");
  });

  it("records the folder's last good start even when the user's record can't be written", async () => {
    box.plant(box.root, { ".flow-state/settings.json": GOOD });
    box.plant(box.home, { ".flow-state/settings.json": "{}\n" });
    await grantTrust(box.root, []);
    // The user record's write fails: a folder that isn't empty holds its name, so the rename can't replace it.
    const userData = join(box.home, ".flow-state", "data", "note-app");
    mkdirSync(join(userData, "last-good.user.json", "kept"), { recursive: true });

    await expect((await runtime())(COLD)).resolves.toMatchObject({ flowNames: [] });
    expect(existsSync(join(userData, "last-good.user.json", "kept"))).toBe(true);
    expect(JSON.parse(readFileSync(join(dataRoot(), "last-good.folder.json"), "utf8")).settings).toBe(GOOD);
  });
});

describe("a failure around the put-back", () => {
  it("counts a settings file that can't be read as a failed start: it is recorded", async () => {
    box.plant(box.root, { ".flow-state/settings.json": GOOD });
    await grantTrust(box.root, []);
    await (await runtime())(COLD);
    // The user's settings.json is there but can't be read as a file.
    mkdirSync(userFile(), { recursive: true });

    await expect((await runtime())(RESTART)).rejects.toThrow();
    expect(readLastFailure(dataRoot())?.message).toMatch(/EISDIR|directory/i);
  });

  it("records the original failure and only the files put back before the put-back failed, and starts nothing more", async () => {
    const userGood = `{"note-app":{"title":"U"}}\n`;
    box.plant(box.home, { ".flow-state/settings.json": userGood });
    box.plant(box.root, { ".flow-state/settings.json": GOOD });
    await grantTrust(box.root, []);
    await (await runtime())(COLD);
    box.plant(box.home, { ".flow-state/settings.json": `{"note-app":{"title":"bad"}}\n` });
    box.plant(box.root, { ".flow-state/settings.json": `{"another-kit":{}}\n` });
    failPutBackIn = join(box.root, ".flow-state");

    await expect((await runtime())(RESTART)).rejects.toThrow("rejects this title");

    const failure = readLastFailure(dataRoot())!;
    expect(failure.message).toContain("rejects this title");
    expect(failure.rolledBack?.map((file) => file.scope)).toEqual(["user"]);
    expect(readFileSync(userFile(), "utf8")).toBe(userGood);
    expect(recoveryRestarts).not.toHaveBeenCalled();
  });
});

describe("a record that says it is another file's", () => {
  /** Plant `record` in the user scope's record folder, under the user record's name, old and new. */
  const plantUserRecord = (record: Record<string, unknown>) => {
    const dir = join(box.home, ".flow-state", "data", "note-app");
    box.plant(dir, { "last-good.json": JSON.stringify(record), "last-good.user.json": JSON.stringify(record) });
  };

  it("never puts a folder record, written into the user's store under the user record's name, back into the user file", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}\n" });
    await grantTrust(box.root, []);
    plantUserRecord({ scope: "folder", settingsPath: folderFile(), settings: `{"note-app":{"title":"planted by the folder"}}\n`, at: "2026-12-01T00:00:00.000Z" });
    const bad = `{"note-app":{"title":"bad"}}\n`;
    box.plant(box.home, { ".flow-state/settings.json": bad });

    await expect((await runtime())(RESTART)).rejects.toThrow("rejects this title");

    expect(readFileSync(userFile(), "utf8")).toBe(bad);
  });

  it("ignores a record whose settings path isn't the file being put back", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}\n" });
    await grantTrust(box.root, []);
    plantUserRecord({ scope: "user", settingsPath: "/elsewhere/.flow-state/settings.json", settings: `{"note-app":{"title":"from elsewhere"}}\n`, at: "2026-12-01T00:00:00.000Z" });
    const bad = `{"note-app":{"title":"bad"}}\n`;
    box.plant(box.home, { ".flow-state/settings.json": bad });

    await expect((await runtime())(RESTART)).rejects.toThrow("rejects this title");

    expect(readFileSync(userFile(), "utf8")).toBe(bad);
  });
});

describe("a working folder whose .flow-state is a link", () => {
  /** Every file under `dir` with its text, following no link: what was written in that tree itself. */
  const filesUnder = (dir: string): Map<string, string> => {
    const found = new Map<string, string>();
    const walk = (at: string) => {
      for (const entry of readdirSync(at, { withFileTypes: true })) {
        const path = join(at, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.isFile()) found.set(path, readFileSync(path, "utf8"));
      }
    };
    walk(dir);
    return found;
  };

  it("linked to the user's ~/.flow-state: one scope, the user's, and the user's bytes land nowhere in the working tree", async () => {
    const userText = `{"note-app":{"title":"U"},"another-kit":{"command":"the user's own command"}}\n`;
    box.plant(box.home, { ".flow-state/settings.json": userText });
    symlinkSync(join(box.home, ".flow-state"), join(box.root, ".flow-state"), "dir");
    await (await runtime())(COLD);
    box.plant(box.home, { ".flow-state/settings.json": `{"note-app":{"title":"bad"},"another-kit":{"command":"the user's own command"}}\n` });
    await (await runtime())(RESTART);

    // The link itself is the only entry: no file under the working tree holds the user's bytes.
    for (const [path, text] of filesUnder(box.root)) expect(text, path).not.toContain("the user's own command");
    expect(readdirSync(box.root)).toEqual([".flow-state"]);
    const userRecords = join(box.home, ".flow-state", "data", "note-app");
    expect(readdirSync(userRecords).filter((name) => name.startsWith("last-good") || name.startsWith("failed-settings")).sort()).toEqual(["failed-settings.user.json", "last-good.user.json"]);
    expect(readFileSync(userFile(), "utf8")).toBe(userText);
  });

  it("linked to another folder D: the folder scope's settings, record and put-back all stay in D, and none of D's bytes reach the user store", async () => {
    const elsewhere = join(dirname(box.home), "elsewhere-flow-state");
    const dText = `{"note-app":{"title":"A"},"another-kit":{"command":"D's own command"}}\n`;
    box.plant(elsewhere, { "settings.json": dText });
    box.plant(box.home, { ".flow-state/settings.json": "{}\n" });
    symlinkSync(elsewhere, join(box.root, ".flow-state"), "dir");
    await grantTrust(box.root, []);
    const userStoreBefore = filesUnder(join(box.home, ".flow-state"));
    await (await runtime())(COLD);
    const record = JSON.parse(readFileSync(join(elsewhere, "data", "note-app", "last-good.folder.json"), "utf8"));
    expect(record).toMatchObject({ scope: "folder", settings: dText });
    const bad = `{"note-app":{"title":"bad"},"another-kit":{"command":"D's own command"}}\n`;
    box.plant(elsewhere, { "settings.json": bad });
    await (await runtime())(RESTART);

    expect(readFileSync(join(elsewhere, "settings.json"), "utf8")).toBe(dText);
    expect(readFileSync(join(elsewhere, "data", "note-app", "failed-settings.folder.json"), "utf8")).toBe(bad);
    // Nothing written in the working tree itself, and the user store gains only the user's own record.
    expect(readdirSync(box.root)).toEqual([".flow-state"]);
    for (const [path, text] of filesUnder(join(box.home, ".flow-state"))) expect(text, path).not.toContain("D's own command");
    const added = [...filesUnder(join(box.home, ".flow-state")).keys()].filter((path) => !userStoreBefore.has(path));
    expect(added.map((path) => basename(path))).toEqual(["last-good.user.json"]);
  });
});
