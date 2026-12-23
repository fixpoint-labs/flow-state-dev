/**
 * Goal check — a coding run works in its project's repository, or on its
 * project's files, and what it keeps is saved to the project.
 *
 * The DevTeam lab, opened as its profile is served: the coder kind's manager
 * runs on a workspace host whose source is `projectWorkspace()`, and the host
 * may reach `file://` remotes only. The harness is the lab's scripted stub;
 * what is graded is where a run's files came from and where they went, read
 * off git, the run's directory and the organization's storage. Each row is
 * filed by the EM in its own session, naming its project, on that session's
 * board, and run by its drain there: the run finds its project on the row.
 *
 * Legs:
 *
 *   a  storefront names a bare repository holding marker A. Its run's branch
 *      holds marker A and the run's commit; the note the run wrote in
 *      `project/` is in `project-files/storefront/` and in neither the
 *      branch nor `git status`; nothing from the checkout reached the files.
 *   b  sandbox names no repository. Its first run starts in an empty
 *      `workspace/`; the file it writes is in `project-files/sandbox/`; its
 *      second run's `workspace/` holds that file; a run in platform does not.
 *   c  platform names a remote the host does not allow. The row fails for good,
 *      refused naming the remote, the harness never runs, and nothing is cloned.
 *
 * Controls:
 *
 *   fixed-source   the manager on the lab's one fixed repository, as before.
 *                  Must FAIL at `a:marker`.
 *   no-sync-back   the host saves nothing back. Must FAIL at
 *                  `b:second-run-sees-file`.
 *
 * `--list` prints them. The controls are switches this file reads.
 *
 * Run: pnpm tsx goals/devforce-lab/it-codes-in-the-projects-repository/run.mts
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { inMemoryStores } from "@flow-state-dev/engine";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { runAction } from "@flow-state-dev/engine";
import type { Task } from "@flow-state-dev/orchestration/tasks";
import { hashContent } from "@flow-state-dev/workspace";
import { loadFixture, silentLogger } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { harnessStub, type StubRun } from "@flow-state-dev/harness-manager";
import { LAB_ORG_ID, LAB_USER_ID, openLab, type Lab, type OpenLabOptions } from "../../../packages/shift-manager/teams/devteam/host.mts";
import { openWorkerSession } from "../../../packages/shift-manager/teams/devteam/ask.mts";
import { DRAIN_ENTRY, FILE_ENTRY } from "../../../packages/shift-manager/teams/devteam/workforce/flows/workers/em.mts";
import { BASE_REF, commitAll, createBareRemote, createScratchRepo } from "../../../packages/shift-manager/teams/devteam/scratch-repo.mts";
import { sleep } from "../../lib/time.mts";
import { readyHarness } from "../../../packages/shift-manager/teams/devteam/harness.mts";


interface Fixture {
  marker: { path: string };
  note: { path: string; body: string };
  code: { path: string; body: string };
  sandboxFile: { path: string; body: string };
  disallowedRemote: string;
}
const fixture = loadFixture<Fixture>(import.meta.url);

/** The worker the rows are assigned to, and the worker that files and drains them. */
const CODER_SEAT = "eng.coder";
const EM_SEAT = "eng.em";
/** The rows, one per run. The issue slug is what the stub reads off the goal in the prompt. */
const ISSUE = {
  storefront: "storefront-note",
  sandboxFirst: "sandbox-first",
  sandboxSecond: "sandbox-second",
  platform: "platform-check",
  refused: "platform-remote",
} as const;
const SETTLE_BUDGET_MS = 60_000;
const SETTLED = new Set(["done", "failed", "cancelled"]);

/** What one run was handed: where it worked, and every file there (path → contents) when it started. */
interface SeenRun {
  cwd: string;
  started: Record<string, string>;
}
const seen = new Map<string, SeenRun>();

/** Every file under `dir`, recursively, as relative path → contents. Git's and the manager's own directories are not the run's files. */
function filesIn(dir: string, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (prefix === "" && (entry === ".git" || entry === ".flow-state")) continue;
    const full = join(dir, entry);
    const rel = prefix === "" ? entry : `${prefix}/${entry}`;
    if (statSync(full).isDirectory()) Object.assign(out, filesIn(full, rel));
    else out[rel] = readFileSync(full, "utf8");
  }
  return out;
}

function write(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
}

