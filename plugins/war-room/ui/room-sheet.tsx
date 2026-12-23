/** The War Room (`teammates.sheets`): what's broken, then the room, then the rooms that were. */
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { type Links, useReducedMotion, useStartAtTop } from "./shared/page";
import { Announce, Button, FullWindow, Loading, Problem } from "./shared/parts";
import { type Held, opening, useDesk, type Desk, useKept, useRooms, useTasks } from "./api";
import { type Card, cardsOf, TEAM, type Task } from "./cards";
import { Clock, type Hands, Postmortem, Timeline, Wall } from "./room";
import { freshId, lasted, LONGEST, MOST, type Room, ruledOut, said, score } from "./rules";
import { sampleAt, STEPS } from "./sample";
import "./war-room.css";

export default function RoomSheet({ openTask }: Links) {
  const held = useRooms();
  const tasks = useTasks();
  const top = useStartAtTop();
  const live = held.rooms.find((room) => room.closedAt === null);
  // A room just closed stays up, so its postmortem is there without a click.
  const [chosen, setChosen] = useState<string>();
  const seen = live ?? held.rooms.find((room) => room.id === chosen);
  useEffect(() => {
    if (live !== undefined) setChosen(live.id);
  }, [live?.id]);
  const desk = useDesk(seen);
  const open = (broken: string) => {
    const { room, act } = opening(broken);
    if (held.act(room, act)) desk.handOut(act);
  };
  return (
    <div className="wr-root" ref={top}>
      {held.failed === undefined ? null : <Problem onRetry={held.refresh}>{held.loaded ? "This may be out of date. Teammates isn’t answering." : "The room didn’t load."}</Problem>}
      {!held.loaded ? (
        held.failed === undefined ? <Loading label="Loading the room" /> : null
      ) : seen === undefined ? (
        <Start held={held} onOpen={open} onSee={setChosen} />
      ) : (
        <Inside key={seen.id} held={held} room={seen} tasks={tasks} desk={desk} onLeave={() => setChosen(undefined)} openTask={openTask} />
      )}
    </div>
  );
}

/** No room is open: what's broken, a sample to watch, and the rooms that were. */
function Start({ held, onOpen, onSee }: { held: Held; onOpen: (broken: string) => void; onSee: (room: string) => void }) {
  const [broken, setBroken] = useKept("war-room.broken", "");
  const past = held.rooms;
  const [sample, setSample] = useKept("war-room.sample", "shown");
  const shown = past.length === 0 ? sample === "shown" : sample === "again";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (broken.trim() === "") return;
    onOpen(broken);
    setBroken("");
  };
  return (
    <>
      <form className="wr-start" onSubmit={submit}>
        <h2>
          <label htmlFor="wr-broken">What’s broken?</label>
        </h2>
        <p>Three teammates each take a rival theory and try to knock it down. You get the cause and the postmortem.</p>
        <div className="wr-inline">
          <input id="wr-broken" className="wr-field" placeholder="Checkout is down" maxLength={LONGEST.broken} value={broken} onChange={(event) => setBroken(event.target.value)} />
          <Button type="submit" look="primary" disabled={broken.trim() === ""}>
            Open the room
          </Button>
        </div>
      </form>
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      {past.length === 0 ? null : <Past held={held} rooms={past} onSee={onSee} />}
      {shown ? (
        <Sample onHide={() => setSample("hidden")} />
      ) : (
        <div>
          <Button look="quiet" onClick={() => setSample(past.length === 0 ? "shown" : "again")}>
            Show me a sample
          </Button>
        </div>
      )}
    </>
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
      <Top room={room} cards={cardsOf(room, [room])} />
      {room.theories.length === 0 ? <Ghosts /> : <Wall room={room} cards={cardsOf(room, [room])} />}
      {room.closedAt === null ? null : <Postmortem room={room} />}
      <Timeline room={room} />
    </section>
  );
}

/** What's broken and where the room stands. */
function Top({ room, cards, clock, children }: { room: Room; cards: readonly Card[]; clock?: ReactNode; children?: ReactNode }) {
  return (
    <header className="wr-top" data-open={room.closedAt === null || undefined} data-found={room.cause !== null || undefined}>
      <div>
        <h2>{room.broken}</h2>
        <p>
          <strong key={score(room)}>{cards.length > 0 && room.theories.length === 0 ? "Theories handed out" : score(room)}</strong>
          {clock}
        </p>
      </div>
      {cards.length === 0 ? null : (
        <span className="wr-pips" aria-hidden="true">
          {cards.map((card) => (
            <i key={card.id} data-state={room.cause === card.id ? "cause" : card.state} />
          ))}
        </span>
      )}
      {children}
    </header>
  );
}

