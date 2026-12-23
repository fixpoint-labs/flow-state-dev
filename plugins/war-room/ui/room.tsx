/** One room on screen: the wall of theories, the timeline and the postmortem. The sample draws the same parts with nothing to press. */
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "./shared/parts";
import { useKept } from "./api";
import { type Card, type State, TEAM } from "./cards";
import { asText, type Entry, lasted, LONGEST, MOST, openFor, postmortem, type Room, said } from "./rules";

const STATES: Readonly<Record<State, string>> = { out: "Ruled out", holds: "Holds up", next: "Up next", looking: "Is looking", asks: "Asks you", stopped: "Stopped", unsettled: "Not settled" };

/** What the user can do on a card. The sample gives none. */
export interface Hands {
  readonly cause: (card: Card) => void;
  readonly out: (card: Card, why: string) => boolean;
  readonly back: (card: Card) => void;
  readonly again: (card: Card) => Promise<boolean>;
  /** Put the teammate that struck this theory on the cause it found instead. */
  readonly follow: (card: Card) => Promise<boolean>;
  readonly reply: (card: Card, words: string) => Promise<boolean>;
  readonly openTask?: (card: Card) => void;
}

/** The theories side by side, each with its teammate. `waiting`: teammates without one are about to get one. */
export function Wall({ room, cards, hands, waiting = false }: { room: Room; cards: readonly Card[]; hands?: Hands; waiting?: boolean }) {
  const card = (one: Card) => <One key={one.id} room={room} card={one} last={one.id === last} only={holding.length === 1 && holding[0] === one} free={holding.length === 0 && cards.length < MOST.theories && !cards.some((other) => other.text === one.lead)} hands={hands} />;
  const left = cards.filter((card) => card.state !== "out");
  const holding = cards.filter((card) => card.state === "holds");
  const last = cards.length > 1 && left.length === 1 ? left[0]!.id : undefined;
  return (
    <ul className="wr-wall" aria-label="Theories" data-hands={hands !== undefined || undefined}>
      {!waiting
        ? cards.map(card)
        : TEAM.map(({ name, does }) => {
            const own = cards.find((one) => one.by === name);
            return own !== undefined ? (
              card(own)
            ) : (
              <li key={name} className="wr-card" data-state="waiting">
                <p className="wr-who">
                  <span className="wr-dot" aria-hidden="true" />
                  <strong>{name}</strong> <span>is waiting</span>
                </p>
                <p className="wr-why">{does[0]!.toUpperCase() + does.slice(1)}.</p>
              </li>
            );
          })}
    </ul>
  );
}

