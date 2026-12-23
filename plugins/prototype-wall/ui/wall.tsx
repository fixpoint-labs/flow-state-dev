/** One idea's wall: its versions, each running in place, with lines from the ones they were made from. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { fixFor, type Held, takeDown, type Trouble, troubleIn, useTick } from "./api";
import { builderOf, called, isLate, MOST, place, type Spot, type Version } from "./rules";
import { Announce, Button } from "./shared/parts";
import { Blank, Stage } from "./stage";

export interface WallProps {
  readonly held: Held;
  readonly versions: readonly Version[];
  /** The versions ticked for comparing. */
  readonly ticked: readonly string[];
  readonly onTick: (id: string) => void;
  /** Open one version large, with words to start its change from. */
  readonly onOpen: (id: string, ask?: string) => void;
}

export function WallGrid({ held, versions, ticked, onTick, onOpen }: WallProps) {
  const spots = place(versions);
  const grid = useRef<HTMLOListElement>(null);
  const clock = useTick(
    held.clock,
    versions.some((one) => one.state === "building"),
  );
  // Top to bottom, left to right: the order on screen is the order for a keyboard and a screen reader.
  const ordered = [...spots].sort((a, b) => a.row - b.row || a.column - b.column);
  const parentsOf = (version: Version) => version.from.map((id) => versions.find((one) => one.id === id)).filter((one) => one !== undefined);
  return (
    <div className="pw-wall">
      <ol ref={grid} className="pw-grid">
        {ordered.map(({ version, row, column }) => (
          <li key={version.id} data-version={version.id} style={{ gridRow: row + 1, gridColumn: column + 1 }}>
            <Asked version={version} parents={parentsOf(version)} />
            {version.down ? (
              <div className="pw-gone">
                <p>{shortly(version)} was taken down.</p>
                <Button look="quiet" onClick={() => (held.undo?.edits.some((edit) => edit.do === "down" && edit.id === version.id) ? held.takeBack() : void held.edit([{ do: "down", id: version.id, on: false }]))}>
                  Put it back
                </Button>
              </div>
            ) : (
              <Card held={held} version={version} now={clock} ticked={ticked.includes(version.id)} full={ticked.length >= MOST.compared} onTick={onTick} onOpen={onOpen} />
            )}
          </li>
        ))}
      </ol>
      {/* After the list, whose places it reads as soon as both are on the page. */}
      <Lines grid={grid} spots={spots} />
      <Landings versions={versions} />
    </div>
  );
}

/** A version's name where its number can be seen to be one. */
const shortly = (version: Version): string => (version.title === "" ? called(version) : `${version.number} ${version.title}`);

