/** The office on the page: its floors, a button over every desk, and the papers that fly between them. */
import { type CSSProperties, Fragment, type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Announce } from "./shared/parts";
import { useNow } from "./api";
import { Bot } from "./bot";
import { Floor, LIT, place, planOf, spot } from "./floor";
import { type Desk, deskOf, type Facts, type Flight, flights, from, isAbout, isGlad, keyOf, span } from "./rules";

/** Desks to a floor. More than nine and their names no longer fit. */
const PER_FLOOR = 9;
const FLY = 1_300;
const APART = 550;

/** The desks as they stand now. A task still in the air hasn't reached its desk yet. */
export function useDesks(facts: Facts | undefined, still: boolean): { desks: Desk[]; air: readonly Flight[]; land: (key: string) => void; now: number } {
  const now = useNow();
  const before = useRef<Facts["tasks"]>(undefined);
  const [air, setAir] = useState<readonly Flight[]>([]);
  const tasks = facts?.tasks;
  // Before the browser paints, so a desk never lights and goes dark again to wait for its paper.
  useLayoutEffect(() => {
    if (tasks === undefined) return;
    const next = still ? [] : flights(before.current, tasks);
    before.current = tasks;
    if (next.length > 0) setAir((all) => [...all, ...next.filter((one) => !all.some((other) => other.key === one.key))]);
  }, [tasks, still]);
  const land = useCallback((key: string) => setAir((all) => all.filter((one) => one.key !== key)), []);
  const desks = useMemo(() => {
    if (facts === undefined) return [];
    const coming = new Set(air.flatMap((one) => (one.kind === "handout" ? [one.key] : [])));
    const flying = facts.tasks.filter((task) => coming.has(`${keyOf(task)}/handout`));
    const handing = new Set(flying.map(from));
    const landed = { ...facts, handing, tasks: facts.tasks.filter((task) => !flying.includes(task)), waiting: facts.waiting.filter((one) => !flying.some((task) => isAbout(one, task))) };
    return facts.team.map((who) => deskOf(who, landed, now));
  }, [facts, air, now]);
  return { desks, air, land, now };
}

interface StageProps {
  readonly desks: readonly Desk[];
  readonly air: readonly Flight[];
  readonly onLand: (key: string) => void;
  readonly now: number;
  readonly chosen: string | undefined;
  readonly onChoose: (id: string, from: HTMLElement) => void;
  /** Where your own papers start. */
  readonly doorway: RefObject<HTMLElement | null>;
  /** The opened desk, drawn next to the one that was pressed. */
  readonly panel?: ReactNode;
}
export function Stage({ desks, air, onLand, now, chosen, onChoose, doorway, panel }: StageProps) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(700);
  useLayoutEffect(() => {
    const node = frame.current;
    if (node === null) return;
    const read = () => node.clientWidth > 0 && setWidth(node.clientWidth);
    read();
    const watch = new ResizeObserver(read);
    watch.observe(node);
    return () => watch.disconnect();
  }, []);
  // Below this the names no longer fit on the drawing, so the same desks make a list.
  const narrow = width < 480;
  const floors = useMemo(() => Array.from({ length: Math.max(1, Math.ceil(desks.length / PER_FLOOR)) }, (_, i) => desks.slice(i * PER_FLOOR, (i + 1) * PER_FLOOR)), [desks]);
  // By size alone, so a floor isn't drawn again when only what its desks do changes.
  const plans = useMemo(() => Array.from({ length: Math.max(1, Math.ceil(desks.length / PER_FLOOR)) }, (_, i) => planOf(Math.min(PER_FLOOR, desks.length - i * PER_FLOOR))), [desks.length]);
  const doneToday = desks.reduce((sum, desk) => sum + desk.doneToday, 0);
  // Clock hands move by the minute; the drawing needn't be told more often.
  const minute = Math.floor(now / 60_000) * 60_000;
  const middle = useCallback(
    (id: string): { x: number; y: number } | undefined => {
      const target = id === "you" ? doorway.current : frame.current?.querySelector(`[data-desk="${CSS.escape(id)}"]`);
      const home = frame.current?.getBoundingClientRect();
      if (target == null || home === undefined) return undefined;
      const box = target.getBoundingClientRect();
      return { x: box.left - home.left + box.width / 2, y: box.top - home.top + box.height * (id === "you" ? 0.5 : 0.42) };
    },
    [doorway],
  );

  return (
    <div className="of-stage" ref={frame} data-many={floors.length > 1 || undefined}>
      {narrow ? (
        <ul className="of-names of-list" aria-label="Desks">
          {desks.map((desk) => (
            <li key={desk.who.id}>
              <DeskButton desk={desk} now={now} chosen={chosen === desk.who.id} onChoose={onChoose} />
              {chosen === desk.who.id ? panel : null}
            </li>
          ))}
        </ul>
      ) : (
        floors.map((here, level) => (
          <Fragment key={level}>
            <div className="of-storey" style={{ aspectRatio: `${plans[level]!.box.width} / ${plans[level]!.box.height}` }}>
              <Floor desks={here} first={level * PER_FLOOR} plan={plans[level]!} ground={level === 0} doneToday={doneToday} now={minute} />
              <ul className="of-names" aria-label={floors.length > 1 ? `Floor ${level + 1}` : "Desks"}>
                {here.map((desk, i) => (
                  <li key={desk.who.id}>
                    <DeskButton desk={desk} now={now} over={over(plans[level]!, i)} chosen={chosen === desk.who.id} onChoose={onChoose} />
                  </li>
                ))}
              </ul>
            </div>
            {here.some((desk) => desk.who.id === chosen) ? panel : null}
          </Fragment>
        ))
      )}
      {air.map((flight, i) => (
        <Paper key={flight.key} flight={flight} delay={i * APART} middle={middle} onLand={onLand} />
      ))}
      <News desks={desks} />
    </div>
  );
}

