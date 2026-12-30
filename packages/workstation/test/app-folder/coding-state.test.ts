// FIX-3258
/**
 * Whether coding is on, resolved once at start from git, the repository and the `coding`
 * setting. Off always carries a reason and what to do; a folder with no git or no repository still
 * starts, with coding off.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { grantTrust, kitSettings, openAppFolder, resolveTrust } from "@flow-state-dev/app/host";
import { scriptedModels } from "../../../../labs/test-support/contract";
import { workstationApp } from "../../server/app.ts";
import { workstation } from "../../kit.mts";
import { codingOffLine, codingState } from "../../server/coding-state.ts";
import { resolveSettings } from "../../server/kit.ts";

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A fresh folder, real-pathed, a git repository when `repository`. */
function folder(repository: boolean): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "workstation-coding-")));
  roots.push(root);
  if (repository) execFileSync("git", ["init", "-q", root]);
  return root;
}

describe("the coding state", () => {
  it("is off in a repository whose coding setting is false, saying so and how to turn it on", async () => {
    const root = folder(true);
    const state = await codingState(root, resolveSettings({ coding: false }, {}));
    expect(state).toMatchObject({ on: false, repository: root });
    expect(state.on === false && state.reason).toMatch(/coding setting is off/);
    expect(state.on === false && state.remedy).toMatch(/workstation\.coding/);
  });

  it("is pinned off by WORKSTATION_CODING over the folder's setting, naming the variable as the way back", async () => {
    const root = folder(true);
    const settings = resolveSettings({ coding: true }, { WORKSTATION_CODING: "false" });
    expect(settings.pinned).toContainEqual({ setting: "coding", variable: "WORKSTATION_CODING", value: false });
    const state = await codingState(root, settings);
    expect(state.on === false && state.remedy).toMatch(/WORKSTATION_CODING/);
    expect(resolveSettings({}, { WORKSTATION_CODING: "true" }).coding).toBe(true);
    expect(() => resolveSettings({}, { WORKSTATION_CODING: "maybe" })).toThrow(/WORKSTATION_CODING/);
  });

  // trustedOnly, like `harness`: a folder nobody trusted can't turn coding on over the person's own `false`.
  it("can't be turned on by a folder nobody trusted", async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "workstation-coding-home-")));
    roots.push(home);
    vi.stubEnv("HOME", home);
    mkdirSync(join(home, ".flow-state"));
    writeFileSync(join(home, ".flow-state", "settings.json"), JSON.stringify({ workstation: { coding: false } }));
    const root = folder(true);
    mkdirSync(join(root, ".flow-state"));
    writeFileSync(join(root, ".flow-state", "settings.json"), JSON.stringify({ workstation: { coding: true } }));
    const read = await kitSettings(workstation).read({ workingRoot: root, trust: await resolveTrust(root, [workstation]) });
    expect((await codingState(root, resolveSettings(read, {}))).on).toBe(false);
    await grantTrust(root, [workstation]);
    const trusted = await kitSettings(workstation).read({ workingRoot: root, trust: await resolveTrust(root, [workstation]) });
    expect((await codingState(root, resolveSettings(trusted, {}))).on).toBe(true);
  });

  it("is on in the repository that holds the folder, at its top", async () => {
    const root = folder(true);
    expect(await codingState(join(root, "packages", "team"), resolveSettings({}, {}))).toEqual({ on: true, repository: root });
  });

  it("is off with no repository holding the folder, naming git init", async () => {
    const root = folder(false);
    const state = await codingState(root, resolveSettings({}, {}));
    expect(state).toMatchObject({ on: false, repository: null, reason: `no git repository holds ${root}` });
    expect(state.on === false && state.remedy).toContain(`git init ${root}`);
  });

  it("is off with no git on the machine, naming git and how to install it", async () => {
    vi.stubEnv("PATH", "");
    const state = await codingState(folder(false), resolveSettings({}, {}));
    expect(state).toMatchObject({ on: false, repository: null, reason: "git isn't installed" });
    expect(codingOffLine(state)).toBe("Coding is off: git isn't installed. Install it (on a Mac: xcode-select --install) and restart.");
  });
});

// D1: no git, or no repository, turns coding off; the team still starts.
describe("the start hook, with coding off", () => {
  /** Workstation started in `root` as `flow-state start` would start it, on scripted models and coders. */
  async function start(root: string) {
    mkdirSync(join(root, ".flow-state"), { recursive: true });
    writeFileSync(join(root, ".flow-state", "settings.json"), "{}\n");
    const opened = await openAppFolder({ app: "workstation", kit: workstation, workingRoot: root, principals: "single", write: () => {} });
    const state = await workstationApp(opened, { modelResolver: scriptedModels({}) as never, scriptedHarnessStepMs: 50 });
    try {
      return (await state.getRuntime()).registry.list().map((flow) => flow.id);
    } finally {
      await state.dispose().catch(() => {});
    }
  }

  it("starts in a folder no repository holds", async () => {
    expect(await start(folder(false))).not.toEqual([]);
  }, 60_000);

  it("starts with no git on the machine", async () => {
    vi.stubEnv("PATH", "");
    expect(await start(folder(false))).not.toEqual([]);
  }, 60_000);
});


// The real command, with no git on PATH: init makes the folder, no repository, and says coding is off and why.
describe("flow-state init with no git", () => {
  it("exits 0 with no .git, printing the coding-off line", () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "workstation-nogit-home-")));
    roots.push(home);
    const root = join(folder(false), "team");
    const bin = fileURLToPath(new URL("../../bin/flow-state.mjs", import.meta.url));
    const run = spawnSync(process.execPath, [bin, "init", root, "--trust"], { env: { PATH: "", HOME: home, NO_COLOR: "1" }, encoding: "utf8", timeout: 60_000 });
    expect(run.stdout).toContain("Coding is off: git isn't installed. Install it (on a Mac: xcode-select --install) and restart.");
    expect(run.status).toBe(0);
    expect(existsSync(join(root, ".flow-state", "settings.json"))).toBe(true);
    expect(existsSync(join(root, ".git"))).toBe(false);
  }, 60_000);
});
