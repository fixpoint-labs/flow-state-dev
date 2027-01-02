// ../../plugins/budget-keeper/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

// ../../plugins/budget-keeper/kit/flow.ts
import { defineFlow, defineView, generator, handler, sequencer } from "@flow-state-dev/core";
import { z as z4 } from "zod";

// ../../plugins/budget-keeper/ui/listed.ts
var LISTED = {
  on: "2026-12-23",
  prices: {
    "alibaba/qwen-3-14b": [0.12, 0.24],
    "alibaba/qwen-3-30b": [0.12, 0.5],
    "alibaba/qwen-3-32b": [0.15, 0.6],
    "alibaba/qwen3-coder-30b-a3b": [0.15, 0.6],
    "alibaba/qwen3-coder-next": [0.5, 1.2],
    "alibaba/qwen3-next-80b-a3b-instruct": [0.09, 1.1],
    "alibaba/qwen3-vl-instruct": [0.2, 0.88],
    "alibaba/qwen3.5-flash": [0.1, 0.4],
    "alibaba/qwen3.5-plus": [0.4, 2.4],
    "alibaba/qwen3.6-27b": [0.6, 3.6],
    "alibaba/qwen3.6-35b-a3b": [0.375, 2.25],
    "alibaba/qwen3.6-plus": [0.5, 3],
    "alibaba/qwen3.7-flash": [0.03, 0.13],
    "alibaba/qwen3.7-max": [2.5, 7.5],
    "alibaba/qwen3.7-plus": [0.4, 1.6],
    "alibaba/qwen3.8-2.4t-a95b": [2, 6],
    "alibaba/qwen3.8-27b": [0.5, 3],
    "alibaba/qwen3.8-flash": [0.15, 0.47],
    "alibaba/qwen3.8-max": [2, 6],
    "alibaba/qwen3.8-max-0902": [2, 6],
    "alibaba/qwen3.8-max-prime": [4, 12],
    "alibaba/qwen3.8-omni-flash": [0.15, 0.47],
    "alibaba/qwen4-35b-a3b": [0.06, 0.36],
    "alibaba/qwen4-max": [1.5, 4.5],
    "amazon/ergo-1.0": [1, 3],
    "amazon/nova-2-lite": [0.33, 2.75],
    "amazon/nova-lite": [0.06, 0.24],
    "amazon/nova-micro": [0.035, 0.14],
    "amazon/nova-pro": [0.8, 3.2],
    "anthropic/claude-fable-5": [10, 50],
    "anthropic/claude-fable-5-1": [10, 50],
    "anthropic/claude-fable-5-2": [8, 40],
    "anthropic/claude-haiku-4-5": [1, 5],
    "anthropic/claude-haiku-5-5": [0.1, 0.5],
    "anthropic/claude-opus-4-5": [5, 25],
    "anthropic/claude-opus-4-6": [5, 25],
    "anthropic/claude-opus-4-7": [5, 25],
    "anthropic/claude-opus-4-8": [5, 25],
    "anthropic/claude-opus-5": [5, 25],
    "anthropic/claude-opus-5-5": [4, 20],
    "anthropic/claude-opus-5-6": [4, 20],
    "anthropic/claude-sonnet-4-5": [3, 15],
    "anthropic/claude-sonnet-4-6": [3, 15],
    "anthropic/claude-sonnet-5": [2, 10],
    "anthropic/claude-sonnet-5-5": [2, 10],
    "anthropic/claude-sonnet-5-6": [2, 10],
    "bytedance/seed-2.1-turbo": [0.5, 2.5],
    "callstack/apex": [0.5, 3],
    "cohere/command-a": [2.5, 10],
    "deepseek/deepseek-r1": [1.35, 5.4],
    "deepseek/deepseek-v3.1": [0.25, 0.95],
    "deepseek/deepseek-v3.2": [0.62, 1.85],
    "deepseek/deepseek-v3.2-thinking": [0.62, 1.85],
    "deepseek/deepseek-v4-flash": [0.13, 0.26],
    "deepseek/deepseek-v4-flash-0731": [0.13, 0.26],
    "deepseek/deepseek-v4-flash-vision-exp": [0.2156, 0.6468],
    "deepseek/deepseek-v4-pro": [1.32, 3.96],
    "deepseek/deepseek-v4-pro-0813": [1.32, 3.96],
    "deepseek/deepseek-v4.1-flash": [0.3, 1.2],
    "deepseek/deepseek-v4.1-flash-1017": [0.3, 1.2],
    "deepseek/deepseek-v4.1-flash-1017-ultrafast": [1.2, 4.8],
    "deepseek/deepseek-v4.1-flash-1214": [0.25, 1],
    "deepseek/deepseek-v4.1-flash-1214-ultrafast": [0.375, 1.5],
    "elorian/glimpse": [0.6, 3],
    "fireworks/ember-1": [3, 15],
    "google/gemini-2.5-flash": [0.3, 2.5],
    "google/gemini-2.5-flash-image": [0.3, 2.5],
    "google/gemini-2.5-flash-lite": [0.1, 0.4],
    "google/gemini-2.5-pro": [1.25, 10],
    "google/gemini-3-flash": [0.5, 3],
    "google/gemini-3-pro-image": [2, 12],
    "google/gemini-3.1-flash-image": [0.5, 3],
    "google/gemini-3.1-flash-lite": [0.25, 1.5],
    "google/gemini-3.1-flash-lite-image": [0.25, 1.5],
    "google/gemini-3.1-pro-preview": [2, 12],
    "google/gemini-3.5-flash": [1.5, 9],
    "google/gemini-3.5-flash-lite": [0.3, 2.5],
    "google/gemini-3.6-flash": [0.75, 3.75],
    "google/gemini-3.7-flash": [0.75, 3.75],
    "google/gemini-3.8-flash": [0.75, 3.75],
    "google/gemini-4-argon": [4, 20],
    "google/gemini-4-carbon": [4, 20],
    "google/gemini-4-hydrogen": [1.5, 7.5],
    "google/gemini-4-neon": [3, 15],
    "google/gemini-helium": [1.5, 7.5],
    "google/gemini-nano-banana-2.1": [1.5, 7.5],
    "google/gemini-nano-banana-3": [1.5, 7.5],
    "google/gemini-omni-1.2-flash": [1.5, 9],
    "google/gemini-omni-flash-preview": [1.5, 9],
    "google/gemma-4-26b-a4b-it": [0.15, 0.6],
    "google/gemma-4-31b-it": [0.14, 0.4],
    "humansand/ampersand-v0.1": [1, 5.2],
    "inception/mercury-3": [0.1, 0.35],
    "inclusionai/ling-3.0-flash": [0.021, 0.063],
    "inclusionai/ling-3.0-flash-fin": [0.075, 0.22],
    "inclusionai/ling-3.0-flash-sante": [0.075, 0.22],
    "inclusionai/ling-3.0-flash-vl": [0.075, 0.22],
    "inclusionai/ling-3.1-flash": [0.3, 0.9],
    "inclusionai/ling-3.1-flash-1019": [0.3, 0.9],
    "inference-net/schematron-v2-small": [0.05, 0.23],
    "inference-net/schematron-v2-turbo": [0.03, 0.15],
    "interfaze/interfaze-beta": [1.5, 3.5],
    "juice/juice-1": [4, 22],
    "liquid/lfm2.5-24b-a2b": [0.05, 0.7],
    "meituan/longcat-2.5": [0.3, 1.2],
    "meta/llama-3.1-70b": [0.72, 0.72],
    "meta/llama-3.1-8b": [0.22, 0.22],
    "meta/llama-3.3-70b": [0.72, 0.72],
    "meta/llama-4-maverick": [0.24, 0.97],
    "meta/llama-4-scout": [0.17, 0.66],
    "meta/llama-guard-4-12b": [0.18, 0.18],
    "meta/muse-ember": [0.1, 0.5],
    "meta/muse-ember-1.1": [0.07, 0.35],
    "meta/muse-glimmer-1.5": [0.3, 1.2],
    "meta/muse-glimmer-30b": [0.35, 1.5],
    "meta/muse-spark-1.1": [1.25, 4.25],
    "meta/muse-spark-1.2": [1.25, 4.25],
    "meta/muse-spark-1.3": [1.25, 4.25],
    "meta/muse-spark-open": [1.25, 4.25],
    "meta/muse-wonder-1.0": [4, 20],
    "minimax/minimax-m2.1": [0.3, 1.2],
    "minimax/minimax-m2.5": [0.3, 1.2],
    "minimax/minimax-m3": [0.3, 1.2],
    "minimax/minimax-m3.1-flash": [0.15, 0.6],
    "minimax/minimax-m4": [0.8, 3.1],
    "mistral/codestral": [0.3, 0.9],
    "mistral/ministral-14b": [0.2, 0.2],
    "mistral/ministral-3b": [0.1, 0.1],
    "mistral/ministral-8b": [0.15, 0.15],
    "mistral/mistral-5-flash": [0.21, 0.6],
    "mistral/mistral-5-nano": [0.105, 0.3],
    "mistral/mistral-large-3": [0.5, 1.5],
    "mistral/mistral-large-4": [0.7, 2.1],
    "mistral/mistral-medium-3.5": [1.5, 7.5],
    "mistral/mistral-nemo": [0.029, 0.03],
    "mistral/mistral-small": [0.15, 0.6],
    "mixedbread/toast-1": [0.3, 0.72],
    "moonshotai/kimi-k2.5": [0.6, 3],
    "moonshotai/kimi-k2.6": [0.95, 4],
    "moonshotai/kimi-k2.7-code": [0.95, 4],
    "moonshotai/kimi-k2.7-code-highspeed": [1.9, 8],
    "moonshotai/kimi-k3": [3, 15],
    "moonshotai/kimi-k3.1-pro": [2, 10],
    "moonshotai/kimi-k3.1-pro-highspeed": [4, 20],
    "morph/morph-v3-large": [0.9, 1.9],
    "nvidia/nemotron-3-super-120b-a12b": [0.15, 0.65],
    "nvidia/nemotron-3-ultra-550b-a55b": [0.6, 2.4],
    "nvidia/nemotron-3.5-lightning": [0.06, 0.16],
    "nvidia/nemotron-3.5-super-vl": [0.2, 0.5],
    "nvidia/nemotron-nano-12b-v2-vl": [0.2, 0.6],
    "nvidia/nemotron-nano-9b-v2": [0.06, 0.23],
    "openai/gpt-4.1": [2, 8],
    "openai/gpt-4.1-mini": [0.4, 1.6],
    "openai/gpt-4.1-nano": [0.1, 0.4],
    "openai/gpt-4o": [2.5, 10],
    "openai/gpt-4o-mini": [0.15, 0.6],
    "openai/gpt-5": [1.25, 10],
    "openai/gpt-5-codex": [1.25, 10],
    "openai/gpt-5-mini": [0.25, 2],
    "openai/gpt-5-nano": [0.05, 0.4],
    "openai/gpt-5.1-codex": [1.25, 10],
    "openai/gpt-5.1-codex-max": [1.25, 10],
    "openai/gpt-5.1-codex-mini": [0.25, 2],
    "openai/gpt-5.1-thinking": [1.25, 10],
    "openai/gpt-5.2": [1.75, 14],
    "openai/gpt-5.2-codex": [1.75, 14],
    "openai/gpt-5.2-pro": [21, 168],
    "openai/gpt-5.3-codex": [1.75, 14],
    "openai/gpt-5.4": [2.5, 15],
    "openai/gpt-5.4-mini": [0.75, 4.5],
    "openai/gpt-5.4-nano": [0.2, 1.25],
    "openai/gpt-5.4-pro": [30, 180],
    "openai/gpt-5.5": [5, 30],
    "openai/gpt-5.5-pro": [30, 180],
    "openai/gpt-5.6-luna": [0.2, 1.2],
    "openai/gpt-5.6-sol": [5, 30],
    "openai/gpt-5.6-terra": [2, 12],
    "openai/gpt-6-astra": [10, 50],
    "openai/gpt-6-luna": [0.1, 0.5],
    "openai/gpt-6-sol": [2, 10],
    "openai/gpt-6.1-sol": [2, 10],
    "openai/gpt-6.1-terra": [1, 5],
    "openai/gpt-6.2-astra": [8, 40],
    "openai/gpt-6.2-sol": [2, 10],
    "openai/gpt-6.3-astra": [8, 40],
    "openai/gpt-oss-120b": [0.1, 0.5],
    "openai/gpt-oss-20b": [0.03, 0.14],
    "openai/gpt-oss-safeguard-120b": [0.15, 0.6],
    "openai/gpt-oss-safeguard-20b": [0.07, 0.2],
    "openai/o3-mini": [1.1, 4.4],
    "paperinstruments/ultramarine-1-flash": [0.15, 0.5],
    "particle/particle-1": [0.07, 0.5],
    "perplexity/sonar": [0.25, 2.5],
    "quiverai/arrow-2": [4, 20],
    "quiverai/arrow-2-telos": [6, 30],
    "quiverai/arrow-2.5": [4, 20],
    "quiverai/arrow-2.5-telos": [6, 30],
    "reflection/beam": [0.125, 0.4],
    "sakana/fugu-max": [2, 6],
    "sakana/fugu-ultra": [5, 30],
    "sakana/fugu-ultra-v2": [5, 30],
    "sakana/namazu": [1.9, 6],
    "scaledown/scaledown-extract-1": [0.05, 0],
    "scaledown/scaledown-summarize-1": [0.05, 0],
    "spacexai/grok-4.20-multi-agent": [1.25, 2.5],
    "spacexai/grok-4.20-multi-agent-beta": [1.25, 2.5],
    "spacexai/grok-4.20-non-reasoning": [1.25, 2.5],
    "spacexai/grok-4.20-non-reasoning-beta": [1.25, 2.5],
    "spacexai/grok-4.20-reasoning": [1.25, 2.5],
    "spacexai/grok-4.20-reasoning-beta": [1.25, 2.5],
    "spacexai/grok-4.3": [1.25, 2.5],
    "spacexai/grok-4.5": [2, 6],
    "spacexai/grok-4.6": [2, 6],
    "spacexai/grok-4.7": [2, 6],
    "stepfun/step-3.7-flash": [0.2, 1.15],
    "stepfun/step-5": [1, 2.7],
    "stepfun/step-5-preview": [1, 2.7],
    "subquadratic/subq-savant-1.4": [0.05, 0.25],
    "subquadratic/subq-savant-1.5": [0.05, 0.25],
    "tencent/hy-mt2-lite": [0.044, 0.177],
    "tencent/hy-mt2-plus": [0.074, 0.295],
    "tencent/hy-mt2-pro": [0.074, 0.295],
    "tencent/hy3": [0.14, 0.58],
    "tencent/hy4": [0.834, 2.501],
    "tencent/hy4-flash": [0.07, 0.281],
    "tencent/hy4-preview": [0.834, 2.501],
    "thinkingmachines/inkling-2-mini": [0.075, 0.3],
    "thinkingmachines/inkling-2-small": [0.3, 1],
    "thinkingmachines/inkling-small": [0.45, 1.2],
    "upstage/solar-mini-4.5": [0.03, 0.12],
    "upstage/solar-pro-4": [0.15, 0.6],
    "xiaomi/mimo-v2.6-flash": [0.14, 0.28],
    "xiaomi/mimo-v2.6-pro": [0.435, 0.87],
    "xiaomi/mimo-v2.6-pro-ultraspeed": [4.35, 8.7],
    "zai/glm-4.5": [0.6, 2.2],
    "zai/glm-4.5-air": [0.2, 1.1],
    "zai/glm-4.5v": [0.6, 1.8],
    "zai/glm-4.6": [0.6, 2.2],
    "zai/glm-4.7": [0.6, 2.2],
    "zai/glm-4.7-flash": [0.07, 0.4],
    "zai/glm-4.7-flashx": [0.06, 0.4],
    "zai/glm-5": [1, 3.2],
    "zai/glm-5-turbo": [1.2, 4],
    "zai/glm-5.1": [1.4, 4.4],
    "zai/glm-5.2": [1.4, 4.4],
    "zai/glm-5.3": [1.4, 4.4],
    "zai/glm-5.3-flash": [0.15, 0.5],
    "zai/glm-5.3-flashx": [0.37, 1.25],
    "zai/glm-5.3-flashx-legal": [0.37, 1.25],
    "zai/glm-5.4": [1.4, 4.4],
    "zai/glm-5v-turbo": [1.2, 4]
  },
  long: {
    "alibaba/qwen3.5-plus": [256e3, 0.5, 3],
    "alibaba/qwen3.6-plus": [255999, 2, 6],
    "alibaba/qwen3.7-flash": [255999, 0.2, 0.8],
    "alibaba/qwen3.7-plus": [255999, 1.2, 4.8],
    "anthropic/claude-haiku-5-5": [1e5, 0.5, 2.5],
    "anthropic/claude-sonnet-4-5": [2e5, 6, 22.5],
    "google/gemini-2.5-pro": [2e5, 2.5, 15],
    "google/gemini-3.1-pro-preview": [2e5, 4, 18],
    "minimax/minimax-m3": [511999, 1.2, 4.8],
    "openai/gpt-5.4": [271999, 5, 22.5],
    "openai/gpt-5.4-pro": [271999, 60, 270],
    "openai/gpt-5.5": [271999, 10, 45],
    "openai/gpt-5.5-pro": [271999, 60, 270],
    "openai/gpt-5.6-luna": [271999, 0.4, 1.8],
    "openai/gpt-5.6-sol": [271999, 10, 45],
    "openai/gpt-5.6-terra": [271999, 4, 18],
    "openai/gpt-6-luna": [272e3, 0.2, 0.75],
    "openai/gpt-6-sol": [272e3, 4, 15],
    "openai/gpt-6.1-sol": [272e3, 4, 15],
    "openai/gpt-6.1-terra": [272e3, 2, 7.5],
    "openai/gpt-6.2-astra": [272e3, 16, 60],
    "openai/gpt-6.2-sol": [272e3, 4, 15],
    "openai/gpt-6.3-astra": [272e3, 16, 60],
    "sakana/fugu-ultra": [272e3, 10, 45],
    "sakana/fugu-ultra-v2": [272e3, 10, 45],
    "spacexai/grok-4.20-multi-agent": [2e5, 2.5, 5],
    "spacexai/grok-4.20-multi-agent-beta": [2e5, 2.5, 5],
    "spacexai/grok-4.20-non-reasoning": [2e5, 2.5, 5],
    "spacexai/grok-4.20-non-reasoning-beta": [2e5, 2.5, 5],
    "spacexai/grok-4.20-reasoning": [2e5, 2.5, 5],
    "spacexai/grok-4.20-reasoning-beta": [2e5, 2.5, 5],
    "spacexai/grok-4.3": [2e5, 2.5, 5],
    "spacexai/grok-4.5": [2e5, 4, 12],
    "spacexai/grok-4.6": [2e5, 4, 12],
    "spacexai/grok-4.7": [2e5, 4, 12]
  }
};

