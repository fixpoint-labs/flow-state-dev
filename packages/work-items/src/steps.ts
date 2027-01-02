/**
 * Where an item goes next: from its plan through its milestones to finished, back to the plan, or
 * to a question. Every move is a change to the item's own record, so a run that stops leaves the
 * place, the counts and the question behind for whoever starts the item again.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import { isOpen, itemId, principalOf, writeRecord, type Change, type WorkItemRecord, type WorkItemRef, type Written } from "./record";
import type { Judgement } from "./milestone";
import { DEFAULT_ROUNDS, PLAN, readsSource, type DefinedWorkItemType } from "./type";
import { replan, typeNamed, withCriteria, withQuestion, type WorkItemTypes } from "./writes";

/** How many times a plan may be judged not good enough before the user is asked. */
const PLAN_ROUNDS = 3;
/** How many times finished work goes back to the plan before the user is asked. */
const RETURNS = 3;

/** What a user can answer when the flow asks: each does one thing to the item. */
const AGAIN = "Try again";
const MOVE_ON = "Move on";
const STOP = "Stop";
const LEAVE_IT = "Leave it";
/** The answer that leaves an unclear criterion as it is. Anything else a user types says what it means. */
const AS_WRITTEN = "Judge it as written";
const USE_NEW = "Use the new ones";
const KEEP_OLD = "Keep the old ones";
const PLAN_IT_AGAIN = "Plan it again";
const GO_ON_WITHOUT = "Go on without it";

/** What comes next for an item that's held and has nothing else going on. */
export type Next = { readonly step: "plan" | "milestone"; readonly milestone: string } | { readonly step: "enter" | "finished" | "unknown" };

const namesOf = (type: DefinedWorkItemType): string[] => Object.keys(type.milestones ?? {});

/** Read off the item each time, so a run never carries its own idea of where it is. */
export function nextOf(type: DefinedWorkItemType, record: WorkItemRecord): Next {
  if (record.status !== "inProgress") return record.status === "defined" && type.plan !== undefined ? { step: "plan", milestone: PLAN } : { step: "enter" };
  if (record.finished || namesOf(type).length === 0) return { step: "finished" };
  if (record.milestone === null) return { step: "enter" };
  return Object.hasOwn(type.milestones!, record.milestone) ? { step: "milestone", milestone: record.milestone } : { step: "unknown" };
}

/** How many times a milestone may run: what its type says, and what was added since. */
export const roundsOf = (type: DefinedWorkItemType, record: WorkItemRecord, milestone: string): number =>
  (milestone === PLAN ? PLAN_ROUNDS : (type.milestones?.[milestone]?.rounds ?? DEFAULT_ROUNDS)) + (record.extraRounds[milestone] ?? 0);

/** The first milestone, or the one named. Without one left, every one is behind it. */
const at = (record: WorkItemRecord, milestone: string | undefined): WorkItemRecord => ({
  ...record,
  status: "inProgress",
  milestone: milestone ?? record.milestone,
  finished: milestone === undefined,
});

/** Start on the milestones. */
export const enter = (type: DefinedWorkItemType, record: WorkItemRecord): Change => {
  const [first] = namesOf(type);
  return { next: at(record, first), what: first === undefined ? "inProgress" : `inProgress; milestone: ${first}` };
};

/** Go on from a step that's met, or from one that isn't: then `open` is what was still missing, and it never reads as met. */
export function goOn(type: DefinedWorkItemType, record: WorkItemRecord, milestone: string, open?: string): NonNullable<Change> {
  const kept = open === undefined ? record : { ...record, movedOn: { ...record.movedOn, [milestone]: open } };
  const said = open === undefined ? `${milestone}: met` : `went on from ${milestone} without it being met: ${open}`;
  if (milestone === PLAN) return record.plan === null ? { refused: "It has no plan yet." } : { next: { ...kept, status: "planned" }, what: said };
  const names = namesOf(type);
  return { next: at(kept, names[names.indexOf(milestone) + 1]), what: said };
}

