/** The print: every draft as a line, oldest first. A finished draft opens under them all, so the lines stay one picture. One still in work opens under its own. */
import { type ReactNode, useState } from "react";
import type { Line } from "./api";
import { compare, type Edit } from "./edits";
import { type Mark, type Rule, said } from "./rules";
import { Button } from "./shared/parts";
import { Wave } from "./wave";

const SHOWN = 8;

/** Bring what just opened into view, when the click left it outside. */
const intoView = (node: HTMLElement | null) => void node?.scrollIntoView?.({ block: "nearest" });

export function Print({ drafts, open, onOpen, live, children }: { drafts: readonly Line[]; open: string | undefined; onOpen: (id: string | undefined) => void; /** The edits so far of the draft being edited. */ live?: readonly Mark[]; children: (draft: Line) => ReactNode }) {
  const [all, setAll] = useState(false);
  const older = all || drafts.slice(0, -SHOWN).some((draft) => draft.id === open) ? 0 : Math.max(0, drafts.length - SHOWN);
  return (
    <div className="vp-print">
      {older === 0 ? null : (
        <Button look="quiet" onClick={() => setAll(true)}>
          Show {older} older
        </Button>
      )}
      <ol>
        {drafts.slice(older).map((draft, at) => {
          const here = open === draft.id;
          const marks = draft.state === "done" ? draft.marks : here ? (live ?? []) : [];
          const count = marks.length;
          return (
            <li key={draft.id} data-open={here || undefined} data-state={draft.state} data-flat={(draft.state === "done" && count === 0) || undefined} style={{ "--vp-at": at } as never}>
              <button type="button" className="vp-line" aria-expanded={here} onClick={() => onOpen(here ? undefined : draft.id)}>
                <span className="vp-line-title">{draft.title}</span>
                {draft.state === "writing" ? <span className="vp-line-wait" data-stopped={draft.problem !== null || undefined} /> : <Wave marks={marks} />}
                <span className="vp-line-count">{draft.state === "writing" ? (draft.problem === null ? "Writing" : "Didn’t come") : draft.state === "ready" && count === 0 ? (here ? "0 edits" : "To edit") : count === 0 ? "No edits" : said(count)}</span>
              </button>
              {here && draft.state !== "done" ? <div className="vp-detail">{children(draft)}</div> : null}
            </li>
          );
        })}
      </ol>
      {drafts
        .filter((draft) => draft.id === open && draft.state === "done")
        .map((draft) => (
          <div key={draft.id} ref={intoView} className="vp-detail" data-below>
            {children(draft)}
          </div>
        ))}
    </div>
  );
}

/** The finished draft with every edit marked, and what it taught. Choosing a rule lights the edits behind it. */
export function Marked({ id, original, final, rules }: { id: string; original: string; final: string; rules: readonly Rule[] }) {
  const { edits, parts } = compare(original, final);
  const [lit, setLit] = useState<string>();
  const taught = rules.filter((rule) => rule.proofs.some((proof) => proof.draft === id));
  const behind = new Set(taught.filter((rule) => rule.id === lit).flatMap((rule) => rule.proofs.filter((proof) => proof.draft === id).map((proof) => proof.edit)));
  return (
    <>
      {taught.length === 0 ? null : (
        <div className="vp-taught">
          <h3>What this draft taught</h3>
          <p className="vp-hint">Press a rule to see the edits behind it.</p>
          <div>
            {taught.map((rule) => (
              <button key={rule.id} type="button" aria-pressed={lit === rule.id} onClick={() => setLit(lit === rule.id ? undefined : rule.id)}>
                {rule.text}
              </button>
            ))}
          </div>
        </div>
      )}
      <p className="vp-marked" data-lit={lit !== undefined || undefined}>
        {parts.map((part, at) => ("text" in part ? <span key={at}>{part.text}</span> : <Change key={at} edit={edits[part.edit]!} lit={behind.has(part.edit)} />))}
      </p>
    </>
  );
}

const Change = ({ edit, lit }: { edit: Edit; lit: boolean }) => (
  <>
    {edit.gap}
    <span className="vp-change" data-lit={lit || undefined}>
      {edit.before === "" ? null : <del>{edit.before}</del>}
      {edit.before !== "" && edit.after !== "" && /[\p{L}\p{N}]/u.test(edit.after) ? " " : ""}
      {edit.after === "" ? null : <ins>{edit.after}</ins>}
    </span>
  </>
);
