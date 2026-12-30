/**
 * Make `SUPER_APP_WORKSTATION_FOLDER`, the folder the super app opens Workstation
 * on, a git checkout of this repository, for hosts (Railway) whose build has no
 * `.git` folder. Unset, Workstation opens this checkout and nothing is cloned.
 *
 * The operator sets the path; this never creates or overwrites the variable.
 * A missing folder is filled with a shallow clone of `SUPER_APP_WORKSTATION_REPO`
 * (default: this repository). An existing checkout is left untouched, including
 * its branches and worktrees. A folder that already has files but no `.git`
 * is left alone.
 *
 * Git is run with a allowlisted environment, not the service's, so a planted
 * hook or `core.fsmonitor` in the checkout cannot see `SUPER_APP_PASSWORD` or
 * a GitHub token. `GITHUB_TOKEN`, when set, authenticates through a
 * short-lived askpass. It is never written into the remote URL or into logs.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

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

/** `SUPER_APP_WORKSTATION_<name>`, or the `SUPER_APP_TEAMMATES_<name>` it was called before, trimmed; `undefined` when neither is set. retired-name-refusal */
function setting(env, name) {
  return [env[`SUPER_APP_WORKSTATION_${name}`], env[`SUPER_APP_TEAMMATES_${name}`]].map((value) => value?.trim()).find(Boolean); // retired-name-refusal: the old names still read through 0.x
}

/** The absolute path the operator named, or `undefined` when the variable is unset. */
export function resolveWorkstationFolder(env = process.env) {
  const value = setting(env, "FOLDER");
  return value === undefined ? undefined : resolve(value);
}

function resolveRepo(env = process.env) {
  return setting(env, "REPO") ?? DEFAULT_REPO;
}

function resolveBranch(env = process.env) {
  return setting(env, "BRANCH") ?? DEFAULT_BRANCH;
}

/**
 * @param {object} [options]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {(args: string[], opts: { cwd?: string, env?: NodeJS.ProcessEnv }) => Promise<{ code: number, stdout: string, stderr: string }>} [options.run]
 * @param {(line: string) => void} [options.log]
 * @param {(line: string) => void} [options.warn]
 * @returns {Promise<{ status: "cloned"|"existing"|"skipped"|"error", reason?: string, folder?: string }>}
 */
export async function ensureWorkstationFolder({ env = process.env, run = runGit, log = () => {}, warn = () => {} } = {}) {
  const folder = resolveWorkstationFolder(env);
  if (folder === undefined) return { status: "skipped", reason: "SUPER_APP_WORKSTATION_FOLDER is not set" };
  if (!setting(env, "FOLDER").startsWith("/")) {
    const reason = `SUPER_APP_WORKSTATION_FOLDER must be an absolute path, got ${JSON.stringify(folder)}`;
    warn(reason);
    return { status: "error", reason, folder };
  }

  const repo = resolveRepo(env);
  const branch = resolveBranch(env);
  const token = env.GITHUB_TOKEN?.trim() || undefined;

  try {
    let st;
    try {
      st = statSync(folder);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      st = undefined;
    }

    if (st !== undefined && !st.isDirectory()) {
      const reason = `SUPER_APP_WORKSTATION_FOLDER names ${folder}, which is not a folder`;
      warn(reason);
      return { status: "error", reason, folder };
    }

    if (st !== undefined && existsSync(join(folder, ".git"))) {
      log(`Workstation folder ${folder} already has a checkout; leaving it as is`);
      return { status: "existing", folder };
    }

    if (st !== undefined && readdirSync(folder).length > 0) {
      const hint = folder === "/app" || folder === process.cwd()
        ? " Point it at a folder on the volume, for example /fsdev/flow-state-dev, not the deployed tree."
        : "";
      const reason = `SUPER_APP_WORKSTATION_FOLDER names ${folder}, which already has files and is not a git checkout; leaving it alone.${hint}`;
      warn(reason);
      return { status: "error", reason, folder };
    }

    const clone = async (destination) => {
      const result = await withTrustedGit(env, token, (gitEnv, prefix) =>
        run([...prefix, "clone", "--depth", "1", "--no-local", "--branch", branch, "--single-branch", "--", repo, destination], { env: gitEnv, cwd: dirname(folder) }),
      );
      if (result.code !== 0) {
        throw new Error(`git clone into ${folder} failed: ${failureDetail(result, token)}`);
      }
    };
    // Preserve the destination itself: it may be a mounted volume.
    const cloneDirectly = async () => {
      mkdirSync(folder, { recursive: true });
      if (readdirSync(folder).length > 0) {
        throw new Error(`Workstation folder ${folder} is no longer empty; leaving it alone`);
      }
      try {
        await clone(folder);
      } catch (error) {
        for (const entry of readdirSync(folder)) {
          rmSync(join(folder, entry), { recursive: true, force: true });
        }
        throw error;
      }
    };

    if (st !== undefined) {
      await cloneDirectly();
    } else {
      mkdirSync(dirname(folder), { recursive: true });
      const incoming = mkdtempSync(`${folder}.incoming-`);
      try {
        await clone(incoming);
        try {
          // Rename replaces only an empty destination directory; never remove user data.
          renameSync(incoming, folder);
        } catch (error) {
          if (error.code !== "EXDEV" && error.code !== "EBUSY") throw error;
          await cloneDirectly();
        }
      } finally {
        rmSync(incoming, { recursive: true, force: true });
      }
    }
    log(`cloned ${repo} into ${folder}`);
    return { status: "cloned", folder };
  } catch (error) {
    const reason = `Preparing Workstation folder ${folder} failed: ${sanitize(error.message, token)}`;
    warn(reason);
    return { status: "error", reason, folder };
  }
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
  try {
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
