/** Fact Stamp's one screen: send a draft, settle what it gets wrong, and take it with its sources. */
import { type FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { errorText, type Links } from "./shared/page";
import { Announce, Button, Loading, Problem } from "./shared/parts";
import { CHECKER, useBusy, useCheck, useDesk, useKept, useSend, useTurn } from "./api";
import { Paper } from "./paper";
import { apply, type Claim, type Draft, inShort, LONGEST, modelName, MOST, nameOf, suggested, tally, withSources } from "./rules";
import { AFTER, OWN_WORDS, SAMPLE } from "./sample";
import "./fact-stamp.css";

type Held = ReturnType<typeof useDesk>;

/** Room for what a claim rests on beside the draft, and for the draft and its source side by side. */
const WIDE = 860;
function useWide() {
  const [wide, setWide] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const measure = () => setWide((root.current?.clientWidth ?? 0) >= WIDE);
    measure();
    const watch = new ResizeObserver(measure);
    if (root.current !== null) watch.observe(root.current);
    return () => watch.disconnect();
  }, []);
  return { root, wide };
}

export function Desk({ open, onOpen, openTeammate }: { open: string | undefined; onOpen: (id: string | undefined) => void } & Pick<Links, "openTeammate">) {
  const held = useDesk();
  const { desk, failed, refresh } = held;
  const { root, wide } = useWide();
  const draft = desk?.drafts.find((one) => one.id === open);
  return (
    <div className="fs-root" ref={root} data-wide={wide || undefined}>
      {failed === undefined ? null : <Problem onRetry={refresh}>{desk === undefined ? "Your drafts didn’t load." : "This may be out of date. Teammates isn’t answering."}</Problem>}
      {desk === undefined ? failed === undefined ? <Loading label="Loading your drafts" /> : null : draft === undefined ? <Home held={held} gone={open !== undefined} wide={wide} onOpen={onOpen} /> : <Opened key={draft.id} draft={draft} held={held} wide={wide} onBack={() => onOpen(undefined)} openTeammate={openTeammate} />}
    </div>
  );
}

/** For a screen's title: takes the keyboard when the screen comes up. Teammates leaves it on the tab. */
function useFocused() {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus({ preventScroll: true }), []);
  return title;
}

