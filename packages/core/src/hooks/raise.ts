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
  blockPathBranch,
  extendBlockPath
} from "../blocks/internal/block-instance-id";

/**
 * The path segment of one handler raise: `hook[<name>][<n>]`. The hook's name
 * is escaped as a branch name is (`blockPathBranch`'s escaping, reused), and
 * `n` counts raises of that hook. Keyed by name so a resumed run that skips an
 * earlier raise of another hook never lands a later raise on that raise's
 * recorded path. Raises of one hook still rely on call order.
 */
export function blockPathHook(hookName: string, call: number): string {
  return `hook${blockPathBranch(hookName).slice("branch".length)}[${call}]`;
}

/**
 * Raise `declaration` as `owner`, with its fills as children at `path`.
 * `scopeId` is the raising sequencer's side-chain scope (a handler has none).
 * Refuses a value the hook's `inputSchema` refuses: the raising block passed it.
 */
export async function raiseHook(
  ctx: BlockContext,
  owner: BlockDefinition<any, any>,
  declaration: HookDeclaration,
  value: unknown,
  path: string,
  scopeId?: string
): Promise<void> {
  const parsed = declaration.hook.inputSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const at = issue === undefined || issue.path.length === 0 ? "" : ` at "${issue.path.join(".")}"`;
    throw new Error(
      `Block "${owner.name}" raised hook "${declaration.hook.name}" with a value its inputSchema refuses${at}: ${issue?.message ?? "schema validation failed"}`
    );
  }
  await ctx._runHook?.(owner, declaration, parsed.data, path, scopeId);
}

/**
 * The `ctx.hook` a handler runs with: it raises the points the handler
 * declares. Each raise gets its own path under the handler, keyed by the
 * hook's name and how many times this handler raised it before, so a resumed
 * request finds the same paths even when an earlier raise of another hook is
 * skipped. A handler has no
 * side-chain scope, so its `alongside` fills drain with the request.
 */
export function boundHook(
  ctx: BlockContext,
  owner: BlockDefinition<any, any>
): BlockContext["hook"] {
  // Counted per hook, so the path a raise lands on depends only on how many
  // times this handler raised the same hook before it.
  const raised = new Map<HookDefinition, number>();
  return async (hook: HookDefinition, value: unknown) => {
    const declaration = owner.declaredHooks?.find((candidate) => candidate.hook === hook);
    if (declaration === undefined) {
      throw new Error(
        `Handler "${owner.name}" raised hook "${hook.name}", which it does not declare. List it in the handler's declares.`
      );
    }
    const base = ctx._blockIdentity?.blockPath ?? ROOT_BLOCK_PATH;
    const call = raised.get(hook) ?? 0;
    raised.set(hook, call + 1);
    const path = extendBlockPath(base, blockPathHook(hook.name, call));
    await raiseHook(ctx, owner, declaration, value, path);
  };
}
