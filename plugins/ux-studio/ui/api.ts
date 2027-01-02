/** UX Studio's data as its screens read and change it, and the coding tasks they file, follow and stop. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Client, ClientHttpError, viewRef } from "@flow-state-dev/client";
import type { FileContent } from "@flow-state-dev/core/items";
import { createWorkforceClient, type InboxBoardTask, inboxViewRef, type InboxViewValue, type WorkforceClient } from "@flow-state-dev/workforce/browser";
import { errorText, useLive, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { readImage } from "./image";
import { useClient } from "@flow-state-dev/react";
import { aboutIn, apply, type Brainstorm, type Build, buildMessage, type Change, DRAWN_IN, type Filed, type Line, Refused, type Round, type Size } from "./rules";

export const FLOW = "ux-studio";
export const DESIGNER = "ux-studio.designer";
const ROSTER = "workforce-roster";

/** Where a new picture comes from. `kit/schema.ts` has the same shape. */
export type Source =
  | { readonly from: "app"; readonly address: string; readonly size: Size }
  | { readonly from: "images"; readonly images: readonly { readonly name: string; readonly base64: string; readonly width: number; readonly height: number }[] };

export const useList = () => useLive<{ brainstorms: readonly Line[] }>(FLOW, "list");

type Answer<T = object> = T & { readonly one?: Brainstorm; readonly refused?: string };
/** Run one of the plugin's actions. What it refuses is thrown, in its words. */
export function useStudio() {
  const run = useRun(FLOW);
  return useCallback(
    async <T = object>(action: string, input: Record<string, unknown> = {}): Promise<Answer<T>> => {
      const answer = await run<Answer<T>>(action, input);
      if (answer.refused !== undefined) throw new Refused(answer.refused);
      return answer;
    },
    [run],
  );
}

export interface Coder {
  /** Its teammate's id. */
  readonly id: string;
  readonly label: string;
}
const CODER = "ux-studio.coder";
/** The coding agents that can take a task now, and the one the user last chose, else the first. */
export function useCoders() {
  const { value } = useLive<{ harness: string; label: string; ready: boolean }[]>("harnesses", "readiness");
  const { value: team, failed } = useLive<{ id: string }[]>(ROSTER, "roster");
  const [last, setLast] = useState(() => localStorage.getItem(CODER));
  const coders = useMemo(() => {
    // With coding off there is nothing to read of the agents, and none of them on the team.
    if (team === undefined) return failed === undefined ? undefined : [];
    if (value === undefined) return team.some((one) => /^teammates\.(claude-code|codex|cursor)$/.test(one.id)) ? undefined : [];
    return value.filter((one) => one.ready).map((one): Coder => ({ id: `teammates.${one.harness}`, label: one.label })).filter((one) => team.some((each) => each.id === one.id));
  }, [value, team, failed]);
  const coder = coders?.find((one) => one.id === last) ?? coders?.[0];
  const choose = (id: string) => {
    localStorage.setItem(CODER, id);
    setLast(id);
  };
  return { coders, coder, choose };
}
/** A coder's name, ready or not. */
export const coderName = (id: string | null, coders: readonly Coder[] | undefined): string =>
  coders?.find((one) => one.id === id)?.label ?? { "teammates.claude-code": "Claude Code", "teammates.codex": "Codex", "teammates.cursor": "Cursor" }[id ?? ""] ?? "A coding agent";

export interface Task extends Filed {
  readonly status: string;
  readonly assignee: string | null;
  readonly error: string | null;
  /** Its agent stopped to ask the user something. */
  readonly waits: boolean;
  readonly run: InboxBoardTask["run"];
  readonly endedAt: number | null;
  /** When it last changed: for one that waits to start, since when. */
  readonly changedAt: number | null;
  /** The teammate it was filed through has left the team. Until its run began it can't begin, and it can't be called off. */
  readonly left: boolean;
  readonly title: string;
  readonly goal: string;
  readonly filedAt: number | null;
  readonly startedAt: number | null;
}

