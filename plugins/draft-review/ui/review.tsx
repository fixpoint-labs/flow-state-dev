/** One review: the document, what is said about it beside it, and the next thing to do above it. */
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Held, type Links, useArtifacts, useSaveToArtifacts, useVersion } from "./api";
import { type Beside, Margin } from "./beside";
import { useEscape } from "./keys";
import { parse } from "./markdown";
import { ChangeCard, CommentCard, Writer } from "./notes";
import { ago, copyText, count, download } from "./out";
import { type Mark, Paper } from "./paper";
import { type Block, type Change, changesOf, type Comment, documentOf, isChange, isLocked, isUnasked, latest, openOf, placeOf, rangeOf, type Span, textOf } from "./rules";
import { spanOf } from "./selection";
import { errorText, newId, } from "./shared/page";
import { mainScreenOpener } from "./shared/main-screen";
import { Announce, Button, FullWindow, Loading, Problem, SampleNote } from "./shared/parts";

/** What is being written: a new comment, a reply, a comment's new words, or a paragraph's. One at a time. */
type Desk =
  | { readonly kind: "comment"; readonly span: Span | null; readonly text: string }
  | { readonly kind: "reply" | "reword"; readonly id: string; readonly text: string }
  | { readonly kind: "edit"; readonly block: string; readonly text: string };

/** What had the keyboard before the box opened, as a selector. */
const originOf = (desk: Desk | undefined): string | undefined => {
  if (desk === undefined) return undefined;
  if ("id" in desk) return `.rv-card[data-note="${CSS.escape(desk.id)}"] button`;
  const block = desk.kind === "edit" ? desk.block : desk.span?.block;
  return block === undefined ? undefined : `[data-block="${CSS.escape(block)}"]`;
};
const deskKey = (id: string) => `draft-review:desk:${id}`;
/** Half-written words, which a reload would lose. Kept for the version they were written on. */
function readDesk(id: string, version: number): Desk | undefined {
  try {
    const held = JSON.parse(localStorage.getItem(deskKey(id)) ?? "null") as { version: number; desk: Desk } | null;
    return held?.version === version ? held.desk : undefined;
  } catch {
    return undefined;
  }
}
function useDesk(id: string, version: number, kept: boolean) {
  const [desk, setDesk] = useState<Desk | undefined>(() => (kept ? readDesk(id, version) : undefined));
  useEffect(() => {
    if (!kept) return;
    try {
      if (desk === undefined || desk.text === "") localStorage.removeItem(deskKey(id));
      else localStorage.setItem(deskKey(id), JSON.stringify({ version, desk }));
    } catch {
      // A browser that keeps nothing still lets you write.
    }
  }, [desk, id, version, kept]);
  return [desk, setDesk] as const;
}

/** Wide enough for notes beside the document. */
const WIDE = 620;
const WIDER = 900;
const COMPOSE = "new-comment";
const NO_CHANGES: readonly Change[] = [];

export interface ReviewProps {
  readonly held: Held;
  readonly onBack: () => void;
  readonly onRemoveSample?: () => void;
  readonly links: Links;
  /** In a sheet, which can be too small: offer the full window. */
  readonly inSheet?: boolean;
}