// ../../plugins/budget-keeper/ui/rules.ts
var EMPTY = { budget: null, told: null, own: {}, tries: [], spent: [], switches: [], version: 0 };
var MOST_TRIES = 20;
var LONGEST = { job: 12e3, answer: 12e3, instructions: 4e4 };
var LOST_AFTER = 30 * 6e4;
var KEPT_DAYS = 90;
var Refused = class extends Error {
};
var dayOf = (at) => new Date(at).toISOString().slice(0, 10);
var monthOf = (at) => dayOf(at).slice(0, 7);
var DAY = 864e5;
function spanOf(period, at) {
  const today = Math.floor(at / DAY) * DAY;
  if (period === "yesterday") return { from: today - DAY, to: today };
  const back = { today: 0, week: 6, month: daysThisMonth(at) - 1 }[period];
  return { from: today - back * DAY, to: today + DAY };
}
var daysThisMonth = (at) => new Date(at).getUTCDate();
var plainId = (model3) => model3.toLowerCase().replace(/^[a-z-]+:(?=.*\/)/, "").replace(/\./g, "-").replace(/-20\d{6}$/, "");
var sameModel = (a, b) => plainId(a) === plainId(b);
function modelName(model3) {
  const job = /^(?:[\w-]+:)?intent\/(.+)$/.exec(model3)?.[1];
  if (job !== void 0) return `Workstation's ${job} model`;
  const words = model3.slice(model3.lastIndexOf("/") + 1).replace(/-20\d{6}$/, "").split("-");
  const named = words[0]?.toLowerCase() === "claude" && words.length > 1 ? words.slice(1) : words;
  return named.map((word) => /^(gpt|glm)$/i.test(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)).join(" ").replace(/(\d) (\d)/g, "$1.$2");
}
function pricesOf(own, list) {
  const index = (prices2) => new Map(Object.entries(prices2).map(([id2, price2]) => [plainId(id2), price2]));
  const [mine, listed3, long] = [index(own), index(list.prices), index(list.long)];
  return (model3) => {
    const id2 = plainId(model3);
    const typed = mine.get(id2);
    if (typed !== void 0) return { price: typed, own: true };
    const price2 = listed3.get(id2);
    return price2 === void 0 ? null : { price: price2, own: false, long: long.get(id2) };
  };
}
var DEAREST = [10, 50];
var comparable = (list, from, to) => whyNot(list, from, to) === null;
function whyNot(list, from, to) {
  const listed3 = pricesOf({}, list);
  for (const model3 of [from, to]) {
    const price2 = listed3(model3)?.price;
    if (price2 === void 0) return `Can't be compared here: ${modelName(model3)} isn't on the public price list.`;
    if (price2[0] > DEAREST[0] || price2[1] > DEAREST[1]) return `Can't be compared here: ${modelName(model3)} is over the price limit for a comparison.`;
  }
  return null;
}
var costAt = ([read, written], { input, output }) => (input * read + output * written) / 1e6;
var sumOf = (numbers) => {
  const known = numbers.filter((one) => one !== null);
  return known.length === 0 ? null : known.reduce((sum, one) => sum + one, 0);
};
var tokensOf = ({ input, output }) => input + output;
function spendOf(usage, prices2) {
  const bare = usage.map((one) => {
    const sources = one.bySource.map((source) => {
      const tokens3 = { input: source.inputTokens, output: source.outputTokens };
      const priced2 = source.kind === "model" ? prices2(source.source) : null;
      return {
        ...tokens3,
        id: source.source,
        kind: source.kind,
        billing: source.billing,
        provider: source.provider ?? null,
        usd: source.costUsd ?? (priced2 === null ? null : costAt(priced2.price, tokens3)),
        runs: source.runs,
        unreported: source.unreported,
        silent: source.runs > 0 && source.unreported === source.runs
      };
    });
    return {
      worker: one.worker,
      gone: one.gone,
      input: sources.reduce((sum, source) => sum + source.input, 0),
      output: sources.reduce((sum, source) => sum + source.output, 0),
      usd: sumOf(sources.map((source) => source.usd)),
      partial: sources.some(isPartial),
      sources: [...sources].sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1) || tokensOf(b) - tokensOf(a))
    };
  });
  const usd = sumOf(bare.map((one) => one.usd));
  const tokens2 = bare.reduce((sum, one) => sum + tokensOf(one), 0);
  const without = (plan) => [...new Set(bare.flatMap((one) => one.sources.filter((source) => source.usd === null && source.billing === "subscription" === plan).map((source) => source.id)))];
  return {
    costs: withShares(bare, { usd, tokens: tokens2 }),
    usd,
    tokens: tokens2,
    unpriced: without(false),
    inPlan: without(true)
  };
}
var TOOL_OF = { "claude-code": "anthropic", codex: "openai" };
var providerOf = ({ id: id2, kind, provider }) => {
  if (kind === "harness") return TOOL_OF[id2] ?? id2;
  const [maker, name] = plainId(id2).split("/");
  return name === void 0 || maker === "intent" ? gatewayOf({ kind, provider }) === "own" ? provider : null : maker;
};
var GATEWAYS = ["openrouter", "vercel"];
var gatewayOf = ({ kind, provider }) => kind === "harness" ? "tools" : provider === null ? null : GATEWAYS.find((one) => one === provider) ?? "own";
var gatewayName = (id2) => id2 === "own" ? "Your own keys" : id2 === "tools" ? "Coding tools" : providerName(id2);
var PROVIDERS = {
  openai: "OpenAI",
  vercel: "Vercel AI Gateway",
  openrouter: "OpenRouter",
  deepseek: "DeepSeek",
  zai: "Z.ai",
  "z-ai": "Z.ai",
  minimax: "MiniMax",
  moonshotai: "Moonshot AI",
  xai: "xAI",
  "x-ai": "xAI",
  spacexai: "SpaceXAI",
  nvidia: "NVIDIA",
  stepfun: "StepFun"
};
var providerName = (id2) => id2 === null ? "Not recorded" : PROVIDERS[id2] ?? id2.split(/[-_]/).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
var toolName = (id2) => id2.split(/[-_]/).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
var sourceName = (source) => source.kind === "harness" ? toolName(source.id) : modelName(source.id);
function partsOf(spend, of) {
  const groups = /* @__PURE__ */ new Map();
  for (const source of spend.costs.flatMap((cost) => cost.sources)) groups.set(of(source), [...groups.get(of(source)) ?? [], source]);
  const bare = [...groups].map(([of2, sources]) => ({
    of: of2,
    sources,
    input: sources.reduce((sum, one) => sum + one.input, 0),
    output: sources.reduce((sum, one) => sum + one.output, 0),
    usd: sumOf(sources.map((one) => one.usd)),
    partial: sources.some(isPartial)
  }));
  return withShares(bare, spend);
}
var byProvider = (spend) => partsOf(spend, providerOf);
var byGateway = (spend) => partsOf(spend, gatewayOf);
var isPartial = (source) => source.billing !== "subscription" && (source.usd === null || source.unreported > 0);
function withShares(bare, { usd, tokens: tokens2 }) {
  const shareOf = (one) => usd !== null && usd > 0 ? one.usd === null ? null : one.usd / usd : tokens2 === 0 ? null : tokensOf(one) / tokens2;
  const all = bare.map((one) => ({ ...one, share: shareOf(one) })).sort((a, b) => (b.share ?? -1) - (a.share ?? -1) || tokensOf(b) - tokensOf(a));
  const parts = wholes(all.map((one) => one.share ?? 0));
  return all.map((one, at) => ({ ...one, part: one.share === null ? "" : said(parts[at], one.share) }));
}
function wholes(shares) {
  const down = shares.map((share) => Math.floor(share * 100));
  const left = Math.round(shares.reduce((sum, share) => sum + share * 100, 0)) - down.reduce((sum, one) => sum + one, 0);
  const up = new Set(shares.map((share, at) => ({ at, rest: share * 100 - down[at] })).sort((a, b) => b.rest - a.rest).slice(0, left).map((one) => one.at));
  return down.map((one, at) => one + (up.has(at) ? 1 : 0));
}
var TRIES = "budget-keeper/tries";
var ELSEWHERE = "budget-keeper/elsewhere";
var isUsed = (one) => one.inputTokens + one.outputTokens > 0 || one.runs > 0;
function withTries(records, spent, known) {
  const out = records.filter((one) => one.worker !== "");
  for (const day of /* @__PURE__ */ new Set([...records.filter((one) => one.worker === "").map((one) => one.day), ...known.map((one) => one.day)])) {
    let left = records.filter((one) => one.worker === "" && one.day === day).flatMap((one) => one.bySource);
    const by = (model3) => (one) => one.kind === "model" && sameModel(one.source, model3);
    const tries = known.filter((one) => one.day === day).map((one) => ({ source: one.model, kind: "model", billing: null, costUsd: null, runs: 0, unreported: 0, inputTokens: one.input, outputTokens: one.output, provider: left.find(by(one.model))?.provider ?? null }));
    for (const { model: model3, input, output } of spent.filter((one) => one.day === day)) {
      let [read, written] = [input, output];
      left = left.map((one) => {
        if (!by(model3)(one)) return one;
        const next = { ...one, inputTokens: Math.max(0, one.inputTokens - read), outputTokens: Math.max(0, one.outputTokens - written) };
        read -= one.inputTokens - next.inputTokens;
        written -= one.outputTokens - next.outputTokens;
        return next.inputTokens + next.outputTokens === 0 ? { ...next, runs: 0 } : next;
      });
    }
    left = left.filter(isUsed);
    if (left.length > 0) out.push({ day, worker: ELSEWHERE, bySource: left });
    if (tries.length > 0) out.push({ day, worker: TRIES, bySource: tries });
  }
  return out;
}
var usageOver = (days2, period, at, here, served = false) => usageIn(days2, spanOf(period, at), here, served);
function usageIn(days2, { from, to }, here, served = false) {
  const all = /* @__PURE__ */ new Map();
  for (const { day, worker, bySource } of days2) {
    if (Date.parse(day) < from || Date.parse(day) >= to) continue;
    const mine = all.get(worker) ?? /* @__PURE__ */ new Map();
    all.set(worker, mine);
    for (const { provider, ...one } of bySource) {
      const id2 = JSON.stringify([one.source, one.kind, one.billing, served ? provider : null]);
      const was = mine.get(id2);
      mine.set(id2, {
        ...one,
        ...served ? { provider } : {},
        costUsd: sumOf([was?.costUsd ?? null, one.costUsd]),
        runs: (was?.runs ?? 0) + one.runs,
        unreported: (was?.unreported ?? 0) + one.unreported,
        inputTokens: (was?.inputTokens ?? 0) + one.inputTokens,
        outputTokens: (was?.outputTokens ?? 0) + one.outputTokens
      });
    }
  }
  return [...all].map(([worker, sources]) => ({ worker, gone: worker !== TRIES && worker !== ELSEWHERE && !here(worker), bySource: [...sources.values()] }));
}
var percent = (share) => said(Math.round(share * 100), share);
function said(whole, share) {
  if (whole === 0 && share > 0) return "under 1%";
  if (whole === 100 && share < 1) return "over 99%";
  return `${whole}%`;
}
function money(usd) {
  if (usd === 0) return "$0";
  if (usd < 1e-4) return "under 0.01\xA2";
  if (usd < 0.01) return `${Number((usd * 100).toPrecision(usd < 1e-3 ? 1 : 2))}\xA2`;
  return usd >= 1e3 ? `$${Math.round(usd).toLocaleString("en-US")}` : `$${usd.toFixed(Number.isInteger(usd) ? 0 : 2)}`;
}
function tokenCount(tokens2) {
  const short = (n) => n.toFixed(1).replace(/\.0$/, "");
  if (tokens2 >= 999950) return `${short(tokens2 / 1e6)}M`;
  if (tokens2 >= 1e3) return `${short(tokens2 / 1e3)}K`;
  return String(tokens2);
}
function headline(spend, nameOf) {
  const [top, second, third] = spend.costs;
  if (top === void 0 || top.share === null) return "Nothing spent yet";
  const what = spend.usd === null || spend.usd === 0 ? "tokens" : spend.unpriced.length + spend.inPlan.length > 0 ? "priced spend" : "spend";
  if (second === void 0 || top.share === 1) return `${nameOf(top.worker)} is all of your ${what}`;
  if (second.share === top.share) {
    if (third !== void 0 && third.share === top.share) return `Your teammates share your ${what} evenly`;
    return `${nameOf(top.worker)} and ${nameOf(second.worker)} are ${percent(top.share)} each of your ${what}`;
  }
  return `${nameOf(top.worker)} ${what === "tokens" ? "uses" : "costs"} ${top.part} of your ${what}`;
}
function monthEnd(usd, at) {
  const now = new Date(at);
  const [first, next] = [0, 1].map((ahead) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + ahead, 1));
  return at - first < 3 * 864e5 ? null : usd * (next - first) / (at - first);
}
function overUnseen(now, usd, at) {
  return now.budget !== null && usd !== null && usd > now.budget && now.told !== monthOf(at);
}
function stateOf(one, at) {
  if (one.failed !== null) return "failed";
  if (one.answers !== null) return one.pick === null ? "ready" : "judged";
  return at - one.at > LOST_AFTER ? "failed" : "running";
}
var oneLine = (text) => text.trim().replace(/\s+/g, " ");
var sameSwitch = (a, b) => a.worker === b.worker && a.from === b.from && a.to.join(" ") === b.to.join(" ");
function apply(now, edit2) {
  const next = change(now, edit2);
  return { ...next, version: now.version + 1 };
}
function change(now, edit2) {
  switch (edit2.do) {
    case "budget":
      if (edit2.usd !== null && !(edit2.usd > 0 && edit2.usd <= 1e6)) throw new Refused("A budget is an amount above $0, up to $1,000,000.");
      return { ...now, budget: edit2.usd, told: null };
    case "told":
      return { ...now, told: edit2.month };
    case "price": {
      const id2 = plainId(edit2.model);
      const { [id2]: _was, ...others } = now.own;
      if (edit2.price === null) return { ...now, own: others };
      if (edit2.price.some((one) => !(one >= 0 && one <= 1e4))) throw new Refused("A price is $0 or more for a million tokens.");
      return { ...now, own: { ...others, [id2]: edit2.price } };
    }
    case "pick": {
      const found = now.tries.find((one) => one.id === edit2.id);
      if (found === void 0) throw new Refused("That comparison is gone. Start another.");
      if (found.answers === null) throw new Refused("Both answers aren't in yet.");
      if (found.pick !== null) return now;
      return { ...now, tries: now.tries.map((one) => one === found ? { ...one, pick: edit2.pick } : one) };
    }
    case "drop":
      return { ...now, tries: now.tries.filter((one) => one.id !== edit2.id) };
    case "switched": {
      const { worker, from, to } = edit2.change;
      const was = now.switches.find((one) => one.worker === worker);
      const next = was !== void 0 && was.to.some((one) => sameModel(one, from)) ? { ...was, to: [...was.to.filter((one) => !sameModel(one, to)), to].slice(-20) } : { worker, from, to: [to] };
      return { ...now, switches: [...now.switches.filter((one) => one !== was), next].slice(-100) };
    }
    case "unswitched":
      return { ...now, switches: now.switches.filter((one) => !sameSwitch(one, edit2.undone)) };
  }
}
function begin(now, asked) {
  const job = asked.job.trim();
  if (job === "") throw new Refused("Say what the job is first.");
  if (job.length > LONGEST.job) throw new Refused(`That job is too long. Keep it under ${LONGEST.job.toLocaleString("en-US")} characters.`);
  if (sameModel(asked.from, asked.to)) throw new Refused("Pick two different models.");
  if (now.tries.some((one) => stateOf(one, asked.at) === "running")) throw new Refused("Another comparison is still running. Wait for it to finish.");
  const started = { ...asked, name: oneLine(asked.name), job, answers: null, used: { from: null, to: null }, counted: null, failed: null, pick: null };
  const oldest = now.tries.length < MOST_TRIES ? void 0 : now.tries.find((one) => stateOf(one, asked.at) !== "ready");
  if (oldest === void 0 && now.tries.length >= MOST_TRIES) throw new Refused(`${MOST_TRIES} comparisons still wait for your pick. Judge one first.`);
  return { ...now, tries: [...now.tries.filter((one) => one !== oldest), started], version: now.version + 1 };
}
function cutOff(now, run) {
  const lost = (one) => one.run !== run && one.answers === null && one.failed === null;
  return now.tries.some(lost) ? { ...now, tries: now.tries.map((one) => lost(one) ? { ...one, failed: "Workstation stopped before both models had answered. Anything they cost until then isn't in your total." } : one) } : now;
}
function finish(now, asked, came, at) {
  const found = now.tries.find((one) => one.id === asked.id);
  const spent = [...now.spent.filter((one) => one.day >= dayOf(at - KEPT_DAYS * 864e5))];
  for (const side2 of ["from", "to"]) {
    const used = came.used[side2];
    if (used === null) continue;
    const day = dayOf(at);
    const model3 = asked[side2];
    const was = spent.findIndex((one) => one.day === day && one.model === model3);
    if (was < 0) spent.push({ day, model: model3, ...used });
    else spent[was] = { day, model: model3, input: spent[was].input + used.input, output: spent[was].output + used.output };
  }
  const silent = ["from", "to"].filter((side2) => (came.answers[side2] ?? "").trim() === "");
  const failed = silent.length === 0 ? null : `${silent.map((side2) => modelName(asked[side2])).join(" and ")} didn't answer.${came.why === null ? "" : ` ${oneLine(came.why).slice(0, 200)}`}`;
  const cut = (text) => text.length <= LONGEST.answer ? text : `${text.slice(0, LONGEST.answer)}

(The rest was too long to keep.)`;
  return {
    ...now,
    spent,
    version: now.version + 1,
    tries: now.tries.map((one) => one !== found ? one : { ...one, used: came.used, counted: dayOf(at), failed, answers: failed === null ? { from: cut(came.answers.from), to: cut(came.answers.to) } : null })
  };
}
function shown(now) {
  const blind = now.tries.filter((one) => one.answers !== null && one.pick === null);
  const hidden = (day, model3, part) => blind.filter((one) => one.counted === day).reduce((sum, one) => sum + (one.from === model3 ? one.used.from?.[part] ?? 0 : 0) + (one.to === model3 ? one.used.to?.[part] ?? 0 : 0), 0);
  return {
    ...now,
    spent: now.spent.map((one) => ({ ...one, input: one.input - hidden(one.day, one.model, "input"), output: one.output - hidden(one.day, one.model, "output") })).filter((one) => tokensOf(one) > 0),
    tries: now.tries.map(({ counted: _day, run: _run, ...one }) => ({
      ...one,
      first: one.pick === null ? null : one.first,
      used: one.pick === null ? null : one.used,
      answers: one.answers === null ? null : one.first === "from" ? [one.answers.from, one.answers.to] : [one.answers.to, one.answers.from]
    }))
  };
}

