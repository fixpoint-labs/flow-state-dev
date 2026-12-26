/**
 * Starts the next teammate when a story lands on its desk, and notices when one ends its turn with
 * the story still there. The sidebar row runs it, in every open Teammates window: the rules let only
 * one of them take each start, and any of them can watch it.
 */
import { useEffect, useRef, useState } from "react";
import { type Client, viewRef } from "@flow-state-dev/client";
import { errorText, usePageClient } from "./shared/page";
import type { Stories } from "./api";
import { assignment, DESK, type Desk, inPlay, MOST, PATIENCE, type Story, titleOf } from "./rules";

type Listed = { id: string; flow: string; standard: boolean };

/** A turn's own id, known before it is sent. So any window can tell whether a start got through, and stop it. */
const turnId = (story: Story, tries: number) => `${story.id}-${story.landing}-${tries}`;
const sessionOf = (story: Story, desk: Desk) => `${story.id}-${desk}`;

/** The teammate at a desk, as the roster lists it now. */
async function atDesk(client: Client, desk: Desk): Promise<Listed> {
  const { worker, who } = DESK[desk];
  const roster = (await client.view(viewRef("workforce-roster", "roster"))).value as Listed[];
  const found = roster.find((one) => one.id === worker && !one.standard) ?? roster.find((one) => one.id === worker);
  if (found === undefined) throw new Error(`${who} isn't on your team any more.`);
  return found;
}

/** Make sure the desk's conversation about this story is there. When it has had the story before, it goes on in the same one and remembers it. */
async function openConversation(client: Client, story: Story, desk: Desk): Promise<string> {
  const { flow, id: worker } = await atDesk(client, desk);
  const sessionId = sessionOf(story, desk);
  const known = (await client.view(viewRef("workforce-roster", "workerSessions"), { worker } as never)).value as { id: string }[];
  if (!known.some((one) => one.id === sessionId))
    await client
      .flow(flow)
      .createSession({ sessionId, title: `The Newsroom: ${titleOf(story)}`, state: { workerId: worker } })
      .catch((error: { status?: number }) => {
        if (error.status !== 409) throw error; // 409: it is there after all.
      });
  return flow;
}

/** Stop a turn that is still going. */
async function stopTurn(client: Client, flow: string, requestId: string): Promise<void> {
  const turn = client.flow(flow).request(requestId);
  if ((await turn.status()).status === "in_progress") await turn.abort();
}

/**
 * Put the story to its desk's teammate, as the turn `tries` names. A window that closed may have sent
 * it already, and sending an id again would run it again, so look first.
 */
async function send(client: Client, flow: string, story: Story, desk: Desk, tries: number): Promise<string> {
  const requestId = turnId(story, tries);
  const sessionId = sessionOf(story, desk);
  const before = await client.sessions.requests(sessionId);
  if (before.some((one) => one.id === requestId)) return requestId;
  // Stopped and carried on at the same desk: its last turn may still be going, if nobody saw the stop.
  for (const one of before) if (one.status === "in_progress" && one.id.startsWith(`${story.id}-`)) await stopTurn(client, flow, one.id);
  return (await client.flow(flow).send("respond", { message: assignment(story, tries > 1) }, { sessionId, requestId })).id;
}

/**
 * Keep every story moving: start the desk it lands on, watch that turn end, remind the teammate once,
 * and stop the turn of a story the user stopped or removed.
 */
