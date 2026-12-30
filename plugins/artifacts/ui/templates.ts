/** What a template is: how an artifact the user likes is made, kept apart from what it is about, and the model that made it. Pure rules, one copy for the screens and the server. */
import { LIMITS, oneLine, Refused } from "./rules";

export interface Template {
  readonly id: string;
  /** What the user calls it. */
  readonly name: string;
  /** When to use it, in one line. Chief of Staff and Maker choose by this. */
  readonly use: string;
  /** What to keep: its look, layout and way of working, without its subject. */
  readonly guide: string;
  /** The kind of artifact it makes. */
  readonly kind: string;
  /** The model a new one is made with, or "" for the one Maker runs on. */
  readonly model: string;
  /** Where its own copy of the artifact it was taken from is stored. */
  readonly key: string;
  readonly at: number;
}
/** The part of a template the user writes. */
export type TemplateWords = Pick<Template, "name" | "use" | "guide" | "model">;

/** The most templates a user keeps, and lengths in characters. The names and uses of all of them are in every message to Chief of Staff, so those are short. */
export const TEMPLATE_LIMITS = { templates: 30, name: 60, use: 200, guide: 4_000, brief: 40_000 } as const;

/** Tells a template's id from an artifact's. */
export const isTemplate = (id: string): boolean => id.startsWith("t-");

/** The words as they are kept, or a refusal. */
export function worded({ name, use, guide, model }: TemplateWords): TemplateWords {
  const kept = { name: oneLine(name, TEMPLATE_LIMITS.name), use: oneLine(use, TEMPLATE_LIMITS.use), guide: guide.trim(), model: model.trim() };
  if (kept.name === "") throw new Refused("Give the template a name.");
  if (kept.use === "") throw new Refused("Say when to use it. Your teammates choose by that.");
  if (kept.guide.length > TEMPLATE_LIMITS.guide) throw new Refused(`What to keep may be ${TEMPLATE_LIMITS.guide.toLocaleString("en")} characters at most.`);
  return kept;
}

export function addTemplate(all: readonly Template[], one: Template): readonly Template[] {
  if (all.length >= TEMPLATE_LIMITS.templates) throw new Refused(`You can keep ${TEMPLATE_LIMITS.templates} templates. Delete one you don't need first.`);
  if (all.some((other) => other.name.toLowerCase() === one.name.toLowerCase())) throw new Refused(`There is a template called “${one.name}” already. Give this one another name.`);
  return [one, ...all];
}
export const findTemplate = (all: readonly Template[], id: string): Template => {
  const found = all.find((one) => one.id === id);
  if (found === undefined) throw new Refused("That template isn't there any more.");
  return found;
};
export function changeTemplate(all: readonly Template[], id: string, words: TemplateWords): readonly Template[] {
  const was = findTemplate(all, id);
  if (all.some((other) => other.id !== id && other.name.toLowerCase() === words.name.toLowerCase())) throw new Refused(`There is a template called “${words.name}” already. Give this one another name.`);
  return all.map((one) => (one === was ? { ...was, ...words } : one));
}

/** Why something can't become a template, or nothing. */
export const tooLong = (size: number): string | undefined =>
  size > LIMITS.maker ? `It is ${size.toLocaleString("en")} characters long, and a template holds ${LIMITS.maker.toLocaleString("en")} at most.` : undefined;

/** Which model answered, as the framework records it on what a model wrote. */
export interface Answered {
  readonly actual: string;
  readonly requested?: string;
  readonly fellBackFrom?: readonly unknown[];
}
/** The model that answered, under the name to ask for it again. */
export function modelOf(answered: Answered | undefined): string {
  if (answered === undefined) return "";
  const { actual, requested, fellBackFrom } = answered;
  // Providers answer with a name of their own, like `gemini-helium`; the one it was asked by finds it again.
  const asked = requested !== undefined && !requested.startsWith("intent/") && !(fellBackFrom !== undefined && fellBackFrom.length > 0);
  return asked ? requested : actual;
}
/** The model behind a version, from the records of the conversation it came from: the reply it was kept from, or the save that made it. */
export function modelBehind(items: readonly { id: string; type: string; model?: Answered }[], { id, n, reply }: { id: string; n: number; reply: string }): string {
  const saved = `version ${n} of artifact ${id}.`;
  return modelOf(items.find((item) => (item.type === "message" ? item.id === reply : JSON.stringify(item).includes(saved)))?.model);
}
/** A model's name without its maker: `gemini-helium`. */
export const shortModel = (model: string): string => model.slice(Math.max(model.lastIndexOf("/"), model.lastIndexOf(":")) + 1);
/** One spelling for each model: some names carry a date, and versions are written `5-6` or `5.6`. */
const bare = (model: string) => shortModel(model).toLowerCase().replaceAll(".", "-").replace(/-(\d{8}|\d{4}-\d{2}-\d{2})$/, "");
export const isSameModel = (a: string, b: string): boolean => bare(a) === bare(b);
