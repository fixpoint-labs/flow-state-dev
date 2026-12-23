/**
 * Goal check, FIX-2382: in the Teammates lab, a person steers, cancels and
 * re-runs a coding task from its popup, by clicks, with no model turn in
 * between, and each outcome is read back from the board and the run. See
 * goal.md for the contract.
 *
 * `fsdev dev --app <pages>` on a fresh store over a git checkout, the coding
 * workers on the lab's scripted harness (`GOAL_HARNESS=stub`), and the pages
 * built from a scratch copy of the lab's source (a control's patch lands only
 * in that copy, and is printed). Lead answers on the lab's own model
 * when a task's notice wakes it; nothing in the legs waits on what it says.
 *
 * One check, tagged `steer`, `cancel`, `re-run`, `re-run-again`, `result` and
 * `cos-files-nothing`.
 *
 * Run:      PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/teammates-lab/stops-and-re-runs-a-task-from-its-popup/run.mts
 * Controls: GOAL_CONTROL=wrong-board | other-session, same command (goal.md → Controls; `--list`).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { ClientHttpError, createClient } from "@flow-state-dev/client";
import { STEER_POLL_MS } from "@flow-state-dev/harness-manager";
import { createInboxClient, inboxItems, taskActionName, taskListViewRef, type InboxHold, type InboxTaskInput } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient, TASK_RESULT_DATA_TYPE, WORKER_ID_STATE_KEY, workerSessionsViewRef } from "@flow-state-dev/workforce/browser";
import { goalTmpDir, loadFixture, REPO_ROOT, repoPath, stopProcessGroup } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { itemsOf, sleep, startTeammates, type Fsd } from "../lab.mts";

const fixture = loadFixture<{
  filer: string;
  coder: string;
  rerunOn: { harness: string; label: string };
  task: { title: string; goal: string; context: string };
}>(import.meta.url);

const USER = "u_goal";
const LAB = repoPath("labs", "teammates");
/** The conversation board's actions and read, as the lab names them. */
const BOARD = "tasks";
const CREATE_TASK = taskActionName("createTask", BOARD);
const GET_TASK = taskActionName("getTask", BOARD);
const UPDATE_TASK = taskActionName("updateTask", BOARD);
/** Each of the scripted run's five steps: long enough to steer and cancel mid-run. */
const STEP_MS = 6_000;
/** A run that loses its row stops within one steer poll; the slack covers the request's own end and our read. */
const STOP_BOUND_MS = STEER_POLL_MS + 5_000;
const say = (s: string) => console.error(`[tm-task-buttons ${new Date().toISOString().slice(11, 19)}] ${s}`);

type Patch = { file: string; from: string; to: string; why: string };
const CONTROLS: Record<string, Patch[]> = {
  "wrong-board": [
    {
      file: "src/app/tasks.ts",
      from: "inbox.board({ flowId: await flowOf(), sessionId, board: TASK_BOARD });",
      to: 'inbox.board({ flowId: await flowOf(), sessionId, board: "plan" });',
      why: 'the task\'s action row is bound to board "plan", not the conversation\'s "tasks"',
    },
  ],
  "other-session": [
    {
      file: "src/app/tasks.ts",
      from: 'import { useEffect, useMemo, useState } from "react";',
      to: 'import { viewRef } from "@flow-state-dev/client";\nimport { useEffect, useMemo, useState } from "react";',
      why: "the worker sessions view's ref, for the patch below",
    },
    {
      file: "src/app/tasks.ts",
      from: "return actions.refile(brief, rerunOverrides(task, brief.context));",
      to:
        // FIX-2725: Lead's other conversation, from the roster flow's worker sessions view.
        `const other = ((await client.view(viewRef("workforce-roster", "workerSessions"), { worker: ${JSON.stringify(fixture.filer)} })).value as Array<{ id: string; isDefault: boolean }>).find((s) => !s.isDefault)!; ` +
        "return inbox.board({ flowId: await flowOf(), sessionId: other.id, board: TASK_BOARD }).refile(brief, rerunOverrides(task, brief.context));",
      why: "Re-run is bound to a second conversation with Lead, not the one that filed the task",
    },
  ],
};

