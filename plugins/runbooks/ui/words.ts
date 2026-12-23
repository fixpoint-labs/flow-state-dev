/** How runbooks and runs are said: durations, dates, and Markdown to take away. */
import { currentOf, type Entry, phaseOf, type Phase, type Run, type Runbook, type Step, tookAll, tookOf } from "./rules";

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
/** Who does a step, as the user reads it. */
export const whoOf = (step: Step, entry?: Entry): string => (step.owner === null || entry?.mine === true ? "You" : step.ownerName);

/** One line on where a run stands. */
export function standing(run: Run, now: number): string {
  if (run.ended !== null) return run.ended.how === "done" ? `Finished ${day(run.ended.at)}, took ${long(run.ended.at - run.startedAt)}` : `Stopped ${day(run.ended.at)}`;
  const at = currentOf(run);
  const step = run.steps[at]!;
  const said: Partial<Record<Phase, string>> = {
    yours: "yours to do",
    decide: step.approval && run.entries[at]!.attempts.at(-1)?.check?.met !== false ? "waiting for your approval" : "waiting for your decision",
    failed: `${step.ownerName} didn’t finish`,
    stuck: "couldn’t be started",
    starting: `going to ${step.ownerName}`,
    working: `${step.ownerName} is on it`,
    checking: "checking the result",
  };
  return `Step ${at + 1} of ${run.steps.length}, ${said[phaseOf(run, at, now)] ?? ""}`;
}

const quoted = (text: string): string => text.split("\n").map((line) => `> ${line}`).join("\n");

export function runbookMarkdown(runbook: Runbook): string {
  return [
    `# ${runbook.name}`,
    runbook.about,
    ...runbook.steps.map((step, at) =>
      [`${at + 1}. **${step.title}** (${whoOf(step)}${step.approval ? ", waits for approval" : ""})`, step.how === "" ? "" : step.how.split("\n").map((line) => `   ${line}`).join("\n"), step.proof === "" ? "" : `   Done when: ${step.proof}`].filter(Boolean).join("\n"),
    ),
  ].filter(Boolean).join("\n\n");
}
/** The record of a run: who did what, when, with what to show for it. */
export function runMarkdown(run: Run, now: number): string {
  const all = tookAll(run, now);
  return [
    `# ${run.runbookName}: ${run.name}`,
    `Started ${moment(run.startedAt)}. ${run.ended === null ? `Under way: ${standing(run, now)}.` : run.ended.how === "done" ? `Finished ${moment(run.ended.at)}.` : `Stopped ${moment(run.ended.at)}${run.ended.why === "" ? "." : `: ${run.ended.why}`}`} It took ${long(all.all)}, ${long(all.you)} of it waiting for you.`,
    ...run.steps.map((step, at) => {
      const entry = run.entries[at]!;
      const last = entry.attempts.at(-1);
      const took = tookOf(run, at, now);
      const mine = step.owner === null || entry.mine;
      const how = entry.done === null ? "Not done" : `${mine ? "Done by you" : entry.done.by === "you" ? `Done by ${step.ownerName}, approved by you` : `Done by ${step.ownerName}, proof found in the result`} on ${moment(entry.done.at)}${took === undefined ? "" : `, took ${long(took.all)}`}`;
      return [
        `## ${at + 1}. ${step.title}`,
        `${how}.`,
        step.proof === "" ? "" : `Done when: ${step.proof}`,
        last?.check?.met === true && !entry.mine ? `Found in the result: “${last.check.quote}”` : "",
        ...entry.attempts.filter((one) => one.note !== "" && one.after !== null).map((one) => `Sent back: ${one.note}`),
        entry.done !== null && mine && entry.done.evidence !== "" ? quoted(entry.done.evidence) : "",
        entry.done !== null && !mine && last?.result != null ? quoted(last.result.text) : "",
        entry.lesson === "" ? "" : `For next time: ${entry.lesson}`,
      ].filter(Boolean).join("\n\n");
    }),
  ].join("\n\n");
}
