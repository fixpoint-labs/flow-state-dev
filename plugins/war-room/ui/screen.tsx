/** The War Room: what's broken, then the room, then the rooms that were. A page or a sheet draws it. */
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { type Links, useReducedMotion } from "./shared/page";
import { Announce, Button, FullWindow, Loading, Problem } from "./shared/parts";
import { type Held, opening, useDesk, type Desk, useKept, usePasted, useRooms, useTasks } from "./api";
import { type Card, cardsOf, TEAM, type Task } from "./cards";
import { Clock, CopyText, type Hands, Postmortem, Timeline, Wall } from "./room";
import { type Act, doubted, freshId, lasted, LONGEST, MOST, openFor, type Room, said, score, update } from "./rules";
import { sampleAt, STEPS } from "./sample";
import "./war-room.css";

/** The room in the page's address, and how to go to another, or to all of them. A sheet has no address. */
interface Place {
  readonly room: string | undefined;
  readonly go: (room?: string) => void;
}

export function WarRoom({ place, openTask }: Links & { place?: Place }) {
  const held = useRooms();
  const tasks = useTasks(true);
  const live = held.rooms.find((room) => room.closedAt === null);
  // In a sheet the open room is always up, and one just closed stays up: its postmortem is there without a click.
  const [chosen, setChosen] = useState<string>();
  const seen = place === undefined ? (live ?? held.rooms.find((room) => room.id === chosen)) : held.rooms.find((room) => room.id === place.room);
  const see = place?.go ?? setChosen;
  useEffect(() => {
    if (live !== undefined) setChosen(live.id);
  }, [live?.id]);
  const desk = useDesk(seen);
  useKeepFocus();
  const [saving, setSaving] = useState(false);
  // Not kept in the browser: a log may hold what shouldn't lie around.
  const [pasted, setPasted] = useState("");
  /** Nobody starts on a room before it is stored: another window may have opened one first. */
  const open = async (broken: string) => {
    const { room, act } = opening(broken);
    if (!held.act(room, act)) return false;
    if (pasted.trim() !== "") held.act(room, { do: "paste", key: freshId("e"), text: pasted });
    place?.go(room);
    setSaving(true);
    const kept = await held.stored();
    if (kept) {
      setPasted("");
      desk.handOut(act);
    } else place?.go();
    setSaving(false);
    return kept;
  };
  return (
    <div className="wr-root">
      {held.failed === undefined ? null : <Problem onRetry={held.refresh}>{held.loaded ? "This may be out of date. Teammates isn’t answering." : "The room didn’t load."}</Problem>}
      {!held.loaded ? (
        held.failed === undefined ? <Loading label="Loading the room" /> : null
      ) : seen === undefined ? (
        <Start held={held} pasted={pasted} onPaste={setPasted} onOpen={open} onSee={see} gone={place?.room !== undefined && !saving} />
      ) : (
        <Inside key={seen.id} held={held} room={seen} tasks={tasks} desk={saving ? { ...desk, busy: true } : desk} page={place !== undefined} onLeave={() => see(undefined)} openTask={openTask} />
      )}
    </div>
  );
}

