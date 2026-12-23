/**
 * Goal check — a turn a restart cut off can be continued or discarded.
 *
 * Real path, no model, out of CI. See goal.md for the contract.
 *
 *   Host A: a durable server on an on-disk SQLite store (`host.mts`). Two
 *           sessions each start a `respond` turn that holds. A is killed
 *           (SIGKILL to its process group): no shutdown, no settle.
 *   Host B: a fresh process on the same store. Through the shipped client,
 *           `interruptedBySession` lists each turn under its own session.
 *           Continue on the first finishes the SAME request id with its
 *           answer; Discard on the second ends it `aborted` and drops it from
 *           `requests.interrupted()`.
 *   Host C: started again on the same store. The discarded turn is still gone
 *           from the interrupted list, and both requests keep their endings.
 *
 * Control (`GOAL_CONTROL=old-abort`, same command): the engine's stop of an
 * interrupted request is patched back to answering "finished"; the goal DSL
 * re-runs this file under the patch, so each host it starts loads it. Legs c
 * (Discard) and d (after another restart) must fail.
 *
 * Run: pnpm tsx goals/continue-interrupted-run/after-a-restart/run.mts
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { createClient, interruptedBySession, type InterruptedRequest, type RequestHandle } from "@flow-state-dev/client";
import { REPO_ROOT, type Host, type ModulePatch, type StartHostOptions } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { errorText } from "@flow-state-dev/core/helpers";

/** Today's abort, before FIX-2377: a dead request no gate holds is reported finished, and stays interrupted. */
const OLD_ABORT: ModulePatch[] = [
  {
    module: "packages/engine/src/execution/record-request-stop.ts",
    from: "return endInterrupted\\(requests, record\\.id, incarnation, parked\\);",
    to: 'return { kind: "finished", status: "interrupted" };',
  },
];

const PORT = 4_000 + Math.floor(Math.random() * 1_000);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const USER = "u_restart";
const ACTIONS = ["respond"];

/** Start the host on the shared store `db`, and wait for it to answer. */
function serve(host: (options: StartHostOptions) => Promise<Host>, db: string, hold: boolean): Promise<Host> {
  return host({
    name: "the host",
    command: "pnpm",
    args: ["exec", "tsx", "goals/continue-interrupted-run/after-a-restart/host.mts"],
    cwd: REPO_ROOT,
    env: { ...process.env, PORT: String(PORT), GOAL_DB: db, GOAL_HOLD: hold ? "1" : "" },
    port: PORT,
    ready: "/healthz",
    timeoutMs: 30_000,
    onOutput: (chunk) => process.stderr.write(chunk),
  });
}

