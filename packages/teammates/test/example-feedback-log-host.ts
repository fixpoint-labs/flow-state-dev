/** What the tests of the `feedback-log` example plugin share: a scripted reader, and the feedback it reads. */
import { vi } from "vitest";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import type { Entry } from "../../../plugins/feedback-log/ui/rules";
import { say } from "./example-plugin-host";

/** No model key in the environment, whatever the machine has. Undo with `vi.unstubAllEnvs`. */
export const keyless = () => {
  for (const key of ["AI_GATEWAY_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY", "GEMINI_API_KEY", "OPENROUTER_API_KEY"]) vi.stubEnv(key, "");
};

/** One ticket or note as it is added. */
export const entry = (text: string, customer = "", more: Partial<Entry> = {}): Entry => ({ text, customer, person: "", email: "", date: null, ...more });

/** What the reader finds wherever its words stand: the words, what is wanted, its theme, and who the text says it is. */
export type Wish = readonly [quote: string, gist: string, theme: string, company?: string, person?: string];
export const CSV: Wish = ["We need a CSV export", "Export to CSV", "Export to CSV"];
/** The same wish in other words. */
export const SHEET: Wish = ["get our invoices into a spreadsheet", "Invoices in a spreadsheet", "Export to CSV"];
export const SSO: Wish = ["let us sign in with Okta", "Sign in with Okta", "Single sign-on"];

/**
 * A model that finds `wishes` in what it is given and groups them by theme, as told. `before` runs
 * ahead of each answer and may throw, as a model that can't be reached does.
 */
export function readerModel(wishes: readonly Wish[], before: (kind: "pull" | "group", prompt: string) => unknown = () => {}) {
  const calls: { kind: "pull" | "group"; model: string; tools: number; prompt: string }[] = [];
  const resolver = Object.assign(
    (model: string, blockName?: string): GeneratorModel => {
      const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
        const kind = blockName === "feedback-log-pull-requests" ? "pull" : blockName === "feedback-log-group-requests" ? "group" : undefined;
        if (kind === undefined) return say('{"items":[]}');
        const prompt = (options.messages as { role: string; content: unknown }[]).filter((one) => one.role === "user").map((one) => (typeof one.content === "string" ? one.content : (one.content as { text?: string }[]).map((part) => part.text ?? "").join(""))).join("\n");
        calls.push({ kind, model, tools: options.tools?.length ?? 0, prompt });
        await before(kind, prompt);
        if (kind === "pull") {
          const entries = [...prompt.matchAll(/<entry n="(\d+)"[^>]*>\n([\s\S]*?)\n<\/entry>/g)];
          return say(JSON.stringify({ requests: entries.flatMap(([, entry, text]) => wishes.filter(([quote]) => text!.includes(quote) || quote.startsWith("Invented")).map(([quote, gist, , company = "", person = ""]) => ({ entry: Number(entry), quote, gist, company, person, date: "" }))) }));
        }
        const known = [...prompt.matchAll(/^\[(\S+)\] ([^.\n]+)/gm)].map(([, id, title]) => ({ id: id!, title: title! }));
        const groups = new Map<string, number[]>();
        for (const [, number, gist] of prompt.matchAll(/^(\d+)\. (.*?) <words>/gm)) {
          const theme = wishes.find((one) => one[1] === gist)?.[2];
          if (theme !== undefined) groups.set(theme, [...(groups.get(theme) ?? []), Number(number)]);
        }
        return say(JSON.stringify({ groups: [...groups].map(([title, requests]) => ({ theme: known.find((one) => one.title === title)?.id ?? "", title, about: "", requests })) }));
      };
      return { modelId: model, generate: step, generateStep: step };
    },
    { resolveId: (id: string) => id },
  ) as unknown as ModelResolver;
  return { resolver, calls };
}
