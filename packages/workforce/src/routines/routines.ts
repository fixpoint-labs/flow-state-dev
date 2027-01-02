// FIX-2614, epic FIX-2471 D12, ER-5, ER-9.
/**
 * Routines: a standing instruction that fires on its own as its owner, with
 * exactly one trigger, over the two collections that exist (D1).
 *
 * - **A clock routine** is a schedule (`../schedules`), keyed by its name;
 *   its id is `clock:<key>`. Paused is `enabled: false`.
 * - **An event routine** is a subscription (`../subscriptions`); its id is
 *   `event:<subscription id>`. It is written only through `subscribe` and
 *   `unsubscribe` (ER-5): a pause is `unsubscribe` with reason `paused`, and a
 *   resume turns the saved subscription back on, after checking read access again
 *   (ER-4), keeping its task, so a resumed task routine still ends when
 *   its task fails.
 *
 * Four verbs over both: `listRoutines`, `saveRoutine`, `pauseRoutine` (one
 * `paused` flag) and `deleteRoutine`. The user reaches them on the roster
 * flow, and reaches every routine of theirs; a worker reaches them as tools
 * (`createRoutinesMixin`), and reaches only the routines that act through it (a clock
 * routine it files, an event routine it hears), else `not_yours`. A worker saves,
 * pauses or deletes one only on a turn the user's own message started (the
 * server-written user-turn mark); on any other turn (a task, a delivery, another
 * worker's message, a fire) it only lists, else `not_your_turn`.
 *
 * A routine the app declares (`routines.declared`) is seeded into each user's
 * collections when their roster flow runs a request, keyed
 * `cfg_<hash of the roster flow and the entry id>`, written only when missing
 * or changed. The config owns its settings: the user may pause it, and save and
 * delete refuse naming why. A seed keeps a pause.
 */
import { defineMixin, defineView, handler, type ViewDefinition } from "@flow-state-dev/core";
import { deepEqual, updateStateWith, type UpdateStateRunner } from "@flow-state-dev/core/helpers";
import { retryOnConflict } from "@flow-state-dev/core/helpers";
import type { ActionConfig, BlockContext, BlockDefinition } from "@flow-state-dev/core/types";
import type { ScheduleIndex } from "@flow-state-dev/scheduled";
import { z } from "zod";
import { deriveWorkerSessionId } from "../workers/derive-session-id";
import type { WorkerInstallation } from "../workers/installation";
import { ROSTER_FLOW, WORKER_ID_STATE_KEY } from "../workers/keys";
import { isUserTurn } from "../standing-rules/user-turn-read";
import { SCHEDULES_RESOURCE, TASK_SCHEDULE_HANDLER, WORKER_TASK_SCHEDULE_HANDLER } from "../schedules/keys";
import {
  clockProblem,
  removeSchedule,
  nextRunOf,
  scheduleKeyOf,
  scheduledTaskInputSchema,
  type StoredSchedule
} from "../schedules/scheduled-work";
import { subscriptionsOf, type SubscriptionResourceState } from "../subscriptions/rows";
import {
  customScreensLine,
  isPaused,
  resumeSubscription,
  seedSubscription,
  subscribe,
  subscribeInputSchema,
  subscriptionInputRefusal,
  unmatchedRefusal,
  unsubscribe,
  type SubscribeInput,
  type SubscribeTarget,
  type SubscriptionProvider
} from "../subscriptions/subscribe";
import {
  CLOCK_ROUTINE_PREFIX,
  DECLARED_ROUTINE_KEY_PREFIX,
  EVENT_ROUTINE_PREFIX,
  ROUTINE_CADENCES,
  ROUTINE_VERBS,
  ROUTINES_MIXIN
} from "./keys";
import { listedRoutineSchema, routineMakerSchema, viewedRoutineSchema, type ListedRoutine, type RoutineFollow, type RoutineMaker, type ViewedRoutine } from "./listed-routine";
import { routineProvidersOf } from "./routines-options";
import { routineResourcesOf, type RoutineResources } from "./routine-resources";
import { pollSchedulesOf, pollingOn, type PollScheduleState, type SubscriptionPolling } from "../subscriptions/poll";
import { sha256Hex } from "../sha256-hex";

// ---- inputs ------------------------------------------------------------------

const clockTriggerSchema = z
  .object({
    cron: z.string().min(1).describe('Five fields: minute hour day-of-month month day-of-week, e.g. "0 9 * * 1" for Mondays at 9.'),
    timezone: z.string().min(1).optional().describe('An IANA time zone, e.g. "Europe/London". Omitted, UTC.')
  })
  .strict();

/** An event trigger: `subscribe`'s input whole, and a poll cadence. */
const eventTriggerSchema = subscribeInputSchema
  .extend({
    everyMinutes: z
      .number()
      .int()
      .optional()
      .describe(`How often a polled provider looks, in minutes: one of ${ROUTINE_CADENCES.join(", ")}. A pushed provider ignores it.`)
  })
  .strict();

const triggerSchema = z.union([z.object({ clock: clockTriggerSchema }).strict(), z.object({ event: eventTriggerSchema }).strict()]);

/** The task a clock routine files. Its `filer` may be left out by a worker, which files it itself. */
const routineTaskSchema = scheduledTaskInputSchema.partial({ filer: true });

/** What `saveRoutine` takes. */
const saveRoutineInputSchema = z
  .object({
    name: z.string().min(1).optional().describe("A clock routine's name, its key: saving one that exists replaces it. An event routine takes none."),
    trigger: triggerSchema.describe("Exactly one trigger: { clock: { cron, timezone } } or { event: { provider, thread, kinds, screens, interest } }."),
    task: routineTaskSchema.optional().describe("A clock routine's task: what it files each time it is due, on whose board (filer), for whom (assignee)."),
    worker: z.string().min(1).optional().describe("An event routine's hearer: the worker whose conversation hears its events."),
    description: z.string().optional()
  })
  .strict();

type SaveRoutineInput = z.infer<typeof saveRoutineInputSchema>;

const pauseRoutineInputSchema = z
  .object({
    id: z.string().min(1).describe("The routine's id, as listRoutines gives it."),
    paused: z.boolean().describe("true to pause it, false to resume it.")
  })
  .strict();