/**
 * The lab's pages, built from a scratch copy of its source with `control`'s
 * patches applied (Tailwind reads class names off the files on disk, so a patch lands
 * in a copy, never the checkout).
 */
function buildPages(scratch: string, control: string): string {
  const patches = CONTROLS[control] ?? [];
  const root = join(scratch, "source");
  cpSync(LAB, root, { recursive: true, filter: (src) => !/[/\\](node_modules|dist-client|\.flow-state)$/.test(src) });
  symlinkSync(join(LAB, "node_modules"), join(root, "node_modules"));
  const tsconfig = join(root, "tsconfig.json");
  writeFileSync(tsconfig, readFileSync(tsconfig, "utf8").replace('"../../tsconfig.base.json"', JSON.stringify(join(REPO_ROOT, "tsconfig.base.json"))));
  // The build config reads its build-inputs plugin, and the repository it records, from two folders up: the checkout's.
  const viteConfig = join(root, "vite.config.ts");
  writeFileSync(
    viteConfig,
    readFileSync(viteConfig, "utf8")
      .replace('"../../scripts/build-inputs.mjs"', JSON.stringify(join(REPO_ROOT, "scripts/build-inputs.mjs")))
      .replace('fileURLToPath(new URL("../..", import.meta.url))', JSON.stringify(REPO_ROOT)),
  );
  for (const patch of patches) {
    const path = join(root, patch.file);
    const before = readFileSync(path, "utf8");
    const after = before.replace(patch.from, patch.to);
    if (after === before) throw new Error(`setup: ${patch.why}, but ${patch.file} has nothing to patch (looked for ${patch.from})`);
    writeFileSync(path, after);
    say(`control ${control}: ${patch.file}: ${patch.why}\n    - ${patch.from}\n    + ${patch.to}`);
  }
  const pages = join(scratch, "pages");
  const built = spawnSync(join(LAB, "node_modules", ".bin", "vite"), ["build", "--config", join(root, "vite.config.ts"), "--outDir", pages, "--emptyOutDir", "--logLevel", "error"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, NODE_ENV: "production" },
  });
  if (built.status !== 0) throw new Error(`setup: vite build failed: ${(built.stderr || built.stdout).slice(-1500)}`);
  return pages;
}

type Row = InboxTaskInput & { goal: string; title?: string; assignee?: string; attempts?: number; error?: string };
/** A row as `getTask` answers it: its brief and its steers too. */
type WholeRow = { status?: string; goal?: string; title?: string; context?: string; assignee?: string; attempts?: number; error?: string; steers?: { message: string }[]; input?: { harness?: string } };
type Board = { flow: string; sessionId: string };

/** A board's rows, as its task-list view answers: stores nothing, touches no row. */
async function rowsOf(fsd: Fsd, board: Board): Promise<Row[]> {
  try {
    return (await fsd.view(taskListViewRef(board.flow, BOARD), {}, { sessionId: board.sessionId })).value as Row[];
  } catch (error) {
    // A conversation nothing was ever filed on has no board yet: it holds no rows.
    if (error instanceof ClientHttpError && error.status === 422) return [];
    throw error;
  }
}

/** One board action on `board`, and its output. */
async function act(fsd: Fsd, board: Board, action: string, input: unknown): Promise<any> {
  const sent = await fsd.flow(board.flow).send(action, input, { sessionId: board.sessionId });
  await sent.wait({ timeoutMs: 60_000 });
  const requests = await fsd.sessions.requests(board.sessionId, { limit: 100, includeResultOutput: true });
  return requests.find((request) => request.id === sent.id)?.result?.output;
}

/** One whole row, with its steers and context, through the board's `getTask`. */
async function wholeRow(fsd: Fsd, board: Board, id: string): Promise<WholeRow | undefined> {
  const output = await act(fsd, board, GET_TASK, { id });
  return output?.ok === true ? (output.task ?? output) : undefined;
}

