// FIX-2081, rule 13.
/**
 * A coordinator's configuration: what its `WORKER.md` (or a user's row) may
 * set on top of the settings of the turn it runs (the built-in agent's: its
 * model, tools, skills and mixins).
 *
 * - `delegates`: the defaults each conversation starts from, the worker
 *   contract's key (`workerConfigSchema()`), which any worker may list.
 *   Copied into the conversation when its delegates are changed or its first
 *   message is routed; never written back.
 * - `routing`: how a post finds its delegates. `judgment` (the default) is the
 *   coordinator's own turn deciding; `best-fit` is one evaluator call;
 *   `round-robin` is the next delegate in list order; `everyone` is each
 *   delegate.
 * - `fallback`: the delegate a post best fit can't place goes to. One of
 *   `delegates`.
 * - `minConfidence`: under `best-fit` only, the lowest confidence, from 0 to
 *   1, at which a delegate pick is used. No default: without it, any pick is.
 * - `editsOwnDelegates`: whether the coordinator's model gets
 *   `addDelegate`, `removeDelegate` and `setFallback` and may change its own
 *   delegates. Default `false`: only the user changes them.
 * - `rounds`: how many times an answer goes back out. Zero by default, at most
 *   {@link MAX_ROUNDS}.
 * - `inferredWork`: what the coordinator may do with an event nobody asked it
 *   about (one no other subscription heard). `off` lands it as a line and
 *   runs no model; `observe` (the default) runs its turn, and every task it
 *   files waits on the user's yes in the Inbox; `auto` runs the turn as any
 *   other. An event that asks the app's agent runs in every mode. Read at the
 *   turn, so a change applies to the next one.
 * - `model`, `tools`, `skills` and the rest: the agent turn's own, read the
 *   same way an `agent` worker's are.
 */
import { z } from "zod";
import { workerConfigSchema } from "../worker-config";
import { INFERRED_WORK_MODES, MAX_ROUNDS } from "./coordinator-keys";

/** How a `minConfidence:` out of range is refused. */
const MIN_CONFIDENCE_RANGE = "minConfidence must be a number from 0 to 1";

/** The routing policies a coordinator can name. */
export const COORDINATOR_ROUTING = ["judgment", "best-fit", "round-robin", "everyone"] as const;

export type CoordinatorRouting = (typeof COORDINATOR_ROUTING)[number];

/**
 * Whether a coordinator on `routing` runs a turn of its own on what reaches
 * it: judgment always does, and best fit does when it picks the coordinator
 * or misses. Round robin and everyone hand every line to delegates and never
 * run it. A routing this doesn't know is read as the default, judgment.
 */
export function coordinatorRunsOwnTurn(routing: unknown): boolean {
  const known = (COORDINATOR_ROUTING as readonly unknown[]).includes(routing) ? (routing as CoordinatorRouting) : "judgment";
  return known === "judgment" || known === "best-fit";
}

/**
 * A coordinator's configuration schema: the settings of the turn it runs plus
 * its own. On the `coordinator` flow the base is the built-in agent's settings
 * (its model, tools, skills and mixins), since its judgment is the
 * agent's turn; with no base, the worker contract and a `model`.
 */
export function coordinatorConfigSchema<TBase extends z.AnyZodObject>(base?: TBase) {
  return (base ?? workerConfigSchema().extend({ model: z.string().min(1).optional() })).extend(coordinatorShape());
}

/** The keys a coordinator adds to its turn's settings. Its `delegates` are the worker contract's. */
function coordinatorShape() {
  return {
    routing: z.enum(COORDINATOR_ROUTING).default("judgment"),
    fallback: z.string().min(1).optional(),
    editsOwnDelegates: z.boolean().default(false),
    minConfidence: z
      .number({ invalid_type_error: MIN_CONFIDENCE_RANGE })
      .min(0, { message: MIN_CONFIDENCE_RANGE })
      .max(1, { message: MIN_CONFIDENCE_RANGE })
      .optional(),
    rounds: z
      .number()
      .int()
      .min(0)
      .max(MAX_ROUNDS, { message: `rounds can be at most ${MAX_ROUNDS}` })
      .default(0),
    inferredWork: z.enum(INFERRED_WORK_MODES).default("observe")
  };
}

/** The keys every coordinator configuration carries, whatever its base. */
export type CoordinatorConfig = z.infer<z.ZodObject<ReturnType<typeof coordinatorShape>>> & {
  // FIX-2081 D2.
  /** Its default delegates, or `"all"`: the whole roster, read per call. */
  delegates: string[] | "all";
  model?: string;
  instructions?: string;
};

/**
 * What a configuration's schema can't check across keys: the fallback must be
 * one of the defaults, no default is named twice, and a floor is set only
 * where best fit reads it.
 *
 * @returns Each problem; empty when there is none.
 */
export function coordinatorConfigProblems(
  config: Pick<CoordinatorConfig, "delegates" | "fallback"> & Partial<Pick<CoordinatorConfig, "routing" | "minConfidence">>
): string[] {
  const problems: string[] = [];
  // `all` names no one twice, and its fallback is any worker the roster has when it is read.
  if (!Array.isArray(config.delegates)) return problems;
  const named = config.delegates;
  const twice = named.filter((name, index) => named.indexOf(name) !== index);
  if (twice.length > 0) {
    problems.push(`names ${[...new Set(twice)].map((name) => `"${name}"`).join(", ")} twice in \`delegates:\``);
  }
  if (config.fallback !== undefined && !named.includes(config.fallback)) {
    problems.push(`names "${config.fallback}" as \`fallback:\`, which isn't one of its \`delegates:\``);
  }
  if (config.minConfidence !== undefined && config.routing !== "best-fit") {
    problems.push("sets `minConfidence:`, which only `routing: best-fit` reads");
  }
  return problems;
}
