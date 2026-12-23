/** Where the show is: which step is lit, whether it is playing, and what has been given away so far. */
import { useCallback, useEffect, useRef, useState } from "react";
import { falls, type Plan, running, sceneOf } from "./rules";

export interface Show {
  /** The step on stage. */
  readonly at: number;
  /** At a stop: whether the light has found who it is waiting on. */
  readonly found: boolean;
  readonly playing: boolean;
  /** The furthest step played so far. */
  readonly seen: number;
  /** The stop or the end has been shown, so the screen may talk about it. */
  readonly told: boolean;
  readonly ended: boolean;
  /** Not played or walked yet since the screen opened. */
  readonly rested: boolean;
}

/** How long a line stays up: time to read it. */
const lineTime = (said: string) => Math.min(5_200, Math.max(1_700, 1_000 + said.length * 42));

/** A run that is over opens where it stopped. */
function atRest(plan: Plan): Show {
  const [first] = falls(plan);
  const at = first?.index ?? Math.max(0, plan.steps.length - 1);
  return { at, seen: at, found: true, playing: false, told: true, ended: first === undefined, rested: true };
}
const from = (at: number): Show => ({ at, seen: at - 1, found: false, playing: true, told: false, ended: false, rested: false });

export function useShow(plan: Plan) {
  const [show, setShow] = useState<Show>(() => (running(plan, Date.now()) ? from(0) : atRest(plan)));
  // A new run, started here or in another window, plays from the first step it changed.
  const run = plan.phase === "acting" ? plan.run : "";
  const last = useRef(run);
  useEffect(() => {
    if (run === last.current) return;
    last.current = run;
    if (run === "") return;
    const first = plan.steps.findIndex((step) => sceneOf(plan, step.id)?.state === "waiting");
    const changed = plan.steps.findIndex((step) => step.change !== null);
    setShow(from(Math.max(0, first !== -1 ? first : changed)));
  }, [run, plan]);

  const step = plan.steps[show.at];
  const scene = step && sceneOf(plan, step.id);
  const stops = falls(plan).some((fall) => fall.index === show.at);
  const last_ = plan.steps.length - 1;
  const state = scene?.state;
  const said = scene?.said ?? "";
  useEffect(() => {
    if (!show.playing || state === undefined || state === "waiting") return;
    const timer = setTimeout(() => {
      setShow((now) => {
        if (stops) return { ...now, seen: Math.max(now.seen, now.at), found: true, playing: false, told: true };
        if (now.at >= last_) return { ...now, seen: last_, playing: false, told: true, ended: true };
        return { ...now, at: now.at + 1, seen: Math.max(now.seen, now.at), found: false };
      });
    }, lineTime(said));
    return () => clearTimeout(timer);
  }, [show.playing, show.at, state, said, stops, last_]);

  /** Light step `at`, without playing on from it. */
  const go = useCallback(
    (at: number) => {
      const to = Math.min(last_, Math.max(0, at));
      setShow((now) => ({ ...now, at: to, seen: Math.max(now.seen, to), found: true, playing: false, told: now.told || falls(plan).some((fall) => fall.index <= to) || to === last_, ended: false, rested: false }));
    },
    [plan, last_],
  );
  const play = useCallback(() => setShow(from(0)), []);
  /** Pause, or go on from here: with the next step once this one has been told, stop or not. */
  const toggle = useCallback(() => setShow((now) => (now.playing ? { ...now, playing: false } : { ...now, playing: true, found: false, rested: false, at: now.found && now.at < last_ ? now.at + 1 : now.at })), [last_]);
  return { show, go, play, toggle };
}
