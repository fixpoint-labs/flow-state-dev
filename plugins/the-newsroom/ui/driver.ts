/**
 * Starts the next teammate when a story lands on its desk, and notices when one ends its turn with
 * the story still there. Runs in every open Teammates window: the rules let only one of them take
 * each start, and any of them can watch it.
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

export function useDriver({ newsroom, edit }: Stories): void {
  const client = usePageClient();
  /** What this window is doing, one entry for each start and each turn it watches. */
  const doing = useRef(new Set<string>());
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
        await edit({ do: "sent", id, landing, flow, requestId });
      } catch (error) {
        await edit({ do: "stall", id, landing, after: null, why: errorText(error) });
      }
    };
    for (const story of newsroom?.stories ?? []) {
      const { id, landing, run, place } = story;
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

/** Stop the turn a story's desk is in, if there is one. */
export async function stopTurn(client: Client, story: Story): Promise<void> {
  const sent = story.run?.sent;
  if (sent) await client.flow(sent.flow).request(sent.requestId).abort().catch(() => undefined); // Already over.
}
