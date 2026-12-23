/**
 * The rules of a dry run: what each role knows at a step, whether what it asks for really stops the
 * plan, and how the plan is put right.
 *
 * A model reads the plan, plays the roles and looks for what covers a need. What comes of its
 * answers is decided here. Pure, and shared: the server (`kit/`) and the page both use this copy,
 * because a page can't import from `kit/`.
 */
export const PROPS = ["pen", "megaphone", "brush", "wrench", "coin", "headset", "scales", "box", "lens", "clipboard"] as const;
export type Prop = (typeof PROPS)[number];

export interface Role {
  readonly id: string;
  /** "Marketing", or a name the plan uses. `You` for whoever the plan belongs to. */
  readonly name: string;
  readonly prop: Prop;
}
export interface Step {
  /** Stays the same when the step moves. */
  readonly id: string;
  readonly text: string;
  readonly who: string;
  /** Who else hears about it, because the plan's own words say so. */
  readonly tells: readonly string[];
  /** Whether the plan says who does it. */
  readonly named: boolean;
  /** How the step came to be here, when the fix put it here. */
  readonly change: "added" | "moved" | null;
}
/** What a role can't go on without. */
export interface Stop {
  /** The plan never asks for it, or only in a later step. */
  readonly kind: "never" | "later";
  readonly role: string;
  /** "the new terms approved" */
  readonly what: string;
  /** What the role would do: "approve the new terms". */
  readonly task: string;
  /** The later step that hands it over. */
  readonly later: string | null;
  /** The step that has to come before it can be done. */
  readonly after: string | null;
}
/** How one step went. */
export interface Scene {
  readonly step: string;
  readonly state: "waiting" | "done" | "failed";
  readonly said: string;
  readonly stop: Stop | null;
  /** Something the plan leaves open that doesn't stop it. */
  readonly note: string;
  /** The page it was played with, to tell whether it has to be played again. */
  readonly page: string;
}
/** Step `first` has to come before step `then`. */
export interface Before {
  readonly first: string;
  readonly then: string;
}
/** Something the user says is done, though the plan doesn't show it. */
export interface Fact {
  readonly step: string;
  readonly role: string;
  readonly what: string;
}
export interface Plan {
  /** Empty until there is a plan; a new one for every plan. */
  readonly id: string;
  readonly title: string;
  readonly text: string;
  readonly phase: "none" | "reading" | "acting" | "unread";
  /** Why it couldn't be read. */
  readonly problem: string;
  readonly model: string;
  /** The run that is on: answers from an earlier one are dropped. */
  readonly run: string;
  readonly since: number;
  readonly roles: readonly Role[];
  readonly steps: readonly Step[];
  readonly scenes: readonly Scene[];
  readonly facts: readonly Fact[];
  /** What the fixes put in order, so a later fix doesn't undo it. */
  readonly order: readonly Before[];
  /** Where it stopped the time before. */
  readonly before: string | null;
  /** Goes up by one with every change, so a late read is told from a newer one. */
  readonly version: number;
}

export const LONGEST = { text: 6000, title: 70, step: 600, name: 60, said: 150, what: 90, task: 110 } as const;
/** What one plan may have: steps, and roles that do one. */
export const MOST = { steps: 24, roles: 10 } as const;
export const FEWEST_STEPS = 2;
/** After this long without an answer, a run has died (the app was closed in the middle). */
export const TOO_LONG = 180_000;
export const YOU = "you";
export const NO_PLAN: Plan = { id: "", title: "", text: "", phase: "none", problem: "", model: "", run: "", since: 0, roles: [], steps: [], scenes: [], facts: [], order: [], before: null, version: 0 };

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
/** A name as it is kept: whole, unless it is absurdly long. */
const nameOf = (text: string) => oneLine(text).slice(0, LONGEST.name).trim().replace(/^the /i, "");
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Whether `words` are really in `text`, whatever the case and punctuation. */
export const isIn = (words: string, text: string): boolean => plain(words) !== "" && ` ${plain(text)} `.includes(` ${plain(words)} `);

