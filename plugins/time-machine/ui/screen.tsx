/** Time Machine itself, for its page and its sheet: a sample month until there is a real one, then the user's own. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Openers, useHeld, useReducedMotion, useStartAtTop } from "./shared/page";
import { PluginIcon } from "./shared/icon";
import { Announce, Button, Loading, Problem, Welcome } from "./shared/parts";
import { type HeldLinks, usePageLinks, usePast, useStoredLinks } from "./api";
import { Changed } from "./changed";
import { Day } from "./day";
import type { Names } from "./list";
import { type Failure, find, firstDay, type History, isEmpty, keyTarget, lastBy, leadsOf, ledTo, momentAt, since, startOfDay, stopsOf } from "./rules";
import { sampleMonth, sampleName } from "./sample";
import { Results } from "./search";
import { Trace } from "./trace";
import { Track } from "./track";
import { clock, fullDate, summaryOf } from "./words";
import "./time-machine.css";

/** The day kept in the page's address, and a way to change it. A sheet has none. */
export interface Address {
  readonly day?: number;
  readonly onDay?: (at: number | undefined) => void;
}

export function Screen({ sheet = false, openTask, ...address }: { sheet?: boolean } & Address & Openers) {
  const past = usePast();
  const links = useStoredLinks();
  const [sample, setSample] = useState<boolean>();
  const { history, progress } = past;
  const showing = history === undefined ? "loading" : (sample ?? (isEmpty(history) && !sampleHidden())) ? "sample" : isEmpty(history) ? "nothing" : "real";
  const top = useStartAtTop(showing);
  return (
    <div className="tm-root" ref={sheet ? top : undefined}>
      {past.failed === undefined ? null : <Problem onRetry={past.refresh}>{history === undefined ? "Your history didn’t load." : "This may be out of date. Teammates isn’t answering."}</Problem>}
      {history === undefined ? (
        past.failed === undefined ? (
          <>
            <Loading label="Reading your history" />
            {progress === undefined || progress.of < 2 ? null : (
              <p className="tm-quiet tm-reading">
                Reading conversation {Math.min(progress.done + 1, progress.of)} of {progress.of}
              </p>
            )}
          </>
        ) : null
      ) : showing === "sample" ? (
        <Sample
          {...address}
          real={!isEmpty(history)}
          onClose={() => {
            if (isEmpty(history)) hideSample();
            setSample(false);
          }}
        />
      ) : showing === "nothing" ? (
        <Welcome title="See what changed since any day" actions={<Button look="primary" autoFocus={sample === false} onClick={() => setSample(true)}>Show me a sample</Button>}>
          Once a teammate has work, this lists what was decided, finished and failed since the day you pick, and shows how things stood on it.
        </Welcome>
      ) : (
        <>
          {past.unread === 0 ? null : <Problem onRetry={past.refresh}>{past.unread === 1 ? "1 conversation" : `${past.unread} conversations`} couldn’t be read, so some days may miss things.</Problem>}
          {links.problem === undefined ? null : <Problem>{links.problem}</Problem>}
          <Machine history={history} links={links} nameOf={past.nameOf} openTask={openTask} {...address} />
          <footer className="tm-foot">
            <p>Rebuilt from what your conversations recorded. A deleted conversation takes its part with it.</p>
            <Button look="quiet" onClick={() => setSample(true)}>
              Show me a sample
            </Button>
          </footer>
        </>
      )}
    </div>
  );
}

const HIDDEN = "time-machine:sample-hidden";
/** Whether the sample was removed in this browser. It is only ever drawn, never stored, so that is all there is to keep. */
const sampleHidden = () => {
  try {
    return localStorage.getItem(HIDDEN) !== null;
  } catch {
    return false;
  }
};
const hideSample = () => {
  try {
    localStorage.setItem(HIDDEN, "1");
  } catch {
    // Without storage it is back the next time the sheet opens.
  }
};