function One({ room, card: given, last, only, free, hands }: { room: Room; card: Card; last: boolean; only: boolean; free: boolean; hands?: Hands }) {
  // Once answered it isn't asking any more, though the next read is still to come.
  const [answered, setAnswered] = useState<string>();
  const card: Card = given.state === "asks" && given.ask!.hold === answered ? { ...given, state: "looking" } : given;
  const [busy, setBusy] = useState(false);
  // On a narrow screen a struck theory is one line until it is opened.
  const [more, setMore] = useState(false);
  const cause = room.cause === card.id;
  const [ruling, setRuling] = useState(false);
  const act = useRef<HTMLButtonElement>(null);
  const found = room.log.filter((entry) => entry.kind === "finding" && entry.theory === card.id);
  const newest = found.at(-1);
  const closed = room.closedAt !== null;
  // The stamp comes down when it happens, not again each time the room is drawn anew.
  const now = `${card.state} ${cause}`;
  const before = useRef<string | undefined>(now);
  useEffect(() => {
    if (before.current !== now) before.current = undefined;
  }, [now]);
  const still = before.current === now;
  const says = closed && card.verdict === "open" ? "Not settled" : STATES[card.state];
  return (
    <li tabIndex={-1} className="wr-card" data-more={more || undefined} data-state={closed && card.verdict === "open" ? "unsettled" : card.state} data-last={(last && !closed) || undefined} data-cause={cause || undefined}>
      <p className="wr-who">
        <span className="wr-dot" aria-hidden="true" />
        <strong>{card.by}</strong> <span>{!cause ? says.toLowerCase() : card.verdict === "holds" ? "found it" : "was on it"}</span>
      </p>
      <h3>
        <span className="wr-words">{card.text}</span>
        {card.state === "out" ? <span className="wr-hidden"> (ruled out)</span> : null}
      </h3>
      {card.why !== "" ? <p className="wr-why">{card.why}</p> : newest !== undefined ? <p className="wr-why" key={newest.id}>{newest.text}</p> : null}
      {card.lead === undefined ? null : (
        <p className="wr-why wr-lead">
          <b>Points to:</b> {card.lead}
        </p>
      )}
      {cause ? <Stamp tone="cause" still={still}>The cause</Stamp> : card.state === "out" ? <Stamp tone="out" still={still}>Ruled out</Stamp> : null}
      {card.state === "stopped" && !closed ? <p className="wr-why">{card.task?.status === "failed" ? `${card.by} ran into a problem and stopped.` : "Its work was stopped."}</p> : null}
      {card.state === "unsettled" && !closed && newest === undefined ? <p className="wr-why">Ended without finding proof either way.</p> : null}
      {card.state === "asks" && !closed && hands !== undefined ? <Asked card={card} reply={hands.reply} onAnswered={setAnswered} /> : null}
      {card.state === "out" && !more ? (
        <Button look="quiet" className="wr-narrow-only" aria-label={`Show why: “${card.text}”`} onClick={() => setMore(true)}>
          Show why
        </Button>
      ) : null}
      {hands === undefined || closed ? null : ruling ? (
        <Reason
          onDone={(why) => {
            if (why === undefined || hands.out(card, why)) setRuling(false);
          }}
          back={act}
        />
      ) : (
        <div className="wr-acts">
          {card.lead === undefined || !free ? null : (
            <Button
              aria-label={`Check “${card.lead}”`}
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void hands.follow(card).then(() => setBusy(false));
              }}
            >
              Check that
            </Button>
          )}
          {card.state === "out" ? (
            <Button look="quiet" aria-label={`Put it back: “${card.text}”`} onClick={() => hands.back(card)}>
              Put it back
            </Button>
          ) : (
            <>
              {card.state === "stopped" || card.state === "unsettled" ? (
                <Button
                  aria-label={`Look again: “${card.text}”`}
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    void hands.again(card).then(() => setBusy(false));
                  }}
                >
                  Look again
                </Button>
              ) : null}
              {card.state === "holds" || last ? (
                <Button className="wr-call" look={only ? "primary" : undefined} aria-label={`Call it the cause: “${card.text}”`} onClick={() => hands.cause(card)}>
                  Call it the cause
                </Button>
              ) : null}
              <button ref={act} type="button" className="wr-btn" data-look="quiet" aria-label={`Rule out “${card.text}”`} disabled={!room.theories.some((one) => one.id === card.id)} onClick={() => setRuling(true)}>
                Rule out
              </button>
            </>
          )}
          {hands.openTask === undefined || card.task === undefined ? null : (
            <Button look="quiet" onClick={() => hands.openTask!(card)}>
              Open task
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

const Stamp = ({ tone, still, children }: { tone: "out" | "cause"; still: boolean; children: string }) => (
  <span className="wr-stamp" data-tone={tone} data-still={still || undefined} aria-hidden="true">
    {children}
  </span>
);

/** Why the user rules a theory out. Esc leaves it, and the sheet stays open. */
function Reason({ onDone, back }: { onDone: (why: string | undefined) => void; back: { current: HTMLButtonElement | null } }) {
  const [why, setWhy] = useState("");
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      done.current(undefined);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      requestAnimationFrame(() => back.current?.focus({ preventScroll: true }));
    };
  }, [back]);
  return (
    <form
      className="wr-inline"
      onSubmit={(event) => {
        event.preventDefault();
        if (why.trim() !== "") onDone(why);
      }}
    >
      <input className="wr-field" autoFocus aria-label="Why can’t this be the cause?" placeholder="Why can’t it be this?" maxLength={LONGEST.why} value={why} onChange={(event) => setWhy(event.target.value)} />
      <Button type="submit" disabled={why.trim() === ""}>
        Rule it out
      </Button>
      <Button look="quiet" onClick={() => onDone(undefined)}>
        Cancel
      </Button>
    </form>
  );
}