const SMALL = new Set("a an and are as at be by for from has have in is it its of off on or our that the their them they this to up was we what when will with you your".split(" "));
const stem = (word: string) => word.replace(/(ing|ed|es|s|al|e)$/, "");
const telling = (text: string) => new Set(plain(text).split(" ").filter((word) => word.length > 2 && !SMALL.has(word)).map(stem));
/** Whether two texts are about the same thing: they share most of the telling words of the shorter. */
export function alike(a: string, b: string): boolean {
  const [left, right] = [telling(a), telling(b)];
  const shared = [...left].filter((word) => right.has(word)).length;
  return shared > 0 && shared * 2 > Math.min(left.size, right.size);
}

const isYou = (name: string) => ["", "you", "i", "me", "we", "us", "everyone", "the team", "team", "owner", "plan owner"].includes(plain(name));
const nameKey = (name: string) => plain(name).replace(/^the /, "").replace(/ (team|department|dept)$/, "");
/** The role called `name`, whether or not "the" or "team" goes with it. */
export const roleNamed = (roles: readonly Role[], name: string): Role | undefined => (isYou(name) ? roles.find((role) => role.id === YOU) : roles.find((role) => nameKey(role.name) === nameKey(name)));
/** The role with this id. */
export const roleOf = (plan: Pick<Plan, "roles">, id: string): Role => plan.roles.find((role) => role.id === id) ?? { id, name: "Someone", prop: "clipboard" };

