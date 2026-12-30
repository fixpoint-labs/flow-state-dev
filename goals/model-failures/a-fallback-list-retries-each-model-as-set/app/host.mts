/**
 * The fallback-retries goal's flow, `retries`, and the host that serves it.
 * Every model is the real AI SDK adapter over `@ai-sdk/openai`'s chat model
 * (the Responses model for `raninside`), calling the goal's local model server
 * at `MODEL_URL`, and every list is an intent of a real `createModelResolver`
 * with `retryPolicy.maxAttemptsPerModel` set to the run's setting. The model
 * ids carry the leg's tag, the setting and the reading (`host` or `cli`), so
 * each run counts its own calls on the server.
 *
 * `GOAL_CONTROL=nested-retries` builds the lists of `generate-503`,
 * `stream-503` and `stream-mid` with `createFallbackModel` over models that
 * drop the list's call mark before the adapter sees it, so the SDK's retries
 * and the adapter's mid-answer retry run under the list's again.
 */
import { createModelResolver, defineFlow, generator, providerTool } from "@flow-state-dev/core";
import { createFallbackModel } from "@flow-state-dev/core/models";
import type { GeneratorModel } from "@flow-state-dev/core/types";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { createOpenAI } from "@ai-sdk/openai";
import { z } from "zod";

/** The list's call mark, as the adapter reads it. Named here only for the control. */
const LIST_CALL = Symbol.for("fsd.listCall");

/** Each action: its intent's script, whether it streams, and how its model is named. */
export const ACTIONS = {
  "generate-503": { script: "fail503", streamed: false },
  "stream-503": { script: "fail503", streamed: true },
  "stream-mid": { script: "failmid", streamed: true },
  recovers: { script: "once", streamed: true },
  "retry-after-generate": { script: "limited", streamed: false },
  "retry-after-stream": { script: "limited", streamed: true },
  "nested-generate": { script: "fail503", streamed: false, nested: true },
  "nested-stream": { script: "fail503", streamed: true, nested: true },
  "ran-inside": { script: "raninside", streamed: true },
} as const satisfies Record<string, { script: string; streamed: boolean; nested?: boolean }>;
export type Action = keyof typeof ACTIONS;

/** The failing model's id on the server, and the model that answers after it. */
export const failingId = (action: Action, setting: number, reading: string) => `${ACTIONS[action].script}.${action}.s${setting}.${reading}`;
export const backupId = (action: Action, setting: number, reading: string) => `backup.${action}.s${setting}.${reading}`;

export function buildHost(reading: "host" | "cli", setting: number, extra: Record<string, unknown> = {}) {
  const MODEL_URL = process.env.MODEL_URL ?? "";
  if (MODEL_URL === "") throw new Error("MODEL_URL names the goal's local model server");
  const control = process.env.GOAL_CONTROL ?? "";
  const provider = createOpenAI({ baseURL: `${MODEL_URL}/v1`, apiKey: "goal" });
  const retryPolicy = { maxAttemptsPerModel: setting, baseDelayMs: 10, maxDelayMs: 1000 };

  const actions = Object.keys(ACTIONS) as Action[];
  const intents: Record<string, string[]> = {};
  for (const action of actions) {
    const failing = `openai/${failingId(action, setting, reading)}`;
    // A nested leg's intent holds the failing model alone; the generator's model array adds the backup.
    intents[action] = "nested" in ACTIONS[action] ? [failing] : [failing, `openai/${backupId(action, setting, reading)}`];
  }
  const modelResolver = createModelResolver({
    // A Responses API call finishes a tool call mid-stream; chat completions only at its end.
    providers: { openai: (id: string) => (id.startsWith("raninside") ? provider.responses(id) : provider.chat(id)) },
    intents,
    defaultModel: `openai/backup.default.s${setting}.${reading}`,
    retryPolicy,
  });

  const unmarked = (model: GeneratorModel): GeneratorModel =>
    new Proxy(model, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver) as unknown;
        if (typeof value !== "function" || !["generate", "stream", "generateStep", "streamStep"].includes(String(prop))) return value;
        return (options: Record<PropertyKey, unknown>) => {
          const { [LIST_CALL]: _mark, ...rest } = options;
          return (value as (o: unknown) => unknown).call(target, rest);
        };
      },
    });
  /** What a generator names: the intent, or under the control a list whose models never see the mark. */
  const modelFor = (action: Action): string | string[] | GeneratorModel => {
    if ("nested" in ACTIONS[action]) return [`intent/${action}`, `openai/${backupId(action, setting, reading)}`];
    if (control !== "nested-retries") return `intent/${action}`;
    return createFallbackModel({
      groupName: `intent/${action}`,
      models: intents[action]!.map((id) => ({ modelId: id, providerName: "openai", model: unmarked(modelResolver(id)) })),
      retryPolicy,
    });
  };

  const search = providerTool("web_search", provider.tools.webSearch({}));
  const input = z.object({ message: z.string() });
  const flowActions = Object.fromEntries(
    actions.map((action) => [
      action,
      generator({
        name: action,
        model: modelFor(action) as never,
        inputSchema: input,
        prompt: "Answer in one sentence.",
        user: (i: { message: string }) => i.message,
        // A streamed generator shows its message; an unstreamed one only returns its text.
        ...(ACTIONS[action].streamed ? { itemVisibility: { client: true, history: true } } : {}),
        ...(action === "ran-inside" ? { providerTools: [search] } : {}),
      }),
    ])
  );
  const retries = defineFlow({ kind: "retries", actions: flowActions as never })();

  return createFlowState({
    flows: [retries],
    modelResolver,
    stores: { default: { primary: inMemoryStores() } },
    ...extra,
  } as never);
}
