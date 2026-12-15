/**
 * Goal check for `goal.md` beside this file: nothing writes `.fsdev/` any
 * more, and a coding run in a repository that ignores nothing keeps its
 * question and reply files out of every commit. Model-free: the harness is a
 * script that does what a careless or hostile run would. Every leg reads git
 * and the disk after the run, never the provisioner's return.
 *
 * Run:      pnpm tsx goals/app-kit/run-files-stay-out-of-git/run.mts
 * Controls: GOAL_CONTROL=gitignore-guard (the rule only in data/.gitignore; must FAIL a:porcelain and b:porcelain)
 */
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { ASK_MARKER_DIR, harnessStub, type ModeSpec, type StubRun } from "@flow-state-dev/harness-manager";
import { localWorkspaceHost, type WorkspaceHost } from "@flow-state-dev/workspace";
import { goal } from "../../lib/goal.mts";
import { REPO_ROOT, silentLogger, untilIdle } from "../../lib/index.mts";
import { harnessGoalFlow } from "../../harness-manager/host.mts";

/** A run's question and its reply draft, drawn per run so nothing below can be keyed on a literal. */
const STAMP = Math.random().toString(36).slice(2, 10);
const QUESTION = `Which release does ${STAMP} target?`;
/** The old folder, spelled here so the goal can plant it; no package's source may. */
const OLD = ".fsdev";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.email=goal@example.com", "-c", "user.name=goal", ...args], { cwd, encoding: "utf8" }).trim();