/** "Marketing" or "you", as it reads inside a sentence. */
export const called = (role: Role): string => (role.id === YOU ? "you" : COMMON.test(role.name) ? `the ${role.name.toLowerCase()}` : role.name);
/** Names that are only a kind of place or job, which need an article: "the licensing office". */
const COMMON = /^[\p{L}\p{Lu}\s'’-]*\b(team|staff|contact|editor|office|company|authority|council|venue|supplier|agency|inspector|owner|crew|department|provider|landlord|bank|board|warehouse|organi[sz]er|manager|client|printer|caterer|carpenter|electrician|plumber|builder|bakery|lawyer|accountant|city|coordinator|engineer|attendee|neighbou?r|volunteer|school|hospital|hotel|church|court|architect|doctor|electricity company|director|driver|photographer|librarian|household|resident|guest)s?$/iu;
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const list = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]!}`);

// --- What a role knows -----------------------------------------------------------------------

export interface Known {
  /** The step's number, or `null` for something the user said is done. */
  readonly number: number | null;
  readonly how: "did" | "heard" | "covered";
  readonly text: string;
}
/** All that role `who` knows from the plan before step `index`: what it did, what it was told, and what the user says is done. */
export function known(plan: Plan, who: string, index: number): Known[] {
  return [
    ...plan.steps.slice(0, index).flatMap((step, i): Known[] => (step.who === who ? [{ number: i + 1, how: "did", text: step.text }] : step.tells.includes(who) ? [{ number: i + 1, how: "heard", text: step.text }] : [])),
    ...plan.facts.filter((fact) => fact.role === who).map((fact): Known => ({ number: null, how: "covered", text: fact.what })),
  ];
}
/** What a step is played with. The same page gives the same scene, whatever else in the plan changed. */
export function pageOf(plan: Plan, index: number): string {
  const step = plan.steps[index]!;
  // What was said of this very step doesn't count: it keeps its answer, so that can be taken back.
  const others = { ...plan, facts: plan.facts.filter((fact) => fact.step !== step.id) };
  return [step.text, ...known(others, step.who, index).map((one) => `${one.how}: ${one.text}`)].join("\n");
}

// --- What stops the plan --------------------------------------------------------------------

export interface Need {
  readonly what: string;
  readonly from: string;
  readonly have: boolean;
  readonly waiting: string;
}
/** What a role's model call says. */
export interface Reply {
  /** Its line when it can do the step. */
  readonly doing: string;
  /** What only somebody else can give, the gravest first; whether its page shows it, and its line when it isn't there. */
  readonly needs: readonly Need[];
}
export const HOW = ["breaks", "check", "fine"] as const;
/** What the model that sees the whole plan says about that need. Step numbers count from 1; 0 is none. */
export interface Ruling {
  /** What going ahead without it does. */
  readonly how: (typeof HOW)[number];
  readonly who: string;
  readonly what: string;
  readonly task: string;
  readonly step: number;
  readonly after: number;
}
export interface Verdict {
  readonly stop: Stop | null;
  readonly note: string;
  /** Who the stop brings in, when the plan never mentions them. */
  readonly role: Role | null;
}
const FINE: Verdict = { stop: null, note: "", role: null };

/** The needs worth looking up: what a role doesn't have yet. A step the fix added isn't questioned again, or a plan would never end. */
export const open = (plan: Plan, index: number, reply: Reply): readonly Need[] => (plan.steps[index]!.change === "added" ? [] : reply.needs.filter((need) => !need.have).slice(0, 2));
/** How the step goes, with a ruling for each open need: the first that stops it, else the first note. */
export function settle(plan: Plan, index: number, reply: Reply, rulings: readonly Ruling[]): { readonly said: string; readonly verdict: Verdict } {
  const verdicts = rulings.map((ruling) => judge(plan, index, ruling));
  const stopped = verdicts.findIndex((one) => one.stop !== null);
  // A role that isn't stopped mustn't say that it is.
  if (stopped === -1) return { said: STUCK.test(reply.doing) ? "Done. On we go." : reply.doing, verdict: verdicts.find((one) => one.note !== "") ?? FINE };
  const also = verdicts.slice(stopped + 1).find((one) => one.stop !== null)?.stop;
  const verdict = also == null ? verdicts[stopped]! : { ...verdicts[stopped]!, note: `It may also need ${also.what}.` };
  const role = verdict.role ?? roleOf(plan, verdict.stop!.role);
  const { waiting } = open(plan, index, reply)[stopped]!;
  // It must be waiting on whom the stop names.
  const names = role.id === YOU ? /\byou\b/i.test(waiting) : [...telling(role.name)].some((word) => telling(waiting).has(word));
  return { said: names ? waiting : `I can't do this yet. I'm waiting on ${called(role)}.`, verdict };
}
const STUCK = /\b(?:can['’]t(?! wait)|cannot|waiting (?:on|for)|not yet)\b/i;
/**
 * What comes of a need at step `index`. Red only when the plan itself bears it out: nothing hands the
 * thing over, or only a later step does. Where the plan may cover it, it passes with a note.
 */
export function judge(plan: Plan, index: number, ruling: Ruling): Verdict {
  const step = plan.steps[index]!;
  const actor = roleOf(plan, step.who);
  const what = fit(ruling.what, LONGEST.what).replace(/[.!]+$/, "");
  const name = nameOf(ruling.who);
  const task = fit(ruling.task, LONGEST.task).replace(/[.!]+$/, "");
  if (ruling.how === "fine" || what === "" || (isYou(name) && actor.id === YOU)) return FINE;
  const role = roleNamed(plan.roles, name);
  if (role?.id === actor.id) return FINE;

  const giver = Number.isInteger(ruling.step) ? plan.steps[ruling.step - 1] : undefined;
  if (giver !== undefined && ruling.step - 1 < index) {
    const hears = giver.who === actor.id || giver.tells.includes(actor.id);
    return { ...FINE, note: hears ? "" : `The plan doesn't say how step ${ruling.step} reaches ${called(actor)}.` };
  }
  // The step it is stuck at can't be where it comes from.
  if (giver !== undefined && giver !== step) {
    // Somebody else's later step may cover it, but that isn't sure enough to stop the plan.
    // Nor can it come first when a fix put this step before it.
    if (role === undefined || giver.who !== role.id || ruling.how === "check" || comesBefore(plan.order, step.id, giver.id)) return { ...FINE, note: `Needs ${what}. Step ${ruling.step} may come too late for it.` };
    return { stop: { kind: "later", role: role.id, what, task, later: giver.id, after: null }, note: "", role: null };
  }

  if (ruling.how === "check") return { ...FINE, note: `Worth a check: ${what}.` };

  // The model found nothing. If an earlier step has that role on the same thing, the plan has a say too.
  const earlier = plan.steps.slice(0, index).findIndex((one) => (role !== undefined && (one.who === role.id || one.tells.includes(role.id)) && alike(what, one.text)) || (!isYou(name) && isIn(nameKey(name), one.text) && alike(what, one.text)));
  if (earlier !== -1) return { ...FINE, note: `Needs ${what}. Check that step ${earlier + 1} covers it.` };
  const newcomer: Role | null = role === undefined ? { id: isYou(name) ? YOU : `role-${plain(name).replaceAll(" ", "-")}`, name: isYou(name) ? "You" : upper(name), prop: propFor(name) } : null;
  const after = Number.isInteger(ruling.after) && ruling.after >= 1 && ruling.after - 1 < index ? plan.steps[ruling.after - 1]!.id : null;
  return { stop: { kind: "never", role: (role ?? newcomer!).id, what, task: task === "" ? `take care of ${what}` : task, later: null, after }, note: "", role: newcomer };
}

