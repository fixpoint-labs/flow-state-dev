/** Pictures: one of a screen or an idea, and an idea laid over the screen as it is now. */
import { type CSSProperties, type ReactNode, useState } from "react";
import { usePicture } from "./api";
import type { Idea, Screen, Size } from "./rules";

/** A picture, or what stands in its place. `top` shows only the start of a tall one. */
export function Picture({ brainstorm, of, alt, size, top, none }: { brainstorm: string; of: string | null; alt: string; size: Size; top?: boolean; none?: string }) {
  const data = usePicture(brainstorm, of);
  return (
    <span className="ux-picture" data-size={size} data-top={top || undefined} data-loading={data === undefined || undefined}>
      {typeof data === "string" ? <img src={data} alt={alt} draggable={false} /> : data === null ? <span className="ux-picture-none">{none ?? "No picture"}</span> : null}
    </span>
  );
}

/** The idea and the screen as it is now, one over the other, with a line to drag between them. */
export function Compare({ brainstorm, idea, screen }: { brainstorm: string; idea: Idea; screen: Screen }) {
  // How much of the idea shows, from the right.
  const [at, setAt] = useState(100);
  const now = usePicture(brainstorm, screen.id);
  const then = usePicture(brainstorm, idea.noPicture === null ? idea.id : null);
  const look = (to: number, word: string): ReactNode => (
    <button type="button" className="ux-tab" aria-pressed={at === to} onClick={() => setAt(to)}>
      {word}
    </button>
  );
  if (idea.noPicture !== null)
    return (
      <div className="wsp-note" data-tone="problem">
        <span>There is no picture of this idea. {idea.noPicture}</span>
      </div>
    );
  return (
    <figure className="ux-compare" data-size={screen.size}>
      <div className="ux-compare-bar">
        <div className="ux-tabs" role="group" aria-label="Which to show">
          {look(0, "Now")}
          {look(50, "Half and half")}
          {look(100, "Idea")}
        </div>
        <span className="ux-soft">Drag across the picture to compare.</span>
      </div>
      <div className="ux-compare-stage" style={{ "--at": `${100 - at}%`, aspectRatio: `${idea.width} / ${Math.max(idea.height, (screen.height / screen.width) * idea.width)}` } as CSSProperties}>
        {typeof now === "string" ? <img src={now} alt={`${screen.label}, as it is now`} draggable={false} /> : null}
        {typeof then === "string" ? (
          <span className="ux-compare-over">
            <img src={then} alt={`${screen.label}, with the idea: ${idea.title}`} draggable={false} />
          </span>
        ) : null}
        {now === null || then === null ? <span className="ux-picture-none">The picture didn't load.</span> : null}
        <span className="ux-compare-line" hidden={at === 0 || at === 100} />
        <input type="range" min={0} max={100} value={100 - at} aria-label="Compare the screen now with the idea" aria-valuetext={`${at}% idea`} onChange={(event) => setAt(100 - Number(event.target.value))} />
      </div>
    </figure>
  );
}