// ../../plugins/budget-keeper/kit/catalog.ts
import { z } from "zod";

// ../../plugins/budget-keeper/ui/fit.ts
var WORKS = [
  { id: "overall", label: "Overall", from: "aa", field: "intelligence_index" },
  { id: "coding", label: "Coding", from: "aa", field: "coding_agent_index" },
  { id: "engineering", label: "Engineering", from: "aa", field: "engineering_index" },
  { id: "finance", label: "Finance and accounting", from: "aa", field: "finance_and_accounting_index" },
  { id: "strategy", label: "Strategy and operations", from: "aa", field: "strategy_and_ops_index" },
  { id: "economics", label: "Economics", from: "aa", field: "economics_index" },
  { id: "legal", label: "Legal", from: "aa", field: "legal_index" },
  { id: "health", label: "Health and medicine", from: "aa", field: "healthcare_and_medical_index" },
  { id: "security", label: "Security", from: "aa", field: "cyber_index" },
  { id: "languages", label: "Other languages", from: "aa", field: "multilingual_index" },
  { id: "websites", label: "Websites", from: "da", field: "models/website" },
  { id: "webapps", label: "Web apps", from: "da", field: "agents/webapps" },
  { id: "charts", label: "Charts", from: "da", field: "models/dataviz" },
  { id: "spreadsheets", label: "Spreadsheets", from: "da", field: "agents/spreadsheet" }
];

