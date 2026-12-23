/**
 * What drives the games on screen: one clock for one game, or for two that play side by side. Each
 * tick goes to every game that is playing, and the next waits until all of them answered, so two
 * games never drift apart, and one that stops answering is noticed.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Ending, FIELD, heard, type Key, PACE, type Setting, type Told } from "./frame";

/** One game at the table. */
export interface Seat {
  /** Changes when another game sits down. */
  readonly id: string;
  readonly settings: readonly Setting[];
}
export type Phase =
  | { readonly at: "loading" }
  /** Its first picture is drawn, and it waits for a player. */
  | { readonly at: "waiting" }
  | { readonly at: "playing" }
  | { readonly at: "paused" }
  | { readonly at: "over"; readonly ending: Ending }
  | { readonly at: "broken"; readonly error: string };
export interface Table {
  readonly phases: readonly Phase[];
  /** Hand over seat `at`'s frame. */
  readonly attach: (at: number, frame: HTMLIFrameElement | null) => void;
  /** Play these seats: a waiting game starts, a finished one starts over. */
  readonly play: (seats: readonly number[], fresh?: boolean) => void;
  /** Seat a broken game again. */
  readonly reload: (at: number) => void;
  readonly pause: () => void;
  /** Go on with a paused round: seat `at`, or the seats last played. */
  readonly resume: (at?: number) => void;
  readonly playing: boolean;
  /** The seats last played, which `resume` goes on with. */
  readonly lately: () => readonly number[];
  readonly slow: boolean;
  readonly setSlow: (slow: boolean) => void;
  readonly press: (key: Key, down: boolean) => void;
  readonly point: (x: number, y: number, down?: boolean) => void;
  readonly release: () => void;
  /** How far into its round seat `at` is, in seconds. */
  readonly seconds: (at: number) => number;
}
export interface TableEvents {
  /** A round ended. `tuned` when a number moved while it was played. */
  readonly onOver?: (seat: number, ending: Ending, tuned: boolean) => void;
  readonly onBroken?: (seat: number, error: string) => void;
}

/** A game that hasn't answered for this long, in milliseconds, is stuck. One that is starting gets longer. */
const STUCK = 3_000;
const STUCK_STARTING = 8_000;
const STUCK_WORDS = "It got stuck and was stopped.";
/** A short run no one sees, to catch a game that breaks as soon as someone moves. */
const TRIAL: readonly (readonly Key[])[] = [["right"], ["down", "action"], ["left"], ["up", "second"], ["right", "action"], []];

interface Player {
  frame: HTMLIFrameElement | null;
  ready: boolean;
  /** Answers still to come, and since when. */
  owes: number;
  since: number;
  /** Answers of a round that was cut short, still to come. */
  stale: number;
  /** Answers of the trial run still to come. */
  trial: number;
  steps: number;
  tuned: boolean;
  settings: string;
}
const newPlayer = (): Player => ({ frame: null, ready: false, owes: 0, since: performance.now(), stale: 0, trial: 0, steps: 0, tuned: false, settings: "" });
const newSeed = () => Math.floor(Math.random() * 2 ** 31);
const NO_KEYS = { held: [], pressed: [], pointer: { x: FIELD.width / 2, y: FIELD.height / 2, down: false, pressed: false } } as const;

