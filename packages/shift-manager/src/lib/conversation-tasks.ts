// FIX-2286; FIX-2623; FIX-2946.
/**
 * The tasks a coordinator conversation filed: its board, and nobody else's,
 * through workforce's conversation board view. The view runs at user scope
 * and names the conversation in its input, so the board is read across the
 * user's sessions, narrowed to that one in the store's query, never on the
 * conversation's own session and with no need of the flow it runs on. A view
 * stores nothing, so a panel watching it stores no request per look. Its
 * answer is the board's rows, keyed and typed by the view, and it names the
 * topics a change to them publishes on, so a panel names none.
 */
import type { Client, ViewValueOf } from "@flow-state-dev/client";
import { useView } from "@flow-state-dev/react";
import { pullRequestWait, readSessionPullRequests } from "@flow-state-dev/harness-manager/browser";
import { conversationBoardViewRef } from "@flow-state-dev/workforce/browser";
import { useLab } from "./lab-data";

/**
 * The name of the conversation board's `listTasks` action, by the task tools'
 * naming rule (the board's id is `tasks`).
 * A Lab test acts on the board by this constant, so a rename can't slip past.
 */
export const LIST_TASKS_ACTION = "listTasks_tasks";

/** One task, as the conversation board view answers it. */
export type ConversationTask = ViewValueOf<typeof conversationBoardViewRef>[number];

/**
 * Watch the tasks of the coordinator conversation `sessionId`, or nothing
 * while it is `null`. The view's answer names its topics, so a task filed,
 * moved or settled in any session, on any process, reaches it.
 * Where push can miss a change, the view's own timer reads it again. Every
 * panel watching one conversation shares one read.
 */
export function useConversationTasks(sessionId: string | null): { tasks: ConversationTask[] | undefined; stale: boolean } {
  const { client } = useLab();
  // With no conversation, `enabled` is false and this placeholder input is never read.
  const { value, stale } = useView(conversationBoardViewRef, { sessionId: sessionId ?? "-" }, { client, enabled: sessionId !== null });
  return { tasks: value, stale };
}

/**
 * The pull requests a task waits on to merge or close (harness-manager's
 * `awaitPullRequests`), by number, and the run session whose record links
 * them; `undefined` while it waits on none.
 */
export function pullRequestsWaitedOn(task: ConversationTask): { numbers: number[]; runSessionId: string | null } | undefined {
  const wait = pullRequestWait({ status: task.status, holds: task.holds ?? [] });
  if (wait === null) return undefined;
  return {
    numbers: wait.pullRequests.flatMap((pr) => (pr.number === null ? [] : [pr.number])),
    runSessionId: task.run?.sessionId ?? null,
  };
}

/**
 * The links of the pull requests a run session's record holds
 * (`readSessionPullRequests`), by number. Empty when it can't be read: a line
 * still says the numbers.
 */
export async function readPullRequestLinks(client: Client, runSessionId: string): Promise<Map<number, string>> {
  try {
    const rows = await readSessionPullRequests(client, runSessionId);
    return new Map(rows.map((row) => [row.number, row.url]));
  } catch {
    return new Map();
  }
}
