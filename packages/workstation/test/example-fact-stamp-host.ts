/** What the tests of the `fact-stamp` example plugin share: a real host with it and the `artifacts` plugin it stands on, its two scripted models, and a project with files to read. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createClient, type Client } from "@flow-state-dev/client";
import type { defineKit } from "@flow-state-dev/core";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { openWorkstation } from "../host.mts";
import { say } from "./example-plugin-host";

/** The team's model in these tests, and another one that Settings can choose for a type of work. */
export const LUNA = "openai/gpt-6-luna";
export const HAIKU = "anthropic/claude-haiku-5-5";

export type Ruling = { verdict: "supports" | "contradicts" | "unclear"; why: string; swaps: { wrong: string; right: string }[] } | Error;
export type Findings = { sentence: number; fact: string; passages: { source: number; words: string }[] }[] | Error;
export interface Script {
  /** What the finder answers to its question. */
  find?: (question: string) => Findings;
  /** What the model that decides answers, by the claim and the passage. */
  rule?: (claim: string, passage: string) => Ruling;
  /** A teammate's turn, step by step. */
  steps?: GeneratorModelResult[];
  /** What Settings chose per type of work. */
  work?: Record<string, string>;
}
const inside = (tag: string, text: string) => new RegExp(`<${tag}[^>]*>([^]*?)</${tag}>`).exec(text)?.[1] ?? "";
/** Notes every question, with the model it went to. */
export function models(script: Script) {
  const asked: { block: string; model: string; prompt: string }[] = [];
  let step = 0;
  const resolver = Object.assign(
    (modelId: string, blockName = ""): GeneratorModel => {
      const generate: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
        const prompt = options.messages.map((one: { content?: unknown }) => (typeof one.content === "string" ? one.content : JSON.stringify(one.content))).join("\n");
        const answer = <T>(value: T | Error): GeneratorModelResult => {
          if (value instanceof Error) throw value;
          return say(JSON.stringify(value));
        };
        if (blockName.startsWith("fact-stamp")) asked.push({ block: blockName, model: modelId, prompt });
        // Long enough for a second window to ask meanwhile.
        await new Promise((done) => setTimeout(done, 30));
        if (blockName === "fact-stamp-finder") return answer(((facts) => (facts instanceof Error ? facts : { facts }))(script.find?.(prompt.slice(prompt.indexOf("<sources>"))) ?? []));
        if (blockName === "fact-stamp-judge") return answer(script.rule?.(inside("claim", prompt), inside("passage", prompt)) ?? new Error("nobody home"));
        if ((options.tools ?? []).length === 0) return say('{"items":[]}');
        return script.steps?.[step++] ?? say("Done.");
      };
      return { modelId, generate, generateStep: generate };
    },
    { resolveId: (id: string) => (id.startsWith("intent/") ? (script.work?.[id] ?? LUNA) : id) },
  ) as unknown as ModelResolver;
  return { resolver, asked };
}

const PLUGINS = resolve(import.meta.dirname, "../../../plugins");
const closing: (() => Promise<unknown> | void)[] = [];
export async function closeHosts(): Promise<void> {
  for (const close of closing.splice(0).reverse()) await close();
}
/** Workstation with both plugins, over a project with these files. */
export async function openBoth(resolver: ModelResolver, files: Record<string, string> = {}): Promise<{ fetcher: typeof fetch; client: Client }> {
  const root = mkdtempSync(join(tmpdir(), "fact-stamp-"));
  closing.push(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "repo");
  execFileSync("git", ["init", "-q", repo]);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(repo, name), text);
  execFileSync("git", ["-C", repo, "add", "."]);
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "Start", "--allow-empty"]);
  // Imported at run time: `plugins/` has no packages of its own for the type check to follow.
  const kitOf = async (slug: string) => ((await import(/* @vite-ignore */ join(PLUGINS, slug, "kit/index.ts"))) as { default: ReturnType<typeof defineKit> }).default({});
  const app = await openWorkstation({ store: join(root, "workstation.sqlite"), model: LUNA, userId: "alice", workdir: repo, runsRoot: join(root, "runs"), modelResolver: resolver, kits: [await kitOf("artifacts"), await kitOf("fact-stamp")] });
  closing.push(() => (app as unknown as { dispose?: () => Promise<void> }).dispose?.());
  const fetcher = createInProcessFetch(app as never) as unknown as typeof fetch;
  return { fetcher, client: createClient({ userId: "alice", baseUrl: "", fetcher }) };
}
/** Run an action and answer with its output. */
export async function run<T>(client: Client, flow: string, action: string, input: Record<string, unknown>): Promise<T> {
  const done = await (await client.flow(flow).send(action, input, { sessionId: `test-${Math.random()}` })).result({ pollMs: 30 });
  if (done.status !== "completed") throw new Error(JSON.stringify(done.error));
  return done.output as T;
}