const HINTS: readonly (readonly [RegExp, Prop])[] = [
  [/legal|law|complian|privacy|court|counsel/, "scales"],
  [/market|press|pr\b|comms|social|event|host/, "megaphone"],
  [/design|brand|art|photo|decor/, "brush"],
  [/engineer|develop|dev|it|tech|ops|data|electric|plumb|build|facilit|secur/, "wrench"],
  [/financ|billing|account|bank|payroll|sales|procure/, "coin"],
  [/support|service|success|help|reception/, "headset"],
  [/ship|warehouse|logist|suppl|mover|cater|venue|vendor|printer/, "box"],
  [/research|qa|test|analy|audit|review|inspect/, "lens"],
  [/writ|edit|content|copy|docs/, "pen"],
];
/** What a role with this name holds, when no model said. */
export const propFor = (name: string): Prop => HINTS.find(([words]) => new RegExp(`\\b(?:${words.source})`).test(plain(name)))?.[1] ?? "clipboard";

export const sceneOf = (plan: Plan, step: string): Scene | undefined => plan.scenes.find((scene) => scene.step === step);
/** Whether the user said that what stops `step` is taken care of. */
export const isCovered = (plan: Plan, step: string): boolean => plan.facts.some((fact) => fact.step === step && fact.what === sceneOf(plan, step)?.stop?.what);
export interface Fall {
  readonly step: Step;
  readonly index: number;
  readonly stop: Stop;
}
/** The roles that belong on stage: whoever does a step. */
export const onStage = (plan: Pick<Plan, "roles" | "steps">): Role[] => plan.roles.filter((role) => plan.steps.some((step) => step.who === role.id));
/** Every step the plan stops at, in order. */
export const falls = (plan: Plan): Fall[] =>
  plan.steps.flatMap((step, index) => {
    const stop = sceneOf(plan, step.id)?.stop;
    return stop == null || isCovered(plan, step.id) ? [] : [{ step, index, stop }];
  });

/** Whether answers are still on their way. */
export const running = (plan: Plan, now: number): boolean => (plan.phase === "reading" || (plan.phase === "acting" && plan.scenes.some((scene) => scene.state === "waiting"))) && now - plan.since < TOO_LONG;
/** The steps nobody answered for. */
export const unanswered = (plan: Plan, now: number): Step[] => (running(plan, now) || plan.phase !== "acting" ? [] : plan.steps.filter((step) => sceneOf(plan, step.id)?.state !== "done"));

const involved = (plan: Plan, role: string) => plan.steps.some((step) => step.who === role || step.tells.includes(role));
/** Why it stops, in one line. */
export function reason(plan: Plan, { stop }: Fall): string {
  const role = roleOf(plan, stop.role);
  if (stop.kind === "later") {
    const number = plan.steps.findIndex((step) => step.id === stop.later) + 1;
    return `The plan only gets to that in step ${number}, from ${called(role)}.`;
  }
  return involved(plan, stop.role) ? `The plan never asks ${called(role)} for ${stop.what}.` : `The plan never asks ${called(role)}.`;
}
/** What the missing role says from the dark. Only what the plan bears out. */
export function fromTheDark(plan: Plan, { stop }: Fall): string {
  if (stop.kind === "later") return `I'm not on until step ${plan.steps.findIndex((step) => step.id === stop.later) + 1}.`;
  return involved(plan, stop.role) ? "Not one step asks me for that." : "Not one step asks me.";
}

// --- The fixed plan ------------------------------------------------------------------------