function Sample({ real, onClose, ...address }: { real: boolean; onClose: () => void } & Address) {
  const history = useMemo(() => sampleMonth(Date.now()), []);
  return (
    <>
      <div className="tm-sample">
        <PluginIcon size={28} />
        <p>
          <strong>Sample.</strong> A made-up month, until your team has one of its own.
        </p>
        <Button onClick={onClose}>{real ? "Back to mine" : "Remove sample"}</Button>
      </div>
      <Machine history={history} links={usePageLinks()} nameOf={sampleName} sample {...address} />
    </>
  );
}

/** The time, moving on for a screen left open. */
function useNow(history: History, newest: number): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  // Also with every new read, and never before the last thing recorded: the app's clock can be ahead of this one.
  return useMemo(() => Math.max(Date.now(), newest), [tick, history, newest]);
}

/** Where the handle is, `null` for now, and ways to move it: at once, or gliding there. */
function useHandle(now: number, start: number) {
  const [at, setAt] = useState<number | null>(start);
  const [gliding, setGliding] = useState(false);
  const still = useReducedMotion();
  const frame = useRef(0);
  const here = useRef(now);
  here.current = at ?? now;
  const stop = useCallback(() => {
    cancelAnimationFrame(frame.current);
    setGliding(false);
  }, []);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const move = useCallback(
    (to: number | null) => {
      stop();
      setAt(to);
    },
    [stop],
  );
  const glide = useCallback(
    (to: number | null, ms: number) => {
      stop();
      if (still) return setAt(to);
      const [start, first, last] = [performance.now(), here.current, to ?? Date.now()];
      setGliding(true);
      const step = (time: number) => {
        const part = Math.min(1, Math.max(0, (time - start) / ms));
        if (part === 1) {
          setAt(to);
          setGliding(false);
          return;
        }
        // Slow, fast, slow: the day it leaves and the day it reaches can both be read.
        const eased = part < 0.5 ? 4 * part ** 3 : 1 - (-2 * part + 2) ** 3 / 2;
        setAt(first + (last - first) * eased);
        frame.current = requestAnimationFrame(step);
      };
      frame.current = requestAnimationFrame(step);
    },
    [still, stop],
  );
  return { at: at ?? now, past: at !== null, gliding, move, glide };
}

const GLIDE = 500;
const daysAgo = (now: number, days: number) => {
  const day = new Date(startOfDay(now));
  return day.setDate(day.getDate() - days);
};

