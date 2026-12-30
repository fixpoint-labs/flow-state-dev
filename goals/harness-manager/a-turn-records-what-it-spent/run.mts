/**
 * Goal check — harness-manager › a turn records what it spent (FIX-2398).
 *
 * A real Claude Code turn runs through `harnessSessionFlow`, signed in with an
 * API key so the vendor reports a charge. The check reads the turn's record
 * from session state, the record a page reads, and never the harness's handle
 * or its spend report: a report that never reaches the record is the failure
 * this guards against.
 *
 * Legs:
 *   - **t**: a completed turn's `spend` names the model, has tokens and a
 *     charge above zero, and `endedAt` is at or after the turn's start.
 *   - **s**: a turn stopped mid-run still has `spend`, naming Claude Code.
 *
 * Control: the same script run from a worktree of `main`, whose flow writes
 * no turn spend. **t** and **s** FAIL on `spend` being missing. The flow
 * writes the spend inside its turn, where nothing outside the package can
 * switch it off, so the baseline is the control, and the runner declares none.
 *
 * Built on the goal DSL: setup builds the flow over in-memory stores, and each
 * leg runs its own turn and grades its record under `t:` or `s:`.
 *
 * Run: pnpm tsx goals/harness-manager/a-turn-records-what-it-spent/run.mts
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { harnessEnv } from "@flow-state-dev/core/harness";
import { claudeCodeAgent } from "@flow-state-dev/claude-code";
import { runAction } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { harnessSessionFlow, type HarnessSessionState, type HarnessTurnRecord } from "@flow-state-dev/harness-manager";
import { goal } from "../../lib/goal.mts";

if ((process.env.CLAUDE_CODE_API_KEY ?? "") === "" && (process.env.MY_ANTHROPIC_API_KEY ?? "") !== "") {
  process.env.CLAUDE_CODE_API_KEY = process.env.MY_ANTHROPIC_API_KEY;
}
const MODEL = process.env.GOAL_CLAUDE_MODEL ?? "claude-haiku-4-5";
const STOP_AFTER_MS = 8_000;

await goal("harness-manager › a turn records what it spent", { model: MODEL, issue: "FIX-2398", needs: ["CLAUDE_CODE_API_KEY"] })
  .setup(({ defer }) => {
    const scratch = mkdtempSync(join(tmpdir(), "turn-spend-"));
    defer(() => rmSync(scratch, { recursive: true, force: true }));
    const flow = harnessSessionFlow({
      kind: "turn-spend-goal",
      workspace: { provision: async () => scratch, locate: () => scratch, branch: () => null },
      agent: (feeds) =>
        claudeCodeAgent({
          ...feeds,
          // Only what the run needs: its sign-in and a shell's basics. No tools, so a turn is a reply.
          env: harnessEnv({ pass: ["PATH", "HOME", "USER", "TMPDIR", "CLAUDE_CODE_API_KEY", "ANTHROPIC_BASE_URL", "HTTPS_PROXY", "NODE_EXTRA_CA_CERTS"] }),
          allowedTools: [],
          disallowedTools: ["Bash", "Read", "Write", "Edit", "Grep", "Glob", "WebFetch", "WebSearch", "Task", "TodoWrite"],
          settingSources: [],
          detached: true,
        } as never) as never,
    });

    const stores = createInMemoryStores();
    return {
      born: async (sessionId: string) => {
        const now = Date.now();
        await stores.session.set(
          sessionId,
          { id: sessionId, flowKind: "turn-spend-goal", userId: "goal-user", orgId: DEFAULT_ORG_ID, metadata: undefined, latestRequestId: undefined, state: { model: MODEL }, version: 0, createdAt: now, updatedAt: now, journal: [] } as never,
          "any" as never,
        );
      },
      turnOf: (sessionId: string, prompt: string, signal?: AbortSignal) =>
        runAction({ flow, actionName: "turn", input: { prompt }, userId: "goal-user", orgId: DEFAULT_ORG_ID, sessionId, stores, runtimeConfig: {}, ...(signal ? { signal } : {}) } as never),
      recordOf: async (sessionId: string): Promise<HarnessTurnRecord | undefined> => {
        const state = (await stores.session.get(sessionId))?.state as HarnessSessionState | undefined;
        return Object.values(state?.turns ?? {})[0];
      },
    };
  })
  .leg("t", "a completed turn's record names its model, tokens, a charge and its end", async ({ born, turnOf, recordOf, check, fail, evidence }) => {
    const token = randomBytes(6).toString("hex");
    await born("goal-t");
    await turnOf("goal-t", `Reply with exactly this token and nothing else: ${token}`);
    const t = await recordOf("goal-t");
    const tSpend = t?.spend ?? null;
    evidence(`${JSON.stringify(tSpend)} took ${t?.endedAt != null && t.at != null ? t.endedAt - t.at : "?"} ms`);
    if (t === undefined) fail("record", "the turn left no record");
    else check("record", t.error === null, `the turn failed: ${t.error}`);
    if (tSpend === null) fail("spend", "the completed turn's record has no spend");
    else {
      check("model", tSpend.model !== null, "the spend names no model");
      check("tokens", (tSpend.inputTokens ?? 0) + (tSpend.outputTokens ?? 0) > 0, `no tokens recorded (${tSpend.inputTokens} in, ${tSpend.outputTokens} out)`);
      check("charge", typeof tSpend.costUsd === "number" && tSpend.costUsd > 0, `no charge recorded on an API-key run (costUsd ${tSpend.costUsd})`);
    }
    if (t !== undefined) check("ended", !(t.endedAt == null || t.at == null || t.endedAt < t.at), `endedAt ${t.endedAt} is not at or after the start ${t.at}`);
  })
  .leg("s", "a turn stopped mid-run still records its spend, naming Claude Code", async ({ born, turnOf, recordOf, fail, check, evidence }) => {
    await born("goal-s");
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(new Error("stopped by the goal check")), STOP_AFTER_MS);
    await turnOf("goal-s", "Count from 1 to 3000, one number per line, with no other text.", stop.signal).catch(() => undefined);
    clearTimeout(timer);
    const s = await recordOf("goal-s");
    evidence(`stopped=${s?.stopped} error=${JSON.stringify(s?.error)} spend=${JSON.stringify(s?.spend ?? null)}`);
    if (s === undefined) fail("record", "the stopped turn left no record");
    else if (s.spend == null) fail("spend", "the stopped turn's record has no spend");
    else check("harness", s.spend.harness === "claude-code", `the stopped turn's spend names ${s.spend.harness}, not claude-code`);
  })
  .run();
