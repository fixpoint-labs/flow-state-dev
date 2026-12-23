/** The six at their table, and whoever has the word above them. */
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { EmptyChair, type Look, Portrait } from "./faces";
import { nameOf, PEOPLE } from "./people";
import { type Answer, type Ask, dayOf, type Group, mood, PATIENCE, type Person, settledSince, since, thinking, waitingLongest } from "./rules";

/** How long one has the word before the next, while answers land. */
const WORD_MS = 1_800;

/** What one of the six has said last, if anything. */
export const lastWord = (group: Group, who: string): Answer | undefined => group.shows[group.shows.length - 1]?.answers.find((one) => one.who === who);

/**
 * Lets answers be heard one at a time as they land, and `last`, whoever has waited longest, at the end.
 * What was there when the screen opened is heard already. `skip` hears each at once.
 */
export function useHeard(group: Group) {
  const last = useOpening(group);
  const latest = group.shows[group.shows.length - 1];
  const key = (answer: Answer) => `${latest?.id}/${answer.who}`;
  const ready = latest?.answers.filter((one) => one.state === "done") ?? [];
  const [heard, setHeard] = useState<readonly string[]>(() => group.shows.flatMap((show) => show.answers.filter((one) => one.state === "done").map((one) => `${show.id}/${one.who}`)));
  const [turn, setTurn] = useState(0);
  // Someone was picked: from then on each is heard the moment they answer.
  const [skipped, setSkipped] = useState<string>();
  const now = skipped !== undefined && skipped === latest?.id;
  const waits = latest?.answers.some((one) => thinking(one, Date.now())) ?? false;
  const next = ready.filter((one) => !heard.includes(key(one)));
  const loud = (answer: Answer) => (answer.grudge?.passed.length ?? 0) >= 2;
  // While some still read, the loud ones hold on. Then the rest, then the one everybody came for.
  const one = waits && !now ? next.find((answer) => !loud(answer)) : (next.find((answer) => answer.who !== last) ?? next[0]);
  const spoke = useRef(0);
  const nextKey = one === undefined ? undefined : key(one);
  useEffect(() => {
    if (nextKey === undefined) return;
    const timer = setTimeout(
      () => {
        spoke.current = Date.now();
        setHeard((before) => [...before, nextKey]);
        setTurn((n) => n + 1);
      },
      now ? 0 : Math.max(0, spoke.current + WORD_MS - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [nextKey, turn, now]);
  const done = !waits && next.length === 0;
  return { isHeard: (who: string) => heard.includes(`${latest?.id}/${who}`), speaker: heard.filter((id) => id.startsWith(`${latest?.id}/`)).at(-1)?.split("/").at(-1), done, skip: () => setSkipped(latest?.id) };
}

function lookOf(person: Person, answer: Answer | undefined, heard: boolean): Look {
  if (answer !== undefined && !heard) return answer.state === "failed" ? "unsure" : "reading";
  // The crossed arms are the record's doing; the rest is how they took this one.
  if (mood(person) >= 2) return "cross";
  if (answer === undefined || answer.state !== "done" || settledSince(person, answer)) return "easy";
  // Nobody beams while they wait.
  if (mood(person) === 1 && answer.feeling !== "against") return "unsure";
  return answer.feeling === "keen" ? "glad" : answer.feeling === "fine" ? "easy" : answer.feeling === "unsure" ? "unsure" : "sour";
}

/** How one is, in words, for whoever can't see the face. */
export function stateOf(person: Person, answer: Answer | undefined, heard: boolean): string {
  if (answer !== undefined && !heard) return answer.state === "failed" ? "didn't answer" : "reading";
  const { waiting } = person;
  if (person.left !== null) return `walked out over ${waiting?.topic ?? "it"}`;
  if (waiting !== null && waiting.passed.length > 0) return `waiting for ${waiting.topic}, ${since(waiting)}`;
  return answer?.state === "done" ? { keen: "likes it", fine: "fine with it", unsure: "not sure", against: "doesn't like it" }[answer.feeling] : waiting === null ? "here" : `waiting for ${waiting.topic}`;
}

/** Releases that passed over what they asked for, as marks on a tab. */
export function Strikes({ ask }: { ask: Ask }) {
  const n = Math.min(ask.passed.length, 5);
  return (
    <span className="fg-strikes" aria-hidden="true">
      {Array.from({ length: Math.max(PATIENCE, n) }, (_, i) => (
        <i key={i} data-on={i < n || undefined} />
      ))}
    </span>
  );
}

export function Stage({ showing, group, speaker, isHeard, onPick, children }: { showing: string | undefined; group: Group; speaker: string; isHeard: (who: string) => boolean; onPick: (who: string) => void; children: ReactNode }) {
  const at = PEOPLE.findIndex((one) => one.id === speaker);
  // Something new was put in front of them. The button that did it is gone, so the keyboard goes on from here.
  const box = useRef<HTMLElement>(null);
  const was = useRef(showing);
  useEffect(() => {
    if (was.current !== showing) box.current?.focus({ preventScroll: true });
    was.current = showing;
  }, [showing]);
  return (
    <section ref={box} tabIndex={-1} className="fg-stage" aria-label="The group">
      <div className="fg-bubble" style={{ "--at": `${((at + 0.5) / PEOPLE.length) * 100}%` } as never}>
        {children}
      </div>
      <div className="fg-people" role="group" aria-label="Hear one of them">
        {group.people.map((person, i) => {
          const answer = lastWord(group, person.id);
          const heard = answer === undefined || (answer.state === "done" && isHeard(person.id));
          const gone = person.left !== null && heard;
          return (
            <button key={person.id} type="button" className="fg-person" data-gone={gone || undefined} data-reading={(!heard && answer?.state === "thinking") || undefined} aria-pressed={person.id === speaker} aria-label={`${nameOf(person.id)}, ${stateOf(person, answer, heard)}`} onClick={() => onPick(person.id)} style={{ "--i": i } as never}>
              {gone ? <EmptyChair /> : <Portrait who={person.id} look={lookOf(person, answer, heard)} />}
              <span className="fg-plate">
                {nameOf(person.id)}
                {person.waiting !== null && person.waiting.passed.length > 0 && heard ? <Strikes ask={person.waiting} /> : null}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** The proof of a grudge: what they asked for, when, and what came out since. */
export function Proof({ ask, today, settled = false, children }: { ask: Ask; today: string; settled?: boolean; children?: ReactNode }) {
  return (
    <div className="fg-slip" data-tone={settled ? "good" : undefined}>
      <div className="fg-slip-words">
        <strong>Asked {dayOf(ask.date, today)}</strong>
        <span>
          “{ask.want}”, after “{ask.showName}”
        </span>
      </div>
      <span className="fg-slip-count">
        {settled ? (
          "Settled"
        ) : (
          <>
            <Strikes ask={ask} />
            {since(ask)}
          </>
        )}
      </span>
      {children}
    </div>
  );
}

/** Whose words to open on when nobody was picked: who has waited longest, else the first who liked it. */
export function useOpening(group: Group): string {
  return useMemo(() => {
    const answers = group.shows[group.shows.length - 1]?.answers ?? [];
    const loud = [...waitingLongest(group)].sort((a, b) => Number(a.left !== null) - Number(b.left !== null)).find((one) => answers.some((answer) => answer.who === one.id && answer.state === "done"));
    return loud?.id ?? answers.find((one) => one.feeling === "keen" && one.state === "done")?.who ?? PEOPLE[0]!.id;
  }, [group]);
}