export function useDriver({ newsroom, edit }: Stories): void {
  const client = usePageClient();
  /** What this window is doing, one entry for each start and each turn it watches. */
  const doing = useRef(new Set<string>());
  /** The turns it saw start, and the story each is for, so one can be stopped when its story is gone. */
  const turns = useRef(new Map<string, { flow: string | undefined; id: string; desk: Desk }>());
  const stopped = useRef(new Set<string>());
  const [tick, setTick] = useState(0);
  const active = newsroom?.stories.some((one) => inPlay(one) && one.halt === null) === true;
  // A start another window dropped, and a read that failed, both need a second look with nothing new to read.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setTick((now) => now + 1), 5_000);
    return () => clearInterval(timer);
  }, [active]);

  useEffect(() => {
    const once = (key: string, work: () => Promise<void>) => {
      if (doing.current.has(key)) return;
      doing.current.add(key);
      // A failure here is a read or a save that didn't get through. The next tick tries again.
      void work()
        .catch(() => undefined)
        .finally(() => doing.current.delete(key));
    };
    const start = async (story: Story, desk: Desk, after: string | null) => {
      const { id, landing } = story;
      const tries = after === null ? (story.run?.tries ?? 1) : (story.run?.tries ?? 0) + 1;
      // The slow part comes before the claim, so little is left to do while it holds.
      const flow = await openConversation(client, story, desk).catch((error: unknown) => new Error(errorText(error)));
      const from = Date.now();
      if ((await edit({ do: "take", id, landing, after })) !== undefined) return;
      try {
        if (flow instanceof Error) throw flow;
        // The answer took so long that another window may have claimed it since.
        if (Date.now() - from > PATIENCE) return;
        const requestId = await send(client, flow, story, desk, tries);
        // Turned down when the story was removed, or moved on, while this was on its way.
        if ((await edit({ do: "sent", id, landing, flow, requestId })) !== undefined) await stopTurn(client, flow, requestId);
      } catch (error) {
        await edit({ do: "stall", id, landing, after: null, why: errorText(error) });
      }
    };
    const stop = (requestId: string, desk: Desk, sentTo: string | undefined) =>
      once(`${requestId} stop`, async () => {
        if (stopped.current.has(requestId)) return;
        const flow = sentTo ?? (await atDesk(client, desk)).flow;
        await stopTurn(client, flow, requestId).catch((error: { status?: number }) => {
          if (error.status !== 404 || sentTo !== undefined) throw error;
        });
        turns.current.delete(requestId);
        // One nobody has said was sent may still be on its way. The story says so when it is, and this looks again.
        if (sentTo !== undefined) stopped.current.add(requestId);
      });
    for (const [requestId, { flow, id, desk }] of turns.current) if (newsroom?.stories.some((one) => one.id === id) === false) stop(requestId, desk, flow);
    for (const story of newsroom?.stories ?? []) {
      const { id, landing, run, place } = story;
      if (run !== null && place !== "done") {
        const requestId = run.sent?.requestId ?? turnId(story, run.tries);
        if (story.halt === null) turns.current.set(requestId, { flow: run.sent?.flow, id, desk: place });
        // Seen here and not on the button: the turn may have been sent after it was pressed.
        else if (story.halt.by === "you") stop(requestId, place, run.sent?.flow);
      }
      if (place === "done" || story.halt !== null) continue;
      if (run === null || run.sent === null) {
        if (run === null || Date.now() - run.at > PATIENCE) once(`${id} ${landing} start`, () => start(story, place, null));
        continue;
      }
      const { flow, requestId } = run.sent;
      once(requestId, async () => {
        const done = await client.flow(flow).request(requestId).result({ pollMs: 1_000 });
        const stall = (why: string) => edit({ do: "stall", id, landing, after: requestId, why });
        // The rules turn all of these down when the story has left the desk, which is how a good turn ends.
        if (done.status === "failed") await stall(done.error?.message ?? "Something went wrong.");
        else if (done.status === "aborted") await stall("It was stopped.");
        else if (done.status === "suspended") await stall("It is waiting for you in its conversation.");
        else if (run.tries < MOST.tries) await start(story, place, requestId);
        else await stall(typeof done.output === "string" && done.output.trim() !== "" ? `It said: ${done.output.trim()}` : "It ended without handing the story on.");
      });
    }
  }, [client, edit, newsroom, tick]);
}