/** What a teammate needs from the user, answered where it is asked. */
function Asked({ card, reply, onAnswered }: { card: Card; reply: Hands["reply"]; onAnswered: (hold: string | undefined) => void }) {
  const [words, setWords] = useKept(`war-room.answer.${card.ask!.hold}`, "");
  const { hold, prompt, here } = card.ask!;
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (words.trim() === "") return;
    // The question goes at once. It comes back, with these words in it, if they don't arrive.
    onAnswered(hold);
    if (await reply(card, words.trim())) localStorage.removeItem(`war-room.answer.${hold}`);
    else onAnswered(undefined);
  };
  return (
    <form className="wr-asked" onSubmit={(event) => void send(event)}>
      <p>{prompt}</p>
      {here ? (
        <>
          <input className="wr-field" aria-label={`Your answer to ${card.by}`} placeholder="Your answer" maxLength={LONGEST.note - 20} value={words} onChange={(event) => setWords(event.target.value)} />
          <Button type="submit" disabled={words.trim() === ""}>
            Answer
          </Button>
        </>
      ) : (
        <p>It waits in your Inbox.</p>
      )}
    </form>
  );
}

const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const link = (source: string) => (/^https?:\/\//.test(source) ? source : undefined);
/** A page by its site, a file by its last two folders. */
function sourceName(source: string): string {
  try {
    if (link(source) !== undefined) return new URL(source).hostname.replace(/^www\./, "");
  } catch {
    // Not an address after all.
  }
  // Many places in the logs: the first one, and how many more. All of them are in the tooltip.
  const [first, ...others] = source.split(/[;,]\s*/);
  if (others.length > 0 && /:\d/.test(first!)) return `${sourceName(first!)} and ${others.length} more`;
  const parts = source.split("/");
  return parts.length > 3 && !source.includes(" ") ? `…/${parts.slice(-2).join("/")}` : source;
}
function Source({ of }: { of: string }) {
  const href = link(of);
  return href === undefined ? (
    <span className="wr-source" title={of}>
      {sourceName(of)}
    </span>
  ) : (
    <a className="wr-source" href={href} target="_blank" rel="noreferrer noopener" title={of}>
      {sourceName(of)}
    </a>
  );
}

/** Everything that happened, newest first. The copied text has it in order. */
export function Timeline({ room, children }: { room: Room; children?: ReactNode }) {
  const log = [...room.log].reverse();
  const days = new Set(room.log.map((entry) => day(entry.at))).size > 1;
  return (
    <section className="wr-timeline" aria-label="Timeline">
      <h3>Timeline</h3>
      {children}
      <ol>
        {log.map((entry, index) => (
          <li key={entry.id} data-kind={entry.kind}>
            {days && (index === 0 || day(log[index - 1]!.at) !== day(entry.at)) ? <span className="wr-day">{day(entry.at)}</span> : null}
            <time dateTime={new Date(entry.at).toISOString()}>{time(entry.at)}</time>
            <i aria-hidden="true" />
            <p>
              <strong>
                {entry.by}
                {SPOKEN.includes(entry.kind) ? ":" : ""}
              </strong>{" "}
              <Said entry={entry} room={room} />
              {entry.source === "" ? null : (
                <>
                  {" "}
                  <Source of={entry.source} />
                </>
              )}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}
/** Entries whose words are the author's own, after a colon. The others say what the author did. */
const SPOKEN: readonly Entry["kind"][] = ["finding", "note"];
const Said = ({ entry, room }: { entry: Entry; room: Room }) => {
  const words = said(entry, room);
  return <span>{SPOKEN.includes(entry.kind) ? words : words[0]!.toLowerCase() + words.slice(1)}</span>;
};

/** What happened, put together from the room's own record. The struck theories are on the wall above it. */
export function Postmortem({ room, onWrite }: { room: Room; onWrite?: (part: { fixed?: string; next?: string }) => Promise<boolean> }) {
  const { summary, cause, held, open } = postmortem(room);
  const [copied, setCopied] = useState<"yes" | "no">();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(asText(room));
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  };
  return (
    <section className="wr-post" aria-label="Postmortem">
      <header>
        <h3>{room.closedAt === null ? "Postmortem so far" : "Postmortem"}</h3>
        {onWrite === undefined ? null : (
          <Button onClick={() => void copy()} aria-live="polite">
            {copied === "yes" ? "Copied" : "Copy as text"}
          </Button>
        )}
      </header>
      {copied === "no" ? (
        <>
          <p>Your browser didn’t allow copying. Select the text here:</p>
          <textarea className="wr-field" readOnly rows={8} aria-label="The postmortem as text" value={asText(room)} onFocus={(event) => event.target.select()} />
        </>
      ) : null}
      <p>{summary}</p>
      {cause === null ? null : (
        <div className="wr-cause">
          <h4>Cause</h4>
          <p>
            <strong>{cause.text}.</strong> {cause.why}
          </p>
          {cause.findings.length === 0 ? (
            <p className="wr-quiet">You called this one. Nothing on the timeline proves it.</p>
          ) : (
            <ul>
              {cause.findings.map((one) => (
                <li key={one.id}>
                  {one.text} <Source of={one.source} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {held.length === 0 || room.cause === null ? null : <p className="wr-quiet">Held up too: {held.map((one) => one.text).join("; ")}.</p>}
      {room.closedAt === null || open.length === 0 ? null : <p className="wr-quiet">Never settled: {open.map((one) => one.text).join("; ")}.</p>}
      {onWrite === undefined ? null : (
        <>
          <Part label="What fixed it" draft={`war-room.${room.id}.fixed`} value={room.fixed} onSave={(fixed) => onWrite({ fixed })} />
          <Part label="What we’ll change" draft={`war-room.${room.id}.next`} value={room.next} onSave={(next) => onWrite({ next })} />
        </>
      )}
    </section>
  );
}

/** A part only the user can write. It saves itself, and what isn't stored yet is kept in this browser. */
function Part({ label, draft, value, onSave }: { label: string; draft: string; value: string; onSave: (value: string) => Promise<boolean> }) {
  const id = useId();
  const [typed, setTyped] = useState(() => localStorage.getItem(draft) ?? undefined);
  const latest = useRef({ typed, value, onSave });
  latest.current = { typed, value, onSave };
  const save = async () => {
    const now = latest.current;
    if (now.typed === undefined || (now.typed !== now.value && !(await now.onSave(now.typed)))) return;
    // More was typed meanwhile, and its own save follows.
    if (latest.current.typed !== now.typed) return;
    localStorage.removeItem(draft);
    setTyped(undefined);
  };
  useEffect(() => {
    if (typed === undefined) return;
    const rest = setTimeout(() => void save(), 1_200);
    return () => clearTimeout(rest);
  }, [typed]);
  return (
    <div className="wr-part">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        className="wr-field"
        rows={2}
        maxLength={LONGEST.part}
        placeholder="Only you know this part"
        value={typed ?? value}
        onChange={(event) => {
          localStorage.setItem(draft, event.target.value);
          setTyped(event.target.value);
        }}
        onBlur={() => void save()}
      />
    </div>
  );
}

/** How long a room has been open, ticking. */
export function Clock({ room }: { room: Room }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(tick);
  }, []);
  const seconds = Math.max(0, Math.floor(openFor(room, now) / 1_000));
  const hours = Math.floor(seconds / 3_600);
  return <span className="wr-clock">{hours >= 24 ? lasted(seconds * 1_000) : `${hours > 0 ? `${hours}:` : ""}${String(Math.floor(seconds / 60) % 60).padStart(hours > 0 ? 2 : 1, "0")}:${String(seconds % 60).padStart(2, "0")}`}</span>;
}
