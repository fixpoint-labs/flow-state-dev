/** What the two `focus-group` tests share: a model that plays the six customers, three releases, and the calls that show them. */
import { vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { PEOPLE } from "../../../plugins/focus-group/ui/people";
import type { Group, Reply } from "../../../plugins/focus-group/ui/rules";
import { type OpenedPlugin, say } from "./example-plugin-host";

export const SHOWS = {
  october: { id: "october", name: "October", date: "2026-10-14", kind: "release", text: "October notes: new colours." },
  november: { id: "november", name: "November", date: "2026-11-18", kind: "release", text: "November notes: dark mode." },
  december: { id: "december", name: "December", date: "2026-12-22", kind: "release", text: "December notes: download your records as a file." },
} as const;

/** With the full stop some models put, which the screen would show doubled. */
const EXPORT = { topic: "export", want: "get my records in a file." };

/** Marge asks for her records in October and wants nothing else; the others are content. Calls with tools go to `teammates`. */
export function customers(teammates?: ModelResolver) {
  const calls: { model: string; who: string; prompt: string }[] = [];
  /** Names whose model call fails. */
  const broken = new Set<string>();
  const answer = (who: string, prompt: string): object => {
    if (prompt.includes("now talk to you")) return { said: "I'll believe it when I see it." };
    const reply: Reply = { said: `${who} is fine.`, feeling: "fine", about: "absent", proof: "", ask: null };
    if (who !== "Marge") return reply;
    if (prompt.includes("October notes: new colours.\n</shown>")) return { ...reply, said: "I need my records.", ask: EXPORT };
    if (prompt.includes("download your records as a file")) return { ...reply, said: "Thank you.", feeling: "keen", about: "fixed", proof: "download your records as a file" };
    // It misremembers the month. The plugin knows better.
    return { ...reply, said: "I asked in March.", feeling: "against" };
  };
  const model = (id: string, block?: string): GeneratorModel => {
    const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
      if ((options.tools ?? []).length > 0) return (teammates!(id as never, block as never) as GeneratorModel).generateStep!(options);
      const prompt = options.messages.map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
      if (prompt.includes("Cast six invented customers")) return say(JSON.stringify({ people: PEOPLE.map((one) => ({ id: one.id, job: `${one.name}'s job`, uses: "sends invoices" })) }));
      const who = /You are (\w+), an invented customer/.exec(prompt)?.[1];
      if (who === undefined) return say('{"items":[]}');
      calls.push({ model: id, who, prompt });
      if (broken.has(who)) throw new Error("No such model.");
      return say(JSON.stringify(answer(who, prompt)));
    };
    return { modelId: id, generate: step, generateStep: step };
  };
  const resolver = Object.assign((id: string, block?: string) => model(id, block), { resolveId: (id: string) => id }) as unknown as ModelResolver;
  return { resolver, calls, broken };
}

/** Which models are ready depends on the keys in the environment, so a machine's own mustn't decide it. */
export function onlyKeys(keys: Record<string, string>) {
  for (const name of ["AI_GATEWAY_API_KEY", "OPENROUTER_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"]) vi.stubEnv(name, keys[name] ?? "");
}

let sessions = 0;
export async function send(app: OpenedPlugin, action: string, input: object): Promise<{ group: Group; refused?: string }> {
  const sent = await app.client().flow("focus-group").send(action, input as never, { sessionId: `focus-group-${(sessions += 1)}` });
  const done = await sent.result();
  if (done.status !== "completed") throw new Error(`${action}: ${JSON.stringify(done.error)}`);
  return done.output as { group: Group; refused?: string };
}
export const startGroup = (app: OpenedPlugin) => send(app, "start", { product: "Tally" });
export const showThem = (app: OpenedPlugin, show: (typeof SHOWS)[keyof typeof SHOWS]) => send(app, "showThem", { show });
export const stored = async (app: OpenedPlugin, user?: string) => (await app.client(user).view(viewRef("focus-group", "show"), {} as never)).value as Group;
