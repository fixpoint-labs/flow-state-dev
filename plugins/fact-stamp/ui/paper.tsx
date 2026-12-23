/** A draft with its claims underlined, how each stands in the margin, and under the claim that is open what it rests on and what to do. */
import { type FormEvent, Fragment, type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useReducedMotion } from "./shared/page";
import { Announce, Button } from "./shared/parts";
import { between, type Claim, diff, type Draft, endOf, type Kind, linkTo, LONGEST, readable, siteOf, toReview } from "./rules";

export const WORDS: Readonly<Record<Kind, string>> = { checked: "Checked", disputed: "Disputed", none: "No source" };
const MARKS: Readonly<Record<Kind, string>> = { checked: "M3 8.5l3.2 3.2L13 4.8", disputed: "M4 4l8 8M12 4l-8 8", none: "M5.2 5.6a2.8 2.8 0 1 1 4 2.6c-.8.4-1.2.9-1.2 1.8M8 12.6v.2" };
const Mark = ({ kind }: { kind: Kind }) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={MARKS[kind]} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** How long after one stamp the next shows. */
const BEAT = 350;
/** Which claims show their stamp. New ones show one by one, in the order they stand, however many arrive at once. */
function useLanding(claims: readonly Claim[], fromStart: boolean) {
  const still = useReducedMotion();
  const key = (claim: Claim) => `${claim.id} ${claim.says}`;
  const stamped = claims.filter((claim) => claim.stamp !== null);
  const [down, setDown] = useState<ReadonlySet<string>>(() => new Set(fromStart && !still ? [] : stamped.map(key)));
  const [last, setLast] = useState<string>();
  const latest = stamped.find((claim) => key(claim) === last);
  const next = stamped.find((claim) => !down.has(key(claim)));
  const waiting = next === undefined ? undefined : key(next);
  useEffect(() => {
    if (waiting === undefined) return;
    const timer = setTimeout(
      () => {
        setDown((now) => new Set([...now, waiting]));
        setLast(waiting);
      },
      still ? 0 : BEAT,
    );
    return () => clearTimeout(timer);
  }, [waiting, still]);
  return { isDown: (claim: Claim) => claim.stamp !== null && down.has(key(claim)), fell: (claim: Claim) => last !== undefined && down.has(key(claim)), settled: waiting === undefined, latest, landed: fromStart || last !== undefined };
}

/** The draft's lines, each with the claims that start in it. A claim that runs over a line break stays whole. */
function linesOf({ text, claims }: Draft): { start: number; end: number; claims: Claim[] }[] {
  const lines: { start: number; end: number; claims: Claim[] }[] = [];
  let start = 0;
  for (let i = 0; i <= text.length; i += 1) {
    if (i < text.length && (text[i] !== "\n" || claims.some((claim) => claim.start <= i && i < endOf(claim)))) continue;
    if (text.slice(start, i).trim() !== "") lines.push({ start, end: i, claims: claims.filter((claim) => claim.start >= start && claim.start < i) });
    start = i + 1;
  }
  return lines;
}
export interface PaperProps {
  readonly draft: Draft;
  /** Checker is at work on it. */
  readonly busy: boolean;
  /** Let every stamp appear in turn, not only those that arrive while it is open. */
  readonly fromStart?: boolean;
  /** Put other words in its place: `wording`, or the suggested ones. */
  readonly onReword: (claim: Claim, wording?: string) => void;
  /** Keep it as it is, with a note; null takes that back. */
  readonly onKeep: (claim: Claim, note: string | null) => void;
  readonly onRestore: (claim: Claim) => void;
  /** Room beside the draft: what the open claim rests on stands there, and not under its paragraph. */
  readonly wide?: boolean;
  /** Show the words each changed claim had before, struck through. */
  readonly changes?: boolean;
  /** Told when the stamps that arrived all show. */
  readonly onSettled?: (settled: boolean) => void;
}

