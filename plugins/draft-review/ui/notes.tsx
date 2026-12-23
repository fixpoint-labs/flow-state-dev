/** What stands beside the document: comments with their answers, changes nobody asked for, and the box a comment is written in. */
import { type FormEvent, type ReactNode, useEffect, useRef } from "react";
import { useEscape } from "./keys";
import { cut, parse } from "./markdown";
import { type Change, type Comment, isUnasked, MOST } from "./rules";
import { Button } from "./shared/parts";

/** A change's words in one short line. */
export function wordsOfChange(change: Change): string {
  const words = (source: string) => cut(source.trim()).map((one) => parse(one.text).plain).join(" ").replace(/\s+/g, " ").trim();
  const short = (text: string) => (text.length > 90 ? `${text.slice(0, 90).replace(/\s+\S*$/, "")}…` : text);
  return change.after.trim() === "" ? short(words(change.before)) : short(words(change.after));
}

/** A box to write in. Enter alone makes a new line; Ctrl or Cmd with Enter saves. */
export function Writer({ label, value, save, placeholder, rows = 3, mono, onChange, onSave, onCancel }: {
  label: string; value: string; save: string; placeholder?: string; rows?: number; mono?: boolean; onChange: (text: string) => void; onSave: () => void; onCancel: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const box = field.current!;
    box.focus({ preventScroll: true });
    box.setSelectionRange(box.value.length, box.value.length);
    // Once it stands where it belongs.
    const frame = requestAnimationFrame(() => box.closest(".rv-writer")?.scrollIntoView?.({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, []);
  useEscape(true, onCancel);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSave();
  };
  return (
    <form className="rv-writer" onSubmit={submit}>
      <textarea
        ref={field} className="rv-field" data-mono={mono ? "" : undefined} aria-label={label} placeholder={placeholder} rows={rows} value={value} maxLength={mono ? undefined : MOST.comment}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit(event);
        }}
      />
      <div className="rv-actions">
        <Button type="submit" disabled={!mono && value.trim() === ""}>{save}</Button>
        <Button look="quiet" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

export interface CardProps {
  readonly note: string;
  readonly active: boolean;
  readonly label: string;
  readonly onPick: (note: string) => void;
  readonly children: ReactNode;
  readonly look?: "needs" | "quiet";
}
export function Card({ note, active, label, onPick, children, look }: CardProps) {
  // By mouse only on the click: a card moves when it is picked, and the press on its button would miss.
  return (
    <section className="rv-card" data-note={note} data-active={active ? "" : undefined} data-look={look} aria-label={label} onClick={() => onPick(note)} onFocus={(event) => event.target.matches(":focus-visible") && onPick(note)}>
      {children}
    </section>
  );
}

const OUTCOMES = { changed: "Changed", unchanged: "Left as it was", needs_info: "Needs something from you", missing: "Not answered" } as const;
const quoted = (text: string) => (text.length > 80 ? `“${text.slice(0, 80).replace(/\s+\S*$/, "")}…”` : `“${text}”`);

/** One comment and what came of it. `on` and `says` are its changes: on its own words, and elsewhere. */
export function CommentCard({ comment, on, says, active, lost, still, onPick, onAccept, onReopen, onReply, onReword, onDiscard, onUndo, writer }: {
  comment: Comment; on: readonly Change[]; says: readonly Change[]; active: boolean;
  /** Its words are gone from the document. */
  lost: boolean;
  /** Nothing can be changed now. */
  still: boolean;
  onPick: (note: string) => void; onAccept: () => void; onReopen: () => void; onReply: () => void; onReword: () => void; onDiscard: () => void; onUndo: (changes: readonly Change[], out: boolean) => void;
  /** The box, while this comment is being written or replied to. */
  writer: ReactNode;
}) {
  const { talk, state, outcome, quote } = comment;
  const answered = state === "answered" || state === "accepted";
  const last = answered && talk.at(-1)?.by === "reviser" ? talk.at(-1)!.text : undefined;
  const words = talk.slice(0, last === undefined ? undefined : -1);
  const undone = on.length > 0 && on.every((one) => one.out);
  if (state === "accepted")
    return (
      <Card note={comment.id} active={active} label={`Accepted comment: ${words.at(-1)!.text}`} onPick={onPick} look="quiet">
        <div className="rv-done">
          <span className="rv-tick" aria-hidden="true">✓</span>
          <span className="rv-clip">{words.at(-1)!.text}</span>
          {still ? null : <Button look="quiet" onClick={onReopen}>Reopen</Button>}
        </div>
      </Card>
    );
  return (
    <Card note={comment.id} active={active} label={`Comment${quote === "" ? " on the whole document" : ` on ${quoted(quote)}`}`} onPick={onPick}>
      {comment.span === null && !lost ? <p className="rv-about">On the whole document</p> : null}
      {lost ? <p className="rv-about">{quote === "" ? "" : `On ${quoted(quote)}, which is no longer there`}</p> : null}
      {words.map((one, at) =>
        writer !== undefined && state === "draft" && at === words.length - 1 ? null : (
          <p key={at} className="rv-said" data-by={one.by}>
            {one.text}
          </p>
        ),
      )}
      {answered && outcome !== null ? (
        <div className="rv-answer">
          <span className="rv-outcome" data-outcome={outcome}>{undone ? "Change undone" : OUTCOMES[outcome]}</span>
          {last === undefined || last === "" ? null : <p>{last}</p>}
          {outcome === "missing" ? <p>The new version came back without an answer to this one. Reply to send it again.</p> : null}
          {outcome === "changed" && on.length + says.length === 0 ? <p className="rv-warn">It says this was changed, but nothing in the document did.</p> : null}
        </div>
      ) : null}
      {writer ??
        (still ? null : state === "draft" ? (
          <div className="rv-actions">
            <span className="rv-unsent">Not sent yet</span>
            <Button look="quiet" onClick={onReword}>Edit</Button>
            <Button look="quiet" onClick={onDiscard}>Delete</Button>
          </div>
        ) : answered ? (
          <div className="rv-actions">
            <Button onClick={onAccept}>{outcome === "needs_info" || outcome === "missing" ? "Dismiss" : "Accept"}</Button>
            <Button look="quiet" onClick={onReply}>Reply</Button>
            {on.length === 0 ? null : <Button look="quiet" onClick={() => onUndo(on, !undone)}>{undone ? "Put it back" : "Undo"}</Button>}
          </div>
        ) : null)}
    </Card>
  );
}

/** A change that no comment's words explain: nobody asked, the reviser says it was for a comment elsewhere, or it is yours. */
export function ChangeCard({ change, reason, active, still, onPick, onUndo, onKeep }: {
  change: Change;
  /** The comment it is said to be for. */
  reason: string | undefined;
  active: boolean; still: boolean; onPick: (note: string) => void; onUndo: (out: boolean) => void; onKeep: () => void;
}) {
  const unasked = isUnasked(change);
  const open = unasked && !change.kept && !change.out;
  const what = change.yours ? "Your edit" : unasked ? (open ? "Nobody asked for this" : "Not asked for") : "Also changed, for";
  return (
    <Card note={change.id} active={active} label={`${what}: ${wordsOfChange(change)}`} onPick={onPick} look={open ? "needs" : "quiet"}>
      <div className="rv-change">
        <p>
          <span className="rv-what" data-open={open ? "" : undefined}>{what}</span>
          {reason === undefined ? null : <span className="rv-reason"> {quoted(reason)}</span>}
        </p>
        {change.out ? <p className="rv-about">Undone. The words before are back.</p> : null}
      </div>
      {still ? null : (
        <div className="rv-actions">
          {open ? <Button onClick={onKeep}>Keep</Button> : null}
          <Button look={open ? undefined : "quiet"} onClick={() => onUndo(!change.out)}>{change.out ? "Put it back" : "Undo"}</Button>
        </div>
      )}
    </Card>
  );
}
