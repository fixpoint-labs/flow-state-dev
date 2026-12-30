/**
 * The goal check the Workstation runs for a task's time and stall signal (the
 * registry's `task-signals`): a person tells a task that is working from one
 * whose run has stopped, and sees how long each running task has worked on
 * this attempt, from the page alone. Each lab's `run.mts` hands this module
 * how to serve it, open its page, file on its board and read a row's words;
 * the legs, the controls and the grading are one copy here.
 *
 * Every coding task runs on harness-manager's scripted coder with a pause of
 * {@link STEP_MS} before each step, so a run sits in one step for four
 * minutes. No model is called: the server gets no model credential.
 *
 * - **clock**: a task is cancelled after its first attempt has run a while,
 *   then retried. Its row reads `working · …` within {@link CLOCK_SLACK_MS} of
 *   now − the retried run's `run.startedAt` (as `listTasks` reads it), and the
 *   clock moves on.
 * - **alive**: a run in one four-minute step, whose lease its request keeps
 *   renewing, reads `working` on every read of the page for those four
 *   minutes, and never `quiet`.
 * - **quiet**: the host is killed mid-run (SIGKILL to its process group),
 *   kept down {@link DOWN_MS}, and served again on the same store and port,
 *   so the page left open reads it again as a person's would; a page whose
 *   feed gave up on the server while it was down is reloaded once. The server
 *   comes back with the board's take-back held about {@link RECLAIM_HOLD_MS},
 *   not at once. Before it does (the row's `attempts` changes, or its lease is
 *   no longer lapsed), the row reads `quiet for` at least four minutes. A
 *   read of a row the page marks stale says nothing of the run and isn't
 *   counted; a row taken back before the page showed it fresh is CAN'T TELL,
 *   not PASS.
 *
 * Controls (`GOAL_CONTROL=<name>`), planted in the lab's copy of `taskSignal`
 * for the run and put back; each re-runs only the leg it must fail:
 *   - `task-clock`: the clock reads the task's own `startedAt` (the first
 *     attempt's start, absent from rows until FIX-2395). Must FAIL `clock:attempt`.
 *   - `quiet-from-age`: quiet once `updatedAt` is 10 s old. Must FAIL `alive:quiet`.
 *   - `never-quiet`: quiet is never shown. Must FAIL `quiet:quiet`.
 *
 * Built on the goal DSL: each lab's `run.mts` declares its goal and hands it
 * here with the lab; this module adds the controls, the setup (build, serve,
 * open the page) and the legs `clock`, `alive` and `quiet`, and runs it.
 */
import type { ChildProcess } from "node:child_process";
import type { Page } from "playwright";
import { leaseLapsed } from "@flow-state-dev/orchestration/tasks";
import { createSQLiteStores } from "@flow-state-dev/store-sqlite/host";
import { plant, type Plant } from "./plant.mts";
import { crashAndRestart, stopProcessGroup } from "./server.mts";
import { goalTmpDir } from "./paths.mts";
import { launchChromium } from "./playwright.mts";
import { sleep } from "./time.mts";
import type { goal } from "./goal.mts";
import { errorText } from "@flow-state-dev/core/helpers";

/** The pause before each of the scripted coder's steps: one step is the four minutes the alive leg watches. */
export const STEP_MS = 240_000;
/** How long the quiet leg keeps the host down. */
const DOWN_MS = 240_000;
/**
 * How long the restarted server leaves a dead run's row before the board takes
 * it back. Two things on a restarted server wake the board for a lapsed row at
 * once, and each is pushed out by about this much, so the page left open has a
 * minute, not a second, to read the row:
 * - the board's wake, due when the lease lapsed, which the server fires as it
 *   starts: the quiet leg moves every wake in the store to the restart plus
 *   this, through the store's own `wakes.move`, while the host is down;
 * - the killed request, which the server's first sweep takes as interrupted
 *   and whose session's wakes it brings forward: the server is served with a
 *   stale threshold of {@link STALE_THRESHOLD_MS}.
 * Neither touches the row or its lease, which quiet reads.
 */
const RECLAIM_HOLD_MS = 60_000;
/** How long a request's heartbeat may be silent before the server takes it as interrupted: the time the host is down, plus the hold. */
export const STALE_THRESHOLD_MS = DOWN_MS + RECLAIM_HOLD_MS;
/** How far the page's clock may be from now − the run's start. */
const CLOCK_SLACK_MS = 5_000;
/** How long the page has to show what the board's row reads. */
const PAGE_BOUND_MS = 20_000;
/** How long a filed or retried task has to start running. */
const START_BOUND_MS = 120_000;
/** How long the first attempt runs before it is cancelled, so the task's first start is well before the retry's. */
const FIRST_ATTEMPT_MS = 30_000;