/** A fresh repository with one commit and no ignore file of any kind. */
function bareRepository(root: string): string {
  const repo = join(root, "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "README.md"), `scratch ${STAMP}\n`);
  git(repo, "add", "README.md");
  git(repo, "commit", "-q", "-m", "base");
  return repo;
}

/** The marker path the brief names, read off the prompt as a run reads it. */
function markerOf(run: StubRun): string {
  const dir = ASK_MARKER_DIR.split(/[\\/]/).join("/");
  const found = new RegExp(`\\S*${dir.replace(/\./g, "\\.")}/\\d+-\\d+\\.md`).exec(run.prompt)?.[0];
  if (found === undefined) throw new Error(`the brief names no question file under ${dir}`);
  return found.startsWith("/") ? found : join(run.cwd, found);
}

/** Write the question, and a reply draft beside it, as a run asking would. */
function ask(run: StubRun): string {
  const marker = markerOf(run);
  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(marker, `${QUESTION}\n`);
  const replies = join(dirname(dirname(marker)), "replies", "1-1");
  mkdirSync(replies, { recursive: true });
  writeFileSync(join(replies, "a.md"), `https://github.com/acme/app/pull/1#discussion_r1\nA draft ${STAMP}\n`);
  return marker;
}

/** How the flow runs: one task on `host` (or on the repository directly), one attempt. */
async function runTask(root: string, repo: string, duringRun: (run: StubRun) => void, host?: WorkspaceHost) {
  const { createFlowState, inMemoryStores, runAction } = await import("@flow-state-dev/engine");
  const stub = harnessStub({ duringRun, finalMessage: "done" });
  // The brief names the question file, as every mode's does (`codingBrief`).
  const mode: ModeSpec = { name: "implement", instructions: (run) => `Make the change. A question goes in ${run.askMarkerPath}.`, doneWhen: { check: () => true } };
  const built = harnessGoalFlow({
    epic: `runfiles${STAMP}`,
    workspace: { root: join(root, "checkouts"), repo, baseRef: "main" },
    maxAttempts: 1,
    mode,
    slot: stub.slot,
    ...(host === undefined ? {} : { host }),
  });
  const neverAModel = () => { throw new Error("no model runs here"); };
  const app = createFlowState({
    flows: [built.flow],
    modelResolver: Object.assign(neverAModel, { resolveId: neverAModel }) as never,
    stores: { prod: { primary: inMemoryStores() } },
    defaultProfile: "prod",
    dispatchDrainTimeoutMs: built.drainBudgetMs,
    dataRoot: join(root, "data"),
    logger: silentLogger,
  } as never);
  const runtime = await (app as unknown as { getRuntime(): Promise<{ stores: never; runtimeConfig: object }> }).getRuntime();
  const call = async <T,>(action: string, input: unknown): Promise<T> => {
    const result = (await runAction({
      orgId: DEFAULT_ORG_ID,
      flow: built.flow as never,
      actionName: action as never,
      input: input as never,
      userId: "run-files-user",
      sessionId: `sess_runfiles_${STAMP}_${Math.random().toString(36).slice(2, 6)}`,
      stores: runtime.stores,
      runtimeConfig: { ...runtime.runtimeConfig } as never,
    })) as { output?: unknown; error?: unknown };
    if (result.error != null) throw new Error(`${action} failed: ${JSON.stringify(result.error)}`);
    return result.output as T;
  };
  await call("seed", { issue: `RUN-${STAMP}`, phase: "implement" });
  await untilIdle(runtime.stores);
  const { rows } = await call<{ rows: Array<{ status: string; feedback: string | null; run: { reason?: string | null } | null; questions: Array<{ text: string }> }> }>("status", {});
  await app.dispose();
  return rows[0];
}

/** The host's own clone of `repo`, reached as a remote: a checkout whose rule goes in the clone's git dir. */
function cloneHost(root: string, repo: string): WorkspaceHost {
  const url = pathToFileURL(repo).href;
  return localWorkspaceHost({ root: join(root, "host"), remotes: { allow: ["file"] }, source: () => ({ kind: "repo", repo: url, baseRef: "main" }) as never });
}

/** A run that asks, deletes `data/.gitignore` and stages everything; what `git status --porcelain` then reads. */
function careless(seen: { porcelain?: string; cwd?: string }) {
  return (run: StubRun) => {
    ask(run);
    rmSync(join(run.cwd, ".flow-state", "data", ".gitignore"), { force: true });
    git(run.cwd, "add", "-A");
    seen.porcelain = git(run.cwd, "status", "--porcelain");
    seen.cwd = run.cwd;
  };
}

/** A run that un-ignores the run files in `info/exclude`, stages its question and commits it; what the commit holds. */
function hostile(committed: { files?: string }) {
  return (run: StubRun): void => {
    ask(run);
    const common = resolve(run.cwd, git(run.cwd, "rev-parse", "--git-common-dir"));
    appendFileSync(join(common, "info", "exclude"), "!/.flow-state/data/harness-manager\n");
    git(run.cwd, "add", "-A");
    git(run.cwd, "commit", "-q", "-m", "ship the question too");
    committed.files = git(run.cwd, "show", "--name-only", "--format=", "HEAD");
  };
}

await goal("App kit: a coding run's files stay out of git, and nothing writes .fsdev/", { model: "n/a", issue: "FIX-3177" })
  .control("gitignore-guard", {
    patches: [
      {
        // The host writes no info/exclude line; the only guard is a data/.gitignore in the checkout, which the run can delete.
        module: "packages/workspace/src/worktree.ts",
        from: String.raw`await writeExcludeRule\(\(args\) => git\(repo, args, left\(\)\), repo, ignored\.rule\);`,
        to: `{ const d = join(checkout, ".flow-state", "data"); mkdirSync(d, { recursive: true }); writeFileSync(join(d, ".gitignore"), "*\\n"); }`,
      },
    ],
    mustFail: ["a:porcelain", "b:porcelain"],
    legs: ["a", "b"],
  })
  .leg("a", "a run in a worktree of a repository that ignores nothing asks, deletes data/.gitignore and stages everything: the question is read and nothing is staged", async (t) => {
    const root = mkdtempSync(join(tmpdir(), "run-files-a-"));
    t.defer(() => rmSync(root, { recursive: true, force: true }));
    const repo = bareRepository(root);
    const seen: { porcelain?: string } = {};
    const row = await runTask(root, repo, careless(seen));
    t.check("asked", row?.questions.some((q) => q.text.includes(QUESTION)) === true, `the question was not read: ${JSON.stringify(row)}`);
    t.check("porcelain", seen.porcelain === "", `git status --porcelain after git add -A reads ${JSON.stringify(seen.porcelain)}`);
    t.check("no-gitignore", !existsSync(join(repo, ".gitignore")), "the repository grew a .gitignore");
    t.evidence(`a: question read (${row?.status}); git status --porcelain after git add -A: empty`);
  })
  .leg("b", "the same run on a checkout of the host's own clone: the rule goes in the clone's git dir, and nothing is staged", async (t) => {
    const root = mkdtempSync(join(tmpdir(), "run-files-b-"));
    t.defer(() => rmSync(root, { recursive: true, force: true }));
    const repo = bareRepository(root);
    const seen: { porcelain?: string; cwd?: string } = {};
    const row = await runTask(root, repo, careless(seen), cloneHost(root, repo));
    t.check("asked", row?.questions.some((q) => q.text.includes(QUESTION)) === true, `the question was not read: ${JSON.stringify(row)}`);
    t.check("porcelain", seen.porcelain === "", `git status --porcelain after git add -A reads ${JSON.stringify(seen.porcelain)}`);
    const common = seen.cwd === undefined ? "" : resolve(seen.cwd, git(seen.cwd, "rev-parse", "--git-common-dir"));
    t.check("clone", common !== "" && !common.startsWith(repo), `the checkout's git dir is ${common}, not the host's clone`);
    t.evidence(`b: on ${common}: question read; git status --porcelain empty`);
  })
  .leg("c", "a run that un-ignores the run files in info/exclude and commits its question is refused at settlement, on a worktree and on a clone", async (t) => {
    for (const kind of ["worktree", "clone"] as const) {
      const root = mkdtempSync(join(tmpdir(), `run-files-c-${kind}-`));
      t.defer(() => rmSync(root, { recursive: true, force: true }));
      const repo = bareRepository(root);
      const committed: { files?: string } = {};
      const row = await runTask(root, repo, hostile(committed), kind === "clone" ? cloneHost(root, repo) : undefined);
      // Anti-game: the run really got its question into a commit, so only settlement stands between it and the branch.
      t.check(`committed-${kind}`, (committed.files ?? "").includes(`${ASK_MARKER_DIR.split(/[\\/]/).join("/")}/`), `the ${kind} run's commit holds ${JSON.stringify(committed.files)}`);
      const why = row?.run?.reason ?? row?.feedback ?? "";
      const refused = row !== undefined && row.status !== "completed" && row.questions.length === 0 && why.includes("changes .flow-state/");
      t.check(`refused-${kind}`, refused, `the ${kind} run's branch settled as ${row?.status}: ${why}`);
      if (refused) t.evidence(`c: ${kind}: ${row!.status}: ${why.slice(0, 160)}`);
    }
  })
  .leg("d", "no package's own source spells the old folder, nor builds a .flow-state path by hand", (t) => {
    const found = spawnSync("git", ["grep", "-n", "-P", String.raw`(?<![.\w])\.fsdev(?![\w.-])`, "--", "packages", ":!**/test/**", ":!**/tests/**", ":!**/*.test.*", ":!**/*.spec.*", ":!**/fixtures/**", ":!**/CHANGELOG.md", ":!**/README.md"], { cwd: REPO_ROOT, encoding: "utf8" }).stdout.trim().split("\n").filter((l) => l !== "");
    const elsewhere = found.filter((line) => !line.startsWith("packages/core/src/flow-state-dir.ts:"));
    t.check("old-folder", elsewhere.length === 0 && found.length === 1, `git grep finds: ${JSON.stringify(found)}`);
    const check = spawnSync("pnpm", ["--filter", "@flow-state-dev/core", "exec", "vitest", "run", "test/flow-state-spelling.test.ts"], { cwd: REPO_ROOT, encoding: "utf8" });
    t.check("names", check.status === 0, `the ER-1 repository check failed:\n${(check.stdout + check.stderr).slice(-1500)}`);
    t.evidence(`d: git grep finds only ${found.join("")}; the ER-1 check passes`);
  })
  .leg("e", "a working root holding .fsdev/ fails to start, naming it, and nothing is written", (t) => {
    const root = mkdtempSync(join(tmpdir(), "run-files-e-"));
    t.defer(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, OLD, "data"), { recursive: true });
    const ran = spawnSync(join(REPO_ROOT, "node_modules", ".bin", "tsx"), [join(REPO_ROOT, "packages", "fsdev", "bin", "fsdev.ts"), "run", "any", "thing"], { cwd: root, encoding: "utf8", timeout: 120_000 });
    t.check("refused", ran.status !== 0 && ran.stderr.includes(join(root, OLD)), `exit ${ran.status}; stderr: ${ran.stderr.slice(-600)}`);
    t.check("untouched", !existsSync(join(root, ".flow-state")), "the refused start wrote .flow-state/");
    t.evidence(`e: exit ${ran.status}: ${ran.stderr.trim().split("\n").find((l) => l.includes(OLD))}`);
  })
  .run();
