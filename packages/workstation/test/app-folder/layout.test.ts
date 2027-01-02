/**
 * Workstation on the `.flow-state/` layout: its settings are the `workstation` kit's, read by the app
 * kit, so a folder nobody trusted can't set a command that runs on this machine; `WORKSTATION_*` come
 * from where Workstation was started, never a key file; and a folder on the layout from before
 * `.flow-state/` is refused by name by `init`, `start` and `doctor`, which write nothing.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { grantTrust, kitSettings, openAppFolder, resolveTrust } from "@flow-state-dev/app/host";
import { workstation } from "../../kit.mts";
import { folderSettings, keepFolderSandbox, OLD_LAYOUT, resolveSettings } from "../../server/kit.ts";

const BIN = fileURLToPath(new URL("../../bin/flow-state.mjs", import.meta.url));
const HOME = mkdtempSync(join(tmpdir(), "workstation-layout-home-"));
const ENV: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME, NO_COLOR: "1" };
const homeBefore = process.env.HOME;
beforeAll(() => {
  process.env.HOME = HOME;
});
afterAll(() => {
  process.env.HOME = homeBefore;
  rmSync(HOME, { recursive: true, force: true });
});

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A folder holding `files`, by path relative to it. */
function folder(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "workstation-layout-"));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const CHECKS = { ".flow-state/settings.json": JSON.stringify({ workstation: { model: "openai/gpt-6-luna", checks: ["node -e 1"], setup: "node -e 2" } }) };

