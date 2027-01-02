/** A song's own conversation with Producer, beside it. */
import { useEffect, useRef, useState } from "react";
import { Button, Chat as Shared, Problem, errorText } from "@flow-state-dev/workstation/plugin-ui";
import { type Held, PRODUCER, toSay } from "./api";

const TOOLS = {
  writeSongPlan: ["writing the plan", "wrote the plan"],
  startSong: ["starting a song", "started a song"],
  sketchSong: ["making a sketch", "made a sketch"],
  askUser: ["asking you", ""],
} as const;

/** `called` counts the times something on the page called for the box. */
export function Chat({ held, called, onBusy }: { held: Held; called: number; onBusy: (busy: boolean) => void }) {
  const { one } = held;
  const [reply, setReply] = useState<Response>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [answering, setAnswering] = useState(false);
  useEffect(() => onBusy(busy || answering), [busy, answering, onBusy]);
  /** Sends the first words, which the page does by itself. */
  const begin = (words: string) => {
    setProblem(undefined);
    setBusy(true);
    held.say(words).then(setReply, (error: unknown) => setProblem(errorText(error))).finally(() => setBusy(false));
  };
  const start = useRef(begin);
  start.current = begin;
  useEffect(() => {
    const words = toSay.get(one.id);
    if (toSay.delete(one.id)) start.current(words!);
  }, [one.id]);
  return (
    <Shared
      worker={PRODUCER}
      sessionId={one.chat ?? undefined}
      draftId={one.id}
      reply={reply}
      onSend={held.say}
      toolWords={TOOLS}
      prefill={{ text: "", n: called }}
      onBusy={setAnswering}
      placeholder={one.plan === null ? "What should it sound like?" : "What should be different?"}
      empty={
        busy ? null : (
          <div className="ms-empty">
            <strong>{one.plan === null ? "Tell Producer what you want to hear" : "Work on it with Producer"}</strong>
            <p>{one.plan === null ? "It writes the plan: sound, tempo, chords, sections and lyrics. You see it beside this conversation." : "Say what should be different, or what bothers you in a take. It changes the plan, and you can undo that."}</p>
            {one.plan === null && one.brief !== "" ? <Button onClick={() => begin(one.brief)}>Send “{one.brief.length > 60 ? `${one.brief.slice(0, 57)}…` : one.brief}”</Button> : null}
            {problem === undefined ? null : <Problem>{problem}</Problem>}
          </div>
        )
      }
    />
  );
}
