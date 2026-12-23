/**
 * Goal check: a coding run told which issue it is for works on a branch named
 * after it, with the issue's spec in its brief (FIX-2388).
 *
 * Model-free. A stub harness records each prompt it is handed, over real git
 * checkouts holding a spec only this run wrote. Three legs:
 *
 *   a. A `harnessSessionFlow` session created through the HTTP create route
 *      with `issue`; two turns through the turn route.
 *   b. A `harnessManager` run on a board read from the claim, its task
 *      naming the issue in `input.issue`, read by the host's `trackerIssueOf`.
 *   c. The same two entries with no issue: prompts are the words alone.
 *
 * Built on the goal DSL: `setup` builds both hosts (leg c reads each again);
 * the controls are switches the goal reads (`control`).
 *
 * Controls (each must FAIL the named assertion):
 *   GOAL_CONTROL=no-brief     the hosts leave `issueSpec` off   → a:spec, b:spec
 *   GOAL_CONTROL=no-reader    the host passes no `trackerIssueOf`,
 *                             so `input.issue` names nothing     → b:branch (and b:spec)
 *
 * Run: pnpm tsx goals/harness-manager/issue-aware-run/run.mts
 */
import type { HarnessFeeds } from "@flow-state-dev/core/harness";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { handler } from "@flow-state-dev/core";
import type { HarnessBlock, HarnessCallbackContext } from "@flow-state-dev/core/harness";
import { createFlowApiRouter, createFlowRegistry } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import {
  harnessSessionFlow,
  runTaskBoardSegment,
  runTopic,
  type HarnessSessionPlace,
} from "@flow-state-dev/harness-manager";
import { z } from "zod";

import { goal } from "../../lib/goal.mts";
import { CONVERSATIONS, PHASE, claimHost, cleanUpHosts, messageOf } from "../../../packages/harness-manager/test/claim-host.ts";

const ISSUE = "FIX-9001";
// Generated per run, so no prompt could hold it unless the file was read.
const MARKER = `marker-${randomUUID()}`;
const SPEC = `# ${ISSUE}\n\nOnly this run's spec holds ${MARKER}.\n`;
const KIND = "issue-goal-session";

/** A git checkout holding the issue's spec, committed. */
function specRepo(dir: string): void {
  mkdirSync(join(dir, "specs/issues", ISSUE), { recursive: true });
  writeFileSync(join(dir, "specs/issues", ISSUE, "SPEC.md"), SPEC);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
  git("add", "specs");
  git("commit", "-m", "spec");
}

