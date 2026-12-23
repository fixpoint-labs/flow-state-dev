/** One review: the document, what is said about it beside it, and the next thing to do above it. */
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Held, type Links, useArtifacts, useSaveToArtifacts, useVersion } from "./api";
import { type Beside, Margin } from "./beside";
import { useEscape } from "./keys";
import { parse } from "./markdown";
import { ChangeCard, CommentCard, Writer } from "./notes";
import { ago, copyText, count, download } from "./out";
import { type Mark, Paper } from "./paper";
import { type Block, type Change, changesOf, type Comment, documentOf, type Edit, isChange, isLocked, isOpen, isSettled, isUnasked, latest, openOf, placeOf, quoteFrom, rangeOf, refit, type Span, textOf, type Version, wordsOf } from "./rules";
import { spanOf } from "./selection";
import { errorText, newId } from "./shared/page";
import { mainScreenOpener } from "./shared/main-screen";
import { Announce, Button, FullWindow, Loading, Problem, SampleNote } from "./shared/parts";

/** What is being written: a new comment, a reply, a comment's new words, or a paragraph's. One at a time. */
type Desk =
  /** `quote` is the words it is on. Without a `span` they are gone, or it is on the whole document. */
  | { readonly kind: "comment"; readonly span: Span | null; readonly quote: string; readonly text: string }
  | { readonly kind: "reply" | "reword"; readonly id: string; readonly text: string }
  /** `from` is the paragraph as it was when the writing began. */
  | { readonly kind: "edit"; readonly block: string; readonly from: string; readonly text: string };

/** What had the keyboard before the box opened, as a selector. */
const originOf = (desk: Desk | undefined): string | undefined => {
  if (desk === undefined) return undefined;
  if ("id" in desk) return `.rv-card[data-note="${CSS.escape(desk.id)}"] button`;
  const block = desk.kind === "edit" ? desk.block : desk.span?.block;
  return block === undefined ? undefined : `[data-block="${CSS.escape(block)}"]`;
};
const deskKey = (id: string) => `draft-review:desk:${id}`;
/** What was written and isn't stored: the box, and words a failed save gave back while the box had others in it. */
interface Kept {
  readonly desk?: Desk;
  readonly unsaved: readonly Desk[];
}
const NONE: Kept = { unsaved: [] };
function readKept(id: string): Kept {
  try {
    const held = JSON.parse(localStorage.getItem(deskKey(id)) ?? "null") as Kept | null;
    return Array.isArray(held?.unsaved) ? held : NONE;
  } catch {
    return NONE;
  }
}
/** What was being written, moved to `version`: a comment to where its words are now, an edit only while its paragraph is there. */
function moved({ desk, unsaved }: Kept, version: Version): Kept {
  if (desk === undefined) return { unsaved };
  if (desk.kind === "comment") return { desk: { ...desk, span: desk.span === null ? null : refit(version.blocks, desk.span, desk.quote) }, unsaved };
  if (desk.kind === "edit" && !version.blocks.some((one) => one.id === desk.block)) return { unsaved: [...unsaved, desk] };
  return { desk, unsaved };
}
/** Half-written words, which a reload or a new version would lose. */
function useDesk(id: string, version: Version, stored: boolean) {
  const [kept, setKept] = useState<Kept>(() => (stored ? moved(readKept(id), version) : NONE));
  const newest = useRef(kept);
  newest.current = kept;
  // Kept in the browser soon after the last key, not at each: a paragraph can be long. And at once when the page goes away.
  useEffect(() => {
    if (!stored) return;
    const store = () => {
      const { desk, unsaved } = newest.current;
      try {
        if (unsaved.length === 0 && (desk === undefined || desk.text === "")) localStorage.removeItem(deskKey(id));
        else localStorage.setItem(deskKey(id), JSON.stringify(newest.current));
      } catch {
        // A browser that keeps nothing still lets you write.
      }
    };
    const timer = setTimeout(store, 250);
    window.addEventListener("pagehide", store);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", store);
      store();
    };
  }, [kept, id, stored]);
  const setDesk = useCallback((desk: Desk | undefined) => setKept(({ unsaved }) => ({ desk, unsaved })), []);
  /** A save failed: back in the box, or beside it when something else is being written there. */
  const giveBack = useCallback((desk: Desk) => setKept((now) => (now.desk === undefined ? { ...now, desk } : { ...now, unsaved: [...now.unsaved, desk] })), []);
  const drop = useCallback((desk: Desk) => setKept((now) => ({ ...now, unsaved: now.unsaved.filter((one) => one !== desk) })), []);
  return { desk: kept.desk, unsaved: kept.unsaved, setDesk, giveBack, drop, move: useCallback((to: Version) => setKept((now) => moved(now, to)), []) };
}

