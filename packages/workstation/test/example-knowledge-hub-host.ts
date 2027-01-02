/** What the tests of the `knowledge-hub` example plugin share: a scripted librarian and the ways into the hub. */
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import type { Capture, Chart, Desk, Drawn, Head, Mate, Note, Sorted, Verdict } from "../../../plugins/knowledge-hub/ui/rules";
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
  overview: string;
  left: number;
  heard: number;
  unheard: boolean;
  drawing: boolean;
  twins: number;
}
export const show = async (app: OpenedPlugin, user?: string): Promise<Hub> => (await app.client(user).view(viewRef(SLUG, "show"), {} as never)).value as Hub;
export const read = async (app: OpenedPlugin, id: string): Promise<{ note: Note | null; sources: Capture[]; related: { id: string; why: string }[] }> => (await app.client().view(viewRef(SLUG, "note"), { id } as never)).value as never;
export const map = async (app: OpenedPlugin): Promise<Chart> => (await app.client().view(viewRef(SLUG, "map"), {} as never)).value as never;
export async function run<T = { refused?: string; id?: string }>(app: OpenedPlugin, action: string, input: Record<string, unknown> = {}): Promise<T> {
  const done = await (await app.client().flow(SLUG).send(action, input, { sessionId: `s-${Math.random()}` })).result({ pollMs: 20 });
  if (done.status !== "completed") throw new Error(done.error?.message ?? done.status);
  return done.output as T;
}
export const keep = (app: OpenedPlugin, text: string, more: Record<string, unknown> = {}) => run(app, "keep", { id: `c-${text}`.slice(0, 60), text, by: "you", ...more });

type Exchange = { readonly user?: string; readonly task?: string; readonly teammate: string };
/** An evaluation model that judges each exchange by `judge`, or can't be reached when that answers nothing. */
export function evaluation(judge: (one: Exchange) => Verdict | undefined) {
  const asked: Exchange[] = [];
  const model = {
    specificationVersion: "v4",
    provider: "scripted",
    modelId: "scripted-evaluator",
    supportedQuestionTypes: ["choice", "score", "boolean"],
    doEvaluate: async ({ state }: { state: unknown }) => {
      // The AI SDK hands a model its state in parts.
      const one = (Array.isArray(state) ? (state[0] as { value: unknown }).value : state) as Exchange;
      asked.push(one);
      const verdict = judge(one);
      if (verdict === undefined) throw new Error("no evaluator");
      return { answers: { keep: { type: "choice", choice: verdict.keep }, kind: { type: "choice", choice: verdict.kind }, misuse: { type: "boolean", probability: verdict.misuse ? 0.9 : 0.1 } }, usage: { inputTokens: 1, outputTokens: 1 }, warnings: [] };
    },
  };
  return { asked, attach: (resolver: ModelResolver): ModelResolver => Object.assign(resolver, { resolveEvaluationModel: async () => model }) as ModelResolver };
}

/** How a capture is sorted: by the first of these its words hold. */
export interface Rule {
  readonly has: string;
  readonly note?: string;
  readonly aside?: string;
  readonly work?: string;
  readonly who?: string;
}
type Kind = "sort" | "write" | "map" | "judge";
const BLOCKS: Record<string, Kind> = { sortCaptures: "sort", writeNote: "write", drawMap: "map", judgeHeardWithHelper: "judge" };
const NOTHING: Drawn = { places: [], links: [], twins: [] };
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
        const kind = BLOCKS[blockName ?? ""];
        if (kind === undefined) return others(options.messages as never);
        const prompt = textOf(options.messages as never);
        calls.push({ kind, tools: options.tools?.length ?? 0, prompt });
        const instead = await before(kind, prompt);
        if (instead !== undefined) return say(JSON.stringify(instead));
        if (kind === "map") return say(JSON.stringify(NOTHING));
        if (kind === "judge") throw new Error("no helper");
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
