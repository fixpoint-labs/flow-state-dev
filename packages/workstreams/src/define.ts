/**
 * A workstream as plain config, checked when it is defined.
 *
 * `milestones` is an object, and its key order is the milestone order (string keys keep insertion
 * order; integer-like keys don't, so they're refused). Each milestone names blocks: `act` does the
 * milestone's work and `judge` says what came of it. An act can be any block (a handler, a
 * sequencer, a generator, a block that places hooks), and a judge is a block too, so it can be a
 * model call. `verdicts` maps each verdict a judge can return to where the workstream goes.
 *
 * Built in, never declared: `"next"`, `"done"` and `"end"` (not done, with the judge's reason or
 * the person's note) as moves; a judge's `"wait"` (the turn ends and a later event judges again)
 * and `"ask"` (the person's answer is the verdict). A milestone's `answers` narrows what the person
 * may answer its questions with. A milestone with no
 * judge moves on once its act has run; one with no act is judged straight away. The last milestone
 * must have a judge, so the workstream only ends on a verdict.
 *
 * An outside event never moves a workstream on its own: it reaches the current milestone's judge
 * in its input, and the judge's verdict moves it. Running a workstream is not this module's job;
 * it only defines one, and refuses a config that could loop with no cap, end with no verdict, or
 * move to a milestone that doesn't exist.
 */
import { getZodObjectShape, getZodTypeName, getZodUnionOptions } from "@flow-state-dev/core/helpers";
import type { BlockContext, BlockDefinition } from "@flow-state-dev/core/types";
import { z, type ZodTypeAny } from "zod";

/** What an act or judge block gets: everything it may read, so it runs anywhere, a test included. */
export const milestoneInputSchema = z.object({
  /** The workstream's name. */
  workstream: z.string(),
  /** The milestone running. */
  milestone: z.string(),
  /** What the workstream was opened with. */
  input: z.record(z.unknown()),
  /** How many times this milestone has run, counting this one. */
  round: z.number(),
  /** Why it's running: `"entered"`, the verdict that sent it here, or the event that started the turn. */
  reason: z.string(),
  /** The data of the event that started this turn, or null when no event did. */
  event: z.record(z.unknown()).nullable(),
  /** The line the milestone's act returned this round, for its judge; null while the act runs, or when the milestone has none. */
  did: z.string().nullable(),
});
export type MilestoneInput = z.infer<typeof milestoneInputSchema>;

/** What an act block returns: one line for the history of what was done. */
export const actOutputSchema = z.string();

/**
 * What a judge block returns: a verdict and why. A judge's own output schema narrows `verdict` to
 * the verdicts it can return (`judgementSchema.extend({ verdict: z.enum([...]) })`), so each one
 * is checked against the milestone's `verdicts` when the workstream is defined.
 */
export const judgementSchema = z.object({ verdict: z.string(), reason: z.string() });
export type Judgement = z.infer<typeof judgementSchema>;

/** An act: any block over the milestone input that returns a line for the history. */
export type ActBlock = BlockDefinition<typeof milestoneInputSchema, typeof actOutputSchema>;

/** A judge: any block over the milestone input that returns a judgement. */
export type JudgeBlock = BlockDefinition<
  typeof milestoneInputSchema,
  z.ZodObject<{ verdict: ZodTypeAny; reason: z.ZodString }>
>;

/**
 * Where a verdict goes: `"next"`, `"done"`, `"end"` (it ends not done, with the judge's reason, or
 * the note the person answered with), or `{ to }` a named milestone, forward or back. A move to the
 * milestone itself or one before it is a loop, and needs `maxRounds`: how many times the target
 * may run before the person is asked.
 */
export type VerdictMove = "next" | "done" | "end" | { to: string; maxRounds?: number };

/** One milestone: its work, its judge, and where each of the judge's verdicts goes. */
export interface MilestoneConfig {
  act?: ActBlock;
  judge?: JudgeBlock;
  verdicts?: Record<string, VerdictMove>;
  /**
   * The verdicts the person may answer this milestone's questions with (a judge's `ask`, or a loop
   * past its cap), each one of its `verdicts` or `next`. Absent: every one of its verdicts, and `next`.
   */
  answers?: readonly string[];
}

/** A question the workstream put to the person, as {@link WorkstreamConfig.onQuestion} reads it. */
export interface WorkstreamQuestion {
  readonly workstream: string;
  readonly milestone: string;
  /** What the workstream was opened with. */
  readonly input: Readonly<Record<string, unknown>>;
  readonly prompt: string;
  /** Set when a loop reached its cap: the milestone it would go back to, and its `maxRounds`. */
  readonly cap?: { readonly to: string; readonly maxRounds: number };
  /** The verdicts the person may answer with. */
  readonly answers: readonly string[];
}

/** The person's answer, as {@link WorkstreamConfig.onAnswer} reads it. */
export interface WorkstreamAnswer extends WorkstreamQuestion {
  readonly verdict: string;
  /** What the person wrote beside the verdict, or null. */
  readonly note: string | null;
}

/** A workstream's config: its name and its milestones, in key order. */
export interface WorkstreamConfig {
  name: string;
  milestones: Record<string, MilestoneConfig>;
  /**
   * Called in the workstream's session once the person is put a question, after the entry shows
   * it: an app tells someone who isn't watching the Inbox. Keep it safe to run again: a stop that
   * resumes may run it twice.
   */
  onQuestion?: (ctx: BlockContext, question: WorkstreamQuestion) => void | Promise<void>;
  /** Called in the workstream's session with the person's answer, before it moves the workstream. Safe to run again, as above. */
  onAnswer?: (ctx: BlockContext, answer: WorkstreamAnswer) => void | Promise<void>;
}

