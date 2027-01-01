/** What the user lets each tool of each connector do, and the calls already asked about or sent: one record per user. */
import { defineResource } from "@flow-state-dev/core";
import { readCommitted, retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";

/** What a teammate may do with a tool: use it, use it once the user approves the call, or not have it. */
export const toolPermission = z.enum(["allow", "ask", "off"]);
export type ToolPermission = z.infer<typeof toolPermission>;

const stateSchema = z.object({
  /** By connector, then by tool. A tool the user never set isn't here. */
  permissions: z.record(z.string(), z.record(z.string(), toolPermission)).default({}),
  /** The calls that wait for the user's answer, each with its tool (`<connector>/<tool>`): the answer counts, whatever is set since. */
  asked: z.record(z.string(), z.string()).default({}),
  /** The calls that are over, sent or refused: none is sent again. Newest first. */
  over: z.array(z.string()).default([]),
});
export type ConnectorRecord = z.infer<typeof stateSchema>;

/** How many calls that are over are kept. One that waits for an answer is always kept: it can wait for months. */
const MOST_CALLS = 1_000;

/** Shared by every flow, so a choice made on a settings page holds for the next call, with no restart. */
export const connectorResources = {
  connectorPermissions: defineResource({ scope: "user", flowIsolation: false, stateSchema, default: { permissions: {}, asked: {}, over: [] } }),
} as const;

type Ref = { readonly state: ConnectorRecord };
/** All that reading needs of a context: a block's and a tools preset's both have it. */
export type WithResources = { readonly resources: unknown };
const refOf = (ctx: WithResources) => (ctx.resources as { connectorPermissions: Ref }).connectorPermissions;

/** The record as this request first read it: enough to draw a page or offer a tool. */
export const recordOf = (ctx: WithResources): ConnectorRecord => refOf(ctx).state;
/** The record as it is stored now, with what was set since this request began. Every call is judged by this one. */
export const freshRecordOf = async (ctx: WithResources): Promise<ConnectorRecord> => (await readCommitted(refOf(ctx) as never, (now) => now as ConnectorRecord)) ?? recordOf(ctx);

/** The user's own choice for a tool, or undefined. */
export function chosenPermission({ permissions }: ConnectorRecord, connector: string, tool: string): ToolPermission | undefined {
  const tools = Object.hasOwn(permissions, connector) ? permissions[connector]! : {};
  return Object.hasOwn(tools, tool) ? tools[tool] : undefined;
}

/** Change the record in one step, so two writers never lose each other's change. Answers the record it changed. */
const change = (ctx: BlockContext, next: (now: ConnectorRecord) => ConnectorRecord) =>
  retryOnConflict(() => updateStateWith(refOf(ctx) as never, (now) => ({ state: next(now as ConnectorRecord) as never, result: now as ConnectorRecord })));

export const choosePermission = (ctx: BlockContext, connector: string, tool: string, permission: ToolPermission) =>
  change(ctx, (now) => ({ ...now, permissions: { ...now.permissions, [connector]: { ...now.permissions[connector], [tool]: permission } } }));

/** A tool as `asked` names it. */
export const askedName = (connector: string, tool: string) => `${connector}/${tool}`;
export const waitOnUser = (ctx: BlockContext, call: string, tool: string) => change(ctx, (now) => ({ ...now, asked: { ...now.asked, [call]: tool } }));
const without = (asked: ConnectorRecord["asked"], call: string) => Object.fromEntries(Object.entries(asked).filter(([id]) => id !== call));
/** The user said yes: the call no longer waits for them. */
export const answered = (ctx: BlockContext, call: string) => change(ctx, (now) => ({ ...now, asked: without(now.asked, call) }));
/** The call is over, sent or refused. Answers whether it was open until now, so of two tries only one sends. */
export const endCall = async (ctx: BlockContext, call: string): Promise<boolean> => {
  const before = await change(ctx, (now) => (now.over.includes(call) ? now : { ...now, asked: without(now.asked, call), over: [call, ...now.over].slice(0, MOST_CALLS) }));
  return before !== undefined && !before.over.includes(call);
};