const deleteRoutineInputSchema = z.object({ id: z.string().min(1).describe("The routine's id, as listRoutines gives it.") }).strict();

const routineOutcomeSchema = z.union([z.object({ ok: z.literal(true), routine: listedRoutineSchema }), z.object({ ok: z.literal(false), error: z.string() })]);
const deletedSchema = z.union([z.object({ ok: z.literal(true) }), z.object({ ok: z.literal(false), error: z.string() })]);

type RoutineOutcome = z.infer<typeof routineOutcomeSchema>;
type Deleted = z.infer<typeof deletedSchema>;

const refused = (error: string) => ({ ok: false as const, error });

// ---- declared routines -----------------------------------------------------

/**
 * A routine the app declares in config (`routines.declared`). Seeded for each
 * user when their roster flow runs a request, or for its `owner` only.
 */
export interface DeclaredRoutine {
  /** Stable across deploys: the stored key is derived from it. */
  readonly id: string;
  /** Seed it for this one user only. Omitted, for every user. */
  readonly owner?: { readonly userId: string; readonly orgId: string };
  readonly trigger: z.input<typeof triggerSchema>;
  /** A clock routine's task, its `filer` named. */
  readonly task?: z.input<typeof scheduledTaskInputSchema>;
  /** An event routine's hearer. */
  readonly worker?: string;
  readonly description?: string;
}

/** What `hireWorkforce` takes for routines. */
export interface RoutinesOptions {
  /**
   * A schedule index (a polling or BullMQ one) to mirror every clock routine
   * into, for a tick to find due schedules. Omitted, the host's own cron POSTs to
   * each schedule's dispatch endpoint. The routines mixin a worker flow uses mirrors into it too.
   */
  readonly index?: ScheduleIndex;
  /** The providers an event routine may follow a thread on. Omitted, none. */
  readonly providers?: readonly SubscriptionProvider[];
  /** The app's own routines, seeded for each user (or an entry's owner). */
  readonly declared?: readonly DeclaredRoutine[];
  /**
   * Polling, for providers an app has no webhook for: a schedule index of its
   * own (not `index`: one index ticks one flow, and this one ticks the service
   * flow, whose `poll` is on), and the cadence an event routine that names
   * none polls at (one of {@link ROUTINE_CADENCES}; omitted, 5). Omitted, nothing polls.
   */
  readonly poll?: { readonly index: ScheduleIndex; readonly everyMinutes?: number };
}

/** Why a cadence is refused, or `undefined`. */
function cadenceProblem(everyMinutes: number | undefined): string | undefined {
  if (everyMinutes === undefined || (ROUTINE_CADENCES as readonly number[]).includes(everyMinutes)) return undefined;
  return `invalid_cadence: every ${everyMinutes} minutes isn't a cadence. Use one of ${ROUTINE_CADENCES.join(", ")}. Nothing was saved.`;
}

/**
 * Check the app's declared routines before anything registers.
 *
 * @throws Naming every entry that would never fire: a repeated id, a clock
 *   routine with no task or filer or a cron that doesn't parse, an event
 *   routine with no hearer, a task or a cadence it can't take.
 */
export function checkDeclaredRoutines(declared: readonly DeclaredRoutine[]): void {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const entry of declared) {
    const name = `routines.declared "${entry.id}"`;
    if (seen.has(entry.id)) problems.push(`${name}: the id is declared twice.`);
    seen.add(entry.id);
    const trigger = triggerSchema.safeParse(entry.trigger);
    if (!trigger.success) {
      problems.push(`${name}: its trigger isn't { clock } or { event }: ${trigger.error.issues.map((i) => i.message).join("; ")}.`);
      continue;
    }
    if ("clock" in trigger.data) {
      const task = scheduledTaskInputSchema.safeParse(entry.task);
      if (!task.success) problems.push(`${name}: a clock routine needs a task naming its filer and goal.`);
      const clock = clockProblem(trigger.data.clock.cron, trigger.data.clock.timezone);
      if (clock !== undefined) problems.push(`${name}: ${clock}`);
    } else {
      if (entry.worker === undefined) problems.push(`${name}: an event routine needs a worker to hear it.`);
      if (entry.task !== undefined) problems.push(`${name}: an event routine files no task.`);
      const cadence = cadenceProblem(trigger.data.event.everyMinutes);
      if (cadence !== undefined) problems.push(`${name}: ${cadence}`);
    }
  }
  if (problems.length > 0) throw new Error(`hireWorkforce: ${problems.length} declared routine problem(s); nothing was registered:\n` + problems.map((p) => `  - ${p}`).join("\n"));
}

/** The stored key of a declared entry: `cfg_<hash of the roster flow kind and the entry id>`. */
export async function declaredRoutineKey(entryId: string): Promise<string> {
  return `${DECLARED_ROUTINE_KEY_PREFIX}${await sha256Hex(`${ROSTER_FLOW}\n${entryId}`, 12)}`;
}

// ---- reading -----------------------------------------------------------------

/** The schedule collection, as the verbs use it. */
interface ScheduleCollection {
  list(prefix?: string): Promise<Array<{ path: string; state: StoredSchedule }>>;
  getOptional(key: string): Promise<(UpdateStateRunner<StoredSchedule> & { state: StoredSchedule }) | undefined>;
  getOrCreate(key: string, state: StoredSchedule): Promise<UpdateStateRunner<StoredSchedule> & { state: StoredSchedule }>;
  create(key: string, state: StoredSchedule, options: { replace: true }): Promise<unknown>;
}
const schedulesOf = (ctx: BlockContext) => (ctx.resources as unknown as Record<string, ScheduleCollection>)[SCHEDULES_RESOURCE]!;

const makerOfSchedule = (schedule: StoredSchedule): RoutineMaker | undefined => {
  const parsed = routineMakerSchema.safeParse(schedule.metadata?.madeBy);
  return parsed.success ? parsed.data : undefined;
};

const filerOf = (schedule: StoredSchedule): string => {
  const filer = (schedule.input as { filer?: unknown } | undefined)?.filer;
  return typeof filer === "string" ? filer : "";
};

