// FIX-3180 (agreed with FIX-3151 for FIX-3169): what `start` hands the host. An app names its own
// port, which `--port` still overrides; and a start whose runtime fails leaves a record the next
// start's Settings screen shows.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { AppHostOptions } from "../src/host/server/serve-host";
import { useSandbox } from "./helpers";

let given: AppHostOptions | undefined;
vi.mock("../src/host/server/serve-host", () => ({
  runAppHost: async (options: AppHostOptions) => {
    given = options;
    return { url: "", devtoolUrl: undefined, exited: Promise.resolve(0), close: async () => {} };
  },
}));

const { createAppCli } = await import("../src/host/cli/cli");
const { readLastFailure } = await import("../src/host/server/last-failure");

const box = useSandbox();
const kit = { kitName: "note-app", configSchema: z.object({}) };
const io = () => ({ cwd: box.root, write: () => {} });

beforeEach(() => {
  given = undefined;
});

describe("start's port", () => {
  it("is the app's defaultPort when --port names none", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    await createAppCli({ app: "note-app", kit, defaultFolder: box.root, defaultPort: 4520, start: vi.fn() }).run(["start", box.root], io());
    expect(given?.port).toBe(4520);
  });

  it("is --port's when given, over defaultPort", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    await createAppCli({ app: "note-app", kit, defaultFolder: box.root, defaultPort: 4520, start: vi.fn() }).run(["start", box.root, "--port", "4999"], io());
    expect(given?.port).toBe(4999);
  });

  it("is a free one (0) with neither", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    await createAppCli({ app: "note-app", kit, defaultFolder: box.root, start: vi.fn() }).run(["start", box.root], io());
    expect(given?.port).toBe(0);
  });
});

describe("a start that fails", () => {
  it("records what failed, and when, in the app's data folder", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    const start = () => {
      throw new Error("the start hook threw on purpose");
    };
    await createAppCli({ app: "note-app", kit, defaultFolder: box.root, start }).run(["start", box.root], io());
    await expect(given!.runtime({ afterRestart: false, recovering: false })).rejects.toThrow("on purpose");
    const failure = readLastFailure(join(box.root, ".flow-state", "data", "note-app"));
    expect(failure?.message).toContain("the start hook threw on purpose");
    expect(Number.isNaN(Date.parse(failure!.at))).toBe(false);
  });
});

describe("start's pages and host", () => {
  it("hands the host the app's page meta, read when start runs", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    await createAppCli({ app: "note-app", kit, defaultFolder: box.root, pageMeta: () => ({ "note-app-mark": "1" }), start: vi.fn() }).run(["start", box.root], io());
    expect(given?.pageMeta).toEqual({ "note-app-mark": "1" });
  });

  // The page names its user in every per-user route. Without the user the runtime declares, it
  // falls back to the DevTool's default and the server refuses each of those routes as another's.
  it("hands the host the user the app's FlowState declares for its pages", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    const flowState = {
      meta: { devtool: { userId: "you" } },
      getRuntime: async () => ({ registry: { list: () => [] } }),
      dispose: async () => {},
    };
    await createAppCli({ app: "note-app", kit, defaultFolder: box.root, start: () => flowState as never }).run(["start", box.root], io());
    const runtime = await given!.runtime({ afterRestart: false, recovering: false });
    expect(runtime.devtoolConfig).toEqual({ userId: "you" });
  });

  it("with loopbackOnly, refuses a host that isn't loopback before anything listens, with the app's hint", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    const lines: string[] = [];
    const cli = createAppCli({ app: "note-app", kit, defaultFolder: box.root, loopbackOnly: { hint: "Run: note-app share" }, start: vi.fn() });
    for (const host of ["0.0.0.0", "::", "192.0.2.10"]) {
      expect(await cli.run(["start", box.root, "--host", host], { cwd: box.root, write: (line) => lines.push(line) })).toBe(2);
      expect(given).toBeUndefined();
    }
    expect(lines.join("\n")).toContain("Run: note-app share");
    expect(await cli.run(["start", box.root, "--host", "127.0.0.1"], io())).toBe(0);
    expect(given?.host).toBe("127.0.0.1");
  });
});

// A home directory under git (dotfiles): `start` refuses before the host runs or anything is
// written, as `init` does, so no `.flow-state/data/`, `.gitignore` or `last-failure.json` appears.
describe("start in the repository that holds $HOME", () => {
  it("refuses with gitRepository, and writes nothing in the folder", async () => {
    execFileSync("git", ["init", "-q", box.home]);
    const folder = join(box.home, "NoteApp");
    box.plant(folder, { ".flow-state/settings.json": "{}" });
    const files = () => readdirSync(folder, { recursive: true, encoding: "utf8" }).map((file) => relative(folder, join(folder, file))).sort();
    const before = files();
    const lines: string[] = [];
    const code = await createAppCli({ app: "note-app", kit, defaultFolder: folder, gitRepository: true, start: vi.fn() }).run(["start", folder], { cwd: box.root, write: (line) => lines.push(line) });
    // Were the host handed the runtime, it would run it: run it as the host would, so any write it makes shows.
    await given?.runtime({ afterRestart: false, recovering: false }).catch(() => {});
    expect(files()).toEqual(before);
    expect(given).toBeUndefined();
    expect(code).toBe(1);
    expect(lines.join("\n")).toContain(`git init ${folder}`);
  });
});
