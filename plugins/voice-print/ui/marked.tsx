/** A text with its changes marked. */
import { useState } from "react";
import { compare, type Edit } from "./edits";
import { clip, LONGEST, type Proof, type Rule } from "./rules";

/** The finished draft with every edit marked, and what it taught. Choosing a rule lights the edits behind it. */
export function Marked({ id, original, final, rules }: { id: string; original: string; final: string; rules: readonly Rule[] }) {
  const { edits, parts } = compare(original, final);
  const [lit, setLit] = useState<string>();
  const taught = rules.filter((rule) => rule.proofs.some((proof) => proof.draft === id));
  // A draft edited again has other edits: only those a rule quotes light up.
  const is = (edit: Edit | undefined, proof: Proof) => edit !== undefined && clip(edit.before, LONGEST.quote) === proof.before && clip(edit.after, LONGEST.quote) === proof.after;
  const behind = new Set(taught.filter((rule) => rule.id === lit).flatMap((rule) => rule.proofs.filter((proof) => proof.draft === id).map((proof) => (is(edits[proof.edit], proof) ? proof.edit : edits.findIndex((edit) => is(edit, proof))))));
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

/** One change in place: what was there, then what is. */
export const Change = ({ edit, lit = false }: { edit: Pick<Edit, "before" | "after" | "gap">; lit?: boolean }) => (
  <>
    {edit.gap}
    <span className="vp-change" data-lit={lit || undefined}>
      {edit.before === "" ? null : <del>{edit.before}</del>}
      {edit.before !== "" && edit.after !== "" && /[\p{L}\p{N}]/u.test(edit.after) ? " " : ""}
      {edit.after === "" ? null : <ins>{edit.after}</ins>}
    </span>
  </>
);