interface StartProps {
  readonly held: Held;
  readonly pasted: string;
  readonly onPaste: (text: string) => void;
  readonly onOpen: (broken: string) => Promise<boolean>;
  readonly onSee: (room: string) => void;
  /** The address names a room that isn't there any more. */
  readonly gone: boolean;
}
/** No room is up: what's broken, a sample to watch, and the rooms there are. */
function Start({ held, pasted, onPaste, onOpen, onSee, gone }: StartProps) {
  const [broken, setBroken] = useKept("war-room.broken", "");
  const past = held.rooms;
  const live = past.find((room) => room.closedAt === null);
  const [shown, setShown] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const long = broken.trim().length > LONGEST.broken;
  // Ready to type, unless the user is typing elsewhere or it would bring up a phone's keyboard.
  useEffect(() => {
    if (window.matchMedia("(hover: hover)").matches && document.activeElement?.closest("input, textarea, [contenteditable]") == null) field.current?.focus({ preventScroll: true });
  }, []);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (broken.trim() === "") field.current?.focus();
    // The words stay until the room is stored.
    else if (pasted.length <= LONGEST.pasted && !long && (await onOpen(broken))) setBroken("");
  };
  return (
    <div className="wr-home">
      {gone ? <Problem>That room was deleted.</Problem> : null}
      {live === undefined ? (
        <form className="wr-start" onSubmit={(event) => void submit(event)}>
          <h2>
            <label htmlFor="wr-broken">What’s broken?</label>
          </h2>
          <p>Incident Lead traces how it breaks through your code, and three teammates check that answer and its rivals. You see what they found and where, you call the cause, and the postmortem is written from the record.</p>
          <div className="wr-inline">
            <input ref={field} data-land id="wr-broken" className="wr-field" placeholder="Say what you see, as you would to a colleague" aria-invalid={long || undefined} aria-describedby={long ? "wr-long" : undefined} value={broken} onChange={(event) => setBroken(event.target.value)} />
            <Button type="submit" look="primary">
              Open the room
            </Button>
          </div>
          {long ? (
            <p id="wr-long" className="wr-quiet" role="alert">
              Keep it under {LONGEST.broken} characters, and paste the rest below.
            </p>
          ) : null}
          <Paste value={pasted} onChange={onPaste} label="Paste an error, a log or a diff, if you have one" />
        </form>
      ) : (
        <section className="wr-start" aria-label="The open room">
          <h2>{live.broken}</h2>
          <p>
            {score(live)} <Clock room={live} />
          </p>
          <div>
            <Button data-land look="primary" onClick={() => onSee(live.id)}>
              Go to the room
            </Button>
          </div>
          <p className="wr-quiet">One room is open at a time. Close this one to open another.</p>
        </section>
      )}
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      {past.length === 0 ? null : <Past held={held} rooms={past} onSee={onSee} />}
      {shown ? (
        <Sample onHide={() => setShown(false)} />
      ) : (
        <div>
          <Button look="quiet" onClick={() => setShown(true)}>
            Show me a sample
          </Button>
        </div>
      )}
    </div>
  );
}

/** The whole thing in about twelve seconds, on made-up data that only this page has. */
function Sample({ onHide }: { onHide: () => void }) {
  const still = useReducedMotion();
  const [start] = useState(() => new Date().setHours(14, 2, 0, 0));
  const [step, setStep] = useState(still ? STEPS.length : 1);
  const [playing, setPlaying] = useState(!still);
  const over = step >= STEPS.length;
  useEffect(() => {
    if (!playing || over) return;
    const next = setTimeout(() => setStep(step + 1), STEPS[step]!.wait);
    return () => clearTimeout(next);
  }, [playing, over, step]);
  const room = sampleAt(step, start);
  return (
    <section className="wr-sample" aria-label="Sample">
      <header>
        <p>
          <strong>Sample.</strong> A made-up incident, played fast.
        </p>
        <Button
          onClick={() => {
            if (over) setStep(1);
            setPlaying(over || !playing);
          }}
        >
          {over ? "Play again" : playing ? "Pause" : "Play"}
        </Button>
        <Button look="quiet" onClick={onHide}>
          Hide sample
        </Button>
      </header>
      <Top room={room} cards={cardsOf(room)} />
      <Wall room={room} cards={cardsOf(room)} waiting={room.theories.length < TEAM.length} />
      {room.closedAt === null ? null : <Postmortem room={room} />}
      <Timeline room={room} />
    </section>
  );
}

/** What's broken and where the room stands. */
function Top({ room, cards, clock, children }: { room: Room; cards: readonly Card[]; clock?: ReactNode; children?: ReactNode }) {
  const newest = room.log.at(-1)!;
  return (
    <header className="wr-top" data-open={room.closedAt === null || undefined} data-found={room.cause !== null || undefined}>
      <div>
        <h2 tabIndex={-1} data-long={room.broken.length > 70 || undefined} data-land={clock === undefined ? undefined : true}>
          {room.broken}
        </h2>
        <p>
          <strong key={score(room)}>{cards.length > 0 && room.theories.length === 0 ? "Handing it out" : score(room)}</strong>
          {clock}
        </p>
        {room.closedAt !== null || room.log.length < 2 ? null : (
          <p className="wr-live wr-narrow-only" aria-hidden="true" key={newest.id}>
            <b>{newest.by}:</b> {said(newest, room)}
          </p>
        )}
      </div>
      {children}
    </header>
  );
}