export function Review({ held, onBack, onRemoveSample, links, inSheet = false }: ReviewProps) {
  const { review, versions, edit, send, stop, problem, clearProblem, sample } = held;
  const now = latest(review);
  const locked = isLocked(review);
  const waiting = review.waiting !== null;
  const still = locked || waiting;
  const [desk, setDesk] = useDesk(review.id, now.n, !sample);
  const [active, setActive] = useState<string>();
  const [marked, setMarked] = useState(true);
  const [older, setOlder] = useState<number>();
  const [full, setFull] = useState(false);
  const [sure, setSure] = useState(false);
  const [said, setSaid] = useState<string>();
  const [picked, setPicked] = useState<{ span: Span; x: number; y: number }>();
  const [width, setWidth] = useState(0);
  const wide = width >= WIDE;
  const paper = useRef<HTMLDivElement>(null);
  const watch = useRef<ResizeObserver>(undefined);
  const root = useCallback((node: HTMLDivElement | null) => {
    watch.current?.disconnect();
    if (node === null) return;
    setWidth(node.clientWidth);
    watch.current = new ResizeObserver(() => setWidth(node.clientWidth));
    watch.current.observe(node);
  }, []);

  // A new version starts fresh: what was open was about the one before.
  const seen = useRef(now.n);
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    if (seen.current === now.n) return;
    setArrived(now.n > seen.current && !locked);
    paper.current?.closest(".rv-review")?.scrollIntoView?.({ block: "start" });
    seen.current = now.n;
    setDesk(undefined);
    setActive(undefined);
    setOlder(undefined);
    setMarked(true);
    setSure(false);
  }, [now.n, locked, setDesk]);

  // --- What there is to show -------------------------------------------------------------------
  const changes = useMemo(() => changesOf(now), [now]);
  const comments = useMemo(() => review.comments.filter((one) => one.state !== "accepted" || one.version >= now.n - 1), [review.comments, now.n]);
  const { drafts, answers, unasked } = openOf(review);
  const onOf = (comment: Comment) => (comment.state === "answered" || comment.state === "accepted" ? changes.filter((one) => one.on.includes(comment.id)) : NO_CHANGES);
  const saysOf = (comment: Comment) => (comment.state === "answered" || comment.state === "accepted" ? changes.filter((one) => one.says.includes(comment.id)) : NO_CHANGES);
  const shownComments = new Set(comments.map((one) => one.id));
  /** The note a change belongs to: the comment whose words it changed, or one of its own. */
  const noteOf = (id: string): string | undefined => {
    const change = changes.find((one) => one.id === id);
    return change?.on.find((one) => shownComments.has(one)) ?? change?.id;
  };

  // --- Writing -----------------------------------------------------------------------------------
  /** Store what is being written. An empty one is dropped. */
  const back = useRef<string>(undefined);
  const save = (one: Desk | undefined = desk) => {
    back.current = originOf(one);
    setDesk(undefined);
    if (one === undefined || (one.kind !== "edit" && one.text.trim() === "")) return;
    if (one.kind === "comment") {
      const id = newId("k");
      setActive(id);
      void edit([{ do: "comment", id, version: now.n, span: one.span, text: one.text }]).then((ok) => !ok && setDesk((other) => other ?? one));
    } else if (one.kind === "edit") void edit([{ do: "rewrite", version: now.n, block: one.block, text: one.text }]).then((ok) => !ok && setDesk((other) => other ?? one));
    else void edit([{ do: one.kind, id: one.id, text: one.text }]).then((ok) => !ok && setDesk((other) => other ?? one));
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
    paper.current?.closest(".rv-desk")?.parentElement?.querySelector<HTMLElement>(back.current)?.focus({ preventScroll: true });
    back.current = undefined;
  }, [desk]);
  const editBlock = (block: Block) => write({ kind: "edit", block: block.id, text: textOf(block) });
  const onKey = (block: Block, what: "comment" | "edit") => {
    if (what === "edit") return editBlock(block);
    const { plain } = parse(textOf(block));
    if (plain.trim() !== "") write({ kind: "comment", span: { block: block.id, from: 0, last: block.id, to: plain.length }, text: "" });
  };
  const writer = (label: string, button: string, placeholder?: string) =>
    desk === undefined ? null : <Writer label={label} value={desk.text} save={button} placeholder={placeholder} onChange={(text) => setDesk({ ...desk, text })} onSave={() => save()} onCancel={cancel} />;

  // --- Selecting ---------------------------------------------------------------------------------
  const reading = older !== undefined;
  useEffect(() => {
    if (still || reading) return setPicked(undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let down = false;
    const look = () => {
      const node = paper.current;
      const selection = getSelection();
      if (down || node === null || selection === null || selection.rangeCount === 0 || selection.isCollapsed) return setPicked(undefined);
      const range = selection.getRangeAt(0);
      if (!node.contains(range.commonAncestorContainer) || document.activeElement?.closest(".rv-writer") != null) return setPicked(undefined);
      const span = spanOf(node, range);
      if (span === undefined) return setPicked(undefined);
      const box = node.getBoundingClientRect();
      const rects = range.getClientRects();
      const last = rects[rects.length - 1] ?? range.getBoundingClientRect();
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
    const top: { comment: Comment; lost: boolean }[] = [];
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
        top.push({ comment, lost: comment.span !== null });
        continue;
      }
      placed.push({ id: comment.id, block: place.span.block, at: place.span.from, what: comment });
      // Changed words are marked as changes already.
      const shown = marked && changes.some((one) => one.on.includes(comment.id) && !one.out);
      if (comment.state !== "accepted" && !shown) pick(place.span, comment.id, "comment");
    }
    for (const block of now.blocks)
      for (const change of block.parts.filter(isChange)) {
        if (change.on.some((id) => shownComments.has(id))) continue;
        if (!isUnasked(change) && !change.yours && change.says.every((id) => review.comments.find((one) => one.id === id)?.state === "accepted")) continue;
        placed.push({ id: change.id, block: block.id, at: rangeOf(block, change.id).from, what: change });
      }
    if (desk?.kind === "comment" && desk.span !== null) {
      placed.push({ id: COMPOSE, block: desk.span.block, at: desk.span.from, what: "new" });
      pick(desk.span, COMPOSE, "here");
    }
    placed.sort((a, b) => order.get(a.block)! - order.get(b.block)! || a.at - b.at);
    return { notes: placed, whole: top, marks: words };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `shownComments` follows from `comments`.
  }, [review, now, comments, changes, marked, desk]);

  const pick = useCallback((note: string) => setActive(note), []);
  const undo = (list: readonly Change[], on: boolean) => void edit(list.map((one) => ({ do: "undo" as const, change: one.id, on })));
  const commentCard = (comment: Comment, lost = false): ReactNode => (
    <CommentCard
      comment={comment} on={onOf(comment)} says={saysOf(comment)} active={active === comment.id} lost={lost} still={still} onPick={pick}
      onAccept={() => void edit([{ do: "accept", ids: [comment.id], on: true }])}
      onReopen={() => void edit([{ do: "accept", ids: [comment.id], on: false }])}
      onReply={() => write({ kind: "reply", id: comment.id, text: "" })}
      onReword={() => write({ kind: "reword", id: comment.id, text: comment.talk.at(-1)!.text })}
      onDiscard={() => void edit([{ do: "discard", id: comment.id }])}
      onUndo={undo}
      writer={desk !== undefined && (desk.kind === "reply" || desk.kind === "reword") && desk.id === comment.id && !still ? writer(desk.kind === "reply" ? "Your reply" : "Your comment", desk.kind === "reply" ? "Add reply" : "Save", "What should happen now?") : undefined}
    />
  );
  const cardOf = (what: Comment | Change | "new"): ReactNode => {
    if (what === "new") return <section className="rv-card" data-active="" aria-label="New comment">{writer("Your comment", "Add comment", "What should change?")}</section>;
    if ("talk" in what) return commentCard(what);
    const reason = what.says.map((id) => review.comments.find((one) => one.id === id)?.talk.filter((one) => one.by === "you").at(-1)?.text).find((one) => one !== undefined);
    return <ChangeCard change={what} reason={reason} active={active === what.id} still={still} onPick={pick} onUndo={(out) => undo([what], out)} onKeep={() => void edit([{ do: "keep", change: what.id, on: true }])} />;
  };
  const beside: Beside[] = wide && !reading ? notes.map(({ what, ...note }) => ({ ...note, card: cardOf(what) })) : [];

  /** Go to the next thing that wants a look. */
  const next = () => {
    const open = [...whole.filter((one) => one.comment.state === "answered").map((one) => one.comment.id), ...notes.filter(({ what }) => what !== "new" && ("talk" in what ? what.state === "answered" : isUnasked(what) && !what.kept && !what.out)).map((one) => one.id)];
    const to = open[(open.indexOf(active ?? "") + 1) % open.length];
    if (to === undefined) return;
    setActive(to);
    const card = document.querySelector<HTMLElement>(`.rv-card[data-note="${CSS.escape(to)}"]`);
    card?.scrollIntoView?.({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    card?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  };

  // --- Getting it out --------------------------------------------------------------------------------
  const text = documentOf(now.blocks);
  // A document that opens with its title needs it only once.
  const top = parse(text.split("\n", 1)[0]!);
  const titled = top.kind === "heading" && top.plain.trim() === review.title;
  const copy = async (what: string) => setSaid((await copyText(what)) ? "Copied." : "Your browser doesn't allow copying here. Download it instead.");
  useEffect(() => {
    if (said === undefined) return;
    const timer = setTimeout(() => setSaid(undefined), 5_000);
    return () => clearTimeout(timer);
  }, [said]);

  const under = (block: Block): ReactNode =>
    wide ? null : notes.filter((one) => one.block === block.id).map(({ id, what }) => <div key={id} className="rv-inline">{cardOf(what)}</div>);
  const page = (
    <div ref={root} className="rv-review" data-wide={wide ? (width >= WIDER ? "more" : "") : undefined}>
      <header className="rv-head">
        <Button look="quiet" className="rv-back" onClick={onBack}>All reviews</Button>
        <h2 className={titled || full ? "rv-hidden" : undefined}>{review.title}</h2>
        <p>{[review.by === "" ? undefined : `By ${review.by}`, `version ${now.n}`, sample ? undefined : ago(now.at)].filter(Boolean).join(", ")}</p>
        {still || reading ? null : <Button look="quiet" onClick={() => write({ kind: "comment", span: null, text: "" })}>Comment on all of it</Button>}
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
        held={held} drafts={drafts} answers={answers} unasked={unasked} sure={sure} setSure={setSure} said={said} setSaid={setSaid} links={links}
        onNext={next} onCopy={() => void copy(text)} onDownload={() => download(review.title, text)} text={text}
        onAcceptAll={() => void edit([{ do: "accept", ids: review.comments.filter((one) => one.state === "answered").map((one) => one.id), on: true }])}
        onSend={() => {
          if (desk !== undefined) save();
          send();
        }}
        onStop={stop}
      />
      {problem === undefined ? null : (
        <div role="alert" className="rv-note" data-tone="problem">
          <span>{problem}</span>
          <Button look="quiet" onClick={clearProblem}>Dismiss</Button>
        </div>
      )}
      {review.trouble === null || waiting ? null : <Problem onRetry={drafts > 0 && !still ? send : undefined}>{review.trouble}</Problem>}
      {reading ? (
        <Older id={review.id} n={older} held={held} marked={marked} onBack={() => setOlder(undefined)} />
      ) : (
        <>
          {desk?.kind === "comment" && desk.span === null ? <section className="rv-card" data-active="" aria-label="New comment on the whole document"><p className="rv-about">On the whole document</p>{writer("Your comment on the whole document", "Add comment", "For example: make it a third shorter")}</section> : null}
          {whole.map(({ comment, lost }) => <div key={comment.id} className="rv-inline">{commentCard(comment, lost)}</div>)}
          <div className="rv-desk">
            <div className="rv-sheet">
              <Paper
                paper={paper} version={now} marked={marked} marks={marks} active={active} noteOf={noteOf} onPick={pick} under={under} onKey={still ? undefined : onKey}
                instead={(block) =>
                  desk?.kind === "edit" && desk.block === block.id && !still ? (
                    <Writer mono label="Edit this paragraph, as Markdown" rows={Math.min(14, Math.max(3, Math.ceil(desk.text.length / 58)))} value={desk.text} save={desk.text.trim() === "" ? "Remove paragraph" : "Save"} onChange={(value) => setDesk({ ...desk, text: value })} onSave={() => save()} onCancel={cancel} />
                  ) : undefined
                }
              />
              {picked === undefined ? null : (
                <div className="rv-pick" style={{ left: picked.x, top: picked.y }} onPointerDown={(event) => event.preventDefault()}>
                  <Button onClick={() => write({ kind: "comment", span: picked.span, text: "" })}>Comment</Button>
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
function Older({ id, n, held, marked, onBack }: { id: string; n: number; held: Held; marked: boolean; onBack: () => void }) {
  const own = held.sample ? held.review.versions.find((one) => one.n === n) : undefined;
  return (
    <>
      <div className="rv-note">
        <span>You're reading version {n}. It can't be changed.</span>
        <Button onClick={onBack}>Back to the newest</Button>
      </div>
      <div className="rv-desk">
        <div className="rv-sheet">{own === undefined ? <OlderStored id={id} n={n} marked={marked} /> : <Paper version={own} marked={marked} />}</div>
      </div>
    </>
  );
}
function OlderStored({ id, n, marked }: { id: string; n: number; marked: boolean }) {
  const { value, failed, refresh } = useVersion(id, n);
  if (value === undefined) return failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This version didn't load.</Problem>;
  return value === null ? <Problem>This version is no longer kept.</Problem> : <Paper version={value.drawn} marked={marked} />;
}

/** Always in sight: where things stand, and the one thing to do next. */
function Bar({ held, drafts, answers, unasked, sure, setSure, said, setSaid, links, text, onNext, onCopy, onDownload, onAcceptAll, onSend, onStop }: {
  held: Held; drafts: number; answers: number; unasked: number; sure: boolean; setSure: (on: boolean) => void; said: string | undefined; setSaid: (text: string) => void; links: Links; text: string;
  onNext: () => void; onCopy: () => void; onDownload: () => void; onAcceptAll: () => void; onSend: () => void; onStop: () => void;
}) {
  const { review, edit, sample } = held;
  const { n } = latest(review);
  const artifacts = useArtifacts();
  const saveTo = useSaveToArtifacts();
  const [saving, setSaving] = useState(false);
  const approve = () => {
    setSure(false);
    void edit([{ do: "approve", version: n }]);
  };
  const open = [drafts > 0 ? `${count(drafts, "comment")} not sent` : "", answers > 0 ? `${count(answers, "answer")} not accepted` : "", unasked > 0 ? `${count(unasked, "change")} nobody asked for` : ""].filter((one) => one !== "");
  const openWords = open.join(", ").replace(/, ([^,]*)$/, " and $1");
  const out = (
    <>
      <Button onClick={onCopy}>Copy</Button>
      <Button onClick={onDownload}>Download</Button>
    </>
  );
  let status: ReactNode;
  let actions: ReactNode;
  if (review.waiting !== null) {
    const sent = review.comments.filter((one) => one.state === "sent").length;
    status = (
      <>
        <span className="rv-pulse" aria-hidden="true" />
        Writing version {n + 1} from your {count(sent, "comment")}. It carries on if you leave.
      </>
    );
    actions = <Button onClick={onStop}>Stop</Button>;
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
        setSaid("Saved to Artifacts.");
        mainScreenOpener(links, "artifacts")?.(id);
      } catch (error) {
        setSaid(errorText(error));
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
    status = `Still open: ${openWords}.`;
    actions = (
      <>
        <Button look="quiet" onClick={() => setSure(false)}>Go back</Button>
        <Button look="primary" onClick={approve}>Approve anyway</Button>
      </>
    );
  } else {
    status = drafts + answers + unasked === 0 ? (n === 1 ? "Select any words to comment on them." : "Nothing left to look at.") : `${review.trouble === null ? "" : "The last round failed. "}${openWords[0]!.toUpperCase()}${openWords.slice(1)}`;
    const ask = <Button look={drafts === 0 && answers + unasked === 0 && n > 1 ? "primary" : undefined} onClick={() => (open.length === 0 ? approve() : setSure(true))}>Approve version {n}</Button>;
    actions = (
      <>
        {answers + unasked > 0 ? <Button look={drafts === 0 ? "primary" : "quiet"} onClick={onNext}>Next</Button> : null}
        {answers > 1 ? <Button look="quiet" onClick={onAcceptAll}>Accept all</Button> : null}
        {drafts + answers + unasked === 0 ? out : null}
        {ask}
        {drafts > 0 ? <Button look="primary" onClick={onSend}>Send {count(drafts, "comment")}</Button> : null}
      </>
    );
  }
  return (
    <div className="rv-bar">
      <p role="status">{said ?? status}</p>
      <div className="rv-actions">{actions}</div>
    </div>
  );
}