function listedClock(key: string, schedule: StoredSchedule): ListedRoutine {
  const madeBy = makerOfSchedule(schedule);
  return {
    id: `${CLOCK_ROUTINE_PREFIX}${key}`,
    name: key,
    worker: filerOf(schedule),
    paused: schedule.enabled === false,
    ...(madeBy === undefined ? {} : { madeBy }),
    ...(schedule.description === undefined ? {} : { description: schedule.description }),
    trigger: { clock: { cron: schedule.cron, timezone: schedule.timezone ?? "UTC", nextRunAt: nextRunOf(schedule) } },
    task: schedule.input
  };
}

/** An event routine's id: what pause and delete take. */
const eventRoutineId = (subscription: SubscriptionResourceState) => `${EVENT_ROUTINE_PREFIX}${subscription.id}`;

function listedEvent(subscription: SubscriptionResourceState): ListedRoutine {
  return {
    id: eventRoutineId(subscription),
    name: subscription.thread,
    worker: subscription.worker,
    paused: !subscription.enabled,
    ...(subscription.madeBy === undefined ? {} : { madeBy: subscription.madeBy }),
    trigger: {
      event: {
        provider: subscription.provider,
        thread: subscription.thread,
        ...(subscription.kinds === undefined ? {} : { kinds: subscription.kinds }),
        screens: subscription.screens,
        interest: subscription.interest
      }
    }
  };
}

/** Who runs a verb: the user, or a worker on its own turn. */
type Caller = { readonly by: "user" } | { readonly by: "worker"; readonly worker: string };

/** Whether `caller` reaches a routine acting through `worker`. */
const reaches = (caller: Caller, worker: string) => caller.by === "user" || caller.worker === worker;

const notYours = (id: string) => refused(`not_yours: "${id}" isn't one of your routines; you can change only the ones that act through you.`);
const noRoutine = (id: string) => refused(`no_routine: there is no routine "${id}". listRoutines names each one.`);
const declaredRefusal = (id: string, verb: string) =>
  refused(`declared: "${id}" is the app's own routine, so its settings follow the app's config and it can't be ${verb}. Pause it instead.`);

const isDeclared = (key: string, madeBy: RoutineMaker | undefined) => madeBy?.by === "app" || key.startsWith(DECLARED_ROUTINE_KEY_PREFIX);

// FIX-3483.
/**
 * Whether a subscription is one of its user's routines. One whose session reads the source itself isn't:
 * paused or deleted, what that session keeps would go quietly wrong, and its next look would start it again.
 */
const isRoutine = (subscription: SubscriptionResourceState) => subscription.readsSource !== true;

/** The running user's stored subscriptions that are routines: every event routine, live, paused or ended. */
const storedSubscriptions = async (ctx: BlockContext) => (await subscriptionsOf(ctx).list()).map((ref) => ref.state).filter(isRoutine);

/**
 * Every routine of the running user `caller` reaches: clock soonest next run first, then event, each by name.
 * `subscriptions` when the caller already read them ({@link storedSubscriptions}), so they are read once.
 */
async function listRoutinesOf(ctx: BlockContext, caller: Caller, subscriptions?: readonly SubscriptionResourceState[]): Promise<ListedRoutine[]> {
  const clocks = (await schedulesOf(ctx).list()).map((ref) => listedClock(scheduleKeyOf(ref.path), ref.state));
  // Paused event routines list; ended ones don't.
  const events = (subscriptions ?? (await storedSubscriptions(ctx))).filter((subscription) => subscription.enabled || isPaused(subscription)).map(listedEvent);
  return inListOrder([...clocks, ...events].filter((r) => reaches(caller, r.worker)));
}

/** Routines in the list's order: clock soonest next run first, then event, each by name, then id. */
function inListOrder(routines: ListedRoutine[]): ListedRoutine[] {
  const due = (r: ListedRoutine) =>
    "clock" in r.trigger ? (r.trigger.clock.nextRunAt === null ? Number.MAX_SAFE_INTEGER : Date.parse(r.trigger.clock.nextRunAt)) : Number.POSITIVE_INFINITY;
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return routines.sort((a, b) => due(a) - due(b) || order(a.name, b.name) || order(a.id, b.id));
}

/** The declared entries that apply to `caller`: every entry with no owner, and those it owns. */
const entriesFor = (declared: readonly DeclaredRoutine[], caller: { userId?: string; orgId?: string }) =>
  declared.filter((entry) => entry.owner === undefined || (entry.owner.userId === caller.userId && entry.owner.orgId === caller.orgId));

// FIX-2624.
/**
 * The user's routines as the `routines` view answers them: every stored one,
 * and each of the app's declared routines not stored for them yet, as the
 * seed would write it. So a declared routine lists before the user's first
 * request seeds it, and never twice. Reads only.
 */
async function listWithDeclared(
  ctx: BlockContext,
  installation: WorkerInstallation,
  options: Pick<RoutinesOptions, "providers" | "declared">,
  caller: { userId?: string; orgId?: string },
  subscriptions: readonly SubscriptionResourceState[]
): Promise<ListedRoutine[]> {
  const declared = options.declared ?? [];
  const stored = await listRoutinesOf(ctx, { by: "user" }, subscriptions);
  const unseeded: ListedRoutine[] = [];
  for (const entry of entriesFor(declared, caller)) {
    const key = await declaredRoutineKey(entry.id);
    const madeBy: RoutineMaker = { by: "app", entry: entry.id };
    const trigger = triggerSchema.parse(entry.trigger);
    if ("clock" in trigger) {
      if ((await schedulesOf(ctx).getOptional(key))?.state != null) continue;
      unseeded.push(
        listedClock(key, {
          cron: trigger.clock.cron,
          input: scheduledTaskInputSchema.parse(entry.task),
          kind: TASK_SCHEDULE_HANDLER,
          enabled: true,
          metadata: { madeBy },
          ...(trigger.clock.timezone === undefined ? {} : { timezone: trigger.clock.timezone }),
          ...(entry.description === undefined ? {} : { description: entry.description })
        })
      );
      continue;
    }
    // A stored subscription under the key, live, paused or ended, is the routine's state: an ended one lists nothing.
    if ((await subscriptionsOf(ctx).getOptional(key))?.state != null) continue;
    const event = trigger.event;
    // One the seed would refuse never fires, so it isn't listed.
    if ((await declaredEventRefusal(ctx, installation, options.providers ?? [], event, entry.worker!)) !== undefined) continue;
    unseeded.push({
      id: `${EVENT_ROUTINE_PREFIX}${key}`,
      name: event.thread.trim(),
      worker: entry.worker!,
      paused: false,
      madeBy,
      trigger: { event: { provider: event.provider, thread: event.thread.trim(), ...(event.kinds === undefined ? {} : { kinds: event.kinds }), screens: event.screens ?? [], interest: event.interest } }
    });
  }
  return inListOrder([...stored, ...unseeded]);
}

