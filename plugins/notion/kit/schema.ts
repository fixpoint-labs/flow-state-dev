/** What the plugin keeps: the changes made in Notion, and the pages the user pinned. */
import { z } from "zod";

/** The tools that change Notion, by Notion's own names. */
export const CHANGES = ["notion-create-pages", "notion-update-page", "notion-create-comment"] as const;

/** One change, as it was sent. */
export const changeSchema = z.object({
  id: z.string(),
  tool: z.enum(CHANGES),
  /** The page's title. */
  title: z.string(),
  url: z.string().nullable().default(null),
  /** What changed, one line each: `Status: Draft → Done`. */
  lines: z.array(z.string()).default([]),
  /** The teammate that asked, by id. */
  by: z.string().nullable().default(null),
  at: z.number(),
  /** False when it was made without asking, as the user had set. */
  approved: z.boolean().default(true),
  /** `unsure` from just before the call until Notion answers: a call that never answers may still have worked. */
  outcome: z.enum(["done", "refused", "unsure"]),
});
export type Change = z.infer<typeof changeSchema>;

/** A page as a list shows it. */
export const pageSchema = z.object({
  /** Notion's id, as it stands in the page's address. */
  id: z.string().regex(/^[0-9a-f]{32}$/),
  title: z.string().max(2_000),
  /** An emoji. Notion's other icons are pictures, which would have to be fetched. */
  icon: z.string().max(16).nullable(),
  database: z.boolean(),
});
export type Page = z.infer<typeof pageSchema>;

export const stateSchema = z.object({
  changes: z.array(changeSchema).default([]),
  pins: z.array(pageSchema).default([]),
});
export type State = z.infer<typeof stateSchema>;
export const EMPTY: State = { changes: [], pins: [] };

/** The newest kept. */
export const MOST_CHANGES = 200;
export const MOST_PINS = 50;