/** Go to a milestone by name, with every count kept. */
export const goTo = (type: DefinedWorkItemType, record: WorkItemRecord, milestone: string): Change => {
  if (!namesOf(type).includes(milestone)) return { refused: `A ${type.name} has ${namesOf(type).length === 0 ? "no milestones" : `these milestones: ${namesOf(type).join(", ")}`}.` };
  if (record.question !== null) return { refused: "It waits for an answer to its question. That comes first." };
  return { next: at(record, milestone), what: `milestone: ${milestone}` };
};

/** Go back to an earlier milestone that isn't met any more, with every count kept. */
export function backTo(type: DefinedWorkItemType, record: WorkItemRecord, milestone: string, reason: string): Change {
  if (!namesOf(type).includes(milestone)) throw new Error(`a ${type.name} has no milestone "${milestone}" to go back to`);
  return { next: at(record, milestone), what: `back to ${milestone}: ${reason}` };
}

/** Add a round of a milestone to what its type allows. */
export const oneMore = (record: WorkItemRecord, milestone: string): WorkItemRecord => ({ ...record, extraRounds: { ...record.extraRounds, [milestone]: (record.extraRounds[milestone] ?? 0) + 1 } });

/** The finished work isn't there yet: back to the plan, or ask once that has happened {@link RETURNS} times. */
export function returned(type: DefinedWorkItemType, record: WorkItemRecord, missing: string, now: string): Change {
  const judged = { milestone: "finished", verdict: "notYet", reason: missing, waits: false, at: now };
  if (record.returns >= RETURNS) return atTheEnd({ ...record, judged }, `The finished work has gone back to the plan ${record.returns} times, and it still isn't there: ${missing}`, now);
  return { next: { ...replan(type, record), returns: record.returns + 1, judged }, what: `not finished yet: ${missing}` };
}

/** Ask about finished work that nobody can say is done. */
export const atTheEnd = (record: WorkItemRecord, question: string, now: string): Change => ({
  next: withQuestion(record, question, [AGAIN, STOP], now, { why: "returned", milestone: null, line: null }),
  what: "has a question",
});

/** Ask what to do about a step that can't go on by itself. */
export function stuck(record: WorkItemRecord, milestone: string, why: string, now: string): Change {
  // There's nothing to go on to without a plan.
  const options = milestone === PLAN && record.plan === null ? [AGAIN, STOP] : [AGAIN, MOVE_ON, STOP];
  return { next: withQuestion(record, why, options, now, { why: "step", milestone, line: null }), what: "has a question" };
}

/** Ask where to go on, for an item at a milestone this app no longer has. */
export const lostItsPlace = (type: DefinedWorkItemType, record: WorkItemRecord, now: string): Change => ({
  next: withQuestion(record, `It's at "${record.milestone}", and a ${type.name} no longer has that milestone. Where should it go on?`, namesOf(type), now, { why: "milestone", milestone: record.milestone, line: null }),
  what: "has a question",
});

/** Ask about a task that was filed and is gone, or that only whoever had the item before can read. */
export const lostItsTask = (record: WorkItemRecord, line: string, now: string): Change => ({
  next: withQuestion(record, `${whereItWent(record, line)} Should it be filed again?`, [AGAIN, LEAVE_IT], now, { why: "lost", milestone: record.milestone, line }),
  what: "has a question",
});

/** Ask who does the work, out of `workers`. Nobody to pick means somebody has to be hired first. */
export const needsWorker = (record: WorkItemRecord, field: string, gone: string | undefined, workers: readonly string[], now: string): Change => ({
  next: withQuestion(
    record,
    `${gone === undefined ? "Nobody is named to do the work." : `"${gone}" isn't on your roster.`} ${workers.length === 0 ? "There's nobody you could give it to. Hire somebody first." : "Who should do it?"}`,
    workers.length === 0 ? [AGAIN, STOP] : workers,
    now,
    { why: "worker", milestone: null, line: field },
  ),
  what: "has a question",
});