// ../../plugins/budget-keeper/kit/catalog.ts
var LIST = "https://openrouter.ai/api/v1/models";
var ABOUT = 400;
var listed = z.object({ data: z.array(z.unknown()) });
var score = z.number().finite().nullish().catch(null);
var model = z.object({
  // `:free` and `:batch` are other ways to buy a model, and `~` marks a name that moves from one to the next.
  id: z.string().max(200).regex(/^[^~:][^:]*$/),
  description: z.string().catch(""),
  created: z.number().positive().nullish().catch(null),
  context_length: z.number().positive().nullish().catch(null),
  architecture: z.object({ input_modalities: z.array(z.string().max(20)).max(10).catch([]), output_modalities: z.array(z.string()).catch([]) }),
  supported_parameters: z.array(z.string()).catch([]),
  benchmarks: z.object({
    artificial_analysis: z.record(score).nullish().catch(null),
    design_arena: z.array(z.object({ arena: z.string(), category: z.string(), elo: score }).nullable().catch(null)).nullish().catch(null)
  }).nullish().catch(null)
});
function readCatalog(answer, at) {
  const models = [];
  for (const row of listed.parse(answer).data) {
    const one = model.safeParse(row);
    if (!one.success || !one.data.architecture.output_modalities.includes("text")) continue;
    const { id: id2, description, created, context_length: context, architecture, supported_parameters: takes, benchmarks } = one.data;
    const found = {
      aa: new Map(Object.entries(benchmarks?.artificial_analysis ?? {})),
      da: new Map((benchmarks?.design_arena ?? []).flatMap((each) => each === null ? [] : [[`${each.arena}/${each.category}`, each.elo]]))
    };
    const scores = {};
    for (const work of WORKS) {
      const value = found[work.from].get(work.field);
      if (value != null) scores[work.id] = Math.round(value * 10) / 10;
    }
    models.push({
      id: id2,
      about: description.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim().slice(0, ABOUT),
      added: created == null ? null : dayOf(created * 1e3),
      context: context ?? null,
      reads: architecture.input_modalities.filter((kind) => kind !== "text"),
      tools: takes.includes("tools"),
      scores
    });
  }
  if (!models.some((one) => Object.keys(one.scores).length > 0)) throw new Error("The list of test scores came back empty.");
  return { at, models };
}
async function fetchCatalog(at) {
  const answer = await fetch(LIST, { signal: AbortSignal.timeout(2e4) });
  if (!answer.ok) throw new Error(`OpenRouter's model list answered ${answer.status}.`);
  return readCatalog(await answer.json(), at);
}