function Inside({ held, room, tasks, desk, page, onLeave, openTask }: { held: Held; page: boolean; room: Room; tasks: readonly Task[] | undefined; desk: Desk; onLeave: () => void } & Links) {
  const [size, setSize] = useKept("war-room.size", "sheet");
  const [peek, setPeek] = useState(false);
  const cards = cardsOf(room, tasks);
  const pasted = usePasted();
  // One added a moment ago is there once it is stored.
  const readPasted = async (entry: string) => (await held.stored(), pasted(entry));
  const closed = room.closedAt !== null;
  const post = useRef<HTMLDivElement>(null);
  const act = (what: Parameters<Held["act"]>[1]) => held.act(room.id, what);
  const read = () => requestAnimationFrame(() => post.current?.focus({ preventScroll: true }));
  // This window ended the room, and that is stored. Work handed out just before turns up after.
  const [ended, setEnded] = useState(false);
  useEffect(() => {
    // Opened again, maybe in another window: the next closing has to be stored before it stops anyone.
    if (!closed) setEnded(false);
    if (!ended || !closed) return;
    desk.stop(room, (tasks ?? []).filter((task) => task.ownerSessionId === room.desk));
  }, [ended, closed, tasks]);
  const end = async (what: Act) => {
    if (!act(what)) return;
    read();
    if (!(await held.stored())) return;
    desk.stop(room, cards.map((card) => card.task));
    setEnded(true);
  };
  const hands: Hands = {
    cause: (card) => void end({ do: "cause", key: freshId("e"), theory: card.id }),
    out: (card, why) => {
      const done = act({ do: "settle", key: freshId("e"), theory: card.id, verdict: "out", why });
      if (done) void held.stored().then((kept) => kept && desk.stop(room, [card.task]));
      return done;
    },
    back: (card) => void act({ do: "back", key: freshId("e"), theory: card.id }),
    // From a clean card once the work is filed: the old verdict didn't weigh what is new.
    again: async (card) => {
      const filed = await desk.again(room, card);
      if (filed) act({ do: "again", key: freshId("e"), theory: card.id });
      return filed;
    },
    follow: (card) => desk.add(room, card.lead!, TEAM.find((one) => one.name === card.by)!.id),
    reply: async (card, words) => {
      // On the timeline first, so what the answer leads to comes after it.
      act({ do: "note", key: freshId("e"), text: `${words} (answering ${card.by})` });
      await held.stored();
      return desk.reply(room, card, card.ask!.hold, words);
    },
    ...(openTask === undefined ? {} : { openTask: (card: Card) => openTask({ sessionId: room.desk, taskId: card.task!.id }) }),
  };
  const latest = room.log.at(-1)!;
  const asking = closed ? undefined : cards.find((card) => card.state === "asks");
  const fresh = room.theories.every((one) => one.verdict === "open" && !one.ended);
  const waiting = !closed && fresh && cards.length < TEAM.length && (desk.busy || tasks === undefined);
  const here = !page && size === "full";
  const body = (
    <div className="wr-room" data-wide={here || page || undefined}>
      <Top room={room} cards={cards} clock={closed ? <span>{day(room.openedAt)}, open for {lasted(openFor(room, room.closedAt!))}</span> : <Clock room={room} />}>
        <div className="wr-acts">
          {closed ? null : <CopyText label="Copy status update" text={() => update(room, Date.now())} />}
          {here || page ? null : (
            <Button className="wr-wide-only" onClick={() => setSize("full")}>
              Full window
            </Button>
          )}
          {closed ? (
            <Button key="reopen" onClick={() => act({ do: "reopen", key: freshId("e") })}>
              Reopen
            </Button>
          ) : null}
          {closed || page ? (
            <Button key="all" onClick={onLeave}>
              All rooms
            </Button>
          ) : null}
        </div>
      </Top>
      {[held.failed === undefined ? held.problem : undefined, desk.problem].map((one, index) => (one === undefined ? null : <Problem key={index}>{one}</Problem>))}
      <Announce>{`${latest.by}: ${said(latest, room)}`}</Announce>
      <Announce>{asking === undefined ? "" : `${asking.by} asks: ${asking.ask!.prompt}`}</Announce>
      <div className="wr-halves">
        <div className="wr-half">
          {cards.length === 0 && !closed && !waiting ? <Nobody room={room} desk={desk} /> : <Wall room={room} cards={cards} hands={hands} waiting={waiting} />}
          {waiting && cards.length === 0 ? (
            <p className="wr-quiet" role="status">
              Incident Lead is tracing how it breaks, which takes a minute or two. Know something already? Add it to the timeline.
            </p>
          ) : null}
          {closed || cards.length === 0 || cards.some((card) => !doubted(card)) ? null : <AllOut room={room} desk={desk} />}
          {closed ? null : (
            <div className="wr-more">
              {cards.length === 0 || cards.length >= MOST.theories ? null : <AddTheory room={room} cards={cards} desk={desk} />}
              {peek || room.theories.every((one) => one.verdict === "open") ? null : (
                <Button
                  look="quiet"
                  onClick={() => {
                    setPeek(true);
                    read();
                  }}
                >
                  See the postmortem so far
                </Button>
              )}
              <Button look="quiet" onClick={() => void end({ do: "close", key: freshId("e") })}>
                Close without a cause
              </Button>
            </div>
          )}
          {!closed && !peek ? null : (
            <div ref={post} tabIndex={-1} className="wr-landing">
              <Postmortem key={room.id} room={room} onWrite={async (part) => act({ do: "write", ...part }) && (await held.stored())} />
            </div>
          )}
        </div>
        <Timeline room={room} pasted={readPasted}>
          {closed ? null : (
            <Note
              full={room.log.filter((entry) => entry.kind === "pasted").length >= MOST.pasted}
              onSay={async (text) => act({ do: "note", key: freshId("e"), text }) && (await held.stored())}
              onPaste={async (text) => act({ do: "paste", key: freshId("e"), text }) && (await held.stored())}
            />
          )}
        </Timeline>
      </div>
    </div>
  );
  return here ? (
    <>
      <p className="wr-quiet">The room is open over the whole window.</p>
      <FullWindow title="War Room" onClose={() => setSize("sheet")}>
        {body}
      </FullWindow>
    </>
  ) : (
    body
  );
}