export const ENDED = ["done", "failed", "cancelled"];
const labelOf = (name: string) => `ux-studio:${name}`;
/** A set's key or a build's id is random, so finding it anywhere in the goal is enough. */
const carries = (task: InboxBoardTask, name: string): boolean => (task.goal ?? "").includes(name) || task.labels.includes(labelOf(name));
type Team = readonly { readonly id: string }[];
const taskOf = (inbox: InboxViewValue, team: Team | undefined, name: string, since = 0): Task | undefined => {
  // The newest, when a set or a build was tried again.
  const found = inbox.tasks.filter((task) => carries(task, name) && (task.createdAt ?? since) >= since).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0)).at(-1);
  if (found === undefined) return undefined;
  return {
    sessionId: found.ownerSessionId,
    taskId: found.id,
    status: found.status,
    assignee: found.assignee,
    error: found.error,
    waits: found.holds.length > 0 || inbox.items.some((item) => item.task?.taskId === found.id && item.holds.length > 0),
    run: found.run,
    endedAt: found.completedAt ?? found.updatedAt,
    changedAt: found.updatedAt,
    left: team !== undefined && found.owner.startsWith("@") && !team.some((one) => `@${one.id}` === found.owner),
    title: found.title,
    goal: found.goal ?? "",
    filedAt: found.createdAt,
    startedAt: found.startedAt,
  };
};
/** The tasks of sets and builds, by the set's key or the build's id, filed at `since` or later. `undefined` until they were read: an answer kept from before may lack the newest. */
export function useTasks(): ((name: string, since?: number) => Task | undefined) | undefined {
  const { value, answered } = useLive<InboxViewValue>(ROSTER, "inbox", { done: true });
  const { value: team } = useLive<Team>(ROSTER, "roster");
  return useMemo(() => (value === undefined || !answered ? undefined : (name, since) => taskOf(value, team, name, since)), [value, answered, team]);
}
/** The brainstorms whose conversation waits on the user: UX Studio or a coding agent asked something there. */
export function useAsking(): ReadonlySet<string> {
  const { value } = useLive<InboxViewValue>(ROSTER, "inbox", { done: true });
  return useMemo(() => {
    const waits = (value?.items ?? []).flatMap(({ task, holds }) => [
      ...(task === null ? [] : value!.tasks.filter((one) => one.id === task.taskId).map((one) => one.ownerSessionId)),
      ...holds.map((hold) => hold.detail?.sessionId ?? null),
    ]);
    return new Set(waits.flatMap((session) => (session === null ? [] : (aboutIn(session) ?? []))));
  }, [value]);
}
/** A task that can't begin any more, so another may take its place. */
const dead = (task: Task): boolean => task.left && task.status === "queued";
const inboxNow = async (client: Client): Promise<InboxViewValue> => (await client.view(inboxViewRef, { done: true })).value;

/** Run an action of the task list of conversation `sessionId`, and answer its output. What it refuses is thrown, without the code before it. */
async function onBoard(client: Client, flow: string, sessionId: string, action: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const sent = await client.flow(flow).send(action, input, { sessionId });
  const done = await sent.result({ pollMs: 100 });
  if (done.status !== "completed") throw new Error(done.error?.message ?? "Workstation couldn't do that.");
  const output = (done.output ?? {}) as Record<string, unknown>;
  if (output.ok === false) throw new Refused(String(output.error).replace(/^[a-z_]+: /, ""));
  return output;
}
const teamNow = async (client: Client) => (await client.view(viewRef(ROSTER, "roster"))).value as { id: string; flow: string }[];
async function flowOf(client: Client, worker: string): Promise<string> {
  const found = (await teamNow(client)).find((one) => one.id === worker);
  if (found === undefined) throw new Refused("The UX Studio teammate isn't on your team any more.");
  return found.flow;
}

/** Open the brainstorm's own conversation with the designer, unless it is there. It is an ordinary one of Workstation's, so it goes on when the page closes, and the user may delete it. */
async function openChat(client: Client, studio: ReturnType<typeof useStudio>, one: Brainstorm, take: (next: Brainstorm | undefined) => void): Promise<string> {
  const next = (await studio("talk", { id: one.id })).one!;
  const sessionId = next.chat!;
  try {
    await client.flow(await flowOf(client, DESIGNER)).createSession({ sessionId, state: { workerId: DESIGNER } });
    await client.sessions.updateMetadata(sessionId, { title: one.title }).catch(() => undefined);
  } catch (error) {
    if ((error as { status?: number }).status !== 409) throw error; // 409: it is there.
  }
  take(next);
  return sessionId;
}

