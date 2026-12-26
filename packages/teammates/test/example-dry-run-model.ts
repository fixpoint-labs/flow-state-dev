/** What the two `dry-run` tests share: a plan whose Legal is never asked, a model that reads it and finds that, and the calls that check it. */
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import type { Finding, Plan, Reading } from "../../../plugins/dry-run/ui/rules";
import { type OpenedPlugin, say } from "./example-plugin-host";

export const READING: Reading = {
  title: "New prices",
  deadline: "1 March",
  background: ["The budget is approved"],
  steps: [
    { who: "Product", text: "Product writes the new terms" },
    { who: "Design", text: "Design draws the price page" },
    { who: "Marketing", text: "Marketing emails the terms to every customer" },
    { who: "", text: "Move everybody to the new prices" },
  ],
};
export const TEXT = `Everything is live by 1 March. The budget is approved.\n${READING.steps.map((step, i) => `${i + 1}. ${step.text}`).join("\n")}`;
export const LEGAL: Finding = { step: 3, how: "stops", given: 0, who: "Legal", what: "the new terms approved", task: "approve the new terms", after: 1, why: "Customers get terms that no lawyer has checked." };

type Call = { readonly kind: "read" | "review"; readonly model: string; readonly system: string; readonly user: string };
export function checker() {
  const calls: Call[] = [];
  const script = {
    reading: READING as Reading | "fails",
    findings: [LEGAL] as readonly Finding[] | "fails",
    /** Held back until this resolves. */
    hold: undefined as Promise<void> | undefined,
  };
  const model = (id: string): GeneratorModel => {
    const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
      const words = (role: string) =>
        (options.messages as { role: string; content: unknown }[])
          .filter((m) => m.role === role)
          .map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))
          .join("\n");
      const system = words("system");
      const kind = system.includes("Someone wrote a plan") ? "read" : system.includes("You review a plan") ? "review" : undefined;
      if (kind === undefined) return say('{"items":[]}');
      calls.push({ kind, model: id, system, user: words("user") });
      if (kind === "review") await script.hold;
      const answer = kind === "read" ? script.reading : script.findings;
      if (answer === "fails") throw new Error("Overloaded.");
      return say(JSON.stringify(kind === "read" ? answer : { findings: answer }));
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
export const start = (app: OpenedPlugin, over = "", text = TEXT, keep = false) => send(app, "start", { id: `plan-${(sessions += 1)}`, over, text, keep, model: MODEL });
export const stored = async (app: OpenedPlugin, user?: string) => (await app.client(user).view(viewRef("dry-run", "show"), {} as never)).value as Plan;
