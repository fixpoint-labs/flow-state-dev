/** Where the plan lives: one record per user, shared by the screens and the calls that check it. */
import { defineResource } from "@flow-state-dev/core";
import { z } from "zod";
import { NO_PLAN } from "../ui/rules";

const id = z.string().max(80);
const step = z.object({ id, text: z.string(), who: z.string(), change: z.enum(["added", "moved"]).nullable().default(null) });
const gap = z.object({
  id,
  step: id,
  kind: z.enum(["stops", "confirm"]),
  who: z.string(),
  what: z.string(),
  task: z.string(),
  why: z.string(),
  later: id.nullable().default(null),
  after: id.nullable().default(null),
  state: z.enum(["open", "planned", "settled", "dismissed"]),
  turn: z.number(),
});

/** The plan as it is stored. Its type is the rules' `Plan`. */
export const planSchema = z.object({
  id,
  title: z.string(),
  text: z.string(),
  phase: z.enum(["none", "reading", "checking", "checked", "unread"]),
  problem: z.string(),
  model: z.string(),
  run: z.string(),
  since: z.number(),
  background: z.array(z.string()),
  deadline: z.string(),
  written: z.array(step),
  steps: z.array(step),
  gaps: z.array(gap),
  changed: z.boolean(),
  version: z.number(),
});

/** What a block that reads or changes the plan declares. */
export const resources = {
  dryRun: defineResource({ scope: "user", flowIsolation: false, stateSchema: planSchema, default: NO_PLAN as z.infer<typeof planSchema> }),
} as const;
