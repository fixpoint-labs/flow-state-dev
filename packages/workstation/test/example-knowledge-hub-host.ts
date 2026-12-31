/** What the tests of the `knowledge-hub` example plugin share: a scripted librarian and the ways into the hub. */
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import type { Capture, Desk, Head, Mate, Note, Sorted } from "../../../plugins/knowledge-hub/ui/rules";
import { type OpenedPlugin, say } from "./example-plugin-host";

export const SLUG = "knowledge-hub";
export interface Hub {
  desk: Omit<Desk, "team">;
  team: Mate[];
  filing: boolean;
  waiting: Capture[];
  waits: number;
  aside: Capture[];
  notes: Head[];
  sample: boolean;
}
export const show = async (app: OpenedPlugin, user?: string): Promise<Hub> => (await app.client(user).view(viewRef(SLUG, "show"), {} as never)).value as Hub;
export const read = async (app: OpenedPlugin, id: string): Promise<{ note: Note | null; sources: Capture[] }> => (await app.client().view(viewRef(SLUG, "note"), { id } as never)).value as never;
export async function run<T = { refused?: string; id?: string }>(app: OpenedPlugin, action: string, input: Record<string, unknown> = {}): Promise<T> {
  const done = await (await app.client().flow(SLUG).send(action, input, { sessionId: `s-${Math.random()}` })).result({ pollMs: 20 });
  if (done.status !== "completed") throw new Error(done.error?.message ?? done.status);
  return done.output as T;
}
export const keep = (app: OpenedPlugin, text: string, more: Record<string, unknown> = {}) => run(app, "keep", { id: `c-${text}`.slice(0, 60), text, by: "you", ...more });

/** How a capture is sorted: by the first of these its words hold. */
export interface Rule {
  readonly has: string;
  readonly note?: string;
  readonly aside?: string;
  readonly work?: string;
  readonly who?: string;
}
type Kind = "sort" | "write";
const textOf = (messages: readonly { role: string; content?: unknown }[]) =>
  messages.filter((one) => one.role === "user").map((one) => (typeof one.content === "string" ? one.content : (one.content as { text?: string }[]).map((part) => part.text ?? "").join(""))).join("\n");
/**
 * A model that sorts captures by `rules`, and writes a note as what it said plus each capture. `before`
 * runs ahead of each answer: what it returns is the answer, and it may throw, as a model that can't be reached does.
 */
export function librarianModel(rules: readonly Rule[], before: (kind: Kind, prompt: string) => unknown = () => undefined, others: (messages: readonly { role: string; content?: unknown }[]) => GeneratorModelResult = () => say('{"items":[]}')) {
  const calls: { kind: Kind; tools: number; prompt: string }[] = [];
  const resolver = Object.assign(
    (model: string, blockName?: string): GeneratorModel => {
      const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
        const kind: Kind | undefined = blockName === "sortCaptures" ? "sort" : blockName === "writeNote" ? "write" : undefined;
        if (kind === undefined) return others(options.messages as never);
        const prompt = textOf(options.messages as never);
        calls.push({ kind, tools: options.tools?.length ?? 0, prompt });
        const instead = await before(kind, prompt);
        if (instead !== undefined) return say(JSON.stringify(instead));
        const captures = [...prompt.matchAll(/<capture n="(\d+)"[^>]*>\n([\s\S]*?)(?:\n<situation>[\s\S]*?)?\n<\/capture>/g)].map(([, n, text]) => ({ n: Number(n), text: text! }));
        if (kind === "write") return say(JSON.stringify({ body: [/<note [^>]*>\n([\s\S]*?)\n<\/note>/.exec(prompt)![1]!, ...captures.map((one) => one.text)].filter(Boolean).join("\n\n") }));
        const part = (name: string) => [...(new RegExp(`<${name}>\\n([\\s\\S]*?)\\n</${name}>`).exec(prompt)?.[1] ?? "").matchAll(/^(\d+)\. (?:\[\w+\] )?([^:(\n]+)/gm)].map(([, n, title]) => ({ n: Number(n), title: title!.trim() }));
        const [notes, team] = [part("notes"), part("team")];
        const sorted = { notes: [] as Sorted["notes"][number][], aside: [] as Sorted["aside"][number][], work: [] as Sorted["work"][number][] };
        for (const { n, text } of captures) {
          const rule = rules.find((one) => text.includes(one.has));
          if (rule?.note !== undefined) {
            const same = sorted.notes.findIndex((one) => one.title === rule.note);
            const now = sorted.notes[same] ?? { note: notes.find((one) => one.title === rule.note)?.n ?? 0, title: rule.note, type: "topic", about: `About ${rule.note}.`, tags: ["tag"], captures: [], related: [] };
            sorted.notes[same < 0 ? sorted.notes.length : same] = { ...now, captures: [...now.captures, n] };
          }
          if (rule?.aside !== undefined) sorted.aside.push({ capture: n, why: rule.aside });
          if (rule?.work !== undefined) sorted.work.push({ title: rule.work, goal: text, who: team.find((one) => one.title === rule.who)?.n ?? 0, captures: [n] });
        }
        return say(JSON.stringify(sorted));
      };
      return { modelId: model, generate: step, generateStep: step };
    },
    { resolveId: (id: string) => id },
  ) as unknown as ModelResolver;
  return { resolver, calls };
}
