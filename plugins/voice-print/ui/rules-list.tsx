/** The rules: each with what it was learned from, to reword or delete, and who writes by them. */
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { Act, Mate } from "./api";
import { Copy, lostFocus } from "./buttons";
import { asGuide, inUse, LONGEST, type Proof, type Rule, sourceOf, tooLong } from "./rules";
import { errorText } from "./shared/page";
import { Button, Problem } from "./shared/parts";

/** The style guide: its rules, the ways to add more, and who follows it. */
export function Rules({ rules, act, fresh, onStudy, children }: { rules: readonly Rule[]; act: Act; /** What was read last: its rules are new. */ fresh?: string; onStudy: Study; /** Who follows them. */ children: ReactNode }) {
  const [gone, setGone] = useState<{ rule: Rule; at: number }>();
  const [adding, setAdding] = useState<"rule" | "writing">();
  const undo = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // The deleted rule took its button with it. The keyboard goes on from Undo.
    if (gone !== undefined && lostFocus()) undo.current?.focus({ preventScroll: true });
  }, [gone, rules]);
  const waiting = rules.filter((rule) => !rule.on);
  const list = (some: readonly Rule[]) => (
    <ul>
      {some.map((rule) => (
        <OneRule
          key={rule.id}
          rule={rule}
          act={act}
          fresh={fresh !== undefined && rule.proofs[0]?.draft === fresh}
          onDelete={async () => {
            const at = rules.indexOf(rule);
            if ((await act("drop", { id: rule.id })) !== undefined) setGone({ rule, at });
          }}
        />
      ))}
    </ul>
  );
  const toggle = (what: "rule" | "writing") => setAdding(adding === what ? undefined : what);
  return (
    <section className="vp-rules" aria-label="Rules">
      {children}
      <div className="vp-acts">
        <Button aria-expanded={adding === "writing"} onClick={() => toggle("writing")}>
          Learn from your writing
        </Button>
        <Button aria-expanded={adding === "rule"} onClick={() => toggle("rule")}>
          Add a rule
        </Button>
        {waiting.length === rules.length ? null : <Copy text={asGuide(inUse(rules))}>Copy as Markdown</Copy>}
      </div>
      {adding === "rule" ? <NewRule act={act} /> : adding === "writing" ? <FromWriting onStudy={onStudy} /> : null}
      <div className="vp-lists">
        {gone === undefined || rules.some((rule) => rule.id === gone.rule.id) ? null : (
          <p className="vp-undo" role="status">
            <span>Deleted “{gone.rule.text}” It won’t be learned again.</span>
            <button ref={undo} type="button" className="vp-btn" onClick={() => void act("putBack", gone)}>
              Undo
            </button>
          </p>
        )}
        {rules.length === 0 ? <p className="vp-hint">No rules yet.</p> : null}
        {waiting.length === 0 ? null : (
          <section className="vp-new" aria-label="New rules">
            <div className="vp-acts">
              <h3>{waiting.length === 1 ? "1 new rule" : `${waiting.length} new rules`}</h3>
              <span className="vp-hint">Nobody follows them until you say yes.</span>
              <Button look="primary" onClick={() => void act("accept", { ids: waiting.map((rule) => rule.id) })}>
                {waiting.length === 1 ? "Use it" : `Use all ${waiting.length}`}
              </Button>
            </div>
            {list(waiting)}
          </section>
        )}
        {list(inUse(rules))}
      </div>
    </section>
  );
}

function NewRule({ act }: { act: Act }) {
  const [words, setWords] = useState("");
  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (words.trim() !== "" && (await act("add", { text: words })) !== undefined) setWords("");
  };
  return (
    <form className="vp-rule-head" onSubmit={(event) => void add(event)}>
      <input autoFocus className="vp-field" aria-label="A new rule" placeholder="Give the deadline in the first sentence" maxLength={LONGEST.rule} value={words} onChange={(event) => setWords(event.target.value)} />
      <Button type="submit" look="primary" disabled={words.trim() === ""}>
        Add
      </Button>
    </form>
  );
}