/** One lab's board, through the public client, and its page's reading of a row. */
export interface LabBoard {
  /** The board's rows, as its `listTasks` action answers. */
  rows(): Promise<any[]>;
  /** File a coding task on the board, as the lab's screen or main worker files one; its id. */
  file(title: string, goal: string): Promise<string>;
  /** One board action (`updateTask`, `retryTask`), and its output. */
  act(tool: "updateTask" | "retryTask", input: Record<string, unknown>): Promise<unknown>;
  /** The words the page shows on the row titled `title`, or undefined when it shows no such row. */
  words(title: string): Promise<string | undefined>;
  /** Whether the page marks the row titled `title` stale (its feed lost the server): its words then say nothing of the run. */
  stale(title: string): Promise<boolean>;
}

/** What a lab hands this module. */
export interface SignalsLab {
  /** The lab's name, for notes and the scratch folder. */
  name: string;
  /** The lab's copy of the registry's `task-signals`: every control is planted here, but `task-clock` where `clock` names another place. */
  itemFile: string;
  /** Where `task-clock` is planted when the lab's row draws a clock of its own rather than the item's. */
  clock?: Plant;
  /** Build the lab's pages from its source as it stands. */
  build(): void;
  /**
   * Serve the lab on the store under `data` (kept across a restart), every coding task on the
   * scripted coder; on `port` when given (a restart serves where the open page looks).
   */
  serve(data: string, port?: number): Promise<{ origin: string; child: ChildProcess }>;
  /** The SQLite file the server under `data` keeps its store in. */
  store(data: string): string;
  /** Open the page where the board's rows show, on `origin`. */
  open(page: Page, origin: string): Promise<LabBoard>;
}

/** The model credentials the server is kept from: no model turn runs. */
export const NO_MODEL = { AI_GATEWAY_API_KEY: "", OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "", OPENROUTER_API_KEY: "" };

type Leg = "clock" | "alive" | "quiet";

/** The leg each control runs, alone, and the tag in it that must fail. */
const LEG_OF: Record<string, { leg: Leg; tag: string }> = {
  "task-clock": { leg: "clock", tag: "attempt" },
  "quiet-from-age": { leg: "alive", tag: "quiet" },
  "never-quiet": { leg: "quiet", tag: "quiet" },
};

/** The item's lines each control replaces. */
const RUN_CLOCK = "return run?.startedAt == null ? null : { kind: \"working\", text: `working · ${durationText(now - run.startedAt)}` };";
const QUIET_RULE = "if (lapsed && options.stale !== true)";

function controls({ itemFile, clock }: Pick<SignalsLab, "itemFile" | "clock">): Record<string, Plant[]> {
  return {
    "task-clock": [
      clock ?? {
        file: itemFile,
        from: RUN_CLOCK,
        to: "const first = (view.times as { startedAt?: number | null }).startedAt; return first == null ? null : { kind: \"working\", text: `working · ${durationText(now - first)}` };",
      },
    ],
    "quiet-from-age": [{ file: itemFile, from: QUIET_RULE, to: "if (updatedAt != null && now - updatedAt >= 10_000 && options.stale !== true)" }],
    "never-quiet": [{ file: itemFile, from: QUIET_RULE, to: "if (false)" }],
  };
}

/** "42s", "4m 12s", "1h 3m" (the item's `durationText`) in ms; undefined for anything else. */
function durationMs(text: string): number | undefined {
  const m = /^(?:(\d+)h )?(?:(\d+)m)?\s?(?:(\d+)s)?$/.exec(text.trim());
  if (m === null || (m[1] ?? m[2] ?? m[3]) === undefined) return undefined;
  return ((Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0)) * 1000;
}

/** The clock a row's words show, in ms, or undefined when they show none. */
const clockOf = (words: string | undefined) => {
  const m = /working · (\d+h \d+m|\d+m \d+s|\d+s)/.exec(words ?? "");
  return m === null ? undefined : durationMs(m[1]!);
};
/** The minutes a quiet row's words show, or undefined when they don't say quiet. */
const quietMinutesOf = (words: string | undefined) => {
  const m = /quiet for (?:(\d+)h )?(\d+)m/.exec(words ?? "");
  return m === null ? undefined : Number(m[1] ?? 0) * 60 + Number(m[2]);
};

/**
 * Move every wake in the store at `file` to `dueAt`, while no server holds it
 * (see {@link RECLAIM_HOLD_MS}); how many moved.
 */
