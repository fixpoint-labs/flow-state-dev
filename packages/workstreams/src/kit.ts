/**
 * The workstreams kit, and how an app opens a workstream.
 *
 * `createFlowState({ kits: [workstreams({ workstreams: [pullRequest] })] })` installs one flow,
 * `workstream`, that runs every workstream in the list, and the progress entry others read. The
 * kit has no event source of its own: an app opens a workstream from its own event, with
 * `openWorkstream(ctx, { workstream, key, title, input })` in a block of its own flow.
 *
 * Open is a keyed dispatch and nothing else. The engine derives the workstream's session from the
 * key and the session that opens it (with its user and tenant), so one key from one session is one
 * workstream, and the same key from a second session is a second one. The session is born holding
 * the open state, so it reads as live the moment `openWorkstream` returns; its opening turn runs
 * after. A repeat open reaches the same session, and runs nothing there: the opening turn writes a
 * mark, and a later open reads it.
 *
 * Asking the person stops the turn with `ctx.suspendForUser`, so an app whose workstreams can
 * ask needs durable execution (on by default over persisting stores).
 */
import { defineKit } from "@flow-state-dev/core";
import { dispatchThroughSeam } from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import type { DefinedWorkstream } from "./define";
import { OPEN_ACTION, WORKSTREAM_FLOW, workstreamFlow, type OpenInput, type WorkstreamBirthState, type WorkstreamFlowOptions } from "./flow";

const definedSchema = z.custom<DefinedWorkstream>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    typeof (value as DefinedWorkstream).name === "string" &&
    Array.isArray((value as DefinedWorkstream).order),
  { message: "a workstream is what defineWorkstream returns" },
);

const configSchema = z.object({
  /** The workstreams the flow runs, each from `defineWorkstream`. */
  workstreams: z.array(definedSchema).min(1),
  /** See {@link WorkstreamFlowOptions.onMessageReceived}. */
  onMessageReceived: z.custom<NonNullable<WorkstreamFlowOptions["onMessageReceived"]>>((value) => typeof value === "function").optional(),
}).strict();

/** The workstreams kit: one flow for every workstream given, and the progress entry. */
export const workstreams = defineKit({
  name: "workstreams",
  config: configSchema,
  install: ({ config }) => ({
    flows: [
      workstreamFlow({
        workstreams: config.workstreams,
        ...(config.onMessageReceived === undefined ? {} : { onMessageReceived: config.onMessageReceived }),
      }) as never,
    ],
  }),
});

/** What {@link openWorkstream} takes. */
export interface OpenWorkstream extends OpenInput {
  /** What this workstream is about, unique within the opening session: a pull request's `owner/repo#42`. */
  readonly key: string;
}

/** Where an open landed: the workstream's session, the request that opens it, and whether it already existed. */
export interface OpenedWorkstream {
  readonly sessionId: string;
  readonly requestId: string;
  readonly adopted: boolean;
}

/** The dispatch key one workstream is opened under, from its name and key. */
export function workstreamDispatchKey(workstream: string, key: string): string {
  return JSON.stringify([WORKSTREAM_FLOW, workstream, key]);
}

/**
 * Open a workstream by key from a running block of the app's own flow, as the user that block
 * runs as. Idempotent: the same workstream and key from the same session reach the same
 * workstream, whose opening turn runs once.
 *
 * @throws Error naming the refusal when the engine refuses the dispatch (the kit isn't
 *   installed, or the opening session isn't this user's).
 */
export async function openWorkstream(ctx: BlockContext, open: OpenWorkstream): Promise<OpenedWorkstream> {
  const birth: WorkstreamBirthState = { workstream: open.workstream, key: open.key, title: open.title, input: open.input, status: "open" };
  const outcome = await dispatchThroughSeam(ctx, {
    type: "internal",
    action: OPEN_ACTION,
    flowKind: WORKSTREAM_FLOW,
    session: { key: workstreamDispatchKey(open.workstream, open.key), state: birth },
    payload: { workstream: open.workstream, title: open.title, input: open.input } satisfies OpenInput,
    from: "open-workstream",
  });
  if (!outcome.ok) throw new Error(`workstream "${open.workstream}" (${open.key}) wasn't opened: ${outcome.refused}: ${outcome.detail}`);
  return { sessionId: outcome.sessionId, requestId: outcome.requestId, adopted: outcome.adopted };
}
