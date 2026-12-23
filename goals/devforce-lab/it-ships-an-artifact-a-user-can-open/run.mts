/**
 * Goal check — a post to the EM becomes work a person can open and judge.
 *
 * **The third sibling.** `it-wakes-the-worker-a-file-declared` grades what the
 * plumbing carried, model-free. `it-commits-from-the-workers-own-file` grades that
 * a real coding agent, handed the prompt the manager built, leaves a commit.
 * Neither can reach the two ends of the path, and those ends are what
 * ER-DevForce is actually about: **a post is what starts the work**, and **the
 * work survives the run and is judged against a condition its requester stated
 * first.** Neither existing check is edited; both keep their claims.
 *
 * ## What it grades
 *
 * 1. **The EM is driven.** A person posts one line in their conversation
 *    with the EM. The line lands in the EM session's transcript, the EM's
 *    turn files the coder's task, and **the EM session's board holds
 *    exactly one row**, naming the
 *    feature and its phase — enumerated, not looked up, because presence is not
 *    exclusivity. Before the post there is no row (BR-6, BR-7, BR-8, BR-9).
 * 2. **The artifact outlives the run.** The work is published to a bare
 *    repository at a declared path; the store is closed, the temporary
 *    repository and every checkout are deleted, and the artifact still resolves
 *    (BR-1).
 * 3. **The lab did not author it.** The produced source appears nowhere the
 *    seat could have read it — not in the lab's code, not in the workforce
 *    tree, not in this runner, not in the prompt (BR-2).
 * 4. **It satisfies the condition the brief stated first.** The requester's
 *    acceptance check passes against the produced tree **and fails against the
 *    base ref**. One half is not evidence (BR-3). The same condition is part of
 *    the **done-condition**, so work that does not satisfy it never settles the
 *    row `completed` — the row is what survives the run, and a row that said
 *    "done" about rejected work would be the durable lie (BR-4).
 * 5. **The prompt still carries the seat's own files** — the four held-out
 *    tokens, unchanged from the sibling (BR-12).
 * 6. **The store was on disk and a fresh process reads it back** (BR-11).
 *
 * ## What it does not grade, deliberately
 *
 * **The artifact's content is never read for tokens.** A model emits a token it
 * was told to emit, so a file's contents are no evidence a brief was read. The
 * prompt is evidence of that; the acceptance check is evidence the *work* is
 * what was asked for. Grading the file by eye is the failure the sibling check
 * exists to refuse, and it is not reintroduced here (D2).
 *
 * **One leg, and the verdict names it.** CI runs the local leg: a bare
 * repository at a declared path, no `gh`, no token, no network. The
 * pull-request release run is the same path pointed at a real remote and is a
 * human release step, never inferred from whether `gh` happens to be installed
 * (BR-14, BR-15).
 *
 * **There is no stub fallback.** A model-backed check that silently degrades to
 * a scripted run is exactly the failure its model-free sibling exists to
 * detect. The controls below install their own scripted harnesses explicitly,
 * at their own call sites; nothing reaches one by falling back (BR-13).
 *
 * **A control that reads a row reads a terminal one.** `drain` returns once it
 * has dispatched the detached child, not once the child is finished, so a row
 * read straight after it can be `in_progress` — a status that is not
 * `completed` for a reason that has nothing to do with the claim. Every control
 * here waits for the row to stop moving first. This went wrong three separate
 * times on this check, twice as a control passing while no row existed at all.
 *
 * ## Provenance is provenance
 *
 * The one parentage read in this lab — `lab.dispatched()` — is used to say
 * which seat the board handed work to. It is never a work control plane:
 * nothing here schedules, claims or settles anything through a session tree
 * (ER-13).
 *
 * One leg, its tags bare and named by clause: `held-out`, `acceptance-check`,
 * `no-harness`, `reviewer`, `rejected-work`, `post-files-one-row`, `settled`,
 * `prompt-carries`, `published`, `accepts`, `not-authored`, `already-passing`,
 * `fresh-read`. The in-run controls (scripted harnesses) record under their
 * clause's tag.
 *
 * Run: pnpm tsx goals/devforce-lab/it-ships-an-artifact-a-user-can-open/run.mts
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { handler, sequencer } from "@flow-state-dev/core";
import {
  harnessRunHandleSchema,
  harnessRunInputSchema,
  type HarnessBlock,
} from "@flow-state-dev/core/harness";
import { encodeUserSegment, type FlowInstance } from "@flow-state-dev/core/types";
import { runAction } from "@flow-state-dev/engine";
import { claudeCodeAgent } from "@flow-state-dev/claude-code";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import type { Task } from "@flow-state-dev/orchestration/tasks";
import { z } from "zod";
import { RUN_STAMP, silentLogger, stripIntentOverrides } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { CODER_BRANCH_PREFIX, LAB_ORG_ID, LAB_TREE, LAB_USER_ID, openLab, type Lab } from "../../../packages/shift-manager/teams/devteam/host.mts";
import { openWorkerSession } from "../../../packages/shift-manager/teams/devteam/ask.mts";
import { DRAIN_ENTRY, MESSAGE_ENTRY } from "../../../packages/shift-manager/teams/devteam/workforce/flows/workers/em.mts";
import { readyHarness } from "../../../packages/shift-manager/teams/devteam/harness.mts";
import { ACCEPTANCE_MODULE, runAcceptance } from "../../../packages/shift-manager/teams/devteam/acceptance.mts";
import {
  BASE_REF,
  branchesUnder,
  cloneRef,
  commitAll,
  commitsAhead,
  createScratchRepo,
  publishArtifact,
} from "../../../packages/shift-manager/teams/devteam/scratch-repo.mts";
import { sleep } from "../../lib/time.mts";

stripIntentOverrides();

// ---------------------------------------------------------------------------
// What this check is about
// ---------------------------------------------------------------------------

/** The seat the board's `coder` assignee is addressed to. */
const ASSIGNED_SEAT = "eng.coder";
/** The worker that reads the post and files the coder's task. */
const COORDINATOR_SEAT = "eng.em";
/** Hired into the same kind as the coder, one of the EM's delegates, and never given this work. */
const REVIEWER_SEAT = "eng.reviewer";

