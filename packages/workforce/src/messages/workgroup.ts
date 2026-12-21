// FIX-3311.
/**
 * Workgroups: the workers a workstream names, talking on one message board of
 * their own, each in a session of its own for it, so none of their long
 * sessions fills up with the work.
 *
 * A workstream's act opens one with {@link openWorkgroup}, naming the owner's
 * workers and the task that starts the work. Its board is
 * `workgroup:<the opening session's id>`, so a workstream has one workgroup
 * and a repeat open reaches the same board. Its members are fixed when it
 * opens: a repeat open naming others is refused, and a member who joins later
 * is a new workgroup.
 *
 * The open runs on the roster flow, which reads the user's roster
 * ({@link openWorkgroupEntry}): a member who isn't a worker on the owner's
 * roster is refused by name, and nothing is opened or filed. Then the board is
 * created, and the starting task is filed on its filer's board, in the user's
 * conversation with the filer, with `target` naming the workgroup, so it runs
 * in the assignee's session there. A repeat open files nothing more.
 *
 * Inside a member's session on the board, a `tell` or `askSession` to another
 * member by id goes on the workgroup's board (`./send-message`), and a turn
 * there may put a question to a member unless it is answering one its sender
 * waits on, so no wait chains (`./session-question`). Real work for a member is
 * a task whose `target` names the workgroup: the filing resolves the member's
 * session there, server-side (`../conversation-board/board`). Outside a
 * workgroup nothing changes: a pair's board, as before.
 */
import { handler } from "@flow-state-dev/core";
import { dispatchThroughSeam } from "@flow-state-dev/core/internal";
import type { InternalEntry } from "@flow-state-dev/core/types";
import { z } from "zod";
import { fileOnFilersBoard } from "../conversation-board/file-on-filers-board";
import type { WorkerInstallation } from "../workers/installation";
import { ROSTER_FLOW } from "../workers/keys";
import { OPEN_WORKGROUP_ENTRY } from "./keys";
import { openWorkgroupBoard, workgroupBoardId } from "./message-board";

/** The task that starts a workgroup's work: filed by `filer`, for `assignee`, a member, in its session on the board. */
const startSchema = z
  .object({
    /** The worker whose board the task lands on, in the user's conversation with it: its delegates include the assignee. */
    filer: z.string().min(1),
    /** The member who starts the work. */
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

/** What {@link openWorkgroup} returns: the workgroup's id, a later task's `target` for a member, and its members. */
export const openedWorkgroupSchema = z.object({
  workgroup: z.string(),
  members: z.array(z.string())
});
export type OpenedWorkgroup = z.infer<typeof openedWorkgroupSchema>;

/** What {@link openWorkgroup} takes. */
export interface OpenWorkgroupOptions {
  /** The owner's workers on it, by id: two or more, fixed at open. */
  readonly members: readonly string[];
  /** The task that starts the work, for one member. */
  readonly start: z.infer<typeof startSchema>;
  readonly name?: string;
}

/**
 * The block that opens the running session's workgroup (a workstream's): a
 * message board of `members`, one per session, and the task that starts the
 * work. An act composes it in its sequencer.
 *
 * It returns once the open is dispatched to the roster flow, which checks the
 * members and files the task ({@link openWorkgroupEntry}); a refusal there
 * fails that request, naming why.
 *
 * @throws Error at definition: fewer than two members, one named twice, or a
 *   start whose assignee isn't a member. When it runs: the engine refused the
 *   dispatch.
 */
export function openWorkgroup(options: OpenWorkgroupOptions) {
  const members = [...options.members];
  if (members.length < 2) throw new Error("openWorkgroup: a workgroup has two members or more.");
  if (new Set(members).size !== members.length) throw new Error(`openWorkgroup: a member is named twice (${members.join(", ")}).`);
  const start = startSchema.parse(options.start);
  if (!members.includes(start.assignee)) throw new Error(`openWorkgroup: the start's assignee "${start.assignee}" isn't a member.`);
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
        payload: { workgroup, members, start } satisfies z.infer<typeof openPayloadSchema>,
        from: "open-workgroup"
      });
      if (!outcome.ok) throw new Error(`The workgroup wasn't opened: ${outcome.refused}: ${outcome.detail}`);
      return { workgroup, members };
    }
  });
}

/**
 * The roster flow's internal entry an open runs on: check each member is a
 * worker on the user's roster that can run, create the board with them, and,
 * the first time only, file the starting task naming the workgroup as its
 * `target`. Refused by name, with nothing opened or filed: a member not on
 * the roster or unable to run; a repeat open naming other members
 * (`members_fixed`).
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
      execute: async ({ workgroup, members, start }, ctx) => {
        // The owner's workers only: sessions reach each other within one user (FIX-2941).
        for (const member of members) {
          const worker = await installation.rosterWorker(ctx, member);
          if (worker === undefined) throw new Error(`The workgroup wasn't opened: not_a_worker: "${member}" isn't a worker on your roster.`);
          if (worker.problem !== undefined) throw new Error(`The workgroup wasn't opened: worker_unavailable: "${member}" can't run: ${worker.problem}.`);
        }
        const opened = await openWorkgroupBoard(ctx, workgroup, members);
        if ("error" in opened) throw new Error(`The workgroup wasn't opened: ${opened.error}`);
        // A repeat open reaches the same board, and its work has started already.
        if (!opened.created) return { workgroup, filed: false };
        await fileOnFilersBoard(ctx, installation, { ...start, target: workgroup }, "The workgroup's first task wasn't filed:");
        return { workgroup, filed: true };
      }
    })
  };
}
