/** The page: a box to have a song planned, every song as a gallery, newest change first, and ideas to start from. */
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { Button, Loading, Problem, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { toSay, useAsking, useKept, useList, useSound, useStudio } from "./api";
import { briefOf, KINDS, Make } from "./make";
import type { Line } from "./rules";
import { Mark, newest, standing } from "./words";

/** With this many, a list needs a search. */
const MANY = 6;
/** The gallery starts with this many, so the ideas are in reach. Whole lines at two, three, four and six across. */
const FIRST = 12;
const IDEAS = [
  { name: "A bakery’s jingle", kind: "jingle", text: "A jingle for a neighborhood bakery, cheerful, with a hook you hum all day" },
  { name: "Music to work to", kind: "instrumental", text: "Calm music for working, piano and soft drums, 3 minutes" },
  { name: "A birthday song", kind: "song", text: "A happy birthday song for a friend who loves hiking and bad puns" },
];
/** How the list was left, for coming back to it. */
const left: { search: string; whole: boolean; opened?: string } = { search: "", whole: false };

/** `asking` starts in the box for a new song. */
export function ListView({ asking, openPage }: { asking: boolean } & Pick<WorkstationLinks, "openPage">) {
  const { value, failed, refresh } = useList();
  const studio = useStudio();
  const [text, setText] = useKept("music-studio.brief");
  const [kind, setKind] = useState("");
  /** Each new number puts the keyboard in the box. */
  const [start, setStart] = useState(0);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<string>();
  if (value === undefined) return failed === undefined ? <Loading /> : <Problem onRetry={refresh}>Your songs didn't load.</Problem>;

  const begin = async (blank: boolean) => {
    const one = (await studio("start", { brief: briefOf(text, kind), blank })).one!;
    if (!blank) toSay.set(one.id, one.brief);
    setText("");
    openPage("music-studio", one.id);
  };
  const press = (run: () => Promise<void>) => {
    setBusy(true);
    setWrong(undefined);
    run().catch((error: unknown) => {
      setBusy(false);
      setWrong(errorText(error));
    });
  };
  const choose = (next: string) => {
    setKind(next);
    setStart((n) => n + 1);
  };
  const byHand = (
    <Button disabled={busy} onClick={() => press(() => begin(true))}>
      Write the plan by hand
    </Button>
  );
  return (
    <>
      <Make kind={kind} onKind={choose} text={text} onText={setText} onSend={() => begin(false)} autoFocus={asking} start={start} />
      {failed === undefined ? null : <Problem onRetry={refresh}>This may be out of date.</Problem>}
      {wrong === undefined ? null : <Problem onClose={() => setWrong(undefined)}>{wrong}</Problem>}
      {value.songs.length === 0 ? (
        <div className="ms-nothing">
          <p>Your songs show up here. Producer, a teammate, turns your idea into a plan with chords, sections and lyrics. You hear a free sketch, and have a music model record it when you like it.</p>
          {byHand}
          <Button look="quiet" disabled={busy} onClick={() => press(async () => openPage("music-studio", (await studio("sample")).one!.id))}>
            {busy ? "One moment" : "Show me a sample"}
          </Button>
        </div>
      ) : (
        <Gallery songs={newest(value.songs)} onOpen={(id) => openPage("music-studio", id)} onPlayed={refresh}>
          {byHand}
        </Gallery>
      )}
      <section aria-labelledby="ms-ideas">
        <h3 id="ms-ideas">Start from an idea</h3>
        <ul className="ms-ideas">
          {IDEAS.map((idea) => (
            <li key={idea.name}>
              <div>
                <button
                  type="button"
                  onClick={() => {
                    setText(idea.text);
                    choose(idea.kind);
                  }}
                >
                  {idea.name}
                </button>
                <p>{idea.text}</p>
              </div>
              <svg viewBox="0 0 112 84" fill="none" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {KINDS.find((one) => one.id === idea.kind)!.drawn}
              </svg>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function Gallery({ songs, onOpen, onPlayed, children }: { songs: readonly Line[]; onOpen: (id: string) => void; onPlayed: () => void; children: ReactNode }) {
  const studio = useStudio();
  const asking = useAsking();
  const [search, setSearch] = useState(left.search);
  const [whole, setWhole] = useState(left.whole);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    left.search = search;
    left.whole = whole;
  });
  // Back on the song that was opened, once Workstation has put the keyboard on the page.
  useEffect(() => {
    const timer = setTimeout(() => {
      const card = [...(list.current?.querySelectorAll<HTMLElement>("[data-id]") ?? [])].find((one) => one.dataset.id === left.opened);
      left.opened = undefined;
      if (card && document.activeElement?.contains(card)) card.focus({ preventScroll: true });
    }, 60);
    return () => clearTimeout(timer);
  }, []);

  const words = search.trim().toLowerCase();
  const fitting = songs.filter((one) => one.title.toLowerCase().includes(words));
  const shown = whole || words !== "" ? fitting : fitting.slice(0, FIRST);

  // One plays at a time, whichever card it is of.
  const audio = useRef<HTMLAudioElement>(null);
  const [on, setOn] = useState<{ song: string; take: string }>();
  const [playing, setPlaying] = useState(false);
  const [refused, setRefused] = useState<string>();
  const sound = useSound(on?.take, false);
  const url = typeof sound === "object" ? sound.url : undefined;
  const play = () =>
    audio.current!.play().catch((error: unknown) => {
      if ((error as Error).name !== "AbortError") setRefused("Your browser didn't start the sound. Press play once more.");
    });
  useEffect(() => {
    if (url !== undefined) void play();
  }, [url]);
  const toggle = (line: Line) => {
    setRefused(undefined);
    if (on?.take !== line.play) {
      // The one before it stops at once, not when this one has loaded.
      audio.current!.pause();
      list.current!.style.setProperty("--at", "0");
      return setOn({ song: line.id, take: line.play! });
    }
    if (url === undefined) return;
    if (audio.current!.paused) void play();
    else audio.current!.pause();
  };
  const problem = sound === "lost" ? "That take's sound isn't there any more." : refused;
  return (
    <section aria-labelledby="ms-recent">
      <div className="ms-bar">
        <h3 id="ms-recent">Songs</h3>
        {songs.length < MANY ? null : <input type="search" className="wsp-field ms-search" aria-label="Search songs" placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)} />}
        {children}
      </div>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {/* A song's lyrics are on its page. */}
      <audio
        ref={audio}
        src={url}
        onPlay={() => {
          setPlaying(true);
          if (songs.some((one) => one.id === on!.song && one.unheard > 0)) void studio("edit", { id: on!.song, change: { do: "heard", take: on!.take } }).then(onPlayed, () => undefined);
        }}
        onPause={() => setPlaying(false)}
        onTimeUpdate={({ currentTarget: { currentTime, duration } }) => list.current?.style.setProperty("--at", String(currentTime / (duration || 1)))}
      />
      {shown.length === 0 ? (
        <p className="ms-soft" role="status">
          Nothing here matches.
        </p>
      ) : (
        <ul ref={list} className="ms-gallery">
          {shown.map((line) => {
            const here = on !== undefined && on.take === line.play;
            const sounds = here && playing;
            return (
              <li key={line.id}>
                <Shape line={line} on={here} />
                <button
                  type="button"
                  data-id={line.id}
                  onClick={() => {
                    left.opened = line.id;
                    onOpen(line.id);
                  }}
                >
                  <span title={line.title}>{line.title}</span>
                  <span className="ms-soft">{standing(line)}</span>
                </button>
                <Mark line={line} asks={asking.has(line.id)} />
                {line.play == null ? null : (
                  <button type="button" className="ms-listen" aria-label={`${sounds ? "Pause" : "Play"} ${line.title}`} data-on={sounds || undefined} data-waiting={(here && sound === undefined) || undefined} onClick={() => toggle(line)}>
                    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                      <path d={sounds ? "M4 3h3v10H4zM9 3h3v10H9z" : "M4.5 2.6v10.8L13.3 8z"} />
                    </svg>
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {shown.length === fitting.length ? null : (
        <Button className="ms-all" onClick={() => setWhole(true)}>
          Show all {fitting.length}
        </Button>
      )}
    </section>
  );
}

const TINTS = ["teal", "iris", "amber", "orchid", "mint", "coral"];
/** What a song looks like: its sections, each as wide as it is long and as tall as it is full. */
function Shape({ line, on }: { line: Line; on: boolean }) {
  const tint = TINTS[[...line.id].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 9_973, 7) % TINTS.length]!;
  return (
    <div className="ms-shot" aria-hidden="true" style={{ "--tint": `var(--team-${tint}-tile)` } as CSSProperties}>
      {(line.shape ?? []).length === 0 ? <i className="ms-flat" /> : line.shape!.map(([seconds, energy], at) => <i key={at} data-energy={energy} style={{ flexGrow: seconds }} />)}
      {on ? <i className="ms-head" /> : null}
    </div>
  );
}
