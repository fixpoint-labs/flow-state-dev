// FIX-2614, epic FIX-2471 D12.
/**
 * One routine as `listRoutines` answers it, and who made it. A leaf over zod
 * alone, so a browser parses the answer with the schema the server wrote it by
 * (`@flow-state-dev/workforce/browser`).
 */
import { z } from "zod";

/**
 * Who made a routine: the user, a worker in one of their conversations, or
 * the app's config (`routines.declared`, by entry id). Stored with the routine,
 * and optional there: one saved before it names no maker.
 */
export const routineMakerSchema = z.discriminatedUnion("by", [
  z.object({ by: z.literal("user") }).strict(),
  z.object({ by: z.literal("worker"), worker: z.string().min(1) }).strict(),
  z.object({ by: z.literal("app"), entry: z.string().min(1) }).strict()
]);

export type RoutineMaker = z.infer<typeof routineMakerSchema>;

/** A clock trigger as the list shows it: its cron, its zone, and when it is next due. */
const listedClockSchema = z.object({
  cron: z.string(),
  timezone: z.string(),
  /** Worked out from the cron and zone at read; `null` while paused, or when the cron doesn't parse. */
  nextRunAt: z.string().nullable()
});

/** An event trigger as the list shows it: the subscription's selection. */
const listedEventSchema = z.object({
  provider: z.string(),
  thread: z.string(),
  kinds: z.array(z.string()).optional(),
  screens: z.array(z.unknown()),
  interest: z.string()
});

/**
 * One routine as the list shows it. `listRoutines` answers clock routines
 * soonest next run first, then event routines, each by name, then by id.
 */
export const listedRoutineSchema = z.object({
  /** `clock:<key>` or `event:<subscription id>`: what pause and delete take. */
  id: z.string(),
  /** A clock routine's key; an event routine's thread. */
  name: z.string(),
  /** The worker it acts through: a clock routine's filer, an event routine's hearer. */
  worker: z.string(),
  paused: z.boolean(),
  madeBy: routineMakerSchema.optional(),
  description: z.string().optional(),
  trigger: z.union([z.object({ clock: listedClockSchema }), z.object({ event: listedEventSchema })]),
  /** A clock routine's task: `filer`, `goal`, and optionally `assignee` and the rest of the filing. */
  task: z.unknown().optional()
});

export type ListedRoutine = z.infer<typeof listedRoutineSchema>;

// FIX-2901.
/**
 * What the `routines` view adds to an event routine, and `listRoutines` doesn't:
 * the task it follows for, and its poll. A worker's list stays as it was.
 *
 * `poll` is absent when the app doesn't poll (no `routines.poll`): nothing checks
 * the thread on a schedule. `null` when the app polls but this follow's poll is
 * gone or off: it should be checked and isn't. Otherwise the poll's cadence, and
 * when the provider last answered it (`checkedAt`, ISO, as `nextRunAt` is), `null`
 * before its first answer; and `since`, the poll's mark (`polledThrough`), which
 * before a first answer is when it started, so one that never answers goes late.
 */
export const routineFollowSchema = z.object({
  taskId: z.string().optional(),
  poll: z.object({ everyMinutes: z.number(), checkedAt: z.string().nullable(), since: z.string().optional() }).nullable().optional()
});

export type RoutineFollow = z.infer<typeof routineFollowSchema>;

/** One routine as the `routines` view answers it: as `listRoutines` lists it, and an event routine's {@link routineFollowSchema}. */
export const viewedRoutineSchema = listedRoutineSchema.extend({ follow: routineFollowSchema.optional() });

export type ViewedRoutine = z.infer<typeof viewedRoutineSchema>;

/**
 * The routines in a `routines` view answer, in its order, each parsed by
 * {@link viewedRoutineSchema}; one that doesn't parse is left out, and an
 * answer with no list reads as none. The one parse every host shares.
 */
export function routinesOfView(value: unknown): ViewedRoutine[] {
  const listed = (value as { routines?: unknown } | null | undefined)?.routines;
  if (!Array.isArray(listed)) return [];
  return listed.flatMap((item) => {
    const parsed = viewedRoutineSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}
