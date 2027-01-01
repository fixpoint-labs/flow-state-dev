import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS = fileURLToPath(new URL("../../../scripts", import.meta.url));

function run(cwd: string, command: string, args: string[], env: Record<string, string> = {}) {
  const done = spawnSync(command, args, { cwd, encoding: "utf8", env: { ...process.env, ...env } });
  return { status: done.status, output: `${done.stdout}${done.stderr}` };
}

/**
 * Runs a root check script the way CI does on the upper PR of a two-PR GitHub stack.
 *
 * GitHub checks out a stacked PR as merges on top of `main`: `main` with the lower PR, and on that the
 * upper PR. `GITHUB_BASE_REF` names `main`, not the lower PR's branch. `main` has also moved since the
 * stack was cut.
 */
export function checkUpperPr(script: string, pr: { lower: Record<string, string>; upper: Record<string, string>; title: string }) {
  const repo = mkdtempSync(join(tmpdir(), "stacked-pr-"));
  const git = (...args: string[]) => {
    const { status, output } = run(repo, "git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args]);
    if (status !== 0) throw new Error(`git ${args.join(" ")}: ${output}`);
  };
  const commit = (files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), text);
    }
    git("add", ".");
    git("commit", "-q", "-m", "change");
  };
  try {
    git("init", "-q", "-b", "main");
    mkdirSync(join(repo, "scripts"));
    // With what `validate-changeset-refs.mjs` imports, so it runs as it does in CI.
    for (const file of [script, "linear-keys.mjs"]) copyFileSync(join(SCRIPTS, file), join(repo, "scripts", file));
    commit({ "start.txt": "start\n" });
    git("switch", "-q", "-c", "lower");
    commit(pr.lower);
    git("switch", "-q", "-c", "upper");
    commit(pr.upper);
    git("switch", "-q", "main");
    commit({ "later.txt": "main moved\n" });
    git("update-ref", "refs/remotes/origin/main", "main");
    git("switch", "-q", "--detach");
    git("merge", "-q", "--no-ff", "--no-edit", "lower");
    git("merge", "-q", "--no-ff", "--no-edit", "upper");

    const event = join(repo, ".git", "event.json");
    writeFileSync(event, JSON.stringify({ pull_request: { title: pr.title, labels: [] } }));
    return run(repo, process.execPath, [join("scripts", script), "HEAD^1"], {
      GITHUB_BASE_REF: "main",
      GITHUB_HEAD_REF: "upper",
      GITHUB_EVENT_PATH: event,
    });
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}
