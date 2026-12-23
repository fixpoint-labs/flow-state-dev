/** The route: five desks and you on one line, the story on the one that has it, and a red loop for each time it went back. */
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { DESK, DESKS, nameOf, type Place, type Story } from "./rules";

const STOPS: readonly Place[] = [...DESKS, "done"];
/** How far above the line the story travels. */
const LIFT = 26;

/** The drawing's width in pixels, so lines and arrowheads keep their size at any width. */
function useWidth(): [(node: HTMLElement | null) => void, number] {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    if (node === null) return;
    const read = () => node.clientWidth > 0 && setWidth(node.clientWidth);
    read();
    const watch = new ResizeObserver(read);
    watch.observe(node);
    return () => watch.disconnect();
  }, [node]);
  return [setNode, width];
}

/** `tall` keeps space for loops before there is one. */
export function Route({ story, tall = false }: { story: Story; tall?: boolean }) {
  const [ref, width] = useWidth();
  /** How low the line sits in the drawing. */
  const LINE = tall || story.returns.length > 0 ? 118 : 54;
  const x = (place: Place) => ((STOPS.indexOf(place) + 0.5) / STOPS.length) * width;
  /** The loop of send-back `index`, `drop` lower for the story that travels it. */
  const loop = (index: number, drop = 0) => {
    const { from, to } = story.returns[index]!;
    const start = x(from === "you" ? "done" : from);
    const end = x(to);
    // Later loops go higher, so two between the same desks stay apart.
    const top = 26 - Math.min(index, 3) * 14 + drop;
    const base = LINE - LIFT - 22 + drop;
    // It leaves from the desk itself and comes down on the sheet of paper.
    const foot = drop === 0 ? LINE - 10 : LINE - LIFT;
    const over = top - 12;
    // Its number sits on it, further along for each loop between the same two desks.
    const t = 0.5 + 0.17 * story.returns.slice(0, index).filter((one) => one.from === from && one.to === to).length;
    const on = (a: number, b: number, c: number, d: number) => (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * d;
    return { path: `M${start} ${foot}C${start} ${over} ${end} ${over} ${end} ${base}`, badge: { x: on(start, start, end, end), y: on(foot, over, over, base) }, end, base };
  };

  const landing = useRef(story.landing);
  const [moved, setMoved] = useState(false);
  useEffect(() => {
    if (landing.current !== story.landing) setMoved(true);
    landing.current = story.landing;
  }, [story.landing]);

  const last = story.returns.length - 1;
  // It has just come back when nothing has been handed on since.
  const back = last >= 0 && story.returns[last]!.to === story.place && story.returns[last]!.fix === null;
  const at = x(story.place);
  const before = STOPS[Math.max(0, STOPS.indexOf(story.place) - 1)]!;
  const travel = back ? loop(last, 22).path : `M${x(before)} ${LINE - LIFT}L${at} ${LINE - LIFT}`;
  const position = STOPS.indexOf(story.place);
  /** The furthest it has been. */
  const reached = Math.max(position, ...story.returns.map((one) => (one.from === "you" ? STOPS.length - 1 : STOPS.indexOf(one.from))));
  const short = width < 440;

  return (
    <div ref={ref} className="nr-route" data-halted={story.halt !== null || undefined}>
      <svg aria-hidden="true" width={width} height={LINE + 10} viewBox={`0 0 ${width} ${LINE + 10}`}>
        <line className="nr-line" x1={x("pitch")} x2={x("done")} y1={LINE} y2={LINE} />
        <line className="nr-line" data-done x1={x("pitch")} x2={at} y1={LINE} y2={LINE} />
        {story.returns.map((one, index) => {
          const { path, badge, end, base } = loop(index);
          const fresh = index === last && back;
          return (
            <g key={index} className="nr-loop" data-fixed={one.fix !== null || undefined} data-draw={(fresh && moved) || undefined}>
              <path d={path} pathLength={1} />
              <path className="nr-head" d={`M${end - 5} ${base - 8}L${end} ${base}L${end + 5} ${base - 8}`} />
              <circle cx={badge.x} cy={badge.y} r={10} />
              <text x={badge.x} y={badge.y + 4}>
                {index + 1}
              </text>
            </g>
          );
        })}
      </svg>
      <span key={story.landing} aria-hidden="true" className="nr-copy" data-back={back || undefined} data-moved={moved || undefined} style={{ offsetPath: `path("${travel}")` } as CSSProperties}>
        <i />
        <i />
        <i />
      </span>
      <ol aria-label="Where the story is">
        {STOPS.map((place, index) => (
          <li key={place} data-state={index === position ? "here" : index <= reached ? "past" : "ahead"} aria-current={index === position ? "step" : undefined}>
            <b aria-hidden="true" />
            {place === "done" ? "You" : short && place === "check" ? "Check" : short && place === "copy" ? "Edit" : DESK[place].step}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The route in the space of a word, for the list. */
export function SmallRoute({ story }: { story: Story }) {
  const x = (place: Place) => 6 + STOPS.indexOf(place) * 16;
  return (
    <svg className="nr-small" width={92} height={26} viewBox="0 0 92 26" aria-hidden="true">
      {story.returns.map((one, index) => {
        const [from, to] = [x(one.from === "you" ? "done" : one.from), x(one.to)];
        return <path key={index} d={`M${from} 14C${from} ${2 - index} ${to} ${2 - index} ${to} 14`} />;
      })}
      {STOPS.map((place) => (
        <circle key={place} cx={x(place)} cy={19} r={place === story.place ? 4.5 : 2.5} data-state={STOPS.indexOf(place) <= STOPS.indexOf(story.place) ? "past" : undefined} data-here={place === story.place || undefined} />
      ))}
    </svg>
  );
}

export const times = (count: number) => (count === 1 ? "once" : count === 2 ? "twice" : `${count} times`);

/** Why it went back, on a slip: the words, the reason, and what was done about it. */
export function Slips({ story }: { story: Story }) {
  if (story.returns.length === 0) return null;
  return (
    <ul className="nr-slips" aria-label="Sent back">
      {[...story.returns.entries()].reverse().map(([index, one]) => (
        <li key={index} className="nr-slip" data-fixed={one.fix !== null || undefined}>
          <span className="nr-slip-n" aria-hidden="true">
            {index + 1}
          </span>
          <div>
            <h3>
              {nameOf(one.from)} sent it back to {nameOf(one.to)}
            </h3>
            {one.quote === "" ? null : <q>{one.quote}</q>}
            <p>{one.reason}</p>
            {one.fix === null ? null : (
              <p className="nr-fix">
                <strong>{nameOf(one.to)}:</strong> {one.fix}
              </p>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
