/** A screen design: its screens side by side at each size, one of them large, and two versions screen by screen. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { useEscape } from "./bits";
import { compareDesigns, linesOf, pageOf, readDesign, STILL, type Design, type Line, type Screen, type ScreenChange, type Size } from "./design";
import type { BuiltInProps } from "./kinds";

/** Past this many frames a page gets slow; the rest are named. */
const MOST = 24;
/** The tallest a screen is drawn, in its own pixels. */
const TALLEST = 6_000;
/** Between two screens, in pixels. As in the stylesheet. */
const GAP = 20;
/** The least width a screen is still readable at in the overview, and the largest scale there. */
const LEAST = { phone: 180, wide: 400 };
const LARGEST = 0.75;

/** How much smaller a line of `count` screens is drawn in `space` pixels. */
const scaleIn = (space: number, width: number, count: number): number => {
  const across = Math.max(1, Math.min(count, Math.floor((space + GAP) / ((width < 600 ? LEAST.phone : LEAST.wide) + GAP))));
  return Math.min(LARGEST, (space - GAP * (across - 1)) / across / width);
};

/** How wide the element this goes on is. Never nothing, which no scale could be made from. */
export function useSpace() {
  const [space, setSpace] = useState(800);
  const measure = useCallback((node: HTMLElement | null) => {
    if (node === null) return;
    const read = () => setSpace((now) => node.clientWidth || now);
    read();
    const sized = new ResizeObserver(read);
    sized.observe(node);
    return () => sized.disconnect();
  }, []);
  return { space, measure };
}

/** One screen as a page of its size, drawn smaller. It is a picture: nothing in it can be pressed. */
export function Frame({ design, screen, size, scale, title }: { design: Design; screen: Screen; size: Size; scale: number; title: string }) {
  const page = useMemo(() => pageOf(design, screen), [design, screen]);
  const [height, setHeight] = useState(size.height);
  return (
    <div className="af-screen" style={{ width: size.width * scale, height: height * scale }}>
      <iframe
        title={title}
        sandbox={STILL}
        srcDoc={page}
        tabIndex={-1}
        style={{ width: size.width, height, transform: `scale(${scale})` }}
        // A screen longer than it was said to be is shown whole.
        onLoad={(event) => setHeight(Math.min(TALLEST, Math.max(size.height, event.currentTarget.contentDocument?.documentElement.scrollHeight ?? 0)))}
      />
    </div>
  );
}

/** Which size to look at, when there is more than one. "" for all. */
function SizeChoice({ lines, all, value, onPick }: { lines: readonly Line[]; all?: boolean; value: string; onPick: (title: string) => void }) {
  if (lines.length < 2) return null;
  return (
    <div className="af-choice" role="group" aria-label="Size">
      {[...(all ? [""] : []), ...lines.map((line) => line.title)].map((title) => (
        <button key={title} type="button" aria-pressed={value === title} onClick={() => onPick(title)}>
          {title || "All sizes"}
        </button>
      ))}
    </div>
  );
}

