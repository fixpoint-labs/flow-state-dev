/**
 * A hook, placed as a block: `h.block` (the default placement) and
 * `h.handler()` (a placement that decides).
 *
 * A hook block is a handler. Its fills are known only when a flow is built
 * (the block that places it, then kit fills), so it reads them at run time
 * from the flow (`ctx._hookFills`) and runs each through `hook(fill, value)`,
 * the one way to run a fill: refused unless the block is one of this
 * placement's fills, checked against the hook's schemas, and run through the
 * child runner as a traced child of the hook block, at `fill[<name>][<n>]`.
 * A fill that fails writes one `warn` to the request's logger before
 * `hook()` rethrows.
 *
 * The default block applies the default rules: on an observe-only hook it
 * runs every fill and passes its input on (with several fills, a failure is
 * logged and the next runs; with one, it fails the block); on a hook with an
 * `outputSchema` it returns its one fill's answer, or the schema's defaults
 * when nothing fills it. `defineFlow` refuses the rest at build
 * (`hooks/resolve.ts`).
 */
import type { ZodTypeAny, z } from "zod";
import type {
  BlockContext,
  BlockDefinition,
  DeclaredResourceEntry,
  InferBlockResources,
  InferFlowConfigFromSchema,
  InferStateFromSchema
} from "../types/block";
import type { AnyResourceRef } from "../types/resource";
import type {
  InferCapabilities,
  InferCapabilityOwnState,
  InferCapabilityResources,
  InferCapabilitySequencerState,
  InferCapabilitySessionState,
  MergeTargetSchemas,
  Prettify,
  UsesEntry
} from "../capability/types";
import type { HookDefinition } from "../hooks/define-hook";
import { SuspensionError } from "../errors/suspension-error";
import { errorText } from "@flow-state-dev/contracts/helpers/error-text";
import { blockPathBranch, extendBlockPath, ROOT_BLOCK_PATH } from "./internal/block-instance-id";
import type { HandlerConfig } from "./handler";
import { buildHandler } from "./internal/build-handler";
import { executeBlock as executeChildBlock } from "./sequencer";
import { blockPathHook } from "../hooks/raise";

/** What a fill of a hook returns to `hook()`: the hook's `outputSchema` output, or nothing on an observe-only hook. */
export type HookAnswer<TOutputSchema extends ZodTypeAny | undefined> = TOutputSchema extends ZodTypeAny ? z.output<TOutputSchema> : void;

/** The schema a hook block's output is typed from: the hook's `outputSchema`, else its `inputSchema` (it passes the value on). */
export type HookOutputSchemaOf<TSchema extends ZodTypeAny, TOutputSchema extends ZodTypeAny | undefined> =
  TOutputSchema extends ZodTypeAny ? TOutputSchema : TSchema;

/** The default placement of a hook. */
export type HookBlock<TSchema extends ZodTypeAny, TOutputSchema extends ZodTypeAny | undefined> = BlockDefinition<
  TSchema,
  HookOutputSchemaOf<TSchema, TOutputSchema>
>;

/** The third argument of a hook handler's `execute`: this placement's fills, and the one way to run one. */
export type HookPlacement<TSchema extends ZodTypeAny, TOutputSchema extends ZodTypeAny | undefined> = {
  /** This placement's fills, in order: the placing block's `hooks`, its `uses` capabilities, then kit fills. */
  readonly fills: readonly BlockDefinition<any, any>[];
  /**
   * Run `fill` with `value`, as a traced child of this hook block, and return
   * its answer (checked against the hook's `outputSchema`; nothing on an
   * observe-only hook). Refuses a block not in `fills`. A fill that throws or
   * answers the wrong shape is logged once on the request's logger, then
   * rethrown.
   */
  hook(fill: BlockDefinition<any, any>, value: z.input<TSchema>): Promise<HookAnswer<TOutputSchema>>;
};

/**
 * `h.handler()`'s config: what `handler()` takes, and an `execute` that also
 * gets the placement. `name` defaults to the hook's name; `inputSchema` to the
 * hook's (a placement that raises the point mid-work may take another input:
 * `hook(fill, value)` still checks `value` against the hook's); `outputSchema`
 * to the hook's, else the hook's `inputSchema`.
 */