/** File a set's task in the brainstorm's own conversation, unless the one that carries `name` is there: an earlier try may have lost only its answer. */
async function file(client: Client, sessionId: string, name: string, coder: string, task: { title: string; goal: string }): Promise<Filed> {
  const work = () => fileNow(client, sessionId, name, coder, task);
  // One window at a time looks for the task and files it, so two that try again together get one. A page over plain HTTP has no locks.
  return navigator.locks ? navigator.locks.request(`ux-studio ${name}`, work) : work();
}
async function fileNow(client: Client, sessionId: string, name: string, coder: string, task: { title: string; goal: string }): Promise<Filed> {
  const inbox = await inboxNow(client);
  const there = taskOf(inbox, await teamNow(client), name);
  if (there !== undefined && !ENDED.includes(there.status) && !dead(there)) return { sessionId: there.sessionId, taskId: there.taskId };
  const flow = await flowOf(client, DESIGNER);
  const { taskId } = await onBoard(client, flow, sessionId, "createTask_tasks", { ...task, input: DRAWN_IN, assignee: coder, labels: [labelOf(name)] });
  return { sessionId, taskId: String(taskId) };
}
/** Stop a task: the run it has going first, as calling off the task alone lets it work on to its end. */
async function stop(client: Client, task: Task): Promise<void> {
  if (task.run !== null && task.assignee !== null) {
    await client
      .flow(await flowOf(client, task.assignee))
      .request(task.run.requestId)
      .abort()
      .catch((error: unknown) => {
        // It ended by itself, or it had stopped to ask something.
        if (!/terminal state/.test(JSON.stringify((error as { body?: unknown }).body ?? ""))) throw error;
      });
  }
  await onBoard(client, await flowOf(client, DESIGNER), task.sessionId, "updateTask_tasks", { id: task.taskId, status: "cancelled" }).catch((error: unknown) => {
    if (!/\b(done|failed|cancelled)\b/.test(errorText(error))) throw error; // Ended meanwhile, or with its run.
  });
}

/** Ask for a set of ideas, and file the task that draws it. Answers the brainstorm as it then is. */
export async function askForSet(client: Client, studio: ReturnType<typeof useStudio>, id: string, by: { note: string; from: string | null; coder: string }, take: (next: Brainstorm | undefined) => void = () => undefined): Promise<void> {
  const { one, file: task } = await studio<{ file: { title: string; goal: string; key: string } }>("ask", { id, ...by });
  take(one);
  const { key, ...rest } = task;
  try {
    const filed = await file(client, await openChat(client, studio, one!, take), key, by.coder, rest);
    take((await studio("edit", { id, change: { do: "filed", key, task: filed } })).one);
  } catch (error) {
    // Refused, not out of reach: trying the same again won't help.
    if (error instanceof Refused) take((await studio("giveUp", { id, key, why: error.message })).one);
    throw error;
  }
}

/** Hear how the designer's turn `requestId` on a build went: `failed` is told why no task came of it. */
async function hearBuild(client: Client, requestId: string, build: Build, failed: (why: string) => void): Promise<void> {
  const done = await client.flow(await flowOf(client, DESIGNER)).request(requestId).result();
  if (done.status !== "completed" && done.status !== "failed") return; // It asked the user something, or was stopped.
  if (taskOf(await inboxNow(client), undefined, build.id, build.at) !== undefined) return;
  failed(done.status === "failed" ? `UX Studio couldn't take it on. ${done.error?.message ?? ""}`.trim() : "UX Studio answered without starting it. The conversation beside this says why.");
}

