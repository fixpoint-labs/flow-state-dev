/** What a chat's record holds, as it is stored. The types are the rules' own. */
import { z } from "zod";

const asked = z.enum(["chosen", "pressed"]);
const line = z.object({ by: z.string(), text: z.string() });
const setup = z.object({ name: z.string(), instructions: z.string() });
export const chatSchema = z.object({
  id: z.string(),
  title: z.string(),
  people: z.array(z.string()),
  setup: z.record(setup).default({}),
  by: z.string(),
  at: z.number(),
  lastAt: z.number(),
  seenAt: z.number(),
  turns: z.array(z.object({ message: z.string(), worker: z.string(), round: z.number(), asked: asked.optional(), at: z.number(), session: z.string(), request: z.string() })),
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

/** Who the user wants in a chat. The rules say in words what is wrong with it; this only bounds it. */
export const group = z.object({
  people: z.array(z.string().max(200).regex(/^[^#]+(#[a-z0-9]{1,12})?$/)).max(50),
  setup: z.record(z.object({ name: z.string().max(1_000), instructions: z.string().max(20_000) })).default({}),
});
/** What an action answers: nothing, or why it refused, in words for the user. */
export const toldSchema = z.object({ refused: z.string().optional() });