/**
 * What each run does. It works where the manager put it and names no folder
 * of its own: a repository run writes code in its checkout and commits it, and
 * a note in `project/` beside it; a run with no repository writes in its
 * working directory.
 */
function duringRun(run: StubRun): void {
  const issue = /\bRun (\S+) for the project\b/.exec(run.prompt)?.[1] ?? "";
  seen.set(issue, { cwd: run.cwd, started: filesIn(run.cwd) });
  if (issue === ISSUE.storefront) {
    write(join(run.cwd, fixture.code.path), fixture.code.body);
    write(join(run.cwd, "..", "project", fixture.note.path), fixture.note.body);
    commitAll(run.cwd, "storefront run: add the greeting");
  } else if (issue === ISSUE.sandboxFirst) {
    write(join(run.cwd, fixture.sandboxFile.path), fixture.sandboxFile.body);
  } else {
    // Every other run leaves a file of its own, so it settles on its own work.
    write(join(run.cwd, `${issue}.txt`), `${issue}\n`);
    if (existsSync(join(run.cwd, ".git"))) commitAll(run.cwd, `${issue}: a file of its own`);
  }
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8" }).trim();
}

/** The EM's own session, opened as the lab's owner if it isn't there yet. */
async function emSession(lab: Lab): Promise<string> {
  const runtime = await lab.state.getRuntime();
  return openWorkerSession(runtime.stores, { flow: lab.workers[EM_SEAT] as FlowInstance, workerId: EM_SEAT, principal: { userId: LAB_USER_ID, orgId: LAB_ORG_ID } });
}

/** Run one of the EM's actions in its session `sessionId`, as the lab's owner. */
async function emAct(lab: Lab, sessionId: string, actionName: string, input: unknown): Promise<{ error?: unknown }> {
  const runtime = await lab.state.getRuntime();
  return (await runAction({
    orgId: LAB_ORG_ID,
    flow: lab.workers[EM_SEAT] as FlowInstance,
    actionName,
    input,
    userId: LAB_USER_ID,
    sessionId,
    stores: runtime.stores,
    runtimeConfig: runtime.runtimeConfig,
  } as never)) as { error?: unknown };
}

/** File one row for `projectId` in the EM's own session, then drain there until it settles. */
async function runRow(lab: Lab, projectId: string, issue: string): Promise<Task | undefined> {
  const session = await emSession(lab);
  const filed = await emAct(lab, session, FILE_ENTRY, {
    issue,
    goal: `Run ${issue} for the project this row names.`,
    maxAttempts: 1,
    project: { visibility: "shared", id: projectId },
  });
  if (filed.error !== undefined) throw new Error(`filing ${issue} was refused — ${JSON.stringify(filed.error)}`);
  const deadline = Date.now() + SETTLE_BUDGET_MS;
  let row: Task | undefined;
  while (Date.now() < deadline) {
    // Tasks live on per-session boards, so the row is found by its issue among them.
    const rows = Object.values(await lab.stored("sessions", "tasks/")) as Task[];
    row = rows.find((r) => (r.input as { issue?: string } | undefined)?.issue === issue);
    if (row !== undefined && SETTLED.has(row.status)) return row;
    if (row === undefined || row.status === "queued") await emAct(lab, session, DRAIN_ENTRY, {});
    await sleep(200);
  }
  return row;
}

/** The organization's stored project files, as `<projectId>/<path>` → content hash. */
async function storedFiles(lab: Lab): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  for (const [key, state] of Object.entries(await lab.stored("org", ""))) {
    const at = key.indexOf("project-files/");
    if (at < 0) continue;
    out[key.slice(at + "project-files/".length)] = (state as { hash?: string | null }).hash ?? null;
  }
  return out;
}

