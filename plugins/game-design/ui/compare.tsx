/** Two versions next to each other: play one, then the other with the same luck, or both at once, and see what differs. */
import { useMemo, useRef, useState } from "react";
import { type Held, useCode } from "./api";
import { type Ending } from "./frame";
import { differences, isChanged, rewritten, settingsOf, type Side, tallyOf, tallyWords, pieces, inBrief, type Values, type Version } from "./rules";
import { Button } from "./shared/parts";
import { Controls, Stage, type StageHandle } from "./stage";
import { useTable } from "./table";

/** One side: a version, as it is saved or with the numbers changed on top. */
export interface Pick {
  readonly version: string;
  readonly changed: boolean;
}
const NONE: Values = {};

export function Compare({ held, sides, onSides, onPlayed, onBroken }: { held: Held; sides: readonly [Pick, Pick]; onSides: (sides: readonly [Pick, Pick]) => void; onPlayed: (version: Version, values: Values, ending: Ending) => void; onBroken: (version: Version, error: string) => void }) {
  const { game } = held;
  const ready = game.versions.filter((one) => one.state === "ready");
  const found = sides.map(({ version, changed }): Side => {
    const one = ready.find((other) => other.id === version) ?? ready[0]!;
    return { version: one, values: changed ? one.changes.values : NONE };
  }) as [Side, Side];
  const codes = [useCode(found[0].version.code), useCode(found[1].version.code)] as const;
  const settings = JSON.stringify(found.map(({ version, values }) => settingsOf(version, values)));
  const table = useTable(
    // The same settings give the same objects, so a new read doesn't look like a change.
    useMemo(() => (JSON.parse(settings) as ReturnType<typeof settingsOf>[]).map((one, at) => ({ id: `${at}/${found[at]!.version.id}`, settings: one })), [settings, found[0].version.id, found[1].version.id]),
    {
      onOver: (at, ending, tuned) => tuned || onPlayed(found[at]!.version, found[at]!.values, ending),
      onBroken: (at, error) => onBroken(found[at]!.version, error),
    },
  );
  const stages = [useRef<StageHandle>(null), useRef<StageHandle>(null)] as const;
  const [both, setBoth] = useState(false);
  const play = (which: readonly number[]) => {
    setBoth(which.length > 1);
    // The luck stays the same, so what differs is the versions.
    table.play(which, false);
    stages[which[0]!]!.current?.focus();
  };
  const playable = table.phases.every((phase) => phase.at !== "loading" && phase.at !== "broken");
  const rows = differences(found[0], found[1]);
  const words = rewritten(found[0].version, found[1].version);
  return (
    <div className="gd-compare">
      <div className="gd-two">
        {found.map((side, at) => (
          <section key={at} aria-label={at === 0 ? "Left" : "Right"}>
            <div className="gd-line">
              <select
                className="gd-field-text"
                aria-label={at === 0 ? "Version on the left" : "Version on the right"}
                value={`${side.version.id}${sides[at]!.changed ? "+" : ""}`}
                onChange={({ target: { value } }) => {
                  const next: Pick = { version: value.replace(/\+$/, ""), changed: value.endsWith("+") };
                  onSides(at === 0 ? [next, sides[1]] : [sides[0], next]);
                }}
              >
                {ready.flatMap((one) => [
                  <option key={one.id} value={one.id}>
                    {one.number}. {one.title}
                  </option>,
                  ...(isChanged(one) || (one.id === side.version.id && sides[at]!.changed) ? [<option key={`${one.id}+`} value={`${one.id}+`}>{`${one.number}. ${one.title}, with your changes`}</option>] : []),
                ])}
              </select>
            </div>
            <Stage ref={stages[at]!} table={table} at={at} id={`${at}/${side.version.id}`} code={codes[at]!} label={`Version ${side.version.number}, ${side.version.title}`} onPlay={() => play(both && table.phases[1 - at]?.at === "over" ? [at, 1 - at] : [at])} playWords={`Play ${side.version.number}`} />
            <small className="gd-tally">{tallyWords(tallyOf(game, side.version.id))}</small>
          </section>
        ))}
      </div>
      <Controls table={table} onRestart={() => play(both ? [0, 1] : [Math.max(0, table.phases.findIndex((phase) => phase.at === "playing" || phase.at === "paused"))])}>
        <Button look="primary" disabled={!playable} onClick={() => play([0, 1])}>
          Play both at once
        </Button>
      </Controls>
      <p className="gd-quiet">Both get the same luck each time. Played at once, they get the same keys too.</p>
      <section className="gd-differs">
        <h3>What differs</h3>
        {rows.length === 0 && words.length === 0 ? (
          <p className="gd-quiet">{found[0].version.code === found[1].version.code ? "Nothing. They are the same game." : "The numbers and the document are the same. The code isn’t."}</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th scope="col">
                  <span className="gd-hidden">What</span>
                </th>
                {found.map((side, at) => (
                  <th key={at} scope="col">
                    Version {side.version.number}
                    {sides[at]!.changed ? ", changed" : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.name}>
                  <th scope="row">{row.name}</th>
                  <td className="gd-num">{row.a ?? "Not there"}</td>
                  <td className="gd-num">{row.b ?? "Not there"}</td>
                </tr>
              ))}
              {words.map((row) => (
                <tr key={`words ${row.title}`}>
                  <th scope="row">{row.title}</th>
                  <td>{said(row.a, found[0])}</td>
                  <td>{said(row.b, found[1])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
const said = (text: string, { version, values }: Side) => (text === "" ? "Not there" : pieces(text, version.dials).map((part) => (typeof part === "string" ? part : inBrief(part, values[part.key] ?? part.values))).join(""));
