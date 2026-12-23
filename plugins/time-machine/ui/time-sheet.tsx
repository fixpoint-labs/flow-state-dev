/** Time Machine (`teammates.sheets`): a sample month until there is a real one, then the user's own. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Openers, useReducedMotion, useStartAtTop } from "./shared/page";
import { PluginIcon } from "./shared/icon";
import { Announce, Button, Loading, Problem, Welcome } from "./shared/parts";
import { type HeldLinks, usePageLinks, usePast, useStoredLinks } from "./api";
import { Day } from "./day";
import { type Failure, firstDay, type History, isEmpty, keyTarget, lastBy, leadsOf, ledTo, momentAt, stopsOf } from "./rules";
import { sampleMonth, sampleName } from "./sample";
import { Prompt, Trace } from "./trace";
import { Track } from "./track";
import { clock, longDate, weekday } from "./words";
import "./time-machine.css";

export default function TimeSheet({ openTask }: Openers) {
  const past = usePast();
  const links = useStoredLinks();
  const [sample, setSample] = useState<boolean>();
  const { history, progress } = past;
  const showing = history === undefined ? "loading" : (sample ?? (isEmpty(history) && !sampleHidden())) ? "sample" : isEmpty(history) ? "nothing" : "real";
  return (
    <div className="tm-root" ref={useStartAtTop(showing)}>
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
          real={!isEmpty(history)}
          onClose={() => {
            if (isEmpty(history)) hideSample();
            setSample(false);
          }}
        />
      ) : showing === "nothing" ? (
        <Welcome title="Go back to any day" actions={<Button onClick={() => setSample(true)}>Show me a sample</Button>}>
          Nothing to rewind yet. Once a teammate has work, this shows every day of it: what was decided, what was open and how the work stood.
        </Welcome>
      ) : (
        <>
          {past.unread === 0 ? null : <Problem onRetry={past.refresh}>{past.unread === 1 ? "1 conversation" : `${past.unread} conversations`} couldn’t be read, so some days may miss things.</Problem>}
          {links.problem === undefined ? null : <Problem>{links.problem}</Problem>}
          <Machine history={history} links={links} nameOf={past.nameOf} openTask={openTask} />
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

function Sample({ real, onClose }: { real: boolean; onClose: () => void }) {
  const history = useMemo(() => sampleMonth(Date.now()), []);
  return (
    <>
      <div className="tm-sample">
        <PluginIcon size={36} />
        <p>
          Go back to any day and see your team’s work, decisions and open questions as they stood.
          <small>
            <strong>Sample.</strong> A made-up month.
          </small>
        </p>
        <Button onClick={onClose}>{real ? "Back to mine" : "Remove sample"}</Button>
      </div>
      <Machine history={history} links={usePageLinks()} nameOf={sampleName} />
    </>
  );
}

/** A time that moves on, for a screen left open. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Where the handle is, `null` for now, and ways to move it: at once, or gliding there. */
function useHandle(now: number) {
  const [at, setAt] = useState<number | null>(null);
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

const FOLLOW = 1_600;

function Machine({ history, links, nameOf, openTask }: { history: History; links: HeldLinks; nameOf: (id: string | undefined) => string | undefined } & Openers) {
  const now = useNow();
  const { at, past, gliding, move, glide } = useHandle(now);
  const [followed, setFollowed] = useState<string>();
  const [choosing, setChoosing] = useState(false);
  const from = useMemo(() => firstDay(history, now), [history, now]);
  const stops = useMemo(() => stopsOf(history, links.links), [history, links.links]);
  const led = useMemo(() => ledTo(history, links.links), [history, links.links]);
  const all = useMemo(() => momentAt(history, links.links, now), [history, links.links, now]);
  const moment = useMemo(() => momentAt(history, links.links, at), [history, links.links, at]);
  const ties = useMemo(() => [...led].flatMap(([key, failures]) => failures.map((failure) => ({ failure, said: history.said.find((one) => one.key === key)! }))), [history, led]);

  const failure = history.failures.find((one) => one.key === followed);
  const lead = failure === undefined ? undefined : leadsOf(history, links.links, failure)[0];
  const latest = history.failures.findLast((one) => one.at >= from);

  const follow = (one: Failure) => {
    const back = leadsOf(history, links.links, one)[0];
    setFollowed(one.key);
    setChoosing(back === undefined);
    glide(back === undefined ? one.at : Math.max(from, back.said.at), FOLLOW);
  };
  const pick = (one: Failure, said: string | null) => {
    links.link({ failure: one.key, said });
    setChoosing(false);
    const back = leadsOf(history, said === null ? links.links.filter((link) => link.failure !== one.key) : [{ failure: one.key, said }], one)[0];
    if (back !== undefined) glide(Math.max(from, back.said.at), FOLLOW / 2);
  };

  const change = lastBy(stops, at);
  const exact = past && change?.at === at ? change.words : undefined;
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const about = `${exact === undefined ? "" : `${exact}. `}${count(moment.decided.length, "decision", "decisions")}, ${count(moment.open.length, "open question", "open questions")}, ${count(moment.work.length, "task", "tasks")}.`;
  const earlier = keyTarget("ArrowLeft", at, from, now, stops);
  return (
    <div className="tm-machine" data-past={past || undefined} data-gliding={gliding || undefined}>
      <header className="tm-head">
        <h2>
          <span>{past ? weekday(at) : "Today"}</span>
          {longDate(at)}
        </h2>
        <p className="tm-now">
          <span className="tm-clock">{clock(at)}</span>
          {/* The card below says it larger. */}
          <span>{past ? (lead !== undefined && at === lead.said.at ? "" : exact) : "Drag back to any day"}</span>
        </p>
        <div className="tm-steps">
          <Button aria-label="Earlier change" title="Earlier change" disabled={at <= from} onClick={() => move(earlier ?? from)}>
            <Chevron left />
          </Button>
          <Button aria-label="Later change" title="Later change" disabled={!past} onClick={() => move(keyTarget("ArrowRight", at, from, now, stops) ?? null)}>
            <Chevron />
          </Button>
          <Button disabled={!past} onClick={() => glide(null, FOLLOW / 2)}>
            Now
          </Button>
        </div>
      </header>
      <Track
        history={history}
        decided={all.decided}
        ties={ties}
        followed={failure === undefined || lead === undefined ? undefined : { failure, said: lead.said }}
        stops={stops}
        from={from}
        now={now}
        at={at}
        about={about}
        onMove={move}
      />
      {failure !== undefined ? (
        <Trace
          history={history}
          failure={failure}
          lead={lead}
          arrived={!gliding}
          choosing={choosing}
          nameOf={nameOf}
          onChoosing={setChoosing}
          onPick={(said) => pick(failure, said)}
          onUnlink={() => pick(failure, null)}
          onFailure={() => glide(failure.at, FOLLOW / 2)}
          onClose={() => setFollowed(undefined)}
        />
      ) : latest === undefined ? null : (
        <Prompt failure={latest} lead={leadsOf(history, links.links, latest)[0]} onFollow={() => follow(latest)} />
      )}
      <Day moment={moment} at={at} past={past} led={led} nameOf={nameOf} onFollow={follow} onGo={(to) => glide(to, FOLLOW / 2)} openTask={openTask} />
      <Announce>{gliding || !past ? "" : `${weekday(at)} ${longDate(at)}. ${about}`}</Announce>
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
