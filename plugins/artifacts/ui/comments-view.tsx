/** The comments beside a document: those that wait to be sent, and Maker's answers with the changes they made. */
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button, newId } from "@flow-state-dev/workstation/plugin-ui";
import { useAct, useTalk, useWorking } from "./api";
import { useEscape } from "./bits";
import { isOn, marksOf, MOST, says, type Comment, type Mark } from "./comments";
import { words } from "./compare";
import { newWords, quoted, type Spot } from "./marks";
import { useMarks } from "./paint";
import { latest, type Artifact, type Place, type Version } from "./rules";

/** A comment being written: a new one, another wording of one, or a reply. */
interface Writing {
  readonly id: string;
  readonly quote: string;
  readonly place?: Place;
  readonly text: string;
}
/** What Maker did is on screen this long after, in milliseconds, at the latest. */
const SETTLED = 5_000;
type Run = (work: () => Promise<unknown>, done?: string) => Promise<boolean>;

/** Everything about the comments on `artifact` that its screen needs. */
export function useComments(artifact: Artifact, version: Version, sending: boolean, run: Run) {
  const act = useAct();
  const takes = artifact.kind === "document" && !artifact.sample;
  const { talk, refresh } = useTalk(artifact.id, takes);
  const running = useWorking().has(artifact.chat ?? "") || sending;
  /** Maker just took them on, or just finished, and what is read here may be from before that. */
  const [settling, setSettling] = useState(false);
  useEffect(() => {
    if (running) return setSettling(true);
    refresh();
    const timer = setTimeout(() => setSettling(false), SETTLED);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);
  const [writing, setWriting] = useState<Writing>();
  const newest = latest(artifact);
  const isNewest = version === newest;
  const does = (action: string, input: Record<string, unknown>, done?: string) =>
    run(async () => {
      await act(action, { artifact: artifact.id, ...input });
      refresh();
    }, done);
  return {
    takes,
    working: running,
    settling,
    writing,
    setWriting,
    refresh,
    isNewest,
    waiting: takes ? talk.comments.filter((one) => one.state !== "answered") : [],
    answered: takes ? talk.comments.filter((one) => one.state === "answered" && one.on === version.key) : [],
    marks: takes ? marksOf(talk, version.key) : [],
    start: (quote: string, place?: Place) => setWriting({ id: newId("comment"), quote, place, text: "" }),
    keep: (one: Writing) => does("comment", { comment: { ...one, on: newest.key } }).then((done) => void (done && setWriting(undefined))),
    drop: (id: string) => does("dropComment", { id }),
    undo: (marks: readonly number[]) => does("undoChanges", { newest: newest.n, marks }, marks.length === 1 ? "Undone, as a new version." : `${marks.length} changes undone, as a new version.`),
  };
}
export type Comments = ReturnType<typeof useComments>;

const short = (text: string, most = 90) => (text.length > most ? `${text.slice(0, most).replace(/\s+\S*$/, "")}…` : text);

/** `children` stand under the comments that wait, to send them. */
export function CommentsPanel({ comments, content, drawn, onPick, children }: { comments: Comments; content: string; drawn: RefObject<HTMLElement | null>; onPick: () => void; children: ReactNode }) {
  const { settling, answered, drop, isNewest, keep, marks, setWriting, undo, waiting, working, writing } = comments;
  const [active, setActive] = useState<string>();
  const panel = useRef<HTMLElement>(null);
  const shown = isNewest ? waiting : [];
  const unasked = marks.flatMap((mark, at) => (mark.comments.length === 0 ? [{ mark, at }] : []));
  // Each reads the document up to its place, too much work for every key typed beside a long one.
  const changed = useMemo(() => marks.flatMap((mark, at) => newWords(mark.comments[0] ?? `change-${at}`, mark, content) ?? []), [marks, content]);
  const spots: Spot[] = [
    ...changed,
    ...[...shown, ...answered.filter((one) => !marks.some((mark) => mark.comments.includes(one.id))), ...(writing === undefined ? [] : [writing])].flatMap((one) => (one.quote === "" ? [] : [quoted(one.id, one.quote, one.place)])),
  ];
  const show = useMarks(drawn, spots, writing?.id ?? active, (id) => {
    setActive(id);
    onPick();
    panel.current?.querySelector(`[data-about="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" });
  });
  const pick = (id: string) => {
    setActive(id);
    show(id);
  };

  const change = ({ mark, at }: { mark: Mark; at: number }, elsewhere = false) => (
    <div key={at} className="af-diff">
      {elsewhere ? <span className="af-quiet">Also changed for this:</span> : null}
      <Difference mark={mark} />
    </div>
  );
  const undoing = (which: readonly number[]) =>
    isNewest && which.length > 0 ? (
      <Button look="quiet" disabled={working} onClick={() => void undo(which)}>
        Undo
      </Button>
    ) : null;
  const card = (id: string, label: string, children: ReactNode, look?: string) => (
    <li key={id} data-about={id} data-active={active === id || undefined} data-look={look} aria-label={label} onClick={() => pick(id)}>
      {children}
    </li>
  );
  const about = (one: { quote: string }) => <q className="af-quiet">{short(one.quote)}</q>;
  const writer = writing === undefined ? null : <Writer key={writing.id} writing={writing} onSave={keep} onClose={() => setWriting(undefined)} />;

  const asks = (one: Comment) => one.outcome === "needs_info";
  const reply = (one: Comment) => {
    const own = marks.flatMap((mark, at) => (mark.comments.includes(one.id) ? [{ mark, at }] : []));
    return card(
      one.id,
      `Answered: ${one.text}`,
      <>
        {one.quote === "" ? null : about(one)}
        <p>{one.text}</p>
        <p className="af-answer">
          <strong data-outcome={one.outcome}>{one.outcome === "changed" && own.length === 0 ? "Undone" : OUTCOMES[one.outcome!]}</strong> {one.note}
        </p>
        {own.map((mine) => change(mine, one.quote !== "" && !isOn(mine.mark, one.quote)))}
        {isNewest ? (
          <div className="af-strip">
            <Button look={one.outcome === "needs_info" ? undefined : "quiet"} disabled={working} onClick={() => comments.start(one.quote, one.place)}>
              Reply
            </Button>
            {undoing(own.map(({ at }) => at))}
            {own.length > 0 ? null : (
              <Button look="quiet" onClick={() => void drop(one.id)}>
                Dismiss
              </Button>
            )}
          </div>
        ) : null}
      </>,
    );
  };

  return (
    <section ref={panel} className="af-comments" aria-label="Comments">
      {shown.length + answered.length + unasked.length === 0 && writing === undefined ? (
        <p className="af-quiet">{isNewest ? "Select words in the document and press Comment. Your comments wait here until you send them, all at once." : "Nothing was commented on in this version."}</p>
      ) : null}
      <ul>
        {/* What waits for the user comes first. */}
        {answered.filter(asks).map(reply)}
        {unasked.map((one) =>
          card(
            `change-${one.at}`,
            "A change you didn’t ask for",
            <>
              <strong>You didn’t ask for this</strong>
              {change(one)}
              <div className="af-strip">{undoing([one.at])}</div>
            </>,
            "unasked",
          ),
        )}
        {answered.filter((one) => !asks(one)).map(reply)}
        {shown.map((one) =>
          writing?.id === one.id ? (
            <li key={one.id}>{writer}</li>
          ) : (
            card(
              one.id,
              `Comment: ${one.text}`,
              <>
                {one.quote === "" ? null : about(one)}
                <p>{one.text}</p>
                <Waits one={one} working={working || settling} onEdit={() => setWriting(one)} onDrop={() => void drop(one.id)} />
              </>,
            )
          ),
        )}
        {writing === undefined || shown.some((one) => one.id === writing.id) ? null : <li>{writer}</li>}
      </ul>
      {children}
    </section>
  );
}
const OUTCOMES = { changed: "Changed.", unchanged: "Left as it was.", needs_info: "Maker needs to know:" } as const;

function Waits({ one, working, onEdit, onDrop }: { one: Comment; working: boolean; onEdit: () => void; onDrop: () => void }) {
  if (one.state === "sent" && working) return <p className="af-quiet">Maker has it.</p>;
  return (
    <>
      {one.state === "sent" ? <p className="af-quiet">Maker didn’t answer this one. It goes again with the next you send.</p> : null}
      <div className="af-strip">
        <Button look="quiet" onClick={onEdit}>
          Edit
        </Button>
        <Button look="quiet" onClick={onDrop}>
          Delete
        </Button>
      </div>
    </>
  );
}

/** What went, struck, and what came, in the words around it. */
function Difference({ mark }: { mark: Mark }) {
  const [before, after] = [says(mark.before), says(mark.after)];
  if (before === after) return <p className="af-quiet">The same words, written another way.</p>;
  return <Changed before={before} after={after} />;
}
/** Words with what was taken out and put in marked. */
export function Changed({ before, after }: { before: string; after: string }) {
  return <p>{words(before, after).map(({ is, text }, at) => (is === "gone" ? <del key={at}>{text}</del> : is === "new" ? <ins key={at}>{text}</ins> : <span key={at}>{text}</span>))}</p>;
}

function Writer({ writing, onSave, onClose }: { writing: Writing; onSave: (one: Writing) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState(writing.text);
  const [saving, setSaving] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    box.current!.focus();
    box.current!.setSelectionRange(box.current!.value.length, box.current!.value.length);
  }, []);
  useEscape(true, onClose);
  const save = () => {
    if (text.trim() === "" || saving) return;
    setSaving(true);
    void onSave({ id: writing.id, quote: writing.quote, place: writing.place, text: text.trim() }).finally(() => setSaving(false));
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      {writing.quote === "" ? null : <q className="af-quiet">{short(writing.quote)}</q>}
      <textarea
        ref={box}
        className="wsp-field"
        rows={2}
        aria-label="Your comment"
        placeholder="What should be different?"
        maxLength={MOST.comment}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          save();
        }}
      />
      <div className="af-strip">
        <Button type="submit" disabled={text.trim() === "" || saving}>
          Save comment
        </Button>
        <Button look="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