export function Paper({ draft, busy, fromStart = false, changes = false, wide = false, onReword, onKeep, onRestore, onSettled }: PaperProps) {
  const { isDown, fell, latest, settled, landed } = useLanding(draft.claims, fromStart);
  const [open, setOpen] = useState<string | null>();
  const [near, setNear] = useState<string>();
  const paper = useRef<HTMLDivElement>(null);
  const spots = useRef(new Map<string, HTMLElement>());
  const [tops, setTops] = useState<Readonly<Record<string, number>>>({});
  const [tall, setTall] = useState(0);
  const all = draft.claims.every((claim) => claim.stamp !== null);

  useEffect(() => onSettled?.(settled), [settled, onSettled]);
  // The stamps are all down and nobody has opened anything: open what needs a look.
  useEffect(() => {
    if (settled && landed && all && open === undefined) setOpen((draft.claims.find((claim) => toReview(claim) && claim.stamp?.kind === "disputed") ?? draft.claims.find(toReview))?.id ?? null);
  }, [settled, landed, all, open, draft.claims]);

  // Each stamp beside the line its claim starts on, or below the stamp before it when that is in the way.
  useLayoutEffect(() => {
    const place = () => {
      let free = 0;
      const next: Record<string, number> = {};
      for (const claim of draft.claims) {
        // Not getBoundingClientRect: the sheet may still be growing into place.
        const top = Math.max(free, (spots.current.get(claim.id)?.offsetTop ?? 0) - 1);
        next[claim.id] = top;
        free = top + (draft.against === null ? 52 : 32);
      }
      setTops((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
      setTall(free);
    };
    place();
    const watch = new ResizeObserver(place);
    if (paper.current !== null) watch.observe(paper.current);
    return () => watch.disconnect();
  }, [draft.claims, draft.text, draft.against, open, changes]);

  // Teammates follows a sheet's end as it grows. Claims and slips open in the middle of one, so stay where the reader is.
  useLayoutEffect(() => {
    const held: [HTMLElement, number][] = [];
    for (let up = paper.current?.parentElement ?? null; up !== null; up = up.parentElement) held.push([up, up.scrollTop]);
    let left = 12;
    let frame = 0;
    const stay = () => {
      for (const [node, top] of held) if (node.scrollTop !== top) node.scrollTop = top;
      if ((left -= 1) > 0) frame = requestAnimationFrame(stay);
    };
    stay();
    return () => cancelAnimationFrame(frame);
  }, [open, tall, draft.claims.length]);

  const words = readable(draft.text);
  /** Do `work` from a button in a claim's slip that goes away with it, and leave the keyboard on the claim. */
  const from = <More extends unknown[]>(work: (claim: Claim, ...more: More) => void) => (claim: Claim, ...more: More) => {
    spots.current.get(claim.id)?.focus({ preventScroll: true });
    work(claim, ...more);
  };
  /** Keep a claim, and go to the next one to review. */
  const keep = (claim: Claim, note: string | null) => {
    onKeep(claim, note);
    if (note === null) return;
    const at = draft.claims.indexOf(claim);
    const following = [...draft.claims.slice(at + 1), ...draft.claims.slice(0, at)].find(toReview);
    setOpen(following?.id ?? null);
    spots.current.get((following ?? claim).id)?.focus({ preventScroll: true });
  };
  const toggle = (id: string) => setOpen((now) => (now === id ? null : id));
  const onKey = (id: string) => (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    toggle(id);
  };
  /** The claim whose stamp shows next. */
  const next = draft.claims.find((claim) => !isDown(claim));
  const numberOf = (claim: Claim) => draft.claims.indexOf(claim) + 1;
  const state = (claim: Claim) => (!isDown(claim) ? "open" : claim.kept !== null ? "kept" : claim.stamp!.kind);
  const word = (claim: Claim) => (claim.kept !== null ? "Kept by you" : WORDS[claim.stamp!.kind]);

  const spot = (claim: Claim) => {
      const link = claim.stamp === null ? undefined : linkTo(claim.stamp);
      const down = isDown(claim);
      return (
        <div key={claim.id} className="fs-spot" style={{ top: tops[claim.id] ?? 0 }} data-near={near === claim.id || open === claim.id || undefined} onMouseEnter={() => setNear(claim.id)} onMouseLeave={() => setNear(undefined)}>
          <span className="fs-number" aria-hidden="true">
            {numberOf(claim)}
          </span>
          {down ? (
            <span className="fs-stamp" aria-hidden="true" data-kind={state(claim)} data-fell={fell(claim) || undefined} onClick={() => toggle(claim.id)}>
              <Mark kind={claim.stamp!.kind} />
              {word(claim)}
            </span>
          ) : (
            <span className="fs-blank" aria-hidden="true" data-busy={(busy && claim === next) || undefined}>
              {busy ? (claim === next ? "Checking" : "Waiting") : "Not checked"}
            </span>
          )}
          {!down || claim.stamp!.source === null || draft.against !== null ? null : link === undefined ? (
            <span className="fs-site" title={claim.stamp!.source.at}>
              {siteOf(claim.stamp!.source)}
            </span>
          ) : (
            <a className="fs-site" aria-hidden="true" tabIndex={-1} href={link} target="_blank" rel="noreferrer noopener" title={claim.stamp!.source.title}>
              {siteOf(claim.stamp!.source)}
            </a>
          )}
        </div>
      );
  };

  const slip = (claim: Claim) => <Slip key={`${claim.id} ${claim.says}`} claim={claim} down={isDown(claim)} busy={busy} onReword={from(onReword)} onKeep={keep} onRestore={from(onRestore)} onClose={() => (toggle(claim.id), spots.current.get(claim.id)?.focus())} />;
  const beside = draft.claims.find((claim) => claim.id === open);
  const paperOf = (
    <div className="fs-paper" ref={paper} style={{ minHeight: tall + 12 }}>
      <Announce>{latest?.stamp?.kind === "disputed" ? `Disputed: ${readable(latest.says).words}.` : ""}</Announce>
      <div className="fs-text">
        {linesOf(draft).map((line) => {
          const shown = line.claims.find((claim) => claim.id === open);
          const item = /^\s*[-*+]\s+/.exec(draft.text.slice(line.start, line.claims[0]?.start ?? line.end));
          let at = line.start + (item?.[0].length ?? 0);
          const parts: ReactNode[] = line.claims.map((claim) => {
            const before = between(words, at, claim.start);
            at = endOf(claim);
            return (
              <Fragment key={claim.id}>
                {before}
                {!changes || claim.was === null ? null : (
                  <>
                    <del>
                      <span className="fs-hidden">Before: </span>
                      {readable(claim.was.says).words}
                    </del>{" "}
                  </>
                )}
                <span
                  ref={(node) => void (node === null ? spots.current.delete(claim.id) : spots.current.set(claim.id, node))}
                  role="button"
                  tabIndex={0}
                  aria-expanded={open === claim.id}
                  className="fs-claim"
                  data-state={state(claim)}
                  data-near={near === claim.id || undefined}
                  data-changed={(changes && claim.was !== null) || undefined}
                  onClick={() => toggle(claim.id)}
                  onKeyDown={onKey(claim.id)}
                  onMouseEnter={() => setNear(claim.id)}
                  onMouseLeave={() => setNear(undefined)}
                >
                  {between(words, claim.start, endOf(claim))}
                  <span className="fs-hidden">, {isDown(claim) ? word(claim) : "not checked yet"}</span>
                </span>
                <sup aria-hidden="true" className="fs-number">
                  {numberOf(claim)}
                </sup>
              </Fragment>
            );
          });
          return (
            <Fragment key={line.start}>
              <p data-heading={/^\s*#/.test(draft.text.slice(line.start, line.end)) || undefined} data-item={item !== null || undefined}>
                {parts}
                {between(words, at, line.end)}
              </p>
              {line.claims.length === 0 ? null : <div className="fs-spots">{line.claims.map(spot)}</div>}
              {shown === undefined || wide ? null : slip(shown)}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
  if (!wide) return paperOf;
  return (
    <div className="fs-desk">
      {paperOf}
      <aside>{beside === undefined ? draft.claims.length === 0 ? null : <p className="fs-quiet">{draft.claims.some(toReview) || !all ? "Choose an underlined claim to see what it rests on." : "Nothing is left to review. Choose a claim to see what it rests on."}</p> : slip(beside)}</aside>
    </div>
  );
}

/** What stands behind one stamp, and what the writer can do about it: other words, or keep it on their own word. */
function Slip({ claim, down, busy, onReword, onKeep, onRestore, onClose }: { claim: Claim; down: boolean; busy: boolean; onClose: () => void } & Pick<PaperProps, "onReword" | "onKeep" | "onRestore">) {
  const stamp = down ? claim.stamp : null;
  const quoted = stamp?.kind === "none" ? claim.near : stamp;
  const link = quoted === null ? undefined : linkTo(quoted);
  const now = readable(claim.says).words;
  const [doing, setDoing] = useState<"words" | "keep">();
  const [typed, setTyped] = useState("");
  const start = (what: "words" | "keep") => {
    setTyped(what === "words" ? now : "");
    setDoing(what);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (doing === "keep") onKeep(claim, typed.trim());
    else onReword(claim, typed);
  };
  const review = stamp !== null && toReview(claim);
  return (
    <section className="fs-slip" aria-label="Why this stamp" data-kind={claim.kept !== null ? "kept" : stamp?.kind}>
      <header>
        <strong>{stamp === null ? (busy ? "Being checked" : "Not checked") : WORDS[stamp.kind]}</strong>
        <Button look="quiet" onClick={onClose}>
          Close
        </Button>
      </header>
      {stamp === null ? <p>{busy ? "The answer shows here in a moment." : "Nobody has checked this claim yet."}</p> : <p>{stamp.why}</p>}
      {stamp?.kind === "none" ? <p className="fs-quiet">{claim.near === null ? "That doesn’t mean it’s wrong." : "The closest sentence, which doesn’t settle it:"}{stamp.looked.length === 0 ? "" : ` Checker read: ${stamp.looked.join(", ")}.`}</p> : null}
      {quoted === null || quoted.source === null ? null : (
        <figure>
          <blockquote>{quoted.passage}</blockquote>
          <figcaption>
            {link === undefined ? (
              <span>{quoted.source.at === "" ? quoted.source.title : `${quoted.source.at}, in your project`}</span>
            ) : (
              <a href={link} target="_blank" rel="noreferrer noopener">
                {quoted.source.title}, {siteOf(quoted.source)}
              </a>
            )}
          </figcaption>
        </figure>
      )}
      {!review && (stamp?.kind !== "checked" || claim.kept !== null) ? null : (
        <div className="fs-wording">
          {!review || stamp.wording === null || doing !== undefined ? null : (
            <p>
              <span className="fs-quiet">Say this instead</span>
              {diff(now, readable(stamp.wording).words).map(({ words, kind }, i) => (
                <Fragment key={i}>
                  {i === 0 ? "" : " "}
                  {kind === "same" ? words : kind === "out" ? <del>{words}</del> : <ins>{words}</ins>}
                </Fragment>
              ))}
            </p>
          )}
          {doing === undefined ? (
            <div className="fs-acts">
              {!review || stamp.wording === null ? null : (
                <Button look="primary" disabled={busy} onClick={() => onReword(claim)}>
                  Use this and check again
                </Button>
              )}
              <Button disabled={busy} onClick={() => start("words")}>
                Change the words
              </Button>
              {!review ? null : <Button onClick={() => start("keep")}>Keep as is</Button>}
            </div>
          ) : (
            <form className="fs-own" onSubmit={submit} onKeyDown={(event) => event.key === "Escape" && setDoing(undefined)}>
              <label htmlFor="fs-own">{doing === "words" ? "Your words for it" : "What it rests on, if you want to note it"}</label>
              <textarea id="fs-own" className="fs-field" rows={2} autoFocus maxLength={doing === "words" ? LONGEST.claim : LONGEST.why} placeholder={doing === "keep" ? "Such as: our own survey, February" : undefined} value={typed} onChange={(event) => setTyped(event.target.value)} />
              <div className="fs-acts">
                <Button type="submit" look="primary" disabled={doing === "words" && (busy || typed.trim() === "" || typed.trim() === now)}>
                  {doing === "words" ? "Check these words" : "Keep it"}
                </Button>
                <Button look="quiet" onClick={() => setDoing(undefined)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
      {claim.kept === null ? null : (
        <div className="fs-wording">
          <p>
            <span className="fs-quiet">Kept by you</span>
            {claim.kept.note === "" ? "It stays listed as not confirmed when you copy the draft with sources." : claim.kept.note}
          </p>
          <Button onClick={() => onKeep(claim, null)}>Review it again</Button>
        </div>
      )}
      {claim.was === null ? null : (
        <div className="fs-wording">
          <p>
            <span className="fs-quiet">Before</span>
            {readable(claim.was.says).words}
          </p>
          <Button disabled={busy} onClick={() => onRestore(claim)}>
            Put the old words back
          </Button>
        </div>
      )}
    </section>
  );
}
