/** One song: its player, its takes, its plan, and beside them the conversation with Producer. */
import { type ReactNode, useCallback, useRef, useState } from "react";
import { Announce, Button, Loading, Problem, SampleNote, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { type Held, useSong, useStudio } from "./api";
import { Chat } from "./chat";
import { PlanEditor } from "./plan";
import { Player } from "./player";
import { BLANK, MOST, nameOf } from "./rules";
import { Maker, Takes } from "./takes";

const SIDE = "music-studio.side";
const SideIcon = () => (
  <svg viewBox="0 0 16 16" width="16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
    <rect x="1.7" y="2.7" width="12.6" height="10.6" rx="2" />
    <path d="M10 2.7v10.6" />
  </svg>
);

export function SongScreen({ id, openPage }: { id: string } & Pick<WorkstationLinks, "openPage">) {
  const { held, gone, failed, refresh } = useSong(id);
  const [side, setSide] = useState(() => localStorage.getItem(SIDE) !== "closed");
  // Where only one of the two fits, whether that is the conversation. A song without a plan begins there.
  const [over, setOver] = useState<boolean>();
  const [called, setCalled] = useState(0);
  const [busy, setBusy] = useState(false);
  const onBusy = useCallback((now: boolean) => setBusy(now), []);
  if (held === undefined)
    return gone ? (
      <div className="wsp-note">
        <span>This song was deleted.</span>
        <Button onClick={() => openPage("music-studio")}>All songs</Button>
      </div>
    ) : failed === undefined ? (
      <Loading />
    ) : (
      <Problem onRetry={refresh}>This song didn't load.</Problem>
    );
  const show = (to: boolean) => {
    setSide(to);
    if (to) localStorage.removeItem(SIDE);
    else localStorage.setItem(SIDE, "closed");
  };
  const says = side ? "Hide the conversation" : "Show the conversation";
  const toggle = held.one.sample ? null : (
    <>
      <Button className="ms-if-wide" aria-pressed={side} aria-label={says} title={says} onClick={() => show(!side)}>
        <SideIcon />
      </Button>
      <Button className="ms-if-narrow" onClick={() => setOver(true)}>
        Producer
      </Button>
    </>
  );
  const work = (
    <>
      {failed === undefined ? null : <Problem onRetry={refresh}>This may be out of date.</Problem>}
      <Work
        held={held}
        busy={busy}
        toggle={toggle}
        openPage={openPage}
        onTalk={() => {
          show(true);
          setOver(true);
          setCalled((now) => now + 1);
        }}
      />
    </>
  );
  if (held.one.sample) return <div className="ms-work ms-alone">{work}</div>;
  return (
    <div className="ms-wide" data-side={side ? "open" : "closed"} data-over={(over ?? held.one.plan === null) || undefined}>
      <div className="ms-work">{work}</div>
      <aside className="ms-beside" aria-label="Conversation">
        <header>
          <Button look="quiet" className="ms-if-narrow" onClick={() => setOver(false)}>
            ‹ Song
          </Button>
          <strong>Producer</strong>
        </header>
        <Chat held={held} called={called} onBusy={onBusy} />
      </aside>
    </div>
  );
}

function Work({ held, busy, toggle, onTalk, openPage }: { held: Held; busy: boolean; toggle: ReactNode; onTalk: () => void } & Pick<WorkstationLinks, "openPage">) {
  const { one } = held;
  const studio = useStudio();
  const [chosen, setChosen] = useState<string>();
  const [started, setStarted] = useState(0);
  const [section, setSection] = useState<string>();
  const [part, setPart] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string>();
  const ready = one.takes.filter((take) => take.state === "ready");
  // One that comes in is shown at once, unless another is playing: it never cuts into that.
  const playing = useRef(false);
  const [newest, setNewest] = useState(ready.at(-1)?.id);
  if (ready.at(-1)?.id !== newest) {
    setNewest(ready.at(-1)?.id);
    if (!playing.current) setChosen(undefined);
  }
  const take = ready.find((each) => each.id === chosen) ?? ready.at(-1);
  const start = (id: string) => (setChosen(id), setStarted((now) => now + 1));
  const remove = () => {
    studio("remove", { id: one.id }).then(
      () => openPage("music-studio"),
      (error: unknown) => setWrong(errorText(error)),
    );
  };
  return (
    <>
      <header className="ms-top">
        <Button look="quiet" className="ms-back" onClick={() => openPage("music-studio")}>
          ‹ All songs
        </Button>
        <Title key={one.title} held={held} />
        {one.sample ? null : <Remove onRemove={remove} />}
        {toggle}
      </header>
      {one.sample ? (
        <SampleNote onRemove={remove}>A plan, and the free sketch of it. Press play, or change something and make another.</SampleNote>
      ) : null}
      {(held.problem ?? wrong) === undefined ? null : <Problem onClose={() => (held.dismiss(), setWrong(undefined))}>{held.problem ?? wrong}</Problem>}
      <Announce>{one.takes.at(-1)?.state === "ready" ? `${nameOf(one.takes.at(-1)!)} is here.` : ""}</Announce>
      {one.plan === null ? (
        <div className="ms-none">
          <h3>{busy ? "Producer is writing the plan" : "No plan yet"}</h3>
          <p className="ms-soft">{busy ? "It shows up here, with its sections, chords and lyrics. A free sketch of it comes right after." : "Tell Producer what you want to hear, or write the plan by hand."}</p>
          {busy ? null : (
            <div className="ms-actions">
              <Button onClick={onTalk}>Talk to Producer</Button>
              <Button look="quiet" onClick={() => void held.rewrite(() => BLANK).catch((error: unknown) => setWrong(errorText(error)))}>
                Write it by hand
              </Button>
            </div>
          )}
        </div>
      ) : (
        <>
          <Player held={held} take={take} started={started} onPlay={setChosen} onPlaying={(now) => (playing.current = now)} onTake={start} onSection={setSection} onSketch={() => void held.make({ model: "sketch", part: null, follows: false, price: 0 })} />
          <div className="ms-two">
            <Takes held={held} on={take?.id} onTake={start} />
            <Maker held={held} part={part} onPart={setPart} />
          </div>
          <PlanEditor held={held} open={section} onOpen={setSection} />
        </>
      )}
    </>
  );
}

/** The song's name, changed where it stands. */
function Title({ held }: { held: Held }) {
  const [typed, setTyped] = useState(held.one.title);
  const save = () => (typed.trim() === "" ? setTyped(held.one.title) : typed === held.one.title ? undefined : held.rename(typed));
  return (
    <h2>
      <input
        className="ms-title"
        aria-label="Name of the song"
        value={typed}
        maxLength={MOST.title}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") setTyped(held.one.title);
        }}
      />
    </h2>
  );
}
function Remove({ onRemove }: { onRemove: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <Button look={sure ? "danger" : "quiet"} onClick={() => (sure ? onRemove() : setSure(true))} onBlur={() => setSure(false)}>
      {sure ? "Delete it and its takes?" : "Delete song"}
    </Button>
  );
}
