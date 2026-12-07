/**
 * Raising a declared point: check the value, then hand the point to the
 * engine's one list runner. Core never runs a fill itself, so a fill runs the
 * same way wherever its point is raised and stays visible in the trace.
 *
 * @internal
 */
import type { BlockContext, BlockDefinition } from "../types/block";
import type { HookDeclaration, HookDefinition } from "./define-hook";
import {
  ROOT_BLOCK_PATH,
  blockPathSegment,
  extendBlockPath
} from "../blocks/internal/block-instance-id";

/**
 * Raise `declaration` as `owner`, with its fills as children at `path`.
 * Refuses a value the hook's `inputSchema` refuses: the raising block passed it.
 */
export async function raiseHook(
  ctx: BlockContext,
  owner: BlockDefinition<any, any>,
  declaration: HookDeclaration,
  value: unknown,
  path: string
): Promise<void> {
  const parsed = declaration.hook.inputSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const at = issue === undefined || issue.path.length === 0 ? "" : ` at "${issue.path.join(".")}"`;
    throw new Error(
      `Block "${owner.name}" raised hook "${declaration.hook.name}" with a value its inputSchema refuses${at}: ${issue?.message ?? "schema validation failed"}`
    );
  }
  await ctx._runHook?.(owner, declaration, parsed.data, path, ctx);
}

/**
 * The `ctx.hook` a block runs with. A handler raises the points it declares;
 * each raise gets its own path under the handler, in the order raised, so a
 * resumed request finds the same paths. Any other kind of block raises with
 * `.hook()` (a sequencer), so its `ctx.hook` refuses.
 */
export function boundHook(
  ctx: BlockContext,
  owner: BlockDefinition<any, any>
): BlockContext["hook"] {
  if (owner.kind !== "handler") {
    return async (hook: HookDefinition) => {
      throw new Error(
        `Block "${owner.name}" (${owner.kind}) called ctx.hook("${hook.name}"). Only a handler raises with ctx.hook(); a sequencer uses .hook().`
      );
    };
  }
  let raised = 0;
  return async (hook: HookDefinition, value: unknown) => {
    const declaration = owner.declaredHooks?.find((candidate) => candidate.hook === hook);
    if (declaration === undefined) {
      throw new Error(
        `Handler "${owner.name}" raised hook "${hook.name}", which it does not declare. List it in the handler's declares.`
      );
    }
    const base = ctx._blockIdentity?.blockPath ?? ROOT_BLOCK_PATH;
    const path = extendBlockPath(base, blockPathSegment("hook", raised));
    raised += 1;
    await raiseHook(ctx, owner, declaration, value, path);
  };
}
