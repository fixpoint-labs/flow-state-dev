/** What the `follow-ups` tests share: a scripted model that reads notes, and the plugin opened with it. */
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import type { Book, Reading } from "../../../plugins/follow-ups/ui/rules";
import { type OpenedPlugin, openPlugin, say } from "./example-plugin-host";

type Promised = Reading["promises"][number];
type Update = Reading["updates"][number];
export const promised = (quote: string, rest: Partial<Promised> = {}): Promised => ({ quote, who: "Sam", what: "call the bank", to: "", due_words: "", due: "", section_day: "", ...rest });
export const update = (promise: string, change: Update["change"], quote: string, rest: Partial<Update> = {}): Update => ({ promise, change, quote, due_words: "", due: "", section_day: "", ...rest });

/** A model that answers the first notes with the first of `answers`, and so on. "broken" is a failure. Every other call gets memory's empty answer. */
export function reader(answers: readonly (Reading | "broken")[]) {
  const prompts: string[] = [];
  const tools: number[] = [];
  const models = new Set<string>();
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    const prompt = options.messages.map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
    if (!prompt.includes("<notes>")) return say('{"items":[]}');
    prompts.push(prompt);
    tools.push((options.tools ?? []).length);
    const answer = answers[prompts.length - 1];
    if (answer === undefined || answer === "broken") throw new Error("The model is away.");
    return say(JSON.stringify(answer));
  };
  const model: GeneratorModel = { modelId: "scripted/follow-ups", generate: step, generateStep: step };
  return { resolver: Object.assign((id: string) => (models.add(id), model), { resolveId: (id: string) => id }) as ModelResolver, prompts, tools, models };
}

let sessions = 0;
/** The plugin opened with `model`, with its action, its view and its notes one call away. */
export async function openedFollowUps(model: { resolver: ModelResolver }) {
  const around = (app: OpenedPlugin) => ({
    fetcher: app.fetcher,
    restart: async () => around(await app.restart()),
    show: async (user = "alice") => (await app.client(user).view(viewRef("follow-ups", "show"), {} as never)).value as Book,
    /** What My Work is offered. */
    items: async () => (await app.client().view(viewRef("follow-ups", "needsYou"), {} as never)).value as { id: string; from: string }[],
    text: async (id: string, user = "alice") => ((await app.client(user).view(viewRef("follow-ups", "note"), { id } as never)).value as { text: string | null }).text,
    run: async (action: string, input: Record<string, unknown>) => {
      const sent = await app.client().flow("follow-ups").send(action, input, { sessionId: `follow-ups-test-${(sessions += 1)}` });
      const done = await sent.result({ pollMs: 20 });
      if (done.status !== "completed") throw new Error(done.error?.message ?? done.status);
      return done.output as { book: Book; refused?: string };
    },
  });
  return around(await openPlugin("follow-ups", { model: model.resolver }));
}