// FIX-2901.
/**
 * A follow's poll, as the view answers it. Absent when nothing polls it: the
 * app doesn't poll, or the subscription is a tenant's, which only push reaches
 * (a poll runs under no tenant). `null` when the app polls but the thread's
 * poll is gone or off. Otherwise its cadence, its last answer, and its mark.
 */
function pollOfFollow(subscription: SubscriptionResourceState | undefined, polls: boolean, state: PollScheduleState | undefined): RoutineFollow["poll"] {
  if (!polls || subscription?.tenantId !== undefined) return undefined;
  if (state == null || state.enabled === false) return null;
  return {
    everyMinutes: state.input.everyMinutes,
    checkedAt: state.input.checkedAt === undefined ? null : new Date(state.input.checkedAt).toISOString(),
    ...(state.input.polledThrough === undefined ? {} : { since: new Date(state.input.polledThrough).toISOString() })
  };
}

/**
 * `routines` with each event routine's follow joined in: its task, and its
 * poll, from the subscriptions the listing read and one read of the user's
 * polls. `polls` is `false` when the app doesn't poll. A routine the seed
 * hasn't written yet follows for no task and reads the thread's poll.
 */
async function withFollows(ctx: BlockContext, routines: ListedRoutine[], subscriptions: readonly SubscriptionResourceState[], polls: boolean): Promise<ViewedRoutine[]> {
  // One poll per user and thread: its input names the thread.
  const byThread = new Map((polls ? await pollSchedulesOf(ctx)?.list() ?? [] : []).map((ref) => [ref.state.input.thread, ref.state]));
  const byId = new Map(subscriptions.map((subscription) => [eventRoutineId(subscription), subscription]));
  return routines.map((routine) => {
    if (!("event" in routine.trigger)) return routine;
    const subscription = byId.get(routine.id);
    const taskId = subscription?.taskId;
    const poll = pollOfFollow(subscription, polls, byThread.get(routine.trigger.event.thread));
    return { ...routine, follow: { ...(taskId === undefined ? {} : { taskId }), ...(poll === undefined ? {} : { poll }) } };
  });
}

const routinesViewOutputSchema = z.object({ routines: z.array(viewedRoutineSchema) });

/** The `routines` view, as the roster flow serves it. Import as a type in client code. */
export type RoutinesViewDefinition = ViewDefinition<BlockDefinition<z.ZodObject<Record<string, never>>, typeof routinesViewOutputSchema>, "user">;

/** A routine id's trigger and key, or `undefined` when it names neither. */
function parseRoutineId(id: string): { clock: string } | { event: string } | undefined {
  if (id.startsWith(CLOCK_ROUTINE_PREFIX) && id.length > CLOCK_ROUTINE_PREFIX.length) return { clock: id.slice(CLOCK_ROUTINE_PREFIX.length) };
  if (id.startsWith(EVENT_ROUTINE_PREFIX) && id.length > EVENT_ROUTINE_PREFIX.length) return { event: id.slice(EVENT_ROUTINE_PREFIX.length) };
  return undefined;
}

/** An event routine's saved subscription, live or paused; an ended one is no routine. */
async function savedSubscription(ctx: BlockContext, id: string): Promise<SubscriptionResourceState | undefined> {
  const subscription = (await subscriptionsOf(ctx).getOptional(id))?.state;
  return subscription !== undefined && isRoutine(subscription) && (subscription.enabled || isPaused(subscription)) ? subscription : undefined;
}

/** `subscribe`'s input, from a saved subscription: what a resume checks again. */
const subscribeInputOf = (subscription: SubscriptionResourceState): SubscribeInput => ({
  provider: subscription.provider,
  thread: subscription.thread,
  ...(subscription.kinds === undefined ? {} : { kinds: subscription.kinds }),
  screens: subscription.screens,
  ...(subscription.outsiders === true ? { outsiders: true as const } : {}),
  ...(subscription.unmatched === true ? { unmatched: true as const } : {}),
  ...(subscription.everyMinutes === undefined ? {} : { everyMinutes: subscription.everyMinutes }),
  interest: subscription.interest
});

/** The session a subscription subscription hears in, so a resume keeps its session and its task. */
const targetOf = (subscription: SubscriptionResourceState): SubscribeTarget => ({
  sessionId: subscription.sessionId,
  flow: subscription.flow,
  worker: subscription.worker,
  ...(subscription.taskId === undefined ? {} : { taskId: subscription.taskId }),
  ...(subscription.tenantId === undefined ? {} : { tenantId: subscription.tenantId })
});

/** The worker an event routine's events reach, on the running user's roster and able to run, or why not. */
async function rosterHearer(ctx: BlockContext, installation: WorkerInstallation, worker: string): Promise<{ flow: string } | { refused: string }> {
  const found = await installation.rosterWorker(ctx, worker);
  if (found === undefined) return { refused: `no_worker: no worker "${worker}" on your roster.` };
  if (found.problem !== undefined) return { refused: `no_worker: worker "${worker}" can't run: ${found.problem}.` };
  return { flow: found.flow };
}

// FIX-2624.
/**
 * Why the seed would refuse a declared event routine for the running user,
 * read without a session: its hearer (`rosterHearer`) and its settings
 * (`subscriptionInputRefusal`, `unmatchedRefusal`), the checks the seed's own
 * write runs. Not whether the user can read the thread: that asks the provider
 * as the user, which a view doesn't. `undefined` when the seed would write it.
 */
async function declaredEventRefusal(
  ctx: BlockContext,
  installation: WorkerInstallation,
  providers: readonly SubscriptionProvider[],
  event: z.infer<typeof eventTriggerSchema>,
  worker: string
): Promise<string | undefined> {
  const found = await rosterHearer(ctx, installation, worker);
  if ("refused" in found) return found.refused;
  return subscriptionInputRefusal(providers, event) ?? unmatchedRefusal(event, found.flow);
}

