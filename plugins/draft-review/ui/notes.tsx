/** What stands beside the document: comments with their answers, changes nobody asked for, and the box a comment is written in. */
import { type FormEvent, type ReactNode, useEffect, useRef } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { useEscape } from "./keys";
import { shortOf } from "./redline";
import { type Change, type Comment, isUnasked, isWhole, MOST } from "./rules";

const short = (text: string, most = 90) => (text.length > most ? `${text.slice(0, most).replace(/\s+\S*$/, "")}…` : text);
/** What went and what came, without a comma or a stop they start with. */
const wordsOfChange = (change: Change) => [shortOf(change).gone, shortOf(change).put].map((text) => text.replace(/^[,.;:]\s*(?=\S)/, "")) as [string, string];
/** A change's words: what went, struck, and what came. */
function ChangeWords({ change }: { change: Change }) {
  const [gone, put] = wordsOfChange(change);
  return (
    <span className="rv-words">
      {gone === "" ? null : <del>{short(gone)}</del>} {put === "" ? null : <ins>{short(put)}</ins>}
      {gone === "" && put === "" ? "Only the spacing" : null}
    </span>
  );
}

/** A box to write in. Enter alone makes a new line; Ctrl or Cmd with Enter saves. */
export function Writer({ label, value, save, placeholder, hint, rows = 3, paragraph, onChange, onSave, onCancel }: {
  label: string; value: string; save: string; placeholder?: string; hint?: string; rows?: number;
  /** A paragraph of the document, which may be left empty: in its letters, or in even ones for a table or code. */
  paragraph?: "prose" | "code"; onChange: (text: string) => void; onSave: () => void; onCancel: () => void;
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
        ref={field} className="wsp-field" data-paragraph={paragraph} aria-label={label} placeholder={placeholder} rows={rows} value={value} maxLength={paragraph === undefined ? MOST.comment : undefined}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit(event);
        }}
      />
      <div className="rv-actions">
        <Button type="submit" disabled={paragraph === undefined && value.trim() === ""}>{save}</Button>
        <Button look="quiet" onClick={onCancel}>Cancel</Button>
        {hint === undefined ? null : <span className="rv-unsent">{hint}</span>}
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
const quoted = (text: string) => `“${short(text, 80)}”`;

/** One comment and what came of it. `on` and `says` are its changes: on its own words, and elsewhere. */
export function CommentCard({ comment, on, says, active, fresh, still, onPick, onAccept, onReopen, onReply, onReword, onDiscard, onUndo, writer }: {
  comment: Comment; on: readonly Change[]; says: readonly Change[]; active: boolean;
  /** It was answered in this version, not in one before. */
  fresh: boolean;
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
  const lost = comment.span === null && !isWhole(comment);
  const asks = outcome === "needs_info" || outcome === "missing";
  /** It says it did something that can't be found. */
  const empty = fresh && outcome === "changed" && on.length + says.length === 0;
  const undone = on.length > 0 && on.every((one) => one.out);
  if (state === "accepted")
    return (
      <Card note={comment.id} active={active} label={`${asks ? "Dismissed" : "Accepted"} comment: ${words.at(-1)!.text}`} onPick={onPick} look="quiet">
        <div className="rv-done">
          {asks || undone ? <span className="rv-about">{asks ? "Dismissed" : "Undone"}</span> : <span className="rv-tick" aria-hidden="true">✓</span>}
          <span className="rv-clip">{words.at(-1)!.text}</span>
          {still ? null : <Button look="quiet" onClick={onReopen}>Reopen</Button>}
        </div>
      </Card>
    );
  return (
    <Card note={comment.id} active={active} label={`Comment${isWhole(comment) ? " on the whole document" : ` on ${quoted(quote)}`}`} onPick={onPick}>
      {isWhole(comment) ? <p className="rv-about">On the whole document</p> : null}
      {lost ? <p className="rv-about">On {quoted(quote)}, which is no longer there</p> : null}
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
          {last === undefined || last === "" || undone ? null : <p>{last}</p>}
          {outcome === "missing" ? <p>The new version came back without an answer to this one. Reply to send it again.</p> : null}
          {empty ? <p className="rv-warn">It says this was changed, but nothing in the document did.</p> : null}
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
            {asks || empty ? <Button onClick={onReply}>Reply</Button> : null}
            <Button look={asks || empty ? "quiet" : undefined} onClick={onAccept}>{asks ? "Dismiss" : undone ? "Done" : "Accept"}</Button>
            <span className="rv-more">
              {asks || empty ? null : <Button look="quiet" onClick={onReply}>Reply</Button>}
              {on.length === 0 ? null : <Button look="quiet" onClick={() => onUndo(on, !undone)}>{undone ? "Put it back" : "Undo"}</Button>}
            </span>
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
  const open = isUnasked(change) && !change.kept && !change.out;
  const [gone, put] = wordsOfChange(change);
  const what = change.out ? "Undone" : change.yours ? "Your edit" : open ? "You didn't ask for this" : change.kept ? "Kept" : "Also changed for";
  const undo = still ? null : <Button look={open ? undefined : "quiet"} onClick={() => onUndo(!change.out)}>{change.out ? "Put it back" : "Undo"}</Button>;
  return (
    <Card note={change.id} active={active} label={`${what}: ${short(reason ?? (put || gone))}`} onPick={onPick} look={open ? "needs" : "quiet"}>
      {open ? (
        <>
          <p><span className="rv-what" data-open="">{what}</span></p>
          <p><ChangeWords change={change} /></p>
          {still ? null : (
            <div className="rv-actions">
              <Button onClick={onKeep}>Keep</Button>
              {undo}
            </div>
          )}
        </>
      ) : (
        <div className="rv-done">
          <span className="rv-clip">
            <span className="rv-what">{what}</span> {reason === undefined || change.out ? change.out && put !== "" ? short(put) : <ChangeWords change={change} /> : quoted(reason)}
          </span>
          {undo}
        </div>
      )}
    </Card>
  );
}