export interface Held {
  readonly one: Brainstorm;
  readonly problem: string | undefined;
  readonly dismiss: () => void;
  /** What this window is doing with it: a word, one thing at a time. */
  readonly busy: string | undefined;
  /** UX Studio's reply to the build asked for last, as it comes: the page sent that message, not the conversation's box. */
  readonly reply: Response | undefined;
  readonly choose: (idea: string, on: boolean) => void;
  readonly rename: (title: string) => Promise<boolean>;
  readonly archive: (on: boolean) => Promise<boolean>;
  readonly addPictures: (source: Source) => Promise<boolean>;
  /** Send the designer a message in the brainstorm's conversation, with its files. The brainstorm keeps those `given`. Throws what went wrong. Answers the reply as it comes. */
  readonly say: (text: string, files: readonly FileContent[], given: readonly File[]) => Promise<Response>;
  readonly askForSet: (by: { note: string; from: string | null; coder: string }) => Promise<boolean>;
  readonly stopSet: (round: Round, task: Task | undefined) => Promise<boolean>;
  readonly build: (by: { ideas: readonly string[]; note: string; coder: string }) => Promise<boolean>;
  readonly stopBuild: (task: Task) => Promise<boolean>;
  /** Hand a build over again, as it was. */
  readonly restartBuild: (build: Build, task: Task | undefined) => Promise<boolean>;
}

/** Workstation's own way to its teammates: it opens a closed conversation again, and stops what was sent before the press. */
export function useWorkforce(): WorkforceClient {
  const client = useClient();
  return useMemo(() => createWorkforceClient(client), [client]);
}

