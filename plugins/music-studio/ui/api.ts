/** Music Studio's data as its screens read and change it, its sound files, and the message to Producer. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FileContent } from "@flow-state-dev/core/items";
import { type Client, ClientHttpError, viewRef } from "@flow-state-dev/client";
import { useClient } from "@flow-state-dev/react";
import { createWorkforceClient, type WorkforceClient } from "@flow-state-dev/workforce/browser";
import { errorText, newId, useLive, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { aboutIn, apply, type Change, type Line, type ModelId, type Plan, Refused, type Song, STALE } from "./rules";
import type { Sung } from "./sung";

export const FLOW = "music-studio";
export const PRODUCER = "music-studio.producer";

export const useList = () => useLive<{ songs: readonly Line[] }>(FLOW, "list");
type Asked = { readonly items: readonly { readonly task: unknown; readonly holds: readonly { readonly detail?: { readonly sessionId: string | null } }[] }[] };
/** The songs in whose conversation Producer waits for the user's answer. Workstation counts them on the tab. */
export function useAsking(): ReadonlySet<string> {
  const { value } = useLive<Asked>("workforce-roster", "inbox");
  return useMemo(() => new Set((value?.items ?? []).flatMap(({ task, holds }) => (task === null ? (aboutIn(holds[0]?.detail?.sessionId ?? "") ?? []) : []))), [value]);
}
/** The music models whose key is there. `undefined` until it was read. */
export const useModels = (): readonly string[] | undefined => useLive<{ ready: readonly string[] }>(FLOW, "models", {}, { every: 30_000 }).value?.ready;

/** How long the user leaves the plan alone before it is sketched. */
const SETTLES_MS = 2_500;

type Answer = { readonly one?: Song; readonly refused?: string };
/** Run one of the plugin's actions. What it refuses is thrown, in its words. */
export function useStudio() {
  const run = useRun(FLOW);
  return useCallback(
    async (action: string, input: Record<string, unknown> = {}): Promise<Answer> => {
      const answer = await run<Answer>(action, input);
      if (answer.refused !== undefined) throw new Refused(answer.refused);
      return answer;
    },
    [run],
  );
}

/** Songs begun here with words for Producer that weren't sent yet: the song's page sends them, and so gets the answer as it is written. */
export const toSay = new Map<string, string>();

/** Open the song's own conversation with Producer, unless it is there. It is an ordinary one of Workstation's, so it goes on when the page closes, and the user may delete it. */
async function openChat(client: Client, studio: ReturnType<typeof useStudio>, one: Song, take: (next: Song | undefined) => void): Promise<string> {
  const next = (await studio("talk", { id: one.id })).one!;
  const sessionId = next.chat!;
  const team = (await client.view(viewRef("workforce-roster", "roster"))).value as { id: string; flow: string }[];
  const producer = team.find((each) => each.id === PRODUCER);
  if (producer === undefined) throw new Refused("Producer isn't on your team any more.");
  try {
    await client.flow(producer.flow).createSession({ sessionId, state: { workerId: PRODUCER } });
    await client.sessions.updateMetadata(sessionId, { title: one.title }).catch(() => undefined);
  } catch (error) {
    if ((error as { status?: number }).status !== 409) throw error; // 409: it is there.
  }
  take(next);
  return sessionId;
}

export interface Held {
  readonly one: Song;
  readonly problem: string | undefined;
  readonly dismiss: () => void;
  readonly rename: (title: string) => void;
  /** Change the plan. Throws why it isn't taken. `by` may run again over a newer plan, when Producer wrote one meanwhile. */
  readonly rewrite: (by: (plan: Plan) => Plan) => Promise<void>;
  readonly undo: () => void;
  /** Throws when it was refused, which `problem` says too. */
  readonly make: (take: { model: ModelId; part: string | null; follows: boolean; price: number }) => Promise<void>;
  readonly stop: (take: string) => void;
  /** Delete the song. Throws what went wrong. */
  readonly remove: () => Promise<void>;
  readonly change: (change: Extract<Change, { do: "heard" | "best" | "drop" }>) => void;
  /** Send Producer a message in the song's conversation. Throws what went wrong. Answers the reply as it comes. */
  readonly say: (text: string, files?: readonly FileContent[]) => Promise<Response>;
}

