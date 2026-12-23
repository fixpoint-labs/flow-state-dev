/** What a changed paragraph looks like: its words, with those taken out and those put in. Pure. */
import { type Marks, type Parsed, parse } from "./markdown";
import { isChange, textOf, type Block } from "./rules";

export interface Piece extends Marks {
  readonly text: string;
  readonly tone: "same" | "gone" | "new";
  /** The change it belongs to. */
  readonly change?: string;
  /** Where its words start in the paragraph as it reads now. Words taken out have the place they left. */
  readonly at: number;
  readonly cell?: string;
}
export interface Drawn {
  /** The paragraph as it reads now. */
  readonly now: Parsed;
  readonly pieces: readonly Piece[];
  /** The old paragraph, when it changed too much to mix with the new one: drawn whole, struck through, above it. */
  readonly old?: { readonly parsed: Parsed; readonly change: string };
}

interface Token extends Marks {
  readonly text: string;
  readonly at: number;
  readonly source: number;
  readonly cell?: string;
}
const WORD = /\s+|[\p{L}\p{N}]+(?:['’.,:/@_-][\p{L}\p{N}]+)*|[^\s]/gu;
const isWord = (token: Token) => /[\p{L}\p{N}]/u.test(token.text);
const marksOf = ({ bold, italic, strike, code, href }: Marks): Marks => ({ ...(bold && { bold }), ...(italic && { italic }), ...(strike && { strike }), ...(code && { code }), ...(href === undefined ? {} : { href }) });
const keyOf = (token: Token) => `${token.text}\u0000${JSON.stringify(marksOf(token))}\u0000${token.cell ?? ""}`;

function tokens(parsed: Parsed): Token[] {
  const out: Token[] = [];
  let at = 0;
  for (const run of parsed.runs) {
    for (const found of run.text.matchAll(WORD)) {
      const start = at + found.index;
      out.push({ ...marksOf(run), text: found[0], at: start, source: parsed.from[start]!, ...(run.cell === undefined ? {} : { cell: run.cell }) });
    }
    at += run.text.length;
  }
  return out;
}

/** Above this many comparisons, two passages are shown whole, one after the other. */
const MOST = 1_500_000;
type Step = { readonly tone: "same" | "gone" | "new"; readonly token: Token };
function compare(before: readonly Token[], after: readonly Token[]): Step[] {
  const whole = (): Step[] => [...before.map((token) => ({ tone: "gone" as const, token })), ...after.map((token) => ({ tone: "new" as const, token }))];
  if (before.length * after.length > MOST) return whole();
  const a = before.map(keyOf);
  const b = after.map(keyOf);
  const wide = b.length + 1;
  const table = new Uint32Array((a.length + 1) * wide);
  for (let i = a.length - 1; i >= 0; i -= 1)
    for (let j = b.length - 1; j >= 0; j -= 1)
      table[i * wide + j] = a[i] === b[j] ? table[(i + 1) * wide + j + 1]! + (isWord(before[i]!) ? 3 : 1) : Math.max(table[(i + 1) * wide + j]!, table[i * wide + j + 1]!);
  const steps: Step[] = [];
  let kept = 0;
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      if (isWord(after[j]!)) kept += 1;
      steps.push({ tone: "same", token: after[j]! });
      i += 1;
      j += 1;
    } else if (j >= b.length || (i < a.length && table[(i + 1) * wide + j]! >= table[i * wide + j + 1]!)) steps.push({ tone: "gone", token: before[i++]! });
    else steps.push({ tone: "new", token: after[j++]! });
  }
  // Little in common: old and new mixed word by word can't be read.
  const words = Math.max(before.filter(isWord).length, after.filter(isWord).length);
  if (before.some(isWord) && after.some(isWord) && kept / words < 0.4) return whole();
  return joinIslands(steps);
}
/** A lone unchanged word between two changes is part of the change, and old words come before the new ones. */
function joinIslands(steps: readonly Step[]): Step[] {
  const groups: { changed: boolean; steps: Step[] }[] = [];
  for (const step of steps) {
    const changed = step.tone !== "same";
    if (groups.at(-1)?.changed === changed) groups.at(-1)!.steps.push(step);
    else groups.push({ changed, steps: [step] });
  }
  const out: Step[] = [];
  let gone: Step[] = [];
  let fresh: Step[] = [];
  const flush = () => {
    out.push(...gone, ...fresh);
    gone = [];
    fresh = [];
  };
  groups.forEach((group, at) => {
    const lone = !group.changed && at > 0 && at < groups.length - 1 && group.steps.filter((step) => isWord(step.token)).length < 2 && group.steps.length < 4;
    if (group.changed) {
      gone.push(...group.steps.filter((step) => step.tone === "gone"));
      fresh.push(...group.steps.filter((step) => step.tone === "new"));
    } else if (lone) {
      gone.push(...group.steps.map((step) => ({ ...step, tone: "gone" as const })));
      fresh.push(...group.steps.map((step) => ({ ...step, tone: "new" as const })));
    } else {
      flush();
      out.push(...group.steps);
    }
  });
  flush();
  return out;
}