/** Leg a and c's session flow: a host whose sessions work in one checkout, logging each place. */
function sessionHost(checkout: string, brief: boolean) {
  const places: HarnessSessionPlace[] = [];
  const prompts = new Map<string, string[]>();
  const flow = harnessSessionFlow({
    kind: KIND,
    issueSpec: brief,
    workspace: {
      provision: async (place) => {
        places.push(place);
        return checkout;
      },
      locate: () => checkout,
      branch: () => null,
    },
    agent: (feeds: HarnessFeeds) =>
      handler({
        name: "recording-harness",
        inputSchema: z.object({ prompt: z.string() }),
        execute: async (input, ctx) => {
          const hctx = ctx as unknown as HarnessCallbackContext;
          const id = hctx.session.identity.id;
          prompts.set(id, [...(prompts.get(id) ?? []), input.prompt]);
          await feeds.cwd(hctx);
          const asked = await feeds.resume(hctx);
          await feeds.onSession(asked ?? `conv-${id}`, hctx);
          return { outcome: "completed" };
        },
      }) as unknown as HarnessBlock,
  });
  const registry = createFlowRegistry();
  registry.register(flow);
  const router = createFlowApiRouter({ registry, stores: createInMemoryStores(), staleSweepIntervalMs: 0 });
  const post = async (path: string[], body: Record<string, unknown>) => {
    const res = await router.POST(
      new Request(`http://localhost/api/flows/${path.join("/")}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: "goal-user", ...body }),
      }),
      { params: { path } },
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const create = async (state: Record<string, unknown>): Promise<string> => {
    const created = await post([KIND, "sessions"], { state });
    if (created.status !== 201) throw new Error(`create refused (${created.status}): ${JSON.stringify(created.body)}`);
    return String((created.body.session as { id?: string } | undefined)?.id ?? created.body.id);
  };
  const turn = async (sessionId: string, prompt: string): Promise<void> => {
    const res = await post([KIND, sessionId, "actions", "turn"], { sessionId, input: { prompt } });
    if (res.status >= 400) throw new Error(`turn refused (${res.status}): ${JSON.stringify(res.body)}`);
  };
  /** The turn's prompts, waited for: a turn's action answers before its run ends. */
  const promptsOf = async (sessionId: string, count: number): Promise<string[]> => {
    for (let i = 0; i < 200 && (prompts.get(sessionId)?.length ?? 0) < count; i++) await new Promise((r) => setTimeout(r, 25));
    return prompts.get(sessionId) ?? [];
  };
  return { create, turn, promptsOf, places };
}

await goal("harness-manager › a coding run told its issue works on it, with the spec in its brief", { model: "n/a", issue: "FIX-2388" })
  // The hosts leave `issueSpec` off.
  .control("no-brief", { mustFail: ["a:spec", "b:spec"] })
  // The host passes no `trackerIssueOf`, so the task's plain `input.issue` names nothing.
  .control("no-reader", { mustFail: ["b:branch"], alsoRed: ["b:spec"] })
  .setup(({ scratch, control, defer }) => {
    defer(() => cleanUpHosts());
    const brief = control !== "no-brief";
    const checkout = join(scratch, "checkout");
    mkdirSync(checkout, { recursive: true });
    execFileSync("git", ["init", "--initial-branch=main", "."], { cwd: checkout, stdio: "pipe" });
    execFileSync("git", ["-c", "user.email=g@x", "-c", "user.name=g", "commit", "--allow-empty", "-m", "root"], { cwd: checkout, stdio: "pipe" });
    execFileSync("git", ["config", "user.email", "g@x"], { cwd: checkout });
    execFileSync("git", ["config", "user.name", "g"], { cwd: checkout });
    specRepo(checkout);
    const sessions = sessionHost(checkout, brief);

    // The host's read of a task's issue, as the harness kit's coding flow reads its checked input.
    const trackerIssueOf = (input: unknown) => (input as { issue?: string } | undefined)?.issue;
    const lab = claimHost({ mode: "claim", manager: { issueSpec: brief, ...(control === "no-reader" ? {} : { trackerIssueOf }) } });
    specRepo(join(lab.dir, "repo"));
    return { sessions, lab };
  })
  .leg("a", "a session born with the issue gets its spec once, on its first turn, in a place that knows the issue", async ({ sessions, check, over, evidence }) => {
    const withIssue = await sessions.create({ model: "stub", issue: ISSUE });
    await sessions.turn(withIssue, "Implement it.");
    await sessions.promptsOf(withIssue, 1);
    await sessions.turn(withIssue, "Now add a test.");
    const [first, second] = over("turns", await sessions.promptsOf(withIssue, 2));
    check("spec", first !== undefined && first.includes(MARKER), "the first turn's prompt lacks the issue's spec");
    check("once", second !== undefined && second === "Now add a test.", `the second turn's prompt is not the words alone: ${JSON.stringify(second)}`);
    const placed = over("places", sessions.places.filter((p) => p.sessionId === withIssue));
    check("place", placed.every((p) => p.issue === ISSUE), "the workspace was not handed the session's issue");
    evidence(`first prompt ${first?.length ?? 0} chars with the marker=${first?.includes(MARKER)}, second=${JSON.stringify(second)}`);
  })
  .leg("b", "a board task naming the issue runs on a branch named after it, with the spec in its brief", async ({ lab, check, fail, over, evidence }) => {
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-goal", id: "task_goal", goal: "implement the issue", input: { issue: ISSUE } });
    const { result } = await lab.runAttempt(CONVERSATIONS, "task_goal", "conv-goal");
    if (result.error !== undefined) fail("ran", messageOf(result.error));
    const record = await lab.record(runTopic(runTaskBoardSegment(CONVERSATIONS, "conv-goal"), "task_goal", PHASE));
    const boardPrompts = over("prompts", lab.seen.map((s) => s.prompt));
    check("spec", (boardPrompts[0] ?? "").includes(MARKER), "the board run's brief lacks the issue's spec");
    check("branch", (record?.branch ?? "").includes("fix-9001"), `the run's branch does not name the issue: ${record?.branch}`);
    evidence(`branch ${record?.branch}, brief has the marker=${(boardPrompts[0] ?? "").includes(MARKER)}`);
  })
  .leg("c", "the same two entries with no issue: prompts are the words alone", async ({ sessions, lab, check, over }) => {
    const plain = await sessions.create({ model: "stub" });
    await sessions.turn(plain, "Just do it.");
    const plainPrompts = over("session", await sessions.promptsOf(plain, 1));
    check("session", plainPrompts[0] === "Just do it.", `a session with no issue got more than its words: ${JSON.stringify(plainPrompts[0])}`);

    const from = lab.seen.length;
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-goal", id: "task_plain", goal: "an ask", input: {} });
    await lab.runAttempt(CONVERSATIONS, "task_plain", "conv-goal");
    const plainBoard = over("board", lab.seen.slice(from).map((s) => s.prompt));
    check("board", !(plainBoard[0] ?? "").includes("## This work is for issue"), "a task naming no issue got an issue section");
  })
  .run();
