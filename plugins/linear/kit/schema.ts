/** What the plugin keeps: the changes made in Linear, and the issues the user pinned. */
import { z } from "zod";

/** The tools that change Linear. */
export const CHANGES = ["CreateIssue", "UpdateIssue", "PostComment"] as const;

/** One change, as it was sent. */
export const changeSchema = z.object({
  id: z.string(),
  tool: z.enum(CHANGES),
  /** `ENG-12`, or null for a new issue Linear hasn't numbered yet. */
  issue: z.string().nullable().default(null),
  title: z.string(),
  url: z.string().nullable().default(null),
  /** What changed, one line each: `State: Todo → Done`. */
  lines: z.array(z.string()).default([]),
  /** The teammate that asked, by id. */
  by: z.string().nullable().default(null),
  at: z.number(),
  /** False when it was made without asking, as the user had set. */
  approved: z.boolean().default(true),
  /** `unsure` from just before the call until Linear answers: a call that never answers may still have worked. */
  outcome: z.enum(["done", "refused", "unsure"]),
});
export type Change = z.infer<typeof changeSchema>;

/** An issue the user keeps at hand. Its title is for when Linear can't be read. */
export const pinSchema = z.object({ id: z.string(), title: z.string() });

export const stateSchema = z.object({
  changes: z.array(changeSchema).default([]),
  pins: z.array(pinSchema).default([]),
});
export type State = z.infer<typeof stateSchema>;
export const EMPTY: State = { changes: [], pins: [] };

/** The newest kept. */
export const MOST_CHANGES = 200;
export const MOST_PINS = 50;
