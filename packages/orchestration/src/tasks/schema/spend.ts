// FIX-2288; BP-023, BP-030.
/**
 * `Task.spend`: what a task's runs spent, as the row stores it.
 *
 * One entry per request admitted for the task: its settled part (what its
 * endings handed on, summed) and its live part (what it has spent since its
 * last ending, while it runs), each as tokens per source, the one conversion
 * a worker's usage counts by too (core's `requestSpendSources`). Each entry
 * also keeps the harness and model its request last reported. The fold a
 * reader shows is `taskSpendView` (`../spend.ts`).
 *
 * Every field defaults, so a partial or older row parses.
 */
import { z } from "zod";

/** One source of a request's spend: a model, or a harness billed one way. A worker's usage record counts by it too. */
export const taskSpendSourceSchema = z.object({
  source: z.string(),
  kind: z.enum(["model", "harness"]),
  billing: z.enum(["api-key", "subscription"]).nullable().default(null),
  inputTokens: z.number().default(0),
  outputTokens: z.number().default(0),
  /** The billed cost a harness reported on an `api-key` run, summed; `null` when none was. */
  costUsd: z.number().nullable().default(null),
  /** Harness runs, or request endings that called the model. */
  runs: z.number().default(0),
  /** Runs that reported no tokens. */
  unreported: z.number().default(0),
});

/** One request admitted for the task, and what it spent. */
const taskSpendRequestSchema = z.object({
  /** The request, by id. A resume in the same process keeps its request's id, and its entry. */
  requestId: z.string(),
  /** What the request's endings handed on, summed per source. */
  settled: z.array(taskSpendSourceSchema).default([]),
  /** What the request has spent since its last ending, while it runs; `null` once it has ended. */
  live: z.array(taskSpendSourceSchema).nullable().default(null),
  /** The harness the request last reported a run on, or `null` when none. */
  harness: z.string().nullable().default(null),
  /** The model that harness run named, or `null`. */
  harnessModel: z.string().nullable().default(null),
  /** The model the request last called, or `null` when it called none. */
  model: z.string().nullable().default(null),
  /** The admission this entry is, or `null` on an older row: a request continued in a new process is admitted again, as a new entry. */
  writer: z.string().nullable().default(null),
  /** When that admission was made (ms), or `null` on an older row. */
  admittedAt: z.number().nullable().default(null),
  /**
   * The model calls this admission's ledger recovered from the request's log
   * when it was admitted (a continuation counts what the run before it logged),
   * or `null` on an older row. What the run before it spent and never logged
   * is its live part less this.
   */
  recovered: z.array(taskSpendSourceSchema).nullable().default(null),
});

/** `Task.spend`: the task's requests, the one that last reported its harness or model last. */
export const taskSpendSchema = z.object({
  requests: z.array(taskSpendRequestSchema).default([]),
});

export type TaskSpendSource = z.infer<typeof taskSpendSourceSchema>;
export type TaskSpendRequest = z.infer<typeof taskSpendRequestSchema>;
export type TaskSpend = z.infer<typeof taskSpendSchema>;

/** What a reader shows of a task's spend (`taskSpendView`): `listTasks` action rows carry it. */
export const taskSpendViewSchema = z.object({
  /** The harness of the latest harness run, or `null` when none ran. */
  harness: z.string().nullable(),
  /** That run's model; with no harness run, the latest model called; `null` when none is known. */
  model: z.string().nullable(),
  /** Input tokens, every request and attempt counted, or `null` while no source has reported any. */
  inputTokens: z.number().nullable(),
  /** Output tokens likewise. */
  outputTokens: z.number().nullable(),
  // FIX-2398 D3.
  /**
   * What the vendors billed, in US dollars: the sum of every charge a source
   * reported (an API-key harness run), or `null` when none reported one. A
   * subscription run reports none, and never reads as a cost. Never an
   * estimate. Absent on a view stored before it existed.
   */
  costUsd: z.number().nullable().optional(),
  /** `true` while some source in the count hasn't reported its tokens. */
  unreported: z.boolean(),
  /** `true` while a request for the task is running; never on a terminal row. */
  live: z.boolean(),
});

export type TaskSpendView = z.infer<typeof taskSpendViewSchema>;