// ../../plugins/budget-keeper/kit/prices.ts
import { z as z2 } from "zod";
var LIST2 = "https://ai-gateway.vercel.sh/v1/models";
var amount = z2.coerce.number().finite().nonnegative();
var listed2 = z2.object({ data: z2.array(z2.unknown()) });
var tiers = z2.array(z2.object({ cost: amount, min: z2.coerce.number() })).optional().catch(void 0);
var model2 = z2.object({ id: z2.string().max(200), type: z2.literal("language"), pricing: z2.object({ input: amount, output: amount, input_tiers: tiers, output_tiers: tiers }) });
var million = (usd) => Number((usd * 1e6).toPrecision(6));
function readPrices(answer, at) {
  const prices2 = {};
  const long = {};
  for (const row of listed2.parse(answer).data) {
    const one = model2.safeParse(row);
    if (!one.success || /-(batch|fast)$/.test(one.data.id)) continue;
    const { input, output, input_tiers: reading, output_tiers: writing } = one.data.pricing;
    if (input === 0 && output === 0) continue;
    prices2[one.data.id] = [million(input), million(output)];
    const top = reading?.at(-1);
    if (top !== void 0 && top.min > 0 && top.cost > input) long[one.data.id] = [top.min - 1, million(top.cost), million(writing?.at(-1)?.cost ?? output)];
  }
  if (Object.keys(prices2).length === 0) throw new Error("The price list came back empty.");
  return { on: dayOf(at), prices: prices2, long };
}
async function fetchPrices(at) {
  const answer = await fetch(LIST2, { signal: AbortSignal.timeout(15e3) });
  if (!answer.ok) throw new Error(`The price list answered ${answer.status}.`);
  return readPrices(await answer.json(), at);
}

