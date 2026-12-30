// FIX-3191, narrowed by FIX-3227: a start that fails records what failed for the Settings screen;
// a restart the app asked for is undone by the restart parent from its own copies, so the failing
// child itself only reports the failure and writes nothing; a cold start never rewrites settings.
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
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
const reported = vi.fn();
vi.mock("../src/host/server/restart-parent", async (original) => ({
  ...(await original<typeof import("../src/host/server/restart-parent")>()),
  reportStartFailed: async (message: string) => void reported(message),
}));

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
const dataRoot = () => join(box.root, ".flow-state", "data", "note-app");
const BAD = `{"note-app":{"title":"bad"}}\n`;

/** One `start` in the box: hands back the runtime the host would call, for that start. */
async function runtime() {
  await createAppCli({ app: "note-app", kit, defaultFolder: box.root, start }).run(["start", box.root], { cwd: box.root, write: () => {} });
  return given!.runtime;
}

beforeEach(() => {
  given = undefined;
  reported.mockReset();
});

describe("start's host", () => {
  it("is handed the restart parent's put-back, readiness timeout and all", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}\n" });
    await runtime();

    expect(given!.restarts).toMatchObject({ readyTimeoutMs: expect.any(Number) });
  });
});

describe("a restart whose start fails, in the child", () => {
  it("reports the failure to the restart parent and writes nothing: no settings put back, no record", async () => {
    box.plant(box.root, { ".flow-state/settings.json": BAD });
    await grantTrust(box.root, []);

    await expect((await runtime())(RESTART)).rejects.toThrow("rejects this title");

    expect(reported).toHaveBeenCalledWith(expect.stringContaining("rejects this title"));
    expect(readFileSync(folderFile(), "utf8")).toBe(BAD);
    expect(readLastFailure(dataRoot())).toBeNull();
  });

  it("reports a settings file that fails to load as the failure", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{ not json" });

    await expect((await runtime())(RESTART)).rejects.toThrow();

    expect(reported).toHaveBeenCalledTimes(1);
    expect(readFileSync(folderFile(), "utf8")).toBe("{ not json");
  });
});

describe("the recovery start", () => {
  it("records its failure beside the put-back's, and reports nothing to put back again", async () => {
    box.plant(box.root, { ".flow-state/settings.json": BAD });
    box.plant(dataRoot(), { "last-failure.json": JSON.stringify({ message: "the plugin threw", at: "2026-12-14T00:00:00.000Z", plugins: [{ scope: "folder", name: "broken", outcome: "off" }] }) });

    await expect((await runtime())(RECOVERING)).rejects.toThrow("rejects this title");

    expect(reported).not.toHaveBeenCalled();
    const failure = readLastFailure(dataRoot())!;
    expect(failure.message).toBe("the plugin threw");
    expect(failure.plugins).toHaveLength(1);
    expect(failure.retry?.message).toContain("rejects this title");
  });
});

describe("a cold start", () => {
  it("that fails records the failure and rewrites no settings file", async () => {
    box.plant(box.root, { ".flow-state/settings.json": BAD });

    await expect((await runtime())(COLD)).rejects.toThrow("rejects this title");

    expect(readFileSync(folderFile(), "utf8")).toBe(BAD);
    expect(reported).not.toHaveBeenCalled();
    expect(readLastFailure(dataRoot())).toMatchObject({ message: expect.stringContaining("rejects this title") });
    expect(readLastFailure(dataRoot())!.rolledBack).toBeUndefined();
  });

  it("that comes up writes no last-good record: nothing reads one", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}\n" });
    box.plant(box.home, { ".flow-state/settings.json": "{}\n" });

    await expect((await runtime())(COLD)).resolves.toMatchObject({ flowNames: [] });

    const records = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((name) => name.startsWith("last-good")) : []);
    expect(records(dataRoot())).toEqual([]);
    expect(records(join(box.home, ".flow-state", "data", "note-app"))).toEqual([]);
  });

  it("counts a settings file that can't be read as a failed start", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}\n" });
    mkdirSync(join(box.home, ".flow-state", "settings.json"), { recursive: true });

    await expect((await runtime())(COLD)).rejects.toThrow();
    expect(readLastFailure(dataRoot())?.message).toMatch(/EISDIR|directory/i);
  });
});
