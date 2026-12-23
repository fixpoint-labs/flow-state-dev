/**
 * The rules of a dry run: which gaps of a plan stay open, what puts one right, and what the plan
 * looks like afterwards.
 *
 * A model reads the plan and names the gaps. What comes of its answers is decided here. Pure, and
 * shared: the server (`kit/`) and the page both use this copy, because a page can't import from `kit/`.
 */
export interface Step {
  /** Stays the same when the step moves. */
  readonly id: string;
  readonly text: string;
  /** "Marketing", "Nora". Empty when the plan doesn't say. */
  readonly who: string;
  /** How the step came to be here, when a gap put it here. */
  readonly change: "added" | "moved" | null;
}
/** What became of a gap. `planned`: its fix is in the plan. */
export type State = "open" | "planned" | "settled" | "dismissed";
/** Something a step needs that the plan doesn't give it in time. */
export interface Gap {
  readonly id: string;
  /** The step it holds up. */
  readonly step: string;
  /** `stops`: whoever goes ahead gets stopped. `confirm`: worth one question first. */
  readonly kind: "stops" | "confirm";
  /** Who would provide it: "Legal". */
  readonly who: string;
  /** What it is: "the new terms approved". */
  readonly what: string;
  /** What they would do: "approve the new terms". */
  readonly task: string;
  /** What goes wrong without it. */
  readonly why: string;
  /** The later step that brings it, when there is one. */
  readonly later: string | null;
  /** The step that has to come before it can be done. */
  readonly after: string | null;
  readonly state: State;
  /** Which step its fix added or moved, and the step that one stood before, to put it back. */
  readonly fix: { readonly step: string; readonly before: string | null } | null;
}
export interface Plan {
  /** Empty until there is a plan; a new one for every plan. */
  readonly id: string;
  readonly title: string;
  readonly text: string;
  readonly phase: "none" | "reading" | "checking" | "checked" | "unread";
  /** Why it couldn't be read, or why the check has no answer. */
  readonly problem: string;
  readonly model: string;
  /** The run that is on: answers from an earlier one are dropped. */
  readonly run: string;
  /** When the run started, or when the plan was last checked. */
  readonly since: number;
  /** What the plan says is already done or agreed, outside its steps. */
  readonly background: readonly string[];
  readonly steps: readonly Step[];
  readonly gaps: readonly Gap[];
  /** Whether the steps changed after the last check. */
  readonly changed: boolean;
  /** Goes up by one with every change, so a late read is told from a newer one. */
  readonly version: number;
}

export const LONGEST = { text: 12_000, title: 80, step: 600, name: 60, what: 100, task: 120, why: 260, background: 200 } as const;
/** What one plan may have. */
export const MOST = { steps: 40, gaps: 8, background: 12 } as const;
export const FEWEST_STEPS = 2;
/** After this long without an answer, a run has died (the app was closed in the middle). */
export const TOO_LONG = 120_000;
export const NO_PLAN: Plan = { id: "", title: "", text: "", phase: "none", problem: "", model: "", run: "", since: 0, background: [], steps: [], gaps: [], changed: false, version: 0 };

/** A change the plan refuses, in words for the user. */
export class Refused extends Error {}