export function useTable(seats: readonly Seat[], events: TableEvents): Table {
  const [phases, setPhases] = useState<readonly Phase[]>(() => seats.map(() => ({ at: "loading" })));
  const now = useRef(phases);
  const players = useRef<Player[]>([]);
  while (players.current.length < seats.length) players.current.push(newPlayer());
  const latest = useRef({ seats, events });
  // Keeps what the listeners below read current, without listening again on every draw.
  useEffect(() => {
    latest.current = { seats, events };
  });
  const seed = useRef(newSeed());
  const hands = useRef({ held: new Set<Key>(), pressed: new Set<Key>(), pointer: { ...NO_KEYS.pointer, pressed: false, down: false } });
  const lately = useRef<readonly number[]>([]);
  // A key or button let go while nothing listens would stay down.
  const letGo = useCallback(() => {
    hands.current.held.clear();
    hands.current.pressed.clear();
    Object.assign(hands.current.pointer, { down: false, pressed: false });
  }, []);
  const [slow, setSlow] = useState(false);

  const enter = useCallback((at: number, phase: Phase) => {
    now.current = latest.current.seats.map((_, index) => (index === at ? phase : (now.current[index] ?? { at: "loading" })));
    setPhases(now.current);
  }, []);
  const tell = useCallback((at: number, message: Told) => {
    const player = players.current[at]!;
    player.frame?.contentWindow?.postMessage(message, "*");
    if ("settings" in message) return;
    if (player.owes === 0) player.since = performance.now();
    player.owes += 1;
  }, []);
  const round = useCallback(
    (at: number) => {
      const player = players.current[at]!;
      player.steps = 0;
      player.tuned = false;
      player.stale = player.owes;
      tell(at, { round: seed.current });
    },
    [tell],
  );
  const broke = useCallback(
    (at: number, error: string) => {
      const player = players.current[at]!;
      player.owes = 0;
      player.trial = 0;
      enter(at, { at: "broken", error });
      latest.current.events.onBroken?.(at, error);
    },
    [enter],
  );

  // Another game at a seat, or none any more: everything about the last one goes.
  const ids = seats.map((seat) => seat.id).join("\n");
  const seated = useRef(ids);
  if (seated.current !== ids) {
    const before = seated.current.split("\n");
    seated.current = ids;
    const fresh = seats.map((seat, at): Phase => (seat.id === before[at] ? (now.current[at] ?? { at: "loading" }) : { at: "loading" }));
    seats.forEach((seat, at) => {
      if (seat.id !== before[at]) players.current[at] = { ...newPlayer(), frame: null };
    });
    now.current = fresh;
    setPhases(fresh);
  }

  const settle = useCallback(
    (at: number) => {
      const seat = latest.current.seats[at];
      const player = players.current[at];
      if (seat === undefined || player === undefined || !player.ready) return;
      const settings = JSON.stringify(seat.settings);
      if (settings === player.settings) return;
      const first = player.settings === "";
      player.settings = settings;
      tell(at, { settings: seat.settings });
      if (first) return;
      const { at: phase } = now.current[at]!;
      if (phase === "waiting") round(at);
      else if (phase === "playing" || phase === "paused") {
        player.tuned = true;
        if (phase === "paused") tell(at, { steps: 0, input: NO_KEYS });
      }
    },
    [tell, round],
  );
  const wanted = JSON.stringify(seats.map((seat) => seat.settings));
  // A number moved: tell the running games.
  useEffect(() => {
    latest.current.seats.forEach((_, at) => settle(at));
  }, [wanted, settle]);

  const over = useCallback(
    (at: number, ending: Ending) => {
      if (!now.current.some((phase, other) => other !== at && phase.at === "playing")) letGo();
      enter(at, { at: "over", ending });
      latest.current.events.onOver?.(at, ending, players.current[at]!.tuned);
    },
    [enter, letGo],
  );
  // Hears the games, and stops one that no longer answers.
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      latest.current.seats.forEach((_, at) => {
        const player = players.current[at]!;
        const said = heard(event, player.frame);
        const phase = now.current[at]?.at;
        if (said === undefined || phase === "broken") return;
        if ("error" in said) return broke(at, said.error);
        if ("ready" in said) {
          if (player.ready) return;
          player.ready = true;
          settle(at);
          tell(at, { round: 1 });
          for (const held of TRIAL) tell(at, { steps: 60, input: { held, pressed: held, pointer: { x: 200 + held.length * 200, y: 250, down: held.length > 1, pressed: held.length > 1 } } });
          round(at);
          player.trial = TRIAL.length + 2;
          return;
        }
        if (player.owes === 0) return;
        player.owes -= 1;
        player.since = performance.now();
        if (player.trial > 0) {
          player.trial -= 1;
          if (player.trial === 0) {
            player.stale = 0;
            enter(at, { at: "waiting" });
          }
          return;
        }
        if (player.stale > 0) player.stale -= 1;
        // The last tick before a pause can end the round, and the game says so only once.
        else if (said.over !== undefined && (phase === "playing" || phase === "paused")) over(at, said.over);
      });
    };
    window.addEventListener("message", listen);
    // A stuck game never answers, so something else has to notice. A hidden page's games rest.
    const watch = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      latest.current.seats.forEach((_, at) => {
        const player = players.current[at]!;
        const quiet = performance.now() - player.since;
        // Its frame goes with the phase, and the worker with the frame.
        if (player.frame !== null && now.current[at]?.at !== "broken" && (player.ready ? player.owes > 0 && quiet > STUCK : quiet > STUCK_STARTING)) broke(at, STUCK_WORDS);
      });
    }, 500);
    return () => {
      window.removeEventListener("message", listen);
      clearInterval(watch);
    };
  }, [broke, enter, over, round, settle, tell]);

  const playing = phases.some((phase) => phase.at === "playing");
  // The clock, only while something is played.
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let owed = 0;
    let next = 0;
    const tick = (time: number) => {
      next = requestAnimationFrame(tick);
      const live = now.current.flatMap((phase, at) => (phase.at === "playing" ? [at] : []));
      // Behind by more than a tenth of a second, the game slows down instead of jumping.
      owed = Math.min(owed + ((time - last) / 1_000) * PACE * (slow ? 0.4 : 1), 6);
      last = time;
      if (live.some((at) => players.current[at]!.owes > 0)) return;
      const steps = Math.floor(owed);
      if (steps === 0) return;
      owed -= steps;
      const { held, pressed, pointer } = hands.current;
      const input = { held: [...held], pressed: [...pressed], pointer: { ...pointer } };
      for (const at of live) {
        players.current[at]!.steps += steps;
        tell(at, { steps, input });
      }
      pressed.clear();
      pointer.pressed = false;
    };
    next = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(next);
  }, [playing, slow, tell]);

  return useMemo(
    (): Table => ({
      phases,
      playing,
      slow,
      setSlow,
      attach: (at, frame) => {
        const player = (players.current[at] ??= newPlayer());
        if (frame !== null && player.frame !== frame) players.current[at] = { ...newPlayer(), frame };
      },
      play: (which, fresh = true) => {
        if (fresh && which.some((at) => now.current[at]?.at !== "waiting")) seed.current = newSeed();
        letGo();
        lately.current = which;
        now.current.forEach((phase, at) => {
          if (which.includes(at)) {
            if (phase.at === "loading" || phase.at === "broken") return;
            if (phase.at !== "waiting" || fresh) round(at);
            enter(at, { at: "playing" });
          } else if (phase.at === "playing") enter(at, { at: "paused" });
        });
      },
      reload: (at) => {
        players.current[at] = newPlayer();
        enter(at, { at: "loading" });
      },
      pause: () => {
        letGo();
        now.current.forEach((phase, at) => phase.at === "playing" && enter(at, { at: "paused" }));
      },
      lately: () => lately.current,
      resume: (wanted) => {
        const paused = now.current.flatMap((phase, at) => (phase.at === "paused" ? [at] : []));
        const last = paused.filter((at) => lately.current.includes(at));
        // A seat that another one's round left behind goes on alone.
        const which = wanted !== undefined && !last.includes(wanted) ? [wanted] : last.length > 0 ? last : paused.slice(0, 1);
        if (which !== last) {
          letGo();
          lately.current = which;
          now.current.forEach((phase, at) => phase.at === "playing" && enter(at, { at: "paused" }));
        }
        for (const at of which) if (paused.includes(at)) enter(at, { at: "playing" });
      },
      press: (key, down) => {
        const { held, pressed } = hands.current;
        if (down && !held.has(key)) pressed.add(key);
        down ? held.add(key) : held.delete(key);
      },
      point: (x, y, down) => {
        const { pointer } = hands.current;
        Object.assign(pointer, { x, y });
        if (down === undefined) return;
        if (down && !pointer.down) pointer.pressed = true;
        pointer.down = down;
      },
      release: letGo,
      seconds: (at) => (players.current[at]?.steps ?? 0) / PACE,
    }),
    [phases, playing, slow, enter, round, letGo],
  );
}

const NAMED: Readonly<Record<string, Key>> = { ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right", ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down", Space: "action", KeyX: "second" };
/** The game's button a keyboard key stands for. */
export const keyOf = (code: string): Key | undefined => (Object.hasOwn(NAMED, code) ? NAMED[code] : undefined);