/** Reads a text and answers with how many rules it added. Throws in words. */
export type Study = (text: string) => Promise<number>;
/** Paste something you wrote; its habits become rules. */
export function FromWriting({ onStudy }: { onStudy: Study }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ problem: boolean; words: string }>();
  const long = tooLong(text, LONGEST.writing);
  const learn = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || text.trim() === "") return;
    setBusy(true);
    setSaid(undefined);
    try {
      const added = await onStudy(text);
      setText("");
      setSaid({ problem: false, words: added === 0 ? "Nothing new came from it." : `Added ${added === 1 ? "1 rule" : `${added} rules`}.` });
    } catch (error) {
      setSaid({ problem: true, words: errorText(error) });
    }
    setBusy(false);
  };
  return (
    <form className="vp-ask" onSubmit={(event) => void learn(event)}>
      <label htmlFor="vp-writing">Paste something you wrote</label>
      <textarea id="vp-writing" className="vp-field" rows={6} disabled={busy} placeholder="An email, a memo or a post you were happy with. Longer is better." value={text} onChange={(event) => setText(event.target.value)} />
      <div className="vp-acts">
        <Button type="submit" look="primary" disabled={busy || text.trim() === "" || long !== undefined}>
          {busy ? "Reading" : "Learn from it"}
        </Button>
        <span className="vp-hint" role="status">
          {busy ? "This takes a few seconds." : said?.problem === false ? said.words : "Your teammates get the rules and a short quote for each, not the text."}
        </span>
      </div>
      {long !== undefined ? <Problem>{long}</Problem> : said?.problem === true ? <Problem>{said.words}</Problem> : null}
    </form>
  );
}

function OneRule({ rule, act, fresh, onDelete }: { rule: Rule; act: Act; fresh: boolean; onDelete: () => void }) {
  const [words, setWords] = useState<string>();
  const [all, setAll] = useState(false);
  const change = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const close = () => {
    setWords(undefined);
    requestAnimationFrame(() => change.current?.focus({ preventScroll: true }));
  };
  const changing = words !== undefined;
  useEffect(() => {
    if (!changing) return;
    // Esc leaves the field, not the sheet. The sheet listens on the document before the field does, so this is on the window.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || document.activeElement !== field.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [changing]);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (words !== undefined && words.trim() !== rule.text && (await act("reword", { id: rule.id, text: words })) === undefined) return;
    close();
  };
  const some = all ? rule.proofs : rule.proofs.slice(0, 2);
  return (
    <li className="vp-rule" data-fresh={fresh || undefined}>
      {words === undefined ? (
        <div className="vp-rule-head">
          <p>{rule.text}</p>
          <span>
            {rule.on ? null : (
              <Button aria-label={`Use “${rule.text}”`} onClick={() => void act("accept", { ids: [rule.id] })}>
                Use
              </Button>
            )}
            <button ref={change} type="button" className="vp-btn" data-look="quiet" aria-label={`Change “${rule.text}”`} onClick={() => setWords(rule.text)}>
              Change
            </button>
            <Button look="quiet" aria-label={`Delete “${rule.text}”`} onClick={onDelete}>
              Delete
            </Button>
          </span>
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
            ref={field}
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
      {some.length === 0 ? null : (
        <ul className="vp-proofs" aria-label="What it was learned from">
          {some.map((proof) => (
            <Quote key={`${proof.draft} ${proof.edit}`} proof={proof} />
          ))}
        </ul>
      )}
      <p className="vp-from">
        {sourceOf(rule)}.{rule.learned === null ? "" : ` You reworded it from “${rule.learned}”`}
        {rule.proofs.length <= 2 ? null : (
          <button type="button" className="vp-more" onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${rule.proofs.length}`}
          </button>
        )}
      </p>
    </li>
  );
}

const Quote = ({ proof: { from, before, after } }: { proof: Proof }) =>
  from === "writing" ? (
    <li>“{after}”</li>
  ) : (
    <li>
      {before === "" ? <span className="vp-nothing">Added</span> : <del>{before}</del>}
      <span aria-hidden="true">→</span>
      <span className="vp-hidden">became</span>
      {after === "" ? <span className="vp-nothing">cut</span> : <ins>{after}</ins>}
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
      <span className="vp-hint">Followed by</span>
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
