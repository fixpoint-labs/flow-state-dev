/** The plant itself. It moves only when what it shows has changed. */
import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "./shared/page";
import { BOX, type LeafShape, type Pose, poseOf, shapesOf, step } from "./pose";
import type { Look } from "./rules";

/** The pose on its way to `target`, frame by frame. The first one is simply there. */
function useEased(target: Pose): Pose {
  const still = useReducedMotion();
  const [pose, setPose] = useState(target);
  const now = useRef({ at: [...target], speed: target.map(() => 0) });
  const key = target.join();
  useEffect(() => {
    const { at, speed } = now.current;
    const land = () => {
      now.current = { at: [...target], speed: target.map(() => 0) };
      setPose(target);
    };
    if (at.join() === key) return;
    // A hidden window gets no frames, so it is simply there when they look.
    if (still || document.hidden) return land();
    let last: number | undefined;
    let frame = requestAnimationFrame(function draw(time) {
      const passed = last === undefined ? 1 / 60 : (time - last) / 1000;
      last = time;
      if (passed > 0.5) return land();
      let moving = true;
      for (let left = passed; left > 0; left -= 1 / 120) moving = step(at, speed, target, Math.min(left, 1 / 120));
      if (!moving) return land();
      setPose([...at]);
      frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is `target`, by value.
  }, [key, still]);
  return pose;
}

/** Decorative: the words beside it say the same. Without a `look` only the pot is drawn. */
export function Plant({ look, width }: { look: Look | undefined; width: number }) {
  return (
    <svg aria-hidden="true" className="op-plant" data-curled={look?.curled} data-leaves={look?.leaves} data-flowers={look?.flowers} viewBox={`0 0 ${BOX.width} ${BOX.height}`} width={width} height={(width * BOX.height) / BOX.width}>
      {look === undefined ? null : <Growth look={look} />}
      <path className="op-pot" d="M17 98h38l-4.2 24.5a4 4 0 0 1-4 3.5H25.2a4 4 0 0 1-4-3.5z" />
      <path className="op-pot-shade" d="M44 98h11l-4.2 24.5a4 4 0 0 1-4 3.5h-6.5z" />
      <rect className="op-rim" x="13.5" y="92" width="45" height="8" rx="2.5" />
    </svg>
  );
}

const PETALS = [0, 72, 144, 216, 288];

function Growth({ look }: { look: Look }) {
  const { stem, leaves, flowers } = shapesOf(useEased(poseOf(look)));
  const leaf = ({ blade, shade, rib, curl }: LeafShape, i: number) => (
    <g key={i} style={{ ["--curl" as string]: `${Math.round(curl * 100)}%` }}>
      <path className="op-blade" d={blade} />
      <path className="op-shade" d={shade} />
      <path className="op-rib" d={rib} />
    </g>
  );
  return (
    <>
      {flowers.map(({ stalk }, i) => (
        <path key={i} className="op-stalk" d={stalk} />
      ))}
      <path className="op-stem" d={stem} />
      {leaves.filter((one) => one.curl < 0.5).map(leaf)}
      {flowers.map(({ x, y, size }, i) => (
        <g key={i} transform={`translate(${x} ${y}) rotate(${i * 25}) scale(${size})`}>
          {PETALS.map((turn) => (
            <ellipse key={turn} className="op-petal" cx="0" cy="-3.6" rx="2.7" ry="3.4" transform={`rotate(${turn})`} />
          ))}
          <circle className="op-heart" r="1.9" />
        </g>
      ))}
      {/* Curled ones in front, where they are seen. */}
      {leaves.filter((one) => one.curl >= 0.5).map(leaf)}
    </>
  );
}