// --- Words -----------------------------------------------------------------------------------

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
/** `text` in one line of at most `most` characters, cut after a whole sentence where there is one. */
export function fit(text: string, most: number): string {
  const clean = oneLine(text).replace(/^["“](.*)["”]$/, "$1");
  if (clean.length <= most) return clean;
  const sentences = /^.*[.!?]["”’)]*(?=\s)/.exec(clean.slice(0, most + 1))?.[0] ?? "";
  // A short piece is likelier an “e.g.” than a sentence.
  return sentences.length * 2 > most ? sentences : `${clean.slice(0, most - 1).replace(/\s+\S*$/, "")}…`;
}
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const lower = (text: string) => (/^\p{Lu}\p{Ll}/u.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);
const bare = (text: string) => text.replace(/[.!\s]+$/, "");
const nameOf = (text: string) => oneLine(text).slice(0, LONGEST.name).trim().replace(/^the /i, "");
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const nameKey = (name: string) => plain(name).replace(/ (team|department|dept)$/, "");
const NOBODY = new Set(["", "nobody", "none", "unknown", "unassigned", "n a", "tbd", "not stated", "not named"]);

const SMALL = new Set("a an and are as at be by for from has have in is it its of off on or our that the their them they this to up was we what when will with you your".split(" "));
const stem = (word: string) => word.replace(/(ing|ed|es|s|al|e)$/, "");
const telling = (text: string) => new Set(plain(text).split(" ").filter((word) => word.length > 2 && !SMALL.has(word)).map(stem));
/** Whether two texts are about the same thing: they share most of the telling words of the shorter. */
export function alike(a: string, b: string): boolean {
  const [left, right] = [telling(a), telling(b)];
  const shared = [...left].filter((word) => right.has(word)).length;
  return shared > 0 && shared * 2 > Math.min(left.size, right.size);
}

/** Names that are only a kind of place or job, which need an article: "the licensing office". */
const COMMON = /\b(team|staff|editor|office|officer|company|authority|council|venue|supplier|agency|inspector|owner|crew|department|provider|landlord|bank|board|warehouse|organi[sz]er|manager|client|customer|printer|caterer|carpenter|electrician|plumber|builder|bakery|lawyer|accountant|city|coordinator|engineer|volunteer|school|hospital|church|court|architect|doctor|director|driver|photographer|speaker|vendor|contractor|insurer|municipality|control)s?$/iu;
/** "Legal" or "the landlord", as it reads inside a sentence. */
export const called = (name: string): string => (COMMON.test(name) && !/^\p{Lu}[^\s]*\s+\p{Lu}/u.test(name) ? `the ${lower(name)}` : name);

const numberOf = (plan: Pick<Plan, "steps">, id: string | null) => plan.steps.findIndex((step) => step.id === id) + 1;

// --- Gaps ----------------------------------------------------------------------------------

/** What the model that reviews the plan says of one gap. Step numbers count from 1; 0 is none. */
export interface Finding {
  readonly step: number;
  readonly why: string;
  readonly how: Gap["kind"];
  readonly given: number;
  readonly who: string;
  readonly what: string;
  readonly task: string;
  readonly after: number;
}
/** The gap a finding stands for, or `undefined` when the plan itself speaks against it. */
export function gapOf(plan: Plan, finding: Finding, id: string): Gap | undefined {
  const at = (number: number) => (Number.isInteger(number) ? plan.steps[number - 1] : undefined);
  const step = at(finding.step);
  const [who, what, task] = [nameOf(finding.who), bare(fit(finding.what, LONGEST.what)), lower(bare(fit(finding.task, LONGEST.task)))];
  if (step === undefined || who === "" || what === "" || task === "") return undefined;
  const given = at(finding.given);
  // An earlier step brings it, or it is the very step: nothing is missing.
  if (given !== undefined && finding.given <= finding.step) return undefined;
  const after = at(finding.after);
  return {
    id,
    step: step.id,
    kind: finding.how,
    who,
    what,
    task,
    why: fit(finding.why, LONGEST.why),
    later: given?.id ?? null,
    after: after !== undefined && after !== step && after !== given ? after.id : null,
    state: "open",
    fix: null,
  };
}
const sameGap = (a: Gap, b: Gap) => nameKey(a.who) === nameKey(b.who) && (alike(a.what, b.what) || alike(a.task, b.task)) && (a.step === b.step || alike(a.task, b.task));
/** A question to somebody about a step they were already dealt with for: a check words the same worry anew. */
const askedAgain = (dealt: Gap, gap: Gap) => gap.kind === "confirm" && dealt.step === gap.step && nameKey(dealt.who) === nameKey(gap.who);
/** The gaps after a check: those the user has dealt with stay so, and the open ones are the new findings. */
function merged(plan: Plan, findings: readonly Finding[], run: string): Gap[] {
  const dealt = plan.gaps.filter((gap) => gap.state !== "open");
  const found: Gap[] = [];
  findings.forEach((finding, i) => {
    const gap = gapOf(plan, finding, `${run}-${i}`);
    if (gap === undefined || [...dealt, ...found].some((one) => sameGap(one, gap)) || dealt.some((one) => askedAgain(one, gap))) return;
    found.push(gap);
  });
  const at = (gap: Gap) => numberOf(plan, gap.step);
  return [...found.sort((a, b) => Number(a.kind === "confirm") - Number(b.kind === "confirm") || at(a) - at(b)).slice(0, MOST.gaps), ...dealt];
}

export const openGaps = (plan: Plan): Gap[] => plan.gaps.filter((gap) => gap.state === "open");
/** The steps nobody is named for. */
export const unowned = (plan: Plan): Step[] => plan.steps.filter((step) => step.who === "");
/** Who does something in the plan, in the order they come. */
export const people = (plan: Plan): string[] => [...new Map(plan.steps.filter((step) => step.who !== "").map((step) => [nameKey(step.who), step.who])).values()];

/** Whether an answer is still on its way. */
export const running = (plan: Plan, now: number): boolean => (plan.phase === "reading" || plan.phase === "checking") && now - plan.since < TOO_LONG;

/** A gap in one line: "Legal needs to approve the new terms". */
export const headline = (gap: Gap): string => `${upper(called(gap.who))} ${/s$/i.test(gap.who) && COMMON.test(gap.who) ? "need" : "needs"} to ${gap.task}`;

/** Where a gap's fix would go, as the plan would then be numbered. */
export function placeOf(plan: Plan, gap: Gap): { readonly kind: "add" | "move" | "delay"; readonly number: number; readonly step: Step } {
  const { steps, moved, kind } = placed(plan, gap);
  return { kind, number: steps.findIndex((step) => step.id === moved) + 1, step: steps.find((step) => step.id === moved)! };
}
/** The steps with this gap's fix in: the missing step added, or the late one moved up. */
function placed(plan: Plan, gap: Gap): { readonly steps: Step[]; readonly moved: string; readonly kind: "add" | "move" | "delay"; readonly before: string | null } {
  const { steps } = plan;
  const here = steps.findIndex((step) => step.id === gap.step);
  const there = steps.findIndex((step) => step.id === gap.later);
  const ready = steps.findIndex((step) => step.id === gap.after);
  if (gap.later !== null && there > here) {
    // The later step can only move up when what it waits for is done by then. Otherwise the held-up step waits for it.
    const kind = ready < here ? "move" : "delay";
    const [from, to] = kind === "move" ? [there, here] : [here, there];
    const rest = steps.filter((_, i) => i !== from);
    return { steps: [...rest.slice(0, to), { ...steps[from]!, change: steps[from]!.change ?? "moved" }, ...rest.slice(to)], moved: steps[from]!.id, kind, before: steps[from + 1]?.id ?? null };
  }
  const place = ready !== -1 && ready < here ? ready + 1 : here;
  const step: Step = { id: `for-${gap.id}`, text: upper(gap.task), who: gap.who, change: "added" };
  return { steps: [...steps.slice(0, place), step, ...steps.slice(place)], moved: step.id, kind: "add", before: null };
}

/** A message that asks for what is missing, ready to send. */
export function request(plan: Plan, gap: Gap): string {
  const step = plan.steps.find((one) => one.id === gap.step)!;
  const after = plan.steps.find((one) => one.id === gap.after);
  return [
    `Hi ${/\s/.test(gap.who) || COMMON.test(gap.who) ? "there" : gap.who},`,
    `We're planning “${plan.title}”. ${gap.kind === "stops" ? "Before we can do" : "Before we get to"} the step “${bare(step.text)}”, we need ${gap.what}.${after === undefined ? "" : ` You can start once this is done: “${bare(after.text)}”.`}`,
    gap.kind === "stops" ? `Could you ${gap.task}, and tell us by when?` : `Is that taken care of already? If not, could you ${gap.task}, and tell us by when?`,
    "Thank you",
  ].join("\n\n");
}

// --- The plan as text -----------------------------------------------------------------------

/** One numbered step a line, with who does it where the words don't say. */
export const stepsAsText = (steps: readonly Step[]): string => steps.map((step, i) => `${i + 1}. ${label(step)}${step.text}`).join("\n");
const label = (step: Step) => (step.who === "" || ` ${plain(step.text)} `.includes(` ${nameKey(step.who)} `) ? "" : `${step.who}: `);
/** The plan to share: its steps, what is still open, and what the user said is settled. */
export function asText(plan: Plan): string {
  const open = openGaps(plan);
  const settled = plan.gaps.filter((gap) => gap.state === "settled");
  return [
    plan.title,
    stepsAsText(plan.steps),
    open.length === 0 ? "" : `Still open:\n${open.map((gap) => `- ${headline(gap)} (step ${numberOf(plan, gap.step)}${gap.kind === "confirm" ? ", to confirm" : ""})`).join("\n")}`,
    settled.length === 0 && plan.background.length === 0 ? "" : `Already settled:\n${[...plan.background, ...settled.map((gap) => `${upper(gap.what)} (${gap.who})`)].map((line) => `- ${line}`).join("\n")}`,
  ]
    .filter((part) => part !== "")
    .join("\n\n");
}
/** The message that hands the plan to Chief of Staff. */
export const handover = (plan: Plan): string =>
  [
    "Here is a plan I want to carry out. File a task for every step that someone on your team can do, in this order, and make each wait for the steps it builds on. Don't do anything for people who aren't on the team: list what I have to ask them for myself, and in which order. Ask me before anything that can't be undone.",
    asText(plan),
  ].join("\n\n");

/** Whether a reply holds a plan worth checking: a list of three steps or more. */
export const looksLikePlan = (text: string): boolean => (text.replace(/```[\s\S]*?```/g, "").match(/^\s{0,3}(?:\d{1,2}[.)]|[-*•]|\|)\s+\S.{8,}/gm) ?? []).length >= 3;

