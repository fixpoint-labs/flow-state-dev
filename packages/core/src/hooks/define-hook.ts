/**
 * Hooks: a named point a block declares, which blocks fill.
 *
 * `defineHook` makes the point: a name and the schema of the value it is
 * raised with. A block declares it (`.hook(h)` in a sequencer, `declares` in a
 * handler) and the block's config fills it (`hooks: { [name]: [blocks] }`).
 * `defineFlow` resolves every fill as the flow is built; the engine runs them.
 *
 * The declaration fixes how a point runs, never a fill: `alongside` runs the
 * fills as side-chain work, `rescue` says what a fill's failure does. The
 * default is the `.tap()` rule: wait for each fill in order, and a failure
 * fails the step.
 */
import type { ZodTypeAny, z } from "zod";
import type { BlockDefinition, RescueHandlerSpec } from "../types/block";

/** A point blocks can fill, made by {@link defineHook}. Compared by identity. */
export type HookDefinition<TSchema extends ZodTypeAny = ZodTypeAny> = {
  readonly kind: "hook";
  /** The name a block's `hooks` config fills it under. Unique in a flow. */
  readonly name: string;
  /** The value the point is raised with. Each fill gets this value as its input. */
  readonly inputSchema: TSchema;
};

/** The value a hook is raised with. */
export type HookInput<THook extends HookDefinition> = z.input<THook["inputSchema"]>;

/**
 * What a fill's failure does, set by the declaration:
 * - `"report"`: the failure is logged on the request's logger, and the next fill runs.
 * - handlers: `.rescue()`'s own handlers; the first that matches runs, and an
 *   error no handler matches fails the step.
 *
 * Left out, a failure fails the step, as a `.tap()` failure does.
 */
export type HookRescue = "report" | readonly RescueHandlerSpec[];

/** How a declared point runs. Chosen by the declaring block; a fill never chooses. */
export type HookDeclarationOptions = {
  /** Run the fills as side-chain work that drains with the request, instead of waiting for them. */
  alongside?: boolean;
  /** What a fill's failure does. See {@link HookRescue}. */
  rescue?: HookRescue;
};

/** One block's declaration of a point. The engine looks a point's fills up by it. */
export type HookDeclaration = Readonly<HookDeclarationOptions> & {
  readonly hook: HookDefinition;
};

/** What `declares` takes: a hook, or a hook with its options. */
export type HookDeclarationInput = HookDefinition | ({ hook: HookDefinition } & HookDeclarationOptions);

/** A block config's fills: hook name to the blocks that fill it, in order. */
export type HookFillsConfig = Readonly<Record<string, readonly BlockDefinition<any, any>[]>>;

/**
 * Make a hook: a named point, and the schema of the value it is raised with.
 *
 * ```ts
 * export const reviewed = defineHook({ name: "reviewed", inputSchema: reviewSchema });
 * sequencer({ name: "review", hooks: { reviewed: [notify] } }).step(judge).hook(reviewed);
 * ```
 */
export function defineHook<TSchema extends ZodTypeAny>(config: {
  name: string;
  inputSchema: TSchema;
}): HookDefinition<TSchema> {
  if (typeof config.name !== "string" || config.name.trim().length === 0) {
    throw new Error("defineHook: a hook needs a non-empty name.");
  }
  if (config.inputSchema === undefined) {
    throw new Error(`defineHook: hook "${config.name}" needs an inputSchema.`);
  }
  return Object.freeze({ kind: "hook" as const, name: config.name, inputSchema: config.inputSchema });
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
 * One declaration from what `declares` or `.hook()` was handed. Refuses
 * anything that is not a hook, so a typo fails where the block is built.
 *
 * @internal
 */
export function toHookDeclaration(
  blockName: string,
  input: HookDeclarationInput,
  options?: HookDeclarationOptions
): HookDeclaration {
  const hook = isHookDefinition(input) ? input : (input as { hook?: unknown }).hook;
  if (!isHookDefinition(hook)) {
    throw new Error(`Block "${blockName}" declares something that is not a hook. Make the point with defineHook().`);
  }
  const merged: HookDeclarationOptions = isHookDefinition(input) ? { ...options } : { ...input, ...options };
  return Object.freeze({
    hook,
    ...(merged.alongside === true ? { alongside: true } : {}),
    ...(merged.rescue !== undefined ? { rescue: merged.rescue } : {})
  });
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

/**
 * Every rescue-handler block a set of declarations lists. Children like any
 * other, so their resources install and their own hooks resolve.
 *
 * @internal
 */
export function rescueBlocksOf(declarations: readonly HookDeclaration[] | undefined): BlockDefinition<any, any>[] {
  return (declarations ?? []).flatMap((declaration) =>
    typeof declaration.rescue === "object" ? declaration.rescue.map((handler) => handler.block) : []
  );
}