export interface Fixed {
  readonly steps: readonly Step[];
  /** What this fix changed: the step, and the stops it is there for. */
  readonly changes: readonly { readonly step: string; readonly kind: "added" | "moved"; readonly forSteps: readonly string[] }[];
  /** What has to come before what from now on. */
  readonly order: readonly Before[];
}
/** Whether `order` puts step `first` before step `then`, through others too. */
const comesBefore = (order: readonly Before[], first: string, then: string): boolean => order.some((one) => one.then === then && (one.first === first || comesBefore(order, first, one.first)));
/** `plan` with the fewest changes that take its stops away: a missing step added, or a late one moved up. */
export function fixed(plan: Plan): Fixed {
  let steps = [...plan.steps];
  const stops = falls(plan);
  const order: Before[] = [...plan.order];
  // Of steps that wait for each other in a circle, the last wait is left out: played again, it becomes a note.
  for (const { step, stop } of stops) if (stop.later !== null && !comesBefore(order, step.id, stop.later)) order.push({ first: stop.later, then: step.id });
  const changes: { step: string; kind: "added" | "moved"; forSteps: string[] }[] = [];
  const at = (id: string | null) => steps.findIndex((step) => step.id === id);
  const move = (ids: readonly string[], to: (rest: readonly Step[]) => number) => {
    const moving = steps.filter((step) => ids.includes(step.id)).map((step): Step => ({ ...step, change: step.change ?? "moved" }));
    const rest = steps.filter((step) => !ids.includes(step.id));
    const place = to(rest);
    steps = [...rest.slice(0, place), ...moving, ...rest.slice(place)];
  };
  for (const { step, stop } of stops) {
    if (stop.kind === "later") {
      const [here, there] = [at(step.id), at(stop.later)];
      // An earlier fix has already moved it, or it can't come first.
      if (there < here || comesBefore(order, step.id, stop.later!)) continue;
      const giver = steps[there]!;
      // Moving it up is only safe if nothing it needs comes after that place, and its doer isn't told or doing anything in between that it may build on.
      const free = !steps.slice(here).some((one) => comesBefore(order, one.id, giver.id)) && !steps.slice(here, there).some((one) => one.who === giver.who || one.tells.includes(giver.who));
      if (free) move([giver.id], (rest) => rest.findIndex((one) => one.id === step.id));
      else {
        // What else its doer does before that may build on it, so that goes along, and so does what waits for any of them.
        const along: string[] = [];
        for (const one of steps.slice(here, there)) if ((one.who === step.who && !comesBefore(order, one.id, giver.id)) || along.some((id) => comesBefore(order, id, one.id))) along.push(one.id);
        move(along, (rest) => rest.findIndex((one) => one.id === giver.id) + 1);
      }
      changes.push({ step: free ? giver.id : step.id, kind: "moved", forSteps: [step.id] });
      continue;
    }
    // One step can answer for two stops: the same role, the same thing.
    const same = changes.find((change) => change.kind === "added" && at(change.step) < at(step.id) && steps[at(change.step)]!.who === stop.role && alike(sceneOf(plan, change.forSteps[0]!)!.stop!.what, stop.what));
    if (same !== undefined) {
      same.forSteps.push(step.id);
      order.push({ first: same.step, then: step.id });
      steps = steps.map((one) => (one.id === same.step ? worded(plan, { ...one, tells: [...new Set([...one.tells, step.who])] }, sceneOf(plan, same.forSteps[0]!)!.stop!) : one));
      continue;
    }
    // A step from an earlier fix may have that id already.
    const id = at(`for-${step.id}`) === -1 ? `for-${step.id}` : `for-${step.id}-${plan.version}`;
    const added = worded(plan, { id, text: "", who: stop.role, tells: [step.who], named: true, change: "added" }, stop);
    const place = stop.after !== null && at(stop.after) !== -1 && at(stop.after) < at(step.id) ? at(stop.after) + 1 : at(step.id);
    steps = [...steps.slice(0, place), added, ...steps.slice(place)];
    changes.push({ step: added.id, kind: "added", forSteps: [step.id] });
    order.push({ first: added.id, then: step.id });
  }
  return { steps, changes, order };
}
const worded = (plan: Plan, step: Step, stop: Stop): Step => ({ ...step, text: `${upper(called(roleOf(plan, step.who)))}: ${stop.task}, then tell ${list(step.tells.map((id) => called(roleOf(plan, id))))}` });

