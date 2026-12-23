/** The rules: each with the edits behind it, to reword or delete, and who writes by them. */
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { Act, Mate } from "./api";
import { LONGEST, type Proof, type Rule, said } from "./rules";
import { Button } from "./shared/parts";

export function Rules({ rules, act, fresh }: { rules: readonly Rule[]; /** Not given for the sample, which can't be changed. */ act?: Act; /** The draft last read: its rules are new. */ fresh?: string }) {
  const [gone, setGone] = useState<{ rule: Rule; at: number }>();
  const undo = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // The deleted rule took its button with it. The keyboard goes on from Undo.
    if (gone !== undefined && (document.activeElement === null || document.activeElement === document.body)) undo.current?.focus({ preventScroll: true });
  }, [gone, rules]);
  return (
    <section className="vp-rules" aria-label="What it learned">
      <h3>{rules.length === 0 ? "Nothing learned yet" : rules.length === 1 ? "1 rule learned" : `${rules.length} rules learned`}</h3>
      {gone === undefined || rules.some((rule) => rule.id === gone.rule.id) ? null : (
        <p className="vp-undo" role="status">
          <span>Deleted “{gone.rule.text}” It won’t be learned again.</span>
          <button ref={undo} type="button" className="vp-btn" onClick={() => void act?.("putBack", gone)}>
            Undo
          </button>
        </p>
      )}
      <ul>
        {rules.map((rule, at) => (
          <OneRule
            key={rule.id}
            rule={rule}
            act={act}
            fresh={fresh !== undefined && rule.proofs[0]?.draft === fresh}
            onDelete={async () => {
              if ((await act?.("drop", { id: rule.id })) !== undefined) setGone({ rule, at });
            }}
          />
        ))}
      </ul>
    </section>
  );
}

function OneRule({ rule, act, fresh, onDelete }: { rule: Rule; act?: Act; fresh: boolean; onDelete: () => void }) {
  const [words, setWords] = useState<string>();
  const [all, setAll] = useState(false);
  const change = useRef<HTMLButtonElement>(null);
  const close = () => {
    setWords(undefined);
    requestAnimationFrame(() => change.current?.focus({ preventScroll: true }));
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (words !== undefined && words.trim() !== rule.text && (await act?.("reword", { id: rule.id, text: words })) === undefined) return;
    close();
  };
  const drafts = new Set(rule.proofs.map((proof) => proof.draft)).size;
  const some = all ? rule.proofs : rule.proofs.slice(-2);
  return (
    <li className="vp-rule" data-fresh={fresh || undefined}>
      {words === undefined ? (
        <div className="vp-rule-head">
          <p>{rule.text}</p>
          {act === undefined ? null : (
            <span>
              <button ref={change} type="button" className="vp-btn" data-look="quiet" aria-label={`Change “${rule.text}”`} onClick={() => setWords(rule.text)}>
                Change
              </button>
              <Button look="quiet" aria-label={`Delete “${rule.text}”`} onClick={onDelete}>
                Delete
              </Button>
            </span>
          )}
        </div>
      ) : (
        <form className="vp-rule-head" onSubmit={save}>
          <input
            autoFocus
            className="vp-field"
            aria-label="The rule"
            maxLength={LONGEST.rule}
            value={words}
            onChange={(event) => setWords(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              // Esc leaves the field, not the sheet.
              event.preventDefault();
              event.stopPropagation();
              event.nativeEvent.stopImmediatePropagation();
              close();
            }}
          />
          <span>
            <Button type="submit" look="primary" disabled={words.trim() === ""}>
              Save
            </Button>
            <Button look="quiet" onClick={close}>
              Cancel
            </Button>
          </span>
        </form>
      )}
      <ul className="vp-proofs" aria-label="The edits behind it">
        {some.map((proof) => (
          <Quote key={`${proof.draft} ${proof.edit}`} proof={proof} />
        ))}
      </ul>
      <p className="vp-from">
        From {said(rule.proofs.length)} in {drafts === 1 ? `“${rule.proofs[0]!.title}”` : `${drafts} drafts`}.{rule.learned === null ? "" : ` You reworded it from “${rule.learned}”`}
        {rule.proofs.length <= 2 ? null : (
          <button type="button" className="vp-more" onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${rule.proofs.length}`}
          </button>
        )}
      </p>
    </li>
  );
}

const words = (text: string) => (text === "¶" ? "line break" : text);
const Quote = ({ proof: { before, after } }: { proof: Proof }) => (
  <li>
    {before === "" ? <span className="vp-nothing">Added</span> : <del>{words(before)}</del>}
    <span aria-hidden="true">→</span>
    <span className="vp-hidden">became</span>
    {after === "" ? <span className="vp-nothing">cut</span> : <ins>{words(after)}</ins>}
  </li>
);

/** Who is given the rules: a switch for each teammate who writes. */
export function Writers({ mates, writers, act }: { mates: readonly Mate[]; writers: readonly string[]; act: Act }) {
  const [turning, setTurning] = useState<string>();
  const turn = async (id: string, on: boolean) => {
    setTurning(id);
    await act("allow", { worker: id, on });
    setTurning(undefined);
  };
  return (
    <section className="vp-writers" aria-label="Who writes like you">
      <h3>Who writes like you</h3>
      <p>They follow these rules in conversations and in tasks, from their next message on.</p>
      <div>
        {mates.map((mate) => {
          const on = writers.includes(mate.id);
          return (
            <button key={mate.id} type="button" role="switch" aria-checked={turning === mate.id ? !on : on} disabled={turning === mate.id} className="vp-switch" onClick={() => void turn(mate.id, !on)}>
              <i aria-hidden="true" />
              {mate.name}
            </button>
          );
        })}
      </div>
    </section>
  );
}
