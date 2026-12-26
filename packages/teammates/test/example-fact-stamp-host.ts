/** What the two tests of the `fact-stamp` example plugin share: its two scripted models, and a project with files to check against. */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { type ModelCall, say } from "./example-plugin-host";

/** No model key in the environment, whatever the machine has. Undo with `vi.unstubAllEnvs`. */
export const keyless = () => {
  for (const key of ["AI_GATEWAY_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY", "GEMINI_API_KEY", "OPENROUTER_API_KEY"]) vi.stubEnv(key, "");
};

export type Ruling = { verdict: "supports" | "contradicts" | "unclear"; why: string; swaps: { wrong: string; right: string }[] } | Error;
/** The finder plays `steps`, or what they answer to its step number and prompt; the model that decides plays `rulings`. Notes which model each ran on, and what it was given. */
export function twoModels(steps: GeneratorModelResult[] | ((step: number, prompt: string) => GeneratorModelResult | undefined | Promise<GeneratorModelResult | undefined>), rulings: Ruling[] = []) {
  const finder: ModelCall[] = [];
  const judge: { model: string; prompt: string }[] = [];
  const words = (options: { messages: unknown }) => JSON.stringify(options.messages);
  const resolver = Object.assign(
    (modelId: string, blockName?: string): GeneratorModel => {
      const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
        if (blockName === "fact-stamp-judge") {
          judge.push({ model: modelId, prompt: words(options) });
          const next = rulings.shift() ?? new Error("nobody home");
          if (next instanceof Error) throw next;
          return say(JSON.stringify(next));
        }
        const tools = (options.tools ?? []).map((tool) => tool.name);
        if (tools.length === 0) return say('{"items":[]}');
        finder.push({ tools, prompt: words(options) });
        return (typeof steps === "function" ? await steps(finder.length - 1, finder.at(-1)!.prompt) : steps[finder.length - 1]) ?? say("Done.");
      };
      return { modelId, generate: step, generateStep: step };
    },
    { resolveId: (id: string) => id },
  ) as unknown as ModelResolver;
  return { resolver, finder, judge };
}

/** Commit a file to the repository the opened app works in, a neighbour of its HOME: the project's files are read as committed. */
export const write = (name: string, text: string) => {
  const repo = join(process.env.HOME!, "../repo");
  writeFileSync(join(repo, name), text);
  execFileSync("git", ["-C", repo, "add", name]);
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", name]);
};
