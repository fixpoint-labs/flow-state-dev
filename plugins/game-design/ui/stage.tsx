/** One game on screen: its picture, what the player does to it, and what to press before, during and after a round. */
import { type KeyboardEvent, type PointerEvent, type ReactNode, type Ref, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import { Button, Loading } from "@flow-state-dev/workstation/plugin-ui";
import type { CodeRead } from "./api";
import { boxed, FIELD, type Key, SANDBOX } from "./frame";
import { seconds } from "./rules";
import { keyOf, type Table } from "./table";

export interface StageHandle {
  readonly focus: () => void;
}
export interface StageProps {
  readonly ref?: Ref<StageHandle>;
  readonly table: Table;
  /** Its seat at the table. */
  readonly at: number;
  /** The seat's id: another one is another game. */
  readonly id: string;
  readonly code: CodeRead;
  /** What a screen reader calls it. */
  readonly label: string;
  /** Start this game. */
  readonly onPlay: () => void;
  readonly playWords?: string;
  /** Under the words that say it broke. */
  readonly whenBroken?: ReactNode;
}

export function Stage({ ref, table, at, id, code, label, onPlay, playWords = "Play", whenBroken }: StageProps) {
  const field = useRef<HTMLDivElement>(null);
  const phase = table.phases[at] ?? { at: "loading" };
  const doc = useMemo(() => (code.code === undefined ? undefined : boxed(code.code)), [code.code]);
  useImperativeHandle(ref, () => ({ focus: () => field.current?.focus({ preventScroll: true }) }), []);
  const start = () => {
    onPlay();
    field.current?.focus({ preventScroll: true });
  };

  const onKey = (event: KeyboardEvent, down: boolean) => {
    if (event.target !== field.current || event.metaKey || event.ctrlKey || event.altKey) return;
    if (down && phase.at === "playing" && event.code === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      return table.pause();
    }
    if (down && !event.repeat && event.code === "Enter") {
      event.preventDefault();
      return phase.at === "paused" ? table.resume(at) : phase.at === "playing" ? undefined : start();
    }
    const key = keyOf(event.code);
    if (key === undefined || phase.at !== "playing") return;
    event.preventDefault(); // Arrows and Space would scroll the page.
    table.press(key, down);
  };
  const point = (event: PointerEvent, down?: boolean) => {
    if (phase.at !== "playing") return;
    const box = field.current!.getBoundingClientRect();
    if (down === true) field.current!.setPointerCapture(event.pointerId);
    table.point(((event.clientX - box.left) / box.width) * FIELD.width, ((event.clientY - box.top) / box.height) * FIELD.height, down);
  };

  // Leaving for another window mid-round would lose it.
  const { pause } = table;
  useEffect(() => {
    const hidden = () => document.visibilityState === "hidden" && pause();
    document.addEventListener("visibilitychange", hidden);
    return () => document.removeEventListener("visibilitychange", hidden);
  }, [pause]);

  return (
    <div className="gd-stage" data-phase={phase.at}>
      <div
        ref={field}
        className="gd-screen"
        role="group"
        aria-roledescription="game"
        aria-label={`${label}. ${phase.at === "playing" ? "Playing. Escape pauses." : "Enter plays."}`}
        tabIndex={0}
        onKeyDown={(event) => onKey(event, true)}
        onKeyUp={(event) => onKey(event, false)}
        onBlur={table.release}
        onPointerDown={(event) => point(event, true)}
        onPointerMove={(event) => point(event)}
        onPointerUp={(event) => point(event, false)}
        onPointerCancel={(event) => point(event, false)}
      >
        {doc === undefined || phase.at === "broken" ? null : <iframe key={id} ref={(frame) => table.attach(at, frame)} title={label} sandbox={SANDBOX} srcDoc={doc} tabIndex={-1} />}
        {code.failed ? (
          <Veil>
            <p>The game didn’t load.</p>
            <Button onClick={code.retry}>Try again</Button>
          </Veil>
        ) : phase.at === "loading" ? (
          <Veil>
            <Loading label="Loading the game" />
          </Veil>
        ) : phase.at === "waiting" ? (
          <Veil clear>
            <Button look="primary" className="gd-play" onClick={start}>
              <PlayMark /> {playWords}
            </Button>
          </Veil>
        ) : phase.at === "paused" ? (
          <Veil clear>
            <Button
              look="primary"
              className="gd-play"
              onClick={() => {
                table.resume(at);
                field.current?.focus({ preventScroll: true });
              }}
            >
              <PlayMark /> Resume
            </Button>
          </Veil>
        ) : phase.at === "over" ? (
          <Veil clear>
            <p className="gd-result" role="status">
              <strong>{phase.ending.won ? "Won" : "Lost"}</strong> after {seconds(phase.ending.seconds)}
              {phase.ending.score === undefined || Math.round(phase.ending.score) === Math.round(phase.ending.seconds) ? null : `, score ${Math.round(phase.ending.score * 100) / 100}`}
            </p>
            <Button look="primary" className="gd-play" onClick={start}>
              <PlayMark /> Play again
            </Button>
          </Veil>
        ) : phase.at === "broken" ? (
          <Veil>
            <p role="alert">
              <strong>This game broke.</strong> {phase.error}
            </p>
            <div className="gd-line">
              {whenBroken}
              <Button onClick={() => table.reload(at)}>Try again</Button>
            </div>
          </Veil>
        ) : null}
      </div>
      <Pad table={table} />
    </div>
  );
}

const Veil = ({ clear, children }: { clear?: boolean; children: ReactNode }) => (
  <div className="gd-veil" data-clear={clear}>
    {children}
  </div>
);
export const PlayMark = () => (
  <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
    <path d="M2.5 1.2v9.600l8-4.800z" fill="currentColor" />
  </svg>
);

const PADS: readonly { readonly key: Key; readonly words: string; readonly sign: string }[] = [
  { key: "left", words: "Left", sign: "←" },
  { key: "right", words: "Right", sign: "→" },
  { key: "up", words: "Up", sign: "↑" },
  { key: "down", words: "Down", sign: "↓" },
  { key: "action", words: "Space", sign: "Space" },
  { key: "second", words: "X", sign: "X" },
];
/** Buttons for a touch screen, which has no arrow keys. Hidden by CSS elsewhere. */
function Pad({ table }: { table: Table }) {
  if (!table.playing) return null;
  return (
    <div className="gd-pad">
      {PADS.map(({ key, words, sign }) => (
        <button
          key={key}
          type="button"
          aria-label={words}
          onPointerDown={(event) => {
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            table.press(key, true);
          }}
          onPointerUp={() => table.press(key, false)}
          onPointerCancel={() => table.press(key, false)}
        >
          {sign}
        </button>
      ))}
    </div>
  );
}

/** Pause, start over, slow down. The same for one game and for two. */
export function Controls({ table, onRestart, children }: { table: Table; onRestart: () => void; children?: ReactNode }) {
  const begun = table.phases.some((phase) => phase.at === "playing" || phase.at === "paused");
  const paused = !table.playing && table.phases.some((phase) => phase.at === "paused");
  return (
    <div className="gd-controls">
      <Button disabled={!begun} onClick={() => (paused ? table.resume() : table.pause())}>
        {paused ? "Resume" : "Pause"}
      </Button>
      <Button disabled={!begun} onClick={onRestart}>
        Start over
      </Button>
      <Button aria-pressed={table.slow} onClick={() => table.setSlow(!table.slow)}>
        Slow motion
      </Button>
      {children}
    </div>
  );
}