const day = (at: number) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/**
 * A button that did its work is often gone after it. The keyboard goes on from what held it, a card
 * or a row, or else from the title or the first field.
 */
function useKeepFocus() {
  useEffect(() => {
    let last: Element | null = null;
    let around: HTMLElement[] = [];
    const onFocus = ({ target }: FocusEvent) => {
      last = target instanceof Element && target.closest(".wr-root") !== null ? target : null;
      around = [];
      for (let up = last?.parentElement; up; up = up.parentElement) if (up.matches(".wr-root [tabindex='-1']")) around.push(up);
    };
    const gone = new MutationObserver(() => {
      if (last === null || last.isConnected || (document.activeElement !== null && document.activeElement !== document.body)) return;
      const to = around.find((one) => one.isConnected) ?? document.querySelector<HTMLElement>(".wr-window [data-land]") ?? document.querySelector<HTMLElement>(".wr-root [data-land]");
      to?.focus({ preventScroll: true });
    });
    document.addEventListener("focusin", onFocus);
    gone.observe(document.body, { childList: true, subtree: true });
    return () => {
      document.removeEventListener("focusin", onFocus);
      gone.disconnect();
    };
  }, []);
}

/** The wall when nobody is picking theories for it. */
function Nobody({ room, desk }: { room: Room; desk: Desk }) {
  return (
    <div className="wr-nobody">
      <p>Nobody is on it yet. {desk.answer === undefined || desk.answer === "" ? "" : `Incident Lead said: ${desk.answer}`}</p>
      <Button look="primary" onClick={() => desk.handOut(room)}>
        Ask Incident Lead for theories
      </Button>
    </div>
  );
}

/** Nothing holds up. What was found on the way is what the next ones start from. */
function AllOut({ room, desk }: { room: Room; desk: Desk }) {
  if (desk.picking)
    return (
      <p className="wr-next" role="status">
        Incident Lead is picking new theories from what was found.
      </p>
    );
  if (room.theories.length >= MOST.theories) return <p className="wr-next">None of these holds up, and the room is full. Call one anyway, or close the room.</p>;
  return (
    <div className="wr-next">
      <p>{desk.answer === undefined || desk.answer === "" ? room.theories.some((one) => one.lead !== undefined) ? "None of these holds up, but a card above points to what might be. Check that, or ask for new theories." : "None of these holds up. What was found still points somewhere." : `No new theories yet. Incident Lead said: ${desk.answer}`}</p>
      <Button look="primary" disabled={desk.busy} onClick={() => desk.handOut(room)}>
        Ask for new theories
      </Button>
    </div>
  );
}

/** A theory of the user's own, for Tracer or Digger, whoever has less to do. */
function AddTheory({ room, cards, desk }: { room: Room; cards: readonly Card[]; desk: Desk }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const load = (name: string) => cards.filter((card) => card.by === name && !doubted(card)).length;
  // Not Lookout: it can't see the project.
  const free = TEAM.filter((one) => one.name !== "Lookout").sort((a, b) => load(a.name) - load(b.name))[0]!;
  const opener = useRef<HTMLDivElement>(null);
  const shut = () => {
    setOpen(false);
    requestAnimationFrame(() => opener.current?.querySelector("button")?.focus({ preventScroll: true }));
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() === "" || busy) return;
    setBusy(true);
    if (await desk.add(room, text.trim(), free.id)) {
      setText("");
      shut();
    }
    setBusy(false);
  };
  if (!open)
    return (
      <div ref={opener}>
        <Button onClick={() => setOpen(true)}>Add a theory</Button>
      </div>
    );
  return (
    <form className="wr-inline" onSubmit={(event) => void submit(event)}>
      <input className="wr-field" autoFocus aria-label="Your theory" placeholder="What else could it be?" maxLength={90} value={text} onChange={(event) => setText(event.target.value)} />
      <Button type="submit" disabled={busy || text.trim() === ""}>
        {busy ? `Asking ${free.name}` : `Put ${free.name} on it`}
      </Button>
      <Button look="quiet" onClick={shut}>
        Cancel
      </Button>
    </form>
  );
}