/** The plan as text, one numbered step a line, with who does it where the words don't say. */
export const asText = (plan: Plan, steps: readonly Step[] = plan.steps): string => steps.map((step, i) => `${i + 1}. ${whoFor(plan, step) === null ? "" : `${whoFor(plan, step)}: `}${step.text}`).join("\n");
/** Who does `step`, when its own words don't already say so. */
export function whoFor(plan: Plan, step: Step): string | null {
  const role = roleOf(plan, step.who);
  if (role.id === YOU) return null;
  const words = telling(step.text);
  return isIn(nameKey(role.name), step.text) || [...telling(role.name)].some((word) => words.has(word)) ? null : role.name;
}

/** Whether a reply holds a plan worth playing: a list of three steps or more. */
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
  readonly roles: readonly { readonly name: string; readonly prop: Prop }[];
  readonly steps: readonly { readonly text: string; readonly who: string; readonly tells: readonly { readonly who: string; readonly words: string }[] }[];
}
/** Roles and steps from a reading. A hand-over stays only if its words are in the plan. Throws {@link Refused} when there is nothing to play. */
export function cast(text: string, reading: Reading): Pick<Plan, "title" | "roles" | "steps"> {
  const lines = reading.steps.filter((step) => oneLine(step.text) !== "");
  // No step out of a text with several lines: the model turned it down.
  if (lines.length === 0) throw new Refused(text.split("\n").filter((line) => line.trim() !== "").length > 1 ? "The model wouldn't act this plan out. Change what it may object to, or use another model." : "There are no steps in that. Write one step a line, and who does it.");
  if (lines.length < FEWEST_STEPS) throw new Refused("There aren't enough steps in that to act out. Write one step a line.");
  if (lines.length > MOST.steps) throw new Refused(`That plan has ${lines.length} steps. Dry Run can play ${MOST.steps}, so try one part of it.`);
  const roles: Role[] = [];
  const taking = (said: string): string => {
    const name = nameOf(said);
    const found = roleNamed(roles, name);
    if (found !== undefined) return found.id;
    const role: Role = isYou(name)
      ? { id: YOU, name: "You", prop: "clipboard" }
      : { id: `role-${nameKey(name).replaceAll(" ", "-")}`, name: upper(name), prop: reading.roles.find((one) => nameKey(nameOf(one.name)) === nameKey(name))?.prop ?? propFor(name) };
    roles.push(role);
    return role.id;
  };
  const steps = lines.map((line, i): Step => {
    const who = taking(line.who);
    const tells = line.tells.filter((one) => isIn(one.words, text)).map((one) => taking(one.who));
    return { id: `s${i + 1}`, text: fit(line.text.replace(/^\s*(?:\d{1,2}[.)](?!\d)|[-*•])\s*/, ""), LONGEST.step), who, tells: [...new Set(tells)].filter((id) => id !== who), named: who !== YOU || /\b(i|we|you|me|my|us|our|team|everyone|owner)\b/i.test(line.text), change: null };
  });
  const doers = onStage({ roles, steps });
  if (doers.length > MOST.roles) throw new Refused(`${doers.length} people do something in that plan: ${list(doers.map((role) => role.name))}. Dry Run can play ${MOST.roles}, so try one part of it.`);
  return { title: fit(reading.title, LONGEST.title).replace(/[.]$/, "") || "Your plan", roles, steps };
}

// --- Changes --------------------------------------------------------------------------------

export type Edit =
  /** Put a new plan on, in place of plan `over`. */
  | { readonly do: "start"; readonly id: string; readonly over: string; readonly text: string; readonly model: string; readonly run: string }
  | { readonly do: "read"; readonly run: string; readonly reading: Reading | null }
  | { readonly do: "scene"; readonly run: string; readonly step: string; readonly said: string; readonly verdict: Verdict | null }
  /** Play the steps nobody answered for once more. */
  | { readonly do: "again"; readonly run: string }
  /** Take the fixes into the plan, and play what they change. `seen` is the version they were shown for. */
  | { readonly do: "rerun"; readonly run: string; readonly seen: number }
  | { readonly do: "cover"; readonly step: string; readonly on: boolean }
  | { readonly do: "clear"; readonly id: string };

const waiting = (step: string): Scene => ({ step, state: "waiting", said: "", stop: null, note: "", page: "" });