/** Wide enough for notes beside the document. */
const WIDE = 620;
const WIDER = 900;
const COMPOSE = "new-comment";
const NO_CHANGES: readonly Change[] = [];

/** What was just done, and how to take it back. */
interface Said {
  readonly text: string;
  readonly undo?: () => void;
}

export interface ReviewProps {
  readonly held: Held;
  readonly onBack: () => void;
  readonly onRemoveSample?: () => void;
  readonly links: Links;
  /** In a sheet, which can be too small: offer the full window. */
  readonly inSheet?: boolean;
}

export function Review({ held, onBack, onRemoveSample, links, inSheet = false }: ReviewProps) {
  const { review, versions, edit, send, problem, clearProblem, sample } = held;
  const now = latest(review);
  const locked = isLocked(review);
  const waiting = review.waiting !== null;
  const still = locked || waiting;
  const { desk, unsaved, setDesk, giveBack, drop, move } = useDesk(review.id, now, !sample);
  const [active, setActive] = useState<string>();
  const [marked, setMarked] = useState(true);
  const [older, setOlder] = useState<number>();
  const [full, setFull] = useState(false);
  const [sure, setSure] = useState(false);
  const [said, setSaid] = useState<Said>();
  const [picked, setPicked] = useState<{ span: Span; x: number; y: number }>();
  const [width, setWidth] = useState(0);
  const wide = width >= WIDE;
  const paper = useRef<HTMLDivElement>(null);
  /** The whole review as drawn, in the full window too. */
  const frame = useRef<HTMLDivElement | null>(null);
  const watch = useRef<ResizeObserver>(undefined);
  const root = useCallback((node: HTMLDivElement | null) => {
    frame.current = node;
    watch.current?.disconnect();
    if (node === null) return;
    setWidth(node.clientWidth);
    watch.current = new ResizeObserver(() => setWidth(node.clientWidth));
    watch.current.observe(node);
  }, []);

  // A new version starts at its beginning. What is half written moves with it.
  const seen = useRef(now.n);
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    if (seen.current === now.n) return;
    setArrived(now.n > seen.current && !locked);
    paper.current?.closest(".rv-review")?.scrollIntoView?.({ block: "start" });
    seen.current = now.n;
    move(now);
    setActive(undefined);
    setOlder(undefined);
    setMarked(true);
    setSure(false);
  }, [now, locked, move]);

  // --- What there is to show -------------------------------------------------------------------
  const changes = useMemo(() => changesOf(now), [now]);
  const comments = useMemo(() => review.comments.filter((one) => one.state !== "accepted" || one.version >= now.n - 1 || changes.some((change) => change.on.includes(one.id))), [review.comments, now.n, changes]);
  const { answers } = openOf(review);
  const onOf = (comment: Comment) => (comment.state === "answered" || comment.state === "accepted" ? changes.filter((one) => one.on.includes(comment.id)) : NO_CHANGES);
  const saysOf = (comment: Comment) => (comment.state === "answered" || comment.state === "accepted" ? changes.filter((one) => one.says.includes(comment.id)) : NO_CHANGES);
  const shownComments = new Set(comments.map((one) => one.id));
  /** The note a change belongs to: the comment whose words it changed, or one of its own. */
  const noteOf = (id: string): string | undefined => {
    const change = changes.find((one) => one.id === id);
    return change === undefined || isUnasked(change) ? id : (change.on.find((one) => shownComments.has(one)) ?? id);
  };

  // --- Writing -----------------------------------------------------------------------------------
  /** Store what is being written. An empty one, or an edit that changes nothing, is dropped. `replace` puts an edit over a paragraph that changed since. */
  const back = useRef<string>(undefined);
  const save = (one: Desk | undefined = desk, replace = false) => {
    back.current = originOf(one);
    setDesk(undefined);
    if (one === undefined || (one.kind === "edit" ? one.text === one.from : one.text.trim() === "")) return;
    const store = (what: Edit) => void edit([what]).then((ok) => !ok && giveBack(one));
    if (one.kind === "comment") {
      setActive(undefined);
      store({ do: "comment", id: newId("k"), version: now.n, span: one.span, text: one.text });
    } else if (one.kind === "edit") store({ do: "rewrite", version: now.n, block: one.block, from: replace ? textOf(now.blocks.find((block) => block.id === one.block)!) : one.from, text: one.text });
    else store({ do: one.kind, id: one.id, text: one.text });
  };
  const write = (next: Desk) => {
    // Starting another keeps what was written so far: a comment isn't sent until you send it.
    if (desk !== undefined) save();
    setPicked(undefined);
    getSelection()?.removeAllRanges();
    setActive(next.kind === "comment" ? COMPOSE : next.kind === "edit" ? undefined : next.id);
    setDesk(next);
  };
  const cancel = () => {
    back.current = originOf(desk);
    setDesk(undefined);
  };
  // The keyboard goes back to where the writing was started from.
  useEffect(() => {
    if (desk !== undefined || back.current === undefined) return;
    frame.current?.querySelector<HTMLElement>(back.current)?.focus({ preventScroll: true });
    back.current = undefined;
  }, [desk]);
  const editBlock = (block: Block) => write({ kind: "edit", block: block.id, from: textOf(block), text: textOf(block) });
  const commentOn = (span: Span) => write({ kind: "comment", span, quote: quoteFrom(now.blocks, span), text: "" });
  const onKey = (block: Block, what: "comment" | "edit") => {
    if (what === "edit") return editBlock(block);
    const { plain } = parse(textOf(block));
    if (plain.trim() !== "") commentOn({ block: block.id, from: 0, last: block.id, to: plain.length });
  };
  const writer = (label: string, button: string, placeholder?: string, hint?: string) =>
    desk === undefined ? null : <Writer hint={hint} label={label} value={desk.text} save={button} placeholder={placeholder} onChange={(text) => setDesk({ ...desk, text })} onSave={() => save()} onCancel={cancel} />;

  // --- Selecting ---------------------------------------------------------------------------------
  const reading = older !== undefined;
  // Offers to comment on what is selected, once the mouse is up.
  useEffect(() => {
    if (still || reading) return setPicked(undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let down = false;
    const look = () => {
      const node = paper.current;
      const selection = getSelection();
      if (down || node === null || selection === null || selection.rangeCount === 0 || selection.isCollapsed) return setPicked(undefined);
      const range = selection.getRangeAt(0);
      // It has to start in the document. A triple click on its last paragraph ends at the start of whatever follows, which is a note.
      if (!node.contains(range.startContainer) || document.activeElement?.closest(".rv-writer") != null) return setPicked(undefined);
      const span = spanOf(node, range);
      if (span === undefined) return setPicked(undefined);
      const box = node.getBoundingClientRect();
      const last = [...range.getClientRects()].filter((one) => one.width > 0 && one.left < box.right).at(-1) ?? range.getBoundingClientRect();
      setPicked({ span, x: Math.max(0, Math.min(last.right - box.left - 40, box.width - 210)), y: last.bottom - box.top + 6 });
    };
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(look, 120);
    };
    const press = (event: Event) => {
      if ((event.target as Element | null)?.closest?.(".rv-pick")) return;
      down = true;
      setPicked(undefined);
    };
    const release = () => {
      down = false;
      soon();
    };
    document.addEventListener("selectionchange", soon);
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("pointerup", release, true);
    document.addEventListener("pointercancel", release, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", soon);
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("pointerup", release, true);
      document.removeEventListener("pointercancel", release, true);
    };
  }, [still, reading]);
  useEscape(picked !== undefined, () => {
    getSelection()?.removeAllRanges();
    setPicked(undefined);
  });

  // --- Notes beside the document -------------------------------------------------------------------
  const { notes, whole, marks } = useMemo(() => {
    const order = new Map(now.blocks.map((block, index) => [block.id, index]));
    const placed: { id: string; block: string; at: number; what: Comment | Change | "new" }[] = [];
    const top: Comment[] = [];
    const words = new Map<string, Mark[]>();
    const pick = (span: Span, note: string, tone: Mark["tone"]) => {
      const start = order.get(span.block)!;
      const end = order.get(span.last) ?? start;
      for (let at = start; at <= end; at += 1) {
        const block = now.blocks[at]!.id;
        words.set(block, [...(words.get(block) ?? []), { from: at === start ? span.from : 0, to: at === end ? span.to : Number.MAX_SAFE_INTEGER, note, tone }]);
      }
    };
    for (const comment of comments) {
      const place = placeOf(review, comment);
      if (place === null) {
        top.push(comment);
        continue;
      }
      placed.push({ id: comment.id, block: place.span.block, at: place.span.from, what: comment });
      // Changed words are marked as changes already.
      const shown = marked && changes.some((one) => one.on.includes(comment.id) && !one.out);
      if (comment.state !== "accepted" && !shown) pick(place.span, comment.id, "comment");
    }
    for (const block of now.blocks)
      for (const change of block.parts.filter(isChange)) {
        if (!isUnasked(change) && change.on.some((id) => shownComments.has(id))) continue;
        if (!isUnasked(change) && !change.yours && !change.out && isSettled(review, change)) continue;
        placed.push({ id: change.id, block: block.id, at: rangeOf(block, change.id).from, what: change });
      }
    if (desk?.kind === "comment" && desk.span !== null && !still) {
      placed.push({ id: COMPOSE, block: desk.span.block, at: desk.span.from, what: "new" });
      pick(desk.span, COMPOSE, "here");
    }
    placed.sort((a, b) => order.get(a.block)! - order.get(b.block)! || a.at - b.at);
    return { notes: placed, whole: top, marks: words };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `shownComments` follows from `comments`.
  }, [review, now, comments, changes, marked, desk, still]);

  const calm = useCallback((change: Change) => isSettled(review, change), [review]);
  const pick = useCallback((note: string) => setActive(note), []);
  /** From the document, whose note can be out of sight when it stands under a long paragraph. */
  const pickIn = useCallback((note: string) => {
    setActive(note);
    requestAnimationFrame(() => frame.current?.querySelector(`.rv-inline .rv-card[data-note="${CSS.escape(note)}"]`)?.scrollIntoView?.({ block: "nearest" }));
  }, []);
  /** What wants a look, in the order it is read. */
  const open = [...whole.filter((one) => one.state === "answered").map((one) => one.id), ...notes.filter(({ what }) => what !== "new" && ("talk" in what ? what.state === "answered" : isUnasked(what) && isOpen(review, what))).map((one) => one.id)];
  /** Go to the first of them after `from`. */
  const next = (from: string | undefined, but?: string) => {
    const left = open.filter((one) => one !== but);
    const after = open.slice(open.indexOf(from ?? "") + 1).find((one) => one !== but) ?? left[0];
    if (after !== undefined) setJump({ to: after });
  };
  const [jump, setJump] = useState<{ to: string }>();
  // After the draw that picks it, so its words and its note are where they stay.
  useEffect(() => {
    if (jump === undefined) return;
    setActive(jump.to);
    const wait = requestAnimationFrame(() => {
      const card = frame.current?.querySelector<HTMLElement>(`.rv-card[data-note="${CSS.escape(jump.to)}"]`);
      const words = card?.closest(".rv-margin") ? frame.current?.querySelector<HTMLElement>(".rv-paper [data-active]") : undefined;
      (words ?? card)?.scrollIntoView?.({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      card?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(wait);
  }, [jump]);
  /** Settle one thing. By keyboard, go on to the next: the button that was pressed is gone. */
  const settle = (id: string, what: Edit) => {
    if (document.activeElement?.matches(":focus-visible")) next(id, id);
    void edit([what]);
  };
  const undo = (list: readonly Change[], on: boolean) => void edit([{ do: "undo", changes: list.map((one) => one.id), on }]);
  const commentCard = (comment: Comment): ReactNode => (
    <CommentCard
      comment={comment} on={onOf(comment)} says={saysOf(comment)} active={active === comment.id} fresh={comment.version === now.n - 1} still={still} onPick={pick}
      onAccept={() => settle(comment.id, { do: "accept", ids: [comment.id], on: true })}
      onReopen={() => void edit([{ do: "accept", ids: [comment.id], on: false }])}
      onReply={() => write({ kind: "reply", id: comment.id, text: "" })}
      onReword={() => write({ kind: "reword", id: comment.id, text: comment.talk.at(-1)!.text })}
      onDiscard={() => void edit([{ do: "discard", id: comment.id }])}
      onUndo={undo}
      writer={desk !== undefined && (desk.kind === "reply" || desk.kind === "reword") && desk.id === comment.id && !still ? writer(desk.kind === "reply" ? "Your reply" : "Your comment", desk.kind === "reply" ? "Add reply" : "Save", comment.outcome === "needs_info" ? "Your answer" : "What should happen now?") : undefined}
    />
  );
  const cardOf = (what: Comment | Change | "new"): ReactNode => {
    if (what === "new") return <section className="rv-card" data-active="" aria-label="New comment">{writer("Your comment", "Add comment", "What should change?")}</section>;
    if ("talk" in what) return commentCard(what);
    const cause = review.comments.find((one) => what.says.includes(one.id));
    const reason = cause === undefined ? undefined : wordsOf(cause);
    return <ChangeCard change={what} reason={reason} active={active === what.id} still={still} onPick={pick} onUndo={(out) => undo([what], out)} onKeep={() => settle(what.id, { do: "keep", change: what.id, on: true })} />;
  };
  const first = now.blocks.find((block) => textOf(block).trim() !== "")?.id ?? "";
  const beside: Beside[] = wide && !reading ? [...whole.map((one) => ({ id: one.id, block: first, at: 0, card: commentCard(one) })), ...notes.map(({ what, ...note }) => ({ ...note, card: cardOf(what) }))] : [];

  // --- Getting it out --------------------------------------------------------------------------------
  const text = documentOf(now.blocks);
  // A document that opens with its title needs it only once.
  const opens = parse(text.split("\n", 1)[0]!).plain.trim().startsWith(review.title.replace(/…$/, "").trim());
  const copy = async (what: string) => setSaid({ text: (await copyText(what)) ? "Copied." : "Your browser doesn't allow copying here. Download it instead." });
  // What was just done is said for a moment, longer when it can be taken back.
  useEffect(() => {
    if (said === undefined) return;
    const timer = setTimeout(() => setSaid(undefined), said.undo === undefined ? 5_000 : 12_000);
    return () => clearTimeout(timer);
  }, [said]);

  // When what had the keyboard goes away, as a button does once pressed, the keyboard goes to the bar.
  const had = useRef<Element | null>(null);
  useEffect(() => {
    const onFocus = (event: FocusEvent) => (had.current = frame.current?.contains(event.target as Node) ? (event.target as Element) : null);
    const onPress = () => (had.current = null);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("pointerdown", onPress, true);
    return () => {
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("pointerdown", onPress, true);
    };
  }, []);
  useEffect(() => {
    if (had.current === null || had.current.isConnected || document.activeElement !== document.body) return;
    had.current = null;
    const bar = frame.current?.querySelector(".rv-bar");
    (bar?.querySelector<HTMLElement>("[data-look=primary]") ?? bar?.querySelector("button"))?.focus({ preventScroll: true });
  });

  const under = (block: Block): ReactNode =>
    wide ? null : notes.filter((one) => one.block === block.id).map(({ id, what }) => <div key={id} className="rv-inline">{cardOf(what)}</div>);
  const page = (
    <div ref={root} className="rv-review" data-wide={wide ? (width >= WIDER ? "more" : "") : undefined}>
      <header className="rv-head">
        <Button look="quiet" className="rv-back" onClick={onBack}>All reviews</Button>
        {opens || full ? null : <h2>{review.title}</h2>}
        <p>{[review.by === "" ? undefined : `By ${review.by}`, `version ${now.n}`, sample ? undefined : ago(now.at)].filter(Boolean).join(", ")}</p>
        {still || reading ? null : <Button look="quiet" onClick={() => write({ kind: "comment", span: null, quote: "", text: "" })}>{wide ? "Comment on the whole document" : "Comment on all"}</Button>}
        {full || !inSheet ? null : <Button look="quiet" className="rv-wider" onClick={() => setFull(true)}>Full window</Button>}
      </header>
      {sample ? <SampleNote onRemove={onRemoveSample!}>A made-up memo, after one round of comments. Try everything but sending.</SampleNote> : null}
      {versions.length > 1 || changes.length > 0 || reading ? (
        <div className="rv-tools">
          {versions.length > 1 ? (
            <select className="rv-select" aria-label="Version" value={older ?? now.n} onChange={(event) => setOlder(Number(event.target.value) === now.n ? undefined : Number(event.target.value))}>
              {[...versions].reverse().map((one) => (
                <option key={one.n} value={one.n}>
                  {`Version ${one.n}${one.n === now.n ? ", newest" : ""}${review.approved?.n === one.n ? ", approved" : ""}`}
                </option>
              ))}
            </select>
          ) : null}
          {changes.length > 0 || reading ? (
            <div className="rv-switch" role="group" aria-label="How changes are shown">
              <button type="button" aria-pressed={marked} onClick={() => setMarked(true)}>Changes</button>
              <button type="button" aria-pressed={!marked} onClick={() => setMarked(false)}>Clean</button>
            </div>
          ) : null}
        </div>
      ) : null}
      <Bar
        held={held} text={text} sure={sure} setSure={setSure} said={said} setSaid={setSaid} links={links} reading={older} onBack={() => setOlder(undefined)}
        wide={wide} fresh={changes.length === 0 && comments.length === 0} onNext={() => next(active)} onCopy={() => void copy(text)} onDownload={() => download(review.title, text)}
        onSend={() => {
          if (desk !== undefined) save();
          send();
        }}
      />
      {unsaved.map((one, at) => (
        <div key={at} role="alert" className="rv-note" data-tone="problem">
          <span>This wasn't saved: “{one.text}”</span>
          {one.kind === "edit" || still ? <Button onClick={() => void copy(one.text)}>Copy</Button> : (
            <Button
              onClick={() => {
                drop(one);
                write(one.kind === "comment" && one.span !== null ? { ...one, span: refit(now.blocks, one.span, one.quote) } : one);
              }}
            >
              Open again
            </Button>
          )}
          <Button look="quiet" onClick={() => drop(one)}>Discard</Button>
        </div>
      ))}
      {problem === undefined ? null : (
        <div role="alert" className="rv-note" data-tone="problem">
          <span>{problem}</span>
          <Button look="quiet" onClick={clearProblem}>Dismiss</Button>
        </div>
      )}
      {review.trouble === null || waiting ? null : <Problem onRetry={openOf(review).drafts > 0 && !still ? send : undefined}>{review.trouble}</Problem>}
      {reading ? (
        <Older id={review.id} n={older} held={held} marked={marked} />
      ) : (
        <>
          {desk?.kind === "comment" && desk.span === null && !still ? (
            <section className="rv-card" data-active="" aria-label="New comment on the whole document">
              <p className="rv-about">{desk.quote === "" ? "On the whole document" : `The words you picked are gone, so this is about the whole document now. They were: “${desk.quote}”`}</p>
              {writer("Your comment on the whole document", "Add comment", "For example: make it a third shorter")}
            </section>
          ) : null}
          {wide ? null : whole.map((one) => <div key={one.id} className="rv-inline">{commentCard(one)}</div>)}
          <div className="rv-desk">
            <div className="rv-sheet" onClick={(event) => (event.target as Element).closest("mark, ins, del, .rv-source, .rv-card, .rv-pick") === null && setActive(undefined)}>
              <Paper
                paper={paper} version={now} marked={marked} marks={marks} active={active} calm={calm} noteOf={noteOf} onPick={pickIn} under={under} onKey={still ? undefined : onKey}
                instead={(block) =>
                  desk?.kind === "edit" && desk.block === block.id && !still ? (
                    <Writer
                      paragraph={/^(table|code)$/.test(parse(desk.from).kind) ? "code" : "prose"} label="Edit this paragraph, as Markdown" rows={Math.min(14, desk.text.split("\n").length + 1)} value={desk.text}
                      save={desk.text.trim() === "" ? "Remove paragraph" : desk.from === textOf(block) ? "Save" : "Replace it"}
                      hint={desk.from === textOf(block) ? "In Markdown" : "This paragraph changed since you began. Saving puts your words in its place."}
                      onChange={(value) => setDesk({ ...desk, text: value })} onSave={() => save(desk, true)} onCancel={cancel}
                    />
                  ) : undefined
                }
              />
              {picked === undefined ? null : (
                <div className="rv-pick" style={{ left: picked.x, top: picked.y }} onPointerDown={(event) => event.preventDefault()}>
                  <Button onClick={() => commentOn(picked.span)}>Comment</Button>
                  {picked.span.block === picked.span.last ? <Button look="quiet" onClick={() => editBlock(now.blocks.find((one) => one.id === picked.span.block)!)}>Edit paragraph</Button> : null}
                </div>
              )}
            </div>
            {wide ? <Margin notes={beside} active={active} paper={paper} /> : null}
          </div>
        </>
      )}
      <Announce>{waiting ? "Writing a new version." : arrived ? `Version ${now.n} is ready. ${count(answers, "answer")} to look at.` : ""}</Announce>
    </div>
  );
  return full ? (
    <FullWindow title={review.title} onClose={() => setFull(false)}>
      {page}
    </FullWindow>
  ) : (
    page
  );
}

/** An earlier version, to read. */
function Older({ id, n, held, marked }: { id: string; n: number; held: Held; marked: boolean }) {
  const own = held.sample ? held.review.versions.find((one) => one.n === n) : undefined;
  return (
    <div className="rv-desk">
      <div className="rv-sheet">{own === undefined ? <OlderStored id={id} n={n} marked={marked} /> : <Paper version={own} marked={marked} />}</div>
    </div>
  );
}
function OlderStored({ id, n, marked }: { id: string; n: number; marked: boolean }) {
  const { value, failed, refresh } = useVersion(id, n);
  if (value === undefined) return failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This version didn't load.</Problem>;
  return value === null ? <Problem>This version is no longer kept.</Problem> : <Paper version={value.drawn} marked={marked} />;
}

/** "a, b and c" */
const listed = (parts: readonly string[]) => parts.filter((one) => one !== "").join(", ").replace(/, ([^,]*)$/, " and $1");

/** Always in sight: where things stand, and the one thing to do next. */
function Bar({ held, text, sure, setSure, said, setSaid, links, reading, fresh, wide, onBack, onNext, onCopy, onDownload, onSend }: {
  held: Held; text: string; sure: boolean; setSure: (on: boolean) => void; said: Said | undefined; setSaid: (said: Said | undefined) => void; links: Links;
  /** The earlier version on screen. */
  reading: number | undefined;
  /** Nothing was said about this version or changed in it. */
  fresh: boolean;
  wide: boolean;
  onBack: () => void; onNext: () => void; onCopy: () => void; onDownload: () => void; onSend: () => void;
}) {
  const { review, edit, sample } = held;
  const now = latest(review);
  const { n } = now;
  const { drafts, answers, unasked } = openOf(review);
  const artifacts = useArtifacts();
  const saveTo = useSaveToArtifacts();
  const [saving, setSaving] = useState(false);
  useEscape(sure, () => setSure(false));
  const approve = () => {
    setSure(false);
    void edit([{ do: "approve", version: n, text }]);
  };
  const needs = review.comments.filter((one) => one.state === "answered" && (one.outcome === "needs_info" || one.outcome === "missing")).length;
  const left = answers + unasked;
  const open = [drafts > 0 ? `${count(drafts, "comment")} not sent` : "", left > 0 ? `${left} to look at` : ""];
  /** Answers that changed the document, which can be accepted together. One that asks something can't. */
  const did = review.comments
    .filter((one) => {
      if (one.state !== "answered" || one.outcome !== "changed") return false;
      const own = changesOf(now).filter((change) => change.on.includes(one.id));
      return (own.length > 0 ? own : changesOf(now).filter((change) => change.says.includes(one.id))).some((change) => !change.out);
    })
    .map((one) => one.id);
  const acceptAll = async () => {
    if (await edit([{ do: "accept", ids: did, on: true }])) setSaid({ text: `${count(did.length, "answer")} accepted.`, undo: () => void edit([{ do: "accept", ids: did, on: false }]) });
  };
  let status: ReactNode;
  let actions: ReactNode;
  if (reading !== undefined) {
    status = `You're reading version ${reading}. It can't be changed.`;
    actions = <Button look="primary" onClick={onBack}>Back to version {n}</Button>;
  } else if (review.waiting !== null) {
    const sent = review.comments.filter((one) => one.state === "sent").length;
    status = (
      <>
        <span className="rv-pulse" aria-hidden="true" />
        {held.stopping ? "Stopping." : `Writing version ${n + 1} from your ${count(sent, "comment")}. ${left > 0 ? "What you haven't looked at stays marked." : "It carries on if you leave."}`}
      </>
    );
    actions = held.stopping ? null : <Button onClick={held.stop}>Stop</Button>;
  } else if (isLocked(review)) {
    status = (
      <>
        <span className="rv-tick" aria-hidden="true">✓</span>
        Version {n} is approved{sample ? "" : ` (${ago(review.approved!.at)})`}. It won't change.
      </>
    );
    const keep = async () => {
      setSaving(true);
      try {
        const id = await saveTo(review, text);
        setSaid({ text: "Saved to Artifacts." });
        mainScreenOpener(links, "artifacts")?.(id);
      } catch (error) {
        setSaid({ text: errorText(error) });
      } finally {
        setSaving(false);
      }
    };
    actions = (
      <>
        <Button look="quiet" onClick={() => void edit([{ do: "again" }])}>Start another round</Button>
        {artifacts && !sample ? <Button disabled={saving} onClick={() => void keep()}>Save to Artifacts</Button> : null}
        <Button onClick={onDownload}>Download</Button>
        <Button look="primary" onClick={onCopy}>Copy</Button>
      </>
    );
  } else if (sure) {
    status = `Approve with ${listed(open)}?`;
    actions = (
      <>
        <Button autoFocus onClick={() => setSure(false)}>Go back</Button>
        <Button look="primary" onClick={approve}>Approve anyway</Button>
      </>
    );
  } else {
    const detail = listed([needs > 0 ? `${needs} ${needs === 1 ? "needs" : "need"} something from you` : "", unasked > 0 ? `${unasked} you didn't ask for` : ""]);
    if (left + drafts === 0) status = fresh ? <strong>Select any words to comment on them.</strong> : "Ready to approve.";
    else status = `${review.trouble === null ? "" : "The last round failed. "}${open.filter((one) => one !== "").join(". ")}${detail === "" ? "" : `: ${detail}`}`;
    const ready = left + drafts === 0 && !fresh;
    actions = (
      <>
        {left + drafts === 0 ? (
          <>
            <Button look="quiet" onClick={onCopy}>Copy</Button>
            <Button look="quiet" onClick={onDownload}>Download</Button>
          </>
        ) : null}
        {did.length > 1 ? <Button look="quiet" onClick={() => void acceptAll()}>Accept {did.length} changes</Button> : null}
        <Button look={ready ? "primary" : "quiet"} aria-label={`Approve version ${n}`} onClick={() => (left + drafts === 0 ? approve() : setSure(true))}>{wide ? `Approve version ${n}` : "Approve"}</Button>
        {drafts > 0 ? <Button look={left === 0 ? "primary" : undefined} onClick={onSend}>Send {count(drafts, "comment")}</Button> : null}
        {left > 0 ? <Button look="primary" onClick={onNext}>Next</Button> : null}
      </>
    );
  }
  // Never in place of a question, or of what can't be undone from here.
  const note = sure || reading !== undefined || review.waiting !== null || (isLocked(review) && said?.undo !== undefined) ? undefined : said;
  return (
    <div className="rv-bar">
      <p role="status">{note === undefined ? status : note.undo === undefined || left === 0 ? note.text : `${note.text} ${left} left to look at.`}</p>
      <div className="rv-actions">
        {note?.undo === undefined ? null : (
          <Button
            onClick={() => {
              note.undo!();
              setSaid(undefined);
            }}
          >
            Undo
          </Button>
        )}
        {actions}
      </div>
    </div>
  );
}
