/**
 * The checkout's `start` and `dev` scripts (`scripts/checkout.mts`), run as
 * `pnpm shift-manager:dev` runs them: the `fsd` profile opens with no
 * `--config`, `--config` naming DevTeam's file opens DevTeam (in the form
 * typed from the repository root, too), a missing Claude credential is
 * logged with what to set rather than stopping the start (FIX-2391), and
 * under `--dev` a coder the profile can't pick refuses before the watcher
 * starts, whichever profile it is.
 *
 * Each case runs the script in a child process with no Claude credential (no
 * `CLAUDE_CODE_API_KEY`, no `CLAUDE_CODE_OAUTH_TOKEN`, an empty home). Which
 * profile opened is read from which store file it created, not from its output.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const pkg = fileURLToPath(new URL("../", import.meta.url));
const tsx = join(pkg, "node_modules", ".bin", "tsx");
const script = join(pkg, "scripts/checkout.mts");
const assets = fileURLToPath(new URL("./fixtures/assets", import.meta.url));
const FSD = "teams/devteam/fsd.fsdev.config.mts";
const DEVTEAM = "teams/devteam/fsdev.config.mts";
const repo = join(pkg, "../..");

const running: ChildProcess[] = [];
afterEach(() => {
  for (const child of running.splice(0)) child.kill("SIGTERM");
});

/** Where each profile keeps its store in one run, both fresh. */
function stores() {
  const dir = mkdtempSync(join(tmpdir(), "sm-checkout-"));
  return { dir, devteam: join(dir, "devteam.sqlite"), fsd: join(dir, "fsd.sqlite") };
}

/**
 * Run the script with `args` and no Claude credential, as typed from the
 * package folder unless `env.INIT_CWD` says otherwise; resolve once it
 * listens or exits, or after `timeoutMs`.
 */
function run(args: string[], s: ReturnType<typeof stores>, env: Record<string, string> = {}, timeoutMs = 90_000) {
  const childEnv: Record<string, string | undefined> = {
    ...process.env,
    INIT_CWD: pkg,
    HOME: s.dir,
    DEVTEAM_STORE: s.devteam,
    FSD_STORE: s.fsd,
    SHIFT_MANAGER_SHIFT: undefined,
    CLAUDE_CODE_API_KEY: undefined,
    CLAUDE_CODE_OAUTH_TOKEN: undefined,
    DEVFORCE_LAB_HARNESS: undefined,
    DEVFORCE_LAB_STEP_MS: "0",
    ...env,
  };
  const child = spawn(tsx, [script, "--port", "0", "--no-open", ...args], { cwd: pkg, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
  running.push(child);
  let output = "";
  child.stdout!.on("data", (d) => (output += String(d)));
  child.stderr!.on("data", (d) => (output += String(d)));
  /** Everything the script has written so far, read now: what it logs after it listens too. */
  const now = () => output;
  return new Promise<{ outcome: "listening" | "exited" | "neither"; code?: number | null; output: string; now: () => string }>((resolve) => {
    const timer = setTimeout(() => resolve({ outcome: "neither", output, now }), timeoutMs);
    child.stderr!.on("data", () => {
      if (/App:\s+http/.test(output) && /Data:/.test(output)) {
        clearTimeout(timer);
        resolve({ outcome: "listening", output, now });
      }
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ outcome: "exited", code, output, now });
    });
  });
}

describe("the checkout's script", () => {
  it("with no --config opens fsd, not DevTeam", async () => {
    const s = stores();
    const started = await run(["--assets", assets], s, { DEVFORCE_LAB_HARNESS: "stub" });
    expect(started.outcome, started.output).toBe("listening");
    expect(existsSync(s.fsd)).toBe(true);
    expect(existsSync(s.devteam)).toBe(false);
  }, 120_000);

  it("with no --config and no credential opens fsd on Claude Code, and its log says what to set", async () => {
    const s = stores();
    const started = await run(["--assets", assets], s);
    expect(started.outcome, started.output).toBe("listening");
    expect(started.output).toContain("Coder: Claude Code; no Lab cap on run time (DEVFORCE_LAB_RUN_MINUTES sets one).");
    // The harness kit logs the readiness table once its check answers, which can be after the Lab listens.
    const rowOf = () => started.now().split("\n").find((line) => line.includes("✗ Claude Code"));
    for (const until = Date.now() + 60_000; rowOf() === undefined && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 200));
    expect(rowOf(), started.now()).toContain("CLAUDE_CODE_API_KEY");
    expect(existsSync(s.fsd)).toBe(true);
  }, 120_000);

  it.each([
    ["typed from the package folder", DEVTEAM, pkg],
    ["typed from the repository root", `packages/shift-manager/${DEVTEAM}`, repo],
  ])("with --config naming DevTeam's file, %s, opens DevTeam on the scripted coder with no credential", async (_, config, from) => {
    const s = stores();
    const started = await run(["--assets", assets, "--config", config], s, { INIT_CWD: from });
    expect(started.outcome, started.output).toBe("listening");
    expect(started.output).toContain("Coder: the scripted run, no model");
    expect(existsSync(s.devteam)).toBe(true);
    expect(existsSync(s.fsd)).toBe(false);
  }, 120_000);

  // Under --dev a Lab that fails to load leaves the watcher waiting for a save,
  // so a refusal only ends the command if it comes before the watcher starts.
  it.each([
    ["--dev with no --config (fsd)", ["--dev"]],
    ["--dev --config=<fsd>", ["--dev", `--config=${FSD}`]],
    ["--dev on DevTeam", ["--dev", "--config", DEVTEAM]],
  ] as const)("%s with a coder it can't pick exits 3 before it listens, naming the choices", async (_, args) => {
    const started = await run([...args], stores(), { DEVFORCE_LAB_HARNESS: "nope" }, 60_000);
    expect(started.outcome, started.output).toBe("exited");
    expect(started.code).toBe(3);
    expect(started.output).toContain("use one of stub, claude-code, codex, cursor");
  }, 90_000);
});