/**
 * The running user's conversation with `worker`: the address their own
 * message reaches, derived on the server, never from the input.
 */
async function conversationWith(ctx: BlockContext, installation: WorkerInstallation, worker: string): Promise<SubscribeTarget | { refused: string }> {
  const found = await rosterHearer(ctx, installation, worker);
  if ("refused" in found) return found;
  const identity = ctx.session.identity;
  if (identity.userId === undefined || identity.orgId === undefined) return { refused: "no_identity: a routine needs a user and an organization." };
  const sessionId = await deriveWorkerSessionId({ userId: identity.userId, orgId: identity.orgId, flow: found.flow, criteria: { worker } });
  // The conversation is in the tenant the user is working in now: the roster session's.
  const tenantId = identity.tenantId;
  return { sessionId, flow: found.flow, worker, ...(tenantId === undefined || tenantId.length === 0 ? {} : { tenantId }) };
}

// ---- the verbs -----------------------------------------------------------------

/** What the verbs are built with. */
interface VerbDeps {
  readonly providers: readonly SubscriptionProvider[];
  /** The installation a user's event routine finds its hearer on. A worker's tools need none. */
  readonly installation?: WorkerInstallation;
  /** The installation's polling, when `hireWorkforce` was given `routines.poll`. */
  readonly polling?: SubscriptionPolling;
}

/** A write's polling, when the app polls. */
const pollingWrite = (polling: SubscriptionPolling | undefined) => (polling === undefined ? {} : { polling });

async function saveRoutine(ctx: BlockContext, caller: Caller, deps: VerbDeps, input: SaveRoutineInput): Promise<RoutineOutcome> {
  const madeBy: RoutineMaker = caller.by === "user" ? { by: "user" } : { by: "worker", worker: caller.worker };
  if ("clock" in input.trigger) {
    const { cron, timezone } = input.trigger.clock;
    if (input.name === undefined) return refused("no_name: a clock routine needs a name, its key. Nothing was saved.");
    if (input.worker !== undefined) return refused("no_hearer: a clock routine files a task; name its board in task.filer, not worker. Nothing was saved.");
    if (input.task === undefined) return refused("no_task: a clock routine needs the task it files each time it is due. Nothing was saved.");
    const filer = input.task.filer ?? (caller.by === "worker" ? caller.worker : undefined);
    if (filer === undefined) return refused("no_filer: name the worker whose board the task lands on, in task.filer. Nothing was saved.");
    const id = `${CLOCK_ROUTINE_PREFIX}${input.name}`;
    if (!reaches(caller, filer)) return notYours(id);
    const existing = (await schedulesOf(ctx).getOptional(input.name))?.state;
    if (isDeclared(input.name, existing === undefined ? undefined : makerOfSchedule(existing))) return declaredRefusal(id, "saved over");
    if (existing !== undefined && !reaches(caller, filerOf(existing))) return notYours(id);
    const problem = clockProblem(cron, timezone);
    if (problem !== undefined) return refused(problem);
    // Saving turns it on: a save is the user (or a worker) asking for it now.
    const schedule: StoredSchedule = {
      cron,
      // Whose filing each fire is: a worker can't schedule past what the user would confirm.
      kind: caller.by === "worker" ? WORKER_TASK_SCHEDULE_HANDLER : TASK_SCHEDULE_HANDLER,
      input: { ...input.task, filer },
      enabled: true,
      ...(timezone === undefined ? {} : { timezone }),
      ...(input.description === undefined ? {} : { description: input.description }),
      metadata: { madeBy }
    };
    await schedulesOf(ctx).create(input.name, schedule, { replace: true });
    return { ok: true, routine: listedClock(input.name, schedule) };
  }

  const event = input.trigger.event;
  if (input.name !== undefined) return refused("no_name: an event routine is named by its thread; leave name out. Nothing was saved.");
  // Event to task is not a routine's (it belongs to the event's hearer).
  if (input.task !== undefined) return refused("no_task: an event routine files no task; its events reach the hearer as messages. Nothing was saved.");
  const cadence = cadenceProblem(event.everyMinutes);
  if (cadence !== undefined) return refused(cadence);
  let target: SubscribeTarget | undefined;
  if (caller.by === "user") {
    if (input.worker === undefined) return refused("no_hearer: name the worker whose conversation hears it, in worker. Nothing was saved.");
    if (deps.installation === undefined) return refused("no_hearer: this flow keeps no roster to find the worker on. Nothing was saved.");
    const found = await conversationWith(ctx, deps.installation, input.worker);
    if ("refused" in found) return refused(found.refused);
    target = found;
  } else if (input.worker !== undefined && input.worker !== caller.worker) {
    return refused(`not_yours: you can save only routines that act through you, not through "${input.worker}".`);
  }
  const outcome = await subscribe(ctx, deps.providers, event, target, { madeBy, ...pollingWrite(deps.polling) });
  if ("refused" in outcome) return refused(outcome.refused);
  const subscription = await savedSubscription(ctx, outcome.id);
  return subscription === undefined ? refused(`no_routine: "${outcome.id}" wasn't written.`) : { ok: true, routine: listedEvent(subscription) };
}

