/**
 * Make `TEAMMATES_WORKDIR` a git checkout of this repository, for hosts
 * (Railway) whose build has no `.git` folder.
 *
 * The operator sets the path; this never creates or overwrites the variable.
 * A missing folder is filled with a shallow clone of `SUPER_APP_TEAMMATES_REPO`
 * (default: this repository). An existing checkout is replaced with a fresh
 * shallow clone of that same URL (the checkout's own `origin` and git config
 * are not used). A folder that already has files but no `.git` is left alone.
 *
 * Git is run with a allowlisted environment, not the service's, so a planted
 * hook or `core.fsmonitor` in the checkout cannot see `SUPER_APP_PASSWORD` or
 * a GitHub token. `GITHUB_TOKEN`, when set, authenticates through a
 * short-lived askpass. It is never written into the remote URL or into logs.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const DEFAULT_REPO = "https://github.com/fixpoint-labs/flow-state-dev.git";
const DEFAULT_BRANCH = "main";

const GIT_ENV_ALLOW = [
  "PATH",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TZ",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "CURL_CA_BUNDLE",
  "GIT_SSL_CAINFO",
  "GIT_SSL_CAPATH",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
];

/** The absolute path the operator named, or `undefined` when the variable is unset. */
export function resolveWorkdir(env = process.env) {
  const value = env.TEAMMATES_WORKDIR?.trim();
  return value === undefined || value === "" ? undefined : value;
}

function resolveRepo(env = process.env) {
  return env.SUPER_APP_TEAMMATES_REPO?.trim() || DEFAULT_REPO;
}

function resolveBranch(env = process.env) {
  return env.SUPER_APP_TEAMMATES_BRANCH?.trim() || DEFAULT_BRANCH;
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
  const branch = resolveBranch(env);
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
    const result = await replaceWithShallowClone({ workdir, repo, branch, token, env, run });
    if (result.code !== 0) {
      const reason = `git fetch in ${workdir} failed: ${failureDetail(result, token)}`;
      warn(reason);
      return { status: "error", reason, workdir };
    }
    log(`updated ${workdir} from ${repo}`);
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
  const result = await withTrustedGit(env, token, (gitEnv, prefix) =>
    run([...prefix, "clone", "--depth", "1", "--no-local", "--branch", branch, "--single-branch", "--", repo, workdir], { env: gitEnv, cwd: dirname(workdir) }),
  );
  if (result.code !== 0) {
    const reason = `git clone into ${workdir} failed: ${failureDetail(result, token)}`;
    warn(reason);
    return { status: "error", reason, workdir };
  }
  log(`cloned ${repo} into ${workdir}`);
  return { status: "cloned", workdir };
}

/**
 * Replace an existing checkout with a shallow clone of `repo`, without running
 * git inside that checkout (its hooks, `core.fsmonitor`, `origin`, and
 * `url.*.insteadOf` are not consulted).
 */
async function replaceWithShallowClone({ workdir, repo, branch, token, env, run }) {
  const incoming = `${workdir}.incoming`;
  const outgoing = `${workdir}.outgoing`;
  rmSync(incoming, { recursive: true, force: true });
  const result = await withTrustedGit(env, token, (gitEnv, prefix) =>
    run([...prefix, "clone", "--depth", "1", "--no-local", "--branch", branch, "--single-branch", "--", repo, incoming], { env: gitEnv, cwd: dirname(workdir) }),
  );
  if (result.code !== 0) {
    rmSync(incoming, { recursive: true, force: true });
    return result;
  }
  rmSync(outgoing, { recursive: true, force: true });
  renameSync(workdir, outgoing);
  try {
    renameSync(incoming, workdir);
  } catch (error) {
    try {
      renameSync(outgoing, workdir);
    } catch {
      // The original checkout is at `outgoing` if this also fails; the caller logs the clone error only on result.code.
    }
    rmSync(incoming, { recursive: true, force: true });
    return { code: 1, stdout: "", stderr: error.message };
  }
  rmSync(outgoing, { recursive: true, force: true });
  return result;
}

function failureDetail(result, token) {
  const text = sanitize(result.stderr || result.stdout, token);
  if (/spawn git ENOENT/i.test(text)) {
    return `${text}. The runtime image has no git; railpack.json must install it (deploy.aptPackages).`;
  }
  if (/could not read Username|Authentication failed|Repository not found/i.test(text)) {
    return `${text}. Set GITHUB_TOKEN to a token that can read this repository (fine-grained: Contents: Read on fixpoint-labs/flow-state-dev; or a classic token with the repo scope).`;
  }
  return text;
}

/**
 * Run `fn` with a allowlisted git environment. The service environment is not
 * copied. A token is attached only through a short-lived askpass. `prefix` is
 * `-c` flags that disable hooks and fsmonitor even if a cwd were untrusted.
 */
async function withTrustedGit(env, token, fn) {
  const dir = mkdtempSync(join(tmpdir(), "super-app-git-"));
  const hooks = join(dir, "hooks");
  mkdirSync(hooks);
  writeFileSync(join(dir, "gitconfig"), "");
  const credentialPrompt = token ? join(dir, "askpass") : undefined;
  const gitEnv = trustedGitEnv(env, { home: dir, token: token || undefined, askpass: credentialPrompt });
  if (token) writeFileSync(credentialPrompt, '#!/bin/sh\nprintf %s "$SUPER_APP_GIT_TOKEN"\n', { mode: 0o700 });
  const prefix = [
    "-c", `core.hooksPath=${hooks}`,
    "-c", "core.fsmonitor=",
    "-c", "core.sshCommand=true",
  ];
  try {
    return await fn(gitEnv, prefix);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function trustedGitEnv(env, { home, token, askpass } = {}) {
  const out = { GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1" };
  for (const key of GIT_ENV_ALLOW) {
    if (env[key]) out[key] = env[key];
  }
  if (!out.PATH && process.env.PATH) out.PATH = process.env.PATH;
  if (home) {
    out.HOME = home;
    out.GIT_CONFIG_GLOBAL = join(home, "gitconfig");
  }
  if (token && askpass) {
    out.GIT_ASKPASS = askpass; // retired-name-refusal: GIT_ASKPASS is git's own variable name
    out.SUPER_APP_GIT_TOKEN = token;
  }
  return out;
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
