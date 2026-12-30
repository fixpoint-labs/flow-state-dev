/**
 * chat-agent flow — the per-request feature toggles' schema.
 *
 * Imports only zod, so the browser reads its defaults at runtime
 * (`DEFAULT_FEATURES` in `components/feature-selector.tsx`) without pulling
 * the rest of the flow's schemas into the client bundle.
 */
import { z } from "zod";

/** Per-request feature toggles (bias check + web tool gates). */
export const featuresSchema = z.object({
  biasCheck: z.boolean().default(false),
  search: z.boolean().default(true),
  fetch: z.boolean().default(true),
  crawl: z.boolean().default(false),
}).default({});