await goal("devforce-lab › it codes in the project's repository", { model: "n/a" })
  // The manager on the lab's one fixed repository: every leg that needs a project's source goes red with it.
  .control("fixed-source", {
    mustFail: ["a:marker"],
    alsoRed: ["a:note-saved", "b:first-ran", "b:file-saved", "b:second-run-sees-file", "b:other-project-sees-nothing", "c:not-run", "c:refused-by-name"],
  })
  .control("no-sync-back", { mustFail: ["b:second-run-sees-file"], alsoRed: ["a:note-saved", "b:file-saved"] })
  .setup(async ({ control, defer }) => {
    // ---- the input: a bare repository holding marker A ----------------------
    const markerToken = `marker A ${globalThis.crypto.randomUUID()}\n`;
    const remoteA = createBareRemote("projects-repo-a", { seed: { [fixture.marker.path]: markerToken } });
    const root = mkdtempSync(join(tmpdir(), "devforce-lab-projects-repo-places-"));
    // The control: the lab's one fixed repository, which holds no marker.
    const fixed = control === "fixed-source" ? createScratchRepo("projects-repo-fixed") : undefined;
    const workspace: OpenLabOptions["workspace"] =
      fixed === undefined ? { root, remotes: { allow: ["file"] } } : { root: fixed.root, repo: fixed.sourceRepo, baseRef: BASE_REF };

    const stub = harnessStub({ duringRun });
    const lab = await openLab({
      stores: inMemoryStores(),
      harnesses: [readyHarness(stub.slot)],
      workspace,
      coderWorkerId: CODER_SEAT,
      logger: silentLogger,
      inventory: true,
      projects: [
        { id: "storefront", title: "Storefront", repository: remoteA.url },
        { id: "sandbox", title: "Sandbox" },
        { id: "platform", title: "Platform" },
      ],
      ...(control === "no-sync-back" ? { saveNothing: true } : {}),
    });
    defer(() => lab.dispose());
    return { lab, root, markerToken };
  })
  .leg("a", "storefront's run is cut from its bare repository: marker A and the run's commit on its branch, its note in the project's files and not in git", async ({ lab, markerToken, fail, evidence }) => {
    // ---- (a) storefront: its repository, its notes ------------------------
    let red = 0;
    const note = (tag: string, why: string): void => {
      red += 1;
      fail(tag, why);
    };
    const a = await runRow(lab, "storefront", ISSUE.storefront);
    const aRun = seen.get(ISSUE.storefront);
    if (a?.status !== "done" || aRun === undefined) {
      note("ran", `the storefront row ended ${a?.status ?? "unfiled"} and the harness ${aRun === undefined ? "never ran" : "ran"}`);
    } else {
      const branch = git(aRun.cwd, "rev-parse", "--abbrev-ref", "HEAD");
      let markerOnBranch = "";
      try {
        markerOnBranch = git(aRun.cwd, "show", `${branch}:${fixture.marker.path}`);
      } catch {
        // Absent from the branch.
      }
      if (`${markerOnBranch}\n` !== markerToken) {
        note("marker", `branch "${branch}" does not hold ${fixture.marker.path} with marker A: it was not cut from storefront's repository`);
      }
      const subjects = git(aRun.cwd, "log", "--format=%s", branch);
      const tracked = git(aRun.cwd, "ls-tree", "-r", "--name-only", branch).split("\n");
      if (!subjects.includes("storefront run: add the greeting") || !tracked.includes(fixture.code.path)) {
        note("commit", `branch "${branch}" does not carry the run's commit of ${fixture.code.path}`);
      }
      const status = git(aRun.cwd, "status", "--porcelain", "--untracked-files=all");
      if (status !== "" || tracked.includes(fixture.note.path)) {
        note("note-not-in-git", `the run's note shows in git (status: ${JSON.stringify(status)})`);
      }
      const stored = await storedFiles(lab);
      if (stored[`storefront/${fixture.note.path}`] !== hashContent(fixture.note.body)) {
        note("note-saved", `project-files/storefront/${fixture.note.path} holds ${JSON.stringify(stored[`storefront/${fixture.note.path}`] ?? "nothing")}, not the note the run wrote`);
      }
      const leaked = Object.keys(stored).filter((key) => key.endsWith(fixture.code.path));
      if (leaked.length > 0) note("checkout-not-in-files", `the checkout's ${fixture.code.path} reached the project's files: ${leaked.join(", ")}`);
      if (red === 0) {
        evidence(
          `branch "${branch}" holds marker A and "storefront run: add the greeting"; the note is in ` +
            `project-files/storefront/${fixture.note.path} and git status is clean`,
        );
      }
    }
  })
  .leg("b", "sandbox has no repository: its first run starts empty, its file is saved to the project, its second run sees it, a platform run does not", async ({ lab, fail, evidence }) => {
    // ---- (b) sandbox: no repository, the project's files ------------------
    let red = 0;
    const note = (tag: string, why: string): void => {
      red += 1;
      fail(tag, why);
    };
    const b1 = await runRow(lab, "sandbox", ISSUE.sandboxFirst);
    const b1Run = seen.get(ISSUE.sandboxFirst);
    if (b1?.status !== "done" || b1Run === undefined) {
      note("first-ran", `the first sandbox row ended ${b1?.status ?? "unfiled"}`);
    } else if (Object.keys(b1Run.started).length !== 0) {
      note("first-run-empty", `the first run started with ${Object.keys(b1Run.started).join(", ")}`);
    }
    const afterFirst = await storedFiles(lab);
    if (afterFirst[`sandbox/${fixture.sandboxFile.path}`] !== hashContent(fixture.sandboxFile.body)) {
      note("file-saved", `project-files/sandbox/${fixture.sandboxFile.path} holds ${JSON.stringify(afterFirst[`sandbox/${fixture.sandboxFile.path}`] ?? "nothing")}`);
    }
    const b2 = await runRow(lab, "sandbox", ISSUE.sandboxSecond);
    const b2Run = seen.get(ISSUE.sandboxSecond);
    if (b2Run === undefined) {
      note("second-ran", `the second sandbox row ended ${b2?.status ?? "unfiled"} before its harness ran`);
    } else if (b2Run.started[fixture.sandboxFile.path] !== fixture.sandboxFile.body) {
      note("second-run-sees-file", `the second run started with [${Object.keys(b2Run.started).join(", ")}], not the first run's ${fixture.sandboxFile.path}`);
    }
    await runRow(lab, "platform", ISSUE.platform);
    const pRun = seen.get(ISSUE.platform);
    if (pRun === undefined) {
      note("other-project-ran", "the platform row's harness never ran");
    } else if (Object.keys(pRun.started).length !== 0) {
      note("other-project-sees-nothing", `a run in platform started with ${Object.keys(pRun.started).join(", ")}`);
    }
    if (red === 0) {
      evidence(
        `the first sandbox run started in an empty ${b1Run!.cwd.split("/").slice(-1)[0]}/, its ` +
          `${fixture.sandboxFile.path} is in project-files/sandbox/, the second run started with it, and a ` +
          `platform run started empty`,
      );
    }
  })
  .leg("c", "a remote the host does not allow: the row fails refused by name, the harness never runs, nothing is cloned", async ({ lab, root, fail, evidence }) => {
    // ---- (c) a remote the host does not allow -----------------------------
    let red = 0;
    const note = (tag: string, why: string): void => {
      red += 1;
      fail(tag, why);
    };
    const set = await lab.projectAct!("setRepository", { project: { visibility: "shared", id: "platform" }, repository: fixture.disallowedRemote });
    if (set.error !== undefined) throw new Error(`setRepository was refused — ${set.error}`);
    const clonesBefore = existsSync(join(root, ".clones")) ? readdirSync(join(root, ".clones")).filter((e) => e.endsWith(".git")) : [];
    const c = await runRow(lab, "platform", ISSUE.refused);
    const reason = JSON.stringify(c ?? {});
    if (seen.has(ISSUE.refused)) note("not-run", "the harness ran for a remote the host does not allow");
    // Named by host and path: a host shows a remote without its login, so `git@` may be left out.
    const remote = new URL(fixture.disallowedRemote);
    const named = reason.includes(remote.hostname) && reason.includes(remote.pathname);
    if (c?.status !== "failed" || !named || !reason.includes("remote-not-allowed")) {
      note("refused-by-name", `the row ended ${c?.status ?? "unfiled"} without a refusal naming ${fixture.disallowedRemote}`);
    }
    const clonesAfter = existsSync(join(root, ".clones")) ? readdirSync(join(root, ".clones")).filter((e) => e.endsWith(".git")) : [];
    const newClones = clonesAfter.filter((e) => !clonesBefore.includes(e));
    if (newClones.length > 0) note("nothing-cloned", `the host cloned ${newClones.join(", ")}`);
    const refusal = (c as { error?: unknown; reason?: unknown } | undefined) ?? {};
    if (red === 0) {
      evidence(
        `the row failed for good before its harness ran (${String(refusal.error ?? refusal.reason ?? "").slice(0, 160)}), ` +
          `and ${root}/.clones holds only [${clonesAfter.join(", ")}]`,
      );
    }
  })
  .run();
