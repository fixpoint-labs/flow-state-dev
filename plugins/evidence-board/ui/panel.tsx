/** Beside the board: who stands on what, and the card or string that is chosen. All of the plugin without a mouse, and all of it in a narrow window. */
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { Held } from "./api";
import { type Chosen, retie, Scissors, sourceName } from "./cork";
import { before, type Card, type Edit, forecast, freeSpot, freshId, LONGEST, MOST, pull, type Side, signed, standings, sum, type Tie, type Weight as Weighs } from "./rules";
import { Button } from "./shared/parts";

/** What is open beside the board: one card or string, or the form for a new card. */
export type Open = Chosen | { readonly kind: "new"; readonly what: Card["kind"] };
type Props = { held: Held; onOpen: (open: Open) => void };
/** A new card half written. The case holds it, because the form is made again when the board changes size. */
export type Draft = { readonly text?: string; readonly source?: string; readonly weight?: Weighs; readonly theory?: string; readonly side?: Side };
type Drafts = { draft: Draft; onDraft: (draft: Draft) => void };

/** What is open, if anything. */
export function Opened({ held, open, onOpen, draft, onDraft }: Props & Drafts & { open: Open }) {
  const { board } = held;
  const card = open?.kind === "card" ? board.cards.find((one) => one.id === open.id) : undefined;
  const tie = open?.kind === "tie" ? board.ties.find((one) => one.id === open.id) : undefined;
  return (
    <>
      {open?.kind === "new" ? <NewCard key={open.what} held={held} what={open.what} onOpen={onOpen} draft={draft} onDraft={onDraft} /> : null}
      {card === undefined ? null : <OneCard key={card.id} held={held} card={card} onOpen={onOpen} />}
      {tie === undefined ? null : <OneTie key={tie.id} held={held} tie={tie} onOpen={onOpen} />}
    </>
  );
}

/** The frame of what is open. It comes into view, and takes the keyboard when that is what opened it. */
function One({ label, title, onClose, children }: { label: string; title: ReactNode; onClose: () => void; children: ReactNode }) {
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    const node = section.current!;
    node.scrollIntoView?.({ block: "nearest" });
    if (!node.contains(document.activeElement) && document.activeElement?.matches(":focus-visible") === true) node.focus({ preventScroll: true });
  }, []);
  return (
    <section ref={section} tabIndex={-1} className="eb-one" aria-label={label}>
      <div className="eb-head">
        <h3>{title}</h3>
        <Button look="quiet" onClick={onClose}>
          Close
        </Button>
      </div>
      {children}
    </section>
  );
}

