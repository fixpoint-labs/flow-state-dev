/** Plays a song's takes: its sections as blocks over the sound, a playhead through both, and the lyrics as they are sung. */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Problem } from "@flow-state-dev/workstation/plugin-ui";
import { type Held, type Sound, useSound } from "./api";
import { clock, type Heard, isOld, lengthOf, nameOf, type Plan, sameMoment, sketchOf, type Span, spansOf, spread, type Take } from "./rules";
import { sungIn } from "./sung";

const Drawn = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const Solid = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
    <path d={d} />
  </svg>
);
export const Star = ({ on }: { on: boolean }) => {
  const d = "M8 1.9l1.9 3.9 4.2.6-3 3 .7 4.2L8 11.6l-3.8 2 .7-4.2-3-3 4.2-.6z";
  return on ? <Solid d={d} /> : <Drawn d={d} />;
};

/** The sections as blocks, each as wide as it is long and as tall as it is full. */
export function Arrangement({ spans, lasts, now, onPick, says }: { spans: readonly Span[]; lasts: number; now?: string; onPick: (span: Span) => void; says: string }) {
  return (
    <ol className="ms-arrangement" aria-label="Sections">
      {spans.map((span) => (
        <li key={span.section.id} style={{ width: `${((span.to - span.from) / lasts) * 100}%` }}>
          <button type="button" aria-current={now === span.section.id || undefined} data-energy={span.section.energy} title={`${span.section.name}, ${clock(span.from)} to ${clock(span.to)}. ${says}`} onClick={() => onPick(span)}>
            <span>{span.section.name}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}
const Wave = memo(function Wave({ peaks }: { peaks: readonly number[] }) {
  return (
    <svg className="ms-wave" viewBox={`0 0 ${peaks.length * 3} 100`} preserveAspectRatio="none" aria-hidden="true">
      <path d={peaks.map((peak, at) => `M${at * 3 + 1.5} ${50 - Math.max(1.5, peak * 48)}V${50 + Math.max(1.5, peak * 48)}`).join("")} />
    </svg>
  );
});

export interface PlayerProps {
  readonly held: Held;
  /** What to play; nothing when no take is there. */
  readonly take: Take | undefined;
  /** Counts the presses, outside the player, that start it. */
  readonly started: number;
  readonly onPlay: (take: string) => void;
  readonly onPlaying: (playing: boolean) => void;
  /** Go to another take and play it. */
  readonly onTake: (take: string) => void;
  readonly onSketch: () => void;
  readonly onSection: (id: string) => void;
}
export function Player({ held, take, started, onPlay, onPlaying, onTake, onSketch, onSection }: PlayerProps) {
  const { one } = held;
  const audio = useRef<HTMLAudioElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const read = useSound(take?.id, take?.timed ?? false);
  const sound: Sound | undefined = read === "lost" ? undefined : read;
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [lasts, setLasts] = useState<number>();
  const [refused, setRefused] = useState<string>();
  const [loop, setLoop] = useState<string>();
  /** What was heard last, to go on from the same moment in the next take. */
  const left = useRef<{ heard: Heard; at: number; playing: boolean }>(undefined);
  /** The user pressed play on a sound that isn't here yet. */
  const wanted = useRef(false);

  const heard: Heard | undefined = useMemo(() => take && { plan: take.plan, part: take.part, lasts: lasts ?? take.seconds }, [take, lasts]);
  const shown: { plan: Plan; part: string | null; lasts: number } | undefined = heard ?? (one.plan === null ? undefined : { plan: one.plan, part: null, lasts: lengthOf(one.plan) });
  const spans = useMemo(() => (heard === undefined ? (one.plan === null ? [] : spansOf(one.plan)) : spread(heard)), [heard, one.plan]);
  const here = spans.findLast((span) => span.from <= at + 0.01);

  const draw = useCallback(() => {
    const now = audio.current?.currentTime ?? 0;
    const whole = audio.current?.duration || 1;
    root.current?.style.setProperty("--at", String(Math.min(1, now / whole)));
    setAt((was) => (Math.abs(was - now) >= 0.08 ? now : was));
  }, []);
  const moving = useRef({ spans, loop, heard });
  moving.current = { spans, loop, heard };
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const step = () => {
      const { spans, loop, heard } = moving.current;
      const over = spans.find((span) => span.section.id === loop);
      // Around again, unless the user went out of it.
      if (over !== undefined && audio.current!.currentTime >= over.to - 0.02 && audio.current!.currentTime < over.to + 0.5) audio.current!.currentTime = over.from;
      if (heard !== undefined) left.current = { heard, at: audio.current!.currentTime, playing: true };
      draw();
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [playing, draw]);

  const play = useCallback(() => {
    setRefused(undefined);
    audio.current!.play().catch((error: unknown) => {
      if ((error as Error).name !== "AbortError") setRefused("Your browser didn't start the sound. Press play once more.");
    });
  }, []);
  const making = one.takes.some((each) => each.state === "making" && each.model === "sketch");
  const toggle = () => {
    if (take === undefined) {
      wanted.current = true;
      return making ? undefined : onSketch();
    }
    if (sound === undefined) return;
    if (audio.current!.paused) play();
    else audio.current!.pause();
  };
  const seek = (to: number) => {
    if (audio.current === null || sound === undefined) return;
    audio.current.currentTime = to;
    if (heard !== undefined) left.current = { heard, at: to, playing: !audio.current.paused };
    draw();
  };
  // Another take goes on from the same place in the song, and plays on when the one before it did.
  const ready = () => {
    const whole = audio.current!.duration;
    const real = Number.isFinite(whole) && whole > 0 ? whole : take!.seconds;
    setLasts(real);
    const before = left.current;
    if (before !== undefined) audio.current!.currentTime = sameMoment(before.heard, before.at, { plan: take!.plan, part: take!.part, lasts: real });
    draw();
    if (wanted.current || before?.playing) play();
    wanted.current = false;
  };
  useEffect(() => setLasts(undefined), [take?.id]);
  const loaded = useRef(sound);
  loaded.current = sound;
  useEffect(() => {
    if (started === 0) return;
    // A take that isn't loaded yet plays once it is.
    if (loaded.current === undefined || audio.current!.readyState === 0) wanted.current = true;
    else play();
  }, [started, play]);

  const pressed = useRef(toggle);
  pressed.current = toggle;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== " " || event.defaultPrevented || event.repeat || (event.target as HTMLElement).closest?.("input:not([type=range]), textarea, select, button, a, summary, [role=log], [contenteditable=true], [role=dialog]")) return;
      event.preventDefault();
      pressed.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (shown === undefined) return null;
  const waiting = take !== undefined && read === undefined;
  const length = shown.lasts;
  const old = take !== undefined && isOld(take, one.plan);
  const current = old ? sketchOf(one) : undefined;
  return (
    <section ref={root} className="ms-player" aria-label="Player" data-playing={playing || undefined}>
      {/* The lyrics are on the page. */}
      <audio
        ref={audio}
        src={sound?.url}
        preload="auto"
        onLoadedMetadata={ready}
        onPlay={() => {
          setPlaying(true);
          onPlaying(true);
          if (take !== undefined) onPlay(take.id);
          if (take !== undefined && !take.heard) held.change({ do: "heard", take: take.id });
        }}
        onPause={() => {
          setPlaying(false);
          onPlaying(false);
          // A sound taken away for the next one pauses too, and that one goes on.
          if (left.current !== undefined && !audio.current?.ended && audio.current?.src === sound?.url) left.current.playing = false;
        }}
        onEnded={() => {
          const over = spans.find((span) => span.section.id === loop);
          if (over !== undefined) {
            seek(over.from);
            play();
          } else if (left.current !== undefined) left.current = { ...left.current, at: 0, playing: false };
          draw();
        }}
        onError={() => sound !== undefined && setRefused("Your browser can't play this file. You can still download it.")}
      />
      <div className="ms-transport">
        <Button look="primary" className="ms-play" aria-label={playing ? "Pause" : take === undefined ? "Play a sketch" : "Play"} title={playing ? "Pause (Space)" : "Play (Space)"} disabled={waiting || (take === undefined && making)} onClick={toggle}>
          {playing ? <Solid d="M4 3h3v10H4zM9 3h3v10H9z" /> : <Solid d="M4.5 2.6v10.8L13.3 8z" />}
        </Button>
        <div className="ms-playing">
          <strong>{take === undefined ? (making ? "Making a sketch…" : "No take yet") : nameOf(take)}</strong>
          <span className="ms-soft">{take === undefined ? "Press play for a free sketch" : waiting ? "Getting the sound…" : (here?.section.name ?? "")}</span>
        </div>
        <span className="ms-time">
          {clock(at)} <span className="ms-soft">/ {clock(length)}</span>
        </span>
        <Button look="quiet" aria-pressed={loop !== undefined} title={loop === undefined ? `Repeat ${here?.section.name ?? "this section"}` : "Stop repeating"} disabled={sound === undefined} onClick={() => setLoop(loop === undefined ? here?.section.id : undefined)}>
          <Drawn d="M3 7V6a2 2 0 0 1 2-2h7.5M10.5 2l2 2-2 2M13 9v1a2 2 0 0 1-2 2H3.5M5.5 14l-2-2 2-2" />
          {loop === undefined ? "Repeat section" : `Repeating ${spans.find((span) => span.section.id === loop)?.section.name ?? ""}`}
        </Button>
      </div>
      <div className="ms-strip">
        <Arrangement
          spans={spans}
          lasts={length}
          now={take === undefined ? undefined : here?.section.id}
          says={take === undefined ? "Show it in the plan." : "Play from here."}
          onPick={(span) => {
            if (take === undefined) return onSection(span.section.id);
            seek(span.from + 0.01);
            if (loop !== undefined) setLoop(span.section.id);
          }}
        />
        <div className="ms-sound">
          {sound === undefined || sound.peaks.length === 0 ? <i className="ms-flat" data-waiting={waiting || undefined} /> : <Wave peaks={sound.peaks} />}
          {take === undefined ? null : (
            <>
              <i className="ms-head" aria-hidden="true" />
              <input type="range" aria-label="Where in the song" aria-valuetext={`${clock(at)} of ${clock(length)}, ${here?.section.name ?? ""}`} min={0} max={length} step={0.1} value={Math.min(at, length)} disabled={sound === undefined} onChange={(event) => seek(Number(event.target.value))} />
            </>
          )}
        </div>
      </div>
      {read === "lost" ? <Problem>This take's sound isn't there any more. Delete the take, and make it again.</Problem> : null}
      {refused === undefined ? null : <Problem onClose={() => setRefused(undefined)}>{refused}</Problem>}
      {take === undefined ? null : <Lyrics take={take} sound={sound} at={at} here={here?.section.id} moving={playing || at > 0} />}
      {take === undefined ? null : (
        <div className="ms-actions">
          <Button aria-pressed={one.best === take.id} onClick={() => held.change({ do: "best", take: one.best === take.id ? null : take.id })}>
            <Star on={one.best === take.id} />
            {one.best === take.id ? "Favorite" : "Mark as favorite"}
          </Button>
          {sound === undefined ? null : (
            <a className="wsp-btn" href={sound.url} download={`${one.title.replace(/[^\p{L}\p{N} _-]/gu, "")} - ${nameOf(take)}.${take.mediaType === "audio/wav" ? "wav" : "mp3"}`}>
              Download
            </a>
          )}
          {old ? <span className="ms-soft">The plan has changed since.</span> : null}
          {current?.state === "ready" ? <Button onClick={() => onTake(current.id)}>Play {nameOf(current)}</Button> : null}
          {old && take.part === null && one.plan !== null ? (
            <Button look="quiet" onClick={() => void held.rewrite(() => take.plan).catch(() => undefined)}>
              Go back to this take's plan
            </Button>
          ) : null}
        </div>
      )}
    </section>
  );
}

/** The lyrics of what plays now. Where the maker said when each word is sung, the sung ones stand out. */
function Lyrics({ take, sound, at, here, moving }: { take: Take; sound: Sound | undefined; at: number; here: string | undefined; moving: boolean }) {
  const all = useMemo(() => sungIn(take.plan, take.part, sound?.words ?? []), [take, sound]);
  if (all.length === 0) return null;
  const now = all.find(({ section }) => section.id === here);
  const timed = now?.lines.some((line) => line.some((word) => word.from !== undefined));
  return (
    <div className="ms-lyrics" data-timed={(timed && moving) || undefined}>
      {now === undefined ? (
        <p className="ms-soft">{take.model === "sketch" ? "No lyrics here." : "Nobody sings here."}</p>
      ) : (
        now.lines.map((line, n) => (
          <p key={n}>
            {line.map((word, i) => (
              <span key={i} data-sung={(word.from !== undefined && word.from <= at + 0.05) || undefined}>
                {word.text}{" "}
              </span>
            ))}
          </p>
        ))
      )}
    </div>
  );
}