/** A text too long for one line: an error, a log, a diff. */
function Paste({ value, onChange, label, autoFocus }: { value: string; onChange: (value: string) => void; label: string; autoFocus?: boolean }) {
  const id = useId();
  const over = value.length > LONGEST.pasted;
  return (
    <div className="wr-part">
      <label htmlFor={id}>{label}</label>
      <textarea id={id} className="wr-field wr-paste" rows={4} spellCheck={false} autoFocus={autoFocus} aria-describedby={`${id}-hint`} aria-invalid={over || undefined} value={value} onChange={(event) => onChange(event.target.value)} />
      <p id={`${id}-hint`} className="wr-quiet" role={over ? "alert" : undefined}>
        {over ? `Too long to read. Keep the ${LONGEST.pasted.toLocaleString()} characters around the problem.` : "Your teammates see your project as of its last commit, so paste logs and changes you haven’t committed. The AI model reads it too: take passwords and keys out first."}
      </p>
    </div>
  );
}

/** What the user knows goes on the same timeline, where every teammate reads it. */
function Note({ full, onSay, onPaste }: { full: boolean; onSay: (text: string) => Promise<boolean>; onPaste: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const [pasted, setPasted] = useState<string>();
  if (pasted !== undefined)
    return (
      <form
        className="wr-pasting"
        onSubmit={(event) => {
          event.preventDefault();
          if (pasted.trim() === "" || pasted.length > LONGEST.pasted) return;
          setPasted(undefined);
          void onPaste(pasted).then((kept) => kept || setPasted(pasted));
        }}
      >
        <Paste autoFocus value={pasted} onChange={setPasted} label="An error, a log or a diff" />
        <div className="wr-acts">
          <Button type="submit" disabled={pasted.trim() === "" || pasted.length > LONGEST.pasted}>
            Add it
          </Button>
          <Button look="quiet" onClick={() => setPasted(undefined)}>
            Cancel
          </Button>
        </div>
      </form>
    );
  return (
    <form
      className="wr-inline"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim() === "") return;
        setText("");
        // Not stored: the words come back, unless something new is typed.
        void onSay(text).then((kept) => kept || setText((now) => (now === "" ? text : now)));
      }}
    >
      <input className="wr-field" aria-label="What do you know?" placeholder="Add what you know" maxLength={LONGEST.note} value={text} onChange={(event) => setText(event.target.value)} />
      <Button type="submit" disabled={text.trim() === ""}>
        Add
      </Button>
      {full ? null : (
        <Button look="quiet" onClick={() => setPasted("")}>
          Paste a log
        </Button>
      )}
    </form>
  );
}

function Past({ held, rooms, onSee }: { held: Held; rooms: readonly Room[]; onSee: (room: string) => void }) {
  const [sure, setSure] = useState<string>();
  return (
    <section className="wr-past" aria-label="Rooms">
      <h3>{rooms.some((room) => room.closedAt === null) ? "Rooms" : "Past rooms"}</h3>
      <ul>
        {rooms.map((room) => (
          <li key={room.id} tabIndex={-1}>
            <button type="button" className="wr-past-open" onClick={() => onSee(room.id)}>
              <strong>{room.broken}</strong>
              <span>
                {room.closedAt === null ? "Open now" : day(room.openedAt)}. {room.cause === null ? score(room) : `Cause: ${room.theories.find((one) => one.id === room.cause)?.text}`}
              </span>
            </button>
            {room.closedAt === null ? null : sure === room.id ? (
              <span className="wr-acts" role="group" aria-label={`Delete “${room.broken}”?`}>
                <Button look="danger" autoFocus onClick={() => held.act(room.id, { do: "remove" })}>
                  Delete for good
                </Button>
                <Button look="quiet" onClick={() => setSure(undefined)}>
                  Keep it
                </Button>
              </span>
            ) : (
              <Button look="quiet" aria-label={`Delete “${room.broken}”`} onClick={() => setSure(room.id)}>
                Delete
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