/** Workstation's own way to its teammates: it opens a closed conversation again, and stops what was sent before the press. */
function useWorkforce(): WorkforceClient {
  const client = useClient();
  return useMemo(() => createWorkforceClient(client), [client]);
}

/** One song, live, and what can be done to it. */
export function useSong(id: string): { readonly held: Held | undefined; readonly gone: boolean; readonly failed: string | undefined; readonly refresh: () => void } {
  const client = useClient();
  const studio = useStudio();
  const workforce = useWorkforce();
  const { value, failed, refresh } = useLive<{ one: Song | null }>(FLOW, "one", { id });
  const [answered, setAnswered] = useState<Song>();
  const [problem, setProblem] = useState<string>();
  /** Its conversation has a name already, but isn't there yet. */
  const [opening, setOpening] = useState(false);
  const read = value?.one ?? undefined;
  const gone = value !== undefined && value.one === null;
  // The newer of the last read and the last answer: a read that began before a change can land after it.
  const one = gone ? undefined : answered !== undefined && (read === undefined || answered.rev > read.rev) ? answered : read;
  const shown = useRef(one);
  shown.current = one;
  const writing = useRef<Promise<unknown>>(Promise.resolve());
  const settling = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sketching = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => () => clearTimeout(settling.current), []);

  const take = useCallback((next: Song | undefined) => {
    if (next === undefined) return;
    if (shown.current === undefined || next.rev >= shown.current.rev) shown.current = next;
    setAnswered((now) => (now === undefined || next.rev >= now.rev ? next : now));
  }, []);
  const wrong = (error: unknown) => {
    setProblem(errorText(error));
    refresh();
  };
  const edit = async (change: Change) => take((await studio("edit", { id, change })).one);
  /** After a change by hand: once the user stops for a moment, sketch what the plan is then. One after the other, so each takes the place of the one before. */
  const sketchSoon = () => {
    clearTimeout(settling.current);
    settling.current = setTimeout(() => {
      sketching.current = sketching.current.then(() => {
        setTimeout(refresh, 250);
        return studio("sketch", { id }).then(({ one }) => take(one), wrong);
      });
    }, SETTLES_MS);
  };
  const during = (work: Promise<unknown>) => {
    setProblem(undefined);
    work.catch(wrong);
  };

  const held: Held | undefined = one && {
    one: opening ? { ...one, chat: null } : one,
    problem,
    dismiss: () => setProblem(undefined),
    rename: (title) => {
      const name = edit({ do: "rename", title }).then(() => (one.chat === null ? undefined : client.sessions.updateMetadata(one.chat, { title: shown.current!.title }).catch(() => undefined)));
      during(name);
    },
    rewrite: (by) => {
      // One after the other, each over what the one before it left.
      const work = writing.current.then(async () => {
        const write = () => edit({ do: "plan", plan: by(shown.current!.plan!), edition: shown.current!.edition });
        await write().catch(async (error: unknown) => {
          if (!(error instanceof Refused) || error.message !== STALE) throw error;
          take(((await client.view(viewRef(FLOW, "one"), { id } as never)).value as { one: Song | null }).one ?? undefined);
          await write();
        });
      });
      writing.current = work.then(sketchSoon, () => undefined);
      return work;
    },
    undo: () => during(edit({ do: "undo", edition: one.edition }).then(sketchSoon)),
    make: (what) => {
      // The answer comes when the take does. Until then the song, read again, shows that it is being made.
      const work = studio("make", { id, ...what }).then(({ one }) => take(one));
      during(work);
      setTimeout(refresh, 250);
      return work;
    },
    stop: (take) => during(studio("stop", { id, take })),
    remove: async () => {
      await studio("remove", { id });
      // A question left open there would be counted for good, with no song to answer it in.
      const { chat } = one;
      if (chat === null) return;
      const stop = async () => {
        await workforce.stopTurns(chat);
        const open = await client.sessions.requests(chat, { status: "suspended" });
        await Promise.allSettled(open.map((turn) => workforce.stopRun(chat, turn.id)));
      };
      await stop().catch(() => undefined);
    },
    change: (change) => {
      // Drawn at once. If the server doesn't take it, what it has is drawn again.
      setAnswered((shown.current = apply(shown.current!, change)));
      during(
        edit(change).catch((error: unknown) => {
          setAnswered(undefined);
          throw error;
        }),
      );
    },
    say: async (text, attachments = []) => {
      const send = (session: string) => workforce.send(session, text, { stream: true, attachments });
      const open = async () => {
        setOpening(true);
        const session = await openChat(client, studio, one, take).finally(() => setOpening(false));
        return send(session);
      };
      if (one.chat === null) return open();
      return send(one.chat).catch((error: unknown) => {
        if (!(error instanceof ClientHttpError) || error.status !== 404) throw error;
        return open(); // The user deleted the conversation.
      });
    },
  };
  return { held, gone, failed, refresh };
}