function Machine({ history, links, nameOf, sample = false, openTask, day: addressed, onDay: onAddress }: { history: History; links: HeldLinks; nameOf: Names; sample?: boolean } & Address & Openers) {
  const stops = useMemo(() => stopsOf(history, links.links), [history, links.links]);
  const now = useNow(history, stops.at(-1)?.at ?? 0);
  const from = useMemo(() => firstDay(history, now), [history, now]);
  // Ready-made starts, as far as the history goes.
  const starts = [...([["Yesterday", 1], ["7 days", 7]] as const).map(([name, days]) => ({ name, at: daysAgo(now, days) })).filter((one) => one.at > from), { name: "All", at: from }];
  const usual = starts.length > 2 ? starts[1]!.at : from;
  // A day in the address is one to see as it stood. One the history doesn't reach is left alone.
  const linked = addressed !== undefined && addressed >= from && addressed < now ? addressed : undefined;
  const { at, past, gliding, move, glide } = useHandle(now, linked ?? usual);
  const [reading, setReading] = useState<"since" | "then">(linked === undefined ? "since" : "then");
  const [query, setQuery] = useState("");
  const [followed, setFollowed] = useState<string>();
  const [closed, setClosed] = useState<string>();
  const [choosing, setChoosing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const led = useMemo(() => ledTo(history, links.links), [history, links.links]);
  const all = useMemo(() => momentAt(history, links.links, now), [history, links.links, now]);
  const moment = useMemo(() => momentAt(history, links.links, at), [history, links.links, at]);
  const changed = useMemo(() => since(history, links.links, at, now), [history, links.links, at, now]);
  const found = useMemo(() => (query.trim() === "" ? undefined : find(history, query, from)), [history, query, from]);

  // Followed with a button, or the handle was put right on the words a failure goes back to.
  const pressed = history.failures.find((one) => one.key === followed);
  const here = useMemo(() => [...led].flatMap(([key, failures]) => (history.said.find((one) => one.key === key)?.at === at ? failures : []))[0], [history, led, at]);
  const failure = reading === "since" ? undefined : (pressed ?? (past && !gliding && here?.key !== closed ? here : undefined));
  const lead = failure === undefined ? undefined : leadsOf(history, links.links, failure)[0];

  /** Leave the card of a failure behind, a closed one too: from here on the handle decides. */
  const settle = (key?: string) => {
    setFollowed(key);
    setClosed(undefined);
    setChoosing(false);
  };
  const follow = (one: Failure) => {
    const back = leadsOf(history, links.links, one)[0];
    settle(one.key);
    setReading("then");
    setQuery("");
    setChoosing(back === undefined);
    const to = back === undefined ? one.at : Math.max(from, back.said.at);
    tell(to);
    glide(to, GLIDE);
  };
  const pick = (one: Failure, said: string | null) => {
    settle(one.key);
    links.link({ failure: one.key, said });
    const back = leadsOf(history, said === null ? links.links.filter((link) => link.failure !== one.key) : [{ failure: one.key, said }], one)[0];
    if (back !== undefined) glide(Math.max(from, back.said.at), GLIDE);
  };
  // Only a change of the address from outside, like Back, moves the handle: not one made here.
  const told = useRef(linked);
  const seen = useRef(linked);
  const tell = (to: number | undefined) => {
    if (to === told.current) return;
    told.current = to;
    onAddress?.(to);
  };
  useEffect(() => {
    if (linked === seen.current) return;
    seen.current = linked;
    if (linked === told.current) return;
    told.current = linked;
    settle();
    setQuery("");
    setReading(linked === undefined ? "since" : "then");
    move(linked ?? usual);
  });
  const slot = useHeld<HTMLDivElement>(dragging || gliding);
  const machine = useRef<HTMLDivElement>(null);
  /** What was pressed goes away, so the keyboard goes to the slider. */
  const toSlider = () => machine.current?.querySelector<HTMLElement>("[role=slider]")?.focus({ preventScroll: true });
  const close = () => {
    settle();
    setClosed(failure?.key);
    toSlider();
  };
  const onMove = (to: number | null) => {
    settle();
    move(to);
  };
  const onDay = (to: number) => {
    onMove(Math.max(from, to));
    tell(Math.max(from, to));
    setReading("then");
    setQuery("");
    toSlider();
    machine.current?.scrollIntoView?.({ block: "nearest" });
  };

  const change = lastBy(stops, at);
  const exact = past && change?.at === at ? change.words : undefined;
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const about = `${exact === undefined ? "" : `${exact.replace(/[.!?]$/, "")}. `}${reading === "since" ? `Since then: ${summaryOf(changed)}` : `${count(moment.decided.length, "decision", "decisions")}, ${count(moment.open.length, "open question", "open questions")}, ${count(moment.work.length, "task", "tasks")}.`}`;
  const day = past ? fullDate(at) : "now";
  // The start of a day is a day; any other time is a moment in it.
  const midnight = at === startOfDay(at);
  const choice = starts.find((one) => one.at === at)?.name;
  return (
    <div ref={machine} className="tm-machine" data-past={past || undefined}>
      <div className="tm-top">
        <header className="tm-head">
          <h2>
            {reading === "since" ? "Since " : ""}
            {past ? day : reading === "since" ? "now" : "Now"}
            {midnight || !past ? null : <span className="tm-clock">{clock(at)}</span>}
          </h2>
          <input type="search" className="tm-search" aria-label="Find a decision, question or task" placeholder="Find a decision, question or task" value={query} onChange={(event) => setQuery(event.target.value)} />
        </header>
        <div>
          <Track
            history={history}
            decided={all.decided}
            followed={failure === undefined || lead === undefined ? undefined : { failure, said: lead.said }}
            reading={reading}
            stops={stops}
            from={from}
            now={now}
            at={at}
            about={about}
            dragging={dragging}
            onDragging={setDragging}
            onMove={onMove}
          />
          <div className="tm-under">
            <p className="tm-key">
              <span>
                <svg viewBox="0 0 12 12" aria-hidden="true">
                  <rect className="tm-decided" x="2.5" y="2.5" width="7" height="7" rx="1" transform="rotate(45 6 6)" />
                </svg>
                Decided
              </span>
              <span>
                <svg viewBox="0 0 12 12" aria-hidden="true">
                  <circle className="tm-finished" cx="6" cy="6" r="4" />
                </svg>
                Finished
              </span>
              <span>
                <svg viewBox="0 0 12 12" aria-hidden="true">
                  <circle cx="6" cy="6" r="6" fill="var(--red)" />
                  <path d="M4 4l4 4m0-4l-4 4" stroke="var(--card)" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
                Failed
              </span>
            </p>
            <div className="tm-steps">
              <Button look="quiet" aria-label="Earlier change" title="Earlier change" disabled={at <= from} onClick={() => onMove(keyTarget("ArrowLeft", at, from, now, stops) ?? from)}>
                <Chevron left />
              </Button>
              <Button look="quiet" aria-label="Later change" title="Later change" disabled={!past} onClick={() => onMove(keyTarget("ArrowRight", at, from, now, stops) ?? null)}>
                <Chevron />
              </Button>
            </div>
          </div>
        </div>
      </div>
      {found !== undefined ? (
        <Results found={found} nameOf={nameOf} onDay={onDay} />
      ) : (
        <>
          <div className="tm-bar">
            <div className="tm-choice" role="group" aria-label="Show">
              <button
                type="button"
                aria-pressed={reading === "since"}
                onClick={() => {
                  setReading("since");
                  tell(undefined);
                  if (!past) onMove(usual);
                }}
              >
                What changed
              </button>
              <button type="button" aria-pressed={reading === "then"} onClick={() => {
                  setReading("then");
                  if (past) tell(at);
                }}
              >
                How it stood
              </button>
            </div>
            {reading === "since" ? (
              <div className="tm-choice" role="group" aria-label="Start from">
                {starts.map((one) => (
                  <button key={one.name} type="button" aria-pressed={choice === one.name} onClick={() => onMove(one.at)}>
                    {one.name}
                  </button>
                ))}
              </div>
            ) : (
              <Button look="quiet" disabled={!past} onClick={() => {
                  onMove(null);
                  tell(undefined);
                }}
              >
                Go to now
              </Button>
            )}
          </div>
          {reading === "since" ? (
            past ? (
              <Changed history={history} links={links.links} since={changed} from={at} now={now} sample={sample} nameOf={nameOf} onFollow={follow} onDay={onDay} openTask={openTask} />
            ) : (
              <p className="tm-nothing">Drag the handle back, or pick a start above, to see what changed since then.</p>
            )
          ) : (
            <>
              <div ref={slot}>
                {failure === undefined ? null : (
                  <Trace
                    focus={pressed !== undefined}
                    history={history}
                    failure={failure}
                    lead={lead}
                    arrived={!gliding}
                    choosing={choosing}
                    nameOf={nameOf}
                    onChoosing={(on) => {
                      setFollowed(failure.key);
                      setChoosing(on);
                    }}
                    onPick={(said) => pick(failure, said)}
                    onUnlink={() => pick(failure, null)}
                    onFailure={() => {
                      setFollowed(failure.key);
                      glide(failure.at, GLIDE);
                    }}
                    onClose={close}
                  />
                )}
              </div>
              {exact === undefined || lead?.said.at === at ? null : <p className="tm-exact">{exact}</p>}
              <Day moment={moment} at={at} past={past} moving={dragging || gliding} led={led} traced={gliding ? undefined : lead?.said.key} nameOf={nameOf} onFollow={follow} onGo={(to) => onDay(to)} openTask={openTask} />
            </>
          )}
        </>
      )}
      <Announce>{gliding || dragging ? "" : found !== undefined ? `${found.length} found.` : `${day}. ${about}`}</Announce>
    </div>
  );
}

function Chevron({ left = false }: { left?: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={left ? "M9 2.5 4.5 7 9 11.5" : "M5 2.5 9.5 7 5 11.5"} />
    </svg>
  );
}