export type HookHandlerConfig<
  TSchema extends ZodTypeAny,
  THookOutputSchema extends ZodTypeAny | undefined,
  TInputSchema extends ZodTypeAny,
  TOutputSchema extends ZodTypeAny,
  TRequestStateSchema extends ZodTypeAny | undefined,
  TSessionStateSchema extends ZodTypeAny | undefined,
  TUserStateSchema extends ZodTypeAny | undefined,
  TOrgStateSchema extends ZodTypeAny | undefined,
  TSequencerStateSchema extends ZodTypeAny | undefined,
  TResourceDefs extends Record<string, DeclaredResourceEntry> | undefined,
  TUses extends readonly UsesEntry[],
  TStateSchema extends ZodTypeAny | undefined,
  TFlowConfigSchema extends ZodTypeAny | undefined,
  TRequestState extends object = InferStateFromSchema<TRequestStateSchema>,
  TSessionState extends object = Prettify<InferStateFromSchema<TSessionStateSchema> & InferCapabilitySessionState<TUses>>,
  TUserState extends object = InferStateFromSchema<TUserStateSchema>,
  TOrgState extends object = InferStateFromSchema<TOrgStateSchema>,
  TSequencerState extends object = Prettify<InferStateFromSchema<TSequencerStateSchema> & InferCapabilitySequencerState<TUses>>,
  TResources extends Record<string, AnyResourceRef> = Prettify<InferBlockResources<undefined, TResourceDefs> & InferCapabilityResources<TUses>>,
  TSelfState extends object = Prettify<InferStateFromSchema<TStateSchema> & InferCapabilityOwnState<TUses>>
> = Omit<
  HandlerConfig<
    TInputSchema, TOutputSchema, z.infer<TInputSchema>, z.infer<TOutputSchema>,
    TRequestStateSchema, TSessionStateSchema, TUserStateSchema, TOrgStateSchema, TSequencerStateSchema, undefined,
    TResourceDefs, undefined, TUses
  >,
  "name" | "inputSchema" | "outputSchema" | "execute" | "requestStateSchema" | "sessionStateSchema" | "userStateSchema" | "orgStateSchema" | "sequencerStateSchema" | "resources" | "uses" | "stateSchema" | "flowConfigSchema"
> & {
  /** The placement's block name. Default: the hook's name. `.at(name)` reaches a placement by it. */
  name?: string;
  /** What this placement takes from the chain. Default: the hook's `inputSchema`. */
  inputSchema?: TInputSchema;
  /** What this placement returns to the chain. Default: the hook's `outputSchema`, else its `inputSchema`. */
  outputSchema?: TOutputSchema;
  requestStateSchema?: TRequestStateSchema;
  sessionStateSchema?: TSessionStateSchema;
  userStateSchema?: TUserStateSchema;
  orgStateSchema?: TOrgStateSchema;
  sequencerStateSchema?: TSequencerStateSchema;
  resources?: TResourceDefs;
  uses?: TUses;
  stateSchema?: TStateSchema;
  flowConfigSchema?: TFlowConfigSchema;
  execute: (
    input: z.infer<TInputSchema>,
    ctx: BlockContext<
      TRequestState, TSessionState, TUserState, TOrgState, TResources, TSequencerState, unknown,
      MergeTargetSchemas<undefined, TUses>, InferCapabilities<TUses>, TSelfState, InferStateFromSchema<undefined>, InferFlowConfigFromSchema<TFlowConfigSchema>
    >,
    placement: HookPlacement<TSchema, THookOutputSchema>
  ) => Promise<z.infer<TOutputSchema>> | z.infer<TOutputSchema>;
};

/** `h.handler`: a placement of the hook that decides what it runs and returns. */
export type HookHandlerBuilder<TSchema extends ZodTypeAny, THookOutputSchema extends ZodTypeAny | undefined> = <
  TInputSchema extends ZodTypeAny = TSchema,
  TOutputSchema extends ZodTypeAny = HookOutputSchemaOf<TSchema, THookOutputSchema>,
  TRequestStateSchema extends ZodTypeAny | undefined = undefined,
  TSessionStateSchema extends ZodTypeAny | undefined = undefined,
  TUserStateSchema extends ZodTypeAny | undefined = undefined,
  TOrgStateSchema extends ZodTypeAny | undefined = undefined,
  TSequencerStateSchema extends ZodTypeAny | undefined = undefined,
  TResourceDefs extends Record<string, DeclaredResourceEntry> | undefined = undefined,
  const TUses extends readonly UsesEntry[] = readonly [],
  TStateSchema extends ZodTypeAny | undefined = undefined,
  TFlowConfigSchema extends ZodTypeAny | undefined = undefined
