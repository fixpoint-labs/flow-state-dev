/**
 * A work item type: what one kind of work is, how to read it at its source, and when it's closed.
 * A kit writes one with `defineWorkItemType` and puts it in the `types` slot under its name.
 */
import type { BlockDefinition } from "@flow-state-dev/core/types";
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

/** What {@link defineWorkItemType} takes. */
export interface WorkItemTypeConfig<TFacts extends z.ZodTypeAny = z.ZodTypeAny, TOutcome extends string = string> {
  /** Lower-case words joined by dashes. Part of every item's stored id, so it never changes. */
  readonly name: string;
  /** What this kind of work is, in a sentence or two. */
  readonly description: string;
  /** What an item keeps from its source. Anyone in the org can read it, so only what a badge and a panel need. */
  readonly facts: TFacts;
  /** The ways an item can close. `cancelled` is built in. */
  readonly outcomes: readonly [TOutcome, ...TOutcome[]];
  /**
   * Reads the source as whoever is looking. It answers `failed` for what it expects to go wrong,
   * "not found" included: a failed look never closes an item. A type that listens to its source
   * gives a function, which builds the block from Workforce's installation.
   */
  readonly look: LookBlock | ((installation: WorkerInstallation) => LookBlock);
  /** Facts in; one of `outcomes`, or null for "not yet". Null after an outcome opens the item again. */
  readonly accept: BlockDefinition<any, any>;
}

/** A checked type, as {@link defineWorkItemType} returns it. */
export type DefinedWorkItemType<TFacts extends z.ZodTypeAny = z.ZodTypeAny, TOutcome extends string = string> = Readonly<
  WorkItemTypeConfig<TFacts, TOutcome>
>;

const TYPE_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

const defined = new WeakSet<object>();

/** Whether `value` came from {@link defineWorkItemType}. */
export const isWorkItemType = (value: unknown): value is DefinedWorkItemType => typeof value === "object" && value !== null && defined.has(value);

/**
 * Define a kind of work.
 *
 * @throws Error when the name isn't lower-case words joined by dashes, or the outcomes are none or
 *   name `cancelled`.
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
  const type = Object.freeze({ ...config });
  defined.add(type);
  return type;
}
