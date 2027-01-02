/**
 * The tasks a conversation files, and each one's work, read only through the
 * packages: harness-manager's coding board view (`useTasks`, and `useTaskDetail`
 * for the open popup's one task, with its answer), a task's run session
 * (`useSessionFeed`), its run request's own stream for the call in flight
 * (`useRequestStream`), harness-manager's recorded work view for the plan, and
 * its direct read for a run's files. The board's actions and
 * your answers go through orchestration's Inbox client (`useTaskActions`).
 */
import { useEffect, useMemo, useState } from "react";
import { useRequestStream, useSessionFeed, useView, type RendererRegistry } from "@flow-state-dev/react";
import type { OutputItem } from "@flow-state-dev/core/items";
import { createInboxClient } from "@flow-state-dev/orchestration/inbox";
import { CODER_FLOW, codingBoardViewRef, readRecordedWork, type CodingBoardTask, type RecordedWork } from "@flow-state-dev/harness-manager/browser";
import { workstationRenderers } from "../components/lines";
import { useStandingNow } from "../lib/pull-requests";
import { useTaskPlan } from "../lib/task-plan";
import type { PlanRowNow } from "@flow-state-dev/ui/components/working-status.ts";
import type { ReviewAnswer } from "@flow-state-dev/ui/components/review-hold.tsx";
import { holdOf, inboxAnswerOf, rerunOverrides, startsOnYes, taskStatus } from "../lib/task";
import { historyRead, inFlightOf, ownItems, taskFeed, topOf } from "../lib/task-rounds";
import { useAppClient } from "./provider";

/** The board a conversation files its tasks on: Workforce's `"tasks"`. */
const TASK_BOARD = "tasks";
/** The one item type a run request's own stream is read for: the tool call in flight. */
const TOOL_CALLS = { itemTypes: ["tool_output"] };

/** A conversation's tasks, oldest first, as the coding board view answers them; `stale` while its last read failed. */
export function useTasks(sessionId: string | undefined): { value: CodingBoardTask[] | undefined; stale: boolean } {
  const { client, pollIntervalMs } = useAppClient();
  const read = useView(codingBoardViewRef(), { sessionId: sessionId ?? "" }, { client, pollIntervalMs, enabled: sessionId !== undefined });
  return { value: useStandingNow(sessionId === undefined ? undefined : read.value), stale: read.stale };
}

/**
 * The open popup's read, which only it makes: every task of the conversation, as {@link useTasks} reads
 * them, with the one `taskId` names carrying its answer (`detail`), and why its last read failed (`failure`).
 */
export function useTaskDetail(sessionId: string, taskId: string): { value: CodingBoardTask[] | undefined; stale: boolean; failure: string | undefined } {
  const { client, pollIntervalMs } = useAppClient();
  const read = useView(codingBoardViewRef(), { sessionId, taskId }, { client, pollIntervalMs });
  return { value: useStandingNow(read.value), stale: read.stale, failure: read.failure?.message };
}

/**
 * A task's run, read only: its own items of its session (its requests', `taskFeed`) as lines, each earlier
 * round's report left for its line (`rounds`), its latest review stop (harness-manager's `reviewDetail`, and as `reviewStop` the id the board's hold for it has), and, while it runs, the call
 * in flight (the run request's own stream, which sends a call as it starts,
 * beside the feed, whose finished copy wins) and the plan its harness recorded.
 * `loaded` once the run session's history is read (`historyRead`). `listedRunSession`, the run session the
 * conversation's board read names, starts that read while `task` is still being read; `renderers` decide its lines.
 */
export function useTaskWork(task: CodingBoardTask | undefined, listedRunSession?: string, renderers: RendererRegistry = workstationRenderers) {
  const { client } = useAppClient();
  const runSession = task?.run?.sessionId ?? listedRunSession ?? null;
  const requestId = task?.run?.requestId ?? null;
  const running = task !== undefined && taskStatus(task) === "running" && requestId !== null;
  const feed = useSessionFeed(runSession, { client });
  const flowKind = task?.runFlow ?? undefined;
  const plan = useTaskPlan(task);
  const stream = useRequestStream({ client, flowKind, source: { requestId: requestId ?? "" }, filter: TOOL_CALLS, reconnect: true, flush: "immediate", enabled: running && flowKind !== undefined });
  const [top, answer] = [topOf(task, running), task?.detail?.answer ?? task?.result?.answer ?? null];
  const requests = (task?.requests ?? (requestId === null ? [] : [requestId])).join(" ");
  return useMemo(() => {
    const fed = (feed?.items ?? []) as readonly OutputItem[];
    const inFlight = running ? inFlightOf(stream.items as unknown as readonly OutputItem[], fed, requestId) : undefined;
    const steps = running ? plan?.rows.map(({ title, status }): PlanRowNow => ({ title, status })) : undefined;
    return {
      ...taskFeed(ownItems(fed, requests.split(" ")), top, answer, renderers),
      replyStartedAt: running ? stream.startedAt : undefined,
      working: { ...(inFlight === undefined ? {} : { inFlight }), ...(steps === undefined ? {} : { plan: steps }) },
      plan: flowKind === CODER_FLOW ? plan : undefined,
      loaded: runSession === null || historyRead(feed),
    };
  }, [feed?.items, feed?.state, runSession, requests, top, answer, running, requestId, stream.items, stream.startedAt, plan, flowKind, renderers]);
}

