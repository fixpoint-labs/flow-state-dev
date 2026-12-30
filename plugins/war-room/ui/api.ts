/** The rooms as the screens hold them: the stored ones, with acts not yet answered on top, and the tasks behind the theories. */
import { useCallback, useMemo, useRef, useState } from "react";
import { viewRef } from "@flow-state-dev/client";
import { useClient } from "@flow-state-dev/react";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { errorText, newId, useLive, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { type Act, apply, freshId, MOST, NO_ROOMS, Refused, type Room, type Rooms } from "./rules";
import { type Card, LEAD, type Task, TEAM } from "./cards";

type Waiting = { readonly room: string; readonly act: Act; readonly at: number };
export interface Held {
  readonly rooms: readonly Room[];
  readonly loaded: boolean;
  readonly failed: string | undefined;
  readonly refresh: () => void;
  /** Do `act` on screen now and store it. False when the room refuses it, with why in `problem`. */
  readonly act: (room: string, act: Act) => boolean;
  readonly problem: string | undefined;
  /** Resolves once every act so far was sent and answered: whether the last of them is stored. */
  readonly stored: () => Promise<boolean>;
}

/** `waiting` over `all`, leaving out any act the rooms have since moved past. */
const over = (all: Rooms, waiting: readonly Waiting[]): Rooms =>
  waiting.reduce((now, { room, act, at }) => {
    try {
      return apply(now, room, act, { by: "You", at });
    } catch {
      return now;
    }
  }, all);

/** The user's rooms. Acts are sent one after the other, in the order they were made. */
export function useRooms(): Held {
  const { value, failed, refresh } = useLive<Rooms>("war-room", "show");
  const run = useRun("war-room");
  const [answered, setAnswered] = useState<Rooms>();
  const [waiting, setWaiting] = useState<readonly Waiting[]>([]);
  const [problem, setProblem] = useState<string>();
  const line = useRef<Promise<boolean>>(Promise.resolve(true));

  // The newer of the last read and the last answer: a read that started before an act can land after it.
  const base = answered !== undefined && (value === undefined || answered.version > value.version) ? answered : value;
  const shown = useMemo(() => over(base ?? NO_ROOMS, waiting), [base, waiting]);
  const latest = useRef(shown);
  latest.current = shown;

  const act = useCallback(
    (room: string, what: Act): boolean => {
      const entry: Waiting = { room, act: what, at: Date.now() };
      try {
        latest.current = apply(latest.current, room, what, { by: "You", at: entry.at });
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        setProblem(error.message);
        return false;
      }
      setProblem(undefined);
      setWaiting((now) => [...now, entry]);
      line.current = line.current.then(async () => {
        let kept = false;
        try {
          const done = await run<{ rooms: Rooms; refused?: string }>("act", { room, act: what });
          setAnswered(done.rooms);
          kept = done.refused === undefined;
          if (!kept) setProblem(done.refused);
        } catch {
          // It may have been stored and only the answer lost, so the next read decides.
          setProblem("Workstation didn’t confirm that change. This shows what is saved.");
          refresh();
        }
        setWaiting((now) => now.filter((one) => one !== entry));
        return kept;
      });
      return true;
    },
    [run, refresh],
  );
  return { rooms: shown.rooms, loaded: base !== undefined, failed, refresh, act, problem, stored: () => line.current };
}

/** The War Room tasks at work, whichever conversation filed them. `done`: finished ones too, which takes the server longer to read. */
export function useTasks(done = false): readonly Task[] | undefined {
  const { value } = useLive<{ tasks: Task[] }>("workforce-roster", "inbox", { done });
  return useMemo(() => value?.tasks.filter((task) => TEAM.some((one) => one.id === task.assignee)), [value]);
}

/**
 * What Incident Lead is told. Only the user's own words and fixed ones: this arrives as the user
 * speaking, so what teammates found in files and pages, and what was pasted, stays out of it.
 * It reads those with its tools.
 */
export const askFor = ({ broken, theories = [], log = [] }: Handed) => {
  const notes = log.filter((entry) => entry.kind === "note" && entry.by === "You").map((entry) => entry.text);
  // Six theories to a room: what is left of them.
  const count = Math.min(TEAM.length, MOST.theories - theories.length);
  return [
    `A war room is open. What's broken: “${broken}”.`,
    ...(theories.length === 0 ? [] : ["None of the theories so far was it, and I want new ones. Look again and file new tasks now, whatever was said before. Don't name the same theory again. If a teammate found another cause while checking its own, start from that one."]),
    ...(notes.length === 0 ? [] : [`What the user said there: ${notes.map((one) => `“${one}”`).join(" ")}`]),
    count === 1 ? "Find the cause, then file it as one task, in this turn." : `Find the cause, then file it and any real rivals as tasks, ${count} at most, all in this turn.`,
  ].join("\n");
};

/** What it is told of a room: at first what is broken, later what the user said there too. */
type Handed = Pick<Room, "broken" | "desk"> & Partial<Pick<Room, "theories" | "log">>;
/** Incident Lead at a room, and what the user can have done from there. */
export interface Desk {
  /** It is at work on this room, whoever asked. */
  readonly busy: boolean;
  /** This window asked it for theories, and it is picking them. It is also busy each time it reads that a task ended. */
  readonly picking: boolean;
  /** What it said when this window last asked, as long as nothing came of it. */
  readonly answer: string | undefined;
  readonly problem: string | undefined;
  readonly handOut: (room: Handed) => void;
  /** Put a teammate on a theory of the user's own. True once it is filed. */
  readonly add: (room: Room, theory: string, assignee: string) => Promise<boolean>;
  readonly again: (room: Room, card: Card) => Promise<boolean>;
  readonly reply: (room: Room, card: Card, hold: string, words: string) => Promise<boolean>;
  /** Stop those of `tasks` still at work. */
  readonly stop: (room: Room, tasks: readonly (Task | undefined)[]) => void;
}

/** The conversation behind a room: theories are handed out there, and its tasks are worked from there. */
export function useDesk(room: Room | undefined): Desk {
  const client = useClient();
  const { value: conversations } = useLive<{ id: string; running?: boolean }[]>("workforce-roster", "workerSessions", { worker: LEAD });
  const [sending, setSending] = useState(false);
  const [answered, setAnswer] = useState<{ desk: string; had: number; said: string }>();
  const [problem, setProblem] = useState<string>();
  const flows = useRef(new Map<string, string>());

  /** One of the task list's own actions, the ones the Inbox and a task's screen use. */
  const board = useCallback(
    async (desk: string, tool: "createTask" | "updateTask" | "retryTask", input: Record<string, unknown>) => {
      let flow = flows.current.get(desk);
      if (flow === undefined) {
        const found = await client.sessions.get(desk);
        flow = found.flowId ?? found.flowKind;
        flows.current.set(desk, flow);
      }
      const sent = await client.flow(flow).send(`${tool}_tasks`, input, { sessionId: desk });
      const done = await sent.result({ pollMs: 150 });
      const output = done.output as { ok?: boolean; error?: string } | undefined;
      if (done.status !== "completed" || output?.ok === false) throw new Error(output?.error ?? done.error?.message ?? "That didn't work.");
    },
    [client],
  );
  const attempt = useCallback(async (what: string, work: () => Promise<unknown>): Promise<boolean> => {
    setProblem(undefined);
    try {
      await work();
      return true;
    } catch (error) {
      setProblem(`${what} ${errorText(error)}`);
      return false;
    }
  }, []);

  const handOut = useCallback<Desk["handOut"]>(
    (room) => {
      const { desk } = room;
      setSending(true);
      setAnswer(undefined);
      void attempt("Incident Lead couldn't hand out theories.", async () => {
        const workforce = createWorkforceClient(client);
        const flow = (await workforce.roster()).find((one) => one.id === LEAD)?.flow;
        if (flow === undefined) throw new Error("It isn't on your team any more.");
        // Later rounds are asked for in the same conversation.
        if ((room.theories ?? []).length === 0) {
          await client
            .flow(flow)
            .createSession({ sessionId: desk, state: { workerId: LEAD } })
            .catch((error: { status?: number }) => {
              if (error.status !== 409) throw error; // 409: the conversation is already there.
            });
        }
        const { requestId } = await workforce.send(desk, askFor(room));
        const done = await client.flow(flow).request(requestId).result({ pollMs: 500 });
        if (done.status !== "completed") throw new Error(done.error?.message ?? "");
        if (typeof done.output === "string") setAnswer({ desk, had: (room.theories ?? []).length, said: done.output.trim().replaceAll("**", "") });
      }).then(() => setSending(false));
    },
    [attempt, client],
  );
  const add = useCallback<Desk["add"]>(
    (at, theory, assignee) => attempt("Nobody was put on it.", () => board(at.desk, "createTask", { title: theory, goal: `War room: ${at.broken}. Find out whether this is the cause: ${theory}`, assignee })),
    [attempt, board],
  );
  const again = useCallback<Desk["again"]>(
    (at, { task }) =>
      attempt("That didn't start.", async () => {
        if (task === undefined) throw new Error("Its task is gone.");
        if (task.status === "failed" || task.status === "cancelled") await board(at.desk, "retryTask", { id: task.id });
        else await board(at.desk, "createTask", { followUpOf: task.id, goal: `War room: ${at.broken}. The user wants another look at your theory. Read the room again with what they added since, look at what is still missing, and settle it afresh if you can.` });
      }),
    [attempt, board],
  );
  const reply = useCallback<Desk["reply"]>((at, { task }, hold, words) => attempt("Your answer didn't arrive.", () => board(at.desk, "updateTask", { id: task!.id, answers: hold, message: words })), [attempt, board]);
  const stop = useCallback<Desk["stop"]>(
    (at, tasks) => {
      for (const task of tasks) {
        // It may have ended meanwhile, and then there is nothing to stop.
        if (task !== undefined && ["queued", "running", "waiting"].includes(task.status)) void board(at.desk, "updateTask", { id: task.id, status: "cancelled" }).catch(() => {});
      }
    },
    [board],
  );
  const busy = sending || conversations?.some((one) => one.id === room?.desk && one.running === true) === true;
  // An answer to an earlier round says nothing about this one.
  const answer = answered !== undefined && answered.desk === room?.desk && answered.had === room.theories.length ? answered.said : undefined;
  return { busy, picking: sending, answer, problem, handOut, add, again, reply, stop };
}

/** One text the user pasted, by its timeline entry. */
export const usePasted = () => {
  const client = useClient();
  return useCallback(async (entry: string) => ((await client.view(viewRef("war-room", "pasted"), { entry } as never)).value as { text: string | null }).text, [client]);
};

/** The act that opens a room in a conversation of its own, and that room's id. */
export function opening(broken: string): { room: string; act: Extract<Act, { do: "open" }> } {
  return { room: freshId("r"), act: { do: "open", key: freshId("e"), broken, desk: newId("war-room") } };
}

/** `value`, kept in this browser under `key`, so a reload doesn't lose what is half written. */
export function useKept(key: string, first: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? first);
  const keep = useCallback(
    (next: string) => {
      // Written at once: what sets it may take this part of the screen away.
      localStorage.setItem(key, next);
      setValue(next);
    },
    [key],
  );
  return [value, keep];
}
