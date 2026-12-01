/**
 * Make `TEAMMATES_WORKDIR` a git checkout of this repository, for hosts
 * (Railway) whose build has no `.git` folder.
 *
 * The operator sets the path; this never creates or overwrites the variable.
 * A missing folder is filled with a clone of `SUPER_APP_TEAMMATES_REPO`
 * (default: this repository). An existing checkout is fetched. A folder that
 * already has files but no `.git` is left alone.
 *
 * `GITHUB_TOKEN`, when set, authenticates the remote. It is never written
 * into the remote URL or into logs.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const DEFAULT_REPO = "https://github.com/fixpoint-labs/flow-state-dev.git";

/** The absolute path the operator named, or `undefined` when the variable is unset. */
export function resolveWorkdir(env = process.env) {
  const value = env.TEAMMATES_WORKDIR?.trim();
  return value === undefined || value === "" ? undefined : value;
}

function resolveRepo(env = process.env) {
  return env.SUPER_APP_TEAMMATES_REPO?.trim() || DEFAULT_REPO;
}

/**
 * @param {object} [options]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {(args: string[], opts: { cwd?: string, env?: NodeJS.ProcessEnv }) => Promise<{ code: number, stdout: string, stderr: string }>} [options.run]
 * @param {(line: string) => void} [options.log]
 * @param {(line: string) => void} [options.warn]
 * @returns {Promise<{ status: "cloned"|"fetched"|"skipped"|"error", reason?: string, workdir?: string }>}
 */
export async function ensureTeammatesWorkdir({ env = process.env, run = runGit, log = () => {}, warn = () => {} } = {}) {
  const workdir = resolveWorkdir(env);
  if (workdir === undefined) return { status: "skipped", reason: "TEAMMATES_WORKDIR is not set" };
  if (!workdir.startsWith("/")) {
    const reason = `TEAMMATES_WORKDIR must be an absolute path, got ${JSON.stringify(workdir)}`;
    warn(reason);
    return { status: "error", reason, workdir };
  }

  const repo = resolveRepo(env);
  const token = env.GITHUB_TOKEN?.trim() || undefined;

  let st;
  try {
    st = statSync(workdir);
  } catch {
    st = undefined;
  }

  if (st !== undefined && !st.isDirectory()) {
    const reason = `TEAMMATES_WORKDIR names ${workdir}, which is not a folder`;
    warn(reason);
    return { status: "error", reason, workdir };
  }

  if (st !== undefined && existsSync(join(workdir, ".git"))) {
    const result = await withAuth(token, (gitEnv) => run(["fetch", "origin"], { cwd: workdir, env: gitEnv }));
    if (result.code !== 0) {
      const reason = `git fetch in ${workdir} failed: ${sanitize(result.stderr || result.stdout, token)}`;
      warn(reason);
      return { status: "error", reason, workdir };
    }
    log(`fetched origin in ${workdir}`);
    return { status: "fetched", workdir };
  }

  if (st !== undefined && readdirSync(workdir).length > 0) {
    const hint = workdir === "/app" || workdir === process.cwd()
      ? " Point it at a folder on the volume, for example /fsdev/flow-state-dev, not the deployed tree."
      : "";
    const reason = `TEAMMATES_WORKDIR names ${workdir}, which already has files and is not a git checkout; leaving it alone.${hint}`;
    warn(reason);
    return { status: "error", reason, workdir };
  }

  mkdirSync(dirname(workdir), { recursive: true });
  const result = await withAuth(token, (gitEnv) => run(["clone", "--", repo, workdir], { env: gitEnv }));
  if (result.code !== 0) {
    const hint = /could not read Username|Authentication failed|Repository not found/i.test(result.stderr)
      ? " Set GITHUB_TOKEN to a token that can read this repository (fine-grained: Contents: Read on fixpoint-labs/flow-state-dev; or a classic token with the repo scope)."
      : "";
    const reason = `git clone into ${workdir} failed: ${sanitize(result.stderr || result.stdout, token)}.${hint}`;
    warn(reason);
    return { status: "error", reason, workdir };
  }
  log(`cloned ${repo} into ${workdir}`);
  return { status: "cloned", workdir };
}

/** Run `fn` with git's environment, attaching `token` only through a short-lived askpass. */
async function withAuth(token, fn) {
  const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  if (!token) return fn(gitEnv);
  const dir = mkdtempSync(join(tmpdir(), "super-app-git-"));
  const askpass = join(dir, "askpass");
  writeFileSync(askpass, '#!/bin/sh\nprintf %s "$SUPER_APP_GIT_TOKEN"\n', { mode: 0o700 });
  try {
    return await fn({ ...gitEnv, GIT_ASKPASS: askpass, GIT_TERMINAL_PROMPT: "0", SUPER_APP_GIT_TOKEN: token }); // retired-name-refusal: GIT_ASKPASS is git's own variable name
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function sanitize(text, token) {
  let s = String(text).trim().replace(/\s+/g, " ");
  if (token) s = s.split(token).join("[redacted]");
  return s.replace(/https?:\/\/[^/\s]+@/gi, "https://[redacted]@");
}

function runGit(args, { cwd, env } = {}) {
  return new Promise((resolve) => {
    const child = spawn("git", args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), 10 * 60 * 1000);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: 1, stdout, stderr: error.message });
    });
  });
}
