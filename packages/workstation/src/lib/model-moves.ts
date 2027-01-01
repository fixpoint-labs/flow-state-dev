/** What a reply says when another account, or a backup model, answered in place of the first choice. */
import type { MessageItem } from "@flow-state-dev/core/items";
import { NOT_ALLOWED } from "@flow-state-dev/core/helpers";

type Identity = NonNullable<MessageItem["model"]>;

const GATEWAYS: Readonly<Record<string, string>> = { openrouter: "OpenRouter", vercel: "Vercel" };
const MAKERS: Readonly<Record<string, string>> = { anthropic: "Anthropic", openai: "OpenAI", google: "Google", "typesafe-ai": "Typesafe" };

/** A model id without its maker, in one spelling: the gateways write `5.6` where a maker writes `5-6`. */
const bare = (model: string) => model.slice(model.lastIndexOf("/") + 1).replaceAll(".", "-");
/** Whether `actual` is the model asked for: the same id, or it with the release date a maker adds. A longer name, such as `gpt-6-luna` for `gpt-6`, is another model. */
const isSame = (actual: string, asked: string) =>
  bare(actual).startsWith(bare(asked)) && /^(-\d{4}-?\d{2}-?\d{2})?$/.test(bare(actual).slice(bare(asked).length));
/** Who makes a model, as a person writes it. */
export const makerOf = (model: string) => MAKERS[model.split("/")[0]!] ?? model.split("/")[0]!;

/**
 * "Answered through OpenRouter. Your Anthropic key: out of budget (402)." for a reply that moved,
 * naming the model too when another answered, and where to change a model that is off; `undefined` for one that didn't.
 */
export function movedLine(model: Identity | undefined): string | undefined {
  const moved = model?.fellBackFrom ?? [];
  if (model === undefined || moved.length === 0) return undefined;
  const through = model.gateway === undefined ? "your own key" : (GATEWAYS[model.gateway] ?? model.gateway);
  const first = moved[0]!;
  // The first is the model asked for; a later one can be the backup itself, on another account. One passed over before any call (no `via`) gave way to the next model asked for, not a backup.
  const other = isSame(model.actual, first.model) ? "" : first.via === undefined ? `by ${model.actual} ` : `by the backup model ${model.actual} `;
  const why = moved.map(({ model: asked, via, reason }) => `${via === undefined ? asked : via === "direct" ? `Your ${makerOf(asked)} key` : (GATEWAYS[via] ?? via)}: ${reason}.`);
  const off = moved.find(({ via, reason }) => via === undefined && reason === NOT_ALLOWED);
  const where = model.requested?.startsWith("intent/") === true ? "under Models by type of work" : "in Edit teammate";
  const fix = off === undefined ? [] : [`To use ${off.model}, turn it on in Settings under Enabled models, or pick another model ${where}.`];
  return [`Answered ${other}through ${through}.`, ...why, ...fix].join(" ");
}
