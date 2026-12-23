/** What the two `focus-group` tests share: a model that reads feedback and release notes by script, and the calls that send them. */
import { vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import type { Desk } from "../../../plugins/focus-group/ui/rules";
import { type OpenedPlugin, say } from "./example-plugin-host";

export const FIRST = "Dana Reyes wrote on 14 October: I copy every invoice over by hand. The app logs me out daily.";
export const SECOND = "From Tom Okafor. Is there any way to get my invoices out as CSV?";
export const NOTES = "- Export any list to CSV\n- Paying in halves is planned for spring";

const item = (over: object) => ({ who: "", date: "", dateWritten: "", quote: "", want: "", same: null, ...over });
/** The request's name in a prompt's list, as `r2`. */
const named = (prompt: string, want: string) => new RegExp(`(r\\d+): ${want}`).exec(prompt)?.[1] ?? null;

/**
 * Hears two requests in {@link FIRST} and the first of them again in {@link SECOND}, each time with
 * one more that nobody said. Calls with tools go to `teammates`.
 */
export function reader(teammates?: ModelResolver) {
  const calls: { model: string; system: string; user: string }[] = [];
  const state = { broken: false };
  const answer = (user: string): object => {
    if (user.includes("<feedback>")) {
      const known = user.split("<feedback>")[0]!;
      const items = [
        item({ who: "Dana Reyes", date: "2026-10-14", dateWritten: "14 October", quote: "I copy every invoice over by hand.", want: "Export invoices to a file" }),
        item({ who: "Dana Reyes", date: "2026-10-14", dateWritten: "14 October", quote: "The app logs me out daily.", want: "Stay logged in" }),
        item({ who: "Tom Okafor", quote: "Is there any way to get my invoices out as CSV?", want: "Get a CSV", same: named(known, "Export invoices to a file") }),
      ].filter((one) => user.includes(one.quote));
      return { items: [...items, item({ who: "Nobody", quote: "Everyone should get a refund today.", want: "Give refunds" })] };
    }
    if (user.includes("<requests>")) {
      const finding = (want: string, says: string, proof: string) => ({ request: named(user, want), says, proof });
      return {
        findings: [finding("Export invoices to a file", "answered", "Export any list to CSV"), finding("Stay logged in", "answered", "You now stay logged in for good")].filter((one) => one.request !== null),
      };
    }
    return { replies: [...user.matchAll(/^(r\d+)\n<customer>\n(\w+)/gm)].map(([, to, who]) => ({ to, text: `Hi ${who}, you can now export any list to CSV.` })) };
  };
  const model = (id: string, block?: string): GeneratorModel => {
    const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
      if ((options.tools ?? []).length > 0) return (teammates!(id as never, block as never) as GeneratorModel).generateStep!(options);
      const of = (role: string) => options.messages.flatMap((m: { role?: string; content?: unknown }) => (m.role === role ? [typeof m.content === "string" ? m.content : JSON.stringify(m.content)] : [])).join("\n");
      const user = of("user");
      if (!/<(feedback|requests|customer)>/.test(user)) return say('{"items":[]}');
      calls.push({ model: id, system: of("system"), user });
      if (state.broken) throw new Error("No such model.");
      return say(JSON.stringify(answer(user)));
    };
    return { modelId: id, generate: step, generateStep: step };
  };
  const resolver = Object.assign((id: string, block?: string) => model(id, block), { resolveId: (id: string) => id }) as unknown as ModelResolver;
  return { resolver, calls, state };
}

/** Which models are ready depends on the keys in the environment, so a machine's own mustn't decide it. */
export function onlyKeys(keys: Record<string, string>) {
  for (const name of ["AI_GATEWAY_API_KEY", "OPENROUTER_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"]) vi.stubEnv(name, keys[name] ?? "");
}

type Done = { desk: Desk; refused?: string; batch: string; added: number; joined: number; dropped: number; release: string };
let sessions = 0;
export async function send(app: OpenedPlugin, action: string, input: object): Promise<Done> {
  const sent = await app.client().flow("focus-group").send(action, input as never, { sessionId: `focus-group-${(sessions += 1)}` });
  const done = await sent.result();
  if (done.status !== "completed") throw new Error(`${action}: ${JSON.stringify(done.error)}`);
  return done.output as Done;
}
export const add = (app: OpenedPlugin, text: string, date = "2026-11-02") => send(app, "add", { text, who: "", date });
export const check = (app: OpenedPlugin, over: object = {}) => send(app, "check", { name: "Version 4.2", date: "2026-12-22", draft: false, text: NOTES, ...over });
export const stored = async (app: OpenedPlugin, user?: string) => (await app.client(user).view(viewRef("focus-group", "desk"), {} as never)).value as Desk;