/** The first line of a source when it looks like a title, for a source without a name. */
const titleOf = (source: string): string => /^\s*(?![^\n]*\. )#*\s*([^\n]{3,60}?)[ \t]*(?:\n|$)/.exec(source)?.[1]?.replace(/[.:;,]$/, "") ?? "Your source";
/** A box for a draft and for what to check it against, over the drafts sent before, or over the sample while there are none. */
function Home({ held, gone, wide, onOpen }: { held: Held; gone: boolean; wide: boolean; onOpen: (id: string | undefined) => void }) {
  const { desk, add } = held;
  const drafts = desk?.drafts ?? [];
  const send = useSend(add);
  const busy = useBusy();
  const [text, setText] = useKept("fact-stamp.draft", "");
  const [sample, setSample] = useKept("fact-stamp.sample", "shown");
  const title = useFocused();
  const [by, setBy] = useKept("fact-stamp.by", "anywhere");
  const [source, setSource] = useKept("fact-stamp.source", "");
  const [name, setName] = useKept("fact-stamp.source-name", "");
  const own = by === "source";
  const file = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string>();
  const shown = drafts.length === 0 && sample === "shown";
  const over = text.length > LONGEST.text || (own && source.length > LONGEST.against);
  const ready = text.trim() !== "" && (!own || source.trim() !== "") && !over && !sending;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setSending(true);
    setProblem(undefined);
    try {
      const id = await send(text, own ? { name: name.trim() || titleOf(source), text: source } : null);
      setText("");
      setSource("");
      setName("");
      onOpen(id);
    } catch (error) {
      setProblem(errorText(error));
      setSending(false);
    }
  };
  const take = async (picked: File | undefined) => {
    if (picked === undefined) return;
    if (picked.size > LONGEST.against * 4) return setProblem(`${picked.name} is too long. A source can have ${LONGEST.against.toLocaleString("en-US")} characters at most.`);
    const read = await picked.text();
    if (read.includes("\0") || read.includes("\ufffd")) return setProblem(`${picked.name} isn’t a text file. Copy its text and paste it instead.`);
    setProblem(undefined);
    setSource(read);
    setName(picked.name.slice(0, 80));
  };
  return (
    <>
      {gone ? <p className="fs-quiet">That draft isn’t here any more.</p> : null}
      <h2 ref={title} tabIndex={-1} className="fs-title">Check a draft before it goes out</h2>
      <p className="fs-quiet">Each claim is matched to the sentence that backs it. You see what is wrong, what nothing confirms, and what to say instead.</p>
      <form className="fs-send" onSubmit={(event) => void submit(event)}>
        <div className="fs-both">
        <div className="fs-side">
        <label htmlFor="fs-text">Your draft</label>
        <textarea id="fs-text" className="fs-field" rows={wide ? 14 : 6} placeholder="Paste an email, a report, release notes…" value={text} disabled={sending} aria-describedby="fs-room" onChange={(event) => setText(event.target.value)} />
        <Room id="fs-room" text={text} most={LONGEST.text} />
        </div>
        <div className="fs-side">
        <fieldset className="fs-by">
          <legend>Check it against</legend>
          <label>
            <input type="radio" name="fs-by" checked={!own} disabled={sending} onChange={() => setBy("anywhere")} />
            The web and this project
          </label>
          <label>
            <input type="radio" name="fs-by" checked={own} disabled={sending} onChange={() => setBy("source")} />
            A source of yours
          </label>
        </fieldset>
        {!own ? (
          <p className="fs-quiet">Checker looks on the web and in this project’s files. For a summary or a follow-up, paste your notes instead: then only they count, and it is faster. A web check can take a minute or two.</p>
        ) : (
          <>
            <div className="fs-acts">
              <input className="fs-field fs-name" aria-label="What the source is" placeholder="What it is, such as Call notes" maxLength={80} value={name} disabled={sending} onChange={(event) => setName(event.target.value)} />
              <Button disabled={sending} onClick={() => file.current?.click()}>
                Open a text file
              </Button>
              <input
                ref={file}
                type="file"
                hidden
                aria-label="Source file"
                accept=".txt,.md,.markdown,.csv,.tsv,.json,.vtt,.srt,.log,text/*"
                onChange={(event) => {
                  void take(event.target.files?.[0]);
                  event.target.value = ""; // So the same file can be picked again.
                }}
              />
            </div>
            <textarea className="fs-field" aria-label="The source" rows={wide ? 11 : 6} placeholder="Paste the notes, transcript, contract or numbers the draft should agree with. Nothing else is used." value={source} disabled={sending} aria-describedby="fs-source-room" onChange={(event) => setSource(event.target.value)} />
            <Room id="fs-source-room" text={source} most={LONGEST.against} />
          </>
        )}
        </div>
        </div>
        <div className="fs-acts">
          <Button type="submit" look="primary" disabled={!ready}>
            {sending ? "Sending" : "Check this draft"}
          </Button>
          {own && text.trim() !== "" && source.trim() === "" ? <span className="fs-quiet">Paste the source to check it against.</span> : null}
          {drafts.length > 0 || shown ? null : (
            <Button look="quiet" onClick={() => setSample("shown")}>
              Show me a sample
            </Button>
          )}
        </div>
      </form>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {!shown ? null : (
        <section className="fs-sample" aria-label="Sample">
          <p className="fs-bar">
            <span>
              <strong>Sample.</strong> A follow-up email, checked against call notes. Both are made up.
            </span>
            <Button
              look="quiet"
              onClick={() => {
                setSample("hidden");
                document.getElementById("fs-text")?.focus();
              }}
            >
              Hide sample
            </Button>
          </p>
          <Sample wide={wide} />
        </section>
      )}
      {drafts.length === 0 ? null : (
        <section className="fs-list" aria-label="Your drafts">
          <h3>Your drafts</h3>
          <ul>
            {drafts.map((draft) => (
              <li key={draft.id}>
                <button type="button" onClick={() => onOpen(draft.id)}>
                  <span>{nameOf(draft)}</span>
                  <Tally line={lineOf(draft, busy.has(draft.conversation))} />
                </button>
              </li>
            ))}
          </ul>
          <p className="fs-quiet">The last {MOST.drafts} are kept.</p>
        </section>
      )}
    </>
  );
}

