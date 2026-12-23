/**
 * Goal check — suspension resumes after a cold restart.
 *
 * Real path, no mocking, out of CI. See goal.md for the contract.
 *
 * It also carries the warm goal's signal (an approved resume completes with the
 * request and note), as leg (b), and proves it across a process restart:
 *   Process A: dispatch kitchen-sink's `requestApproval` against an on-disk store
 *              → suspends at the gate; the suspension is persisted to disk.
 *   Process B: a FRESH runtime over the SAME on-disk store dir (the cold restart)
 *              → loads the prior runtime's suspension (asserts it's still pending),
 *              approves it, and resumes the same request to completion.
 *
 * It grades the resumed output's content against the held-out fixture (request
 * + note), and requires the reloaded suspension to have survived as `pending`
 * — proving cross-restart persistence, not a brand-new suspension (see goal.md
 * Anti-game). `requestApproval` has no LLM, so no model credential is needed.
 *
 * The two processes are `harness-suspend.mts` and `harness-resume.mts`, each run
 * with cwd = apps/kitchen-sink (only there do `@/*` and `@flow-state-dev/*` both
 * resolve), sharing one throwaway on-disk store directory. This file owns the
 * grading and the cleanup.
 *
 * Built on the goal DSL: setup runs both processes (a phase that fails ends the
 * run there), leg (a) grades the reload, leg (b) the resumed request.
 *
 * Run: pnpm tsx goals/suspension/resumes-after-a-cold-restart/run.mts
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { KITCHEN_SINK, loadFixture, runHarness } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

const fixture = loadFixture<{ request: string; note: string }>(import.meta.url, "approval.json");

interface SuspendObservation {
  ok: boolean;
  reason?: string;
  requestId?: string;
  sessionId?: string;
  suspensionId?: string;
}
interface ResumeObservation {
  ok: boolean;
  reason?: string;
  foundPending?: boolean;
  output?: unknown;
  status?: string;
  error?: unknown;
}


await goal("suspension › it resumes after a cold restart", { model: "n/a", issue: "FIX-276" })
  .setup(({ scratch, defer }) => {
    defer(() => rmSync(scratch, { recursive: true, force: true }));
    // Both harnesses build a minimal runtime with no declared model intents
    // (requestApproval has no generator), so the intent-ladder overrides are
    // stripped — runHarness does that by default.
    const baseEnv = {
      FSD_ENV: "dev",
      KS_GOAL_DIR: join(scratch, "stores"),
      KS_GOAL_REQUEST: fixture.request,
      KS_GOAL_NOTE: fixture.note,
    };

    // Process A — suspend, persisted to disk.
    const a = runHarness<SuspendObservation>({
      app: KITCHEN_SINK,
      harness: new URL("./harness-suspend.mts", import.meta.url),
      env: baseEnv,
    });
    if (a.ok !== true) throw new Error(a.reason ?? "suspend phase failed");

    // Process B — cold restart: a fresh runtime over the persisted store dir.
    const b = runHarness<ResumeObservation>({
      app: KITCHEN_SINK,
      harness: new URL("./harness-resume.mts", import.meta.url),
      env: {
        ...baseEnv,
        KS_GOAL_REQUEST_ID: a.requestId!,
        KS_GOAL_SESSION_ID: a.sessionId!,
        KS_GOAL_SUSPENSION_ID: a.suspensionId!,
      },
    });
    if (b.ok !== true) throw new Error(b.reason ?? "resume phase failed");
    if (b.error) throw new Error(`resume errored: ${JSON.stringify(b.error)}`);
    return { b, output: typeof b.output === "string" ? b.output : JSON.stringify(b.output ?? "") };
  })
  .leg("a", "the prior runtime's suspension reloads as pending in the fresh one", ({ b, check, evidence }) => {
    check(
      "pending",
      b.foundPending === true,
      "the prior runtime's suspension did not reload as pending in the fresh runtime — it did not survive the cold restart",
    );
    evidence("process A suspended and persisted to disk; a fresh process B reloaded it as pending");
  })
  .leg("b", "approved, the resumed request completes carrying the request and the note", ({ b, output, check, evidence }) => {
    check("request", output.toLowerCase().includes(fixture.request.toLowerCase()), `resumed output missing the original request "${fixture.request}": ${output}`);
    check(
      "note",
      output.toLowerCase().includes(fixture.note.toLowerCase()),
      `resumed output missing the approver note "${fixture.note}" — approve payload did not flow through after the restart: ${output}`,
    );
    check("completed", b.status === "completed", `resumed request status is "${b.status}", expected "completed": ${output}`);
    evidence(`approved and resumed to completion; the resumed output carried both the held-out request and note: ${output}`);
  })
  .run();