async function holdWakes(file: string, dueAt: number): Promise<number> {
  const stores = createSQLiteStores({ filename: file });
  try {
    const wakes = stores.wakes;
    if (wakes === undefined) throw new Error("setup: the lab's store keeps no wakes");
    let moved = 0;
    for (const wake of await wakes.listDue(Number.MAX_SAFE_INTEGER, 1_000)) {
      if (wake.dueAt < dueAt && (await wakes.move(wake, wake.version, dueAt))) moved += 1;
    }
    return moved;
  } finally {
    stores.close();
  }
}

/** Poll `check` every `everyMs` until it answers, or `forMs` passes. A throwing check counts as "not yet"; the first throw is logged so a red goal still says why. */
async function until<T>(check: () => Promise<T | undefined>, forMs: number, everyMs = 1_000): Promise<T | undefined> {
  let logged = false;
  for (const end = Date.now() + forMs; Date.now() < end; await sleep(everyMs)) {
    const value = await check().catch((error: unknown) => {
      if (!logged) console.warn(`  (a poll threw, retrying: ${errorText(error)})`);
      logged = true;
      return undefined;
    });
    if (value !== undefined) return value;
  }
  return undefined;
}

/** Add the legs, controls and setup to `declared`, the lab's goal, and run it on `lab`. */
export async function runTaskSignals(declared: ReturnType<typeof goal>, lab: SignalsLab): Promise<never> {
  const plants = controls(lab);
  const say = (s: string) => console.error(`[${lab.name} task-signals ${new Date().toISOString().slice(11, 19)}] ${s}`);
  for (const [name, { leg, tag }] of Object.entries(LEG_OF)) declared = declared.control(name, { legs: [leg], mustFail: [`${leg}:${tag}`] });

  const built = declared.setup(async ({ control, defer }) => {
    const scratch = goalTmpDir(`${lab.name}-task-signals${control === "" ? "" : `-${control}`}`);
    const data = `${scratch}/data`;
    // The browser starts before the control is planted, so a browser that won't start leaves the checkout as it was.
    const browser = await launchChromium();
    /** The server, and the restarted one while it starts, so each is stopped however the run ends. */
    const host: { served?: { origin: string; child: ChildProcess }; serving?: Promise<{ origin: string; child: ChildProcess }> } = {};
    defer(async () => {
      await browser.close().catch(() => {});
      if (host.served !== undefined) stopProcessGroup(host.served.child, "SIGKILL");
      const restarted = await host.serving?.catch(() => undefined);
      if (restarted !== undefined) stopProcessGroup(restarted.child, "SIGKILL");
      // A control's pages go: the lab's built pages are its source's again.
      if (control !== "") lab.build();
    });
    const unplant = plant(plants, control);
    try {
      lab.build();
    } finally {
      // The pages are built: the checkout goes back as it was, and the built pages keep the control.
      unplant();
    }
    host.served = await lab.serve(data);
    const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
    page.setDefaultTimeout(30_000);
    const board = await lab.open(page, host.served.origin);
    const row = async (id: string) => (await board.rows()).find((t) => t.id === id);
    const runningRow = (id: string, after?: number) =>
      until(async () => {
        const r = await row(id);
        return r?.status === "running" && typeof r.run?.startedAt === "number" && (after === undefined || r.run.startedAt > after) ? r : undefined;
      }, START_BOUND_MS);
    /** The long-step task the alive and quiet legs both read: filed once, by whichever runs first. */
    let filed: Promise<{ id: string; title: string; attempts: number; running: any }> | undefined;
    const longStep = () =>
      (filed ??= (async () => {
        const title = "Alive: one long step";
        const id = await board.file(title, "Write SCRIPTED-RUN.md in the checkout and commit it.");
        const running = await runningRow(id);
        if (running === undefined) throw new Error(`setup: the long-step task never ran: ${JSON.stringify(await row(id))}`);
        return { id, title, attempts: running.attempts as number, running };
      })());
    return { data, page, board, row, runningRow, longStep, host };
  });

  return built
    // ── clock: a retried task's clock counts this attempt only, and moves on.
    .leg("clock", "a retried task's row clocks this attempt only, and the clock moves on", async ({ board, row, runningRow, fail, over, evidence }) => {
      const title = "Clock: a retried task";
      const id = await board.file(title, "Write SCRIPTED-RUN.md in the checkout and commit it.");
      const first = await runningRow(id);
      if (first === undefined) throw new Error(`setup: the clock task never ran: ${JSON.stringify(await row(id))}`);
      await sleep(Math.max(0, first.run.startedAt + FIRST_ATTEMPT_MS - Date.now()));
      await board.act("updateTask", { id, status: "cancelled" });
      if ((await until(async () => ((await row(id))?.status === "cancelled" ? true : undefined), 30_000)) === undefined) throw new Error("setup: the clock task never read cancelled");
      await board.act("retryTask", { id });
      const again = await runningRow(id, first.run.startedAt);
      if (again === undefined) throw new Error(`setup: the retried task never ran again: ${JSON.stringify(await row(id))}`);
      say(`clock: first attempt started ${new Date(first.run.startedAt).toISOString()}, retry ${new Date(again.run.startedAt).toISOString()}`);
      // Keep reading until the page's clock agrees with this attempt: a page whose task read
      // lags the board's can still show the first attempt's clock for a moment. The last
      // reading that disagreed is the one graded if the page never catches up.
      let last: string | undefined;
      let shownLast: { shown: number; expected: number } | undefined;
      const agreed = await until(async () => {
        last = await board.words(title);
        const shown = clockOf(last);
        if (shown === undefined) return undefined;
        shownLast = { shown, expected: Date.now() - again.run.startedAt };
        return Math.abs(shownLast.shown - shownLast.expected) <= CLOCK_SLACK_MS ? shownLast : undefined;
      }, PAGE_BOUND_MS);
      const read = agreed ?? shownLast;
      over("the retried row's clock on the page", read === undefined ? [] : [read]);
      if (read === undefined) fail("shown", `the retried task's row shows no working clock within ${PAGE_BOUND_MS / 1000}s; it reads ${JSON.stringify(last)}`);
      else if (Math.abs(read.shown - read.expected) > CLOCK_SLACK_MS) {
        fail("attempt", `the row reads ${read.shown / 1000}s, but this attempt's run started ${Math.round(read.expected / 1000)}s ago (the task first started ${Math.round((Date.now() - first.run.startedAt) / 1000)}s ago)`);
      } else {
        await sleep(4_000);
        const later = clockOf(await board.words(title));
        if (later === undefined || later <= read.shown) fail("moves", `the clock didn't move on: ${read.shown / 1000}s, then ${later === undefined ? "none" : `${later / 1000}s`} 4s later`);
        else evidence(`${read.shown / 1000}s against ${Math.round(read.expected / 1000)}s since the retry's run started, then ${later / 1000}s`);
      }
      // Free the coder for the next leg.
      await board.act("updateTask", { id, status: "cancelled" });
    })
    // ── alive: a live run in one four-minute step never reads quiet.
    .leg("alive", "a live run in one four-minute step reads working on every read, and never quiet", async ({ board, row, longStep, fail, over, evidence }) => {
      const { id, title, running } = await longStep();
      // The page follows the board on its own notices, so it can trail the direct read that saw the run start:
      // wait for the row's first working clock before grading the step.
      const shown = await until(async () => {
        const words = await board.words(title);
        return words !== undefined && clockOf(words) !== undefined ? words : undefined;
      }, PAGE_BOUND_MS);
      if (shown === undefined) {
        fail("shown", `the running row showed no working clock within ${PAGE_BOUND_MS / 1000}s; it reads ${JSON.stringify(await board.words(title))}`);
        return;
      }
      const reads: { at: number; words: string }[] = [];
      const watchUntil = running.run.startedAt + STEP_MS;
      say(`alive: watching ${title} until ${new Date(watchUntil).toISOString()}`);
      let renewals = new Set<number>();
      while (Date.now() < watchUntil) {
        const words = await board.words(title);
        const r = await row(id);
        if (r?.status !== "running" || r.attempts !== running.attempts) throw new Error(`setup: the long-step run didn't stay in one attempt: ${JSON.stringify(r)}`);
        if (typeof r.leaseUntil === "number") renewals.add(r.leaseUntil);
        if (words !== undefined) reads.push({ at: Date.now() - running.run.startedAt, words });
        await sleep(3_000);
      }
      over("reads of the row over its one step", reads);
      const quiet = reads.find((r) => /quiet/.test(r.words));
      const notWorking = reads.filter((r) => clockOf(r.words) === undefined);
      if (quiet !== undefined) fail("quiet", `a live run read quiet ${Math.round(quiet.at / 1000)}s into its one step: ${JSON.stringify(quiet.words)} (its lease was renewed ${renewals.size} times)`);
      else if (notWorking.length > 0) fail("working", `${notWorking.length} of ${reads.length} reads showed no working clock, first ${JSON.stringify(notWorking[0]!.words)}`);
      else evidence(`${reads.length} reads over ${Math.round((reads.at(-1)?.at ?? 0) / 1000)}s of one step, all working, ${renewals.size} lease deadlines seen`);
    })
    // ── quiet: a run whose host died reads quiet once the server is back, until the board takes the row back.
    .leg("quiet", "a run whose host died reads quiet once the server is back, until the board takes the row back", async (ctx) => {
      const { data, page, board, row, longStep, host, fail, over, evidence } = ctx;
      const { id, title, attempts } = await longStep();
      const served = host.served!;
      const before = await row(id);
      say(`quiet: killing the host mid-run (${title}, attempt ${attempts}), down ${DOWN_MS / 1000}s`);
      const killedAt = Date.now();
      const port = Number(new URL(served.origin).port);
      await crashAndRestart(served.child, async () => {
        await sleep(DOWN_MS);
        const held = await holdWakes(lab.store(data), Date.now() + RECLAIM_HOLD_MS);
        say(`quiet: held ${held} wake(s) ${RECLAIM_HOLD_MS / 1000}s past the restart`);
        // The killed server's port can take a moment to free: one more try on it, a little later.
        host.serving = lab.serve(data, port).catch(async (cause) => {
          say(`quiet: the restart on port ${port} failed (${String(cause).split("\n")[0]}); trying again`);
          await sleep(5_000);
          return lab.serve(data, port);
        });
      });
      // The server is starting: read from the moment it answers, while `serving` waits for it to settle.
      const reads: { words: string; lapsedForS: number }[] = [];
      let verdict: "quiet" | "taken" | undefined;
      let lastWords: string | undefined;
      let reloaded = false;
      let staleReads = 0;
      let answeredAt: number | undefined;
      for (const end = Date.now() + 150_000; Date.now() < end && verdict === undefined; await sleep(250)) {
        const r = await row(id).catch(() => null);
        if (r === null) continue; // not answering yet
        if (answeredAt === undefined) {
          answeredAt = Date.now();
          say(`quiet: the server answers ${Math.round((answeredAt - killedAt) / 1000)}s after the kill`);
        }
        const words = await board.words(title);
        const stale = await board.stale(title);
        const now = Date.now();
        // Read the page only against a row the board still holds as this attempt's, with its lease lapsed.
        if (r === undefined || r.status !== "running" || r.attempts !== attempts || !leaseLapsed(r, now)) {
          verdict = "taken";
          const taken = `the board took the row back ${((now - answeredAt) / 1000).toFixed(1)}s after the server answered (${r?.status}, attempt ${r?.attempts}, lease ${r?.leaseUntil === undefined ? "none" : new Date(r.leaseUntil).toISOString()}), after ${reads.length} fresh read(s) and ${staleReads} stale`;
          say(`quiet: ${taken}`);
          evidence(taken);
          break;
        }
        // A page that doesn't show the row yet, or shows it stale, has read nothing of the run.
        if (words === undefined) continue;
        if (stale) {
          staleReads += 1;
          // A feed that gave up while the server was down: reload once, as a person would.
          if (!reloaded) {
            reloaded = true;
            say(`quiet: the page marks the row stale ${((now - answeredAt) / 1000).toFixed(1)}s after the server answered; reloading`);
            await page.reload().catch(() => undefined);
          }
          continue;
        }
        lastWords = words;
        reads.push({ words, lapsedForS: Math.round((now - r.leaseUntil) / 1000) });
        say(`quiet: fresh read ${((now - answeredAt) / 1000).toFixed(1)}s after the server answered: ${JSON.stringify(words)}`);
        const minutes = quietMinutesOf(words);
        if (minutes !== undefined) {
          verdict = "quiet";
          if (minutes < DOWN_MS / 60_000) fail("quiet", `the row reads ${JSON.stringify(words)}, under the ${DOWN_MS / 60_000}m the host was down`);
          else evidence(`${JSON.stringify(words)} ${Math.round((now - killedAt) / 1000)}s after the kill, the board's lease lapsed ${reads.at(-1)!.lapsedForS}s before`);
        }
      }
      host.served = await host.serving!;
      host.serving = undefined;
      over("fresh reads of the row while the board still held it lapsed", reads);
      if (verdict !== "quiet" && reads.length > 0) fail("quiet", `over ${reads.length} read(s) of a row whose lease had lapsed (by ${reads.at(-1)!.lapsedForS}s), the page never read quiet; last ${JSON.stringify(lastWords)} (before the kill: updatedAt ${before?.updatedAt}, leaseUntil ${before?.leaseUntil})`);
    })
    .run();
}