/** How much of a box is used, once it is nearly full. */
function Room({ id, text, most }: { id: string; text: string; most: number }) {
  return (
    <span id={id} className="fs-quiet" data-over={text.length > most || undefined}>
      {text.length > most * 0.8 ? `${text.length.toLocaleString("en-US")} of ${most.toLocaleString("en-US")} characters` : ""}
    </span>
  );
}

/** How a draft stands, with only what is disputed in red. */
function Tally({ line }: { line: string }) {
  const red = /^\d+ disputed/.exec(line)?.[0] ?? "";
  return (
    <span className="fs-tally">
      {red === "" ? null : <strong>{red}</strong>}
      {line.slice(red.length)}
    </span>
  );
}

/** How a draft stands, in a few words. */
export function lineOf(draft: Draft, busy: boolean): string {
  const { left } = tally(draft);
  // Checker may still be ending its turn after the last stamp.
  if (busy && (!draft.read || left > 0)) return draft.read ? `Checking ${Math.min(draft.claims.length - left + 1, draft.claims.length)} of ${draft.claims.length}` : "Reading the draft";
  if (!draft.read) return "Not checked yet";
  if (draft.claims.length === 0) return "Nothing to check";
  return [inShort(draft), left > 0 && `${left} not checked`].filter(Boolean).join(", ");
}

/** The sample, which only this page has. */
function Sample({ wide }: { wide: boolean }) {
  const [draft, setDraft] = useState(SAMPLE);
  const [busy, setBusy] = useState(false);
  const [settled, setSettled] = useState(false);
  const [refused, setRefused] = useState<string>();
  const step = useCallback((work: Parameters<typeof apply>[1]) => {
    try {
      const next = apply({ drafts: [draft], version: 0 }, work).drafts[0]!;
      setDraft(next);
      setRefused(undefined);
      return true;
    } catch (error) {
      setRefused(errorText(error));
      return false;
    }
  }, [draft]);
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => {
      const [claim] = draft.claims.filter((one) => one.stamp === null);
      if (claim !== undefined) step({ do: "stamp", id: draft.id, claim: claim.id, says: claim.says, stamp: claim.says === SAMPLE.claims[2]!.stamp!.wording ? AFTER : OWN_WORDS });
      setBusy(false);
    }, 700);
    return () => clearTimeout(timer);
  }, [busy, draft, step]);
  return (
    <>
      <Announce>{settled && !busy ? `${inShort(draft)}.` : ""}</Announce>
      {refused === undefined ? null : <Problem>{refused}</Problem>}
      <Paper
        draft={draft}
        busy={busy}
        fromStart
        wide={wide}
        onSettled={setSettled}
        onReword={(claim, wording) => {
          if (step({ do: "reword", id: draft.id, claim: claim.id, says: claim.says, wording })) setBusy(true);
        }}
        onKeep={(claim, note) => void step({ do: "keep", id: draft.id, claim: claim.id, says: claim.says, note })}
        onRestore={(claim) => void step({ do: "restore", id: draft.id, claim: claim.id, says: claim.says })}
      />
    </>
  );
}

