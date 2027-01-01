// FIX-3311.
/**
 * Workgroups: the workers a piece of work names, talking on one message board of
 * their own, each in a session of its own for it, so none of their long
 * sessions fills up with the work.
 *
 * A milestone's act opens one with {@link openWorkgroup}, naming the owner's
 * workers and the task that starts the work. Its board is
 * `workgroup:<the opening session's id>`, so a work item has one workgroup
 * and a repeat open reaches the same board. Who is in it is fixed when it
 * opens: a repeat open naming others is refused, and a worker who joins later
 * is a new workgroup.
 *
 * The open runs on the roster flow, which reads the user's roster
 * ({@link openWorkgroupEntry}): a name that isn't a worker on the owner's
 * roster is refused by name, and nothing is opened or filed. Then the board is
 * created, and the starting task is filed on its filer's board, in the user's
 * conversation with the filer, with `target` naming the workgroup, so it runs
 * in the assignee's session there. A repeat open files nothing more.
 *
 * Inside a worker's session on the board, a `tell` or `askSession` to another
 * worker in it, by id, goes on the workgroup's board (`./send-message`), and a
 * turn there may put a question to one unless it is answering one its sender
 * waits on, so no wait chains (`./session-question`). Real work for one of them
 * is a task whose `target` names the workgroup: the filing resolves the
 * assignee's session there, server-side (`../conversation-board/board`). Outside a
 * workgroup nothing changes: a pair's board, as before.
 */
import { handler } from "@flow-state-dev/core";
import { dispatchThroughSeam } from "@flow-state-dev/core/internal";
import type { InternalEntry } from "@flow-state-dev/core/types";
import { z } from "zod";
import { fileOnFilersTaskBoard } from "../conversation-board/file-on-filers-task-board";
import type { WorkerInstallation } from "../workers/installation";
import { ROSTER_FLOW } from "../workers/keys";
import { OPEN_WORKGROUP_ENTRY } from "./keys";
import { claimWorkgroupStart, openWorkgroupMessageBoard, releaseWorkgroupStart, workgroupBoardId } from "./message-board";

/** The task that starts a workgroup's work: filed by `filer`, for `assignee`, a worker in it, in its session on the board. */
const startSchema = z
  .object({
    /** The worker whose board the task lands on, in the user's conversation with it: its delegates include the assignee. */
    filer: z.string().min(1),
    /** The worker in it who starts the work. */
    assignee: z.string().min(1),
    goal: z.string().min(1),
    title: z.string().min(1).optional()
  })
  .strict();

const openPayloadSchema = z
  .object({
    workgroup: z.string().min(1),
    members: z.array(z.string().min(1)).min(2),
    start: startSchema
  })
  .strict();

/** What {@link openWorkgroup} returns: the workgroup's id, a later task's `target` for a worker in it, and its workers (`members`). */
export const openedWorkgroupSchema = z.object({
  workgroup: z.string(),
  members: z.array(z.string())
});
export type OpenedWorkgroup = z.infer<typeof openedWorkgroupSchema>;

/** What {@link openWorkgroup} takes. */
export interface OpenWorkgroupOptions {
  /** The owner's workers on it, by id: two or more, fixed at open. */
  readonly members: readonly string[];
  /** The task that starts the work, for one of them. */
  readonly start: z.infer<typeof startSchema>;
  readonly name?: string;
}

/**
 * The block that opens the running session's workgroup (a work item's orchestrator's): a
 * message board of `members`, one per session, and the task that starts the
 * work. An act composes it in its sequencer.
 *
 * It returns once the open is dispatched to the roster flow, which checks the
 * workers and files the task ({@link openWorkgroupEntry}); a refusal there
 * fails that request, naming why.
 *
 * @throws Error at definition: fewer than two workers, one named twice, or a
 *   start whose assignee isn't one of them. When it runs: the engine refused the
 *   dispatch.
 */
export function openWorkgroup(options: OpenWorkgroupOptions) {
  const workers = [...options.members];
  if (workers.length < 2) throw new Error("openWorkgroup: a workgroup has two workers or more.");
  if (new Set(workers).size !== workers.length) throw new Error(`openWorkgroup: a worker is named twice (${workers.join(", ")}).`);
  const start = startSchema.parse(options.start);
  if (!workers.includes(start.assignee)) throw new Error(`openWorkgroup: the start's assignee "${start.assignee}" isn't one of its workers.`);
  return handler({
    name: options.name ?? "open-workgroup",
    inputSchema: z.unknown(),
    outputSchema: openedWorkgroupSchema,
    execute: async (_input, ctx) => {
      const workgroup = workgroupBoardId(ctx.session.identity.id);
      const outcome = await dispatchThroughSeam(ctx, {
        type: "internal",
        action: OPEN_WORKGROUP_ENTRY,
        flowKind: ROSTER_FLOW,
        // One roster session per workgroup, keyed under the opening session: a repeat open reaches it.
        session: { key: workgroup },
        payload: { workgroup, members: workers, start } satisfies z.infer<typeof openPayloadSchema>,
        from: "open-workgroup"
      });
      if (!outcome.ok) throw new Error(`The workgroup wasn't opened: ${outcome.refused}: ${outcome.detail}`);
      return { workgroup, members: workers };
    }
  });
}

/**
 * The roster flow's internal entry an open runs on: check each name is a
 * worker on the user's roster that can run, create the board with them, and,
 * the first time only, file the starting task naming the workgroup as its
 * `target`. Refused by name, with nothing opened or filed: a name not on
 * the roster or unable to run; a repeat open naming other workers
 * (`members_fixed`). The open that claims the board's start files the first
 * task; when that filing is refused it gives the start back, so a later open,
 * once the cause is fixed, files it.
 *
 * @param installation The installation whose roster it reads.
 */
export function openWorkgroupEntry(installation: WorkerInstallation): InternalEntry {
  return {
    inputSchema: openPayloadSchema,
    block: handler({
      name: "workforce-open-workgroup",
      inputSchema: openPayloadSchema,
      outputSchema: z.object({ workgroup: z.string(), filed: z.boolean() }),
      execute: async ({ workgroup, members: workers, start }, ctx) => {
        // The owner's workers only: sessions reach each other within one user (FIX-2941).
        for (const id of workers) {
          const worker = await installation.rosterWorker(ctx, id);
          if (worker === undefined) throw new Error(`The workgroup wasn't opened: not_a_worker: "${id}" isn't a worker on your roster.`);
          if (worker.problem !== undefined) throw new Error(`The workgroup wasn't opened: worker_unavailable: "${id}" can't run: ${worker.problem}.`);
        }
        const opened = await openWorkgroupMessageBoard(ctx, workgroup, workers);
        if ("error" in opened) throw new Error(`The workgroup wasn't opened: ${opened.error}`);
        // One open files the first task: a repeat open, or one running beside it, files nothing. A
        // filing refused here gives the start back, so the next open files it.
        const claim = ctx.request.identity.id;
        if (!(await claimWorkgroupStart(ctx, workgroup, claim))) return { workgroup, filed: false };
        try {
          await fileOnFilersTaskBoard(ctx, installation, { ...start, target: workgroup }, "The workgroup's first task wasn't filed:");
        } catch (error) {
          await releaseWorkgroupStart(ctx, workgroup, claim);
          throw error;
        }
        return { workgroup, filed: true };
      }
    })
  };
}
