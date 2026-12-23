/** What the two `dry-run` tests share: a plan whose Legal is never asked, a model that reads it, plays its roles and looks up what they need, and the calls that run it. */
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import type { Plan, Reading, Reply, Ruling } from "../../../plugins/dry-run/ui/rules";
import { type OpenedPlugin, say } from "./example-plugin-host";

const LINES: readonly (readonly [who: string, text: string, tells?: string])[] = [
  ["Product", "Product writes the new terms"],
  ["Product", "Product hands the terms to Marketing", "Marketing"],
  ["Design", "Design draws the price page"],
  ["Billing", "Billing loads the secret discount table"],
  ["Marketing", "Marketing writes the email"],
  ["Support", "Support prepares answers"],
  ["Marketing", "Marketing emails the terms to every customer"],
  ["Support", "Support answers customers"],
];
export const TEXT = LINES.map(([, text], i) => `${i + 1}. ${text}`).join("\n");
export const READING: Reading = {
  title: "New prices",
  roles: [{ name: "Marketing", prop: "megaphone" }],
  steps: LINES.map(([who, text, tells]) => ({ who, text, tells: tells === undefined ? [] : [{ who: tells, words: `to ${tells}` }] })),
};
export const NEED = { what: "the terms approved", from: "Legal", have: false, waiting: "I can't send this. I'm waiting on Legal." };
export const RULING: Ruling = { how: "breaks", who: "Legal", what: "the terms approved", task: "approve the terms", step: 0, after: 1 };

type Call = { readonly kind: "read" | "play" | "rule"; readonly model: string; readonly prompt: string; readonly system: string };
/** Marketing can't send the email without Legal; everybody else gets on with it. */
export function players() {
  const calls: Call[] = [];
  const script = {
    /** Steps, by their words, whose model call fails. */
    broken: new Set<string>(),
    reading: READING as Reading | "fails",
    ruling: RULING,
    /** Held back until this resolves. */
    hold: undefined as Promise<void> | undefined,
  };
  const model = (id: string): GeneratorModel => {
    const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
      const words = (messages: readonly { content?: unknown }[]) => messages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
      const prompt = words(options.messages);
      const system = words(options.messages.filter((m) => m.role === "system"));
      const kind = prompt.includes("Someone wrote a plan") ? "read" : prompt.includes("in a rehearsal") ? "play" : prompt.includes("is being rehearsed") ? "rule" : undefined;
      if (kind === undefined) return say('{"items":[]}');
      calls.push({ kind, model: id, prompt, system });
      if (kind === "read") {
        if (script.reading === "fails") throw new Error("No such model.");
        return say(JSON.stringify(script.reading));
      }
      await script.hold;
      if (kind === "rule") return say(JSON.stringify(script.ruling));
      const now = /Your step now: (.*)/.exec(prompt)![1]!;
      if (script.broken.has(now)) throw new Error("Overloaded.");
      const reply: Reply = { doing: `Done: ${now}.`, needs: now.startsWith("Marketing emails") ? [{ ...NEED, have: prompt.includes("Legal: approve the terms") }] : [] };
      return say(JSON.stringify(reply));
    };
    return { modelId: id, generate: step, generateStep: step };
  };
  const resolver = Object.assign((id: string) => model(id), { resolveId: (id: string) => id }) as unknown as ModelResolver;
  return { resolver, calls, script };
}

let sessions = 0;
export async function send(app: OpenedPlugin, action: string, input: object = {}, user?: string): Promise<{ plan: Plan; refused?: string }> {
  const sent = await app.client(user).flow("dry-run").send(action, input as never, { sessionId: `dry-run-${(sessions += 1)}` });
  const done = await sent.result();
  if (done.status !== "completed") throw new Error(`${action}: ${JSON.stringify(done.error)}`);
  return done.output as { plan: Plan; refused?: string };
}
/** One the plugin allows, and not the one the teammates use. */
export const MODEL = "openai/gpt-6-sol";
export const start = (app: OpenedPlugin, over = "", text = TEXT) => send(app, "start", { id: `plan-${(sessions += 1)}`, over, text, model: MODEL });
export const stored = async (app: OpenedPlugin, user?: string) => (await app.client(user).view(viewRef("dry-run", "show"), {} as never)).value as Plan;
