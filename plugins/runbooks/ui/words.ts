/** How runbooks and runs are said: durations, dates, and Markdown to take away. */
import { ANYONE, asksFor, currentOf, dayOf, doerOf, earlier, type Entry, noonOf, overruled, phaseOf, type Phase, pressing, type Run, type Runbook, type Step, type Took, tookAll, tookOf, unchecked } from "./rules";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A length of time in at most two units: "3 d 4 h", "12 min". */
export function long(ms: number): string {
  if (ms < MINUTE) return "under 1 min";
  const [big, small] = ms < HOUR ? [`${Math.floor(ms / MINUTE)} min`, ""] : ms < DAY ? [`${Math.floor(ms / HOUR)} h`, Math.floor((ms % HOUR) / MINUTE) > 0 ? ` ${Math.floor((ms % HOUR) / MINUTE)} min` : ""] : [`${Math.floor(ms / DAY)} d`, Math.floor((ms % DAY) / HOUR) > 0 ? ` ${Math.floor((ms % DAY) / HOUR)} h` : ""];
  return `${big}${small}`;
}
export const day = (at: number): string => new Date(at).toLocaleDateString("en", { day: "numeric", month: "short", ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
export const moment = (at: number): string => `${day(at)}, ${new Date(at).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hour12: false })}`;
export const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** How much of a time waited for the user, after the time itself. */
export const waited = ({ all, you }: Took): string => (you < MINUTE ? "" : you > all * 0.95 ? "nearly all of it waiting for you" : `${long(you)} of it waiting for you`);
export const oldestFirst = (runs: readonly Run[]): readonly Run[] => runs.filter((run) => run.ended === null).sort((a, b) => a.entries[currentOf(a)]!.openedAt! - b.entries[currentOf(b)]!.openedAt!);
/** The runs under way as the lists show them: what is late or due today, the longest due first, then what waits for the user, then the rest. */
export function sorted(runs: readonly Run[], yours: (run: Run) => boolean, today: string): { readonly due: readonly Run[]; readonly yours: readonly Run[]; readonly others: readonly Run[] } {
  const open = oldestFirst(runs);
  const rest = open.filter((run) => pressing(run, today) === undefined);
  const due = open.filter((run) => !rest.includes(run)).sort((a, b) => pressing(a, today)!.due.localeCompare(pressing(b, today)!.due));
  return { due, yours: rest.filter(yours), others: rest.filter((run) => !yours(run)) };
}
/** When a step is due, as the user reads it. */
export const dueWords = (due: string, today: string): string => (due < today ? `late, due ${day(noonOf(due).getTime())}` : due === today ? "due today" : due === dayOf(noonOf(today, 1)) ? "due tomorrow" : `due ${day(noonOf(due).getTime())}`);
/** What presses in a run, naming the step: "Step 4 is late, due Dec 20". */
export function pressWords(run: Run, today: string): string | undefined {
  const press = pressing(run, today);
  return press === undefined ? undefined : `Step ${press.at + 1} is ${dueWords(press.due, today)}`;
}
export const daysWords = (days: number): string => (days === 0 ? "due the day it starts" : `due ${count(days, "day")} after the start`);
/** Who does a step, as the user reads it. */
export const whoOf = (step: Step, entry?: Entry): string => (step.owner === null || entry?.mine != null ? "You" : doerOf(step, entry).name);

/** What of its due date is worth saying about a step: when it is due, or that it was done late. */
export const dueOf = (entry: Entry, today: string): string => (entry.due === null ? "" : entry.done === null ? dueWords(entry.due, today) : dayOf(entry.done.at) > entry.due ? "done late" : "");

/** One line on where a run stands. */
export function standing(run: Run, now: number): string {
  if (run.ended !== null) return run.ended.how === "done" ? `Finished ${day(run.ended.at)}, took ${long(run.ended.at - run.startedAt)}` : `Stopped ${day(run.ended.at)}`;
  const at = currentOf(run);
  const step = run.steps[at]!;
  const { id, name } = doerOf(step, run.entries[at]);
  const said: Partial<Record<Phase, string>> = {
    yours: "yours to do",
    decide: step.approval && run.entries[at]!.attempts.at(-1)?.check?.met !== false ? "waiting for your approval" : "waiting for your decision",
    failed: `${name} didn’t finish`,
    stuck: "couldn’t be started",
    starting: id === null ? "choosing a teammate" : `going to ${name}`,
    working: `${name} is on it`,
    checking: "checking the result",
  };
  return `Step ${at + 1} of ${run.steps.length}, ${said[phaseOf(run, at, now)] ?? ""}`;
}

const quoted = (text: string): string => text.split("\n").map((line) => `> ${line}`).join("\n");

export function runbookMarkdown(runbook: Runbook): string {
  return [
    `# ${runbook.name}`,
    runbook.about,
    asksFor(runbook).length === 0 ? "" : `Needs to start: ${asksFor(runbook).join(", ")}.`,
    ...runbook.steps.map((step, at) =>
      [`${at + 1}. **${step.title}** (${whoOf(step)}${step.approval ? ", waits for approval" : ""}${step.days === null ? "" : `, ${daysWords(step.days)}`})`, step.how === "" ? "" : step.how.split("\n").map((line) => `   ${line}`).join("\n"), step.proof === "" ? "" : `   Done when: ${step.proof}`].filter(Boolean).join("\n"),
    ),
  ].filter(Boolean).join("\n\n");
}
/** The record of a run: who did what, when, with what to show for it. */
export function runMarkdown(run: Run, now: number): string {
  const all = tookAll(run, now);
  return [
    `# ${run.runbookName}: ${run.name}`,
    `Started ${moment(run.startedAt)}. ${run.ended === null ? `Under way: ${standing(run, now)}.` : run.ended.how === "done" ? `Finished ${moment(run.ended.at)}.` : `Stopped ${moment(run.ended.at)}${run.ended.why === "" ? "." : `: ${run.ended.why}`}`} It took ${[long(all.all), waited(all)].filter(Boolean).join(", ")}.`,
    ...run.steps.map((step, at) => {
      const entry = run.entries[at]!;
      const last = entry.attempts.at(-1);
      const took = tookOf(run, at, now);
      const mine = step.owner === null || entry.mine !== null;
      const over = overruled(step, entry);
      const due = entry.due === null || (run.ended !== null && entry.done === null) ? "" : `, ${[entry.done === null ? "" : `due ${day(noonOf(entry.due).getTime())}`, dueOf(entry, dayOf(now))].filter(Boolean).join(", ")}`;
      const { name, ...chosen } = doerOf(step, entry);
      const how = entry.done === null ? `Not done${due}` : `${mine ? "Done by you" : entry.done.by === "you" ? `Done by ${name}, approved by you` : `Done by ${name}, checked`} on ${moment(entry.done.at)}${took === undefined ? "" : `, took ${long(took.all)}`}${due}`;
      return [
        `## ${at + 1}. ${step.title}`,
        `${how}.`,
        !mine && step.owner === ANYONE && "why" in chosen ? `Chosen because: ${String(chosen.why)}` : "",
        step.proof === "" ? "" : `Done when: ${step.proof}`,
        last?.check?.met === true && !mine ? `Found in the result: “${last.check.quote}”` : "",
        over === undefined ? "" : `Approved although this was missing: ${over}`,
        unchecked(step, entry) ? "Approved without a check." : "",
        ...earlier(entry).map((one) => (one.note === null ? `An earlier result, set aside:\n\n${quoted(one.result)}` : `Sent back${one.auto ? " by the check" : ""}: ${one.note}`)),
        mine && last?.result?.how === "completed" ? `${name}’s result, set aside:\n\n${quoted(last.result.text)}` : "",
        ...entry.before.map((one) => `Done ${moment(one.at)}, then opened again.${one.evidence === "" ? "" : `\n\n${quoted(one.evidence)}`}`),
        entry.done !== null && mine && entry.done.evidence !== "" ? quoted(entry.done.evidence) : "",
        entry.done !== null && !mine && last?.result != null ? quoted(last.result.text) : "",
        !entry.lesson ? "" : `For next time: ${entry.lesson}`,
      ].filter(Boolean).join("\n\n");
    }),
  ].join("\n\n");
}
