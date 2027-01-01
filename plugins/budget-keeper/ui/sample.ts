/** The team the first screen shows while nobody has worked yet: made up, labelled, and only ever in the page. Its prices are the real list's. */
import type { Task, Teammate } from "./api";
import type { Kept, Source, Usage } from "./rules";
import { EMPTY } from "./rules";

const OPUS = "anthropic/claude-opus-5-6";
const SONNET = "anthropic/claude-sonnet-5-6";
const HAIKU = "anthropic/claude-haiku-5-5";
const SOL = "openai/gpt-6.2-sol";
export const SAMPLE_MODELS = [SONNET, OPUS, HAIKU, SOL] as const;

const model = (source: string, inputTokens: number, outputTokens: number, provider = source.split("/")[0]!): Source => ({ source, kind: "model", billing: null, costUsd: null, runs: 1, unreported: 0, inputTokens, outputTokens, provider });
const usage = (scale: number): Usage[] => [
  { worker: "writer", gone: false, bySource: [model(OPUS, 980_000 * scale, 146_000 * scale)] },
  { worker: "researcher", gone: false, bySource: [model(SONNET, 1_010_000 * scale, 62_000 * scale, "openrouter")] },
  { worker: "chief", gone: false, bySource: [model(SOL, 410_000 * scale, 30_000 * scale, "vercel")] },
];
export const SAMPLE_USAGE = { month: usage(1), week: usage(0.3), yesterday: usage(0.05), today: usage(0.04) } as const;

export const SAMPLE_TEAM: readonly Teammate[] = [
  { id: "writer", name: "Writer", model: OPUS, suggestions: [] },
  { id: "researcher", name: "Researcher", model: null, suggestions: [] },
  { id: "chief", name: "Chief of Staff", model: SOL, suggestions: [] },
];

const task = (id: string, title: string, assignee: string, ran: string, inputTokens: number, outputTokens: number): Task => ({
  id,
  title,
  assignee,
  goal: null,
  context: null,
  startedAt: Date.now(),
  status: "done",
  ownerSessionId: "",
  updatedAt: Date.now(),
  completedAt: Date.now(),
  spend: { harness: null, model: ran, inputTokens, outputTokens, costUsd: null },
});
export const SAMPLE_JOB = "Write a two-sentence release note: exports now finish in seconds, and big ones no longer time out.";
export const SAMPLE_TASKS: readonly Task[] = [
  { ...task("t1", "Release note for faster exports", "writer", OPUS, 212_000, 31_000), goal: SAMPLE_JOB },
  task("t2", "Compare three billing providers", "researcher", SONNET, 340_000, 21_000),
  task("t3", "Rewrite the pricing page", "writer", OPUS, 128_000, 19_000),
];

export const SAMPLE_KEPT: Kept = { ...EMPTY, budget: 15 };
export const SAMPLE_ANSWERS = {
  from: "Exports now finish in seconds, however much you're exporting. The large ones that used to time out will simply complete, so you can stop splitting them up.",
  to: "Your exports are now ready in seconds instead of minutes. Large exports no longer time out, so you can download everything in one go.",
} as const;
export const SAMPLE_USED = { from: { input: 420, output: 46 }, to: { input: 420, output: 41 } } as const;
