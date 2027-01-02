/**
 * What a milestone's blocks take and answer. An act does the work, a judge says whether it's there,
 * and both are plain blocks over the item as it is, so either can be code or a model call.
 */
import { z } from "zod";
import { workItemSchema } from "./record";

/** What an act, a judge and an `afterRounds` block take. */
export const milestoneInputSchema = z.object({
  /** The item as it's saved now, without its history. */
  item: workItemSchema.omit({ history: true }),
  /** The milestone that runs: `plan` for a type's plan. */
  milestone: z.string(),
  /** How many times it has run, this one included. For a block that runs after the rounds are used up, how many that was. */
  round: z.number().int(),
  /** Why it runs again: what the last judge said was missing, or why the finished work went back to the plan. Null the first time. */
  reason: z.string().nullable(),
  /** Whether its rounds are used up with this one, so a "not yet" that waits for nothing goes to its `afterRounds`. */
  lastRound: z.boolean(),
});
/** {@link milestoneInputSchema}'s type. */
export type MilestoneInput = z.infer<typeof milestoneInputSchema>;

/**
 * What an act answers: what it did, in a line for the item's history, or null when there's nothing
 * to do until something changes. Null uses up no round. An act can run twice for one round after a
 * crash, so one that posts or files something has to be safe to repeat. `failed` is work that couldn't
 * be done: the user is asked with that reason, and it uses up no round either.
 */
export const actOutputSchema = z.string().min(1).or(z.object({ failed: z.string().min(1) })).nullable();

/** What a plan's act answers: the plan, a line for each step (with the lines it waits for, when it waits for any), or null when there's nothing to plan until something changes. */
export const planOutputSchema = z.array(z.string().min(1).or(z.object({ line: z.string().min(1), after: z.array(z.string()) }))).min(1).nullable();

/** What a judge answers. */
export const judgementSchema = z.object({
  /** `cantBeMet` asks the user the item is for. */
  verdict: z.enum(["met", "notYet", "cantBeMet"]),
  /** Why, in a sentence. After `notYet`, the act's next run gets it. */
  reason: z.string().min(1),
  /** With `notYet`: what's missing is on its way, such as a task that's still open, so nothing runs until something changes, and then this judge goes first. */
  waits: z.boolean().optional(),
  /** With `notYet`: an earlier milestone that isn't met any more, and has to be again before this one. Its rounds aren't given back. */
  back: z.string().optional(),
  /** With `notYet`: something only the user can say. What they pick is kept in the item's `field`, in place of what was there, and then this judge runs again. `also` are fields to set as it's asked, such as what it was asked about. */
  question: z.object({ text: z.string().min(1), options: z.array(z.string().min(1)).min(1), field: z.string(), also: z.record(z.string()).optional() }).optional(),
});
/** {@link judgementSchema}'s type. */
export type Judgement = z.infer<typeof judgementSchema>;

/** What an `afterRounds` block answers: take the next milestone with this one still open, run it once more, or ask the user. */
export const afterRoundsSchema = z.object({ then: z.enum(["moveOn", "again", "ask"]), reason: z.string().min(1) });
/** {@link afterRoundsSchema}'s type. */
export type AfterRounds = z.infer<typeof afterRoundsSchema>;

/** What an `accept` block answers: an outcome, null for "not yet", or "not yet" with what's missing, which sends finished work back to the plan. */
export type Accepted = string | null | { readonly notYet: string };