const piecesOf = (steps: readonly (Step & { change?: string })[]): Piece[] => {
  const out: Piece[] = [];
  let end = 0;
  for (const { tone, token, change } of steps) {
    const last = out.at(-1);
    const at = tone === "gone" ? end : token.at;
    if (tone !== "gone") end = token.at + token.text.length;
    const marks = marksOf(token);
    if (last !== undefined && last.tone === tone && last.change === change && last.cell === token.cell && JSON.stringify(marksOf(last)) === JSON.stringify(marks)) out[out.length - 1] = { ...last, text: last.text + token.text };
    else out.push({ ...marks, text: token.text, tone, at, ...(change === undefined ? {} : { change }), ...(token.cell === undefined ? {} : { cell: token.cell }) });
  }
  return out;
};

/** The paragraph with its changes marked, or as it reads now when `marked` is false. */
export function draw(block: Block, marked = true): Drawn {
  const now = parse(textOf(block));
  const live = block.parts.filter(isChange).filter((change) => !change.out);
  const clean = (change?: string): Piece[] => piecesOf(tokens(now).map((token) => ({ tone: change === undefined ? ("same" as const) : ("new" as const), token, ...(change === undefined ? {} : { change }) })));
  if (!marked || live.length === 0) return { now, pieces: clean() };
  const before = block.parts.map((part) => (isChange(part) ? part.before : part)).join("");
  const was = parse(before);
  if (before === "") return { now, pieces: clean(live[0]!.id) };
  if (textOf(block) === "") return { now, pieces: [], old: { parsed: was, change: live[0]!.id } };
  if (was.kind !== now.kind || was.rows !== now.rows || was.columns !== now.columns || (was.kind === "code" && live.length === 1)) return { now, pieces: clean(live[0]!.id), old: { parsed: was, change: live[0]!.id } };

  // Compare part by part, so a word only ever matches one in the same change.
  const olds = tokens(was);
  const news = tokens(now);
  const steps: (Step & { change?: string })[] = [];
  let oldEnd = 0;
  let newEnd = 0;
  let i = 0;
  let j = 0;
  for (const part of block.parts) {
    oldEnd += (isChange(part) ? part.before : part).length;
    newEnd += (isChange(part) ? (part.out ? part.before : part.after) : part).length;
    const a: Token[] = [];
    const b: Token[] = [];
    while (i < olds.length && olds[i]!.source < oldEnd) a.push(olds[i++]!);
    while (j < news.length && news[j]!.source < newEnd) b.push(news[j++]!);
    if (isChange(part) && !part.out) steps.push(...compare(a, b).map((step) => ({ ...step, change: part.id })));
    else steps.push(...b.map((token) => ({ tone: "same" as const, token })));
  }
  return { now, pieces: piecesOf(steps) };
}
