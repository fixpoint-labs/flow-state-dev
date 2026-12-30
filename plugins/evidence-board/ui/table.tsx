/** The table: a column for each answer, a line for each piece of evidence, and what one does to the other where they meet. */
import { type CSSProperties, type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import type { Held } from "./api";
import { TooLong, tooLong } from "./field";
import { useEscape } from "./focus";
import { COUNTS, type Edit, type Evidence, freshId, hinges, LONGEST, MOST, type Question, saysNothing, type Side, signed, type Standing, standings, unconfirmed, type Weight, withoutIt } from "./rules";

type Props = { held: Held; question: Question };

export function Table({ held, question }: Props) {
  const { all, leader } = standings(question);
  const keys = hinges(question);
  const [adding, setAdding] = useState<"answer" | "evidence">();
  const counted = question.evidence.filter((piece) => !piece.aside);
  const aside = question.evidence.filter((piece) => piece.aside);
  const lines = (pieces: readonly Evidence[]) => pieces.map((piece) => <Line key={piece.id} held={held} question={question} all={all} piece={piece} decides={keys.includes(piece)} />);
  const done = () => setAdding(undefined);
  return (
    <section className="eb-weighing" aria-label="Answers and evidence">
      {all.length > 0 ? null : <p className="eb-empty">Start with the answers you are choosing between, two or more.</p>}
      {all.length === 0 && question.evidence.length === 0 ? null : (
        <div role="table" aria-label="Evidence for and against each answer" className="eb-table" style={{ "--answers": all.length } as CSSProperties}>
          <div role="row" className="eb-row eb-answers">
            <span role="columnheader" className="eb-corner">
              Evidence
            </span>
            {all.map((one) => (
              <AnswerHead key={one.answer.id} held={held} question={question} one={one} leads={leader === one.answer} />
            ))}
          </div>
          {/* One list, so that a piece keeps its place on the page when it is set aside. */}
          {[
            ...lines(counted),
            aside.length === 0 ? null : (
              <div key="aside" role="row" className="eb-row eb-apart">
                <span role="cell">Set aside, not counted</span>
              </div>
            ),
            ...lines(aside),
          ]}
        </div>
      )}
      {all.length > 0 && question.evidence.length === 0 ? <p className="eb-empty">No evidence yet. Add a fact you know, or have Analyst look for some.</p> : null}
      {adding === "answer" ? <AddAnswer held={held} question={question} onDone={done} /> : null}
      {adding === "evidence" ? <AddEvidence held={held} question={question} onDone={done} /> : null}
      <div className="eb-acts">
        <Button look={all.length < 2 ? "primary" : undefined} disabled={all.length >= MOST.answers} onClick={() => setAdding("answer")}>
          Add an answer
        </Button>
        {all.length === 0 ? null : (
          <Button disabled={question.evidence.length >= MOST.evidence} onClick={() => setAdding("evidence")}>
            Add evidence
          </Button>
        )}
      </div>
      {question.evidence.length === 0 || all.length === 0 ? null : (
        <p className="eb-soft">
          Press a cell to change what the evidence does to that answer. Strong evidence counts {COUNTS.strong}, weak evidence {COUNTS.weak}. An answer that is ruled out can't lead.
        </p>
      )}
    </section>
  );
}

function AnswerHead({ held, question, one, leads }: Props & { one: Standing; leads: boolean }) {
  const [editing, setEditing] = useState(false);
  const { answer, letter, score, supports, against, ruledOutBy } = one;
  const out = ruledOutBy.length > 0;
  return (
    <div role="columnheader" className="eb-answer" data-leads={leads || undefined} data-out={out || undefined}>
      {editing ? (
        <EditAnswer held={held} question={question} one={one} onDone={() => setEditing(false)} />
      ) : (
        <button
          type="button"
          className="eb-answer-text"
          title="Change or remove this answer"
          onClick={() => setEditing(true)}
        >
          <span className="eb-letter">{letter}</span>
          {answer.text}
        </button>
      )}
      <span className="eb-score">
        <strong>{out ? "Ruled out" : signed(score)}</strong>
        {leads ? <span className="eb-leads">Leads</span> : null}
        <span className="eb-count">
          {supports} for, {against} against
        </span>
      </span>
    </div>
  );
}

function EditAnswer({ held, question, one: { answer, letter }, onDone }: Props & { one: Standing; onDone: () => void }) {
  const [text, setText] = useState(answer.text);
  const form = useEscape(text !== answer.text, onDone);
  const bad = text.trim() === "" || tooLong(text, LONGEST.answer);
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (bad) return;
    if (text.trim() === answer.text || held.edit([{ do: "changeAnswer", question: question.id, id: answer.id, text }], { question: question.id, said: "Answer changed.", edits: [{ do: "changeAnswer", question: question.id, id: answer.id, text: answer.text }] })) onDone();
  };
  const drop = () => {
    const marks = Object.fromEntries(question.evidence.filter((piece) => piece.marks[answer.id] !== undefined).map((piece) => [piece.id, piece.marks[answer.id]!]));
    held.edit([{ do: "dropAnswer", question: question.id, id: answer.id }], { question: question.id, said: "Answer removed.", edits: [{ do: "addAnswer", question: question.id, answer, marks, at: question.answers.indexOf(answer) }] });
  };
  return (
    <form ref={form} onSubmit={save}>
      <textarea autoFocus className="wsp-field" aria-label={`Answer ${letter}`} rows={3} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => event.key === "Enter" && !event.nativeEvent.isComposing && save(event)} />
      <TooLong text={text} most={LONGEST.answer} />
      <span className="eb-acts">
        <Button type="submit" disabled={bad}>
          Save
        </Button>
        <Button look="quiet" onClick={onDone}>
          Cancel
        </Button>
        <Button look="danger" onClick={drop}>
          Remove
        </Button>
      </span>
    </form>
  );
}