/** Ask what only the user can say, for a judge. What they pick is kept in `field`, and what they said there before is gone. */
export const needsChoice = (record: WorkItemRecord, { text, options, field, also }: NonNullable<Judgement["question"]>, now: string): Change => ({
  next: withQuestion({ ...record, fields: { ...Object.fromEntries(Object.entries(record.fields).filter(([name]) => name !== field)), ...also } }, text, options, now, { why: "worker", milestone: null, line: field }),
  what: "has a question",
});

/** Ask what an unclear criterion means. */
export const needsMeaning = (record: WorkItemRecord, criterion: string, now: string): Change => ({
  next: { ...withQuestion(record, `"${criterion}" can be read in more than one way. What has to be true for it?`, [AS_WRITTEN], now, { why: "unclear", milestone: null, line: criterion }), unclear: record.unclear.filter((each) => each !== criterion) },
  what: "has a question",
});

/** Ask whether new criteria may take the place of the ones that count. */
export function needsYes(record: WorkItemRecord, items: readonly string[], why: string, because: string, now: string): Change {
  const listed = (criteria: readonly string[]) => criteria.map((each) => `- ${each}`).join("\n");
  const text = `Should the criteria change? ${because}\n\nNow:\n${listed(record.criteria.at(-1)?.items ?? [])}\n\nNew:\n${listed(items)}\n\nWhy: ${why}`;
  return { next: { ...withQuestion(record, text, [USE_NEW, KEEP_OLD, STOP], now, { why: "criteria", milestone: null, line: null }), proposedCriteria: { items: [...items], why } }, what: "has a question" };
}

/** Ask about a task the user cancelled: it's never filed again by itself. */
export const wasCancelled = (record: WorkItemRecord, line: string, now: string): Change => ({
  next: withQuestion(record, `The task for "${line}" was cancelled. What now?`, [PLAN_IT_AGAIN, GO_ON_WITHOUT, STOP], now, { why: "cancelled", milestone: null, line }),
  what: "has a question",
});

/** Ask about something it waited on that ended without giving it what it waited for. */
export const blockerFellShort = (type: DefinedWorkItemType, record: WorkItemRecord, blocker: WorkItemRecord, now: string): Change => ({
  next: withQuestion(
    record,
    `It waited on the ${blocker.type} "${blocker.title ?? blocker.key}", which was ${blocker.outcome ?? "cancelled"}. What now?`,
    [...(type.plan === undefined ? [] : [PLAN_IT_AGAIN]), GO_ON_WITHOUT, STOP],
    now,
    { why: "blocker", milestone: null, line: itemId(blocker) },
  ),
  what: "has a question",
});

const sentBack = (type: DefinedWorkItemType, record: WorkItemRecord, reason: string, now: string): WorkItemRecord => ({ ...replan(type, record), judged: { milestone: "finished", verdict: "notYet", reason, waits: false, at: now } });

const whereItWent = ({ filed, forUser }: WorkItemRecord, line: string): string => {
  const filing = filed[line];
  return filing !== undefined && "task" in filing && filing.by !== forUser ? `The task for "${line}" is ${filing.by}'s, and nobody else can see how it went.` : `The task for "${line}" is gone, maybe with the conversation it was in.`;
};

/** With criteria the user has just seen: they aren't read for unclear ones. */
const seen = (record: WorkItemRecord): WorkItemRecord => ({ ...record, looked: { ...record.looked, criteria: record.criteria.length } });