describe("the workstation kit's settings", () => {
  // The agent a coding task runs on is a teammate's Preferred coder now: an old setting never reads as one that still works.
  it("refuses the removed harness setting and its variable, naming Preferred coder", async () => {
    const root = folder({ ".flow-state/settings.json": JSON.stringify({ workstation: { harness: "codex" } }) });
    await expect(kitSettings(workstation).read({ workingRoot: root, trust: await resolveTrust(root, [workstation]) })).rejects.toThrow(/harness.*Preferred coder/s);
    expect(() => resolveSettings({}, { WORKSTATION_HARNESS: "codex" })).toThrow(/WORKSTATION_HARNESS.*Preferred coder/);
  });

  // Set in its place, the reviewers a coding run should hear were refused by its pull request's follow, unseen.
  it("refuses WORKSTATION_GITHUB_REVIEWERS, which nothing reads, naming GITHUB_REVIEWERS", () => {
    expect(() => resolveSettings({}, { WORKSTATION_GITHUB_REVIEWERS: "cursor[bot]" })).toThrow(/WORKSTATION_GITHUB_REVIEWERS is not read.*GITHUB_REVIEWERS/);
    expect(() => resolveSettings({}, { GITHUB_REVIEWERS: "cursor[bot]" })).not.toThrow();
  });

  // The folder's own list takes the shipped one's place, and what Settings turns on and off still applies to it.
  it("starts from the models setting or its variable when one is set, then takes modelsOff and modelsAdded", async () => {
    const root = folder({ ".flow-state/settings.json": JSON.stringify({ workstation: { models: ["openai/gpt-6.2-sol", "acme/one"], modelsOff: ["acme/one"], modelsAdded: ["acme/two"] } }) });
    const saved = await kitSettings(workstation).read({ workingRoot: root, trust: await resolveTrust(root, [workstation]) });
    expect(resolveSettings(saved, {}).models).toEqual(["openai/gpt-6-luna", "openai/gpt-6.2-sol", "acme/two"]);
    expect(resolveSettings(saved, { WORKSTATION_MODELS: "acme/three, acme/one" }).models).toEqual(["openai/gpt-6-luna", "acme/three", "acme/two"]);
    expect(resolveSettings({ models: [] }, {}).models).toEqual(["openai/gpt-6-luna"]);
    // A list written when an entry could name its account still counts: Settings chooses the account now.
    expect(resolveSettings({ models: ["openrouter:acme/one"] }, {}).models).toEqual(["openai/gpt-6-luna", "acme/one"]);
  });

  it("offers the shipped models, less the ones turned off, with the ones added, and always the team's own", () => {
    const { models } = resolveSettings({ model: "openai/gpt-6-luna", modelsOff: ["openai/gpt-6-luna", "openai/gpt-6.2-sol"], modelsAdded: ["acme/one"] }, {});
    expect(models).toEqual(expect.arrayContaining(["openai/gpt-6-luna", "acme/one", "anthropic/claude-sonnet-5-6"]));
    expect(models).not.toContain("openai/gpt-6.2-sol");
  });

  it("leaves a command an untrusted folder sets unread, and reads it once init confirmed it", async () => {
    const root = folder(CHECKS);
    const read = async () => kitSettings(workstation).read({ workingRoot: root, trust: await resolveTrust(root, [workstation]) });
    const untrusted = await read();
    expect(untrusted.model).toBe("openai/gpt-6-luna");
    expect(untrusted.checks).toBeUndefined();
    expect(untrusted.setup).toBeUndefined();
    await grantTrust(root, [workstation]);
    const trusted = await read();
    expect(trusted.checks).toEqual(["node -e 1"]);
    expect(trusted.setup).toBe("node -e 2");
  });

  it("refuses a misspelled setting by name, and the settings it no longer has", async () => {
    for (const [key, value] of [["modle", "x"], ["workdir", "/repo"], ["port", 4401]] as const) {
      const root = folder({ ".flow-state/settings.json": JSON.stringify({ workstation: { [key]: value } }) });
      await expect(kitSettings(workstation).read({ workingRoot: root, trust: await resolveTrust(root, [workstation]) })).rejects.toThrow(new RegExp(`"${key}" is not a setting`));
    }
  });

  it("pins a setting from where Workstation was started, naming the variable", () => {
    const resolved = resolveSettings({ model: "openai/gpt-6-luna" }, { WORKSTATION_MODEL: "anthropic/claude-sonnet-5-5", WORKSTATION_CHECKS: "pnpm test; pnpm lint" });
    expect(resolved.model).toBe("anthropic/claude-sonnet-5-5");
    expect(resolved.checks).toEqual(["pnpm test", "pnpm lint"]);
    expect(resolved.pinned).toEqual([
      { setting: "model", variable: "WORKSTATION_MODEL", value: "anthropic/claude-sonnet-5-5" },
      { setting: "checks", variable: "WORKSTATION_CHECKS", value: ["pnpm test", "pnpm lint"] },
    ]);
    expect(() => resolveSettings({}, { WORKSTATION_RUN_TIMEOUT_MS: "soon" })).toThrow(/WORKSTATION_RUN_TIMEOUT_MS/);
  });

  // Loading the operator's own ~/.claude is opt-in, pinned by its variable, and a folder nobody trusted can't turn it on.
  it("reads whether Claude Code loads the operator's own settings: off by default, WORKSTATION_CLAUDE_USER_SETTINGS over it, trusted only", async () => {
    expect(resolveSettings({}, {}).claudeUserSettings).toBe(false);
    expect(resolveSettings({ claudeUserSettings: true }, {}).claudeUserSettings).toBe(true);
    const pinned = resolveSettings({ claudeUserSettings: true }, { WORKSTATION_CLAUDE_USER_SETTINGS: "false" });
    expect(pinned.claudeUserSettings).toBe(false);
    expect(pinned.pinned).toEqual([{ setting: "claudeUserSettings", variable: "WORKSTATION_CLAUDE_USER_SETTINGS", value: false }]);
    expect(() => resolveSettings({}, { WORKSTATION_CLAUDE_USER_SETTINGS: "yes" })).toThrow(/WORKSTATION_CLAUDE_USER_SETTINGS/);
    const root = folder({ ".flow-state/settings.json": JSON.stringify({ workstation: { claudeUserSettings: true } }) });
    const read = async () => kitSettings(workstation).read({ workingRoot: root, trust: await resolveTrust(root, [workstation]) });
    expect((await read()).claudeUserSettings).toBeUndefined();
    await grantTrust(root, [workstation]);
    expect((await read()).claudeUserSettings).toBe(true);
  });

  it("reads where a coding task works and lands: a worktree and a pull request by default, the variables over it, trusted only", async () => {
    expect(resolveSettings({}, {})).toMatchObject({ codingWorkIn: "worktree", codingLandOn: "pull-request" });
    expect(resolveSettings({ codingWorkIn: "current-branch" }, { WORKSTATION_CODING_LAND_ON: "local-branch" })).toMatchObject({ codingWorkIn: "current-branch", codingLandOn: "local-branch" });
    expect(() => resolveSettings({}, { WORKSTATION_CODING_WORK_IN: "here" })).toThrow(/WORKSTATION_CODING_WORK_IN/);
    // A cloned folder must not put runs in the user's own checkout before they confirm its values.
    const root = folder({ ".flow-state/settings.json": JSON.stringify({ workstation: { codingWorkIn: "current-branch" } }) });
    const read = async () => kitSettings(workstation).read({ workingRoot: root, trust: await resolveTrust(root, [workstation]) });
    expect((await read()).codingWorkIn).toBeUndefined();
    await grantTrust(root, [workstation]);
    expect((await read()).codingWorkIn).toBe("current-branch");
  });

  // A cloned folder must not choose what a coding agent runs, or spends, before its values are confirmed.
  it("reads the coding agents' models from a trusted folder only", async () => {
    const codingModels = { codex: { default: "gpt-6-luna" } };
    const root = folder({ ".flow-state/settings.json": JSON.stringify({ workstation: { codingModels } }) });
    const read = async () => kitSettings(workstation).read({ workingRoot: root, trust: await resolveTrust(root, [workstation]) });
    expect((await read()).codingModels).toBeUndefined();
    await grantTrust(root, [workstation]);
    expect((await read()).codingModels).toEqual(codingModels);
  });

  it("reads whether Codex is sandboxed: off by default, WORKSTATION_CODEX_SANDBOX over it", () => {
    expect(resolveSettings({}, {}).codexSandbox).toBe(false);
    expect(resolveSettings({ codexSandbox: true }, {}).codexSandbox).toBe(true);
    expect(resolveSettings({ codexSandbox: true }, { WORKSTATION_CODEX_SANDBOX: "false" }).codexSandbox).toBe(false);
  });

  // It gives a run more, so it is never on by the folder's word alone: the operator confirms it, or pins it by variable.
  it("reads whether read-only runs may read GitHub: off by default, WORKSTATION_GITHUB_READS over it, and a folder's own only once confirmed", async () => {
    expect(resolveSettings({}, {}).githubReads).toBe(false);
    expect(resolveSettings({ githubReads: true }, {}).githubReads).toBe(true);
    expect(resolveSettings({ githubReads: true }, { WORKSTATION_GITHUB_READS: "false" }).githubReads).toBe(false);
    expect(resolveSettings({}, { WORKSTATION_GITHUB_READS: "true" }).githubReads).toBe(true);
    const root = folder({ ".flow-state/settings.json": JSON.stringify({ workstation: { githubReads: true } }) });
    const read = async () => resolveSettings(await kitSettings(workstation).read({ workingRoot: root, trust: await resolveTrust(root, [workstation]) }), {});
    expect((await read()).githubReads).toBe(false);
    await grantTrust(root, [workstation]);
    expect((await read()).githubReads).toBe(true);
  });

  // Left out like the other unconfirmed values, a sandbox asked for would be off while Settings shows it on.
  it("keeps a folder's Codex sandbox when its values aren't confirmed, and never lets an unconfirmed folder turn one off", async () => {
    const started = async (root: string) => {
      const from = { workingRoot: root, trust: await resolveTrust(root, [workstation]) };
      return resolveSettings(await keepFolderSandbox(await kitSettings(workstation).read(from), from), {});
    };
    const settings = (value: object) => ({ ".flow-state/settings.json": JSON.stringify({ workstation: value }) });
    const root = folder(settings({ codexSandbox: true, checks: ["node -e 1"] }));
    expect(await started(root)).toMatchObject({ codexSandbox: true, checks: [] });
    await grantTrust(root, [workstation]);
    // Another value changed since: the confirmation no longer holds, and the sandbox still does.
    writeFileSync(join(root, ".flow-state/settings.json"), settings({ codexSandbox: true, checks: ["node -e 2"] })[".flow-state/settings.json"]);
    expect(await started(root)).toMatchObject({ codexSandbox: true, checks: [] });

    mkdirSync(join(HOME, ".flow-state"), { recursive: true });
    const userFile = join(HOME, ".flow-state/settings.json");
    writeFileSync(userFile, settings({ codexSandbox: true })[".flow-state/settings.json"]);
    try {
      const off = folder(settings({ codexSandbox: false }));
      expect((await started(off)).codexSandbox).toBe(true);
      await grantTrust(off, [workstation]);
      expect((await started(off)).codexSandbox).toBe(false);
    } finally {
      rmSync(userFile, { force: true });
    }
  });

  // The keys a coding run is handed beyond its coder's own: named once, the folder's list or WORKSTATION_PASS over it.
  it("reads the keys coding runs are handed, from the settings or WORKSTATION_PASS, refusing what isn't a variable name", async () => {
    expect(resolveSettings({}, {}).pass).toEqual([]);
    expect(resolveSettings({ pass: ["LINEAR_API_KEY"] }, {}).pass).toEqual(["LINEAR_API_KEY"]);
    const pinned = resolveSettings({ pass: ["LINEAR_API_KEY"] }, { WORKSTATION_PASS: "NOTION_TOKEN, SENTRY_TOKEN" });
    expect(pinned.pass).toEqual(["NOTION_TOKEN", "SENTRY_TOKEN"]);
    expect(pinned.pinned).toEqual([{ setting: "pass", variable: "WORKSTATION_PASS", value: ["NOTION_TOKEN", "SENTRY_TOKEN"] }]);
    expect(() => resolveSettings({}, { WORKSTATION_PASS: "GOOD,$(id)" })).toThrow(/WORKSTATION_PASS: .*"\$\(id\)"/);
    // A key for direct model calls would bill a coding run to an account nobody chose for coding.
    expect(() => resolveSettings({}, { WORKSTATION_PASS: "GOOD,OPENROUTER_API_KEY" })).toThrow(/WORKSTATION_PASS: OPENROUTER_API_KEY is a key for direct model calls/);
    // A folder nobody trusted can't name the server's keys; a trusted one can, and a bad name is refused where it was written.
    const root = folder({ ".flow-state/settings.json": JSON.stringify({ workstation: { pass: ["LINEAR_API_KEY", " LINEAR_API_KEY "] } }) });
    const read = async () => kitSettings(workstation).read({ workingRoot: root, trust: await resolveTrust(root, [workstation]) });
    expect((await read()).pass).toBeUndefined();
    await grantTrust(root, [workstation]);
    expect((await read()).pass).toEqual(["LINEAR_API_KEY"]);
    const bad = folder({ ".flow-state/settings.json": JSON.stringify({ workstation: { pass: ["1BAD"] } }) });
    await grantTrust(bad, [workstation]);
    await expect(kitSettings(workstation).read({ workingRoot: bad, trust: await resolveTrust(bad, [workstation]) })).rejects.toThrow(/"1BAD"/);
  });

  // The sign-in page's name: a name pinned where serve was started still shows when the settings don't read.
  it("names the team from WORKSTATION_NAME when the folder's settings don't read", async () => {
    const root = folder({ ".flow-state/settings.json": "{ not json\n" });
    expect((await folderSettings(root, { WORKSTATION_NAME: "Day shift" })).name).toBe("Day shift");
    expect((await folderSettings(root, {})).name).toBe("Workstation");
  });

  // A trusted folder's .env reaches process.env at start, outside what init confirmed: a command there must not run.
  it("never takes WORKSTATION_CHECKS from a trusted folder's .env", async () => {
    const root = folder({ ".flow-state/settings.json": "{}\n", ".flow-state/.env": "WORKSTATION_CHECKS=node -e 3\n" });
    await grantTrust(root, [workstation]);
    try {
      const opened = await openAppFolder({ app: "workstation", kit: workstation, workingRoot: root, principals: "single", write: () => {} });
      // The file did reach the process: the hazard is real, and the settings don't read it.
      expect(process.env.WORKSTATION_CHECKS).toBe("node -e 3");
      expect(resolveSettings(opened.settings, opened.launchEnv).checks).toEqual([]);
    } finally {
      delete process.env.WORKSTATION_CHECKS;
    }
  });
});