/** Poll `read` until `done` holds of it, or `ms` pass; the last value read, and whether it held. */
async function until<T>(read: () => Promise<T>, done: (value: T) => boolean, ms: number, every = 1_000): Promise<{ value: T; held: boolean }> {
  let value = await read();
  for (const end = Date.now() + ms; !done(value) && Date.now() < end; ) {
    await sleep(every);
    value = await read();
  }
  return { value, held: done(value) };
}

/** The steps a run said in its session so far. */
async function stepsOf(fsd: Fsd, runSession: string): Promise<number> {
  return (await itemsOf(fsd, runSession)).filter((item) => item.type === "message" && item.role === "assistant").length;
}

const inProgress = async (fsd: Fsd, sessionId: string) =>
  (await fsd.sessions.requests(sessionId, { limit: 50 })).filter((r) => r.status === "in_progress");

/** A press's last outcome or refusal, once it has ended: in the action row, or in the popup part `where` names. */
async function pressed(page: Page, where = '[data-testid="task-action-row"]'): Promise<{ outcome?: string; refusal?: string }> {
  await page.waitForFunction(
    (at) => {
      const row = document.querySelector(`[role="dialog"] ${at}`);
      return row !== null && row.getAttribute("aria-busy") !== "true" && row.querySelector('[data-testid="task-action-outcome"], [data-testid="task-action-refusal"]') !== null;
    },
    where,
    { timeout: 90_000 },
  );
  const text = (id: string) => page.locator(`[role="dialog"] [data-testid="${id}"]`).textContent({ timeout: 1_000 }).catch(() => undefined);
  const [outcome, refusal] = [await text("task-action-outcome"), await text("task-action-refusal")];
  return { ...(outcome == null ? {} : { outcome }), ...(refusal == null ? {} : { refusal }) };
}

/** Click `selector` in the open popup once it shows, or say it never did. */
async function click(page: Page, selector: string, ms = 20_000): Promise<boolean> {
  const target = page.locator(`[role="dialog"] ${selector}`).first();
  try {
    await target.waitFor({ state: "visible", timeout: ms });
    await target.click({ timeout: 5_000 });
    return true;
  } catch {
    return false;
  }
}

/** The row's open review, as the Inbox reads it: where its answer goes. */
async function reviewHold(fsd: Fsd, board: Board, row: Row): Promise<InboxHold | undefined> {
  const runFlow = row.run == null ? null : await fsd.sessions.get(row.run.sessionId).then((d) => d.flowId ?? d.flowKind ?? null);
  const [item] = inboxItems({
    rows: [{ ...row, board: board.sessionId, holder: { sessionId: board.sessionId, action: UPDATE_TASK } }],
    suspensions: [],
    flowOf: (id) => (id === board.sessionId ? board.flow : runFlow),
  });
  return item?.holds.find((h) => h.ask.kind === "review");
}

