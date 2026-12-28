/** A model for the Weekly Report tests: words the records it is given, and stays out of everything else. */
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { type ModelCall, scriptedModel } from "./example-plugin-host";

type Worded = { text: string; quote: string; doubt: boolean; worth: boolean };

/** `word` gets the text of each record and answers for each. Other calls play `steps`, as in every plugin's tests. */
export function readingModelOf(word: (records: readonly string[]) => readonly Worded[], steps: readonly GeneratorModelResult[] = []) {
  const { resolver, calls } = scriptedModel(steps);
  const other = resolver("any") as GeneratorModel;
  const prompts: string[] = [];
  const tools: number[] = [];
  /** The models asked for by name. */
  const asked: string[] = [];
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    const said = options.messages.map((one: { content?: unknown }) => (typeof one.content === "string" ? one.content : JSON.stringify(one.content))).join("\n");
    const records = [...said.matchAll(/<record id="\d+" kind="\w+">([\s\S]*?)<\/record>/g)].map((match) => match[1]!);
    if (records.length === 0 || !said.includes("weekly status report")) return other.generateStep!(options);
    prompts.push(said);
    tools.push((options.tools ?? []).length);
    const lines = word(records).map((one, i) => ({ id: String(i + 1), ...one }));
    return { text: JSON.stringify({ lines }), finishReason: "stop" } as GeneratorModelResult;
  };
  const model: GeneratorModel = { modelId: "scripted/weekly-report", generate: step, generateStep: step };
  return { resolver: Object.assign((id: string) => (asked.push(id), model), { resolveId: (id: string) => id }) as ModelResolver, prompts, tools, asked, calls: calls as readonly ModelCall[] };
}