/** Where a desk's button lies over the drawing. */
function over({ box, ...plan }: ReturnType<typeof planOf>, index: number): CSSProperties {
  const [x, y] = place(...spot({ box, ...plan }, index));
  const of = (value: number, whole: number) => `${(value / whole) * 100}%`;
  return { left: of(x - 58 - box.x, box.width), top: of(y - 84 - box.y, box.height), width: of(116, box.width), height: of(122, box.height) };
}

const STATE: Record<Desk["state"], string> = { needs: "Needs you", working: "At work", silent: "Not responding", waiting: "Waiting", stuck: "Stuck", free: "Free" };
export const stateWord = (desk: Desk) => STATE[desk.state];

/** A desk's name and what it is doing. With `over`, it lies on the drawing there; without, it brings its own face. */
function DeskButton({ desk, now, over, chosen, onChoose }: { desk: Desk; now: number; over?: CSSProperties; chosen: boolean; onChoose: (id: string, from: HTMLElement) => void }) {
  const long = desk.since !== undefined && desk.state !== "free" ? `, for ${span(now - desk.since)}` : "";
  const word = desk.state === "working" ? `At work: ${desk.line}` : desk.line;
  return (
    <button type="button" className="of-seat" data-desk={desk.who.id} data-state={desk.state} title={desk.line} aria-expanded={chosen} aria-controls={chosen ? "of-panel" : undefined} aria-label={`${desk.who.name}. ${word}${long}.`} style={over} onClick={(event) => onChoose(desk.who.id, event.currentTarget)}>
      {over === undefined ? <Face who={desk.who} mood={desk.state === "free" && !isGlad(desk) ? "asleep" : "awake"} lit={LIT.has(desk.state)} /> : null}
      <span className="of-plate">
        <span className="of-plate-name">{desk.who.name}</span>
        <span className="of-plate-line">{desk.line}</span>
        <Mark desk={desk} />
      </span>
    </button>
  );
}