/** The theories, strongest first, each with its strings, and the clues tied to none. */
export function Standings({ held, onOpen }: Props) {
  const { board } = held;
  const { ranked, leader } = standings(board);
  const loose = board.cards.filter((card) => card.kind === "clue" && !board.ties.some((tie) => tie.clue === card.id));
  const top = Math.max(1, ...ranked.map((one) => one.strength));
  return (
    <section className="eb-standings" aria-label="Standings">
      <ol>
        {ranked.map((one) => (
          <li key={one.theory.id} data-fallen={one.fallen || undefined} data-leads={leader?.id === one.theory.id || undefined}>
            <button type="button" className="eb-row" onClick={() => onOpen({ kind: "card", id: one.theory.id })}>
              <span className="eb-row-words">{one.theory.text}</span>
              <span className="eb-row-tag">{leader?.id === one.theory.id ? "Leads" : one.fallen ? "Fallen" : ""}</span>
              <span className="eb-row-strength">
                <span className="eb-hidden">Strength </span>
                {signed(one.strength)}
              </span>
            </button>
            <div className="eb-bar" aria-hidden="true">
              <span style={{ transform: `scaleX(${Math.max(0, one.strength) / top})` }} />
            </div>
            {one.ties.length === 1 ? null : <p className="eb-sum">{sum(board, one)}</p>}
            <ul>
              {one.ties.map((tie) => (
                <TieLine key={tie.id} held={held} tie={tie} words={board.cards.find((card) => card.id === tie.clue)!.text} onOpen={onOpen} />
              ))}
            </ul>
          </li>
        ))}
      </ol>
      {loose.length === 0 ? null : (
        <div className="eb-untied">
          <h3>Not linked yet</h3>
          <ul>
            {loose.map((card) => (
              <li key={card.id}>
                <button type="button" className="eb-tie-words" onClick={() => onOpen({ kind: "card", id: card.id })}>
                  {card.text}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function TieLine({ held, tie, words, onOpen }: Props & { tie: Tie; words: string }) {
  const { board, edit } = held;
  const says = useId();
  return (
    <li className="eb-tie" data-side={tie.side} data-doubt={tie.doubt !== null || undefined}>
      <span className="eb-pull">
        {tie.side === "for" ? "+" : "−"}
        {Math.abs(pull(board, tie))}
      </span>
      <button type="button" className="eb-tie-words" onClick={() => onOpen({ kind: "card", id: tie.clue })}>
        {words}
      </button>
      <button type="button" className="eb-snip" title={forecast(board, tie.id)} aria-label={`Cut “${words}”`} aria-describedby={says} onClick={() => edit([{ do: "cut", id: tie.id }], { said: "String cut.", edits: [retie(tie)] })}>
        <Scissors />
      </button>
      <span id={says} className="eb-hidden">
        {forecast(board, tie.id)}
      </span>
      {tie.doubt === null ? null : (
        <div className="eb-doubted">
          <span className="eb-doubt">
            {tie.doubt.by}: {tie.doubt.why}
          </span>
          <Keep held={held} tie={tie} />
        </div>
      )}
    </li>
  );
}

const Keep = ({ held, tie }: { held: Held; tie: Tie }) => (
  <Button look="quiet" title="The doubt is wrong: keep the string" onClick={() => held.edit([{ do: "doubt", id: tie.id, doubt: null }], { said: "Doubt cleared.", edits: [{ do: "doubt", id: tie.id, doubt: tie.doubt }] })}>
    Keep string
  </Button>
);

function OneTie({ held, tie, onOpen }: Props & { tie: Tie }) {
  const { board, edit } = held;
  const text = (id: string) => board.cards.find((card) => card.id === id)!.text;
  const turn = (side: Side) => side !== tie.side && edit([{ do: "tie", tie: { ...tie, side } }], { said: side === "for" ? "It supports now." : "It argues against now.", edits: [{ do: "tie", tie }] });
  return (
    <One
      label="The chosen string"
      onClose={() => onOpen(undefined)}
      title={
        <>
          “{text(tie.clue)}” <SidePick value={tie.side} onPick={turn} /> “{text(tie.theory)}”
        </>
      }
    >
      {tie.doubt === null ? null : (
        <p className="eb-doubt">
          {tie.doubt.by}: {tie.doubt.why}
        </p>
      )}
      <div className="eb-acts">
        <Button onClick={() => (edit([{ do: "cut", id: tie.id }], { said: "String cut.", edits: [retie(tie)] }), onOpen(undefined))}>
          <Scissors /> Cut
        </Button>
        {tie.doubt === null ? null : <Keep held={held} tie={tie} />}
        <span className="eb-forecast">{forecast(board, tie.id)}</span>
      </div>
    </One>
  );
}

function SidePick({ value, onPick }: { value: Side; onPick: (side: Side) => void }) {
  return (
    <Pick
      label="What the clue does to the theory"
      value={value}
      onPick={onPick}
      of={[
        ["for", "supports"],
        ["against", "argues against"],
      ]}
    />
  );
}

/** A few words of which one holds. */
function Pick<T extends string>({ label, value, of, onPick }: { label: string; value: T; of: readonly (readonly [T, string])[]; onPick: (value: T) => void }) {
  const name = useId();
  return (
    <span role="radiogroup" aria-label={label} className="eb-pick">
      {of.map(([key, words]) => (
        <label key={key}>
          <input type="radio" name={name} checked={value === key} onChange={() => onPick(key)} />
          <span>{words}</span>
        </label>
      ))}
    </span>
  );
}

const WEIGHTS = [
  ["solid", "Solid, counts 3"],
  ["shaky", "Shaky, counts 1"],
] as const;

function OneCard({ held, card, onOpen }: Props & { card: Card }) {
  const { board, edit } = held;
  // Only what is being typed is held here: a field left alone shows, and saves, nothing old.
  const [typed, setTyped] = useState<{ text?: string; source?: string }>({});
  const { text = card.text, source = card.source } = typed;
  const clue = card.kind === "clue";
  const save = (event?: FormEvent) => {
    event?.preventDefault();
    setTyped({});
    if (text.trim() === "") return;
    if (text.trim() !== card.text || source.trim() !== card.source) edit([{ do: "change", id: card.id, text, source }], { said: "Saved.", edits: [{ do: "change", id: card.id, text: card.text, source: card.source }] });
  };
  const mine = board.ties.filter((tie) => tie.clue === card.id || tie.theory === card.id);
  const down = () => {
    const put: Edit[] = [{ do: "pin", card }, ...mine.map(retie)];
    edit([{ do: "unpin", id: card.id }], { said: clue ? "Clue taken down." : "Theory taken down.", edits: put });
    onOpen(undefined);
  };
  const free = board.cards.filter((other) => other.kind === "theory" && !mine.some((tie) => tie.theory === other.id));
  const link = clue && /^https?:\/\//.test(card.source) ? card.source : undefined;
  return (
    <One label={clue ? "The chosen clue" : "The chosen theory"} title={`${clue ? "Clue" : "Theory"}${card.by === "You" ? "" : ` from ${card.by}`}`} onClose={() => onOpen(undefined)}>
      <form onSubmit={save}>
        <textarea className="eb-field" aria-label={clue ? "What you found" : "The theory"} rows={2} maxLength={LONGEST[card.kind]} value={text} onChange={(event) => setTyped({ ...typed, text: event.target.value })} onBlur={() => save()} onKeyDown={(event) => event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && save(event)} />
        {clue ? (
          <>
            <input className="eb-field" aria-label="Where it comes from" placeholder="Where it comes from" maxLength={LONGEST.source} value={source} onChange={(event) => setTyped({ ...typed, source: event.target.value })} onBlur={() => save()} />
            {link === undefined ? null : (
              <a href={link} target="_blank" rel="noreferrer noopener">
                Open {sourceName(link)}
              </a>
            )}
            <Pick label="How sure it is" value={card.weight} of={WEIGHTS} onPick={(weight: Weighs) => edit([{ do: "change", id: card.id, weight }], { said: `${weight === "solid" ? "Solid" : "Shaky"} now.`, edits: [{ do: "change", id: card.id, weight: card.weight }] })} />
          </>
        ) : null}
        <button type="submit" hidden />
      </form>
      <div className="eb-acts">
        {clue
          ? free.map((theory) => (
              <Button
                key={theory.id}
                onClick={() => {
                  const id = freshId("s");
                  edit([{ do: "tie", tie: { id, clue: card.id, theory: theory.id, side: "for" } }], { said: "Clue linked.", edits: [{ do: "cut", id, ...before(theory) }] });
                  onOpen({ kind: "tie", id });
                }}
              >
                <span className="eb-clip">Link to “{theory.text}”</span>
              </Button>
            ))
          : null}
        <Button look="danger" onClick={down}>
          Take down
        </Button>
      </div>
    </One>
  );
}

function NewCard({ held, what, onOpen, draft, onDraft }: Props & Drafts & { what: Card["kind"] }) {
  const { board, edit } = held;
  const theories = board.cards.filter((card) => card.kind === "theory");
  const [first] = useState(standings(board).leader?.id ?? theories[0]?.id ?? "");
  const { text = "", source = "", weight = "shaky", theory = first, side = "for" } = draft;
  const set = (change: Draft) => onDraft({ ...draft, ...change });
  const full = board.cards.filter((card) => card.kind === what).length >= MOST[what];
  const pin = (event: FormEvent) => {
    event.preventDefault();
    if (full || text.trim() === "") return;
    const id = freshId(what === "theory" ? "t" : "c");
    const tied = what === "clue" && theories.some((one) => one.id === theory);
    const near = tied ? theories.find((one) => one.id === theory) : undefined;
    const edits: Edit[] = [{ do: "pin", card: { id, kind: what, text, source, weight, ...freeSpot(board.cards, what, near) } }];
    if (tied) edits.push({ do: "tie", tie: { id: freshId("s"), clue: id, theory, side } });
    edit(edits, { said: what === "theory" ? "Theory pinned." : "Clue pinned.", edits: [{ do: "unpin", id, ...before(near) }] });
    onOpen(undefined);
  };
  return (
    <One label={what === "theory" ? "New theory" : "New clue"} title={what === "theory" ? "New theory" : "New clue"} onClose={() => onOpen(undefined)}>
      <form onSubmit={pin}>
        <textarea autoFocus className="eb-field" aria-label={what === "theory" ? "One possible answer" : "What you found"} placeholder={what === "theory" ? "One possible answer" : "What you found"} rows={2} maxLength={LONGEST[what]} value={text} onChange={(event) => set({ text: event.target.value })} onKeyDown={(event) => event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && pin(event)} />
        {what === "theory" ? null : (
          <>
            <input className="eb-field" aria-label="Where it comes from" placeholder="Where it comes from" maxLength={LONGEST.source} value={source} onChange={(event) => set({ source: event.target.value })} />
            <Pick label="How sure it is" value={weight} of={WEIGHTS} onPick={(next: Weighs) => set({ weight: next })} />
            {theories.length === 0 ? null : (
              <div className="eb-to">
                It <SidePick value={side} onPick={(next) => set({ side: next })} />
                <select className="eb-field" aria-label="Which theory" value={theory} onChange={(event) => set({ theory: event.target.value })}>
                  {theories.map((one) => (
                    <option key={one.id} value={one.id}>
                      {one.text}
                    </option>
                  ))}
                  <option value="">No theory yet</option>
                </select>
              </div>
            )}
          </>
        )}
        <Button type="submit" look="primary" disabled={full || text.trim() === ""}>
          Pin it
        </Button>
        {full ? <p className="eb-doubt">The board is full. Take {what === "theory" ? "a theory" : "a clue"} down first.</p> : null}
      </form>
    </One>
  );
}
