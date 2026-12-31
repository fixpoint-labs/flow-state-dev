/** The record of changes made in Linear. */
import { z } from "zod";

/** One change, as the user approved it. */
export const changeSchema = z.object({
  id: z.string(),
  tool: z.enum(["CreateIssue", "UpdateIssue", "PostComment"]),
  /** `ENG-12`, or null for a new issue Linear hasn't numbered yet. */
  issue: z.string().nullable().default(null),
  title: z.string(),
  url: z.string().nullable().default(null),
  /** What changed, one line each: `State: Todo → Done`. */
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