const SIGNS: Partial<Record<Desk["state"], string>> = { needs: "?", stuck: "!", silent: "!" };
/** On the corner of a nameplate: it needs you, it is stuck, or it just finished. */
function Mark({ desk }: { desk: Desk }) {
  const kind = SIGNS[desk.state] !== undefined ? desk.state : isGlad(desk) ? "done" : undefined;
  return kind === undefined ? null : (
    <span className="of-mark" data-kind={kind}>
      {kind === "done" ? (
        <svg viewBox="0 0 16 16">
          <path d="M3 8.5l3.4 3.4L13 4.8" />
        </svg>
      ) : (
        SIGNS[desk.state]
      )}
    </span>
  );
}

/** A teammate's face on its own tile, with the lamp on or off. */
export const Face = ({ who, mood = "awake", lit }: { who: Desk["who"]; mood?: "awake" | "asleep"; lit?: boolean }) => (
  <svg className="of-face" data-lit={lit || undefined} viewBox="0 0 64 64" aria-hidden="true" style={{ "--tile": `var(--team-${who.color}-tile)` } as never}>
    <Bot face={who.face} mood={mood} />
  </svg>
);

/** One paper on its way, with its title. It lands by the clock, so a hidden window's papers land too. */
function Paper({ flight, delay, middle, onLand }: { flight: Flight; delay: number; middle: (id: string) => { x: number; y: number } | undefined; onLand: (key: string) => void }) {
  const node = useRef<HTMLDivElement>(null);
  const [wait] = useState(delay);
  useEffect(() => {
    const start = middle(flight.from);
    const end = middle(flight.to);
    if (start === undefined || end === undefined || node.current?.animate === undefined) {
      const now = setTimeout(() => onLand(flight.key), 0);
      return () => clearTimeout(now);
    }
    const lift = 50 + Math.hypot(end.x - start.x, end.y - start.y) * 0.22;
    const steps = Array.from({ length: 17 }, (_, i) => {
      const t = i / 16;
      const x = start.x + (end.x - start.x) * t;
      const y = start.y + (end.y - start.y) * t - Math.sin(Math.PI * t) * lift;
      return { transform: `translate(${x}px, ${y}px) translate(-50%, -50%)`, opacity: t === 0 || t === 1 ? 0 : 1 };
    });
    const flying = node.current.animate(steps, { duration: FLY, delay: wait, easing: "cubic-bezier(.45,.05,.4,1)", fill: "both" });
    // Cancelling rejects this, and nobody waits for it.
    flying.finished.catch(() => undefined);
    const landing = setTimeout(() => onLand(flight.key), wait + FLY);
    return () => {
      clearTimeout(landing);
      flying.cancel();
    };
  }, [flight, wait, middle, onLand]);
  return (
    <div ref={node} className="of-flight" data-kind={flight.kind} aria-hidden="true">
      <svg viewBox="0 0 26 32" width="26" height="32">
        <path d="M1.5 1.5h16l7 7v22h-23z" />
        {flight.kind === "done" ? <path className="of-flight-ink" d="M7 18l4.5 4.5 8 -9.5" /> : <path className="of-flight-ink" d="M6 14h13M6 19h13M6 24h8" />}
      </svg>
      <span>{flight.title}</span>
    </div>
  );
}

/** Says what changed, for someone who can't see the lamps. */
function News({ desks }: { desks: readonly Desk[] }) {
  const before = useRef(new Map<string, string>());
  const [said, setSaid] = useState("");
  useEffect(() => {
    // Once it settles: a desk whose paper just took off is only lit for an instant.
    const timer = setTimeout(() => {
      const news = desks.filter((desk) => {
        const was = before.current.get(desk.who.id);
        return was !== undefined && was !== `${desk.state} ${desk.line}` && desk.line !== "Free" && desk.line !== "Thinking";
      });
      before.current = new Map(desks.map((desk) => [desk.who.id, `${desk.state} ${desk.line}`]));
      if (news.length > 0) setSaid(news.map((desk) => `${desk.who.name}: ${desk.line}.`).join(" "));
    }, 300);
    return () => clearTimeout(timer);
  }, [desks]);
  return <Announce>{said}</Announce>;
}

