/** Reads what the team is doing, while something plays or draws it, and hands it to the player. Lives in the sidebar row, which stays on the page. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { viewRef } from "@flow-state-dev/client";
import { useClient } from "@flow-state-dev/react";
import { useLive } from "@flow-state-dev/workstation/plugin-ui";
import { player, type Heard } from "./player";
import { readWork, type Inbox, type Talk, type Teammate, type Voice } from "./work";

const TEAM = "workforce-roster";
/** Workstation restarting is no news; longer than this is. */
const LOST_MS = 5_000;
/** How often what is only a matter of time, an old failure, is looked at again. */
const AGAIN_MS = 300_000;

export const usePlayer = (): Heard => useSyncExternalStore(player().watch, player().get);

export function Feed() {
  const { wanted } = usePlayer();
  useEffect(() => player().feed(), []);
  return wanted ? <Reading /> : null;
}

/** One teammate's conversations that a reply is being written in, one the user closed too: its work is as real. */
function Talks({ worker, onTalks }: { worker: string; onTalks: (worker: string, talks: readonly Talk[] | undefined) => void }) {
  const { value } = useLive<Talk[]>(TEAM, "workerSessions", useMemo(() => ({ worker }), [worker]));
  useEffect(() => {
    if (value !== undefined) onTalks(worker, value.filter((talk) => talk.running));
  }, [worker, value, onTalks]);
  useEffect(() => () => onTalks(worker, undefined), [worker, onTalks]);
  return null;
}

const ALL = { done: true };
function Reading() {
  const { leftOut, sample } = usePlayer();
  const client = useClient();
  const inbox = useLive<Inbox>(TEAM, "inbox", ALL);
  const team = useLive<Teammate[]>(TEAM, "roster");
  const [talks, setTalks] = useState<Readonly<Record<string, readonly Talk[]>>>({});
  const onTalks = useCallback((worker: string, next: readonly Talk[] | undefined) => {
    setTalks((before) => {
      const { [worker]: _old, ...rest } = before;
      return next === undefined ? rest : { ...rest, [worker]: next };
    });
  }, []);
  const [later, setLater] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setLater((before) => before + 1), AGAIN_MS);
    return () => clearInterval(timer);
  }, []);
  const ids = useMemo(() => [...new Set((team.value ?? []).map((one) => one.id))], [team.value]);

  // How a conversation's last turn ended decides whether it chimes. Unknown: no sound.
  const settle = useRef((_voice: Voice) => {});
  settle.current = (voice) => {
    const sessionId = voice.id.startsWith("talk ") ? voice.id.slice(5) : undefined;
    if (sessionId === undefined) return;
    void client.view(viewRef(TEAM, "sessionTurns"), { sessionId } as never).then(
      (read) => {
        const last = (read.value as { status: string }[]).at(-1);
        if (last?.status === "completed" || last?.status === "in_progress") player().ended(voice, last.status === "completed");
      },
      () => undefined,
    );
  };
  const { value: read } = inbox;
  const { value: members } = team;
  // Every teammate's conversations answered once, so nobody already at work seems to start.
  const ready = read !== undefined && members !== undefined && ids.every((id) => talks[id] !== undefined);
  useEffect(() => {
    if (!ready || inbox.failed !== undefined) return;
    for (const voice of player().read(readWork({ inbox: read, team: members, talks: Object.values(talks).flat(), now: Date.now(), leftOut }))) settle.current(voice);
  }, [ready, read, members, talks, leftOut, inbox.failed, later]);

  const failed = inbox.failed !== undefined;
  useEffect(() => {
    if (!failed || sample !== undefined) return;
    const timer = setTimeout(() => player().lose(), LOST_MS);
    return () => clearTimeout(timer);
  }, [failed, sample]);

  return ids.map((id) => <Talks key={id} worker={id} onTalks={onTalks} />);
}
