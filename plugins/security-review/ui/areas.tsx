/** Which parts of the project a review tests: every area with its size, ticked or not, before anything is sent. */
import { useId, useState } from "react";
import type { Held } from "./api";
import { type AreaNow, areaName, isIn } from "./rules";
import { count, tokens } from "./words";

interface Node {
  readonly path: string;
  readonly name: string;
  readonly areas: readonly AreaNow[];
  /** Empty for an area. */
  readonly inside: readonly Node[];
}
/** The areas under `at`, by folder. A folder that holds only one is named together with it. */
function nodesOf(areas: readonly AreaNow[], at = ""): Node[] {
  const start = at === "" ? "" : `${at}/`;
  const by = new Map<string, AreaNow[]>();
  for (const area of areas) {
    const first = `${start}${area.path.slice(start.length).split("/")[0]!}`;
    by.set(first, [...(by.get(first) ?? []), area]);
  }
  return [...by].map(([path, mine]) => {
    if (mine.length === 1) return { path: mine[0]!.path, name: mine[0]!.path.endsWith(".") ? areaName(mine[0]!.path) : mine[0]!.path.slice(start.length), areas: mine, inside: [] };
    const inside = nodesOf(mine, path);
    return inside.length === 1 ? { ...inside[0]!, name: inside[0]!.path.slice(start.length) } : { path, name: path.slice(start.length), areas: mine, inside };
  });
}

export function Areas({ held, everything }: { held: Held; everything: boolean }) {
  const { areas } = held.project;
  const nodes = nodesOf(areas);
  if (areas.length < 2) return null;
  return (
    <fieldset className="sr-areas">
      <legend>Areas to test</legend>
      <p className="sr-quiet">Untick what you don’t care about. It stays that way for this project.</p>
      <ul>
        {nodes.map((node) => (
          <Row key={node.path} node={node} held={held} everything={everything} unfold={nodes.length === 1 || areas.length <= 8} />
        ))}
      </ul>
    </fieldset>
  );
}
function Row({ node: { path, name, areas, inside }, held, everything, unfold }: { node: Node; held: Held; everything: boolean; unfold: boolean }) {
  const [open, setOpen] = useState(unfold);
  const id = useId();
  const choices = held.register.areas;
  const on = areas.filter((area) => isIn(area, choices));
  const files = areas.reduce((sum, area) => sum + area.files, 0);
  const part = on.map((area) => area[everything ? "all" : "next"]);
  const [now, chars] = [part.reduce((sum, one) => sum + one.files, 0), part.reduce((sum, one) => sum + one.chars, 0)];
  const some = on.length > 0 && on.length < areas.length;
  // The names alone, where there are few: which ones are off must show without unfolding.
  const off = areas.filter((area) => !on.includes(area)).map((area) => (area.path.endsWith(".") ? areaName(area.path) : area.path.slice(path.length + 1)));
  const why = areas[0]!.why;
  return (
    <li>
      <div className="sr-area" data-off={on.length === 0 || undefined}>
        {inside.length === 0 ? (
          <span />
        ) : (
          <button type="button" className="sr-fold" aria-expanded={open} aria-controls={id} aria-label={`Areas in ${name}`} onClick={() => setOpen(!open)}>
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="M4.5 2.5 8 6l-3.5 3.5" />
            </svg>
          </button>
        )}
        <label>
          <input
            type="checkbox"
            checked={on.length > 0}
            ref={(box) => {
              if (box !== null) box.indeterminate = some;
            }}
            // One that is partly ticked is ticked in full first.
            onChange={() => void held.edit({ do: "area", path, on: on.length < areas.length })}
          />
          {name}
        </label>
        <span className="sr-area-size">
          {on.length === 0 ? count(files, "file") : now === 0 ? `${count(files, "file")}, none this time` : `${now === files ? count(files, "file") : `${now.toLocaleString("en-US")} of ${count(files, "file")}`}, ${tokens(chars)} tokens`}
        </span>
        {on.length === 0 && why !== "" && areas.every((area) => area.why === why) ? <span className="sr-area-why">{why}</span> : some && !open ? <span className="sr-area-why">Without {off.length > 4 ? `${off.slice(0, 3).join(", ")} and ${off.length - 3} more` : off.join(", ")}</span> : null}
      </div>
      {inside.length === 0 || !open ? null : (
        <ul id={id}>
          {inside.map((node) => (
            <Row key={node.path} node={node} held={held} everything={everything} unfold={false} />
          ))}
        </ul>
      )}
    </li>
  );
}
