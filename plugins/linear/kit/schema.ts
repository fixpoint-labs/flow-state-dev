/** The record of changes the plugin made in Linear, and the plan of one before it is made. */
import { z } from "zod";

/** One change, as the user approved it. */
export const changeSchema = z.object({
  id: z.string(),
  kind: z.enum(["create", "update", "comment"]),
  /** `ENG-12`, or null for a new issue Linear hasn't numbered yet. */
  issue: z.string().nullable().default(null),
  title: z.string(),
  url: z.string().nullable().default(null),
  /** What changed, one line each: `Status: Todo → Done`. */
  lines: z.array(z.string()).default([]),
  /** The teammate that asked, by id. */
  by: z.string().nullable().default(null),
  at: z.number(),
  /** `unsure` from just before the call until Linear answers: a call that never answers may still have worked. */
  outcome: z.enum(["done", "refused", "unsure"]),
});
export type Change = z.infer<typeof changeSchema>;

export const stateSchema = z.object({ changes: z.array(changeSchema).default([]) });
export type State = z.infer<typeof stateSchema>;
export const EMPTY: State = { changes: [] };

/** The newest kept. */
export const MOST_CHANGES = 200;

/** A change worked out and not made: what the user is asked about is what is sent. */
export const planSchema = z.object({
  id: z.string(),
  kind: changeSchema.shape.kind,
  issue: z.string().nullable(),
  title: z.string(),
  url: z.string().nullable(),
  /** The lines shown and recorded. */
  lines: z.array(z.string()),
  /** A description or a comment, whole. */
  text: z.string().nullable(),
  /** Linear's own tool, and exactly what it is called with. */
  call: z.object({ tool: z.enum(["CreateIssue", "UpdateIssue", "PostComment"]), args: z.record(z.unknown()) }),
});
export type Plan = z.infer<typeof planSchema>;

/** `text` without the characters nobody sees, which could hide words from whoever approves it. */
export const visible = (text: string) => text.replace(/\r\n?/g, "\n").replace(/[^\P{C}\n\t\u200d]/gu, "").trim();
/** `text` on one line. */
export const oneLine = (text: string) => visible(text).replace(/\s+/g, " ");

/** The heading of every approval, which the page finds them by. */
export const APPROVAL_TITLE = "Linear change";

const ASKS = { create: "Create this issue in Linear?", update: "Change this issue in Linear?", comment: "Post this comment in Linear?" } as const;

/** What the user is asked. Everything from Linear or a model is in a code block, so none of it is drawn as anything else. */
export function question(plan: Plan): string {
  const body = [plan.issue === null ? plan.title : `${plan.issue} ${plan.title}`, ...plan.lines, ...(plan.text === null ? [] : ["", plan.text])].join("\n");
  const longest = Math.max(2, ...[...body.matchAll(/`+/g)].map((run) => run[0].length));
  const fence = "`".repeat(longest + 1);
  return `${ASKS[plan.kind]}\n\n${fence}text\n${body}\n${fence}`;
}