/** `plan` after `edit`, made at `now`. Throws {@link Refused} in words when it can't be done. */
export function apply(plan: Plan, edit: Edit, now: number): Plan {
  const next = after(plan, edit, now);
  return next === plan ? plan : { ...next, version: plan.version + 1 };
}
function after(plan: Plan, edit: Edit, now: number): Plan {
  const busy = () => {
    if (running(plan, now)) throw new Refused("A plan is being acted out. Wait for it to finish.");
  };
  switch (edit.do) {
    case "start": {
      const text = edit.text.trim();
      if (text === "") throw new Refused("Write your plan first, one step a line.");
      if (text.length > LONGEST.text) throw new Refused(`That's too long to act out. Keep it under ${LONGEST.text} characters.`);
      busy();
      if (edit.over !== plan.id) throw new Refused("Another plan went on stage meanwhile. Have a look at it, then try again.");
      return { ...NO_PLAN, version: plan.version, id: edit.id, text, model: edit.model, run: edit.run, since: now, phase: "reading" };
    }
    case "read": {
      if (plan.phase !== "reading" || plan.run !== edit.run) return plan;
      if (edit.reading === null) return { ...plan, phase: "unread", problem: "The plan couldn't be read. The model didn't answer." };
      try {
        const read = cast(plan.text, edit.reading);
        return { ...plan, ...read, phase: "acting", since: now, scenes: read.steps.map((step) => waiting(step.id)) };
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        return { ...plan, phase: "unread", problem: error.message };
      }
    }
    case "scene": {
      const index = plan.steps.findIndex((step) => step.id === edit.step);
      if (plan.run !== edit.run || index === -1 || sceneOf(plan, edit.step)?.state === "done") return plan;
      const { verdict } = edit;
      const scene: Scene = verdict === null ? { ...waiting(edit.step), state: "failed" } : { step: edit.step, state: "done", said: fit(edit.said, LONGEST.said), stop: verdict.stop, note: verdict.note, page: pageOf(plan, index) };
      const newcomer = verdict?.role ?? null;
      return {
        ...plan,
        since: now,
        roles: newcomer === null || plan.roles.some((role) => role.id === newcomer.id) ? plan.roles : [...plan.roles, newcomer],
        scenes: plan.scenes.map((one) => (one.step === edit.step ? scene : one)),
      };
    }
    case "again": {
      busy();
      const missing = unanswered(plan, now).map((step) => step.id);
      if (missing.length === 0) throw new Refused("Every step has its answer.");
      return { ...plan, run: edit.run, since: now, scenes: plan.scenes.map((scene) => (missing.includes(scene.step) ? waiting(scene.step) : scene)) };
    }
    case "rerun": {
      busy();
      if (edit.seen !== plan.version) throw new Refused("The plan changed in another window. Check it, then run it again.");
      const stops = falls(plan);
      const { steps, order } = fixed(plan);
      if (stops.length === 0) throw new Refused("There is nothing to fix.");
      const next: Plan = { ...plan, steps, order, run: edit.run, since: now, before: stops[0]!.step.id };
      // A step that knows nothing new keeps its answer, unless a note in it names a step by number.
      return {
        ...next,
        scenes: steps.map((step, i) => {
          const scene = sceneOf(plan, step.id);
          return scene !== undefined && scene.state === "done" && scene.note === "" && !stops.some((fall) => fall.step.id === step.id) && scene.page === pageOf(next, i) ? scene : waiting(step.id);
        }),
      };
    }
    case "cover": {
      busy();
      const index = plan.steps.findIndex((step) => step.id === edit.step);
      const stop = sceneOf(plan, edit.step)?.stop;
      if (!edit.on) return { ...plan, facts: plan.facts.filter((fact) => fact.step !== edit.step) };
      if (index === -1 || stop == null) throw new Refused("That step doesn't stop the plan any more.");
      if (isCovered(plan, edit.step)) return plan;
      return { ...plan, facts: [...plan.facts, { step: edit.step, role: plan.steps[index]!.who, what: stop.what }] };
    }
    case "clear":
      busy();
      if (edit.id !== plan.id) throw new Refused("Another plan went on stage meanwhile. Have a look at it first.");
      return NO_PLAN;
  }
}