/** Do what the user answered, for a question the flow asked. */
function answered(type: DefinedWorkItemType | undefined, record: WorkItemRecord, about: NonNullable<WorkItemRecord["about"]>, answer: string, by: string, now: string): WorkItemRecord | { readonly refused: string } {
  const { milestone, line } = about;
  if (answer === STOP) return { ...record, holder: null, proposedCriteria: null };
  if (type === undefined) return { refused: `This app has no work item type "${record.type}".` };
  if (about.why === "milestone") return at(record, answer);
  if (about.why === "worker") return answer === AGAIN ? record : { ...record, fields: { ...record.fields, [line!]: answer } };
  if (about.why === "unclear") {
    if (answer === AS_WRITTEN) return record;
    const items = record.criteria.at(-1)!.items.map((each) => (each === line ? `${each} (${answer})` : each));
    return seen(withCriteria(record, items, { by, at: now, from: "user", why: null }));
  }
  if (about.why === "criteria") {
    const { proposedCriteria: wanted, ...rest } = record;
    const open = { ...rest, proposedCriteria: null };
    if (answer === USE_NEW) return seen(withCriteria(open, wanted!.items, { by, at: now, from: "user", why: wanted!.why }));
    return open.finished ? { ...sentBack(type, open, `The criteria stay as they are. ${open.judged?.reason ?? wanted!.why}`, now), returns: open.returns + 1 } : open;
  }
  if (about.why === "blocker") {
    const without = { ...record, edges: record.edges.map((edge) => (edge.validUntil === null && edge.type === "blockedBy" && edge.to === line ? { ...edge, validUntil: now } : edge)) };
    return answer === PLAN_IT_AGAIN ? sentBack(type, without, `The ${line} it waited on won't come, and you said to plan it again.`, now) : without;
  }
  if (about.why === "cancelled") {
    if (answer === PLAN_IT_AGAIN) return sentBack(type, record, `The task for "${line}" was cancelled, and you said to plan it again.`, now);
    // Back to its milestone: what waited for this one can be filed now.
    return { ...record, finished: false, filed: { ...record.filed, [line!]: { refused: "You cancelled it, and said to go on without it.", left: true } } };
  }
  if (about.why === "returned") return { ...replan(type, record), returns: 0 };
  if (about.why === "lost") {
    const { [line!]: _gone, ...others } = record.filed;
    // It isn't on its way any more, so what files it runs again.
    return { ...record, judged: record.judged === null ? null : { ...record.judged, waits: false }, filed: answer === AGAIN ? others : { ...others, [line!]: { refused: "The task was gone, and you said to leave it.", left: true } } };
  }
  if (answer === AGAIN) return oneMore(record, milestone!);
  const on = goOn(type, record, milestone!, record.judged?.milestone === milestone ? record.judged!.reason : "you said to go on");
  return "refused" in on ? on : on.next;
}

/**
 * Answer an item's question, as the user it's for. The number says which one was read, so an
 * answer never lands on another, and only the first answer counts.
 *
 * @returns What was written, and the question when only its orchestrator knows what the answer means.
 */
export async function answerItem(ctx: BlockContext, types: WorkItemTypes, item: WorkItemRef, number: number, answer: string, note?: string): Promise<{ written: Written; forModel?: string }> {
  const { userId: by } = principalOf(ctx);
  let forModel: string | undefined;
  const written = await writeRecord(ctx, item, by, (record, at): Change => {
    forModel = undefined;
    const { question, about } = record;
    if (!isOpen(record) || question === null) return { refused: "It isn't waiting for an answer any more." };
    if (record.forUser !== by) return { refused: `Only ${record.forUser} can answer. It's for them.` };
    if (question.number !== number) return { refused: "It has another question now. Read that one first." };
    if (about !== null && about.why !== "unclear" && !question.options.includes(answer)) return { refused: `Answer with one of these: ${question.options.join(", ")}.` };
    // Whatever it was about, the finished work is looked at again.
    const open = { ...record, question: null, about: null, looked: { ...record.looked, work: null } };
    const next = about === null ? open : answered(typeNamed(types, item.type), open, about, answer, by, at);
    if ("refused" in next) return next;
    if (about === null || note !== undefined) forModel = question.text;
    return { next, what: `answered "${question.text}": ${answer}${note === undefined ? "" : ` (${note})`}` };
  });
  return { written, ...(forModel === undefined ? {} : { forModel }) };
}

/** Close an item because its own check says so. Only for a type with no source: a source's word is a look's to save. */
export const closes = (type: DefinedWorkItemType, outcome: unknown): outcome is string => !readsSource(type) && typeof outcome === "string";