async function pauseRoutine(ctx: BlockContext, caller: Caller, deps: VerbDeps, input: { id: string; paused: boolean }): Promise<RoutineOutcome> {
  const parsed = parseRoutineId(input.id);
  if (parsed === undefined) return noRoutine(input.id);
  if ("clock" in parsed) {
    const ref = await schedulesOf(ctx).getOptional(parsed.clock);
    if (ref === undefined) return noRoutine(input.id);
    if (!reaches(caller, filerOf(ref.state))) return notYours(input.id);
    // Only `enabled`, on the saved schedule: one deleted meanwhile stays deleted, and a save
    // that landed meanwhile keeps its cron.
    const schedule = await retryOnConflict(() =>
      updateStateWith<StoredSchedule, StoredSchedule | undefined>(ref, (current) =>
        current?.cron === undefined ? { state: current, result: undefined } : { state: { ...current, enabled: !input.paused }, result: { ...current, enabled: !input.paused } }
      )
    );
    return schedule === undefined ? noRoutine(input.id) : { ok: true, routine: listedClock(parsed.clock, schedule) };
  }
  const subscription = await savedSubscription(ctx, parsed.event);
  if (subscription === undefined) return noRoutine(input.id);
  if (!reaches(caller, subscription.worker)) return notYours(input.id);
  if (input.paused) {
    await unsubscribe(ctx, subscription.id, "paused");
  } else if (!subscription.enabled) {
    // The resume turns the subscription subscription back on: read access checked again,
    // the same session and task, the same id and maker.
    const outcome = await resumeSubscription(ctx, deps.providers, subscribeInputOf(subscription), targetOf(subscription), {
      id: subscription.id,
      ...(subscription.madeBy === undefined ? {} : { madeBy: subscription.madeBy }),
      ...pollingWrite(deps.polling)
    });
    if ("refused" in outcome) return refused(`${outcome.refused} It stays paused.`);
  }
  const now = await savedSubscription(ctx, subscription.id);
  return now === undefined ? noRoutine(input.id) : { ok: true, routine: listedEvent(now) };
}

async function deleteRoutine(ctx: BlockContext, caller: Caller, input: { id: string }): Promise<Deleted> {
  const parsed = parseRoutineId(input.id);
  if (parsed === undefined) return noRoutine(input.id);
  if ("clock" in parsed) {
    const schedule = (await schedulesOf(ctx).getOptional(parsed.clock))?.state;
    if (schedule === undefined) return noRoutine(input.id);
    if (!reaches(caller, filerOf(schedule))) return notYours(input.id);
    if (isDeclared(parsed.clock, makerOfSchedule(schedule))) return declaredRefusal(input.id, "deleted");
    await removeSchedule(ctx, parsed.clock);
    return { ok: true };
  }
  const subscription = await savedSubscription(ctx, parsed.event);
  if (subscription === undefined) return noRoutine(input.id);
  if (!reaches(caller, subscription.worker)) return notYours(input.id);
  if (isDeclared(subscription.id, subscription.madeBy)) return declaredRefusal(input.id, "deleted");
  await unsubscribe(ctx, subscription.id, "unsubscribed");
  return { ok: true };
}

// ---- the seed ------------------------------------------------------------------

/** What one seed pass did, by entry id. */
export interface SeedOutcome {
  readonly written: string[];
  readonly unchanged: string[];
  readonly refused: string[];
}

/**
 * Seed the app's declared routines into the running user's collections: each
 * entry for every user, or only its owner. A routine is written only when missing
 * or changed, and a change keeps its pause. A clock routine whose entry left
 * config is deleted. A refused entry (a hearer not on the roster, a thread the
 * user can't read) writes nothing and is tried again on the next pass.
 */
export async function seedDeclaredRoutines(
  ctx: BlockContext,
  installation: WorkerInstallation,
  options: Pick<RoutinesOptions, "providers" | "declared">
): Promise<SeedOutcome> {
  const outcome: SeedOutcome = { written: [], unchanged: [], refused: [] };
  const identity = ctx.session.identity;
  if (identity.userId === undefined || identity.orgId === undefined) return outcome;
  const entries = entriesFor(options.declared ?? [], identity);
  const keys = new Set<string>();
  for (const entry of entries) {
    const key = await declaredRoutineKey(entry.id);
    keys.add(key);
    const madeBy: RoutineMaker = { by: "app", entry: entry.id };
    const trigger = triggerSchema.parse(entry.trigger);
    try {
      if ("clock" in trigger) {
        // An entry that was an event routine under this key: that subscription ends, as config removed it.
        const was = (await subscriptionsOf(ctx).getOptional(key))?.state;
        if (was !== undefined && (was.enabled || isPaused(was))) await unsubscribe(ctx, key, "config_removed");
        const existing = (await schedulesOf(ctx).getOptional(key))?.state;
        const owned = {
          cron: trigger.clock.cron,
          input: scheduledTaskInputSchema.parse(entry.task),
          ...(trigger.clock.timezone === undefined ? {} : { timezone: trigger.clock.timezone }),
          ...(entry.description === undefined ? {} : { description: entry.description })
        };
        const stored = existing === undefined ? undefined : { cron: existing.cron, input: existing.input, timezone: existing.timezone, description: existing.description };
        if (stored !== undefined && deepEqual(withoutUndefined(stored), owned)) {
          outcome.unchanged.push(entry.id);
          continue;
        }
        // Only the config's fields, applied to the saved schedule: `enabled` (a pause the user set,
        // even one that landed after the read above) stays; a new one is on.
        const ref = await schedulesOf(ctx).getOrCreate(key, { ...owned, kind: TASK_SCHEDULE_HANDLER, enabled: true, metadata: { madeBy } });
        await retryOnConflict(() =>
          updateStateWith<StoredSchedule, true>(ref, (current) => {
            const { timezone: _zone, description: _about, ...kept } = current;
            return { state: { ...kept, ...owned, kind: TASK_SCHEDULE_HANDLER, metadata: { ...(current.metadata ?? {}), madeBy } }, result: true };
          })
        );
        outcome.written.push(entry.id);
        continue;
      }
      const event = trigger.event;
      // An entry that was a clock routine under this key: its schedule goes.
      if ((await schedulesOf(ctx).getOptional(key)) !== undefined) await removeSchedule(ctx, key);
      const target = await conversationWith(ctx, installation, entry.worker!);
      if ("refused" in target) {
        outcome.refused.push(entry.id);
        continue;
      }
      const existing = (await subscriptionsOf(ctx).getOptional(key))?.state;
      const wanted = withoutUndefined({
        provider: event.provider,
        thread: event.thread.trim(),
        kinds: event.kinds,
        screens: event.screens ?? [],
        outsiders: event.outsiders,
        unmatched: event.unmatched,
        everyMinutes: event.everyMinutes,
        interest: event.interest,
        worker: target.worker,
        sessionId: target.sessionId
      });
      // An unchanged entry writes nothing, even over a subscription its thread ended; one that left config
      // and is back turns on again.
      if (existing !== undefined && existing.endedReason !== "config_removed" && deepEqual(withoutUndefined({ ...subscribeInputOf(existing), worker: existing.worker, sessionId: existing.sessionId }), wanted)) {
        outcome.unchanged.push(entry.id);
        continue;
      }
      // The config's fields over the saved subscription's state: a pause, or an end, stays.
      const written = await seedSubscription(ctx, options.providers ?? [], event, target, { id: key, madeBy, ...pollingWrite(pollingOn(installation)) });
      (("refused" in written ? outcome.refused : outcome.written) as string[]).push(entry.id);
    } catch {
      outcome.refused.push(entry.id);
    }
  }
  // A clock routine whose entry left config goes with it. An event routine's ends at
  // its next poll, so a pushed one stays until then.
  // Filtered at the source: an app that never declared one reads nothing here.
  for (const ref of await schedulesOf(ctx).list(DECLARED_ROUTINE_KEY_PREFIX)) {
    const key = scheduleKeyOf(ref.path);
    if (key.startsWith(DECLARED_ROUTINE_KEY_PREFIX) && !keys.has(key) && makerOfSchedule(ref.state)?.by === "app") await removeSchedule(ctx, key);
  }
  return outcome;
}

