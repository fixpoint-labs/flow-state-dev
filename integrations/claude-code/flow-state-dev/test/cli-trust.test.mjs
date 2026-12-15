/**
 * fsdev reads a repository's `.flow-state/.env` and `.env.local` walk-up only once the repository
 * is trusted, always reads a file named with `--dotenv` (FIX-3176), and never reads
 * `~/.flow-state/.env` for keys: keys are per install (FIX-3230). A fresh
 * install is never trusted yet, so the report must say the CLI reads the token's file only
 * through `--dotenv`, and the next steps must pass it. Reporting the file as found while fsdev
 * skips it is a "configured" report that is false.
 */
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { grantTrust } from "@flow-state-dev/app/host";
import { renderNextSteps } from "@flow-state-dev/fsdev";
import { buildReport } from "../skills/install-fsd/detect/report.mjs";
import { renderReport } from "../skills/install-fsd/detect/render.mjs";
import { resolveForCli } from "../skills/install-fsd/detect/secrets.mjs";
import { cleanupTrees, initGit, makeTree, manifest } from "./helpers.mjs";

afterAll(cleanupTrees);
afterEach(() => vi.unstubAllEnvs());

const KEY = "OPENAI_API_KEY";
const TOKEN = "FSD_DEMO_TOKEN";

/** An empty home of its own, so the machine's ~/.flow-state is never read. */
function freshHome() {
  const home = mkdtempSync(join(tmpdir(), "fsd-home-"));
  return home;
}

/** The next steps the skill prints for this report, rendered by the function that owns them. */
function nextSteps(report) {
  return renderNextSteps({
    topology: report.host.topology,
    packageManager: report.packageManager.value,
    envFile: report.cliRun.dotenv ?? undefined,
  });
}

describe("a fresh repository nobody has trusted", () => {
  it("reports the token's file as read through --dotenv, never as found, and the next steps pass it", () => {
    const home = freshHome();
    const root = makeTree({
      "package.json": manifest({ packageManager: "npm@10.0.0" }),
      ".env.local": `${TOKEN}=already-set\n${KEY}=sk-in-repo\n`,
      ".gitignore": ".env.local\n",
    });
    initGit(root);
    const report = buildReport(root, { env: { HOME: home }, providerKey: KEY });

    expect(report.cliRun).toMatchObject({ dotenv: ".env.local", trusted: false });
    expect(report.cliRun.why).toMatch(/isn't trusted/);
    expect(report.secrets[TOKEN].cli).toMatchObject({ status: "non-empty", dotenv: true, path: join(root, ".env.local") });

    const prose = renderReport(report);
    const tokenLine = prose.split("\n").find((line) => line.includes(`${TOKEN}:`));
    expect(tokenLine).toContain("--dotenv");
    expect(prose).not.toMatch(/\bfound\b.*\.env\.local/);
    expect(nextSteps(report)).toContain("fsdev run --dotenv .env.local hello send");
    rmSync(home, { recursive: true, force: true });
  });

  it("does not count an ancestor's .env.local: --dotenv names the repository's own file only", () => {
    const home = freshHome();
    const root = makeTree({
      ".env.local": `${KEY}=parent-secret\n`,
      "package.json": manifest({ workspaces: ["apps/*"] }),
      "apps/web/package.json": manifest({ packageManager: "npm@10.0.0" }),
    });
    expect(resolveForCli(KEY, join(root, "apps/web"), { HOME: home })).toMatchObject({ status: "absent" });
    rmSync(home, { recursive: true, force: true });
  });

  it("does not count ~/.flow-state/.env: the personal layer holds no keys", () => {
    const home = freshHome();
    mkdirSync(join(home, ".flow-state"));
    writeFileSync(join(home, ".flow-state", ".env"), `${KEY}=sk-user\n`);
    const root = makeTree({ "package.json": manifest({ packageManager: "npm@10.0.0" }) });
    expect(resolveForCli(KEY, root, { HOME: home })).toMatchObject({ status: "absent", path: null });
    rmSync(home, { recursive: true, force: true });
  });
});

describe("a trusted repository", () => {
  it("counts the install's .flow-state/.env before the .env.local walk-up", async () => {
    const home = freshHome();
    const root = makeTree({
      ".flow-state/.env": `${KEY}=sk-install\n`,
      ".env.local": `${KEY}=sk-local\n`,
      "package.json": manifest({ packageManager: "npm@10.0.0" }),
    });
    initGit(root);
    vi.stubEnv("HOME", home);
    await grantTrust(root, []);
    expect(resolveForCli(KEY, root, { HOME: home })).toMatchObject({ status: "non-empty", path: join(root, ".flow-state", ".env") });
    rmSync(home, { recursive: true, force: true });
  });

  it("does not walk above the trusted root, nor follow a link out of it", async () => {
    const home = freshHome();
    const top = makeTree({
      ".env.local": `${KEY}=above-the-root\n`,
      "outside/keys.env": `${TOKEN}=outside\n`,
      "repo/package.json": manifest({ packageManager: "npm@10.0.0" }),
    });
    const root = join(top, "repo");
    initGit(root);
    symlinkSync(join(top, "outside", "keys.env"), join(root, ".env.local"));
    vi.stubEnv("HOME", home);
    await grantTrust(root, []);
    expect(resolveForCli(KEY, root, { HOME: home })).toMatchObject({ status: "absent" });
    expect(resolveForCli(TOKEN, root, { HOME: home })).toMatchObject({ status: "absent" });
    rmSync(home, { recursive: true, force: true });
  });

  it("reads .env.local and the walk-up as before, with no --dotenv in the next steps", async () => {
    const home = freshHome();
    const root = makeTree({
      "package.json": manifest({ packageManager: "npm@10.0.0" }),
      ".env.local": `${TOKEN}=already-set\n`,
      ".gitignore": ".env.local\n",
    });
    initGit(root);
    vi.stubEnv("HOME", home);
    await grantTrust(root, []);
    const report = buildReport(root, { env: { HOME: home } });
    expect(report.cliRun).toMatchObject({ dotenv: null, trusted: true });
    expect(report.secrets[TOKEN].cli).toMatchObject({ status: "non-empty", path: join(root, ".env.local") });
    expect(report.secrets[TOKEN].cli.dotenv).toBeUndefined();
    expect(nextSteps(report)).toContain("fsdev run hello send");
    rmSync(home, { recursive: true, force: true });
  });
});