/** The site of a source that is a web address. A teammate writes these, so one that doesn't parse stays plain text. */
const siteOf = (source: string): string | undefined => (/^https?:\/\//.test(source) && URL.canParse(source) ? new URL(source).hostname.replace(/^www\./, "") : undefined);

/** What a press on a cell goes to. */
const AFTER = { none: "for", for: "against", against: "out", out: null } as const;
const DOES = { none: "says nothing about", for: "supports", against: "argues against", out: "rules out" } as const;
const SIGN = { for: "+", against: "−" } as const;

/** A doubt as somebody else's opinion of the evidence, with the way to settle it, or how the user settled it. */
function Doubt({ piece, change }: { piece: Evidence; change: Change }) {
  const { by, why, kept } = piece.doubt!;
  const words = piece.aside ? (by === "You" ? why : `${by}: ${why}`) : kept ? `You kept it. ${by} doubted it: ${why}` : `${by} doubts it: ${why}`;
  return (
    <div className="eb-doubt" data-settled={piece.aside || kept || undefined}>
      <span>{words}</span>
      {piece.aside || kept ? null : (
        <span className="eb-acts">
          <Button onClick={() => change({ aside: true }, "Set aside.")}>Set aside</Button>
          <Button look="quiet" onClick={() => change({ doubt: { ...piece.doubt!, kept: true } }, "Kept.")}>
            Keep counting it
          </Button>
        </span>
      )}
    </div>
  );
}

/** Why the user set a piece aside, for the write-up. */
function SayWhy({ change, onDone }: { change: Change; onDone: () => void }) {
  const [why, setWhy] = useState("");
  const form = useEscape(why !== "", onDone);
  const bad = why.trim() === "" || tooLong(why, LONGEST.why);
  return (
    <form
      ref={form}
      className="eb-line"
      aria-label="Why it is set aside"
      onSubmit={(event) => {
        event.preventDefault();
        if (!bad && change({ doubt: { by: "You", why } }, "Reason added.")) onDone();
      }}
    >
      <input autoFocus className="wsp-field" aria-label="Why it shouldn't count" placeholder="Why it shouldn't count" value={why} onChange={(event) => setWhy(event.target.value)} />
      <Button type="submit" disabled={bad}>
        Save
      </Button>
      <Button look="quiet" onClick={onDone}>
        Cancel
      </Button>
      <TooLong text={why} most={LONGEST.why} />
    </form>
  );
}

type Change = (change: Partial<Pick<Evidence, "text" | "source" | "quote" | "weight" | "aside" | "doubt">>, said: string) => boolean;

function Line({ held, question, all, piece, decides }: Props & { all: readonly Standing[]; piece: Evidence; decides: boolean }) {
  const [editing, setEditing] = useState(false);
  const change: Change = (change, said) => {
    const back = Object.fromEntries(Object.keys(change).map((key) => [key, piece[key as keyof Evidence]]));
    return held.edit([{ do: "changeEvidence", question: question.id, id: piece.id, ...change }], { question: question.id, said, edits: [{ do: "changeEvidence", question: question.id, id: piece.id, ...back } as Edit] });
  };
  const [saying, setSaying] = useState(false);
  const close = () => setEditing(false);
  const link = siteOf(piece.source);
  return (
    <div role="row" className="eb-row" data-aside={piece.aside || undefined}>
      <div role="rowheader" className="eb-piece">
        {editing ? (
          <EditEvidence
            piece={piece}
            onSave={(next) => change(next, "Evidence changed.") && close()}
            onRemove={() => held.edit([{ do: "dropEvidence", question: question.id, id: piece.id }], { question: question.id, said: "Evidence removed.", edits: [{ do: "addEvidence", question: question.id, evidence: piece, at: question.evidence.indexOf(piece) }] })}
            onClose={close}
          />
        ) : (
          <>
            <button type="button" className="eb-piece-text" title="Change or remove this evidence" onClick={() => setEditing(true)}>
              {piece.text}
            </button>
            <span className="eb-meta">
              <button type="button" className="eb-weight" data-weight={piece.weight} title={piece.weight === "strong" ? "Strong. Press to call it weak" : "Weak. Press to call it strong"} onClick={() => change({ weight: piece.weight === "strong" ? "weak" : "strong" }, piece.weight === "strong" ? "Weak now." : "Strong now.")}>
                {piece.weight === "strong" ? "Strong" : "Weak"}
              </button>
              {link === undefined ? (
                <span>{piece.source || "No source"}</span>
              ) : (
                <a href={piece.source} target="_blank" rel="noreferrer noopener" title={piece.source}>
                  {link}
                </a>
              )}
              {piece.by === "You" ? null : <span>{piece.by}</span>}
              {decides ? (
                <span className="eb-tag" title={`Without it, ${withoutIt(question, piece)}`}>
                  Could change it
                </span>
              ) : null}
              {unconfirmed(piece) ? (
                <span className="eb-tag" data-tone="open" title="No words from the source back this up. Open the source before you rely on it.">
                  Not confirmed
                </span>
              ) : null}
              {!piece.aside && saysNothing(question, piece) ? <span className="eb-tag">Same for every answer</span> : null}
              {!piece.aside && (piece.doubt === null || piece.doubt.kept) ? (
                <button type="button" className="eb-plain" onClick={() => change({ aside: true }, "Set aside.")}>
                  Set aside
                </button>
              ) : null}
              {piece.aside ? (
                <button type="button" className="eb-plain" onClick={() => change({ aside: false, doubt: piece.doubt === null || piece.doubt.by === "You" ? null : { ...piece.doubt, kept: true } }, "Counted again.")}>
                  Count it again
                </button>
              ) : null}
              {piece.aside && piece.doubt === null && !saying ? (
                <button type="button" className="eb-plain" onClick={() => setSaying(true)}>
                  Say why
                </button>
              ) : null}
            </span>
            {piece.quote === "" ? null : (
              <details className="eb-words">
                <summary title="This is what the source says. Whether it proves the point is yours to judge.">Words from the source</summary>
                <q>{piece.quote}</q>
                {piece.must === null ? null : (
                  <span>
                    Quoted as the requirement, from {piece.must.source}: <q>{piece.must.quote}</q>
                  </span>
                )}
              </details>
            )}
            {piece.doubt === null ? null : <Doubt piece={piece} change={change} />}
            {saying && piece.aside && piece.doubt === null ? <SayWhy change={change} onDone={() => setSaying(false)} /> : null}
          </>
        )}
      </div>
      {all.map(({ answer, letter }) => {
        const side = piece.marks[answer.id];
        const now = side ?? "none";
        const next = AFTER[now];
        const mark = (next: Side | null): Edit => ({ do: "mark", question: question.id, evidence: piece.id, answer: answer.id, side: next });
        return (
          <div key={answer.id} role="cell">
            <button type="button" className="eb-cell" data-side={side} data-weight={piece.weight} title={`It ${DOES[now]} ${letter}`} aria-label={`“${piece.text}” ${DOES[now]} answer ${letter}, ${answer.text}`} onClick={() => held.edit([mark(next)], { question: question.id, said: `It ${DOES[next ?? "none"]} ${letter} now.`, edits: [mark(side ?? null)] })}>
              <span className="eb-cell-letter" aria-hidden="true">
                {letter}
              </span>
              <span aria-hidden="true">{side === undefined ? "·" : side === "out" ? "Out" : `${SIGN[side]}${COUNTS[piece.weight]}`}</span>
            </button>
          </div>
        );
      })}
    </div>
  );
}

function EditEvidence({ piece, onSave, onRemove, onClose }: { piece: Evidence; onSave: (next: { text: string; source: string; quote: string }) => void; onRemove: () => void; onClose: () => void }) {
  const [text, setText] = useState(piece.text);
  const [source, setSource] = useState(piece.source);
  const form = useEscape(text !== piece.text || source !== piece.source, onClose);
  const bad = text.trim() === "" || tooLong(text, LONGEST.evidence) || tooLong(source, LONGEST.source);
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() === piece.text && source.trim() === piece.source) onClose();
    else onSave({ text, source, quote: source.trim() === piece.source ? piece.quote : "" }); // The words were the old source's.
  };
  return (
    <form ref={form} className="eb-form" aria-label="Change the evidence" onSubmit={save}>
      <textarea autoFocus className="wsp-field" aria-label="What you found" rows={3} value={text} onChange={(event) => setText(event.target.value)} />
      <TooLong text={text} most={LONGEST.evidence} />
      <input className="wsp-field" aria-label="Where it comes from" placeholder="Where it comes from" value={source} onChange={(event) => setSource(event.target.value)} />
      <TooLong text={source} most={LONGEST.source} />
      <span className="eb-acts">
        <Button type="submit" disabled={bad}>
          Save
        </Button>
        <Button look="quiet" onClick={onClose}>
          Cancel
        </Button>
        <Button look="danger" onClick={onRemove}>
          Remove
        </Button>
      </span>
    </form>
  );
}