/** `value` without its `undefined` fields, so a saved routine and an entry compare by what they hold. */
function withoutUndefined<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}

// ---- the two surfaces ------------------------------------------------------------


/**
 * The four verbs as handlers: the list run by `callerOf`, and save, pause and
 * delete by `changerOf`, which may refuse where a list is still allowed.
 */
function verbBlocks(
  resources: RoutineResources,
  deps: VerbDeps,
  callerOf: (ctx: BlockContext) => Caller | { refused: string },
  changerOf: (ctx: BlockContext) => Caller | { refused: string },
  describe: { list: string; save: string; pause: string; delete: string }
) {
  const list = handler({
    name: ROUTINE_VERBS.list,
    description: describe.list,
    inputSchema: z.object({}).strict(),
    outputSchema: z.object({ routines: z.array(listedRoutineSchema) }),
    resources,
    execute: async (_input, ctx) => {
      const caller = callerOf(ctx);
      return { routines: "refused" in caller ? [] : await listRoutinesOf(ctx, caller) };
    }
  });
  const save = handler({
    name: ROUTINE_VERBS.save,
    description: describe.save,
    inputSchema: saveRoutineInputSchema,
    outputSchema: routineOutcomeSchema,
    resources,
    execute: async (input, ctx) => {
      const caller = changerOf(ctx);
      return "refused" in caller ? refused(caller.refused) : saveRoutine(ctx, caller, deps, input);
    }
  });
  const pause = handler({
    name: ROUTINE_VERBS.pause,
    description: describe.pause,
    inputSchema: pauseRoutineInputSchema,
    outputSchema: routineOutcomeSchema,
    resources,
    execute: async (input, ctx) => {
      const caller = changerOf(ctx);
      return "refused" in caller ? refused(caller.refused) : pauseRoutine(ctx, caller, deps, input);
    }
  });
  const remove = handler({
    name: ROUTINE_VERBS.delete,
    description: describe.delete,
    inputSchema: deleteRoutineInputSchema,
    outputSchema: deletedSchema,
    resources,
    execute: async (input, ctx) => {
      const caller = changerOf(ctx);
      return "refused" in caller ? refused(caller.refused) : deleteRoutine(ctx, caller, input);
    }
  });
  return { [ROUTINE_VERBS.list]: list, [ROUTINE_VERBS.save]: save, [ROUTINE_VERBS.pause]: pause, [ROUTINE_VERBS.delete]: remove, resources };
}

/** The worker a turn runs, from its session's server-written state. */
function workerCaller(ctx: BlockContext): Caller | { refused: string } {
  const worker = ctx.session.state[WORKER_ID_STATE_KEY];
  return typeof worker === "string" && worker.length > 0 ? { by: "worker", worker } : { refused: "not_a_worker: this session runs no worker, so it keeps no routines." };
}

// FIX-3540.
/**
 * The worker a turn runs, when it may change a routine: only on a turn the
 * user's own message started, read off the request state the server writes on
 * the worker's door. A task, a delivery, another worker's message and a fire
 * carry no mark, so each is refused: fail closed.
 */
function workerChanger(ctx: BlockContext): Caller | { refused: string } {
  if (!isUserTurn(ctx)) {
    return {
      refused:
        "not_your_turn: a routine is saved, paused or deleted only on a turn the user's own message started in their conversation with you, not in a task, a delivery or another worker's message. Nothing changed. This turn can list routines; tell the user to ask for the change in your conversation with them."
    };
  }
  return workerCaller(ctx);
}

/**
 * The four routine verbs as a worker's tools: list, save, pause and delete the
 * routines that act through this worker. The providers and the schedule index
 * are the ones `hireWorkforce`'s `routines` was given for `installation`, read
 * when a verb runs.
 */
export function workerRoutineVerbs(installation: WorkerInstallation) {
  // One set per installation: a flow that declares the verbs and the mixin declares one collection.
  const known = workerVerbsByInstallation.get(installation);
  if (known !== undefined) return known;
  const built = buildWorkerRoutineVerbs(installation);
  workerVerbsByInstallation.set(installation, built);
  return built;
}

// FIX-3540.
/**
 * The four worker verbs as a flow's public actions, keyed by verb, with the
 * resources they declare: a request to one is the caller's own, so its save,
 * pause and delete run with no user-turn mark, still only on the routines that
 * act through the session's worker. Only a caller-facing transport (HTTP, MCP,
 * the CLI) reaches a flow's public `actions`; a task, an internal dispatch, a
 * fire and a webhook each arrive through an entry of their own. Put these
 * nowhere else.
 */
export function workerRoutineActions(installation: WorkerInstallation): { actions: Record<string, ActionConfig>; resources: RoutineResources } {
  const known = actionsByInstallation.get(installation);
  if (known !== undefined) return known;
  const verbs = buildWorkerRoutineVerbs(installation, workerCaller);
  const built = {
    actions: Object.fromEntries(
      ([verbs.listRoutines, verbs.saveRoutine, verbs.pauseRoutine, verbs.deleteRoutine] as BlockDefinition<any, any>[]).map((block) => [
        block.name,
        { inputSchema: block.inputSchema, description: block.description, block }
      ])
    ),
    resources: verbs.resources
  };
  actionsByInstallation.set(installation, built);
  return built;
}