/** A checked workstream: its config, with the milestone order read once. */
export interface DefinedWorkstream extends WorkstreamConfig {
  order: readonly string[];
}

/** The verdicts every judge has without declaring them. */
const BUILT_IN_VERDICTS = ["wait", "ask"] as const;

/** Config keys a workstream doesn't take, refused by name with what to do instead. */
const RETIRED_KEYS: Record<string, string> = {
  on: "an outside event reaches the current milestone's judge in its input; write the event rule in the judge",
  opensOn: "an app opens a workstream from its own event; it is not part of the config",
};

/**
 * The verdicts a judge can return, from its output schema's `verdict`: the values of an enum, a
 * literal, or a union of them. Null when it accepts any string, or has no `verdict` at all. Read
 * by the schema's kind, not `instanceof`, so a schema from another copy of zod is read too.
 */
function declaredVerdicts(judge: JudgeBlock): string[] | null {
  const verdict = getZodObjectShape(judge.outputSchema as ZodTypeAny)?.verdict;
  return verdict ? valuesOf(verdict) : null;
}

function valuesOf(schema: ZodTypeAny): string[] | null {
  const kind = getZodTypeName(schema);
  if (kind === "ZodEnum") return [...((schema as z.ZodEnum<[string, ...string[]]>).options as string[])];
  if (kind === "ZodLiteral") {
    const value = (schema as z.ZodLiteral<unknown>).value;
    return typeof value === "string" ? [value] : null;
  }
  const options = getZodUnionOptions(schema);
  if (!options) return null;
  const values: string[] = [];
  for (const option of options) {
    const these = valuesOf(option);
    if (!these) return null;
    values.push(...these);
  }
  return values;
}

/**
 * Check a workstream's config and return it with its milestone order. Every mistake is reported at
 * once, in one error that names each milestone and verdict at fault: no milestones, an
 * integer-like milestone name, a move to an unknown milestone, a loop with no `maxRounds`, a
 * `maxRounds` below 1, a verdict named `wait` or `ask`, `verdicts` with no judge, a judge whose
 * verdicts aren't declared or have nowhere to go, and a last milestone with no judge.
 *
 * @throws Error naming every mistake, before anything runs.
 */
export function defineWorkstream(config: WorkstreamConfig): DefinedWorkstream {
  const order = Object.keys(config.milestones ?? {});
  const problems: string[] = [];

  for (const key of Object.keys(config)) {
    const why = RETIRED_KEYS[key];
    if (why) problems.push(`"${key}" is not a workstream key: ${why}`);
  }
  if (order.length === 0) problems.push("it has no milestones");

  order.forEach((name, index) => {
    const milestone = config.milestones[name]!;
    const at = `milestone "${name}"`;
    if (/^\d+$/.test(name)) problems.push(`${at}'s name looks like a number, which breaks key order`);

    const verdicts = Object.entries(milestone.verdicts ?? {});
    if (!milestone.judge && verdicts.length > 0) {
      problems.push(`${at} has verdicts but no judge to return them`);
    }
    if (milestone.answers !== undefined) {
      if (milestone.answers.length === 0) problems.push(`${at} lists no answers: leave answers out to offer every verdict`);
      for (const answer of milestone.answers) {
        if (answer !== "next" && !Object.hasOwn(milestone.verdicts ?? {}, answer)) problems.push(`${at}'s answer "${answer}" isn't one of its verdicts`);
      }
    }

    for (const [verdict, move] of verdicts) {
      const where = `${at}'s verdict "${verdict}"`;
      if ((BUILT_IN_VERDICTS as readonly string[]).includes(verdict)) {
        problems.push(`${where} is built in and can't be redefined`);
      }
      if (typeof move !== "object") continue;
      const to = order.indexOf(move.to);
      if (to < 0) {
        problems.push(`${where} goes to unknown milestone "${move.to}"`);
        continue;
      }
      if (move.maxRounds === undefined) {
        if (to <= index) problems.push(`${where} goes back to "${move.to}" with no maxRounds`);
      } else if (!Number.isInteger(move.maxRounds) || move.maxRounds < 1) {
        problems.push(`${where} has maxRounds ${move.maxRounds}; it must be a whole number, 1 or more`);
      }
    }

    if (milestone.judge) {
      const returns = declaredVerdicts(milestone.judge);
      if (!returns) {
        problems.push(
          `${at}'s judge "${milestone.judge.name}" doesn't declare its verdicts: give its output's verdict a z.enum of them`,
        );
      } else {
        for (const verdict of returns) {
          const known = (BUILT_IN_VERDICTS as readonly string[]).includes(verdict) || Object.hasOwn(milestone.verdicts ?? {}, verdict);
          if (!known) problems.push(`${at}'s judge can return "${verdict}", which isn't in its verdicts`);
        }
      }
    }
  });

  const last = order[order.length - 1];
  if (last !== undefined && !config.milestones[last]!.judge) {
    problems.push(`the last milestone, "${last}", has no judge, so the workstream would end on an act alone`);
  }

  if (problems.length > 0) {
    throw new Error(`workstream "${config.name}" can't be defined:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }
  return { ...config, order };
}