function Inside({ held, room, tasks, desk, onLeave, openTask }: { held: Held; room: Room; tasks: readonly Task[] | undefined; desk: Desk; onLeave: () => void } & Links) {
  const [size, setSize] = useKept("war-room.size", "sheet");
  const [peek, setPeek] = useState(false);
  const cards = cardsOf(room, held.rooms, tasks);
  const closed = room.closedAt !== null;
  const post = useRef<HTMLDivElement>(null);
  const act = (what: Parameters<Held["act"]>[1]) => held.act(room.id, what);
  const end = (what: Parameters<Held["act"]>[1]) => {
    if (!act(what)) return;
    desk.stop(room, cards);
    // The button pressed is gone: the keyboard goes on from the postmortem.
    requestAnimationFrame(() => post.current?.focus({ preventScroll: true }));
  };
  const hands: Hands = {
    cause: (card) => end({ do: "cause", key: freshId("e"), theory: card.id }),
    out: (card, why) => {
      const done = act({ do: "settle", key: freshId("e"), theory: card.id, verdict: "out", why });
      if (done) desk.stop(room, [card]);
      return done;
    },
    back: (card) => void act({ do: "back", key: freshId("e"), theory: card.id }),
    again: (card) => desk.again(room, card),
    reply: async (card, words) => {
      // On the timeline first, so what the answer leads to comes after it.
      act({ do: "note", key: freshId("e"), text: `${words} (answering ${card.by})` });
      await held.stored();
      return desk.reply(room, card, card.ask!.hold, words);
    },
    ...(openTask === undefined ? {} : { openTask: (card: Card) => openTask({ sessionId: room.desk, taskId: card.task!.id }) }),
  };
  const latest = room.log.at(-1)!;
  const here = size === "full";
  const body = (
    <div className="wr-room" data-full={here || undefined}>
      <Top room={room} cards={cards} clock={closed ? <span>{day(room.openedAt)}, open for {lasted(room.closedAt! - room.openedAt)}</span> : <Clock since={room.openedAt} />}>
        <div className="wr-acts">
          {here ? null : (
            <Button className="wr-wide-only" onClick={() => setSize("full")}>
              Full window
            </Button>
          )}
          {closed ? (
            <>
              <Button key="reopen" onClick={() => act({ do: "reopen", key: freshId("e") })}>
                Reopen
              </Button>
              <Button key="all" onClick={onLeave}>
                All rooms
              </Button>
            </>
          ) : (
            <Button key="close" look="quiet" onClick={() => end({ do: "close", key: freshId("e") })}>
              Close without a cause
            </Button>
          )}
        </div>
      </Top>
      {[held.problem, desk.problem].map((one, index) => (one === undefined ? null : <Problem key={index}>{one}</Problem>))}
      <Announce>{`${latest.by}: ${said(latest, room)}`}</Announce>
      <div className="wr-halves">
        <div className="wr-half">
          {cards.length === 0 && !closed ? <Nobody room={room} desk={desk} ready={tasks !== undefined} /> : <Wall room={room} cards={cards} hands={hands} />}
          {closed || cards.length === 0 ? null : (
            <div className="wr-more">
              {cards.length >= MOST.theories ? null : <AddTheory room={room} cards={cards} desk={desk} />}
              {peek || ruledOut(room) === 0 ? null : (
                <Button look="quiet" onClick={() => setPeek(true)}>
                  See the postmortem so far
                </Button>
              )}
            </div>
          )}
          {!closed && !peek ? null : (
            <div ref={post} tabIndex={-1} className="wr-landing">
              <Postmortem key={room.id} room={room} onWrite={async (part) => act({ do: "write", ...part }) && (await held.stored())} />
            </div>
          )}
        </div>
        <Timeline room={room}>{closed ? null : <Note onSay={(text) => act({ do: "note", key: freshId("e"), text })} />}</Timeline>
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

const Ghosts = () => (
  <span className="wr-ghosts" aria-hidden="true">
    <i />
    <i />
    <i />
  </span>
);

/** The wall before its first theory. */
function Nobody({ room, desk, ready }: { room: Room; desk: Desk; ready: boolean }) {
  if (desk.busy || !ready)
    return (
      <div className="wr-nobody" role="status">
        <Ghosts />
        <p>Chief of Staff is picking three rival theories and who takes each.</p>
      </div>
    );
  return (
    <div className="wr-nobody">
      <p>Nobody is on it yet. {desk.answer === undefined || desk.answer === "" ? "" : `Chief of Staff said: ${desk.answer}`}</p>
      <Button look="primary" onClick={() => desk.handOut(room, room.log.filter((entry) => entry.kind === "note").map((entry) => entry.text))}>
        Ask Chief of Staff for theories
      </Button>
    </div>
  );
}

/** A theory of the user's own, for the teammate with the least to do. */
function AddTheory({ room, cards, desk }: { room: Room; cards: readonly Card[]; desk: Desk }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const load = (name: string) => cards.filter((card) => card.by === name && card.state !== "out").length;
  const free = [...TEAM].sort((a, b) => load(a.name) - load(b.name))[0]!;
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

/** What the user knows goes on the same timeline, where every teammate reads it. */
function Note({ onSay }: { onSay: (text: string) => boolean }) {
  const [text, setText] = useKept("war-room.note", "");
  return (
    <form
      className="wr-inline"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim() !== "" && onSay(text)) setText("");
      }}
    >
      <input className="wr-field" aria-label="What do you know?" placeholder="Add what you know" maxLength={LONGEST.note} value={text} onChange={(event) => setText(event.target.value)} />
      <Button type="submit" disabled={text.trim() === ""}>
        Add
      </Button>
    </form>
  );
}

function Past({ held, rooms, onSee }: { held: Held; rooms: readonly Room[]; onSee: (room: string) => void }) {
  const [sure, setSure] = useState<string>();
  return (
    <section className="wr-past" aria-label="Past rooms">
      <h3>Past rooms</h3>
      <ul>
        {rooms.map((room) => (
          <li key={room.id}>
            <button type="button" className="wr-past-open" onClick={() => onSee(room.id)}>
              <strong>{room.broken}</strong>
              <span>
                {day(room.openedAt)}. {room.cause === null ? score(room) : `Cause: ${room.theories.find((one) => one.id === room.cause)?.text}`}
              </span>
            </button>
            {sure === room.id ? (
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