/**
 * What a run's harness recorded touching, read by its session and request
 * through harness-manager's reader; read again when the task's status changes,
 * so an ended task shows all of it. `undefined` until read, or when the read
 * fails: the line then goes without files rather than say a wrong count.
 */
export function useRecordedFiles(task: CodingBoardTask): RecordedWork["files"] | undefined {
  const { client } = useAppClient();
  const sessionId = task.run?.sessionId;
  const requestId = task.run?.requestId;
  // Kept with the run it was read for: a retry's new run never shows the last attempt's files.
  const run = sessionId === undefined || requestId === undefined ? undefined : `${sessionId}\n${requestId}`;
  const [read, setRead] = useState<{ run: string; files: RecordedWork["files"] }>();
  useEffect(() => {
    if (run === undefined || sessionId === undefined || requestId === undefined) return;
    let live = true;
    readRecordedWork(client, { sessionId, requestId }).then((work) => live && setRead({ run, files: work.files }), () => {});
    return () => {
      live = false;
    };
  }, [client, run, sessionId, requestId, task.status]);
  return read !== undefined && read.run === run ? read.files : undefined;
}

/**
 * The board's actions on the tasks conversation `sessionId` filed, through the
 * Inbox client's `board(at)` on that conversation's `"tasks"` board: cancel,
 * steer, start (your yes to the approval it holds, else its release), retry; `rerun`, which reads the task's brief whole (`get`)
 * and files the task again for the coder asked for; and `answer`, on the hold
 * the row you hand it holds now. Each rejects with the server's own words on a refusal.
 */
export function useTaskActions(sessionId: string) {
  const { client } = useAppClient();
  return useMemo(() => {
    const inbox = createInboxClient(client);
    let flow: Promise<string> | undefined;
    const flowOf = () =>
      (flow ??= client.sessions.get(sessionId).then(
        (detail) => detail.flowId ?? detail.flowKind,
        (error: unknown) => {
          flow = undefined;
          throw error;
        },
      ));
    const board = async () => inbox.board({ flowId: await flowOf(), sessionId, board: TASK_BOARD });
    return {
      cancel: async (taskId: string) => (await board()).cancel(taskId),
      steer: async (taskId: string, message: string) => (await board()).steer(taskId, message),
      start: async (task: CodingBoardTask) => (startsOnYes(task) ? inbox.answerOne(holdOf(task)!, { approved: true }) : (await board()).release(task.id)),
      retry: async (taskId: string) => (await board()).retry(taskId),
      /** File `task` again as a new task for the worker `coder`, its whole brief kept and a line naming the task it re-runs added, then `words`. Resolves to the new task's id. */
      rerun: async (task: CodingBoardTask, coder: string, words?: string) => {
        const actions = await board();
        const brief = await actions.get(task.id);
        return actions.refile(brief, rerunOverrides(task, brief.context, coder, words));
      },
      /** Answer what `task` waits on you for (the hold `holdId` when given): a question's words, a yes or a no, or a review's verdict. */
      answer: async (task: CodingBoardTask, answer: { text: string } | { approved: boolean } | ReviewAnswer, holdId?: string) => {
        const kind = "text" in answer ? "question" : "approved" in answer ? "approval" : "review";
        // No fresh board read: the server refuses a round the run moved past (409, popup-holds.test "refuses, out loud…").
        const hold = task.asks.find((h) => (holdId === undefined ? h.ask.kind === kind : h.id === holdId));
        if (hold === undefined) throw new Error(`This task isn't waiting on your ${kind === "question" ? "answer" : kind} any more.`);
        await inbox.answerOne(hold, inboxAnswerOf(answer));
      },
    };
  }, [client, sessionId]);
}
