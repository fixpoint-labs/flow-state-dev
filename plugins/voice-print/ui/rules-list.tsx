/** The rules: each with what it was learned from, to reword or delete, and who writes by them. */
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { Act, Mate } from "./api";
import { Copy, lostFocus } from "./buttons";
import { keep } from "./kept";
import { asGuide, inUse, LONGEST, MOST, type Proof, type Rule, sourceOf, tooLong } from "./rules";
import { errorText } from "./shared/page";
import { Button, Problem } from "./shared/parts";

/** What is typed and not sent yet: a text to learn from, a new rule, and the rules being reworded. */
interface Studying {
  readonly text: string;
  readonly busy?: boolean;
  readonly said?: { readonly problem: boolean; readonly words: string };
}
const writing = keep<Studying>("writing", { text: "" }, ({ text }) => ({ text }));
const typing = keep<Readonly<Record<string, string>>>("rules", {}, (was) => was);
const NEW = "new";
const type = (id: string, words: string | undefined) => {
  const { [id]: _was, ...rest } = typing.get();
  typing.set(words === undefined ? rest : { ...rest, [id]: words });
};

export interface Deleted {
  readonly rule: Rule;
  /** Where it stood. */
  readonly at: number;
}
/** The style guide: its rules, the ways to add more, and who follows it. */
export function Rules({ rules, act, fresh, onStudy, deleted, onDeleted, children }: { rules: readonly Rule[]; act: Act; /** What was read last: its rules are new. */ fresh?: string; onStudy: Study; /** What was deleted since the screen opened, to undo. */ deleted: readonly Deleted[]; onDeleted: (rule: Rule, at: number) => void; /** Who follows them. */ children: ReactNode }) {
  // The newest deletion that still holds. Undo it, and the one before it is next.
  const gone = deleted.filter((one) => !rules.some((rule) => rule.id === one.rule.id)).at(-1);
  // Opens on what was left unfinished.
  const [adding, setAdding] = useState<"rule" | "writing" | undefined>(() => (writing.get().busy === true || writing.get().text !== "" ? "writing" : typing.get()[NEW] !== undefined ? "rule" : undefined));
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
            if ((await act("drop", { id: rule.id })) !== undefined) onDeleted(rule, at);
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
        {gone === undefined ? null : (
          <p className="vp-undo" role="status">
            <span>Deleted “{gone.rule.text}” It won’t be learned again.</span>
            <button ref={undo} type="button" className="vp-btn" onClick={() => void act("putBack", { ...gone })}>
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
              <Button onClick={() => void act("accept", { ids: waiting.map((rule) => rule.id) })}>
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

const TooLong = ({ words }: { words: string }) => (
  <p className="vp-hint" role="status">
    Keep a rule under {LONGEST.rule} characters. This is {words.length}.
  </p>
);
function NewRule({ act }: { act: Act }) {
  const words = typing.use()[NEW] ?? "";
  const long = words.length > LONGEST.rule;
  const setWords = (next: string) => type(NEW, next === "" ? undefined : next);
  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (words.trim() !== "" && (await act("add", { text: words })) !== undefined) setWords("");
  };
  return (
    <form className="vp-rule-head" onSubmit={(event) => void add(event)}>
      <input autoFocus className="vp-field" aria-label="A new rule" placeholder="Give the deadline in the first sentence" aria-invalid={long || undefined} value={words} onChange={(event) => setWords(event.target.value)} />
      <Button type="submit" look="primary" disabled={long || words.trim() === ""}>
        Add
      </Button>
      {long ? <TooLong words={words} /> : null}
    </form>
  );
}

/** Reads a text and answers with how many rules it added, and how many had no room. Throws in words. */
export type Study = (text: string) => Promise<{ readonly added: number; readonly left?: number }>;
/** Paste something you wrote; its habits become rules. */
export function FromWriting({ onStudy }: { onStudy: Study }) {
  const { text, busy = false, said } = writing.use();
  const long = tooLong(text, LONGEST.writing);
  const learn = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || text.trim() === "") return;
    writing.set({ text, busy: true });
    try {
      const { added, left = 0 } = await onStudy(text);
      const more = `Added ${added === 1 ? "1 rule" : `${added} rules`}.`;
      // No room for some: the text stays, to read again once a rule is deleted.
      if (left > 0) writing.set({ text, said: { problem: true, words: `${added === 0 ? "" : `${more} `}${left === 1 ? "1 more rule" : `${left} more rules`} didn’t fit: ${MOST.rules} is the most it holds. Delete some, then learn from this again.` } });
      else writing.set({ text: "", said: { problem: false, words: added === 0 ? "Nothing new came from it." : more } });
    } catch (error) {
      writing.set({ text, said: { problem: true, words: errorText(error) } });
    }
  };
  return (
    <form className="vp-ask" onSubmit={(event) => void learn(event)}>
      <label htmlFor="vp-writing">Paste something you wrote</label>
      <textarea id="vp-writing" className="vp-field" rows={6} disabled={busy} placeholder="An email, a memo or a post you were happy with. Longer is better." value={text} onChange={(event) => writing.set({ text: event.target.value })} />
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
  const words = typing.use()[rule.id];
  const setWords = (next: string | undefined) => type(rule.id, next);
  const [all, setAll] = useState(false);
  const change = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const close = () => {
    setWords(undefined);
    requestAnimationFrame(() => change.current?.focus({ preventScroll: true }));
  };
  const long = (words?.length ?? 0) > LONGEST.rule;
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
            aria-invalid={long || undefined}
            value={words}
            onChange={(event) => setWords(event.target.value)}
            ref={field}
          />
          <span>
            <Button type="submit" look="primary" disabled={long || words.trim() === ""}>
              Save
            </Button>
            <Button look="quiet" onClick={close}>
              Cancel
            </Button>
          </span>
          {long ? <TooLong words={words} /> : null}
        </form>
      )}
      {some.length === 0 ? null : (
        <ul className="vp-proofs" aria-label="What it was learned from">
          {some.map((proof, at) => (
            <Quote key={at} proof={proof} />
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
