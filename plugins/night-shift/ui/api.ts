/** The night as the screens hold it, and everything they do to it: the tray, handing jobs over, answering, calling off. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Client, viewRef } from "@flow-state-dev/client";
import { conversationWith, errorText, newId, teammateOf, useLive, usePageClient, useRun } from "./shared/page";
import { caughtUp, type Edit, firstLine, goOn, type Job, labelOf, type Live, type NewJob, type Night, NIGHT_BRIEF, NO_NIGHT, see, type Seen, type Wait } from "./rules";

export const OWL = "teammates.night-shift-owl";
const ROSTER = "workforce-roster";

/** Somebody a job can go to. Coder is listed once for each coding tool that is ready. */
export interface Hand {
  readonly key: string;
  readonly to: string;
  readonly toName: string;
  readonly codeWith: string | null;
  readonly label: string;
}

type ListedTeammate = { id: string; flow: string; name: string | null };
type CodingTool = { harness: string; label: string; ready: boolean };
/** Who takes jobs: everyone on the team but Owl, who files them, and the two that only work on plugins. */
export function useHands(): readonly Hand[] | undefined {
  const { value: team } = useLive<ListedTeammate[]>(ROSTER, "roster");
  const { value: tools } = useLive<CodingTool[]>("harnesses", "readiness");
  return useMemo(() => {
    const hands = team
      ?.filter((one) => one.id !== OWL && one.flow !== "plugins")
      .flatMap((one): Hand[] => {
        const toName = one.name ?? one.id;
        if (one.flow !== "coder") return [{ key: one.id, to: one.id, toName, codeWith: null, label: toName }];
        return (tools ?? []).filter((tool) => tool.ready).map((tool) => ({ key: `${one.id} ${tool.harness}`, to: one.id, toName: `${toName} (${tool.label})`, codeWith: tool.harness, label: `${toName}, with ${tool.label}` }));
      });
    // Whoever finds things out comes first: it is what a night is mostly used for.
    return hands?.sort((a, b) => Number(b.to === "teammates.researcher") - Number(a.to === "teammates.researcher"));
  }, [team, tools]);
}

type BoardTask = { id: string; ownerSessionId: string; labels: string[]; status: string; startedAt: number | null; completedAt: number | null; error: string | null; run?: { requestId: string } | null };
type Hold = { id: string; source: { kind: "task" } | { kind: "suspension"; flowId: string | null; requestId: string; suspensionId: string }; ask: { kind: string; prompt: string; title?: string }; openedAt: number; answerable: boolean };
type Inbox = { items: { task: { taskId: string } | null; holds: Hold[] }[]; tasks: BoardTask[] };

const waitOf = (sessionId: string) => (hold: Hold): Wait => {
  const run = hold.source.kind === "suspension" && hold.source.flowId !== null ? { flow: hold.source.flowId, requestId: hold.source.requestId, suspensionId: hold.source.suspensionId } : null;
  const own = hold.source.kind === "task";
  const takes = !hold.answerable || (!own && run === null) ? "elsewhere" : hold.ask.kind === "approval" ? "yes-no" : own && hold.ask.kind === "question" ? "words" : "elsewhere";
  return { id: hold.id, takes, prompt: takes === "elsewhere" ? (hold.ask.title ?? firstLine(hold.ask.prompt)) : hold.ask.prompt, since: hold.openedAt, sessionId, run };
};

/** The jobs as they stand; `ready` once the task list was read. Reads it only while a night is on, or `always`. */
export function useSeen(night: Night, always = false): { seen: readonly Seen[]; ready: boolean } {
  const on = night.startedAt !== null;
  const { value: inbox, failed } = useLive<Inbox>(ROSTER, "inbox", { done: true }, on || always);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, [on]);
  const seen = useMemo(() => {
    const tasks = (inbox?.tasks ?? []).map((task): Live => {
      const waits = inbox!.items.filter((item) => item.task?.taskId === task.id).flatMap((item) => item.holds.map(waitOf(task.ownerSessionId)));
      return { id: task.id, labels: task.labels, status: task.status, startedAt: task.startedAt, completedAt: task.completedAt, waits };
    });
    // Read the clock with the lists, so a job that has just ended is never seen from before it did.
    return night.jobs.map((recorded) => {
      const job = caughtUp(recorded, tasks);
      return see(night, job, tasks.find((task) => task.id === job.taskId), Math.max(now, job.ending?.at ?? 0));
    });
  }, [night, inbox, now]);
  return { seen, ready: !on || inbox !== undefined || failed !== undefined };
}

export const useNightRead = () => useLive<Night>("night-shift", "show");