/** One of your drafts. */
function Opened({ draft, held, wide, onBack, openTeammate }: { draft: Draft; held: Held; wide: boolean; onBack: () => void } & Pick<Links, "openTeammate">) {
  const check = useCheck();
  const at = useBusy().has(draft.conversation);
  const { stumble, stopped, stop } = useTurn(draft.conversation);
  const [asked, setAsked] = useState(0);
  const [problem, setProblem] = useState<string>();
  const [settled, setSettled] = useState(true);
  const [copied, setCopied] = useState<"text" | "sources">();
  const [changes, setChanges] = useState(false);
  const [sure, setSure] = useState<boolean>();
  const title = useFocused();
  // Just sent, here or in another window: Checker shows as at work a moment later.
  const [now, setNow] = useState(Date.now);
  // Within 6 seconds either way: the draft's time is the server's, whose clock may run ahead.
  const fresh = Math.abs(now - Math.max(asked, draft.read ? 0 : draft.at)) < 6_000 && stumble === undefined;
  useEffect(() => {
    if (!fresh) return;
    const timer = setTimeout(() => setNow(Date.now()), 6_100);
    return () => clearTimeout(timer);
  }, [fresh, asked, now]);
  const { left } = tally(draft);
  const open = !draft.read || left > 0;
  // Models sometimes end their turn early. When this screen saw it start, Checker is asked to go on, once; after that it is up to the user.
  const [seen, setSeen] = useState(false);
  const [helped, setHelped] = useState(false);
  useEffect(() => {
    if (at || fresh) setSeen(true);
  }, [at, fresh]);
  const goOn = seen && !helped && draft.read && left > 0 && !at && !fresh && stumble === undefined && !stopped && draft.trouble === null;
  const busy = open && (at || fresh || goOn);
  const done = !busy && settled;

  const attempt = async (work: () => Promise<string | undefined | void>) => {
    setProblem(undefined);
    try {
      const refused = await work();
      if (typeof refused === "string") setProblem(refused);
      return refused === undefined;
    } catch (error) {
      setProblem(`That didn’t go through. ${errorText(error)}`);
      held.refresh();
      return false;
    }
  };
  const again = async () => {
    setAsked(Date.now());
    setNow(Date.now());
    if (!(await attempt(() => check(draft)))) setAsked(0);
  };
  const onward = useRef(again);
  onward.current = again;
  useEffect(() => {
    if (!goOn) return;
    // Longer than a read takes, so the last stamps and a failure have landed by then.
    const timer = setTimeout(() => {
      setHelped(true);
      void onward.current();
    }, 2_500);
    return () => clearTimeout(timer);
  }, [goOn]);
  const reword = async (claim: Claim, wording?: string) => {
    if (await attempt(() => held.edit({ do: "reword", id: draft.id, claim: claim.id, says: claim.says, wording }))) await again();
  };
  const wordings = draft.claims.filter(suggested).map((claim) => claim.stamp!.wording!);
  const waiting = wordings.length;
  const rewordAll = async () => {
    if (!(await attempt(() => held.edit({ do: "rewordAll", id: draft.id, wordings })))) return;
    setChanges(true);
    // The button that was pressed is gone.
    title.current?.focus({ preventScroll: true });
    await again();
  };
  const copy = async (what: "text" | "sources") => {
    try {
      await navigator.clipboard.writeText(what === "text" ? draft.text : withSources(draft));
      setCopied(what);
      setTimeout(() => setCopied(undefined), 2_000);
    } catch {
      setProblem("Your browser didn’t allow the copy.");
    }
  };
  // While stamps are still appearing, the words wait for them.
  const said = settled || busy ? lineOf(draft, busy) : "Almost there";
  return (
    <>
      <nav className="fs-acts">
        <Button look="quiet" className="fs-back" onClick={onBack}>
          ‹ All drafts
        </Button>
        <span className="fs-gap" />
        {sure === true ? (
          <span className="fs-acts" role="group" aria-label="Remove this draft?">
            <Button look="danger" autoFocus onClick={() => void attempt(() => held.edit({ do: "remove", id: draft.id })).then((gone) => gone && onBack())}>
              Remove this draft
            </Button>
            <Button look="quiet" onClick={() => setSure(false)}>
              Keep it
            </Button>
          </span>
        ) : (
          <Button look="quiet" autoFocus={sure === false} onClick={() => setSure(true)}>
            Remove
          </Button>
        )}
        <Button onClick={() => void copy("text")}>{copied === "text" ? "Copied" : "Copy draft"}</Button>
        {draft.claims.length === 0 ? null : <Button onClick={() => void copy("sources")}>{copied === "sources" ? "Copied" : "Copy with sources"}</Button>}
      </nav>
      <header className="fs-head">
        <h2 ref={title} tabIndex={-1} className="fs-title" data-busy={busy || !settled || undefined}>
          {said}
        </h2>
        <p className="fs-quiet">
          Checked against {draft.against === null ? "the web and this project" : `${draft.against.name}, and nothing else`}.{" "}
          {madeBy(draft)}
        </p>
        {!busy || fresh ? null : (
          <Button look="quiet" onClick={() => void attempt(stop)}>
            Stop
          </Button>
        )}
      </header>
      <Announce>{done ? `${lineOf(draft, false)}.` : ""}</Announce>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {busy || !open || !settled ? null : (
        <div role="status" className="fs-note">
          <span>{stumble !== undefined ? `Checker stopped. ${stumble}` : (draft.trouble ?? (stopped ? "You stopped the check. What it found so far is kept." : draft.read ? "Checker stopped before the end." : "Checker hasn’t read this draft."))}</span>
          <Button look="quiet" onClick={() => openTeammate(CHECKER)}>
            Open Checker
          </Button>
          <Button look="primary" onClick={() => void again()}>
            {draft.read ? "Check the rest" : "Check this draft"}
          </Button>
        </div>
      )}
      {(waiting < 2 || !done) && !draft.claims.some((claim) => claim.was !== null) ? null : (
        <div className="fs-acts">
          {waiting < 2 || !done ? null : <Button onClick={() => void rewordAll()}>Use all {waiting} suggestions and check again</Button>}
          {!draft.claims.some((claim) => claim.was !== null) ? null : (
            <Button onClick={() => setChanges(!changes)}>
              {changes ? "Hide changes" : "Show changes"}
            </Button>
          )}
        </div>
      )}
      <Paper draft={draft} busy={busy} wide={wide} changes={changes} onSettled={setSettled} onReword={(claim, wording) => void reword(claim, wording)} onKeep={(claim, note) => void attempt(() => held.edit({ do: "keep", id: draft.id, claim: claim.id, says: claim.says, note }))} onRestore={(claim) => void attempt(() => held.edit({ do: "restore", id: draft.id, claim: claim.id, says: claim.says }))} />
      {draft.read && !busy ? (
        <p className="fs-quiet">
          {draft.claims.length === 0 ? "Nothing here can be looked up: no numbers, dates, names or events." : `${left > 0 ? "" : "Only the underlined words were checked."}${draft.claims.length < MOST.claims ? "" : ` At most ${MOST.claims} claims are checked, so there may be more.`}`}
        </p>
      ) : null}
    </>
  );
}

/** Who wrote it and which model decides, said no stronger than it is known. */
function madeBy({ writer, stamper, read, claims }: Draft): string {
  const by = modelName(stamper.model);
  // "intent/chat" is a job the app picks a model for, not a model.
  const on = writer === null || !writer.model.includes("/") || writer.model.startsWith("intent/") ? undefined : modelName(writer.model);
  const wrote = writer === null ? "" : on === undefined ? `Written by ${writer.name}.` : `Written by ${writer.name} on ${on}.`;
  if (read && claims.length === 0) return wrote;
  const decides = stamper.same ? `${by} decides each stamp. It is the only model your team uses${writer === null ? "" : ", so it may be judging its own words"}. For a second one, choose another model for “Small helper jobs” in Settings before you send a draft.` : `${on === undefined ? by : `A different model, ${by},`} decides each stamp.`;
  return `${wrote} ${decides}`.trim();
}
