/**
 * A work item type: what one kind of work is, how to read it at its source, and when it's closed.
 * A kit writes one with `defineWorkItemType` and puts it in the `types` slot under its name.
 */
import type { DeclaredResources } from "@flow-state-dev/core";
import type { BlockContext, BlockDefinition } from "@flow-state-dev/core/types";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { z } from "zod";

/** What a type's `look` block takes. */
export const lookInputSchema = z.object({
  /** Which one it is, as the type's source names it: a pull request's `owner/repo#42`. */
  key: z.string(),
  /** The item's own session, for a type that listens to its source. Null when the user looking isn't the one the item is for. */
  session: z.string().nullable(),
});
/** {@link lookInputSchema}'s type. */
export type LookInput = z.infer<typeof lookInputSchema>;

/** What a type's `look` block answers: the facts its source gave, or why it couldn't read them, in a plain sentence. */
export type LookAnswer<TFacts = unknown> = { facts: TFacts } | { failed: string };

/** A type's `look` block: {@link LookInput} in, {@link LookAnswer} out. */
export type LookBlock = BlockDefinition<any, any>;

/** A block, or a function that builds it from Workforce's installation, for one that files a hired worker's task or listens to something. */
export type Built = BlockDefinition<any, any> | ((installation: WorkerInstallation) => BlockDefinition<any, any>);

/** The block a {@link Built} is. */
export const builtBlock = (block: Built, installation: WorkerInstallation): BlockDefinition<any, any> => (typeof block === "function" ? block(installation) : block);

/** The work of a step, and how anyone can tell it's done. Leave `judge` out and it's done once the act did something. */
export interface StepConfig {
  /** `milestoneInputSchema` in, `actOutputSchema` out: `planOutputSchema` for a plan. */
  readonly act?: Built;
  /** `milestoneInputSchema` in, `judgementSchema` out. It runs each time something happens, so it can also pass what nobody here did. */
  readonly judge?: Built;
}

/** One milestone. */
export interface MilestoneConfig extends StepConfig {
  /** How many times its act may run. {@link DEFAULT_ROUNDS} when left out. */
  readonly rounds?: number;
  /** What happens when that's used up and it still isn't met: the user is asked, which is the default, the next milestone starts with this one still open, or a block says which (`milestoneInputSchema` in, `afterRoundsSchema` out). */
  readonly afterRounds?: "ask" | "moveOn" | Built;
}

/** What {@link defineWorkItemType} takes. */
export interface WorkItemTypeConfig<TFacts extends z.ZodTypeAny = z.ZodTypeAny, TOutcome extends string = string> {
  /** Lower-case words joined by dashes. Part of every item's stored id, so it never changes. */
  readonly name: string;
  /** What this kind of work is, in a sentence or two. */
  readonly description: string;
  /** What an item of this type should lead to, when nobody has written its goal. */
  readonly goal?: string;
  /** What an item of this type holds beside what every item does. Each write is checked against them. */
  readonly fields?: z.ZodRawShape;
  /** The types it may sit under, by name. Left out: any. */
  readonly parents?: readonly string[];
  /** What an item keeps from its source. Anyone in the org can read it, so only what a badge and a panel need. Left out with `look`, for work with no outside source. */
  readonly facts?: TFacts;
  /** What an item of this type begins with, when nobody says. */
  readonly priority?: "P0" | "P1" | "P2" | "P3";
  /** The ways an item can close. `cancelled` is built in. */
  readonly outcomes: readonly [TOutcome, ...TOutcome[]];
  /**
   * Reads the source as whoever is looking. The work already exists there, so its items start in
   * progress, and only the source closes them. It answers `failed` for what it expects to go wrong,
   * "not found" included: a failed look never closes an item. A type that listens to its source
   * gives a function, which builds the block from Workforce's installation.
   */
  readonly look?: LookBlock | ((installation: WorkerInstallation) => LookBlock);
  /**
   * Facts in, or the item itself for a type with no source. One of `outcomes` out, or null for "not
   * yet", or `{ notYet }` with what's missing: once every milestone is done, that sends the item
   * back to its plan. For a type with a source, null after an outcome opens the item again.
   */
  readonly accept: Built;
  /**
   * What its finished work is, for a model that judges it, or judges the item above it: `workInputSchema` in and
   * `workOutputSchema` out. A pull request's is its diff and its checks. Left out: what its tasks answered and changed.
   */
  readonly work?: Built;
  /**
   * Whether the user is told or asked, when its orchestrator changes the criteria: `escalateInputSchema` in and
   * `escalateOutputSchema` out. With it, the orchestrator may change them, once a check has found that the goal is still
   * met and that nothing was dropped for being hard. Left out: only a user changes them.
   */
  readonly escalate?: Built;
  /** The outcomes that leave whatever waited on it without what it waited for, such as a pull request that closed unmerged. Their users are then asked. Cancelled always does. */
  readonly endsShort?: readonly NoInfer<TOutcome>[];
  /** Runs when somebody's item has to wait on one of these, as that user, so that its end is heard. It may run again each time they wait. */
  readonly onWaited?: { readonly run: (ctx: BlockContext, key: string) => Promise<void>; readonly resources: DeclaredResources };
  /** What its orchestrator should know when a user talks to it. */
  readonly instructions?: string;
  /** How an agreed item gets its plan. Left out: it goes straight to its milestones. */
  readonly plan?: StepConfig;
  /** The way from started to finished, in this order. The item is read again at each step, so its milestone is never the run's to keep. */
  readonly milestones?: Readonly<Record<string, MilestoneConfig>>;
  /** The fields that hold a choice of the user the item is for, such as an answer to its question. Nobody else can change them. Any other field is anybody's in the org. */
  readonly userOnly?: readonly string[];
  /** What its orchestrator can do for a user who talks to it, beside the tools every orchestrator has. A plain list, never a function. */
  readonly tools?: readonly BlockDefinition<any, any>[];
}

