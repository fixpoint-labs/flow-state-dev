/**
 * Goal check — codex-harness › it dispatches and resumes through the contract.
 *
 * A real Codex run, in a real throwaway git checkout, driven through the real
 * engine, read back through the framework's NEUTRAL harness handle. Then a
 * second turn that continues the same conversation holding nothing but the
 * session id the first one handed back.
 *
 * ## What is real here, and what the goal would prove nothing without
 *
 * - **A real Codex and a real model.** The CI specs script the client; that
 *   proves the block and nothing about Codex. Only a real run can show that the
 *   thing the manager will drive actually does work.
 * - **A real checkout that is not this process's directory.** Asserted, not
 *   assumed: if the run's directory were the repo, the working-directory half of
 *   the issue would be untested while the check still passed.
 * - **A real resume.** The follow-up prompt never names the file. A harness that
 *   quietly started a fresh thread has nothing to append to, so leg one fails
 *   before the session-id comparison even runs — which is the point: the
 *   comparison alone could be satisfied by echoing an id back.
 *
 * ## The session id is read off the HOOK, not off the handle
 *
 * `onSession` is what a host actually wires, and it is the only carrier that
 * survives a cancelled run — so leg three depends on it. Reading the id from the
 * handle instead would leave the one case the resolver exists for untested.
 *
 * Built on the goal DSL: leg `a` is the fresh dispatch, leg `b` the resume
 * graded on the working tree and both handles, leg `c` the fired deadline.
 * The legs share one checkout and the host's session-id state, from `setup`.
 *
 * Run: CODEX_API_KEY=… pnpm tsx goals/codex-harness/dispatches-and-resumes-through-the-contract/run.mts
 */
import { execFileSync } from "node:child_process";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import { defineFlow, sequencer } from "@flow-state-dev/core";
import { harnessRunHandleSchema } from "@flow-state-dev/core/harness";
import { codexAgent } from "@flow-state-dev/codex";
import type { CodexAgentHandle } from "@flow-state-dev/codex";
import { loadFixture, silentLogger } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

interface Fixture {
  fileName: string;
  firstLine: string;
  secondLine: string;
  model: string;
}

const fixture = loadFixture<Fixture>(import.meta.url);
const KIND = "codex-harness-goal";
const USER_ID = "goal-user";

/** The host's state the block reads and writes, shared by the legs. */
interface Host {
  checkout: string;
  /** The id the block hands the host mid-run — the write side of `resume`. */
  hookSessionId: string | null;
  /** What the resume resolver will answer with. A host's durable state, in miniature. */
  storedSessionId: string | null;
}

function buildFlow(host: Host, deadlineMs?: number) {
  const agent = codexAgent({
    cwd: () => host.checkout,
    resume: () => host.storedSessionId,
    onSession: (id) => {
      host.hookSessionId = id;
    },
    thread: {
      model: fixture.model,
      sandboxMode: "workspace-write",
      approvalPolicy: "never",
      skipGitRepoCheck: true,
    },
  });
  // The harness runs as a SEQUENCER STEP, not as the action's block directly,
  // because `abortSignal` is a step option — this is the shape a manager uses
  // (spec §5), and putting the deadline anywhere else would leave leg 3 hollow:
  // the run would simply finish and the check would still pass.
  const pipeline = sequencer({ name: "codex-goal-seq", inputSchema: z.object({ prompt: z.string() }) })
    .step(
      agent as never,
      deadlineMs === undefined
        ? {}
        : { abortSignal: () => AbortSignal.timeout(deadlineMs) },
    );

  return defineFlow({
    kind: KIND,
    stateSchema: z.object({}),
    actions: {
      run: {
        block: pipeline,
        inputSchema: z.object({ prompt: z.string() }),
      },
    },
  } as never);
}

function neverResolvesAModel(): never {
  throw new Error("this goal declares no generator actions — nothing here resolves a model");
}

/** One action run on a fresh engine: the handle it returned, or what it threw. */
async function dispatch(host: Host, prompt: string, deadlineMs?: number): Promise<{ handle?: CodexAgentHandle; threw?: Error }> {
  const { createFlowState, runAction, inMemoryStores } = await import("@flow-state-dev/engine");
  const flow = buildFlow(host, deadlineMs);
  const state = createFlowState({
    flows: [flow],
    modelResolver: Object.assign(neverResolvesAModel, {
      resolveId: neverResolvesAModel,
    }) as never,
    stores: { prod: { primary: inMemoryStores() } },
    defaultProfile: "prod",
    logger: silentLogger,
  } as never);
  try {
    const runtime = await state.getRuntime();
    const result = await runAction({
      orgId: DEFAULT_ORG_ID,
      flow: flow as never,
      actionName: "run",
      input: { prompt },
      userId: USER_ID,
      sessionId: `goal-session-${Date.now()}`,
      stores: runtime.stores as never,
      runtimeConfig: runtime.runtimeConfig as never,
    });
    return { handle: result.output as CodexAgentHandle };
  } catch (err) {
    return { threw: err as Error };
  } finally {
    await state.dispose().catch(() => undefined);
  }
}

