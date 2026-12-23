/** The route: the desks and you on one line, the one that has the text marked, and a line back for each time it was sent back. */
import { useEffect, useState } from "react";
import { DESK, DESKS, nameOf, type Place, type Story } from "./rules";

/** The stops a text makes. The user's own draft has no plan to make. */
const stopsOf = (story: Story): readonly Place[] => [...DESKS.filter((desk) => story.yours === null || desk !== "pitch"), "done"];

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

/** `roomy` keeps space for a line back before there is one. */
export function Route({ story, roomy = false }: { story: Story; roomy?: boolean }) {
  const [ref, width] = useWidth();
  const stops = stopsOf(story);
  const { returns } = story;
  const levels = Math.min(Math.max(returns.length, roomy ? 1 : 0), 4);
  /** How low the line sits in the drawing. */
  const LINE = levels === 0 ? 14 : 48 + levels * 14;
  const x = (place: Place) => ((stops.indexOf(place) + 0.5) / stops.length) * width;
  const loop = (index: number) => {
    const { from, to } = returns[index]!;
    const [start, end] = [x(from === "you" ? "done" : from), x(to)];
    // Later ones go higher, so two between the same desks stay apart.
    const top = 14 + (levels - 1 - Math.min(index, 3)) * 14;
    const foot = LINE - 12;
    const over = (top - foot / 4) / 0.75;
    return { path: `M${start} ${foot}C${start} ${over} ${end} ${over} ${end} ${foot}`, badge: { x: (start + end) / 2, y: top }, end, foot };
  };
  const position = stops.indexOf(story.place);
  /** The furthest it has been. */
  const reached = Math.max(position, ...returns.map((one) => stops.indexOf(one.from === "you" ? "done" : one.from)));
  const short = width < 440;
  return (
    <div ref={ref} className="nr-route">
      <svg aria-hidden="true" width={width} height={LINE + 10} viewBox={`0 0 ${width} ${LINE + 10}`}>
        <line className="nr-line" x1={x(stops[0]!)} x2={x("done")} y1={LINE} y2={LINE} />
        <line className="nr-line" data-done x1={x(stops[0]!)} x2={x(story.place)} y1={LINE} y2={LINE} />
        {returns.map((one, index) => {
          const { path, badge, end, foot } = loop(index);
          return (
            <g key={index} className="nr-loop" data-fixed={one.fix !== null || undefined}>
              <path d={path} />
              <path d={`M${end - 4} ${foot - 6}L${end} ${foot}L${end + 4} ${foot - 6}`} />
              <circle cx={badge.x} cy={badge.y} r={9} />
              <text x={badge.x} y={badge.y + 4}>
                {index + 1}
              </text>
            </g>
          );
        })}
      </svg>
      <ol aria-label="Where it is" style={{ gridTemplateColumns: `repeat(${stops.length}, 1fr)` }}>
        {stops.map((place, index) => (
          // The user's own draft passes the writer by until something in it is wrong.
          <li key={place} data-state={index === position ? "here" : index <= reached && !(place === "write" && story.draft?.by === "you") ? "past" : "ahead"} aria-current={index === position ? "step" : undefined}>
            <b aria-hidden="true" />
            {place === "done" ? "You" : short && place === "check" ? "Check" : short && place === "copy" ? "Edit" : DESK[place].step}
          </li>
        ))}
      </ol>
    </div>
  );
}

export const times = (count: number) => (count === 1 ? "once" : count === 2 ? "twice" : `${count} times`);

/** Why it was sent back: the words, what is wrong with them, and what was done about it. */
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
            {one.about.map(({ quote, reason }, at) => (
              <p key={at}>
                {quote === "" ? null : <q>{quote}</q>} {reason}
              </p>
            ))}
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
