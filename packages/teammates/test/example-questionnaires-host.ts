/** What the `questionnaires` plugin's two tests share: a model that looks for answers as told, and a few sent actions. */
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { viewRef, type Client } from "@flow-state-dev/client";
import { say } from "./example-plugin-host";

export const SLUG = "questionnaires";
export const POLICY = `Encryption. Customer data is encrypted at rest with AES-256.

Backups. We test restoring from a backup twice a year.`;

/** One question as the model saw it, and what it saw beside it. */
export interface Asked {
  readonly question: string;
  /** The ref of the library entry whose text holds `words`. */
  readonly entry: (words: string) => string | null;
  readonly passage: (words: string) => string;
  readonly prompt: string;
}
type Told = { nearest?: string | null; same?: string | null; choice?: string | null; answer?: string | null; quotes?: { passage: string; words: string }[]; missing?: string | null };

const refOf = (prompt: string, tag: string, words: string) => [...prompt.matchAll(new RegExp(`<${tag} ref="(\\w+)">([\\s\\S]*?)</${tag}>`, "g"))].find((one) => one[2]!.includes(words))?.[1] ?? null;

/** A model whose looks answer each question with `tell`, and the prompts it got. `tell` may throw, as a model call fails. */
export function lookingModel(tell: (asked: Asked) => Told | Promise<Told>): { resolver: ModelResolver; prompts: string[] } {
  const prompts: string[] = [];
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    const prompt = options.messages.map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
    if (!prompt.includes("<questions>")) return say('{"items":[]}');
    prompts.push(prompt);
    const answers = [];
    for (const [, ref, body] of prompt.matchAll(/<question ref="(Q\d+)"[^>]*>([\s\S]*?)<\/question>/g)) {
      const told = await tell({ question: body!.trim().split("\n").at(-1)!, entry: (words) => refOf(prompt, "entry", words), passage: (words) => refOf(prompt, "passage", words) ?? "P0", prompt });
const { nearest, same, choice, answer, quotes, missing } = told;
      answers.push({ question: ref, nearest: nearest ?? "", same: same ?? "", choice: choice ?? "None", covers: answer ? "all" : "none", answer: answer ?? "", quotes: quotes ?? [], missing: missing ?? "" });
    }
    return say(JSON.stringify({ answers })) as GeneratorModelResult;
  };
  const model: GeneratorModel = { modelId: "scripted/questionnaires", generate: step, generateStep: step };
  return { resolver: Object.assign(() => model, { resolveId: (id: string) => id }), prompts };
}

/** Run one of the plugin's actions to its end. */
export async function run<T = { refused?: string }>(client: Client, action: string, input: Record<string, unknown>, options: object = {}): Promise<T> {
  const done = await (await client.flow(SLUG).send(action, input, { sessionId: `t-${Math.random().toString(36).slice(2)}`, ...options })).result({ pollMs: 20 });
  if (done.status !== "completed") throw new Error(`${action}: ${done.error?.message}`);
  return done.output as T;
}
export const read = async <T>(client: Client, view: string, input: object = {}): Promise<T> => (await client.view(viewRef(SLUG, view), input as never)).value as T;

/** A form of `questions` with a Yes/No column, as the load screen sends it. */
export const form = (id: string, questions: readonly string[], more: object = {}) => ({
  id,
  name: "Security review",
  customer: "Northwind",
  due: null,
  tabs: [
    {
      name: "Sheet1",
      columns: { question: 0, choice: 1, answer: 2 },
      rows: [["Question", "Yes/No", "Comment"], ...questions.map((question) => [question, "", ""])],
      questions: questions.map((question, at) => ({ row: at + 1, section: "", question, before: questions[at - 1] ?? null })),
    },
  ],
  ...more,
});
export const answer = (id: string, question: string, words: string, more: object = {}) => ({ id, wordings: [{ says: question, after: null, under: "" }], choice: null, answer: words, owner: "Priya", source: null, reviewBy: "2099-01-01", version: null, ...more });