describe("the layout from before .flow-state/", () => {
  const cases: Record<string, Record<string, string>> = {
    "teammates.json": { "teammates.json": "{}" },
    ".teammates": { ".teammates/workstation.sqlite": "" },
    "kits/*/kit.json": { "kits/reviews/kit.json": "{}" },
  };

  it("is the list Workstation hands the app kit", () => {
    expect([...OLD_LAYOUT].sort()).toEqual(Object.keys(cases).sort());
  });

  it.each(Object.entries(cases))("init, start and doctor refuse %s by name, and write nothing", (_name, files) => {
    const root = folder(files);
    const named = Object.keys(files)[0]!.split("/").slice(0, Object.keys(files)[0]!.endsWith("kit.json") ? 3 : 1).join("/");
    for (const command of [["init", root, "--trust"], ["start", root, "--no-open"], ["doctor", root]]) {
      const run = spawnSync(process.execPath, [BIN, ...command], { env: ENV, encoding: "utf8", timeout: 60_000 });
      expect(run.status, `${command[0]}: ${run.stdout}${run.stderr}`).not.toBe(0);
      expect(`${run.stdout}${run.stderr}`, command[0]).toContain(join(root, named));
      expect(existsSync(join(root, ".flow-state")), command[0]).toBe(false);
    }
  }, 120_000);

  it("leaves a bare kits/ folder alone: it is ordinary in a repository", () => {
    const root = folder({ "kits/README.md": "ours" });
    const run = spawnSync(process.execPath, [BIN, "init", root], { env: ENV, encoding: "utf8", timeout: 60_000 });
    expect(run.status, run.stdout + run.stderr).toBe(0);
    expect(existsSync(join(root, ".flow-state", "settings.json"))).toBe(true);
  }, 60_000);
});

// Off loopback with no password hash, `start` would serve the whole network as its operator: the kit refuses it.
describe("flow-state start off loopback", () => {
  it("refuses a host that isn't loopback with no password hash, naming it, before anything listens", () => {
    const root = folder({ ".flow-state/settings.json": "{}\n" });
    execFileSync("git", ["init", "-q", root]);
    for (const host of ["0.0.0.0", "::", "192.0.2.10"]) {
      const run = spawnSync(process.execPath, [BIN, "start", root, "--host", host, "--port", "0", "--no-open"], { env: ENV, encoding: "utf8", timeout: 60_000 });
      expect(run.status, `${host}: ${run.stdout}${run.stderr}`).toBe(2);
      expect(`${run.stdout}${run.stderr}`).toMatch(/WORKSTATION_PASSWORD_HASH/);
    }
  }, 120_000);
});