/** As many pictures as `give` takes at once. A message can have more. */
const A_GIVE = 4;
/** One brainstorm, live, and what can be done to it. */
export function useBrainstorm(id: string): { readonly held: Held | undefined; readonly gone: boolean; readonly failed: string | undefined; readonly refresh: () => void } {
  const client = useClient();
  const studio = useStudio();
  const { value, answered: fresh, failed, refresh } = useLive<{ one: Brainstorm | null }>(FLOW, "one", { id });
  const [answered, setAnswered] = useState<Brainstorm>();
  /** Ideas ticked here whose answer isn't back. */
  const [ticks, setTicks] = useState<readonly Change[]>([]);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const workforce = useWorkforce();
  const [reply, setReply] = useState<Response>();
  /** Pictures from the conversation that the brainstorm has. */
  const given = useRef(new WeakSet<File>());
  const read = value?.one ?? undefined;
  // The newer of the last read and the last answer: a read that began before a change can land after it.
  // An answer kept from before doesn't say so: the sample comes back under the same id.
  const gone = fresh && value !== undefined && value.one === null;
  const known = gone ? undefined : answered !== undefined && (read === undefined || answered.rev > read.rev) ? answered : read;
  // Drawn at once, over whatever the server says meanwhile of something else.
  const one = useMemo(() => known && ticks.reduce(apply, known), [known, ticks]);
  const shown = useRef(one);
  shown.current = one;

  const take = useCallback((next: Brainstorm | undefined) => {
    if (next !== undefined) setAnswered((now) => (now === undefined || next.rev >= now.rev ? next : now));
  }, []);
  const edit = useCallback(async (change: Record<string, unknown>) => take((await studio("edit", { id, change })).one), [id, studio, take]);
  const failedWith = useCallback(
    (error: unknown) => {
      setProblem(errorText(error));
      refresh();
    },
    [refresh],
  );
  const during = useCallback(
    async (what: string, work: () => Promise<unknown>): Promise<boolean> => {
      setProblem(undefined);
      setBusy(what);
      try {
        await work();
        return true;
      } catch (error) {
        failedWith(error);
        return false;
      } finally {
        setBusy(undefined);
      }
    },
    [failedWith],
  );

  /** Send the designer a message in the brainstorm's conversation, which it opens when there is none. Answers the reply as it comes. */
  const post = async (one: Brainstorm, text: string, files: readonly FileContent[] = []): Promise<Response> => {
    const send = (session: string) => workforce.send(session, text, { stream: true, attachments: files });
    const open = async () => send(await openChat(client, studio, one, take));
    if (one.chat === null) return open();
    return send(one.chat).catch((error: unknown) => {
      if (!(error instanceof ClientHttpError) || error.status !== 404) throw error;
      return open(); // The user deleted the conversation.
    });
  };
  /** Ask the designer for a build, in that conversation: it files the task there and looks after it. */
  const handOver = async (one: Brainstorm, id: string) => {
    const build = one.builds.find((each) => each.id === id)!;
    const failed = (why: string) => edit({ do: "buildFailed", id, was: build.at, why: why.slice(0, 600) });
    try {
      const answer = await post(one, buildMessage(one.id, build, coderName(build.coder, undefined)));
      setReply(answer);
      // Out of reach: the page goes by the clock.
      void hearBuild(client, answer.headers.get("x-request-id")!, build, (why) => void failed(why).catch(() => undefined)).catch(() => undefined);
    } catch (error) {
      await failed(errorText(error)).catch(() => undefined);
      throw error;
    }
  };

  // A set is new until its brainstorm was open on it.
  const ended = one?.rounds.filter((round) => round.endedAt !== null).length ?? 0;
  const seen = one?.seen ?? 0;
  useEffect(() => {
    if (ended > seen) void edit({ do: "seen", rounds: ended }).catch(() => undefined);
  }, [ended, seen, edit]);

  const held = one && {
    one,
    problem,
    dismiss: () => setProblem(undefined),
    busy,
    reply,
    choose: (idea: string, on: boolean) => {
      const change: Change = { do: "choose", idea, on };
      setProblem(undefined);
      setTicks((now) => [...now, change]);
      void edit(change)
        .catch(failedWith)
        .finally(() => setTicks((now) => now.filter((tick) => tick !== change)));
    },
    rename: (title: string) =>
      during("rename", async () => {
        await edit({ do: "rename", title });
        if (one.chat !== null) await client.sessions.updateMetadata(one.chat, { title: shown.current!.title }).catch(() => undefined);
      }),
    archive: (on: boolean) => during("archive", () => edit({ do: "archive", on })),
    say: async (text: string, files: readonly FileContent[], from: readonly File[]) => {
      // Before the message: the designer is told of them as its turn begins. A second try sends the message alone.
      const fresh = from.filter((file) => !given.current.has(file));
      for (let at = 0; at < fresh.length; at += A_GIVE) {
        const some = fresh.slice(at, at + A_GIVE);
        take((await studio("give", { id, source: { from: "images", images: await Promise.all(some.map((file) => readImage(file))) } })).one);
        for (const file of some) given.current.add(file);
      }
      return post(one, text, files);
    },
    addPictures: (source: Source) => during("pictures", async () => take((await studio("addPictures", { id, source })).one)),
    askForSet: (by: { note: string; from: string | null; coder: string }) => during("set", () => askForSet(client, studio, id, by, take)),
    stopSet: (round: Round, task: Task | undefined) =>
      during("stop", async () => {
        if (task !== undefined && !ENDED.includes(task.status) && !dead(task)) await stop(client, task);
        take((await studio("giveUp", { id, key: round.key, why: "You stopped it." })).one);
      }),
    build: (by: { ideas: readonly string[]; note: string; coder: string }) =>
      during("build", async () => {
        const { one: next, build } = await studio<{ build: string }>("build", { id, ...by });
        take(next);
        await handOver(next!, build);
      }),
    stopBuild: (task: Task) => during("stop", () => stop(client, task)),
    restartBuild: (build: Build, task: Task | undefined) =>
      during("build", async () => {
        if (task !== undefined && !ENDED.includes(task.status) && !dead(task)) await stop(client, task);
        const { one: next } = await studio("edit", { id, change: { do: "buildAgain", id: build.id, was: build.at } });
        take(next);
        await handOver(next!, build.id);
      }),
  };
  return { held, gone, failed, refresh };
}

