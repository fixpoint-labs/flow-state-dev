/** Two versions of one artifact, as what changed or side by side. */
import { useMemo, useState } from "react";
import { Button, Loading, Problem } from "@flow-state-dev/workstation/plugin-ui";
import { useContent } from "./api";
import { DesignCompare } from "./design-view";
import { compare, summary, type Row } from "./compare";
import { Drawn, type useKinds } from "./kinds";
import type { Artifact, Version } from "./rules";

export interface Pair {
  readonly from: number;
  readonly to: number;
}

export function CompareView({ artifact, kinds, pair, onPair, onDone, onEscape }: { artifact: Artifact; kinds: ReturnType<typeof useKinds>; pair: Pair; onPair: (pair: Pair) => void; onDone: () => void; onEscape?: () => void }) {
  const [side, setSide] = useState(artifact.kind !== "document");
  const from = artifact.versions.find((one) => one.n === pair.from) ?? artifact.versions[0]!;
  const to = artifact.versions.find((one) => one.n === pair.to) ?? artifact.versions.at(-1)!;
  const old = useContent(from.key);
  const fresh = useContent(to.key);
  const pick = (label: string, value: Version, set: (n: number) => void) => (
    <label>
      {label}{" "}
      <select className="af-select" value={value.n} onChange={(event) => set(Number(event.target.value))}>
        {[...artifact.versions].reverse().map((one) => (
          <option key={one.n} value={one.n}>
            Version {one.n}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <section className="af-compare" aria-label="Compare versions">
      <div className="af-strip">
        {pick("From", from, (n) => onPair({ from: n, to: to.n }))}
        {pick("to", to, (n) => onPair({ from: from.n, to: n }))}
        <div className="af-choice" role="group" aria-label="How to compare">
          <button type="button" aria-pressed={!side} onClick={() => setSide(false)}>
            {artifact.kind === "document" ? "Changes" : "Source changes"}
          </button>
          <button type="button" aria-pressed={side} onClick={() => setSide(true)}>
            Side by side
          </button>
        </div>
        <Button look="quiet" onClick={onDone}>
          Done
        </Button>
      </div>
      {old.failed !== undefined || fresh.failed !== undefined ? (
        <Problem
          onRetry={() => {
            old.retry();
            fresh.retry();
          }}
        >
          {old.failed ?? fresh.failed}
        </Problem>
      ) : old.text === undefined || fresh.text === undefined ? (
        <Loading />
      ) : side && artifact.kind === "design" ? (
        <DesignCompare before={old.text} after={fresh.text} names={[`Version ${from.n}`, `Version ${to.n}`]} />
      ) : side ? (
        <div className="af-side">
          {([[from, old.text], [to, fresh.text]] as const).map(([version, content], at) => (
            <figure key={at}>
              <figcaption>Version {version.n}</figcaption>
              <Drawn key={version.key} kinds={kinds} kind={artifact.kind} id={version.key} content={content} title={`${artifact.title}, version ${version.n}`} version={version.n} onEscape={onEscape} keeps={{ artifact: artifact.id, write: false }} />
            </figure>
          ))}
        </div>
      ) : (
        <Changes kind={artifact.kind} before={old.text} after={fresh.text} />
      )}
    </section>
  );
}

/** Lines that stayed, kept in view on each side of a change. */
const NEAR = 1;

type Stretch = { readonly rows: readonly Row[]; readonly hidden: boolean };
/** The rows, with long stretches of unchanged lines folded away. */
function folded(rows: readonly Row[], near: number): Stretch[] {
  const close = rows.map((_, at) => rows.slice(Math.max(0, at - near), at + near + 1).some((row) => row.is !== "same"));
  const stretches: { rows: Row[]; hidden: boolean }[] = [];
  rows.forEach((row, at) => {
    const hidden = !close[at];
    if (stretches.at(-1)?.hidden === hidden) stretches.at(-1)!.rows.push(row);
    else stretches.push({ rows: [row], hidden });
  });
  // Folding one or two lines away saves nothing.
  return stretches.map((one) => (one.rows.length > 2 ? one : { ...one, hidden: false }));
}

function Changes({ kind, before, after }: { kind: string; before: string; after: string }) {
  const seen = useMemo(() => compare(kind, before, after), [kind, before, after]);
  // The same to a reader, but not the same: show where, rather than say that nothing changed.
  const hidden = before !== after && seen.every((row) => row.is === "same");
  const rows = useMemo(() => (hidden ? compare("source", before, after) : seen), [hidden, seen, before, after]);
  const [shown, setShown] = useState<ReadonlySet<number>>(new Set());
  const stretches = useMemo(() => folded(rows, kind === "document" ? NEAR : 3), [rows, kind]);
  const said = summary(rows);
  return (
    <>
      <p className="af-quiet" role="status">
        {hidden ? "Nothing you would see changed, only how it is written." : said}
      </p>
      {said === "No differences" ? null : (
        <div className="af-changes" data-source={kind === "document" && !hidden ? undefined : ""}>
          {stretches.map((stretch, at) =>
            stretch.hidden && !shown.has(at) ? (
              <button key={at} type="button" className="af-fold" onClick={() => setShown(new Set([...shown, at]))}>
                {stretch.rows.length} unchanged {kind === "document" ? "parts" : "lines"}
              </button>
            ) : (
              stretch.rows.map((row, n) => <Changed key={`${at}.${n}`} row={row} />)
            ),
          )}
        </div>
      )}
    </>
  );
}

const SAID = { same: undefined, gone: "Removed: ", new: "Added: ", changed: "Changed: ", formatted: "Formatted differently: " } as const;
function Changed({ row }: { row: Row }) {
  const { line } = row;
  return (
    <div className="af-change" data-is={row.is} data-as={line.as} data-level={line.level} style={line.as === "heading" || line.level === 0 ? undefined : { marginLeft: line.level * 20 }}>
      {SAID[row.is] === undefined ? null : <span className="wsp-hidden">{SAID[row.is]}</span>}
      {line.mark === undefined ? null : <span className="af-mark">{line.mark}</span>}
      <span>
        {row.is === "changed" || row.is === "formatted"
          ? row.parts.map((part, at) => (part.is === "gone" ? <del key={at}>{part.text}</del> : part.is === "new" ? <ins key={at}>{part.text}</ins> : part.text))
          : line.text || "\u00a0"}
      </span>
    </div>
  );
}