await goal("codex-harness › it dispatches and resumes through the contract", { model: fixture.model, issue: "LAB-153" })
  .setup(({ defer }) => {
    const checkout = mkdtempSync(join(tmpdir(), "codex-goal-"));
    defer(() => rmSync(checkout, { recursive: true, force: true }));
    // Codex refuses to work outside a git repository unless told otherwise; a real
    // checkout is closer to how a manager would point it than skipping the check.
    execFileSync("git", ["init", "-q"], { cwd: checkout });
    const host: Host = { checkout, hookSessionId: null, storedSessionId: null };
    // The first run's handle, which leg b grades beside its own.
    return { host, runs: { first: undefined as CodexAgentHandle | undefined } };
  })
  .leg("a", "a fresh dispatch does real work in a directory it was pointed at, and names its thread to the host", async (ctx) => {
    const first = await dispatch(
      ctx.host,
      `Create a file named ${fixture.fileName} in this directory containing exactly this single line:\n${fixture.firstLine}`,
    );
    // Every later leg reads this run's thread and file: without a handle they would only echo it.
    if (first.handle === undefined) throw new Error(`first dispatch threw: ${first.threw?.message}`);
    ctx.runs.first = first.handle;
    ctx.host.storedSessionId = ctx.host.hookSessionId;
    ctx.check("hook", ctx.host.storedSessionId !== null, "the session hook was never called, so nothing could be resumed");
  })
  .leg("b", "a resume that names no file appends to it, on the same thread, through the neutral handle", async (ctx) => {
    const { host, check, evidence } = ctx;
    const first = ctx.runs.first!;
    // A resume that makes sense ONLY if the conversation continued. The prompt deliberately never names the file.
    const second =
      host.storedSessionId === null
        ? { handle: undefined, threw: new Error("skipped: no session id") }
        : await dispatch(host, `Append this as a second line to the file you just created. Do not create any other file.\n${fixture.secondLine}`);

    // Grade on the WORKING TREE and the two handles. Never on the prose.
    const path = join(host.checkout, fixture.fileName);
    const contents = existsSync(path) ? readFileSync(path, "utf8") : "";
    check("first-line", contents.includes(fixture.firstLine), `${fixture.fileName} is missing the first held-out line`);
    check(
      "second-line",
      contents.includes(fixture.secondLine),
      `${fixture.fileName} is missing the second held-out line — the follow-up never named the file, so a fresh thread cannot have written it`,
    );

    for (const [label, handle] of [
      ["first", first],
      ["second", second.handle],
    ] as const) {
      if (!check("handle", handle !== undefined, `${label} dispatch returned no handle`)) continue;
      check("contract", harnessRunHandleSchema.safeParse(handle).success, `${label} handle does not parse against the neutral contract schema`);
      check("finished", handle!.outcome === "finished", `${label} handle reports outcome ${JSON.stringify(handle!.outcome)}, not finished`);
      check("usage", handle!.usage !== null, `${label} handle reports no usage`);
      check("cost", handle!.cost?.basis === "estimated", `${label} handle's cost basis is ${JSON.stringify(handle!.cost?.basis ?? null)}, not estimated`);
    }
    if (first.sessionId !== null && second.handle !== undefined) {
      check(
        "same-thread",
        second.handle.sessionId === first.sessionId,
        `the resumed run reports a different thread (${second.handle.sessionId}) than the first (${first.sessionId})`,
      );
    }
    check("checkout", resolve(host.checkout) !== resolve(process.cwd()), "the run's directory was this process's own — the working-directory seam is untested");
    evidence(
      `working tree at ${host.checkout}/${fixture.fileName} (${contents.length} bytes), ` +
        `two handles parsed against harnessRunHandleSchema, session ids ${first.sessionId} / ${second.handle?.sessionId}`,
    );
  })
  .leg("c", "a fired deadline throws promptly, and leaves the run resumable", async ({ host, check, evidence }) => {
    host.hookSessionId = null;
    const startedAt = Date.now();
    const cancelled = await dispatch(
      host,
      "Count slowly from 1 to 500, printing each number with a shell command in its own step. Do not stop early.",
      2_000,
    );
    const elapsed = Date.now() - startedAt;
    check("threw", cancelled.threw !== undefined, "the fired deadline returned a handle; a cancelled run must throw (LAB-152 §9)");
    check("prompt", elapsed <= 30_000, `the deadline took ${elapsed}ms to surface — it did not bound the run`);
    check("resumable", host.hookSessionId !== null, "the cancelled run named no thread to the host, so it cannot be resumed");
    evidence(
      `deadline surfaced in ${elapsed}ms with thread ${host.hookSessionId}. ` +
        "Cannot be faked by the model's prose: the second line was written by a turn that was never told the file name.",
    );
  })
  .run();