function AddAnswer({ held, question, onDone }: Props & { onDone: () => void }) {
  const [text, setText] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const form = useEscape(text !== "", onDone);
  const bad = text.trim() === "" || tooLong(text, LONGEST.answer);
  const add = (event: FormEvent) => {
    event.preventDefault();
    const id = freshId("a");
    if (bad || !held.edit([{ do: "addAnswer", question: question.id, answer: { id, text } }], { question: question.id, said: "Answer added.", edits: [{ do: "dropAnswer", question: question.id, id }] })) return;
    // One answer is nothing to choose from, so the field stays for the next.
    setText("");
    if (question.answers.length > 0) onDone();
    else field.current?.focus();
  };
  return (
    <form ref={form} className="eb-line" aria-label="Add an answer" onSubmit={add}>
      <input ref={field} autoFocus className="wsp-field" aria-label="One possible answer" placeholder={question.answers.length === 0 ? "One possible answer" : "Another possible answer"} value={text} onChange={(event) => setText(event.target.value)} />
      <Button type="submit" disabled={bad}>
        Add
      </Button>
      <Button look="quiet" onClick={onDone}>
        Cancel
      </Button>
      <TooLong text={text} most={LONGEST.answer} />
    </form>
  );
}

function AddEvidence({ held, question, onDone }: Props & { onDone: () => void }) {
  const [text, setText] = useState("");
  const [source, setSource] = useState("");
  const [weight, setWeight] = useState<Weight>("weak");
  const [marks, setMarks] = useState<Readonly<Record<string, Side>>>({});
  const form = useEscape(text !== "" || source !== "" || weight !== "weak" || Object.keys(marks).length > 0, onDone);
  const bad = text.trim() === "" || tooLong(text, LONGEST.evidence) || tooLong(source, LONGEST.source);
  useEffect(() => {
    form.current!.scrollIntoView?.({ block: "nearest" });
  }, []);
  const add = (event: FormEvent) => {
    event.preventDefault();
    const id = freshId("e");
    // An answer another window removed meanwhile has nothing to be judged against.
    const kept = Object.fromEntries(Object.entries(marks).filter(([answer]) => question.answers.some((one) => one.id === answer)));
    if (!bad && held.edit([{ do: "addEvidence", question: question.id, evidence: { id, text, source, weight, marks: kept } }], { question: question.id, said: "Evidence added.", edits: [{ do: "dropEvidence", question: question.id, id }] })) onDone();
  };
  return (
    <form ref={form} className="eb-form eb-add" aria-label="Add evidence" onSubmit={add}>
      <textarea autoFocus className="wsp-field" aria-label="What you found" placeholder="One fact" rows={2} value={text} onChange={(event) => setText(event.target.value)} />
      <TooLong text={text} most={LONGEST.evidence} />
      <input className="wsp-field" aria-label="Where it comes from" placeholder="Where it comes from: a link, a file, a person" value={source} onChange={(event) => setSource(event.target.value)} />
      <TooLong text={source} most={LONGEST.source} />
      <Choice
        label="How much should it count? Strong is well sourced, and enough to change the choice by itself."
        value={weight}
        of={[
          ["strong", "Strong"],
          ["weak", "Weak"],
        ]}
        onPick={(next) => setWeight(next as Weight)}
      />
      {question.answers.map((answer) => (
        <Choice
          key={answer.id}
          label={answer.text}
          value={marks[answer.id] ?? ""}
          of={[
            ["for", "Supports"],
            ["", "Says nothing"],
            ["against", "Argues against"],
            ["out", "Rules it out"],
          ]}
          onPick={(next) => setMarks(Object.fromEntries([...Object.entries(marks).filter(([id]) => id !== answer.id), ...(next === "" ? [] : [[answer.id, next as Side] as const])]))}
        />
      ))}
      <span className="eb-acts">
        <Button type="submit" look="primary" disabled={bad}>
          Add it
        </Button>
        <Button look="quiet" onClick={onDone}>
          Cancel
        </Button>
      </span>
    </form>
  );
}

/** A few words of which one holds. */
function Choice({ label, value, of, onPick }: { label: string; value: string; of: readonly (readonly [string, string])[]; onPick: (value: string) => void }) {
  const group = useId();
  return (
    <fieldset className="eb-pick">
      <legend>{label}</legend>
      <span>
        {of.map(([key, words]) => (
          <label key={key}>
            <input type="radio" name={group} checked={value === key} onChange={() => onPick(key)} />
            <span>{words}</span>
          </label>
        ))}
      </span>
    </fieldset>
  );
}