/** A reply as plain text, one step a line: its Markdown marks taken off, its numbers and bullets kept. */
export const unmarked = (text: string): string =>
  text
    .split("\n")
    .filter((line) => !/^\s*```/.test(line) && !(line.includes("---") && /^[\s:|-]+$/.test(line)))
    .join("\n")
    .replace(/^\s*\|(.*)\|\s*$/gm, (_row, cells: string) => cells.split("|").map((cell) => cell.trim()).filter((cell) => cell !== "").join(", "))
    .replace(/^(\s*)(?:#{1,6}|>)\s+/gm, "$1")
    .replace(/^(\s*[-*•])\s+\[[ xX]\]\s+/gm, "$1 ")
    .replace(/!?\[([^\]]+)\]\([^)\s]*\)/g, "$1")
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/(?<![\w*])([*_])(?=[^\s*_])([^*_\n]+?)(?<=\S)\1(?![\w*])/g, "$2")
    .replace(/`([^`\n]+)`/g, "$1")
    .trim();

// --- Reading a plan ------------------------------------------------------------------------

/** What the model that reads the plan says. */
export interface Reading {
  readonly title: string;
  readonly background: readonly string[];
  readonly steps: readonly { readonly text: string; readonly who: string }[];
}
/** The steps from a reading. Throws {@link Refused} when there is nothing to check. */
export function stepsOf(text: string, reading: Reading): Pick<Plan, "title" | "background" | "steps"> {
  const lines = reading.steps.filter((step) => oneLine(step.text) !== "");
  // No step out of a text with several lines: the model turned it down.
  if (lines.length === 0) throw new Refused(text.split("\n").filter((line) => line.trim() !== "").length > 1 ? "The model wouldn't read this plan. Change what it may object to, or use another model." : "There are no steps in that. Write one step a line, and who does it.");
  if (lines.length < FEWEST_STEPS) throw new Refused("There aren't enough steps in that to check. Write one step a line.");
  if (lines.length > MOST.steps) throw new Refused(`That plan has ${lines.length} steps. Dry Run can check ${MOST.steps} at a time, so try one part of it.`);
  // One spelling for each name: the first.
  const names = new Map<string, string>();
  const naming = (said: string) => {
    const name = nameOf(said);
    if (NOBODY.has(plain(name))) return "";
    if (!names.has(nameKey(name))) names.set(nameKey(name), upper(name));
    return names.get(nameKey(name))!;
  };
  return {
    title: fit(reading.title, LONGEST.title).replace(/[.]$/, "") || "Your plan",
    background: reading.background.map((line) => bare(fit(line, LONGEST.background))).filter((line) => line !== "").slice(0, MOST.background),
    steps: lines.map((line, i) => ({ id: `s${i + 1}`, text: fit(line.text.replace(/^\s*(?:\d{1,2}[.)](?!\d)|[-*•])\s*/, ""), LONGEST.step), who: naming(line.who), change: null })),
  };
}

// --- Changes --------------------------------------------------------------------------------

export type Edit =
  /** Put a new plan in place of plan `over`. `keep`: it is that plan with other words, so what was settled stays settled. */
  | { readonly do: "start"; readonly id: string; readonly over: string; readonly text: string; readonly keep: boolean; readonly model: string; readonly run: string }
  | { readonly do: "read"; readonly run: string; readonly reading: Reading | null }
  | { readonly do: "review"; readonly run: string; readonly findings: readonly Finding[] | null }
  /** Check the plan as it is now once more. */
  | { readonly do: "again"; readonly run: string; readonly model: string }
  /** What to do about a gap. `open` takes that back. */
  | { readonly do: "settle"; readonly gap: string; readonly as: State }
  | { readonly do: "own"; readonly step: string; readonly who: string }
  | { readonly do: "clear"; readonly id: string };

const ELSEWHERE = "This plan was changed in another window. Have a look at it, then try again.";
/** `plan` after `edit`, made at `now`. Throws {@link Refused} in words when it can't be done. */
export function apply(plan: Plan, edit: Edit, now: number): Plan {
  const next = after(plan, edit, now);
  return next === plan ? plan : { ...next, version: plan.version + 1 };
}
function after(plan: Plan, edit: Edit, now: number): Plan {
  const busy = () => {
    if (running(plan, now)) throw new Refused("The plan is being checked. Wait for it to finish.");
  };
  switch (edit.do) {
    case "start": {
      const text = edit.text.trim();
      if (text === "") throw new Refused("Write your plan first, one step a line.");
      if (text.length > LONGEST.text) throw new Refused(`That's too long to check. Keep it under ${LONGEST.text} characters.`);
      busy();
      if (edit.over !== plan.id) throw new Refused(ELSEWHERE);
      // Its steps are read anew, so what a gap says of them can't stay, only that it is dealt with.
      const gaps = edit.keep ? plan.gaps.filter((gap) => gap.state === "settled" || gap.state === "dismissed").map((gap) => ({ ...gap, step: "", later: null, after: null })) : [];
      return { ...NO_PLAN, version: plan.version, id: edit.id, text, model: edit.model, run: edit.run, since: now, phase: "reading", gaps };
    }
    case "read": {
      if (plan.phase !== "reading" || plan.run !== edit.run) return plan;
      if (edit.reading === null) return { ...plan, phase: "unread", problem: "The plan couldn't be read. The model didn't answer." };
      try {
        return { ...plan, ...stepsOf(plan.text, edit.reading), phase: "checking", since: now };
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        return { ...plan, phase: "unread", problem: error.message };
      }
    }
    case "review": {
      if (plan.phase !== "checking" || plan.run !== edit.run) return plan;
      if (edit.findings === null) return { ...plan, phase: "checked", problem: "The check didn't finish. The model didn't answer.", changed: true };
      return { ...plan, phase: "checked", problem: "", since: now, changed: false, gaps: merged(plan, edit.findings, edit.run) };
    }
    case "again": {
      busy();
      if (plan.steps.length === 0) throw new Refused("There is no plan to check.");
      return { ...plan, phase: "checking", problem: "", run: edit.run, model: edit.model, since: now };
    }
    case "settle": {
      busy();
      const gap = plan.gaps.find((one) => one.id === edit.gap);
      if (gap === undefined) throw new Refused(ELSEWHERE);
      if (gap.state === edit.as) return plan;
      const steps = gap.fix === null ? plan.steps : putBack(plan, gap.fix);
      const freed = { ...plan, steps };
      const put = edit.as === "planned" ? placed(freed, gap) : undefined;
      if (put !== undefined && put.steps.length > MOST.steps) throw new Refused(`Dry Run can hold ${MOST.steps} steps, and this plan has that many.`);
      const fix = put === undefined ? null : { step: put.moved, before: put.before };
      return { ...freed, steps: put?.steps ?? steps, changed: plan.changed || put !== undefined || gap.fix !== null, gaps: plan.gaps.map((one) => (one === gap ? { ...one, state: edit.as, fix } : one)) };
    }
    case "own": {
      busy();
      const who = nameOf(edit.who);
      if (!plan.steps.some((step) => step.id === edit.step)) throw new Refused(ELSEWHERE);
      return { ...plan, steps: plan.steps.map((step) => (step.id === edit.step ? { ...step, who } : step)) };
    }
    case "clear":
      busy();
      if (edit.id !== plan.id) throw new Refused(ELSEWHERE);
      return { ...NO_PLAN, version: plan.version };
  }
}
/** The steps without a gap's fix: the step it added goes, the one it moved goes back. */
function putBack(plan: Plan, fix: NonNullable<Gap["fix"]>): readonly Step[] {
  const step = plan.steps.find((one) => one.id === fix.step);
  const rest = plan.steps.filter((one) => one.id !== fix.step);
  if (step === undefined || step.change === "added") return rest;
  const place = rest.findIndex((one) => one.id === fix.before);
  const at = place === -1 ? rest.length : place;
  return [...rest.slice(0, at), { ...step, change: null }, ...rest.slice(at)];
}