// ../../plugins/budget-keeper/kit/store.ts
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import { WORKER_USAGE_RESOURCE, workerUsageCollection } from "@flow-state-dev/workforce";
import { z as z3 } from "zod";
var id = z3.string().min(1).max(200);
var price = z3.tuple([z3.number(), z3.number()]);
var tokens = z3.object({ input: z3.number(), output: z3.number() });
var side = z3.enum(["from", "to"]);
var choice = z3.enum(["first", "second", "same"]);
var move = z3.object({ worker: id, from: id, to: id });
var switched = z3.object({ worker: id, from: id, to: z3.array(id).max(20) });
var askedSchema = z3.object({ id, worker: id, name: z3.string().max(200), job: z3.string(), from: id, to: id });
var trySchema = askedSchema.extend({
  first: side,
  at: z3.number(),
  run: z3.string(),
  answers: z3.object({ from: z3.string(), to: z3.string() }).nullable().default(null),
  used: z3.object({ from: tokens.nullable().default(null), to: tokens.nullable().default(null) }),
  counted: z3.string().nullable().default(null),
  failed: z3.string().nullable().default(null),
  pick: choice.nullable().default(null)
});
var keptSchema = z3.object({
  budget: z3.number().nullable().default(null),
  told: z3.string().nullable().default(null),
  own: z3.record(price),
  tries: z3.array(trySchema),
  spent: z3.array(tokens.extend({ day: z3.string(), model: z3.string() })),
  switches: z3.array(switched),
  version: z3.number()
});
var shownSchema = keptSchema.extend({
  tries: z3.array(trySchema.omit({ counted: true, run: true }).extend({ first: side.nullable(), answers: z3.tuple([z3.string(), z3.string()]).nullable(), used: trySchema.shape.used.nullable() }))
});
var listSchema = z3.object({ on: z3.string(), prices: z3.record(price), long: z3.record(z3.tuple([z3.number(), z3.number(), z3.number()])) });
var editSchema = z3.discriminatedUnion("do", [
  z3.object({ do: z3.literal("budget"), usd: z3.number().nullable() }),
  z3.object({ do: z3.literal("told"), month: z3.string().regex(/^\d{4}-\d\d$/) }),
  z3.object({ do: z3.literal("price"), model: id, price: price.nullable() }),
  z3.object({ do: z3.literal("pick"), id, pick: choice }),
  z3.object({ do: z3.literal("drop"), id }),
  z3.object({ do: z3.literal("switched"), change: move }),
  z3.object({ do: z3.literal("unswitched"), undone: switched })
]);
var scope = { scope: "user", flowIsolation: false };
var resources = {
  budgetKeeper: defineResource({ ref: "budget-keeper/budget", ...scope, stateSchema: keptSchema, default: EMPTY })
};
var priceResources = {
  budgetKeeperPrices: defineResource({ ref: "budget-keeper/prices", ...scope, stateSchema: z3.object({ list: listSchema.nullable().default(null) }), default: { list: null } })
};
var catalogSchema = z3.object({
  at: z3.number(),
  models: z3.array(z3.object({ id: z3.string(), about: z3.string(), added: z3.string().nullable(), context: z3.number().nullable(), reads: z3.array(z3.string()), tools: z3.boolean(), scores: z3.record(z3.number()) }))
});
var catalogResources = {
  budgetKeeperCatalog: defineResource({ ref: "budget-keeper/catalog", ...scope, stateSchema: z3.object({ catalog: catalogSchema.nullable().default(null) }), default: { catalog: null } })
};
var usageRecord = z3.object({ worker: z3.string().default(""), day: z3.string().default(""), sources: z3.array(z3.unknown()).default([]) });
var usageResources = { [WORKER_USAGE_RESOURCE]: workerUsageCollection };
var DAY2 = 864e5;
async function readDays(ctx, days2, at) {
  const records = ctx.resources[WORKER_USAGE_RESOURCE];
  const found = await Promise.all(Array.from({ length: days2 }, (_, back) => records.list(`${dayOf(at - back * DAY2)}/`)));
  const all = found.flat().map(({ state }) => {
    const { worker, day, sources } = usageRecord.parse(state ?? {});
    return { worker, day, bySource: sources.map(({ key: _key, ...source }) => source) };
  });
  const first = dayOf(at - (days2 - 1) * DAY2);
  const lately = (spent) => spent.filter((one) => one.day >= first);
  return withTries(all, lately(recordOf(ctx).state.spent), lately(readShown(ctx).spent));
}
var RUN = crypto.randomUUID();
var recordOf = (ctx) => ctx.resources.budgetKeeper;
var pricesRef = (ctx) => ctx.resources.budgetKeeperPrices;
var readShown = (ctx) => shown(cutOff(recordOf(ctx).state, RUN));
var readList = (ctx) => pricesRef(ctx).state.list;
var keepList = (ctx, list) => pricesRef(ctx).setState({ list });
var catalogRef = (ctx) => ctx.resources.budgetKeeperCatalog;
var readKeptCatalog = (ctx) => catalogRef(ctx).state.catalog;
var keepCatalog = (ctx, catalog2) => catalogRef(ctx).setState({ catalog: catalog2 });
async function keep(ctx, change2) {
  const once = (now) => {
    try {
      const next = change2(cutOff(now, RUN));
      return { state: next, result: { shown: shown(next) } };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { state: now, result: { shown: shown(now), refused: error.message } };
    }
  };
  return await retryOnConflict(() => updateStateWith(recordOf(ctx), once));
}

