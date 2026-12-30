/** One screen's wall: its versions, each running in place, with lines from the ones they were made from. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Announce, Button } from "@flow-state-dev/workstation/plugin-ui";
import { fixFor, type Held, takeDown, type Trouble, troubleIn, useTick, worse } from "./api";
import { Score } from "./decision";
import { builderOf, called, type Idea, isLate, MOST, place, type Spot, type Version } from "./rules";
import { Blank, Stage } from "./stage";

export interface WallProps {
  readonly held: Held;
  readonly idea: Idea;
  readonly versions: readonly Version[];
  /** The versions ticked for comparing. */
  readonly ticked: readonly string[];
  readonly onTick: (id: string) => void;
  /** Open one version large, with words to start its change from. */
  readonly onOpen: (id: string, ask?: string) => void;
}

export function WallGrid({ held, idea, versions, ticked, onTick, onOpen }: WallProps) {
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
    <div className="pw-wall" data-size={idea.size}>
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
              <Card held={held} idea={idea} version={version} now={clock} ticked={ticked.includes(version.id)} full={ticked.length >= MOST.compared} onTick={onTick} onOpen={onOpen} />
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
    <div className="pw-asked" title={version.ask}>
      <p>
        <strong>From {parents.map((one) => one.number).join(" and ")}:</strong> <span>{version.ask}</span>
      </p>
    </div>
  );
}

export const By = ({ version }: { version: Version }) => (
  <span className="pw-by" data-by={version.by}>
    {builderOf(version.by).name}
  </span>
);

function Card({ held, idea, version, now, ticked, full, onTick, onOpen }: { held: Held; idea: Idea; version: Version; now: number; ticked: boolean; full: boolean } & Pick<WallProps, "onTick" | "onOpen">) {
  const [trouble, setTrouble] = useState<Trouble>();
  const name = builderOf(version.by).name;
  const late = isLate(version, now);
  return (
    <article className="pw-card" data-state={version.state} data-picked={version.picked || undefined} aria-label={`Version ${called(version)}`}>
      <div className="pw-paper">
        {version.state === "ready" ? (
          <Stage id={version.id} take={version.take} stuck={version.broke !== ""} size={idea.size} label={`${called(version)}, by ${name}`} onTrouble={(next) => setTrouble((now) => worse(now, next))} />
        ) : version.state === "trying" ? (
          <Blank>
            <p>Checking that it loads</p>
          </Blank>
        ) : version.state === "building" && !late ? (
          <Building doing={version.broke === "" ? `${name} is building` : `It broke as it loaded. ${name} is repairing it`} seconds={Math.max(0, Math.floor((now - version.since) / 1000))} />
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
            {version.picked ? <span className="pw-picked">Chosen</span> : null}
            <p>{version.note}</p>
            <Score version={version} />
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

/** A version on its way: who does what, for how long, and how long it took in our runs. */
const Building = ({ doing, seconds }: { doing: string; seconds: number }) => (
  <Blank>
    <p>{doing}</p>
    <span className="pw-clock">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
    <p className="pw-quiet">Usually about a minute</p>
  </Blank>
);

/** Says out loud which version just landed, failed or is being repaired. */
function Landings({ versions }: { versions: readonly Version[] }) {
  const last = useRef(new Map<string, Version["state"]>());
  const [said, setSaid] = useState("");
  useEffect(() => {
    const news = versions.filter((one) => {
      const before = last.current.get(one.id);
      return (before === "building" || before === "trying") && before !== one.state && one.state !== "trying" && (one.state !== "building" || one.broke !== "");
    });
    last.current = new Map(versions.map((one) => [one.id, one.state]));
    if (news.length > 0) setSaid(news.map((one) => (one.state === "ready" ? `${called(one)} by ${builderOf(one.by).name} is on the wall.` : one.state === "building" ? `Version ${one.number} broke as it loaded. ${builderOf(one.by).name} is repairing it.` : `Version ${one.number}: ${one.why}`)).join(" "));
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
        <path key={id} d={d} />
      ))}
    </svg>
  );
}

/** A quiet line of words with one thing to do. */
export const Notice = ({ children, act }: { children: ReactNode; act?: ReactNode }) => (
  <div className="wsp-note">
    <span>{children}</span>
    {act}
  </div>
);