/** One of a take's files. A file is read in a session of the plugin's own, gone right after. */
async function readFile(client: Client, name: string): Promise<Blob> {
  const sessionId = newId("music-studio-file");
  await client.flow(FLOW).createSession({ sessionId });
  try {
    return await client.resources.getCollectionResourceFile(sessionId, "musicStudioSound", name);
  } finally {
    void client.sessions.delete(sessionId).catch(() => undefined);
  }
}
export interface Sound {
  readonly url: string;
  /** How loud it is along its length, each from 0 to 1. Empty where the browser can't read it. */
  readonly peaks: readonly number[];
  /** When each word is sung. Empty when its maker didn't say. */
  readonly words: readonly Sung[];
}
const PEAKS = 240;
async function peaksOf(file: Blob): Promise<readonly number[]> {
  // At a low rate: enough to draw, and a long song stays small in memory.
  const samples = (await new OfflineAudioContext(1, 1, 8_000).decodeAudioData(await file.arrayBuffer())).getChannelData(0);
  const size = samples.length / PEAKS;
  const loud = Array.from({ length: PEAKS }, (_, at) => {
    let sum = 0;
    const from = Math.floor(at * size);
    const to = Math.floor((at + 1) * size);
    for (let i = from; i < to; i += 1) sum += samples[i]! ** 2;
    return Math.sqrt(sum / Math.max(1, to - from));
  });
  const most = Math.max(...loud, 1e-6);
  return loud.map((one) => one / most);
}
const sounds = new Map<string, Promise<Sound>>();
/** The sound of take `id`: `undefined` while it loads, or `"lost"`. A take's sound never changes, so it is read once. */
export function useSound(id: string | undefined, timed: boolean): Sound | "lost" | undefined {
  const client = useClient();
  const [got, setGot] = useState<{ id: string; sound: Sound | "lost" }>();
  useEffect(() => {
    if (id === undefined) return;
    let over = false;
    const key = `${client.userId} ${id}`;
    let reading = sounds.get(key);
    if (reading === undefined) {
      reading = (async () => {
        const [file, words] = await Promise.all([
          readFile(client, `${id}.audio`),
          timed ? readFile(client, `${id}.words`).then(async (file) => JSON.parse(await file.text()) as Sung[]).catch(() => []) : [],
        ]);
        return { url: URL.createObjectURL(file), peaks: await peaksOf(file).catch(() => []), words };
      })();
      sounds.set(key, reading);
      reading.catch(() => sounds.delete(key));
      // Enough to go back and forth between the takes of a song. The one heard longest ago goes first.
      if (sounds.size > 12) {
        const [oldest, sound] = sounds.entries().next().value!;
        sounds.delete(oldest);
        void (sound as Promise<Sound>).then(({ url }) => URL.revokeObjectURL(url)).catch(() => undefined);
      }
    } else {
      sounds.delete(key);
      sounds.set(key, reading);
    }
    reading.then((sound) => !over && setGot({ id, sound })).catch(() => !over && setGot({ id, sound: "lost" }));
    return () => {
      over = true;
    };
  }, [client, id, timed]);
  return got?.id === id ? got?.sound : undefined;
}

/** The clock, for screens that count. Runs only while `on`. */
export function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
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