>(
  config: HookHandlerConfig<
    TSchema, THookOutputSchema, TInputSchema, TOutputSchema,
    TRequestStateSchema, TSessionStateSchema, TUserStateSchema, TOrgStateSchema, TSequencerStateSchema,
    TResourceDefs, TUses, TStateSchema, TFlowConfigSchema
  >
) => BlockDefinition<TInputSchema, TOutputSchema>;

/**
 * A fill's path segment under its hook block: `fill[<fill name>][<n>]`, where
 * `n` counts earlier calls of that fill name in this run of the hook block.
 * Keyed by name, as a tool call is, so a fill a later deploy adds never lands
 * on an earlier fill's recorded output when a request resumes. The name is
 * escaped as a branch name is (`blockPathBranch`'s escaping, reused).
 */
function blockPathFill(fillName: string, call: number): string {
  return `fill${blockPathBranch(fillName).slice("branch".length)}[${call}]`;
}

/** The message a failed fill writes, once, on the request's logger. */
export const HOOK_FILL_FAILED = "[flow-state] a hook fill failed";

/** The first issue of a failed parse, for a message. */
function issueOf(error: z.ZodError): string {
  const issue = error.issues[0];
  const at = issue === undefined || issue.path.length === 0 ? "" : ` at "${issue.path.join(".")}"`;
  return `${at}: ${issue?.message ?? "schema validation failed"}`;
}

/**
 * The placement a hook block's `execute` runs with: its fills, read from the
 * flow, and `hook()`, which counts calls per fill name for this run only.
 * `runParsed` runs a fill with a value already parsed by the hook's
 * `inputSchema`: the default block's own input, which `buildBlock` parsed once.
 * A second parse would refuse a non-idempotent transform. The path is counted
 * before the first `await`, so concurrent calls never share one.
 */
function placementOf(
  hook: HookDefinition<any, any>,
  ctx: BlockContext,
  self: BlockDefinition<any, any>
): HookPlacement<ZodTypeAny, ZodTypeAny | undefined> & { runParsed(fill: BlockDefinition<any, any>, parsed: unknown): Promise<unknown> } {
  const { fills, placedBy } = ctx._hookFills?.(self) ?? { fills: [] };
  const base = ctx._blockIdentity?.blockPath ?? ROOT_BLOCK_PATH;
  const calls = new Map<string, number>();
  const report = (fill: BlockDefinition<any, any>, error: unknown): void => {
    ctx._reportHookFill?.({
      requestId: ctx.request?.identity?.id,
      point: hook.name,
      fill: fill.name,
      ...(placedBy !== undefined ? { raisedBy: placedBy } : {}),
      error: errorText(error)
    });
  };
  const runParsed = async (fill: BlockDefinition<any, any>, parsed: unknown): Promise<unknown> => {
    if (!fills.includes(fill)) {
      throw new Error(
        `Hook block "${self.name}" called hook() with block "${fill?.name}", which is not one of hook "${hook.name}"'s fills here. ` +
          "hook() runs only a block from this placement's fills."
      );
    }
    const call = calls.get(fill.name) ?? 0;
    calls.set(fill.name, call + 1);
    let output: unknown;
    try {
      output = await executeChildBlock(fill, parsed, ctx, extendBlockPath(base, blockPathFill(fill.name, call)));
    } catch (error) {
      if (!(error instanceof SuspensionError)) report(fill, error);
      throw error;
    }
    if (hook.outputSchema === undefined) return undefined;
    const answer = (hook.outputSchema as ZodTypeAny).safeParse(output);
    if (!answer.success) {
      const error = new Error(`Fill "${fill.name}" of hook "${hook.name}" answered a value the hook's outputSchema refuses${issueOf(answer.error)}`);
      report(fill, error);
      throw error;
    }
    return answer.data;
  };
  return {
    fills,
    runParsed,
    // A value a `.handler()` built: checked against the hook's inputSchema here.
    async hook(fill, value) {
      const input = hook.inputSchema.safeParse(value);
      if (!input.success) {
        throw new Error(`Hook block "${self.name}" raised hook "${hook.name}" with a value its inputSchema refuses${issueOf(input.error)}`);
      }
      return runParsed(fill, input.data) as never;
    }
  };
}