/** A checked type, as {@link defineWorkItemType} returns it. */
export type DefinedWorkItemType<TFacts extends z.ZodTypeAny = z.ZodTypeAny, TOutcome extends string = string> = Readonly<
  WorkItemTypeConfig<TFacts, TOutcome>
>;

/** What a type's `work` block takes: the item whose finished work it reads. */
export const workInputSchema = z.object({ type: z.string(), key: z.string() });
/** What a `work` block answers: the work itself, whole, or why it can't be read. */
export const workOutputSchema = z.union([z.object({ failed: z.string().min(1) }), z.object({ work: z.string() })]);

/** What an `escalate` block takes. */
export const escalateInputSchema = z.object({
  /** What's about to happen. */
  what: z.string(),
  why: z.string(),
  goal: z.string(),
  priority: z.string().nullable(),
  /** How many items wait on this one. */
  waiting: z.number().int(),
});
/** What an `escalate` block answers. `flag` waits for the user, as `ask` does. */
export const escalateOutputSchema = z.object({ then: z.enum(["carryOn", "tell", "flag", "ask"]), reason: z.string().min(1) });

/** Whether `type` reads an outside source, which then decides when its items close. */
export const readsSource = (type: DefinedWorkItemType): type is DefinedWorkItemType & Required<Pick<WorkItemTypeConfig, "facts" | "look">> =>
  type.look !== undefined && type.facts !== undefined;

/** How many times a milestone may run when its type doesn't say. */
export const DEFAULT_ROUNDS = 10;
/** The name the plan's rounds are kept under, so no milestone may take it. */
export const PLAN = "plan";

/** What's wrong with a type's milestones, or nothing. */
function problemsOf({ plan, milestones, tools }: WorkItemTypeConfig<any, any>): string[] {
  const problems: string[] = [];
  if (tools !== undefined && !Array.isArray(tools)) problems.push("`tools` is a plain list of blocks, never a function: what they store has to be known when the app starts");
  if (plan !== undefined && plan.act === undefined) problems.push("its plan has no `act` to write it");
  if (milestones !== undefined && Object.keys(milestones).length === 0) problems.push("its `milestones` are none: leave them out instead");
  for (const [name, { act, judge, rounds, afterRounds }] of Object.entries(milestones ?? {})) {
    const at = `milestone "${name}"`;
    if (name === PLAN) problems.push(`${at} is the plan's own name`);
    // Object keys that look like numbers come first, whatever order they were written in.
    if (/^\d+$/.test(name)) problems.push(`${at} looks like a number, which would change the order`);
    if (act === undefined && judge === undefined) problems.push(`${at} has neither an act nor a judge`);
    if (act === undefined && (rounds !== undefined || afterRounds !== undefined)) problems.push(`${at} counts rounds, and has no act to run again`);
    if (rounds !== undefined && (!Number.isInteger(rounds) || rounds < 1)) problems.push(`${at} has ${rounds} rounds; it takes a whole number, 1 or more`);
    if (typeof afterRounds === "string" && afterRounds !== "ask" && afterRounds !== "moveOn") problems.push(`${at} has \`afterRounds: "${afterRounds as string}"\`; it takes "ask", "moveOn" or a block`);
  }
  return problems;
}

const TYPE_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

const defined = new WeakSet<object>();

/** Whether `value` came from {@link defineWorkItemType}. */
export const isWorkItemType = (value: unknown): value is DefinedWorkItemType => typeof value === "object" && value !== null && defined.has(value);

/**
 * Define a kind of work.
 *
 * @throws Error when the name isn't lower-case words joined by dashes, the outcomes are none or
 *   name `cancelled`, it has only one of `facts` and `look`, or its plan, a milestone or its tools
 *   can't work as they're written.
 */
export function defineWorkItemType<TFacts extends z.ZodTypeAny, const TOutcome extends string>(
  config: WorkItemTypeConfig<TFacts, TOutcome>,
): DefinedWorkItemType<TFacts, TOutcome> {
  const refuse = (why: string): never => {
    throw new Error(`work item type "${config.name}": ${why}`);
  };
  if (!TYPE_NAME.test(config.name)) refuse("a name is lower-case words joined by dashes");
  if (config.outcomes.length === 0) refuse("it has no outcomes, so its items could never close");
  if ((config.outcomes as readonly string[]).includes("cancelled")) refuse("`cancelled` is built in, so it can't be one of the outcomes");
  if ((config.facts === undefined) !== (config.look === undefined)) refuse("`facts` and `look` go together: one says what the other reads");
  const problems = problemsOf(config);
  if (problems.length > 0) refuse(problems.join("; "));
  const type = Object.freeze({ ...config });
  defined.add(type);
  return type;
}
