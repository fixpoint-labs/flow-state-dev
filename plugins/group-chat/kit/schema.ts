/** What a chat's record holds, as it is stored. The types are the rules' own. */
import { z } from "zod";

const asked = z.enum(["chosen", "pressed"]);
const line = z.object({ by: z.string(), text: z.string() });
export const chatSchema = z.object({
  id: z.string(),
  title: z.string(),
  people: z.array(z.string()),
  by: z.string(),
  at: z.number(),
  lastAt: z.number(),
  seenAt: z.number(),
  turns: z.array(z.object({ message: z.string(), worker: z.string(), round: z.number(), again: z.boolean(), asked: asked.optional(), at: z.number(), session: z.string(), request: z.string() })),
  round: z.object({
    n: z.number(),
    line,
    state: z.enum(["choosing", "answering", "held", "done"]),
    queue: z.array(z.string()),
    asked: z.record(asked).default({}),
    given: z.number(),
    limit: z.number(),
    last: z.string(),
    fresh: z.boolean(),
  }),
  recent: z.array(line),
});

export const people = z.array(z.string().min(1).max(200)).max(50);
/** What an action answers: nothing, or why it refused, in words for the user. */
export const toldSchema = z.object({ refused: z.string().optional() });
