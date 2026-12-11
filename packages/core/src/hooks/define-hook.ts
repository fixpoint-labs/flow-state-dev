/**
 * Hooks: a named point, placed in a flow as a block, which blocks fill.
 *
 * `defineHook` makes the point: a name, the schema of the value it is raised
 * with and, when its fills answer, the schema of what they return
 * (`outputSchema`). A flow places it with the sequencer's own verbs:
 * `.tap(h.block)`, `.sideChain(h.block)`, `.step(h.block)`, or a
 * `h.handler()` for a placement that decides. The block that places it fills
 * it from its config (`hooks: { [name]: [blocks] }`) and the capabilities in
 * its `uses`; a kit's fills come after. `defineFlow` resolves every fill as
 * the flow is built; the hook block runs them as its traced children.
 */
import type { ZodTypeAny, z } from "zod";
import type { BlockDefinition } from "../types/block";
import type { HookBlock, HookHandlerBuilder } from "../blocks/hook-block";

/**
 * A hook's identity and schemas, as the framework's own records carry it (a
 * block's placement, a kit's fill, a flow's resolved fills). Compared by
 * identity. Every {@link HookDefinition} is one.
 */
export type HookPoint = {
  readonly kind: "hook";
  readonly name: string;
  readonly inputSchema: ZodTypeAny;
  readonly outputSchema: ZodTypeAny | undefined;
};

/** A point blocks can fill, made by {@link defineHook}. Compared by identity. */
export type HookDefinition<
  TSchema extends ZodTypeAny = ZodTypeAny,
  TOutputSchema extends ZodTypeAny | undefined = ZodTypeAny | undefined
> = {
  readonly kind: "hook";
  /** The name a block's `hooks` config fills it under. Unique in a flow. */
  readonly name: string;
  /** The value the point is raised with. Each fill gets this value as its input. */
  readonly inputSchema: TSchema;
  /**
   * What every fill returns, when the fills answer. Each fill's output is
   * checked against it, and the default placement returns it. Absent, the hook
   * is observe-only: fills are taps, and `h.block` passes its input on.
   */
  readonly outputSchema: TOutputSchema;
  /**
   * The default placement: a block that runs this placement's fills in order.
   * Each read makes a new block, so each placement gets its own fills.
   */
  readonly block: HookBlock<TSchema, TOutputSchema>;
  /**
   * A placement that decides: a handler whose `execute` gets the fills and
   * `hook(fill, value)`, the one way to run one, as a traced child.
   */
  readonly handler: HookHandlerBuilder<TSchema, TOutputSchema>;
};

/** The value a hook is raised with. */
export type HookInput<THook extends HookDefinition> = z.input<THook["inputSchema"]>;

/**
 * @internal How an engine-raised point (a request, action or block lifecycle
 * point) runs. `"report"`: a failed fill is logged on the request's logger and
 * the next fill runs; left out, a failure throws. A hook a flow places has no
 * declaration: its placement decides.
 */
export type HookDeclaration = {
  readonly hook: HookPoint;
  readonly rescue?: "report";
};

/** A block config's fills: hook name to the blocks that fill it, in order. */
export type HookFillsConfig = Readonly<Record<string, readonly BlockDefinition<any, any>[]>>;

/**
 * Check a hook's config and make its point: the name and schemas, frozen. A
 * point the framework raises itself (a lifecycle point) is just this;
 * `defineHook` (`./define`) adds the placements.
 *
 * @internal
 */
export function hookPointOf<TSchema extends ZodTypeAny, TOutputSchema extends ZodTypeAny | undefined>(config: {
  name: string;
  inputSchema: TSchema;
  outputSchema?: TOutputSchema;
}): { readonly kind: "hook"; readonly name: string; readonly inputSchema: TSchema; readonly outputSchema: TOutputSchema } {
  if (typeof config.name !== "string" || config.name.trim().length === 0) {
    throw new Error("defineHook: a hook needs a non-empty name.");
  }
  if (config.inputSchema === undefined) {
    throw new Error(`defineHook: hook "${config.name}" needs an inputSchema.`);
  }
  return { kind: "hook" as const, name: config.name, inputSchema: config.inputSchema, outputSchema: config.outputSchema as TOutputSchema };
}

/**
 * True when `value` is a hook made by {@link defineHook}.
 *
 * @internal
 */
export function isHookDefinition(value: unknown): value is HookDefinition {
  return typeof value === "object" && value !== null && (value as { kind?: unknown }).kind === "hook";
}

/**
 * The declaration an engine-raised point runs by.
 *
 * @internal
 */
export function lifecycleDeclaration(hook: HookPoint, rescue?: "report"): HookDeclaration {
  return Object.freeze({ hook, ...(rescue !== undefined ? { rescue } : {}) });
}

/**
 * Every fill block a config lists, in order. They are the block's children, so
 * the flow walks them like any child and their resources install.
 *
 * @internal
 */
export function fillBlocksOf(hooks: HookFillsConfig | undefined): BlockDefinition<any, any>[] {
  if (hooks === undefined) return [];
  return Object.values(hooks).flatMap((fills) => [...fills]);
}
