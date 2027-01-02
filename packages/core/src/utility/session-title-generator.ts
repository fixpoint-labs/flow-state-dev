import { z } from "zod";
import { generator, handler, sequencer } from "../blocks";
import { requestHostOf } from "../types/request-host";
import type { BlockContext } from "../types";

const titleSchema = z.object({
  title: z.string()
});

export interface SessionTitleGeneratorConfig {
  name: string;
  model?: string;
  /**
   * Title the session once, with its topic in a few words, for a session whose user can name it too. A session that
   * has a title, whoever gave it, is left alone and costs no call, also when it got one
   * while this one was being written. Messages that don't say what the session is about,
   * a greeting say, leave it untitled for the next turn. Default `false`: every run may
   * improve the title.
   */
  once?: boolean;
}

/**
 * Recent conversational turns the title is written from. One turn = one
 * user → assistant request (tool-call/result messages within a turn ride along).
 */
const TITLE_TURN_LIMIT = 4;

/**
 * Factory that returns a sequencer block for auto-generating a session title
 * from recent conversation messages.
 *
 * Designed for use as a `.sideChain()` background block in a sequencer. It runs a
 * generator to produce a title from recent session messages, then a handler
 * that persists the title via `ctx.session.setMetadata({ title })` if it
 * changed. The metadata update emits a `session.metadata.changed` SSE event
 * so connected clients see the title in real-time.
 *
 * The persist handler is a `.tap()`, so the sequencer output is `{ title }`
 * from the generator step — discarded when composed as a `.sideChain()`, and
 * passed downstream in place of the action input when composed as a `.step()`.
 *
 * ```ts
 * const titleBlock = sessionTitleGenerator({
 *   name: "auto-title",
 *   model: "openai/gpt-6-luna"
 * });
 *
 * const pipeline = sequencer({ name: "chat", inputSchema })
 *   .step(mainGenerator)
 *   .sideChain(titleBlock)
 * ```
 */
export function sessionTitleGenerator(config: SessionTitleGeneratorConfig) {
  const modelId = config.model ?? "openai/gpt-6-luna";
  const once = config.once === true;

  const titleGenerator = generator({
    name: `${config.name}:generate`,
    inputSchema: z.unknown(),
    outputSchema: titleSchema,
    model: modelId,
    prompt: "You generate short, descriptive titles for chat sessions.",
    history: { limit: TITLE_TURN_LIMIT },
    user: (_input, ctx) => {
      const currentTitle = ctx.session.metadata.title;
      if (once) {
        return `Name the topic of this conversation based on the conversation messages.

Rules:
- Output the topic alone, as a short noun phrase in Title Case, 2-4 words: "Trip Planning", "Competitor Pricing", "Login Bug"
- Name the topic, not the request: for "Can you compare our rivals' prices" answer "Competitor Pricing", not "Compare Rivals' Prices"
- Do not start with a verb, "About" or "Session"
- Do not use quotes, periods, or other punctuation
- When the messages don't say yet what the conversation is about, such as a greeting or a thank you, answer with an empty title`;
      }
      return `Generate a title for this conversation based on the conversation messages.

Rules:
- Output a single concise title (3-8 words)
- Capture the main topic or intent of the conversation
- Use sentence case (capitalize first word only, unless proper nouns)
- Do not use quotes, periods, or other punctuation
- Do not prefix with "Session:" or similar labels
- Do not change the current title if it is already descriptive and appropriate

Current title: ${currentTitle ?? "(none)"}`;
    }
  });

  const persistTitle = handler({
    name: `${config.name}:persist`,
    inputSchema: titleSchema,
    execute: async (input, ctx) => {
      const newTitle = input.title.trim();
      if (newTitle.length === 0 || newTitle === ctx.session.metadata.title) return;
      if (once && (await titledMeanwhile(ctx))) return;
      await ctx.session.setMetadata({ title: newTitle });
    }
  });

  const run = sequencer({ name: config.name, inputSchema: z.unknown() });
  if (!once) return run.step(titleGenerator).tap(persistTitle);
  const write = sequencer({ name: `${config.name}:once`, inputSchema: z.unknown() }).step(titleGenerator).tap(persistTitle);
  return run.tapIf((_input, ctx) => ctx.session.metadata.title === undefined, write);
}

/** Whether the session has a title now. The turn's own copy of the session is from when it started, so a name the user gave since is read from the store. */
async function titledMeanwhile(ctx: BlockContext): Promise<boolean> {
  const id = ctx.session.identity.id;
  const listed = await requestHostOf(ctx)?.sessions?.list({ ids: [id] });
  return listed?.sessions.some((session) => session.id === id && session.title !== undefined) ?? false;
}