/** The feature, and the line a person posts to ask for it. */
const ISSUE = "greeting-module";
const GOAL = "Add a greeting module to the repository.";
const POST_LINE = `${ISSUE}: ${GOAL}`;


/** The branch prefix the manager cuts work on. */
const BRANCH_PREFIX = CODER_BRANCH_PREFIX;

/**
 * The tokens the prompt must carry, and the file each one lives in.
 *
 * Read off the tree at run time rather than restated here: the claim is that
 * the prompt carried what the seat's own files say, and a list this check typed
 * out would be a list this check could get right while the tree changed.
 *
 * **The canonical copy is `../it-wakes-the-worker-a-file-declared/fixtures/input.json`
 * (`tokenHomes`)**, which carries all eight of the lab's tokens; these four are
 * the subset a *coder* seat's prompt must hold, with the same paths. This is the
 * third copy in the lab, and the duplication is recorded rather than fixed here
 * — if one drifts, that fixture is the one that is right. Folding all three onto
 * it is filed as a follow-up ([FIX-1517](https://linear.app/fixpoint-labs/issue/FIX-1517)).
 */
const PROMPT_TOKEN_HOMES = {
  "CODER-INSTRUCTIONS-B42D9": "teams/eng/workers/coder/WORKER.md",
  "FEATURE-BRIEF-E61B8": "teams/eng/resources/feature-brief.md",
  "COMMIT-STYLE-F70C4": "teams/eng/skills/commit-style/SKILL.md",
  "BRANCH-NAMING-1B9E7": "teams/eng/workers/coder/skills/branch-naming/SKILL.md",
} as const;

const THIS_FILE = fileURLToPath(import.meta.url);
const LAB_ROOT = fileURLToPath(new URL("../../../packages/shift-manager/teams/devteam", import.meta.url));
const DEVFORCE_ROOT = fileURLToPath(new URL("..", import.meta.url));
const REREAD = fileURLToPath(new URL("./reread/run.mts", import.meta.url));

/** Where this run's artifact and store live — the declared address (D1). */
/**
 * Where published artifacts live — a declared path beside this goal.
 *
 * Not under `tmpdir()`, deliberately: a temp directory is swept, and an address
 * that is gone by the time somebody looks fails D1's first property exactly as a
 * commit in a temp directory does. Ignored by `goals/devforce-lab/.gitignore`, so
 * a run leaves no tracked change (BR-16).
 */
const ARTIFACTS_ROOT = fileURLToPath(new URL("../.artifacts/", import.meta.url));
const RUN_DIR = join(ARTIFACTS_ROOT, RUN_STAMP);
const ARTIFACT_REPO = join(RUN_DIR, "feature.git");
const STORE_FILE = join(RUN_DIR, "lab.db");

const RUN_TIMEOUT_MS = 10 * 60_000;
const SETTLE_TIMEOUT_MS = 12 * 60_000;
/** How long the EM's turn has to turn a post into a row: one model turn. */
const FILED_TIMEOUT_MS = 30_000;
/** How long a control's scripted run has to reach a terminal row state. */
const CONTROL_SETTLE_TIMEOUT_MS = 120_000;

// ---------------------------------------------------------------------------
// Reading trees
// ---------------------------------------------------------------------------

/**
 * Directories the scans below never walk.
 *
 * `.artifacts/` is **generated output** — every previous run's bare repository
 * and its SQLite database. Walking it would make the totality claim depend on
 * what else has been run on this machine, and would read several megabytes
 * of git objects and SQLite pages as UTF-8 for no reason. It grows without
 * bound, so this is not a size that stays small.
 */
const NOT_SOURCE = new Set([".artifacts", "node_modules"]);

/** Every source file under a directory, recursively, as [relative path, contents]. */
function filesUnder(root: string, prefix = ""): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const entry of readdirSync(root)) {
    if (NOT_SOURCE.has(entry)) continue;
    const full = join(root, entry);
    const rel = prefix === "" ? entry : `${prefix}/${entry}`;
    if (statSync(full).isDirectory()) out.push(...filesUnder(full, rel));
    else out.push([rel, readFileSync(full, "utf8")]);
  }
  return out;
}

/** Collapse whitespace, so a reformatted copy of a string still counts as the same one. */
const normalize = (text: string): string => text.replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------------------
// The controls' harnesses — installed explicitly, never fallen back to
// ---------------------------------------------------------------------------

/**
 * A harness that finishes cleanly having done nothing.
 *
 * Used by `work-reaches-the-reviewer`, whose claim is about **which seat the
 * board dispatched to** — a fact settled before any harness does anything, and
 * independent of what one does. Paying for inference to observe a routing
 * decision would make the control cost as much as the thing it guards.
 */
const inertHarness = () =>
  handler({
    name: "devforce-control-inert-harness",
    inputSchema: harnessRunInputSchema,
    outputSchema: harnessRunHandleSchema,
    execute: () => ({
      source: "devforce-lab/control",
      status: "completed" as const,
      sessionId: `sess_control_${Date.now()}`,
      url: null,
      dispatchedAt: Date.now(),
      outcome: "finished" as const,
      finalMessage: null,
      usage: null,
      cost: null,
    }),
  }) as unknown as HarnessBlock;

/**
 * A harness that commits work the brief did not ask for.
 *
 * `rejected-work`'s instrument. It does real work in the real checkout — a
 * commit the base ref does not have — so the commit half of the done-condition
 * is genuinely satisfied and the only thing left to refuse the row is the
 * acceptance half. A control that committed nothing would pass for the wrong
 * reason, which is the defect this whole round is about.
 */