/**
 * `h.block`: run this placement's fills by the default rules. Each call makes
 * a new block, so each placement is a block of its own and gets its own fills.
 *
 * @internal
 */
export function hookBlockOf(hook: HookDefinition<any, any>): BlockDefinition<any, any> {
  return buildHandler(
    { name: hook.name, inputSchema: hook.inputSchema, outputSchema: hook.outputSchema, execute: () => undefined },
    {
      hookPlacement: { hook, isDefault: true },
      execute: async (input, ctx, self) => {
        // `input` is already parsed by the hook's inputSchema: fills get it as it is.
        const { fills, runParsed: run } = placementOf(hook, ctx, self);
        if (hook.outputSchema !== undefined) {
          // More than one fill is refused at build: one answer, or the schema's defaults.
          if (fills.length === 0) return (hook.outputSchema as ZodTypeAny).parse({});
          return run(fills[0]!, input);
        }
        // One fill: its failure is the point's failure.
        if (fills.length === 1) {
          await run(fills[0]!, input);
          return input;
        }
        // Several: a failure is logged in `hook()`, and the next fill runs.
        for (const fill of fills) {
          try {
            await run(fill, input);
          } catch (error) {
            if (error instanceof SuspensionError) throw error;
          }
        }
        return input;
      }
    }
  );
}

/**
 * `h.handler(config)`: a placement whose `execute` decides, with this
 * placement's fills and `hook()`.
 *
 * @internal
 */
export function hookHandlerOf(hook: HookDefinition<any, any>, config: HookHandlerConfig<any, any, any, any, any, any, any, any, any, any, any, any, any>): BlockDefinition<any, any> {
  if (typeof config?.execute !== "function") {
    throw new Error(`${hook.name}.handler(): needs an execute(input, ctx, { fills, hook }).`);
  }
  // The author's execute, read at the widest context: it runs with this block's own.
  const authored = config.execute as (input: unknown, ctx: BlockContext, placement: HookPlacement<ZodTypeAny, ZodTypeAny | undefined>) => unknown;
  return buildHandler(
    {
      ...config,
      name: config.name ?? hook.name,
      inputSchema: config.inputSchema ?? hook.inputSchema,
      outputSchema: config.outputSchema ?? hook.outputSchema,
      execute: () => undefined
    },
    {
      hookPlacement: { hook, isDefault: false },
      execute: (input, ctx, self) => {
        // Only `fills` and `hook()`: a handler's values are its own, so each is parsed.
        const { fills, hook: raise } = placementOf(hook, ctx, self);
        return authored(input, ctx, { fills, hook: raise });
      }
    }
  );
}

// FIX-3143 D1.
/**
 * Raise a hook block a collection carries (`DefinedResourceCollection.__hookBlocks`)
 * from `ctx`'s block: run it as a traced child of that block, through the
 * child runner `hook(fill, value)` uses, at `hook[<name>][<key>…]` under it
 * (`blockPathHook`). `key` names what the raise is about (a board, a task, an
 * attempt), so a durable replay of the same raise finds its recorded run, and
 * two raises in one block never share a path. The block checks `value`
 * against its hook's `inputSchema` and runs its fills by the default rules.
 *
 * Throws what the block throws: the caller decides whether a failed fill
 * fails its own work.
 *
 * @internal
 */
export async function raiseCarriedHook(
  ctx: BlockContext,
  block: BlockDefinition<any, any>,
  value: unknown,
  key: readonly string[]
): Promise<void> {
  const hook = block.hookPlacement?.hook;
  if (hook === undefined) throw new Error(`raiseCarriedHook: block "${block.name}" is no hook block.`);
  await executeChildBlock(block, value, ctx, extendBlockPath(ctx._blockIdentity?.blockPath ?? ROOT_BLOCK_PATH, blockPathHook(hook.name, key)));
}
