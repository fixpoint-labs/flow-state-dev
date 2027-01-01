/** What the user lets each tool of each connector do, and the calls already asked about or sent: one record per user. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";

/** What a teammate may do with a tool: use it, use it once the user approves the call, or not have it. */
export const toolPermission = z.enum(["allow", "ask", "off"]);
export type ToolPermission = z.infer<typeof toolPermission>;

const stateSchema = z.object({
  /** By connector, then by tool. A tool the user never set isn't here. */
  permissions: z.record(z.string(), z.record(z.string(), toolPermission)).default({}),
  /** The calls the user was asked about: their answer counts, whatever is set since. Newest first. */
  asked: z.array(z.string()).default([]),
  /** The calls that may change something and were sent: none is sent twice. Newest first. */
  sent: z.array(z.string()).default([]),
});
type State = z.infer<typeof stateSchema>;

/** How many calls each list keeps. A call is over long before this many later ones. */
const MOST_CALLS = 1_000;

/** Shared by every flow, so a choice made on a settings page holds for the next call, with no restart. */
export const connectorResources = {
  connectorPermissions: defineResource({ scope: "user", flowIsolation: false, stateSchema, default: { permissions: {}, asked: [], sent: [] } }),
} as const;

type Ref = { readonly state: State };
/** All that reading needs of a context: a block's and a tools preset's both have it. */
export type WithResources = { readonly resources: unknown };
const refOf = (ctx: WithResources) => (ctx.resources as { connectorPermissions: Ref }).connectorPermissions;

/** The user's own choice for a tool, or undefined. */
export function chosenPermission(ctx: WithResources, connector: string, tool: string): ToolPermission | undefined {
  const { permissions } = refOf(ctx).state;
  const tools = Object.hasOwn(permissions, connector) ? permissions[connector]! : {};
  return Object.hasOwn(tools, tool) ? tools[tool] : undefined;
}

/** Change the record in one step, so two writers never lose each other's change. */
const change = (ctx: BlockContext, next: (now: State) => State) => retryOnConflict(() => updateStateWith(refOf(ctx) as never, (now) => ({ state: next(now as State) as never, result: undefined })));

export const choosePermission = (ctx: BlockContext, connector: string, tool: string, permission: ToolPermission) =>
  change(ctx, (now) => ({ ...now, permissions: { ...now.permissions, [connector]: { ...now.permissions[connector], [tool]: permission } } }));

export const wasListed = (ctx: BlockContext, list: "asked" | "sent", call: string) => refOf(ctx).state[list].includes(call);
export const listCall = (ctx: BlockContext, list: "asked" | "sent", call: string) => change(ctx, (now) => (now[list].includes(call) ? now : { ...now, [list]: [call, ...now[list]].slice(0, MOST_CALLS) }));
