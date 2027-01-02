/**
 * Runbook Clerk's flow, which runs the runs. Each run has a conversation of its own with Clerk, and its
 * steps are tasks on that conversation's board. `advance` takes a run as far as it goes without waiting:
 * hear how the task ended, check the result, choose a teammate, hand over the next step. It runs when the
 * user does something and each time a task ends, with no window open. Doing it twice changes nothing.
 */
import { generator, handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { turnDelegates, workerConfigOf, workerConfigSchema, workerFlow } from "@flow-state-dev/workforce";
import { z } from "zod";
import { ANYONE, currentOf, doerOf, failedAt, goalOf, learned, materialFor, opensPullRequest, runOf, taskIdOf } from "../ui/rules";
import { check, toCheck } from "./check";
import { choose, toChoose } from "./choose";
import { readRunbookRuns, readThisRun } from "./stands";
import { editRun, readRun, readRuns, resources } from "./store";

export const CLERK_FLOW = "runbooks-clerk";
const CODER = "coder";
/** Who no step goes to unless the user names them: Chief of Staff sets others going, and the plugin builders change Workstation itself. */
const NOT_CHOSEN = new Set(["runbooks.clerk", "teammates.chief-of-staff"]);

const nothing = z.unknown();
const message = z.object({ message: z.string() }).passthrough();
const sessionOf = (ctx: BlockContext): string => (ctx as unknown as { session: { identity: { id: string } } }).session.identity.id;
const requestOf = (ctx: BlockContext): string => (ctx as unknown as { request: { identity: { id: string } } }).request.identity.id;
/** The run this conversation is of, with the step it is at. */
async function here(ctx: BlockContext) {
  const id = runOf(sessionOf(ctx));
  const run = id === undefined ? undefined : await readRun(ctx, id);
  if (run === undefined) return undefined;
  const at = currentOf(run);
  if (at === -1) return undefined;
  const entry = run.entries[at]!;
  const last = entry.attempts.at(-1);
  return last === undefined || entry.mine !== null ? undefined : { run, at, step: run.steps[at]!, entry, last, turn: entry.attempts.length };
}

const wordsOf = (output: unknown): string => {
  if (typeof output === "string") return output;
  const { answer, text } = (output ?? {}) as { answer?: unknown; text?: unknown };
  const words = answer ?? text;
  return typeof words === "string" ? words : "";
};
/** What a coding run left, as Workstation recorded it. Other work leaves nothing to say. */
function recordOf(output: unknown): string {
  const { commits, pullRequests, branch } = (output ?? {}) as { commits?: unknown; pullRequests?: unknown; branch?: unknown };
  if (!Array.isArray(commits) && !Array.isArray(pullRequests)) return "";
  const urls = (Array.isArray(pullRequests) ? pullRequests : []).map((one: unknown) => (typeof one === "string" ? one : String((one as { url?: unknown })?.url ?? ""))).filter(Boolean);
  const made = Array.isArray(commits) ? commits.length : 0;
  return [`Commits made: ${made}${made > 0 && typeof branch === "string" ? ` on ${branch}` : ""}.`, `Pull requests opened by this work: ${urls.length === 0 ? "none" : urls.join(", ")}.`].join(" ");
}
const HOW: Readonly<Record<string, "completed" | "errored" | "cancelled">> = { done: "completed", failed: "errored", cancelled: "cancelled" };

export const clerk = workerFlow((installation, board) => {
  const all = { ...installation.resources, ...resources };

  /** A task of this conversation, finished ones included. */
  const taskOf = async (ctx: BlockContext, id: string) => {
    const tasks = await board.tasks(ctx);
    return (await tasks.getCommitted?.(id)) ?? tasks.get(id);
  };

  /** Hear how the step's task ended, from the board itself. Answers what there is to check. */
  const hear = handler({
    name: "runbooks-hear",
    inputSchema: nothing,
    outputSchema: z.array(toCheck),
    resources: all,
    execute: async (_input, ctx) => {
      const now = await here(ctx);
      if (now === undefined || (now.last.taskId ?? now.last.claim) === null) return [];
      const { run, at, turn, last } = now;
      // By the id it was given, when it ended before the request that filed it could note it.
      const task = await taskOf(ctx, last.taskId ?? taskIdOf(run, at, turn));
      if (last.taskId === null) {
        if (task === undefined) return [];
        await editRun(ctx, run.id, { do: "filed", at, turn, taskId: task.id });
      }
      if (task === undefined) {
        // Filed by an older version, in another conversation, or gone. The step is handed over anew.
        await editRun(ctx, run.id, { do: "lost", at, turn });
        return [];
      }
      const how = HOW[task.status];
      if (how === undefined) return [];
      const text = how === "completed" ? wordsOf(task.output) : (task.error ?? "");
      await editRun(ctx, run.id, { do: "heard", at, turn, taskId: task.id, result: { how, text, at: Date.now() } });
      // Read again rather than trusted: the rules may have turned it away.
      const after = await here(ctx);
      if (after === undefined || after.at !== at || after.turn !== turn || after.last.result?.how !== "completed" || after.last.check !== null) return [];
      return [{ run: run.id, at, turn, step: after.step.title, how: after.step.how, proof: after.step.proof, text: after.last.result.text, recorded: recordOf(task.output) }];
    },
  });

  /** Reserve the step that is due, so that of two requests one files it. Answers what there is to choose. */
  const reserve = handler({
    name: "runbooks-reserve",
    inputSchema: nothing,
    outputSchema: z.array(toChoose),
    resources: all,
    execute: async (_input, ctx) => {
      const before = await here(ctx);
      if (before === undefined || before.last.taskId !== null || before.last.trouble !== null) return [];
      const by = requestOf(ctx);
      await editRun(ctx, before.run.id, { do: "claim", at: before.at, turn: before.turn, by, sessionId: sessionOf(ctx) });
      const now = await here(ctx);
      if (now?.last.claim?.by !== by || now.step.owner !== ANYONE || now.last.doer !== null) return [];
      const { run, at, turn, step, entry } = now;
      const team = (await turnDelegates(installation, ctx)).flatMap(({ entry: one }) => (one === undefined || one.flow === "plugins" || NOT_CHOSEN.has(one.id) ? [] : [{ id: one.id, name: one.name ?? one.id, does: `${one.description ?? ""}${one.flow === CODER ? " A coding agent." : ""}`.trim() }]));
      const failed = new Set(failedAt(entry).map((one) => one.id));
      const left = team.filter((one) => !failed.has(one.id));
      const given = Object.entries(run.values).map(([name, value]) => `${name}: ${value}`).join("\n");
      const asked = [
        `<process>${run.runbookName}, ${run.name}\n${run.steps.map((one, i) => `${i + 1}. ${one.title}`).join("\n")}</process>`,
        given === "" ? "" : `<given>${given}</given>`,
        `<step number="${at + 1}">${[step.title, step.how].filter(Boolean).join("\n")}</step>`,
        materialFor(run, at),
      ];
      return [{ run: run.id, at, turn, by, team: left.length > 0 ? left : team, asked: asked.filter(Boolean).join("\n\n") }];
    },
  });

  /** File the step this request reserved, once somebody has it. */
  const file = handler({
    name: "runbooks-file",
    inputSchema: nothing,
    outputSchema: z.null(),
    resources: all,
    execute: async (_input, ctx) => {
      const now = await here(ctx);
      const by = requestOf(ctx);
      if (now === undefined || now.last.claim?.by !== by || now.last.taskId !== null) return null;
      const { run, at, turn, step, entry, last } = now;
      const { id: assignee } = doerOf(step, entry);
      if (assignee === null) return null;
      try {
        const tasks = await board.tasks(ctx);
        const id = taskIdOf(run, at, turn);
        const lesson = learned((await readRuns(ctx)).filter((one) => one.runbook === run.runbook && one.id !== run.id), step.id).note;
        const context = materialFor(run, at);
        // Nobody watches a run, so what a coding agent commits stays on this computer, unless the step asks for a pull request.
        const codes = (await turnDelegates(installation, ctx)).some(({ entry: one }) => one?.id === assignee && one.flow === CODER);
        const input = codes ? { input: { landOn: opensPullRequest(step) ? "pull-request" : "local-branch" } } : {};
        const task =
          // A request that was cut short may have filed it, with only its note lost.
          (await taskOf(ctx, id)) ??
          (await tasks.createTask({ id, title: step.title, goal: goalOf(run, at, lesson), ...(context === "" ? {} : { context }), ...(last.after === null ? { assignee, ...input } : { followUpOf: last.after }) }));
        await editRun(ctx, run.id, { do: "filed", at, turn, taskId: task.id });
        // Stopped or taken over while it was being filed.
        const after = await here(ctx);
        if (after?.last.taskId !== task.id) await tasks.cancel(task.id);
      } catch (error) {
        const why = (error instanceof Error ? error.message : String(error)).replace(/^[a-z_]+: /, "").replace(/ ?Nothing was (filed|written)\./, "");
        await editRun(ctx, run.id, { do: "trouble", at, turn, by, why });
      }
      return null;
    },
  });

  const advance = (name: string) => sequencer({ name, inputSchema: nothing }).step(hear).forEach((input) => input, check).step(reserve).forEach((input) => input, choose).step(file);

  const settingOf = (ctx: BlockContext, name: string): string | undefined => {
    const value = workerConfigOf(ctx)[name];
    return typeof value === "string" && value !== "" ? value : undefined;
  };
  /** Every turn starts by loading Clerk, whose model and instructions the user can change. */
  const load = handler({
    name: "runbooks-load-clerk",
    inputSchema: nothing,
    outputSchema: z.null(),
    resources: all,
    execute: async (_input, ctx) => {
      await installation.resolveWorker(ctx, CLERK_FLOW);
      return null;
    },
  });
  // Its tools only read. No model decides that a run goes on.
  const answer = generator({
    name: "runbooks-clerk-answer",
    model: (_input: unknown, ctx: BlockContext) => settingOf(ctx, "model") ?? "intent/chat",
    inputSchema: message,
    prompt: (_input: unknown, ctx: BlockContext) => settingOf(ctx, "instructions") ?? "",
    user: (input) => input.message,
    tools: [readThisRun, readRunbookRuns],
    history: true,
    itemVisibility: { client: true, history: true },
  });
  return {
    kind: CLERK_FLOW,
    // Anyone on the team can be given a step, as the team is when the step starts.
    configSchema: workerConfigSchema().extend({ delegates: z.unknown().default("all"), model: z.string().optional(), icon: z.string().optional(), color: z.string().optional(), suggestions: z.array(z.string()).optional() }),
    session: installation.session(),
    request: { hooks: { requestStarted: [load] } },
    resources: all,
    actions: {
      respond: { inputSchema: message, block: answer, userMessage: (input: { message: string }) => input.message },
      advance: { inputSchema: z.object({}), block: advance("runbooks-advance") },
    },
    onTaskSettled: advance("runbooks-task-ended"),
    onMessageReceived: answer,
  };
}, { showSettings: ["icon", "color", "suggestions", "model"] });