export function DesignView({ content, onAsk }: BuiltInProps) {
  const design = useMemo(() => readDesign(content), [content]);
  const lines = useMemo(() => linesOf(design), [design]);
  const { space, measure } = useSpace();
  const [only, setOnly] = useState("");
  const [large, setLarge] = useState<{ line: string; name: string }>();
  const root = useRef<HTMLDivElement>(null);

  // The button that opened it is gone while it is large, and there again after.
  const last = useRef<{ line: string; name: string }>(undefined);
  useEffect(() => {
    if (large !== undefined) {
      if (last.current === undefined) root.current!.querySelector("button")?.focus();
    } else if (last.current !== undefined) [...root.current!.querySelectorAll<HTMLElement>("[data-screen-of]")].find((one) => one.dataset.screenOf === `${last.current!.line}/${last.current!.name}`)?.focus();
    last.current = large;
  }, [large]);
  useEscape(large !== undefined, () => setLarge(undefined));

  if (lines.length === 0) return <p className="af-quiet">There is no screen in this design. Its source is under Edit.</p>;

  const line = lines.find((one) => one.title === large?.line);
  if (large !== undefined && line !== undefined) {
    const at = line.screens.findIndex((one) => one.name === large.name);
    const screen = line.screens[at]!;
    const scale = Math.min(1, space / line.size.width);
    const go = (to: number) => setLarge({ line: line.title, name: line.screens[to]!.name });
    return (
      <div ref={root} className="af-design">
        <div className="af-strip">
          <Button onClick={() => setLarge(undefined)}>
            All screens
          </Button>
          <Button look="quiet" aria-label="Previous screen" disabled={at === 0} onClick={() => go(at - 1)}>
            ‹
          </Button>
          <strong role="status">{screen.name}</strong>
          <Button look="quiet" aria-label="Next screen" disabled={at === line.screens.length - 1} onClick={() => go(at + 1)}>
            ›
          </Button>
          <SizeChoice lines={lines.filter((one) => one.screens.includes(screen))} value={line.title} onPick={(title) => setLarge({ line: title, name: screen.name })} />
          <span className="af-quiet">
            {line.size.width} × {line.size.height}
            {scale < 1 ? `, shown at ${Math.round(scale * 100)}%` : ""}
          </span>
          {onAsk === undefined ? null : <Button onClick={() => onAsk(`In the screen “${screen.name}”`)}>Change this screen</Button>}
        </div>
        <div ref={measure} className="af-large">
          <Frame key={`${line.title}/${screen.name}`} design={design} screen={screen} size={line.size} scale={scale} title={screen.name} />
        </div>
      </div>
    );
  }

  const shown = lines.filter((one) => only === "" || one.title === only);
  let left = MOST;
  return (
    <div ref={root} className="af-design">
      {lines.length < 2 ? null : (
        <div className="af-strip">
          <SizeChoice all lines={lines} value={only} onPick={setOnly} />
        </div>
      )}
      <div ref={measure} className="af-board">
        {shown.map(({ size, title, screens }) => {
          const drawn = screens.slice(0, left);
          left -= drawn.length;
          const scale = scaleIn(space - 2 * GAP, size.width, screens.length);
          return (
            <section key={title} aria-label={title}>
              <h3>
                {title}{" "}
                <span className="af-quiet">
                  {size.width} × {size.height}
                </span>
              </h3>
              <div className="af-screens">
                {drawn.map((screen) => (
                  <figure key={screen.name}>
                    <figcaption style={{ width: size.width * scale }}>{screen.name}</figcaption>
                    <Frame design={design} screen={screen} size={size} scale={scale} title={`${screen.name}, ${title}`} />
                    <button type="button" data-screen-of={`${title}/${screen.name}`} aria-label={`Open ${screen.name}, ${title}`} onClick={() => setLarge({ line: title, name: screen.name })} />
                  </figure>
                ))}
              </div>
              {drawn.length === screens.length ? null : <p className="af-quiet">Not drawn, to keep this quick: {screens.slice(drawn.length).map((one) => one.name).join(", ")}.</p>}
            </section>
          );
        })}
      </div>
    </div>
  );
}

const SAID = { changed: "Changed", new: "Added", gone: "Removed", same: "The same" } as const;
/** Two versions of a design, screen beside screen. */
export function DesignCompare({ before, after, names }: { before: string; after: string; names: readonly [string, string] }) {
  const [old, fresh] = useMemo(() => [readDesign(before), readDesign(after)], [before, after]);
  const changes = useMemo(() => compareDesigns(old, fresh), [old, fresh]);
  const lines = useMemo(() => {
    const all = [...linesOf(fresh), ...linesOf(old)];
    return all.filter((one, at) => all.findIndex((other) => other.title === one.title) === at);
  }, [old, fresh]);
  const { space, measure } = useSpace();
  const [picked, setPicked] = useState<string>();
  const line = lines.find((one) => one.title === picked) ?? lines[0];
  const [all, setAll] = useState(false);
  const same = changes.filter((one) => one.is === "same");
  const shown = all ? changes : changes.filter((one) => one.is !== "same");
  if (line === undefined) return <p className="af-quiet">There is no screen in either version.</p>;
  const scale = Math.min(LARGEST, (space - 3 * GAP) / 2 / line.size.width);
  const half = (design: Design, screen: Screen | undefined, name: string, is: ScreenChange["is"]) => (
    <figure>
      <figcaption>{name}</figcaption>
      {screen === undefined ? <p className="af-none" style={{ width: line.size.width * scale }}>{is === "new" ? "Not there yet" : "Not there any more"}</p> : <Frame design={design} screen={screen} size={line.size} scale={scale} title={`${screen.name}, ${name}`} />}
    </figure>
  );
  return (
    <div className="af-design">
      <div className="af-strip">
        <SizeChoice lines={lines} value={line.title} onPick={setPicked} />
        <span className="af-quiet" role="status">
          {shown.length === 0 ? "No screen changed" : (["changed", "new", "gone"] as const).flatMap((is) => (changes.some((one) => one.is === is) ? [`${changes.filter((one) => one.is === is).length} ${SAID[is].toLowerCase()}`] : [])).join(", ")}
          {same.length === 0 || all ? "" : `. The same: ${same.map((one) => one.name).join(", ")}`}
        </span>
        {same.length === 0 ? null : (
          <Button look="quiet" aria-pressed={all} onClick={() => setAll(!all)}>
            {all ? "Only what changed" : "Show all"}
          </Button>
        )}
      </div>
      <div ref={measure} className="af-board" hidden={shown.length === 0}>
        {shown.map((one) => (
          <section key={one.name} aria-label={one.name}>
            <h3>
              {one.name} <span className="af-quiet">{SAID[one.is]}</span>
            </h3>
            <div className="af-screens">
              {half(old, one.before, names[0], one.is)}
              {half(fresh, one.after, names[1], one.is)}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