await goal("teammates-lab › a person stops and re-runs a task from its popup", { model: "scripted harness; Lead on the lab's default", issue: "FIX-2382", needs: ["AI_GATEWAY_API_KEY"] })
  // Every action goes to a board the task isn't on: nothing steers, cancels or re-runs.
  .control("wrong-board", { mustFail: ["steer", "cancel", "re-run", "re-run-again", "result", "cos-files-nothing"] })
  // Re-run files on Lead's second conversation: its notice lands there, and its pick is that conversation's.
  .control("other-session", { mustFail: ["result", "cos-files-nothing", "re-run"] })
  .it("steer, cancel and re-run from the popup each land on the board and the run, with no model turn between", async ({ control, fail, over, evidence, defer }) => {
    const scratch = goalTmpDir(`tm-task-buttons${control === "" ? "" : `-${control}`}`);
    const pages = buildPages(scratch, control);
    // A checkout with one commit, so a run has a HEAD to cut its branch from, that ignores `.flow-state/data/`.
    const workdir = join(scratch, "workdir");
    mkdirSync(workdir, { recursive: true });
    writeFileSync(join(workdir, "README.md"), "# Team\n");
    writeFileSync(join(workdir, ".gitignore"), ".flow-state/data/\n");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd: workdir });
    git("init", "-q", "-b", "main");
    git("add", ".");
    git("commit", "-q", "-m", "Start the README");

    const lab = await startTeammates(scratch, USER, { GOAL_HARNESS: "stub", GOAL_HARNESS_STEP_MS: String(STEP_MS) }, workdir, pages);
    defer(() => stopProcessGroup(lab.child, "SIGKILL"));
    const browser = await launchChromium();
    defer(() => browser.close().catch(() => {}));
    const fsd: Fsd = createClient({ userId: USER, baseUrl: lab.origin });
    const workforce = createWorkforceClient(fsd);
    const boardOf = async (worker: string): Promise<Board> => {
      const session = await workforce.ensureWorkerSession({ worker });
      return { flow: session.flowId ?? session.flowKind, sessionId: session.id };
    };
    const cos = await boardOf(fixture.filer);
    // A second conversation with Lead, which files too: where a control's re-run is sent.
    // Opened in every run, so the boards read are the same with or without a control.
    const second = await fsd.flow(cos.flow).createSession({ title: "Another conversation", state: { [WORKER_ID_STATE_KEY]: fixture.filer } });
    const other: Board = { flow: cos.flow, sessionId: second.id };
    // FIX-2725: read through the roster flow's worker sessions view, which reads `isDefault`.
    if ((await fsd.view(workerSessionsViewRef(), { worker: fixture.filer })).value.filter((s) => !s.isDefault).map((s) => s.id).join() !== second.id) {
      throw new Error("setup: the second conversation with Lead isn't listed as its one other session");
    }
    const everyRow = async () => [...(await rowsOf(fsd, cos)).map((row) => ({ row, board: cos })), ...(await rowsOf(fsd, other)).map((row) => ({ row, board: other }))];

    // The coding task, filed as a screen files one, on Lead's board.
    const filed = await act(fsd, cos, CREATE_TASK, { assignee: fixture.coder, ...fixture.task });
    const taskId: string | undefined = filed?.taskId;
    if (taskId === undefined) throw new Error(`setup: ${CREATE_TASK} filed nothing: ${JSON.stringify(filed)}`);
    // Steer and cancel only once the run is read as running: never on a timer.
    const running = await until(
      async () => {
        const row = (await rowsOf(fsd, cos)).find((r) => r.id === taskId);
        const runSession = (row?.status === "running" || row?.status === "waiting") ? row.run?.sessionId : undefined;
        return { row, runSession, live: runSession == null ? [] : await inProgress(fsd, runSession) };
      },
      (read) => read.live.length > 0,
      120_000,
    );
    if (!running.held) throw new Error(`setup: the coding run never read as running: ${JSON.stringify(running.value.row)}`);
    const runSession = running.value.runSession!;
    say(`task ${taskId} running in ${runSession}`);

    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    page.setDefaultTimeout(30_000);
    await page.goto(lab.origin);
    await page.locator(`nav[aria-label="Workers"] button[data-worker="Chief of Staff"]`).click();
    const panel = page.locator(`aside[aria-label="Chief of Staff's panel"]`);
    await panel.locator(`button[aria-label^="Coding task: ${fixture.task.title}, on Cursor"]`).click();
    await page.locator('[role="dialog"] [data-testid="task-action-row"]').waitFor();

    // ---- steer: the words reach the row -------------------------------------------------
    const words = `Say it opens at nine sharp (${Date.now() % 100_000}).`;
    await page.locator('[role="dialog"] [data-testid="task-action-steer-input"]').fill(words);
    await page.locator('[role="dialog"] [data-testid="task-action-steer"]').click();
    const steered = await pressed(page, '[aria-label="Steer"]');
    const steers = await until(
      async () => (await wholeRow(fsd, cos, taskId))?.steers ?? [],
      (list) => list.some((s) => s.message === words),
      10_000,
    );
    if (!steers.held) fail("steer", `the row's steers don't hold the words (${JSON.stringify(steers.value.map((s) => s.message))}); the page said ${JSON.stringify(steered)}`);

    // ---- cancel: the row ends cancelled, and its run stops within one steer poll --------------
    const stepsBefore = await stepsOf(fsd, runSession);
    let cancelled = false;
    if (!(await click(page, '[data-testid="task-action-cancel"]')) || !(await click(page, '[data-testid="task-action-confirm-yes"]'))) {
      fail("cancel", "the popup offered no Cancel and Yes");
    } else {
      const pressedAt = Date.now();
      const answer = await pressed(page);
      const row = await until(async () => (await rowsOf(fsd, cos)).find((r) => r.id === taskId), (r) => r?.status === "cancelled", 10_000);
      cancelled = row.held;
      if (!row.held) fail("cancel", `the row reads ${row.value?.status}, not cancelled; the page said ${JSON.stringify(answer)}`);
      // The bound runs from the press, not from the row's read above.
      const stopped = await until(() => inProgress(fsd, runSession), (live) => live.length === 0, Math.max(0, STOP_BOUND_MS - (Date.now() - pressedAt)), 250);
      const tookMs = Date.now() - pressedAt;
      if (!stopped.held || tookMs > STOP_BOUND_MS) fail("cancel", `the run's request ${stopped.held ? "left in_progress only" : "is still in_progress"} ${tookMs} ms after the press (bound ${STOP_BOUND_MS} ms)`);
      else {
        const stepsAtStop = await stepsOf(fsd, runSession);
        await sleep(STEP_MS * 2);
        const stepsLater = await stepsOf(fsd, runSession);
        if (stepsLater !== stepsAtStop) fail("cancel", `the run said ${stepsLater - stepsAtStop} more step(s) after its request ended`);
        say(`cancel: run stopped ${tookMs} ms after the press, ${stepsAtStop - stepsBefore} step(s) said meanwhile, none after`);
      }
    }

    // ---- re-run on another harness: one new row for the same worker, filled with that harness, the old brief and a line naming it --
    const before = await wholeRow(fsd, cos, taskId);
    const idsBefore = new Set((await everyRow()).map(({ row }) => row.id));
    const rerunButton = `[data-testid="task-action-rerun"][data-label="${fixture.rerunOn.label}"]`;
    let rerun: { row: Row; board: Board } | undefined;
    if (!(await click(page, rerunButton))) {
      fail("re-run", `the popup offered no "Re-run on ${fixture.rerunOn.label}" (the task reads ${cancelled ? "cancelled" : "not cancelled"})`);
    } else {
      const answer = await pressed(page);
      const added = await until(async () => (await everyRow()).filter(({ row }) => !idsBefore.has(row.id)), (rows) => rows.length > 0, 10_000);
      const onWorker = added.value.filter(({ row }) => row.assignee === fixture.coder);
      if (added.value.length !== 1 || onWorker.length !== 1) {
        fail("re-run", `${added.value.length} new row(s), ${onWorker.length} for ${fixture.coder}, not exactly one; the page said ${JSON.stringify(answer)}`);
      }
      rerun = onWorker[0];
      if (rerun !== undefined) {
        const whole = await wholeRow(fsd, rerun.board, rerun.row.id);
        const context = whole?.context ?? "";
        const head = `${fixture.task.context}\n\n`;
        if (!context.startsWith(head) || !context.slice(head.length).includes(`"${fixture.task.title}"`)) {
          fail("re-run", `its context is ${JSON.stringify(context)}, not the old context plus a line naming "${fixture.task.title}"`);
        }
        if (whole?.goal !== fixture.task.goal) fail("re-run", `its goal is ${JSON.stringify(whole?.goal)}, not the old task's`);
        // The harness is the server's fill from the conversation's pick, which the press moved: read on the stored row, and on the conversation.
        if (whole?.input?.harness !== fixture.rerunOn.harness) fail("re-run", `the new task's stored harness is ${JSON.stringify(whole?.input?.harness)}, not ${fixture.rerunOn.harness}`);
        const picked = ((await fsd.sessions.get(cos.sessionId)) as { state?: { codeWith?: { harness?: string } } }).state?.codeWith?.harness;
        if (picked !== fixture.rerunOn.harness) fail("re-run", `the conversation's Code with reads ${JSON.stringify(picked)}, not ${fixture.rerunOn.harness}`);
      }
      const after = await wholeRow(fsd, cos, taskId);
      const kept = (r: WholeRow | undefined) => JSON.stringify([r?.status, r?.goal, r?.title, r?.context, r?.assignee, r?.attempts, r?.steers?.length, r?.error]);
      if (kept(after) !== kept(before)) fail("re-run", `the old row changed: ${kept(before)} → ${kept(after)}`);
    }

    // ---- re-run on the same harness again: the board's own refusal, no row added ----------------
    const idsBeforeAgain = (await everyRow()).length;
    if (!(await click(page, rerunButton, 5_000))) {
      fail("re-run-again", `the popup offered no "Re-run on ${fixture.rerunOn.label}" to press again`);
    } else {
      const answer = await pressed(page);
      if (!/^already_open: /.test(answer.refusal ?? "")) fail("re-run-again", `the page shows ${JSON.stringify(answer)}, not the board's already_open words`);
      await sleep(3_000);
      const idsAfterAgain = (await everyRow()).length;
      if (idsAfterAgain !== idsBeforeAgain) fail("re-run-again", `the boards went from ${idsBeforeAgain} to ${idsAfterAgain} rows`);
    }

    // ---- the re-run's result reaches Lead's conversation ----------------------------------
    // The scripted run commits, so its task waits for a review: accepted here, as the popup's Accept would.
    if (rerun === undefined) {
      fail("result", "no re-run was filed, so no result can reach Lead");
    } else {
      const { board } = rerun;
      const held = await until(async () => (await rowsOf(fsd, board)).find((r) => r.id === rerun!.row.id), (r) => r !== undefined && (r.holds ?? []).some((h) => h.ask.kind === "review"), 300_000, 3_000);
      const hold = held.held ? await reviewHold(fsd, board, held.value!) : undefined;
      if (hold === undefined) fail("result", `the re-run never waited for its review (it reads ${held.value?.status}${held.value?.error ? `: ${held.value.error}` : ""})`);
      else {
        await createInboxClient(fsd).answerOne(hold, { value: { verdict: "accepted" } });
        const done = await until(async () => (await rowsOf(fsd, board)).find((r) => r.id === rerun!.row.id), (r) => r?.status === "done", 120_000, 2_000);
        if (!done.held) fail("result", `the re-run reads ${done.value?.status} after its review was accepted, not completed`);
        const notice = await until(
          // The ending's line a client reads: the board's message saying it is the model's only.
          async () => (await itemsOf(fsd, cos.sessionId)).filter((item) => item.type === "data" && (item as { dataType?: string }).dataType === TASK_RESULT_DATA_TYPE && (item as { value?: { taskId?: string } }).value?.taskId === rerun!.row.id),
          (found) => found.length > 0,
          90_000,
          2_000,
        );
        if (!notice.held) fail("result", `Lead's conversation holds no result line for the re-run's ending (${rerun.row.id}, filed on ${board.sessionId === cos.sessionId ? "its board" : "another conversation's board"})`);
      }
    }

    // ---- Lead files nothing of its own beside the pressed re-run --------------------------
    // Its woken turns (the cancel's notice, the re-run's) end first; then its board holds the old task and the re-run, and nothing else.
    await until(() => inProgress(fsd, cos.sessionId), (live) => live.length === 0, 240_000, 3_000);
    await sleep(5_000);
    await until(() => inProgress(fsd, cos.sessionId), (live) => live.length === 0, 120_000, 3_000);
    const cosRows = over("Lead's board rows", await rowsOf(fsd, cos));
    const expected = [taskId, ...(rerun?.board === cos ? [rerun.row.id] : [])];
    const extra = cosRows.filter((r) => !expected.includes(r.id));
    if (extra.length > 0) fail("cos-files-nothing", `Lead's board holds ${extra.length} row(s) beside the old task and the re-run: ${extra.map((r) => `${r.title ?? r.goal} → ${r.assignee}`).join("; ")}`);
    if (!cosRows.some((r) => r.id === rerun?.row.id)) fail("cos-files-nothing", "Lead's board doesn't hold the pressed re-run");

    evidence(`steered, cancelled and re-ran ${taskId} from its popup; re-run ${rerun?.row.id} on ${fixture.rerunOn.harness}, refused again as already_open, its result noticed in Lead's conversation; the board holds ${cosRows.length} rows`);
  })
  .run();
