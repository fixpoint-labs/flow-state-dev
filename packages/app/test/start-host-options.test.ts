// FIX-3180 (agreed with FIX-3151 for FIX-3169): what `start` hands the host. An app names its own
// port, which `--port` still overrides; and a start whose runtime fails leaves a record the next
// start's Settings screen shows.
import { join } from "node:path";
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