/** Finished versions that were taken down and have no place on the wall any more. */
export function TakenDown({ held, versions }: { held: Held; versions: readonly Version[] }) {
  const hung = new Set(place(versions).map((spot) => spot.version.id));
  const off = versions.filter((one) => one.down && one.state === "ready" && !hung.has(one.id));
  if (off.length === 0) return null;
  return (
    <details className="pw-off">
      <summary>Taken down ({off.length})</summary>
      <ul>
        {off.map((one) => (
          <li key={one.id}>
            {shortly(one)}
            <Button look="quiet" aria-label={`Put back ${called(one)}`} onClick={() => void held.edit([{ do: "down", id: one.id, on: false }])}>
              Put it back
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** What to do with the versions that are ticked. */
export function Ticked({ ids, onCompare, onClear }: { ids: readonly string[]; onCompare: () => void; onClear: () => void }) {
  if (ids.length === 0) return null;
  return (
    <div className="pw-bar" role="group" aria-label="Compare versions">
      <Button disabled={ids.length === 1} onClick={onCompare}>
        {ids.length === 1 ? "Tick one more to compare or mix" : ids.length === 2 ? "Compare or mix 2" : `Compare ${ids.length}`}
      </Button>
      <Button look="quiet" onClick={onClear}>
        Clear
      </Button>
    </div>
  );
}

/** What was asked for, on the line that leads here. */
export function Asked({ version, parents }: { version: Version; parents: readonly Version[] }) {
  if (parents.length === 0) return null;
  return (
    <p className="pw-asked" title={version.ask}>
      <strong>From {parents.map((one) => one.number).join(" and ")}:</strong> <span>{version.ask}</span>
    </p>
  );
}

/** Who built it, with the color its bot has. */
export const By = ({ version }: { version: Version }) => (
  <span className="pw-by" data-by={version.by}>
    {builderOf(version.by).name}
  </span>
);

function Card({ held, version, now, ticked, full, onTick, onOpen }: { held: Held; version: Version; now: number; ticked: boolean; full: boolean } & Pick<WallProps, "onTick" | "onOpen">) {
  const [trouble, setTrouble] = useState<Trouble>();
  // Lands with a drop only when it was seen being built.
  const [waited] = useState(version.state !== "ready");
  const name = builderOf(version.by).name;
  const late = isLate(version, now);
  return (
    <article className="pw-card" data-state={version.state} data-landed={(waited && version.state === "ready") || undefined} data-picked={version.picked || undefined} aria-label={`Version ${called(version)}`}>
      <div className="pw-paper">
        {version.state === "ready" ? (
          <Stage id={version.id} label={`${called(version)}, by ${name}`} onTrouble={setTrouble} />
        ) : version.state === "building" && !late ? (
          <Building name={name} seconds={Math.max(0, Math.floor((now - version.since) / 1000))} />
        ) : (
          <Blank>
            <p>{late ? `${name} hasn’t come back.` : version.why}</p>
            <Button onClick={() => held.retry(version)}>Try again</Button>
            <Button look="quiet" onClick={() => takeDown(held, version)}>
              Take down
            </Button>
          </Blank>
        )}
      </div>
      {version.state !== "ready" ? (
        <div className="pw-words">
          <h3>
            <span className="pw-number">{version.number}</span>
          </h3>
          <By version={version} />
        </div>
      ) : (
        <>
          <div className="pw-words">
            <h3>
              <span className="pw-number">{version.number}</span> {version.title}
            </h3>
            <By version={version} />
            {version.picked ? <span className="pw-picked">Your pick</span> : null}
            <p>{version.note}</p>
            {trouble === undefined ? null : (
              <p className="pw-broken">
                {troubleIn(trouble)}{" "}
                {held.sample ? null : (
                  <button type="button" onClick={() => onOpen(version.id, fixFor(trouble))}>
                    Ask {name} for a fix
                  </button>
                )}
              </p>
            )}
          </div>
          <div className="pw-card-acts">
            <Button onClick={() => onOpen(version.id)} aria-label={`Open ${called(version)}`}>
              Open
            </Button>
            <label className="pw-tick">
              <input type="checkbox" checked={ticked} disabled={full && !ticked} onChange={() => onTick(version.id)} aria-label={`Compare ${called(version)}`} />
              Compare
            </label>
          </div>
        </>
      )}
    </article>
  );
}

/** A version on its way: who is at it and for how long. The drawing says no more than that. */
function Building({ name, seconds }: { name: string; seconds: number }) {
  return (
    <div className="pw-stage pw-building">
      <svg viewBox="0 0 300 400" aria-hidden="true">
        <rect x="36" y="44" width="228" height="96" rx="12" />
        <path d="M36 176h150M36 204h206M36 232h120" />
        <circle cx="66" cy="296" r="26" />
        <rect x="112" y="270" width="152" height="52" rx="26" />
      </svg>
      <p>
        {name} is building
        <span>
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
        </span>
      </p>
    </div>
  );
}

/** Says out loud which version just landed or failed. */
function Landings({ versions }: { versions: readonly Version[] }) {
  const last = useRef(new Map<string, Version["state"]>());
  const [said, setSaid] = useState("");
  useEffect(() => {
    const news = versions.filter((one) => last.current.get(one.id) === "building" && one.state !== "building");
    last.current = new Map(versions.map((one) => [one.id, one.state]));
    if (news.length > 0) setSaid(news.map((one) => (one.state === "ready" ? `${called(one)} by ${builderOf(one.by).name} is on the wall.` : `Version ${one.number}: ${one.why}`)).join(" "));
  }, [versions]);
  return <Announce>{said}</Announce>;
}

/** The lines, from the bottom of each version to the top of what was made from it. */
function Lines({ grid, spots }: { grid: { readonly current: HTMLOListElement | null }; spots: readonly Spot[] }) {
  const [paths, setPaths] = useState<readonly { id: string; d: string }[]>([]);
  const latest = useRef(spots);
  latest.current = spots;
  const shape = spots.map((spot) => `${spot.version.id}${spot.row}${spot.column}${spot.version.down}${spot.version.state}`).join();
  useLayoutEffect(() => {
    const list = grid.current;
    if (list === null) return;
    const draw = () => {
      const box = (id: string) => list.querySelector<HTMLElement>(`[data-version="${id}"]`);
      setPaths(
        latest.current.flatMap(({ version }) =>
          version.from.flatMap((id, at) => {
            const [a, b] = [box(id), box(version.id)];
            if (a === null || b === null) return [];
            const lean = version.from.length > 1 ? (at === 0 ? -12 : 12) : 0;
            const end = a.lastElementChild as HTMLElement; // The item is as tall as its row; what is in it may be shorter.
            const [x1, y1, x2, y2] = [a.offsetLeft + a.offsetWidth / 2, end.offsetTop + end.offsetHeight, b.offsetLeft + b.offsetWidth / 2 + lean, b.offsetTop];
            const pull = Math.max(24, (y2 - y1) / 2);
            return [{ id: `${id}>${version.id}`, d: `M${x1} ${y1}C${x1} ${y1 + pull} ${x2} ${y2 - pull} ${x2} ${y2}` }];
          }),
        ),
      );
    };
    draw();
    const sized = new ResizeObserver(draw);
    sized.observe(list);
    for (const item of list.children) sized.observe(item);
    return () => sized.disconnect();
  }, [grid, shape]);
  return (
    <svg className="pw-lines" aria-hidden="true">
      {paths.map(({ id, d }) => (
        <path key={id} d={d} pathLength={1} />
      ))}
    </svg>
  );
}

/** A quiet line of words with one thing to do. */
export const Notice = ({ children, act }: { children: ReactNode; act?: ReactNode }) => (
  <div className="pw-note">
    <span>{children}</span>
    {act}
  </div>
);