// ../../plugins/budget-keeper/kit/flow.ts
var answered = z4.object({ shown: shownSchema, refused: z4.string().optional() });
var editInput = z4.object({ edit: editSchema });
var edit = handler({
  name: "budget-keeper-edit",
  inputSchema: editInput,
  outputSchema: answered,
  resources,
  execute: async (input, ctx) => await keep(ctx, (now) => apply(now, input.edit))
});
var refresh = handler({
  name: "budget-keeper-refresh",
  inputSchema: z4.object({}),
  outputSchema: listSchema,
  resources: priceResources,
  execute: async (_input, ctx) => {
    const list = await fetchPrices(Date.now());
    await keepList(ctx, list);
    return list;
  }
});
var look = handler({
  name: "budget-keeper-look",
  inputSchema: z4.object({}),
  outputSchema: z4.object({ at: z4.number() }),
  resources: catalogResources,
  execute: async (_input, ctx) => {
    const found = await fetchCatalog(Date.now());
    await keepCatalog(ctx, found);
    return { at: found.at };
  }
});
var tryInput = askedSchema.extend({ instructions: z4.string().transform((text) => text.slice(0, LONGEST.instructions)) });
var oneAnswer = z4.object({ text: z4.string().nullable(), why: z4.string().nullable() });
var NO_TOOLS = "You have no tools or files here, and this is the only message you will get. Do the whole job in this one reply, from the words you were given. Don't ask questions back.";
var answerOn = (side2) => sequencer({ name: `budget-keeper-${side2}`, inputSchema: tryInput }).step(
  generator({
    name: `budget-keeper-answer-${side2}`,
    inputSchema: tryInput,
    model: (input) => input[side2],
    prompt: (input) => `${input.instructions}

${NO_TOOLS}`,
    user: (input) => input.job,
    itemVisibility: { client: false, history: false }
  })
).map((text) => ({ text: String(text), why: null })).rescue([
  {
    block: handler({
      name: `budget-keeper-silent-${side2}`,
      inputSchema: z4.any(),
      outputSchema: oneAnswer,
      execute: (failed) => ({ text: null, why: whyOf(failed) })
    })
  }
]);
function whyOf(failed) {
  const error = failed?.error ?? failed;
  const message = error?.message;
  return typeof message === "string" ? message : null;
}
function usedBy(ctx, model3) {
  const id2 = plainId(model3);
  const found = Object.entries(ctx.request.tokenUsage.byModel).find(([called]) => plainId(called) === id2)?.[1];
  return found === void 0 ? null : { input: found.prompt, output: found.completion };
}
var whichTry = askedSchema.pick({ id: true, from: true, to: true });
var settle = handler({
  name: "budget-keeper-settle",
  inputSchema: z4.object({ from: oneAnswer, to: oneAnswer, asked: whichTry }),
  outputSchema: answered,
  resources,
  execute: async ({ from, to, asked }, ctx) => {
    const used = { from: usedBy(ctx, asked.from), to: usedBy(ctx, asked.to) };
    return await keep(ctx, (now) => finish(now, asked, { answers: { from: from.text, to: to.text }, used, why: from.why ?? to.why }, Date.now()));
  }
});
var start = handler({
  name: "budget-keeper-start",
  inputSchema: tryInput,
  outputSchema: answered.extend({ asked: tryInput }),
  resources: { ...resources, ...priceResources },
  execute: async (asked, ctx) => {
    const { instructions: _kept, ...entry } = asked;
    const first = crypto.getRandomValues(new Uint8Array(1))[0] % 2 === 0 ? "from" : "to";
    const allowed = comparable(readList(ctx) ?? LISTED, asked.from, asked.to);
    const started = await keep(ctx, (now) => {
      if (!allowed) throw new Refused("Budget Keeper can't compare these two models.");
      return begin(now, { ...entry, first, at: Date.now(), run: RUN });
    });
    return { ...started, asked };
  }
});
var tryBoth = sequencer({ name: "budget-keeper-try", inputSchema: tryInput, outputSchema: answered }).step(start).exitIf((begun) => begun.refused !== void 0).map((begun) => begun.asked).parallel({
  from: answerOn("from"),
  to: answerOn("to"),
  asked: handler({ name: "budget-keeper-which", inputSchema: tryInput, outputSchema: whichTry, execute: ({ id: id2, from, to }) => ({ id: id2, from, to }) })
}).step(settle);
tryBoth.validate();
var show = defineView({
  scope: "user",
  description: "Budget Keeper's record: the budget, typed prices, blind tries and switches.",
  block: handler({ name: "budget-keeper-show", inputSchema: z4.object({}), outputSchema: shownSchema, resources, execute: (_input, ctx) => readShown(ctx) })
});
var prices = defineView({
  scope: "user",
  description: "The price list last fetched, or null while the one that came with the plugin is in use.",
  block: handler({ name: "budget-keeper-prices", inputSchema: z4.object({}), outputSchema: z4.object({ list: listSchema.nullable() }), resources: priceResources, execute: (_input, ctx) => ({ list: readList(ctx) }) })
});
var catalog = defineView({
  scope: "user",
  description: "What models can do, as last fetched: published test scores and facts, or null before the first time.",
  block: handler({ name: "budget-keeper-catalog", inputSchema: z4.object({}), outputSchema: z4.object({ catalog: catalogSchema.nullable() }), resources: catalogResources, execute: (_input, ctx) => ({ catalog: readKeptCatalog(ctx) }) })
});
var dayInput = z4.object({ days: z4.number().int().min(1).max(31) });
var days = defineView({
  scope: "user",
  description: "What each teammate, the comparisons and everything else used on each of the last `days` UTC days, by model and coding tool.",
  block: handler({
    name: "budget-keeper-days",
    inputSchema: dayInput,
    outputSchema: z4.object({ days: z4.array(z4.object({ day: z4.string(), worker: z4.string(), bySource: z4.array(z4.any()) })) }),
    resources: { ...resources, ...usageResources },
    execute: async (input, ctx) => ({ days: await readDays(ctx, input.days, Date.now()) })
  })
});
var waiting = defineView({
  scope: "user",
  description: "What waits on the user, as the count on Budget Keeper's tab: finished comparisons without a pick, and one for a budget passed this month and not seen yet.",
  block: handler({
    name: "budget-keeper-waiting",
    inputSchema: z4.object({}),
    outputSchema: z4.number(),
    resources: { ...resources, ...priceResources, ...usageResources },
    execute: async (_input, ctx) => {
      const at = Date.now();
      const kept = readShown(ctx);
      const ready = kept.tries.filter((one) => stateOf(one, at) === "ready").length;
      if (!overUnseen(kept, Infinity, at)) return ready;
      const days2 = daysThisMonth(at);
      const used = usageOver(await readDays(ctx, days2, at), "month", at, () => true);
      const { usd } = spendOf(used, pricesOf(kept.own, readList(ctx) ?? LISTED));
      return ready + (overUnseen(kept, usd, at) ? 1 : 0);
    }
  })
});
var createFlow = () => defineFlow({
  kind: "budget-keeper",
  actions: { edit: { inputSchema: editInput, block: edit }, refresh: { inputSchema: z4.object({}), block: refresh }, look: { inputSchema: z4.object({}), block: look }, try: { inputSchema: tryInput, block: tryBoth } },
  views: { show, prices, catalog, days, waiting }
})({ id: "budget-keeper" });

// ../../plugins/budget-keeper/kit/teammate.ts
import { handler as handler2 } from "@flow-state-dev/core";
import { taskInputSchema, workerConfigSchema, workerFlow, workerMessagesResources, workerTaskEntry } from "@flow-state-dev/workforce";
import { z as z5 } from "zod";

