/** A made-up request with a made-up team, played in this page only. It shows what the office does before the real team has anything to do. */
import { useEffect, useMemo, useState } from "react";
import type { Ask, Facts, Task, Teammate } from "./rules";

const one = (key: string, name: string, face: string, color: string, about: string): Teammate => ({ id: `sample.${key}`, name, face, color, about, talks: false });
export const SAMPLE_TEAM: readonly Teammate[] = [
  one("juno", "Juno", "pip", "amber", "Runs the work and hands it out."),
  one("milo", "Milo", "hex", "teal", "Finds facts."),
  one("wren", "Wren", "tally", "orchid", "Writes."),
  one("otto", "Otto", "visor", "coral", "Draws."),
  one("pia", "Pia", "dome", "mint", "Works out numbers."),
  one("rex", "Rex", "telly", "slate", "Answers customers."),
];
export const SAMPLE_REQUEST = "Get launch week ready: rivals, a post, a banner and the numbers";
export const SAMPLE_ANSWER = "Launch week is ready. Three rivals sized up, the post written, a green banner drawn, and a first-week estimate of 400 sign-ups based on last year.";

const QUESTION: Ask = {
  id: "banner",
  source: { kind: "task", flowId: null, sessionId: null },
  ask: { kind: "question", prompt: "Green or blue for the banner?" },
  openedAt: 0,
  answerable: true,
};
type Status = "running" | "queued" | "done" | "failed" | "asks";
/** At `at` ms: who is thinking, and the tasks that changed. */
const STEPS: readonly { at: number; thinking?: boolean; tasks?: Readonly<Record<string, Status>> }[] = [
  { at: 0 },
  { at: 700 },
  { at: 1_700, thinking: true },
  { at: 3_600, tasks: { rivals: "running", post: "running", banner: "running", numbers: "running" } },
  { at: 8_600, tasks: { rivals: "done" } },
  { at: 10_400, tasks: { banner: "asks" } },
  { at: 12_200, tasks: { numbers: "failed" } },
  { at: 14_600, tasks: { banner: "running", again: "running" } },
  { at: 17_400, tasks: { post: "done" } },
  { at: 19_200, tasks: { banner: "done" } },
  { at: 21_000, tasks: { again: "done" } },
  { at: 22_400, thinking: true },
  { at: 24_600 },
];
const TASKS: Readonly<Record<string, { title: string; who: string }>> = {
  rivals: { title: "Size up three rivals", who: "sample.milo" },
  post: { title: "Write the launch post", who: "sample.wren" },
  banner: { title: "Draw the banner", who: "sample.otto" },
  numbers: { title: "Estimate sign-ups", who: "sample.pia" },
  again: { title: "Estimate from last year", who: "sample.pia" },
};

export function sampleAt(step: number, started: number): Facts {
  const statuses: Record<string, Status> = {};
  const changed: Record<string, number> = {};
  for (const { at, tasks } of STEPS.slice(0, step + 1))
    for (const [id, status] of Object.entries(tasks ?? {})) {
      statuses[id] = status;
      changed[id] = started + at;
    }
  const tasks = Object.entries(statuses).map(([id, status], i): Task => {
    const ended = status === "done" || status === "failed";
    return {
      id,
      ownerSessionId: "sample",
      owner: "@sample.juno",
      title: TASKS[id]!.title,
      status: status === "asks" ? "waiting" : status,
      assignee: TASKS[id]!.who,
      run: null,
      error: status === "failed" ? "The sign-up sheet is locked." : null,
      holds: status === "asks" ? [{ id: "banner", actor: "user", source: { kind: "task" }, ask: { kind: "question", prompt: QUESTION.ask.prompt }, midway: true }] : [],
      createdAt: started + i,
      updatedAt: ended ? changed[id]! : Date.now(),
      startedAt: started,
      completedAt: ended ? changed[id]! : null,
    };
  });
  const asking = tasks.some((task) => task.holds.length > 0);
  return {
    team: SAMPLE_TEAM,
    tasks,
    waiting: asking ? [{ task: { board: "sample.tasks", taskId: "banner" }, holds: [{ ...QUESTION, openedAt: Date.now() }] }] : [],
    replying: new Set(STEPS[step]!.thinking === true ? ["sample.juno"] : []),
  };
}

/** The sample, playing from when this is first drawn. `asked`: the request has been handed over. */
export function useSample(): { facts: Facts; asked: boolean; over: boolean; again: () => void } {
  const [run, setRun] = useState(() => ({ started: Date.now(), step: 0 }));
  useEffect(() => {
    const next = STEPS[run.step + 1];
    if (next === undefined) return;
    const timer = setTimeout(() => setRun((now) => (now.started === run.started ? { ...now, step: now.step + 1 } : now)), next.at - STEPS[run.step]!.at);
    return () => clearTimeout(timer);
  }, [run]);
  const facts = useMemo(() => sampleAt(run.step, run.started), [run]);
  return { facts, asked: run.step > 0, over: run.step === STEPS.length - 1, again: () => setRun({ started: Date.now(), step: 0 }) };
}
