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

/** Put the story to its desk's teammate, in the conversation the two have about this story. */
async function send(client: Client, story: Story, desk: Desk, reminder: boolean): Promise<{ flow: string; requestId: string }> {
  const { worker, who } = DESK[desk];
  const roster = (await client.view(viewRef("workforce-roster", "roster"))).value as Listed[];
  const found = roster.find((one) => one.id === worker && !one.standard) ?? roster.find((one) => one.id === worker);
  if (found === undefined) throw new Error(`${who} isn't on your team any more.`);
  const sessionId = `${story.id}-${desk}`;
  // When it has had this story before, it goes on in the same conversation and remembers it.
  const known = (await client.view(viewRef("workforce-roster", "workerSessions"), { worker } as never)).value as { id: string }[];
  if (!known.some((one) => one.id === sessionId))
    await client
      .flow(found.flow)
      .createSession({ sessionId, title: `The Newsroom: ${titleOf(story)}`, state: { workerId: worker } })
      .catch((error: { status?: number }) => {
        if (error.status !== 409) throw error; // 409: it is there after all.
      });
  const sent = await client.flow(found.flow).send("respond", { message: assignment(story, reminder) }, { sessionId });
  return { flow: found.flow, requestId: sent.id };
}

/** Stop a turn that is still going. */
async function stopTurn(client: Client, flow: string, requestId: string): Promise<void> {
  const turn = client.flow(flow).request(requestId);
  if ((await turn.status()).status === "in_progress") await turn.abort();
}

export function useDriver({ newsroom, edit }: Stories): void {
  const client = usePageClient();
  /** What this window is doing, one entry for each start and each turn it watches. */
  const doing = useRef(new Set<string>());
  /** The turns it saw start, and the story each is for, so one can be stopped when its story is gone. */
  const turns = useRef(new Map<string, { flow: string; id: string }>());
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
      if ((await edit({ do: "take", id, landing, after })) !== undefined) return;
      try {
        const { flow, requestId } = await send(client, story, desk, after !== null);
        // Turned down when the story was removed, or moved on, while this was on its way.
        if ((await edit({ do: "sent", id, landing, flow, requestId })) !== undefined) await stopTurn(client, flow, requestId);
      } catch (error) {
        await edit({ do: "stall", id, landing, after: null, why: errorText(error) });
      }
    };
    const stop = (flow: string, requestId: string) =>
      once(`${requestId} stop`, async () => {
        if (stopped.current.has(requestId)) return;
        await stopTurn(client, flow, requestId);
        stopped.current.add(requestId);
        turns.current.delete(requestId);
      });
    for (const [requestId, { flow, id }] of turns.current) if (newsroom?.stories.some((one) => one.id === id) === false) stop(flow, requestId);
    for (const story of newsroom?.stories ?? []) {
      const { id, landing, run, place } = story;
      if (story.halt === null && run?.sent) turns.current.set(run.sent.requestId, { flow: run.sent.flow, id });
      // Seen here and not on the button: the turn may have been sent after it was pressed.
      if (story.halt?.by === "you" && run?.sent) stop(run.sent.flow, run.sent.requestId);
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