/** Run one action of Owl's board, as the user. What the board refuses is thrown in its own words, without the code before them. */
async function onBoard(client: Client, action: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { flow, sessionId } = await conversationWith(client, OWL);
  const sent = await client.flow(flow).send(action, input, { sessionId });
  const done = await client.flow(flow).request(sent.id).result({ pollMs: 100 });
  if (done.status !== "completed") throw new Error(done.error?.message ?? "Teammates couldn't do that.");
  const output = (done.output ?? {}) as Record<string, unknown>;
  if (output.ok === false) throw new Error(String(output.error).replace(/^[a-z_]+: /, "").replace(/ ?Nothing was (filed|written)\./, ""));
  return output;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const tasksNow = async (client: Client): Promise<readonly BoardTask[]> => ((await client.view(viewRef(ROSTER, "inbox"), { done: true } as never)).value as Inbox).tasks;

/**
 * Hand-overs go one by one across this browser's windows: Coder's coding tool is set on Owl's conversation just before
 * its task is filed. Needs what a teammate's conversation needs already: HTTPS, or the computer Teammates runs on.
 */
const inTurn = async <T,>(work: () => Promise<T>): Promise<T> => navigator.locks.request("night-shift", work);

/** Hand `job` to its teammate: a task on Owl's board. Answers its id. */
async function handOver(client: Client, job: Job, answer: string | undefined): Promise<string> {
  const { flow, sessionId } = await conversationWith(client, OWL);
  if (job.codeWith !== null) await onBoard(client, "setSessionFields", { fields: { codeWith: { harness: job.codeWith } } });
  // An earlier hand-over may have gone through with only its answer lost. Never the same one twice.
  const label = labelOf(job);
  const already = (await tasksNow(client)).find((task) => task.labels.includes(label));
  if (already !== undefined) return already.id;
  const { delegates } = (await client.view(viewRef(flow, "delegates"), {} as never, { sessionId })).value as { delegates: { worker: string }[] };
  if (!delegates.some((one) => one.worker === job.to)) await onBoard(client, "addDelegate", { worker: job.to });
  const file = async (work: Record<string, unknown>) =>
    String((await onBoard(client, "createTask_tasks", { context: NIGHT_BRIEF, labels: [label], metadata: { nightShift: { job: job.id, key: job.next } }, ...work })).taskId);
  const afresh = { goal: job.text, assignee: job.to };
  if (job.taskId === null) return file(afresh);
  return file({ goal: goOn(job, answer), followUpOf: job.taskId }).catch((error: unknown) => {
    // Called off before it ran: there is nothing to go on from.
    if (/never ran/.test(errorText(error))) return file(afresh);
    throw error;
  });
}

/**
 * Call off one task. The run it has going is stopped first, as cancelling the task alone would let it work on to its
 * end: when that fails the task is still open, and calling it off again tries again.
 */
async function stop(client: Client, task: Pick<BoardTask, "id" | "run">, worker: string): Promise<void> {
  if (task.run != null) {
    const { flow } = await teammateOf(client, worker);
    await client.flow(flow).request(task.run.requestId).abort().catch((error: unknown) => {
      if (!/terminal state/.test(errorText(error))) throw error; // It ended by itself.
    });
  }
  await onBoard(client, "updateTask_tasks", { id: task.id, status: "cancelled" }).catch((error: unknown) => {
    if (!/\b(done|failed|cancelled)\b/.test(errorText(error))) throw error; // Ended in the meantime, or with its run.
  });
}
/** Call off whatever of `job` is still going, whether or not this window has heard of it. */
async function stopJob(client: Client, job: Job): Promise<void> {
  const going = (await tasksNow(client)).filter((task) => task.labels.some((label) => label.startsWith(`${job.id}:`)) && !["done", "failed", "cancelled"].includes(task.status));
  for (const task of going) await stop(client, task, job.to);
}

/** An edit as a screen sends it: the server says when. */
type Sent = Edit extends infer E ? (E extends { at: number } ? Omit<E, "at"> : E) : never;

export interface Held {
  readonly night: Night;
  readonly loaded: boolean;
  readonly failed: string | undefined;
  readonly refresh: () => void;
  /** What went wrong with the last thing done here. */
  readonly problem: string | undefined;
  /** Jobs being handed over, answered or called off from this window. */
  readonly busy: ReadonlySet<string>;
  /** Resolves with whether it was done. */
  readonly add: (job: Omit<NewJob, "id">) => Promise<boolean>;
  readonly drop: (job: Job) => Promise<boolean>;
  readonly start: () => Promise<void>;
  /** Start a job that never started, or send a finished one back, with the user's answer when it asked for one. */
  readonly send: (job: Job, answer?: string) => Promise<boolean>;
  readonly answer: (job: Job, wait: Wait, answer: string | boolean) => Promise<boolean>;
  readonly clear: () => Promise<boolean>;
}

export function useNight(): Held {
  const client = usePageClient();
  const run = useRun("night-shift");
  const { value, failed, refresh } = useNightRead();
  const [answered, setAnswered] = useState<Night>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  // The newer of the last read and the last answer: a read that started before an edit can land after it.
  const base = answered !== undefined && (value === undefined || answered.version > value.version) ? answered : value;
  const night = base ?? NO_NIGHT;

  const edit = useCallback(
    async (one: Sent): Promise<Night | undefined> => {
      const done = await run<{ night: Night; refused?: string }>("edit", { edit: one });
      setAnswered((now) => (now !== undefined && now.version > done.night.version ? now : done.night));
      if (done.refused === undefined) return done.night;
      setProblem(done.refused);
      return undefined;
    },
    [run],
  );
  /** Do `work` with `key` marked busy, and say it when it fails. */
  const during = useCallback(
    async (key: string, work: () => Promise<boolean>): Promise<boolean> => {
      setProblem(undefined);
      setBusy((now) => new Set(now).add(key));
      try {
        return await work();
      } catch (error) {
        setProblem(`That didn't go through. ${capital(errorText(error))}`);
        refresh();
        return false;
      } finally {
        setBusy((now) => new Set([...now].filter((one) => one !== key)));
      }
    },
    [refresh],
  );
  const hand = useCallback(
    async (job: Job, answer?: string): Promise<boolean> => {
      let taskId: string;
      try {
        taskId = await inTurn(() => handOver(client, job, answer));
      } catch (error) {
        await edit({ do: "refused", id: job.id, why: capital(errorText(error)) });
        // The card says why a job never started. One that has a past keeps that on the card, so this goes above it.
        if (job.taskId !== null) throw error;
        return false;
      }
      const next = await edit({ do: "filed", id: job.id, turn: job.turn + 1, taskId });
      if (next?.jobs.find((one) => one.id === job.id)?.taskId === taskId) return true;
      // Taken off the card while it was being handed over, or another window was first.
      const extra = (await tasksNow(client)).find((task) => task.id === taskId);
      if (extra !== undefined) await stop(client, extra, job.to);
      return next !== undefined;
    },
    [client, edit],
  );

  /** Put a hand-over on the record that it missed. */
  const caught = async (job: Job) => {
    const recorded = night.jobs.find((one) => one.id === job.id);
    if (job.taskId !== null && recorded !== undefined && recorded.turn < job.turn) await edit({ do: "filed", id: job.id, turn: job.turn, taskId: job.taskId });
  };

  return {
    night,
    loaded: base !== undefined,
    failed,
    refresh,
    problem,
    busy,
    add: (job) =>
      during("add", async () => {
        const id = newId("job");
        const next = await edit({ do: "add", job: { ...job, id } });
        if (next === undefined) return false;
        // The night is on: it starts at once.
        const added = next.jobs.find((one) => one.id === id);
        if (next.startedAt !== null && added !== undefined) await during(id, () => hand(added));
        return true;
      }),
    drop: (job) =>
      during(job.id, async () => {
        if (night.startedAt !== null) await stopJob(client, job);
        return (await edit({ do: "drop", id: job.id })) !== undefined;
      }),
    start: async () => {
      await during("start", async () => {
        const next = await edit({ do: "start" });
        if (next === undefined) return false;
        setBusy((now) => new Set([...now, ...next.jobs.map((job) => job.id)]));
        // Coder's first: setting its tool waits for Owl, who is free only until the first job ends.
        for (const job of [...next.jobs].sort((a, b) => Number(b.codeWith !== null) - Number(a.codeWith !== null))) await during(job.id, () => hand(job));
        return true;
      });
    },
    send: (job, answer) =>
      during(job.id, async () => {
        await caught(job);
        const taken = (await edit({ do: "hand", id: job.id, turn: job.turn }))?.jobs.find((one) => one.id === job.id);
        return taken !== undefined && (await hand(taken, answer));
      }),
    answer: (job, wait, answer) =>
      during(job.id, async () => {
        const yes = typeof answer === "boolean";
        if (wait.run !== null) await client.flow(wait.run.flow).request(wait.run.requestId).answer({ suspensionId: wait.run.suspensionId, action: answer === true ? "approve" : "reject" });
        else await onBoard(client, "updateTask_tasks", { id: job.taskId, answers: wait.id, ...(yes ? { done: answer } : { message: answer }) });
        return true;
      }),
    clear: () => during("clear", async () => (await edit({ do: "clear" })) !== undefined),
  };
}

/** `value`, kept in this browser under `key`. */
export function useKept(key: string, first: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? first);
  const seen = useRef(value);
  useEffect(() => {
    if (seen.current === value) return;
    seen.current = value;
    if (value === "") localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  }, [key, value]);
  return [value, setValue];
}