/** Stop a host and wait until its port is free. */
async function stopHost(host: Host, signal: NodeJS.Signals): Promise<void> {
  host.stop(signal);
  for (let i = 0; i < 80; i += 1) {
    try {
      await fetch(`${ORIGIN}/healthz`, { signal: AbortSignal.timeout(500) });
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("the host kept answering after it was stopped");
}

const fsd = createClient({ userId: USER, baseUrl: ORIGIN });

/** The user's lost turns by session, read until `done` says so or the time runs out. */
async function lostUntil(
  done: (lost: Map<string, InterruptedRequest[]>) => boolean,
  ms: number,
): Promise<Map<string, InterruptedRequest[]>> {
  const until = Date.now() + ms;
  let lost = new Map<string, InterruptedRequest[]>();
  while (Date.now() < until) {
    lost = interruptedBySession(await fsd.requests.interrupted(), { actions: ACTIONS });
    if (done(lost)) return lost;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return lost;
}

/** What one leg leaves the next: the running host, the two sessions and their turns, and what host B listed. */
interface Memo {
  host?: Host;
  first?: string;
  second?: string;
  kept?: RequestHandle;
  dropped?: RequestHandle;
  ofFirst?: InterruptedRequest[];
  ofSecond?: InterruptedRequest[];
  answer?: string;
  droppedStatus?: string;
}

await goal("continue-interrupted-run › after a restart", { model: "n/a", issue: "FIX-2377" })
  .control("old-abort", { patches: OLD_ABORT, mustFail: ["c:discard", "c:aborted", "c:unlisted", "d:unlisted", "d:discarded"] })
  .setup(({ scratch, defer }) => {
    defer(() => rmSync(scratch, { recursive: true, force: true }));
    return { db: join(scratch, "store.sqlite"), memo: {} as Memo };
  })
  .leg("a", "a host killed with two turns in flight; a fresh host lists each under its own session", async ({ db, memo, host, check }) => {
    // --- Host A: two turns in flight, then a hard kill -----------------------
    const hostA = await serve(host, db, true);
    const turns = fsd.flow("turns");
    const first = await turns.createSession();
    const second = await turns.createSession();
    const kept = await turns.send("respond", { message: "keep me" }, { sessionId: first.id });
    const dropped = await turns.send("respond", { message: "drop me" }, { sessionId: second.id });
    for (const sent of [kept, dropped]) {
      const until = Date.now() + 10_000;
      while ((await sent.status()).status !== "in_progress") {
        if (Date.now() > until) throw new Error(`turn ${sent.id} never started`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    // Let a heartbeat land, so the rows are a running turn's, then kill.
    await new Promise((resolve) => setTimeout(resolve, 600));
    await stopHost(hostA, "SIGKILL");

    // --- Host B: find them ----------------------------------------------------
    memo.host = await serve(host, db, false);
    const lost = await lostUntil((l) => l.has(first.id) && l.has(second.id), 20_000);
    const ofFirst = lost.get(first.id) ?? [];
    const ofSecond = lost.get(second.id) ?? [];
    check("listed", ofFirst.map((r) => r.id).join() === kept.id, `session 1's lost turns read ${JSON.stringify(ofFirst.map((r) => r.id))}, expected [${kept.id}]`);
    check("listed", ofSecond.map((r) => r.id).join() === dropped.id, `session 2's lost turns read ${JSON.stringify(ofSecond.map((r) => r.id))}, expected [${dropped.id}]`);
    Object.assign(memo, { first: first.id, second: second.id, kept, dropped });
    // Continue and Discard need a listed turn each; with none, leg a's failure is the story.
    if (ofFirst.length > 0 && ofSecond.length > 0) Object.assign(memo, { ofFirst, ofSecond });
  })
  .leg("b", "Continue finishes the same request id with its answer", async ({ memo, check }) => {
    if (memo.ofFirst === undefined) return;
    const kept = memo.kept!;
    const continued = await memo.ofFirst[0]!.continue();
    const settled = await continued.wait({ timeoutMs: 15_000 });
    check("same-id", continued.id === kept.id, `Continue ran ${continued.id}, not the lost request ${kept.id}`);
    check("completed", settled.status === "completed", `the continued turn ended "${settled.status}", expected "completed"`);
    const answered = (await fsd.sessions.requests(memo.first!, { includeResultOutput: true })).find((r) => r.id === kept.id);
    memo.answer = JSON.stringify(answered?.result?.output ?? null);
    check("answered", memo.answer.includes("answered: keep me"), `the continued turn's output is ${memo.answer}, expected its answer to "keep me"`);
  })
  .leg("c", "Discard ends the other aborted, and it leaves the interrupted list", async ({ memo, fail, check }) => {
    if (memo.ofSecond === undefined) return;
    try {
      await memo.ofSecond[0]!.abort();
    } catch (error) {
      fail("discard", `Discard was refused: ${errorText(error)}`);
    }
    memo.droppedStatus = (await memo.dropped!.status()).status;
    check("aborted", memo.droppedStatus === "aborted", `the discarded turn is "${memo.droppedStatus}", expected "aborted"`);
    const afterDiscard = interruptedBySession(await fsd.requests.interrupted(), { actions: ACTIONS });
    check("unlisted", !afterDiscard.has(memo.second!), "the discarded turn is still listed as interrupted");
  })
  .leg("d", "after another restart nothing is listed, and both requests keep their endings", async ({ db, memo, host, check, evidence }) => {
    if (memo.ofSecond === undefined) return;
    const { kept, dropped } = memo as Required<Memo>;
    await stopHost(memo.host!, "SIGTERM");
    // --- Host C: a discarded turn stays discarded ---------------------------
    await serve(host, db, false);
    // Past a stale threshold and a sweep, so anything still owed would be listed.
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    const later = interruptedBySession(await fsd.requests.interrupted(), { actions: ACTIONS });
    check("unlisted", later.size === 0, `after another restart, sessions still list lost turns: ${JSON.stringify([...later.keys()])}`);
    const keptLater = (await fsd.flow("turns").request(kept.id).status()).status;
    const droppedLater = (await fsd.flow("turns").request(dropped.id).status()).status;
    check("continued", keptLater === "completed", `after another restart the continued turn is "${keptLater}"`);
    check("discarded", droppedLater === "aborted", `after another restart the discarded turn is "${droppedLater}"`);
    evidence(
      `host killed with two turns in flight; a fresh host listed ${kept.id} under ${memo.first} and ${dropped.id} under ${memo.second}. ` +
        `Continue finished ${kept.id} itself (completed, output ${memo.answer}); Discard ended ${dropped.id} "${memo.droppedStatus}" and it left the list. ` +
        `After a second restart: no lost turns listed, ${kept.id} "${keptLater}", ${dropped.id} "${droppedLater}".`,
    );
  })
  .run();
