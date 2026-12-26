/** What the Draft Review tests share: a document, and a model that answers each round as the test says. */
import { viewRef, type Client } from "@flow-state-dev/client";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import type { Answer, Edit, Review } from "../../../plugins/draft-review/ui/rules";
import { say, scriptedModel, type ModelCall } from "./example-plugin-host";

export const SLUG = "draft-review";
export const TEXT = `# Weekly report

It goes out on Friday. Few people read it then.

- Send it at 4 pm.
- Late numbers wait.`;

/** Answers for Draft Review's own calls, which carry no tools, in order; a function can wait or fail. Everything else is `scriptedModel`'s. */
export function reviser(answers: readonly (Answer | (() => Promise<Answer>))[], teammate: readonly GeneratorModelResult[] = []): { resolver: ModelResolver; seen: string[]; calls: readonly ModelCall[] } {
  const others = scriptedModel(teammate);
  const seen: string[] = [];
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    const prompt = options.messages.map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
    if (!prompt.includes("You revise a document")) return (others.resolver("any") as Required<GeneratorModel>).generateStep(options);
    seen.push(prompt);
    const answer = answers[seen.length - 1];
    if (answer === undefined) throw new Error("No answer left.");
    return say(JSON.stringify(typeof answer === "function" ? await answer() : answer));
  };
  const model: GeneratorModel = { modelId: "scripted/reviser", generate: step, generateStep: step };
  return { resolver: Object.assign(() => model, { resolveId: (id: string) => id }), seen, calls: others.calls };
}

/** Run one of the plugin's actions as `client`'s user. */
export async function act<T>(client: Client, action: string, input: object): Promise<T> {
  const sent = await client.flow(SLUG).send(action, input as never, { sessionId: `s-${Math.random().toString(36).slice(2)}` });
  const done = await sent.result({ pollMs: 20 });
  if (done.status !== "completed") throw new Error(`${action}: ${done.error?.message}`);
  return done.output as T;
}
export const edit = (client: Client, id: string, edits: readonly Edit[]) => act<{ review?: Review; refused?: string }>(client, "edit", { id, edits });
export const read = async <T>(client: Client, view: string, input: object = {}): Promise<T> => (await client.view(viewRef(SLUG, view), input as never)).value as T;
export const reviewOf = async (client: Client, id: string) => (await read<{ review: Review | null }>(client, "show", { id })).review;
