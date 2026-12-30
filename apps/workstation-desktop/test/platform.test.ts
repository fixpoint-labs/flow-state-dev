// FIX-3156 D1: every per-OS decision is a row, and an OS with no row is refused, never guessed.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PLATFORMS, platformDecisions } from "../src/platform";

describe("the per-OS table", () => {
  it("has a row for each OS the app is built for, and refuses one it has none for", () => {
    expect(Object.keys(PLATFORMS).sort()).toEqual(["darwin", "linux", "win32"]);
    expect(platformDecisions("linux")).toBe(PLATFORMS.linux);
    expect(() => platformDecisions("aix")).toThrow(/no decisions for aix/);
  });

  it("is reached on the OS this runs on", () => {
    expect(() => platformDecisions()).not.toThrow();
  });
});

describe("the default team folder", () => {
  // D2: the desktop opens the command's own default, and changes with it.
  it("is the one `workstation help` names", async () => {
    const { DEFAULT_FOLDER } = await import("../src/default-folder");
    const bin = fileURLToPath(new URL("../node_modules/@flow-state-dev/workstation/bin/flow-state.mjs", import.meta.url));
    const help = execFileSync(process.execPath, [bin, "help"], { encoding: "utf8" });
    expect(help).toMatch(new RegExp(`else ${DEFAULT_FOLDER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.?\\s*$`));
  });
});

describe("the controls a build can be made with", () => {
  // The goal's controls are fixed in a build; the packaged app's two are new in slice 3.
  it("include the bundled Node's and Quit's", async () => {
    const { CONTROLS } = await import("../scripts/controls.mjs");
    expect(CONTROLS).toEqual(expect.arrayContaining(["trust-healthz", "no-secret-header", "system-node", "leave-host"]));
  });
});