/** How long after its task ended a set's pictures may still be on their way. */
const PICTURES_MS = 120_000;
/** A coding agent starts at once. One that hasn't after this long won't. */
const START_MS = 10 * 60_000;
/** The designer files a build within its turn. One it hasn't filed after this long won't come. */
const FILED_MS = 5 * 60_000;
const stuck = (task: Task, now: number): boolean => dead(task) || (task.status === "queued" && !task.waits && now - (task.changedAt ?? now) > START_MS);
export type RoundState = "starting" | "lost" | "stuck" | "waiting" | "working" | "asks" | "pictures" | "missing";
/** Where a set that is being drawn stands. */
export function roundState(round: Round, task: Task | undefined, loaded: boolean, busy: boolean, now: number): RoundState {
  if (task === undefined) return !loaded || busy || now - round.at < 15_000 ? "starting" : "lost";
  if (ENDED.includes(task.status)) return now - (task.endedAt ?? now) < PICTURES_MS ? "pictures" : "missing";
  if (stuck(task, now)) return "stuck";
  if (task.waits || task.status === "waiting") return "asks";
  return task.status === "queued" ? "waiting" : "working";
}
export type BuildState = "starting" | "failed" | "stuck" | "waiting" | "working" | "asks" | "done" | "stopped";
export function buildState(build: Build, task: Task | undefined, loaded: boolean, now: number): BuildState {
  if (task === undefined) return build.failed !== null || (loaded && now - build.at > FILED_MS) ? "failed" : "starting";
  if (task.status === "done") return "done";
  if (task.status === "cancelled") return "stopped";
  if (task.status === "failed") return "failed";
  if (stuck(task, now)) return "stuck";
  if (task.waits || task.status === "waiting") return "asks";
  return task.status === "queued" ? "waiting" : "working";
}

/** Where a build stands, with its task. */
export interface Standing {
  readonly build: Build;
  readonly task: Task | undefined;
  readonly state: BuildState;
}
/** Its ideas can be chosen again: nothing is being built of them, and nothing was. */
export const over = ({ state }: Standing): boolean => state === "failed" || state === "stopped" || state === "stuck";
/** Where each build of a brainstorm stands, newest first. */
export function useBuilds({ one, busy }: Held): readonly Standing[] {
  const taskOf = useTasks();
  const asking = useAsking();
  const now = useNow(one.builds.length > 0, 5_000);
  return [...one.builds].reverse().map((build, at) => {
    const task = taskOf?.(build.id, build.at);
    // The designer can ask something before it files the newest one. It waits for as long as the user does.
    const asks = at === 0 && task === undefined && build.failed === null && asking.has(one.id);
    return { build, task, state: asks ? "asks" : buildState(build, task, taskOf !== undefined, now) };
  });
}
/** The build an idea was last handed over in. All the ideas of a build are one task, so they stand where it does. */
export const buildOf = (builds: readonly Standing[], idea: string): Standing | undefined => builds.find(({ build }) => build.ideas.includes(idea));

/** The clock, for screens that count. Runs only while `on`. */
export function useNow(on: boolean, every = 1_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [on, every]);
  return now;
}

/** The idea last opened, so its brainstorm comes back where the user left it. */
export const left: { idea?: string } = {};

const pictures = new Map<string, Promise<string | null>>();
/** One picture as a data address: `undefined` while it loads, `null` when there is none. A picture never changes, so it is read once. */
export function usePicture(brainstorm: string, of: string | null): string | null | undefined {
  const client = useClient();
  const [got, setGot] = useState<{ of: string; data: string | null }>();
  const key = `${client.userId} ${brainstorm} ${of}`;
  useEffect(() => {
    if (of === null) return;
    let over = false;
    let reading = pictures.get(key);
    if (reading === undefined) {
      reading = client.view(viewRef(FLOW, "image"), { id: brainstorm, of } as never).then((read) => (read.value as { data: string | null }).data);
      pictures.set(key, reading);
      reading.catch(() => pictures.delete(key));
      // Enough for one brainstorm and the list. The oldest go first.
      if (pictures.size > 60) pictures.delete(pictures.keys().next().value!);
    }
    reading.then((data) => !over && setGot({ of: key, data })).catch(() => !over && setGot({ of: key, data: null }));
    return () => {
      over = true;
    };
  }, [client, brainstorm, of, key]);
  return of === null ? null : got?.of === key ? got.data : undefined;
}

/** `value`, kept in this browser under `key`, so half-written words outlive the page. */
export function useKept(key: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? "");
  return [
    value,
    (next) => {
      setValue(next);
      if (next === "") localStorage.removeItem(key);
      else localStorage.setItem(key, next);
    },
  ];
}