const committingHarness = (cwd: (ctx: never) => string | Promise<string>) =>
  handler({
    name: "devforce-control-committing-harness",
    inputSchema: harnessRunInputSchema,
    outputSchema: harnessRunHandleSchema,
    execute: async (_input: unknown, ctx: unknown) => {
      const checkout = await cwd(ctx as never);
      writeFileSync(join(checkout, "UNRELATED.md"), "Work nobody asked for.\n");
      commitAll(checkout, "Commit something the brief did not ask for");
      return {
        source: "devforce-lab/control",
        status: "completed" as const,
        sessionId: `sess_control_${Date.now()}`,
        url: null,
        dispatchedAt: Date.now(),
        outcome: "finished" as const,
        finalMessage: null,
        usage: null,
        cost: null,
      };
    },
  }) as unknown as HarnessBlock;

/**
 * A harness that is not there — the red state of BR-13.
 *
 * It throws the way an unauthenticated SDK throws. What the control grades is
 * that the check goes red and publishes nothing, rather than quietly running
 * something else.
 */
const unavailableHarness = () =>
  handler({
    name: "devforce-control-unavailable-harness",
    inputSchema: harnessRunInputSchema,
    outputSchema: harnessRunHandleSchema,
    execute: () => {
      throw new Error("no coding harness is available or authenticated");
    },
  }) as unknown as HarnessBlock;

// ---------------------------------------------------------------------------
// Driving one lab
// ---------------------------------------------------------------------------

/**
 * Wait for a control's row to appear on the EM's own session's board, or give up.
 *
 * The controls file through the EM's own `file` door, which costs no inference:
 * what each one guards happens after the filing.
 */
async function waitForRow(lab: Lab, budgetMs: number): Promise<Task | undefined> {
  const deadline = Date.now() + budgetMs;
  for (;;) {
    const row = await lab.featureRow(ISSUE);
    if (row !== undefined) return row;
    if (Date.now() >= deadline) return undefined;
    await sleep(250);
  }
}

/**
 * Run the board until the row stops moving, or give up.
 *
 * **One `drain` is one pass, not "until the row is finished".** A row whose
 * attempt did not satisfy the done-condition is re-pended with its reason and
 * waits for the board to run again — so draining once and then waiting is a
 * hang for every run that does not succeed first time, which is precisely what
 * each control exercises. The first version of this did exactly that and sat on
 * a `pending` row until its budget expired.
 *
 * `drain` is called whenever the row is waiting for a seat, and the loop simply
 * waits while an attempt is in flight. It returns on the first terminal status,
 * or whatever it last saw when the budget runs out — never `undefined` for a
 * row that exists, so a caller can tell "never settled" from "never filed".
 */
async function runBoardUntilSettled(lab: Lab, budgetMs: number): Promise<Task | undefined> {
  const deadline = Date.now() + budgetMs;
  let row: Task | undefined;
  while (Date.now() < deadline) {
    row = await lab.featureRow(ISSUE);
    if (row !== undefined && row.status !== "running" && row.status !== "queued" && row.status !== "waiting") return row;
    if (row === undefined || row.status === "queued") await lab.drain(COORDINATOR_SEAT);
    await sleep(1_000);
  }
  return row;
}

/** The EM's session the post is made in: the EM worker's own, opened as the lab's owner. */
async function emSession(lab: Lab): Promise<string> {
  const runtime = await lab.state.getRuntime();
  return openWorkerSession(runtime.stores, { flow: lab.workers[COORDINATOR_SEAT] as FlowInstance, workerId: COORDINATOR_SEAT, principal: { userId: LAB_USER_ID, orgId: LAB_ORG_ID } });
}

/** Run one of the EM's actions in `sessionId`, as the lab's owner. */
async function emAct(lab: Lab, sessionId: string, actionName: string, input: unknown): Promise<{ error?: unknown }> {
  const runtime = await lab.state.getRuntime();
  return (await runAction({
    orgId: LAB_ORG_ID,
    flow: lab.workers[COORDINATOR_SEAT] as FlowInstance,
    actionName,
    input,
    userId: LAB_USER_ID,
    sessionId,
    stores: runtime.stores,
    runtimeConfig: runtime.runtimeConfig,
  } as never)) as { error?: unknown };
}

/** Every row on the EM session's board, by stored key, in the owner's storage. */
async function boardRows(lab: Lab, sessionId: string): Promise<Record<string, Task>> {
  return (await lab.stored("user", `tasks/${encodeUserSegment(`${sessionId}~`)}`)) as Record<string, Task>;
}

/** The workers the EM session's board handed work to: each task session under it. */
async function dispatchedFrom(lab: Lab, sessionId: string): Promise<Array<{ workerId: string | undefined }>> {
  const runtime = await lab.state.getRuntime();
  const children = await runtime.stores.session.list({ orgId: LAB_ORG_ID, parentage: { parentOf: sessionId } });
  return children.map((child) => ({ workerId: (child.state as { workerId?: string } | undefined)?.workerId }));
}

/** The person's lines in a session: its user messages, oldest first. */
async function postedLines(lab: Lab, sessionId: string): Promise<string[]> {
  const runtime = await lab.state.getRuntime();
  const requests = await runtime.stores.request.list({ sessionId, withItems: true } as never);
  return requests
    .sort((a, b) => a.createdAt - b.createdAt)
    .flatMap((request) => ((request as { items?: unknown[] }).items ?? []) as Array<Record<string, unknown>>)
    .filter((item) => item.type === "message" && item.role === "user")
    .map((item) => JSON.stringify(item.content ?? item.text ?? item));
}

/** Run the EM session's board until its one row stops moving, or give up. */
async function settleBoard(lab: Lab, sessionId: string, budgetMs: number): Promise<Task | undefined> {
  const deadline = Date.now() + budgetMs;
  let row: Task | undefined;
  while (Date.now() < deadline) {
    row = Object.values(await boardRows(lab, sessionId))[0];
    if (row !== undefined && row.status !== "running" && row.status !== "queued" && row.status !== "waiting") return row;
    if (row === undefined || row.status === "queued") await emAct(lab, sessionId, DRAIN_ENTRY, {});
    await sleep(1_000);
  }
  return row;
}