// ../../plugins/budget-keeper/kit/told.ts
var DAY3 = 864e5;
var MOST_DAYS = 92;
var MOST = { list: 5500, name: 80 };
var MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
var MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
function spanMeant(question, now) {
  const text = question.toLowerCase();
  const today = Date.parse(dayOf(now));
  const [year, month] = [new Date(now).getUTCFullYear(), new Date(now).getUTCMonth()];
  const monthOf2 = (name, of, at) => ({ name, from: Date.UTC(of, at, 1), to: Date.UTC(of, at + 1, 1) });
  const dates = [...text.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)].map(([day]) => Date.parse(day)).filter((at) => !Number.isNaN(at));
  if (dates.length > 0) {
    const [first, last] = [Math.min(...dates), Math.max(...dates)];
    return { name: first === last ? "That day" : "Those days", from: Math.max(first, last - (MOST_DAYS - 1) * DAY3), to: last + DAY3 };
  }
  const named = new RegExp(`\\b(?:in|for|during|of) ${MONTH}\\b(?! \\d{1,2}\\b)(?:,? (\\d{4})\\b)?|\\b${MONTH},? (\\d{4})\\b`).exec(text);
  if (named !== null) {
    const at = MONTHS.findIndex((one) => one.startsWith((named[1] ?? named[3]).slice(0, 3)));
    const said2 = named[2] ?? named[4];
    return monthOf2("That month", said2 === void 0 ? at > month ? year - 1 : year : Number(said2), at);
  }
  if (/\byesterday\b/.test(text)) return { name: "Yesterday", from: today - DAY3, to: today };
  if (/\btoday\b|\b24 hours\b/.test(text)) return { name: "Today so far", from: today, to: today + DAY3 };
  if (/\bweek\b|\b(?:7|seven) days\b/.test(text)) return { name: "The last 7 days", from: today - 6 * DAY3, to: today + DAY3 };
  if (/\b(?:last|previous) month\b/.test(text)) return monthOf2("Last month", year, month - 1);
  return { name: "This month so far", from: today - (daysThisMonth(now) - 1) * DAY3, to: today + DAY3 };
}
var dateOf = (at) => new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
var flat = (name) => name.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, MOST.name);
var ONLY_READS = "Costs are Workstation's recorded tokens at list prices, so the bill can differ. This only reads the record. The user sets a budget, types a price, compares models and switches a teammate on the Budget Keeper page, which also has what each task cost.";
function spendInWords({ days: days2, span, now, prices: prices2, pricesOn, budget, nameOf }) {
  const here = (worker) => nameOf(worker) !== void 0;
  const spend = spendOf(usageIn(days2, span, here), prices2);
  const served = spendOf(usageIn(days2, span, here, true), prices2);
  const current = span.from === Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1) && span.to > now;
  const last = Math.min(span.to, Math.max(now, span.from + 1)) - 1;
  const dates = dayOf(span.from) === dayOf(last) ? dateOf(span.from) : `${dateOf(span.from)} to ${dateOf(last)}`;
  const title = `${span.name} (${dates}, in UTC days)`;
  if (spend.costs.length === 0) return `${title}: Workstation has no usage on record. ${ONLY_READS}`;
  const called = (worker) => worker === TRIES ? "Comparing models" : worker === ELSEWHERE ? "Everything else (other plugins and the app's own small jobs)" : flat(nameOf(worker) ?? worker);
  const lines = spend.costs.map((cost) => `- ${called(cost.worker)}${cost.gone ? " (no longer on the team)" : ""}: ${amount2(cost)}. ${cost.sources.map((source) => `${flat(sourceName(source))} ${priced(source)}`).join(", ")}.`);
  let size = 0;
  const fit = lines.filter((line2) => (size += line2.length + 1) <= MOST.list);
  const partial = spend.costs.some((cost) => cost.partial);
  return [
    `${title}: ${spend.usd === null ? `${tokenCount(spend.tokens)} tokens, with no known price` : `${partial ? "at least" : "about"} ${money(spend.usd)} on models, ${tokenCount(spend.tokens)} tokens`}. ${headline(spend, called)}.${current ? budgetLine(spend, budget, now) : ""}`,
    [...fit, ...fit.length === lines.length ? [] : [`${lines.length - fit.length} more didn't fit. They are on the Budget Keeper page.`]].join("\n"),
    `${partsLine("By who makes the model", byProvider(served), providerName)}
${partsLine("By what the calls went through", byGateway(served), gatewayName)}`,
    `${uncounted(spend)}List prices are from ${pricesOn}. ${ONLY_READS}`
  ].join("\n\n");
}
var amount2 = (one) => `${one.usd === null ? "" : `${money(one.usd)}${one.partial ? " or more" : ""}, `}${one.part === "" ? "" : `${one.part}, `}${tokenCount(tokensOf(one))} tokens${one.usd === null ? " with no known price" : ""}`;
var priced = (source) => source.usd === null ? source.billing === "subscription" ? "on the user's subscription" : `${tokenCount(tokensOf(source))} tokens, no known price` : money(source.usd);
var partsLine = (what, parts, nameOf) => `${what}: ${parts.map((one) => `${nameOf(one.of)} ${one.usd === null ? `${tokenCount(tokensOf(one))} tokens` : money(one.usd)}`).join(", ")}.`;
function budgetLine({ usd }, budget, now) {
  if (budget === null) return " The user has set no monthly budget.";
  const spent = usd ?? 0;
  const stands = spent > budget ? `is passed by ${money(spent - budget)}` : `has ${money(budget - spent)} left`;
  const end = monthEnd(spent, now);
  return ` The monthly budget of ${money(budget)} ${stands}. It only warns, and stops nobody.${end === null ? "" : ` At this pace the month comes to about ${money(end < 10 ? end : Math.round(end))}.`}`;
}
function uncounted({ unpriced, inPlan }) {
  const said2 = (ids) => ids.map((id2) => flat(id2.includes("/") ? modelName(id2) : toolName(id2))).join(", ");
  return `${unpriced.length === 0 ? "" : `Not in the total, since no price is known: ${said2(unpriced)}. `}${inPlan.length === 0 ? "" : `Not in the total, since it runs on a subscription: ${said2(inPlan)}. `}`;
}

// ../../plugins/budget-keeper/kit/teammate.ts
var DAY4 = 864e5;
var line = z5.object({ message: z5.string() });
var BOOKS = "budget-keeper-books";
var teammate = workerFlow((installation) => {
  const resources2 = { ...installation.resources, ...resources, ...priceResources };
  const answer = async (ctx, question) => {
    const now = Date.now();
    const span = spanMeant(question, now);
    const team = new Map((await installation.roster(ctx)).map((one) => [one.id, one.name ?? one.id]));
    const { own, budget } = readShown(ctx);
    const list = readList(ctx) ?? LISTED;
    const days2 = await readDays(ctx, (span.to - span.from) / DAY4, span.to - DAY4);
    const said2 = spendInWords({ days: days2, span, now, prices: pricesOf(own, list), pricesOn: list.on, budget, nameOf: (worker) => team.get(worker) });
    ctx.emit.message(said2);
    return said2;
  };
  return {
    kind: BOOKS,
    configSchema: workerConfigSchema().extend({ icon: z5.string().optional(), color: z5.string().optional() }),
    session: installation.session(),
    resources: resources2,
    actions: {
      respond: {
        inputSchema: line.passthrough(),
        block: handler2({ name: "answerAboutSpend", inputSchema: line, outputSchema: z5.string(), resources: resources2, execute: ({ message }, ctx) => answer(ctx, message) }),
        userMessage: (sent) => sent.message
      }
    },
    onTaskReceived: workerTaskEntry({
      name: BOOKS,
      block: handler2({ name: "takeQuestion", inputSchema: z5.object({ goal: z5.string() }), outputSchema: z5.string(), resources: resources2, execute: ({ goal }, ctx) => answer(ctx, goal) }),
      inputSchema: taskInputSchema(z5.object({}))
    }),
    /** The question is read from the message log, because what a turn is handed has words for a model around it, which could name a day. */
    onMessageReceived: handler2({
      name: "hearQuestion",
      inputSchema: line,
      outputSchema: z5.string(),
      resources: { ...resources2, ...workerMessagesResources },
      execute: async (_input, ctx) => {
        const id2 = ctx.request.state.workforceReceivedMessageId;
        const row = await ctx.resources.workforceMessages.getOptional(id2);
        return answer(ctx, row?.state.text ?? "");
      }
    })
  };
});

// ../../plugins/budget-keeper/kit/index.ts
var WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages" } };
var WORKFORCE = { kitName: "workforce", slots: { workerFlows: "workforce.workerFlows" } };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "budget-keeper",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { "budget-keeper": { title: "Budget Keeper", icon: "wallet", waiting: "budget-keeper/waiting", entry: ui("main-page.tsx") } },
    [WORKFORCE.slots.workerFlows]: { [BOOKS]: teammate }
  }),
  install: () => ({ flows: [createFlow()] })
});
export {
  index_default as default
};
