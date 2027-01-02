/** What the gallery keeps: the list last fetched, one per user. Which models are on is Workstation's own setting, never kept here. */
import { defineResource } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import type { Catalog } from "../ui/rules";

export const modelSchema = z.object({
  id: z.string(),
  name: z.string(),
  maker: z.string(),
  about: z.string(),
  added: z.number().nullable(),
  leaves: z.string().nullable(),
  context: z.number().nullable(),
  reads: z.array(z.string()),
  price: z.tuple([z.number(), z.number()]),
  used: z.number(),
  open: z.boolean(),
  scores: z.record(z.number()),
  vercel: z.string().nullable(),
  free: z.object({ up: z.number().nullable(), keepsNothing: z.boolean() }).nullable(),
});
export const catalogSchema = z.object({ at: z.number(), vercelRead: z.boolean(), models: z.array(modelSchema) });

export const resources = {
  modelsGalleryCatalog: defineResource({ ref: "models-gallery/catalog", scope: "user", flowIsolation: false, stateSchema: z.object({ catalog: catalogSchema.nullable().default(null) }), default: { catalog: null } }),
} as const;

// A block's context isn't typed by the resources it declares, so the cast is here once.
const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { modelsGalleryCatalog: { readonly state: { catalog: Catalog | null }; setState(next: { catalog: Catalog }): Promise<void> } }).modelsGalleryCatalog;
export const readKept = (ctx: BlockContext): Catalog | null => refOf(ctx).state.catalog;
export const keep = (ctx: BlockContext, catalog: Catalog): Promise<void> => refOf(ctx).setState({ catalog });
