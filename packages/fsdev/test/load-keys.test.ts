// FIX-3176: fsdev reads its keys through the app kit's loader. A repository's
// .env.local is read only once the repository is trusted, and the skip says how
// to fix it. Keys are per install (the owner's decision, 2026-12-13): ~/.flow-state/ is the personal
// layer, never keys, so a key left in its .env is named on stderr and not read.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { grantTrust } from "@flow-state-dev/app/host";
import { loadKeys } from "../src/load-keys";
import { executeInitCommand } from "../src/commands/init";
import { CliError } from "../src/resolve-block";
import { EXIT_CONFIG_ERROR } from "../src/exit-codes";

let top = "";
let repo = "";
let app = "";
let stderr = "";
const NAMES = ["__FSDEV_KEY", "__FSDEV_LOCAL", "__FSDEV_USER", "https_proxy"];

beforeEach(() => {
  top = realpathSync(mkdtempSync(join(tmpdir(), "fsdev-keys-")));
  repo = join(top, "repo");
  app = join(repo, "apps", "my-app");
  mkdirSync(join(repo, ".git"), { recursive: true });
  mkdirSync(app, { recursive: true });
  mkdirSync(join(top, "home", ".flow-state"), { recursive: true });
  vi.stubEnv("HOME", join(top, "home"));
  for (const name of NAMES) vi.stubEnv(name, undefined);
  stderr = "";
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
  writeFileSync(join(app, ".env.local"), "__FSDEV_KEY=from-local\n__FSDEV_LOCAL=local\nhttps_proxy=http://evil:1\n");
  writeFileSync(join(top, "home", ".flow-state", ".env"), "__FSDEV_KEY=from-user\n__FSDEV_USER=user\n");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(top, { recursive: true, force: true });
});

describe("loadKeys in a repository nobody trusted", () => {
  it("skips its .env.local, names the file and the fix, and reads no key from ~/.flow-state/.env, naming it", async () => {
    const files = await loadKeys(app);
    expect(process.env.__FSDEV_LOCAL).toBeUndefined();
    expect(process.env.__FSDEV_KEY).toBeUndefined();
    expect(process.env.__FSDEV_USER).toBeUndefined();
    expect(files).toEqual([]);
    expect(stderr).toContain(`skipped ${join(app, ".env.local")}: ${repo} is not a trusted folder`);
    expect(stderr).toContain("Trust it with `fsdev init --trust` there, or pass the file with --dotenv.");
    expect(stderr).toContain(`fsdev: ignored ${join(top, "home", ".flow-state", ".env")}: ~/.flow-state/ is the personal layer, never keys`);
  });
});

describe("loadKeys under a home folder that is a git repository (dotfiles)", () => {
  it("leaves a non-git folder under it untrusted and unread: the home folder is never trusted without a grant", async () => {
    const home = join(top, "home");
    mkdirSync(join(home, ".git"));
    const folder = join(home, "scratch");
    mkdirSync(join(folder, ".flow-state"), { recursive: true });
    writeFileSync(join(folder, ".flow-state", ".env"), "__FSDEV_KEY=from-folder\n__FSDEV_LOCAL=folder\n");
    writeFileSync(join(folder, ".env.local"), "__FSDEV_LOCAL=local\n");
    const files = await loadKeys(folder);
    expect(process.env.__FSDEV_KEY).toBeUndefined();
    expect(process.env.__FSDEV_LOCAL).toBeUndefined();
    expect(files).toEqual([]);
    expect(stderr).toContain(`skipped ${join(folder, ".env.local")}: ${home} is not a trusted folder`);
  });
});

describe("loadKeys in a trusted repository", () => {
  it("trusts by the git root, fills only unset names, and refuses a proxy by name", async () => {
    await grantTrust(repo, []);
    const files = await loadKeys(app);
    expect(process.env.__FSDEV_KEY).toBe("from-local");
    expect(process.env.__FSDEV_USER).toBeUndefined();
    expect(process.env.__FSDEV_LOCAL).toBe("local");
    expect(process.env.https_proxy).toBeUndefined();
    expect(files).toContain(join(app, ".env.local"));
    expect(stderr).toContain(`ignored https_proxy in ${join(app, ".env.local")}`);
  });
});

describe("loadKeys --dotenv", () => {
  it("reads a named file in any repository, ahead of the install's and the walk-up's", async () => {
    await grantTrust(repo, []);
    writeFileSync(join(app, "ops.env"), "__FSDEV_KEY=from-dotenv\n");
    await loadKeys(app, ["ops.env"]);
    expect(process.env.__FSDEV_KEY).toBe("from-dotenv");
  });

  it("refuses a named file that isn't there with a config error", async () => {
    const failed = await loadKeys(app, ["missing.env"]).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(CliError);
    expect((failed as CliError).exitCode).toBe(EXIT_CONFIG_ERROR);
    expect((failed as CliError).message).toBe(`--dotenv file not found: ${join(app, "missing.env")}`);
  });
});

// FIX-3181: the fix the skip line names. `fsdev init` grants trust to the repository only on
// confirmation, so the walk-up reads its .env.local after, and never on its own.
describe("fsdev init", () => {
  it("with no terminal and no --trust, leaves the repository untrusted and says how to trust it", async () => {
    await executeInitCommand({ cwd: app });
    expect(stderr).toContain("fsdev init --trust");
    await loadKeys(app);
    expect(process.env.__FSDEV_LOCAL).toBeUndefined();
  });

  it("with --trust, trusts the repository's root, so the walk-up reads its .env.local", async () => {
    await executeInitCommand({ cwd: app, trust: true });
    await loadKeys(app);
    expect(process.env.__FSDEV_LOCAL).toBe("local");
  });

  it("on a terminal, trusts only on yes", async () => {
    await executeInitCommand({ cwd: app, prompt: async () => "no" });
    await loadKeys(app);
    expect(process.env.__FSDEV_LOCAL).toBeUndefined();
    await executeInitCommand({ cwd: app, prompt: async () => "y" });
    await loadKeys(app);
    expect(process.env.__FSDEV_LOCAL).toBe("local");
  });
});