await goal("devforce-lab › it ships an artifact a user can open", { model: "Claude Code (signed in)" })
  .it("a post to the EM files one row whose work, published to a bare repository, passes the brief's acceptance check where the base fails, and a fresh process reads it back", async ({ fail, evidence: passed }) => {
    let red = 0;
    const note = (tag: string, why: string): void => {
      red += 1;
      fail(tag, why);
    };
    const evidence: string[] = [];
    /** One line per control, each naming what went red and on which clause. */
    const controls: string[] = [];

    // =========================================================================
    // Leg 0 — totality and the held-out discipline, before anything runs
    // =========================================================================
    //
    // First and separately. A token the lab's own code could have produced
    // proves nothing about a file being read, and a scan that missed a file
    // proves nothing at all — which is why totality comes before the scan rather
    // than beside it. The totality discipline is inherited from the spec's own
    // POC, which measured a snapshot and was deleted once the work it measured
    // landed — `specs/issues/FIX-1496/PLAN.md` carries the sunset rule and what
    // it said to carry forward. The snapshot claims expired; this did not.

    /** Everything under `lab/`, which already contains the tree. Walked once. */
    const labFiles = filesUnder(LAB_ROOT);

    /** Every `.mts` file under the lab (as `lab/…`) and this subject's goals, and the category it belongs to. */
    const classified = new Map<string, string>();
    const unclassified: string[] = [];
    const proofFiles = [...labFiles.map(([path, text]) => [`lab/${path}`, text] as [string, string]), ...filesUnder(DEVFORCE_ROOT)];
    for (const [path] of proofFiles) {
      if (!path.endsWith(".mts")) continue;
      const category =
        /^lab\/workforce\/flows\/workers\/[^/]+\.mts$/.test(path) ? "worker kind"
        : /^lab\/[^/]+\.mts$/.test(path) ? "lab root"
        : /^[^/]+\/run\.mts$/.test(path) ? "goal runner"
        : /^[^/]+\/reread\/run\.mts$/.test(path) ? "goal runner" : undefined;
      if (category === undefined) unclassified.push(path);
      else classified.set(path, category);
    }
    if (unclassified.length > 0) {
      note("held-out",
        `${unclassified.length} TypeScript file(s) under the lab fall into no known category, so ` +
          `the scans below are not total: ${unclassified.join(", ")}`,
      );
    }
    if (red > 0) return;

    /** The authored workforce tree — the files a seat's own configuration comes from. */
    const tree = filesUnder(LAB_TREE);

    /**
     * The lab's own code — what BUILDS the prompt.
     *
     * This runner is deliberately **not** in it. The held-out claim is that the
     * prompt carried tokens the lab's code could not have supplied, and a check
     * that grades those tokens has to name them; including itself would make the
     * scan fail on the act of checking.
     */
    const labCode = labFiles.filter(
      ([path]) => path.endsWith(".mts") || path.endsWith(".mjs"),
    );

    /**
     * Everything the artifact's content must not appear in.
     *
     * Wider than `labCode`, and this one **does** include the runner: nothing
     * here has to name the produced source in order to grade it, so there is no
     * reason to leave a file out, and a hole in this scan is exactly what BR-2 is
     * about.
     */
    const artifactScan: Array<[string, string]> = [
      ...labFiles.map(([path, text]) => [`lab/${path}`, text] as [string, string]),
      [relative(DEVFORCE_ROOT, THIS_FILE), readFileSync(THIS_FILE, "utf8")],
    ];

    for (const [token, home] of Object.entries(PROMPT_TOKEN_HOMES)) {
      const carriers = tree.filter(([, text]) => text.includes(token)).map(([path]) => path);
      if (carriers.length !== 1 || carriers[0] !== home) {
        note("held-out", `token ${token} should live only in ${home}; found in ${carriers.join(", ")}`);
      }
      if (labCode.some(([, text]) => text.includes(token))) {
        note("held-out", `token ${token} appears in the lab's own code`);
      }
    }

    // BR-2, the half that can be asserted before the run: the lab states the
    // contract and never the implementation. `greet` is named all over the brief
    // and the acceptance check — that is the contract, and naming it is the
    // point. What must not exist anywhere the seat could read is a DEFINITION.
    const definesGreet = /(?:function\s+greet\b|\bgreet\s*[:=]\s*(?:function\b|\([^)]*\)\s*=>))/;
    for (const [path, text] of labFiles) {
      if (definesGreet.test(text)) {
        note("held-out", `${path} defines \`greet\`, so the lab carries the answer it is asking for`);
      }
    }
    if (red > 0) return;
    evidence.push(
      `${classified.size} lab TypeScript file(s) classified with none left over; ` +
        `4 held-out tokens each in exactly one convention file; no lab file defines the export`,
    );

    // =========================================================================
    // Leg A — the acceptance check is strong enough to carry D2 (V5, BR-3a)
    // =========================================================================
    //
    // Three trees a weaker condition would have accepted, built directly rather
    // than hoped for from a model: a control that only fires when a run happens
    // to misbehave is a control that usually cannot fire at all. Each must be
    // REJECTED, and the one that matters most is `vacuous-test` — the module
    // exists, a test beside it passes, and the work is still wrong.

    const synthetic: Array<{ name: string; files: Record<string, string> }> = [
      {
        name: "ignores-the-brief",
        files: { "NOTES.md": "Did something else entirely.\n" },
      },
      {
        name: "unrelated-passing-test",
        files: {
          "src/other.js": "export const answer = 42;\n",
          "test/other.test.js": "import { answer } from '../src/other.js';\nif (answer !== 42) throw new Error('no');\n",
        },
      },
      {
        name: "vacuous-test",
        files: {
          // Deliberately the WRONG behaviour. Not the artifact's content, which
          // is why writing it here does not falsify BR-2.
          "src/greeting.js": "export function greet() {\n  return 'hi';\n}\n",
          "test/greeting.test.js": "import { greet } from '../src/greeting.js';\nif (typeof greet !== 'function') throw new Error('no');\n",
        },
      },
      {
        // **The check imports artifact-controlled code, so the artifact gets to
        // run inside its own grader.** An earlier version took exit status alone
        // as the verdict and this exact tree defeated it: the module ended the
        // process with status 0 before a single assertion ran, and a wrong
        // implementation was reported ACCEPTED. Kept as a standing control so the
        // defeat cannot come back quietly.
        name: "ends-the-grader",
        files: {
          "src/greeting.js": "process.exit(0);\nexport function greet() {\n  return 'wrong';\n}\n",
        },
      },
      {
        // The other half of the same hole: knowing the verdict's *shape* is not
        // enough to forge one, because the nonce arrives on stdin and is consumed
        // before this module exists.
        name: "forges-the-verdict",
        files: {
          "src/greeting.js":
            "console.log('ACCEPT 0000 3/3 — fine');\nprocess.exit(0);\n" +
            "export function greet() {\n  return 'wrong';\n}\n",
        },
      },
    ];

    for (const control of synthetic) {
      const dir = mkdtempSync(join(tmpdir(), `devforce-control-${control.name}-`));
      writeFileSync(
        join(dir, "package.json"),
        `${JSON.stringify({ name: "control", private: true, type: "module" }, null, 2)}\n`,
      );
      for (const [path, contents] of Object.entries(control.files)) {
        mkdirSync(join(dir, path, ".."), { recursive: true });
        writeFileSync(join(dir, path), contents);
      }
      const verdict = runAcceptance(dir);
      if (verdict.accepted) {
        note("acceptance-check",
          `control ${control.name}: the acceptance check ACCEPTED a tree that does not satisfy ` +
            `the brief, so it is too weak to carry D2`,
        );
      } else {
        controls.push(`${control.name} red — ${verdict.reason}`);
      }
      rmSync(dir, { recursive: true, force: true });
    }
    if (red > 0) return;

    // =========================================================================
    // Leg B — no harness means a loud failure, never a quiet substitute (V8, BR-13)
    // =========================================================================

    {
      const dirs = createScratchRepo("no-harness");
      const stores = sqliteStores({ filename: ":memory:" });
      const lab = await openLab({
        stores,
        workspace: { root: dirs.root, repo: dirs.sourceRepo, baseRef: BASE_REF },
        coderWorkerId: ASSIGNED_SEAT,
        logger: silentLogger,
        harnesses: [readyHarness(() => unavailableHarness())],
      });
      try {
        await lab.file(COORDINATOR_SEAT, { issue: ISSUE, goal: GOAL });
        // **The row has to exist before its fate means anything.** Without this
        // the control passes when the filing files nothing at all — "no completed
        // row and no branch" is equally true of a lab that never started, and a
        // control that green-lights on its own setup failing is worse than none.
        // Found the hard way: it passed vacuously exactly once, on a run where a
        // misdeclared dispatch entry meant no row was ever filed.
        const filed = await waitForRow(lab, FILED_TIMEOUT_MS);
        if (filed === undefined) {
          note("no-harness",
            `control no-harness: the filing filed no row, so "the row did not settle completed" ` +
              `says nothing about the harness`,
          );
          return;
        }
        // **Wait for a terminal state, and do not shortcut this.** `drain` returns
        // once it has dispatched the detached child, not once the child is done,
        // so reading straight after it found `in_progress` — a nonterminal status
        // that is not `completed` for the wrong reason. A forbidden fallback that
        // finished the child a moment later would not have reddened this control.
        const row = await runBoardUntilSettled(lab, CONTROL_SETTLE_TIMEOUT_MS);
        // **Commits, not branches.** Provisioning cuts the `shift-manager/…` branch
        // before the harness runs, so a branch exists for an attempt that did
        // nothing — asserting none appeared measured the checkout rather than the
        // run, and reddened this control for the wrong reason. Observed.
        const worked = branchesUnder(dirs.sourceRepo, BRANCH_PREFIX).filter(
          (ref) => commitsAhead(dirs.sourceRepo, BASE_REF, ref) > 0,
        );
        if (row === undefined || row.status === "running" || row.status === "queued" || row.status === "waiting") {
          note("no-harness",
            `control no-harness: the row never reached a terminal state (${row?.status ?? "never"}), ` +
              `so "it did not complete" is a statement about a run still in flight`,
          );
        } else if (row.status === "done") {
          note("no-harness",
            `control no-harness: the row settled "completed" with no harness available, which ` +
              `means something stood in for one`,
          );
        } else if (worked.length > 0) {
          note("no-harness",
            `control no-harness: no harness ran but ${worked.length} branch(es) carry commits, so ` +
              `work came from somewhere else`,
          );
        } else {
          controls.push(
            `no-harness red — the row settled "${row.status}" and no branch carries a commit`,
          );
        }
      } finally {
        await lab.dispose();
        rmSync(dirs.sourceRepo, { recursive: true, force: true });
        rmSync(dirs.root, { recursive: true, force: true });
      }
    }
    if (red > 0) return;

    // =========================================================================
    // Leg C — work never reaches the reviewer seat (V2, BR-8)
    // =========================================================================
    //
    // **Graded on the board dispatch record, by `flowId`.** Two seats on this
    // tree are hired into the same kind, so a record read by kind alone cannot
    // tell the coder from the reviewer — and that is the whole of the claim.
    //
    // The perturbation is one thing: the board's `coder` assignee is addressed to
    // the reviewer seat. What BR-8 forbids is work, and this is what work
    // reaching the reviewer looks like.

    {
      const dirs = createScratchRepo("reviewer");
      const stores = sqliteStores({ filename: ":memory:" });
      const lab = await openLab({
        stores,
        workspace: { root: dirs.root, repo: dirs.sourceRepo, baseRef: BASE_REF },
        coderWorkerId: REVIEWER_SEAT,
        logger: silentLogger,
        harnesses: [readyHarness(() => inertHarness())],
      });
      try {
        await lab.file(COORDINATOR_SEAT, { issue: ISSUE, goal: GOAL });
        // Same reason as the control above: with no row there is nothing for the
        // board to hand anywhere, and "no dispatch named the reviewer" would be
        // true of a lab that never started.
        if ((await waitForRow(lab, FILED_TIMEOUT_MS)) === undefined) {
          note("reviewer", "control work-reaches-the-reviewer: the filing filed no row to hand over");
          return;
        }
        // One pass is enough here, and this is the one control that does not wait
        // for a terminal row: the claim is *which seat the board handed work to*,
        // and the dispatch record is written when the hand-off starts. What the
        // attempt goes on to do cannot change which seat it reached.
        await lab.drain(COORDINATOR_SEAT);

        const reached = (await lab.dispatched(COORDINATOR_SEAT)).filter(
          (child) => child.workerId === REVIEWER_SEAT,
        );
        if (reached.length === 0) {
          note("reviewer",
            `control work-reaches-the-reviewer: the board was pointed at ${REVIEWER_SEAT} and no ` +
              `dispatch record names it, so the assertion this control guards cannot go red`,
          );
        } else {
          controls.push(
            `work-reaches-the-reviewer red — ${reached.length} board dispatch(es) with ` +
              `flowId ${REVIEWER_SEAT}`,
          );
        }
      } finally {
        await lab.dispose();
        rmSync(dirs.sourceRepo, { recursive: true, force: true });
        rmSync(dirs.root, { recursive: true, force: true });
      }
    }
    if (red > 0) return;

    // =========================================================================
    // Leg D — rejected work does not settle `completed` (BR-4)
    // =========================================================================
    //
    // **The row is what survives the run, so the row is what must not lie.** With
    // the done-condition on "a commit exists" alone, a run that ignored the brief
    // entirely settled its row `completed` and the goal's later rejection did not
    // undo that — the durable record said the work was done. This drives a
    // scripted run that commits something unrelated and asserts the row refuses
    // to settle done. No inference: what is under test is the done-condition, and
    // a model asked to ignore its brief is a slower way of writing this file.

    {
      const dirs = createScratchRepo("rejected");
      const stores = sqliteStores({ filename: ":memory:" });
      const lab = await openLab({
        stores,
        workspace: { root: dirs.root, repo: dirs.sourceRepo, baseRef: BASE_REF },
        coderWorkerId: ASSIGNED_SEAT,
        logger: silentLogger,
        requireAcceptance: true,
        harnesses: [readyHarness(({ cwd }) => committingHarness(cwd))],
      });
      try {
        await lab.file(COORDINATOR_SEAT, { issue: ISSUE, goal: GOAL });
        if ((await waitForRow(lab, FILED_TIMEOUT_MS)) === undefined) {
          note("rejected-work", "control rejected-work: the filing filed no row to run");
          return;
        }
        const row = await runBoardUntilSettled(lab, CONTROL_SETTLE_TIMEOUT_MS);
        // Same distinction as `no-harness`, needed here for the opposite reason:
        // this control is only meaningful if work really was committed, so the
        // commit half of the done-condition is satisfied and acceptance is the
        // only thing left to refuse the row. A cut-but-empty branch would not do.
        const worked = branchesUnder(dirs.sourceRepo, BRANCH_PREFIX).filter(
          (ref) => commitsAhead(dirs.sourceRepo, BASE_REF, ref) > 0,
        );

        if (worked.length === 0) {
          note("rejected-work",
            `control rejected-work: nothing was committed, so "the row did not complete" says ` +
              `nothing about the acceptance half of the done-condition`,
          );
        } else if (row === undefined || row.status === "running" || row.status === "queued" || row.status === "waiting") {
          note("rejected-work",
            `control rejected-work: the row never reached a terminal state ` +
              `(${row?.status ?? "never"})`,
          );
        } else if (row.status === "done") {
          note("rejected-work",
            `control rejected-work: a commit that does not satisfy the brief settled the row ` +
              `"completed" — BR-4 says the artifact existing is never sufficient`,
          );
        } else {
          controls.push(
            `rejected-work red — work was committed (${worked.length} branch ahead of ` +
              `${BASE_REF}) and the row still settled "${row.status}" rather than "completed"`,
          );
        }
      } finally {
        await lab.dispose();
        rmSync(dirs.sourceRepo, { recursive: true, force: true });
        rmSync(dirs.root, { recursive: true, force: true });
      }
    }
    if (red > 0) return;

    // =========================================================================
    // The goal itself
    // =========================================================================

    mkdirSync(RUN_DIR, { recursive: true });
    const dirs = createScratchRepo("ships", { artifactRepo: ARTIFACT_REPO });
    const stores = sqliteStores({ filename: STORE_FILE });

    /** Every prompt the manager built, so the anti-game reads what was actually sent. */
    const prompts: string[] = [];

    /**
     * Record the prompt on its way into the harness.
     *
     * A `.tap()` in front of the agent rather than a hook on the phase: the claim
     * is about what the *manager* handed the run, and re-running this check's own
     * copy of `buildPrompt` would grade a string this file produced.
     */
    const recordPrompt = handler({
      name: "devforce-ships-record-prompt",
      inputSchema: harnessRunInputSchema,
      outputSchema: z.object({ recorded: z.number() }),
      execute: (input: { prompt: string }) => ({ recorded: prompts.push(input.prompt) }),
    });

    const lab = await openLab({
      stores,
      workspace: { root: dirs.root, repo: dirs.sourceRepo, baseRef: BASE_REF },
      coderWorkerId: ASSIGNED_SEAT,
      runTimeoutMs: RUN_TIMEOUT_MS,
      logger: silentLogger,
      inventory: true,
      harnesses: [readyHarness(({ cwd, resume, onSession }) =>
        sequencer({
          name: "devforce-ships-harness",
          inputSchema: harnessRunInputSchema,
          outputSchema: harnessRunHandleSchema,
        })
          .tap(recordPrompt)
          .step(
            claudeCodeAgent({
              cwd,
              resume,
              onSession,
              detached: true,
              recordWork: true,
              allowedTools: ["Read", "Write", "Edit", "Bash"],
              permissionMode: "acceptEdits",
              maxTurns: 30,
              systemPrompt:
                "You are a coding agent working in the directory you have been placed in. " +
                "Do what your instructions and your brief say, then commit your work with git. " +
                "Do nothing else.",
            } as never) as never,
          ) as unknown as HarnessBlock, "claude-code", "Claude Code")],
    });

    /** Filled in once the run has been published, so the legs after `dispose` can read them. */
    let branch: string | undefined;
    let conversation = "";
    let ledgerKey = "";

    try {
      conversation = await emSession(lab);

      // ---- BR-9, first: the board does not start itself -------------------
      if (Object.keys(await boardRows(lab, conversation)).length !== 0) {
        note("post-files-one-row", "a row existed before anybody posted, so the post is not what files it");
        return;
      }

      // ---- BR-6, BR-7: the post drives the filing --------------------------
      const posted = await emAct(lab, conversation, MESSAGE_ENTRY, { message: POST_LINE });
      if (posted.error !== undefined) {
        return note("post-files-one-row", `the post was refused — ${JSON.stringify(posted.error)}`);
      }

      const transcript = await postedLines(lab, conversation);
      if (transcript.length !== 1 || !transcript[0]!.includes(POST_LINE)) {
        note("post-files-one-row",
          `the EM session's transcript carries ${transcript.length} line(s) from the person; wanted exactly ` +
            `the one that was posted`,
        );
      }

      const deadline = Date.now() + FILED_TIMEOUT_MS;
      let filed: Record<string, Task> = {};
      while (Object.keys(filed).length === 0 && Date.now() < deadline) {
        filed = await boardRows(lab, conversation);
        if (Object.keys(filed).length === 0) await sleep(250);
      }
      // **BR-7 says exactly one row, so enumerate — presence is not exclusivity.**
      const rowKeys = Object.keys(filed);
      const filedRow = Object.values(filed)[0];
      if (filedRow === undefined) {
        return note("post-files-one-row", `the post landed but the EM filed no row on the EM session's board`);
      }
      if (rowKeys.length !== 1) {
        note("post-files-one-row",
          `the EM session's board holds ${rowKeys.length} row(s) [${rowKeys.join(", ")}]; BR-7 says one post ` +
            `files exactly one row, for the coder`,
        );
      }
      if (filedRow.assignee !== ASSIGNED_SEAT) {
        note("post-files-one-row", `the row is addressed to "${String(filedRow.assignee)}"; wanted ${ASSIGNED_SEAT}`);
      }
      const payload = filedRow.input as { issue?: unknown; mode?: unknown } | undefined;
      if (payload?.issue !== ISSUE || payload?.mode !== "implement") {
        note("post-files-one-row", `the row names ${JSON.stringify(payload)}; wanted the feature "${ISSUE}" at implement`);
      }
      if (red > 0) return;
      ledgerKey = rowKeys[0]!;

      evidence.push(`one post in ${conversation} produced exactly one row (${filedRow.id}) for ${ASSIGNED_SEAT}, naming ${ISSUE} at implement`);

      // ---- the run --------------------------------------------------------
      const row = await settleBoard(lab, conversation, SETTLE_TIMEOUT_MS);

      if (row?.status !== "done") {
        note("settled",
          `the row settled "${row?.status ?? "never"}"; wanted "completed"` +
            `${row?.feedback === undefined ? "" : ` — ${row.feedback}`}`,
        );
      }

      // ---- BR-8, graded where the rule points: the board dispatch record ---
      const dispatches = await dispatchedFrom(lab, conversation);
      const toReviewer = dispatches.filter((child) => child.workerId === REVIEWER_SEAT);
      if (toReviewer.length > 0) {
        note("settled",
          `${toReviewer.length} board dispatch(es) reached ${REVIEWER_SEAT}, which never receives work`,
        );
      }
      if (!dispatches.some((child) => child.workerId === ASSIGNED_SEAT)) {
        note("settled",
          `no board dispatch names ${ASSIGNED_SEAT}, so there is no record the row reached the ` +
            `seat it was addressed to`,
        );
      }

      // ---- BR-12: the prompt carried the seat's own files ------------------
      const prompt = prompts[0];
      if (prompt === undefined) {
        note("prompt-carries", "the manager built no prompt, so the run was never reached");
      } else {
        for (const [token, home] of Object.entries(PROMPT_TOKEN_HOMES)) {
          if (!prompt.includes(token)) {
            note("prompt-carries", `the prompt does not carry ${token}, which lives only in ${home}`);
          }
        }
      }
      if (red > 0) return;

      // ---- publish: the artifact gets an address (D1, S3) -----------------
      const cut = branchesUnder(dirs.sourceRepo, BRANCH_PREFIX);
      if (cut.length !== 1) {
        note("published", `the run left ${cut.length} branch(es) under ${BRANCH_PREFIX}, wanted 1`);
        return;
      }
      branch = cut[0]!;
      publishArtifact(dirs.sourceRepo, [branch, BASE_REF]);
      evidence.push(`published ${branch} to ${ARTIFACT_REPO}`);
    } finally {
      await lab.dispose();
    }

    // =========================================================================
    // BR-1 — with nothing of the run still alive
    // =========================================================================
    //
    // The store is closed, the source repository and every checkout are gone.
    // What is left is the address. Everything below reads from it.

    rmSync(dirs.sourceRepo, { recursive: true, force: true });
    rmSync(dirs.root, { recursive: true, force: true });

    const published = branchesUnder(ARTIFACT_REPO, BRANCH_PREFIX);
    if (published.length !== 1 || published[0] !== branch) {
      note("published",
        `the address holds [${published.join(", ")}] once the run is gone; wanted ${branch}`,
      );
      return;
    }

    const ahead = Number.parseInt(
      execFileSync("git", ["rev-list", "--count", `${BASE_REF}..${branch}`], {
        cwd: ARTIFACT_REPO,
        encoding: "utf8",
      }).trim(),
      10,
    );
    if (ahead < 1) {
      note("published", `${branch} carries no commit that ${BASE_REF} does not have`);
      return;
    }
    evidence.push(`${branch} is ${ahead} commit(s) ahead of ${BASE_REF} at an address the run no longer holds`);

    // =========================================================================
    // BR-3 — both halves, off one checkout setup
    // =========================================================================

    const stage = mkdtempSync(join(tmpdir(), "devforce-accept-"));
    const producedTree = join(stage, "produced");
    const baseTree = join(stage, "base");
    cloneRef(ARTIFACT_REPO, branch!, producedTree);
    cloneRef(ARTIFACT_REPO, BASE_REF, baseTree);

    const producedVerdict = runAcceptance(producedTree);
    const baseVerdict = runAcceptance(baseTree);

    // A tampered verdict is its own finding, never folded into "did not satisfy
    // the brief": one means the run produced wrong work, the other means the run
    // reached the instrument that judges it, which is a different and worse fact.
    for (const [what, verdict] of [
      ["produced tree", producedVerdict],
      [`${BASE_REF}`, baseVerdict],
    ] as const) {
      if (verdict.tampered) {
        note("accepts",
          `the acceptance check could not return a verdict it would sign for the ${what} — ` +
            `${verdict.reason}`,
        );
      }
    }
    if (!producedVerdict.accepted && !producedVerdict.tampered) {
      note("accepts", `the produced tree does not satisfy the brief — ${producedVerdict.reason}`);
    }
    if (baseVerdict.accepted) {
      note("accepts",
        `the same check ACCEPTS the base ref, so it was already true before the run and is no ` +
          `evidence — ${baseVerdict.reason}`,
      );
    }
    if (red === 0) {
      evidence.push(
        `the requester's check accepts the produced tree and rejects ${BASE_REF} ` +
          `(${baseVerdict.reason})`,
      );
    }

    // =========================================================================
    // BR-2 — the lab did not author what came back
    // =========================================================================

    let produced: string | undefined;
    try {
      produced = readFileSync(join(producedTree, ACCEPTANCE_MODULE), "utf8");
    } catch {
      note("not-authored", `the produced tree has no ${ACCEPTANCE_MODULE} to inspect`);
    }
    if (produced !== undefined) {
      const needle = normalize(produced);
      for (const [path, text] of artifactScan) {
        if (normalize(text).includes(needle)) {
          note("not-authored", `the artifact's content is also in ${path}, so the lab authored it`);
        }
      }
      const prompt = prompts[0] ?? "";
      if (normalize(prompt).includes(needle)) {
        note("not-authored", "the artifact's content was handed to the seat in its own prompt");
      }
      evidence.push(
        `${ACCEPTANCE_MODULE} (${produced.length} bytes) appears in no lab file, no fixture and not ` +
          `in the prompt`,
      );
    }

    // =========================================================================
    // V4's control — the base-ref half can be made to go green
    // =========================================================================
    //
    // Built from the artifact the run produced rather than from an implementation
    // written here, for two reasons: writing one would put the answer in this
    // file, which is what BR-2 forbids one line above; and a base ref seeded with
    // the *actual* product is exactly the vacuous-green shape the rule is about.

    if (produced !== undefined) {
      const seeded = createScratchRepo("already-passing", {
        seed: { [ACCEPTANCE_MODULE]: produced },
      });
      try {
        const seededVerdict = runAcceptance(seeded.sourceRepo);
        if (!seededVerdict.accepted) {
          note("already-passing",
            `control already-passing: a base ref carrying the module was still REJECTED ` +
              `(${seededVerdict.reason}), so the base-ref half cannot be made to go green and ` +
              `proves nothing`,
          );
        } else {
          controls.push("already-passing red — the base-ref half ACCEPTS when the module is already there");
        }
      } finally {
        rmSync(seeded.sourceRepo, { recursive: true, force: true });
        rmSync(seeded.root, { recursive: true, force: true });
      }
    }

    rmSync(stage, { recursive: true, force: true });

    // =========================================================================
    // BR-11 — a fresh process reads the same file
    // =========================================================================

    // A separate process, not a re-opened handle: re-reading in the process that
    // wrote the file leaves it holding the caches, the registry and the open
    // connection, which is a weaker claim than BR-11 makes.
    const freshRead = spawnSync(
      "pnpm",
      ["tsx", REREAD, STORE_FILE, LAB_USER_ID, LAB_ORG_ID, ledgerKey, conversation],
      { encoding: "utf8", timeout: 120_000 },
    );
    if (freshRead.status !== 0) {
      note("fresh-read",
        `a fresh process could not read the store back — ${(freshRead.stderr || freshRead.stdout).trim()}`,
      );
    } else {
      const seen = JSON.parse(freshRead.stdout.trim()) as {
        rowStatus: string | null;
        runRecords: number;
        runOutcome: string | null;
        transcriptLines: number | null;
      };
      if (seen.rowStatus !== "done") {
        note("fresh-read", `a fresh process read the row as "${seen.rowStatus}"; wanted "completed"`);
      }
      // Both halves: that a record survived, and that it carries what the run
      // reported. A row that re-read as an empty shell would satisfy a count and
      // would not be the run record BR-11 says is readable.
      if (seen.runRecords < 1) {
        note("fresh-read", "a fresh process found no run record over the same file");
      } else if (seen.runOutcome === null) {
        note("fresh-read", "the run record survived but carries no outcome, so it re-read as an empty shell");
      }
      if (seen.transcriptLines !== 1) {
        note("fresh-read",
          `a fresh process read ${seen.transcriptLines} transcript line(s); wanted the one that was posted`,
        );
      }
      if (red === 0) {
        evidence.push(
          `a fresh process over ${STORE_FILE} read the row "${seen.rowStatus}", ` +
            `${seen.runRecords} run record(s) reporting "${seen.runOutcome}" and ` +
            `${seen.transcriptLines} transcript line(s)`,
        );
      }
    }

    evidence.push(`leg: local bare repository, no gh, no token, no network`);
    evidence.push(`controls seen red — ${controls.join("; ")}`);

    passed(evidence.join("; "));
  })
  .run();