const workerVerbsByInstallation = new WeakMap<WorkerInstallation, ReturnType<typeof buildWorkerRoutineVerbs>>();
const actionsByInstallation = new WeakMap<WorkerInstallation, ReturnType<typeof workerRoutineActions>>();
const mixinByInstallation = new WeakMap<WorkerInstallation, ReturnType<typeof buildRoutinesMixin>>();

function buildWorkerRoutineVerbs(installation: WorkerInstallation, changer: (ctx: BlockContext) => Caller | { refused: string } = workerChanger) {
  // The poll schedules are declared whether or not the app polls: a worker flow is built before `hireWorkforce` says.
  // The installation's own definitions, so a flow that declares these and `installation.resources` declares one of each.
  const resources = routineResourcesOf(installation);
  const deps: VerbDeps = {
    get providers() {
      return routineProvidersOf(installation);
    },
    get polling() {
      return pollingOn(installation);
    }
  };
  return verbBlocks(resources, deps, workerCaller, changer, {
    list: "List the routines that act through you, for this user: each with its id, its trigger (a clock or an event), and whether it is paused.",
    save:
      "Save a routine that runs as this user on its own. A clock routine ({ clock: { cron, timezone } }, a name, and a task) files the task on your board each time it is due. " +
      "An event routine ({ event: { provider, thread, kinds, screens, interest } }) follows one thread (a PR, an issue, a repo) so its events reach this conversation as messages from the service, each once. " +
      "Refused for a thread the user can't read.",
    pause: "Pause a routine (paused: true) so it fires nothing, or resume it (paused: false). A resume checks the user can still read its thread.",
    delete: "Delete a routine, by the id listRoutines gives. An app's own routine can only be paused."
  });
}

/**
 * Routines on a worker's turn, for a worker flow that names it in `uses`:
 * the four routine tools, which list, save, pause and delete the routines that
 * act through this worker. They are controls, so every worker on the flow holds
 * them whatever its `tools:` line or `mixins:` picks say. Save, pause and delete
 * are offered, and run, only on a turn the user's own message started; any
 * other turn gets the list alone. A clock routine it saves files on its own board; an
 * event routine it saves is heard in this conversation. Each lists the worker
 * as its maker. `hireWorkforce` adds it
 * to no worker on its own.
 *
 * Configured once: the providers an event routine follows a thread on and the
 * schedule index a clock routine is mirrored into are the ones
 * `hireWorkforce(installation, { routines })` was given.
 *
 * @param installation The installation whose `hireWorkforce` sets the routines.
 */
export function createRoutinesMixin(installation: WorkerInstallation) {
  const known = mixinByInstallation.get(installation);
  if (known !== undefined) return known;
  const built = buildRoutinesMixin(installation);
  mixinByInstallation.set(installation, built);
  return built;
}

function buildRoutinesMixin(installation: WorkerInstallation) {
  const verbs = workerRoutineVerbs(installation);
  const tools = [verbs.listRoutines, verbs.saveRoutine, verbs.pauseRoutine, verbs.deleteRoutine];
  return defineMixin({
    name: ROUTINES_MIXIN.name,
    resources: verbs.resources,
    presets: {
      // FIX-3540, FIX-2539 D2: controls, so every worker on the flow holds them whatever its `tools:` line
      // or `mixins:` picks say. A host wanting fewer turns the preset off where it installs the mixin.
      // On a turn the user didn't start only the list is offered; the writes refuse there too, if named.
      [ROUTINES_MIXIN.preset]: { controlTools: (ctx: BlockContext) => (isUserTurn(ctx) ? tools : [verbs.listRoutines]) },
      default: [ROUTINES_MIXIN.preset]
    }
  });
}

/**
 * Routines on the roster flow: the four verbs as actions the user runs over
 * all their routines, and the seed of the app's declared ones.
 */
export function defineRoutineActions(installation: WorkerInstallation, options: RoutinesOptions) {
  const { resources } = installation;
  const user = (): Caller => ({ by: "user" });
  const blocks = verbBlocks(resources, { providers: options.providers ?? [], installation, ...pollingWrite(pollingOn(installation)) }, user, user, {
    list: "The user's routines, clock and event, each with who made it, its trigger, whether it is paused, and a clock routine's next run.",
    save:
      "Save a routine: a clock trigger that files a task each time it is due, or an event trigger a worker's conversation hears. Saving a clock routine's name again replaces it." +
      customScreensLine(options.providers ?? []),
    pause: "Pause or resume one of the user's routines. A resume checks read access to an event routine's thread again.",
    delete: "Delete one of the user's routines. An app's own routine can only be paused."
  });
  const actions: Record<string, ActionConfig> = Object.fromEntries(
    [blocks.listRoutines, blocks.saveRoutine, blocks.pauseRoutine, blocks.deleteRoutine].map((block) => [block.name, { inputSchema: block.inputSchema, block, description: block.description }])
  );
  // Installed with no entries too: a clock routine seeded by an entry since removed is cleaned up.
  const seed = handler({
    name: "workforce-seed-declared-routines",
    inputSchema: z.unknown(),
    outputSchema: z.object({ written: z.array(z.string()), unchanged: z.array(z.string()), refused: z.array(z.string()) }),
    resources,
    execute: async (_input, ctx) => seedDeclaredRoutines(ctx, installation, options)
  });
  // FIX-2624: the list, as a view with no session, the app's declared routines joined in.
  const view = defineView({
    scope: "user",
    description: blocks.listRoutines.description,
    block: handler({
      name: "workforce-routines",
      inputSchema: z.object({}),
      outputSchema: routinesViewOutputSchema,
      resources,
      execute: async (_input, ctx) => {
        // The subscriptions, read once for the listing and the follows.
        const subscriptions = await storedSubscriptions(ctx);
        const listed = await listWithDeclared(ctx, installation, options, ctx.request.identity, subscriptions);
        return { routines: await withFollows(ctx, listed, subscriptions, pollingOn(installation) !== undefined) };
      }
    })
  }) as RoutinesViewDefinition;
  return { actions, seed, view, resources };
}
