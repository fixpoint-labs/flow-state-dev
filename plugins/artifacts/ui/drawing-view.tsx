/** A drawing: its SVG as a picture, so nothing in it runs or loads. */
import { useMemo, useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import type { BuiltInProps } from "./kinds";

/** The SVG as a file of its own. Outside a page it needs the namespace, which models leave out. */
export function svgFile(svg: string): string {
  const start = svg.search(/<svg[\s/>]/i);
  const own = start < 0 ? svg : svg.slice(start);
  const tag = /^<svg[^>]*>/i.exec(own)?.[0] ?? "";
  return /\sxmlns=/.test(tag) ? own : own.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
}
/** The same, as an address. */
export const pictureOf = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgFile(svg))}`;

export function DrawingView({ content, title, fill, onProblem }: BuiltInProps) {
  const source = useMemo(() => pictureOf(content), [content]);
  const [large, setLarge] = useState(false);
  const [broken, setBroken] = useState(false);
  if (broken) return <p className="af-quiet">This drawing has a mistake in it, so it can’t be shown. Its source is under Edit.</p>;
  return (
    <div className="af-drawing" data-fill={fill || undefined}>
      <div className="af-canvas" data-large={large || undefined} tabIndex={large ? 0 : undefined} role={large ? "group" : undefined} aria-label={large ? `${title}, larger` : undefined}>
        <img
          src={source}
          alt={title}
          onError={() => {
            setBroken(true);
            onProblem?.("The drawing has a mistake in its SVG and can’t be shown.");
          }}
        />
      </div>
      <div className="af-strip">
        <Button look="quiet" aria-pressed={large} onClick={() => setLarge(!large)}>
          {large ? "Fit" : "Larger"}
        </Button>
      </div>
    </div>
  );
}
