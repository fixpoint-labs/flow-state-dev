/** Fact Stamp's sheet (`teammates.sheets`): send a draft, and see its stamps come down. */
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { errorText, type Links, useStartAtTop } from "./shared/page";
import { Announce, Button, Loading, Problem } from "./shared/parts";
import { CHECKER, useBusy, useCheck, useDesk, useKept, useSend, useStumble } from "./api";
import { Paper } from "./paper";
import { apply, type Claim, type Draft, inShort, LONGEST, modelName, MOST, nameOf, tally } from "./rules";
import { AFTER, SAMPLE } from "./sample";
import "./fact-stamp.css";

type Desk = ReturnType<typeof useDesk>;

export default function DeskSheet({ item, openTeammate }: { item?: string } & Links) {
  const held = useDesk();
  const { desk, failed, refresh } = held;
  const [open, setOpen] = useState(item);
  useEffect(() => setOpen(item), [item]);
  const top = useStartAtTop();
  const draft = desk?.drafts.find((one) => one.id === open);
  return (
    <div className="fs-root" ref={top}>
      {failed === undefined ? null : <Problem onRetry={refresh}>{desk === undefined ? "Your drafts didn’t load." : "This may be out of date. Teammates isn’t answering."}</Problem>}
      {desk === undefined ? failed === undefined ? <Loading label="Loading your drafts" /> : null : draft === undefined ? <Home held={held} gone={open !== undefined} onOpen={setOpen} /> : <Opened key={draft.id} draft={draft} held={held} onBack={() => setOpen(undefined)} openTeammate={openTeammate} />}
    </div>
  );
}

/** For a screen's title: takes the keyboard when the screen comes up. Teammates leaves it on the page behind the sheet. */
function useFocused() {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus({ preventScroll: true }), []);
  return title;
}

/** A box for a draft, over the drafts sent before, or under the sample while there are none. */
function Home({ held, gone, onOpen }: { held: Desk; gone: boolean; onOpen: (id: string | undefined) => void }) {
  const { desk, add } = held;
  const drafts = desk?.drafts ?? [];
  const send = useSend(add);
  const busy = useBusy();
  const [text, setText] = useKept("fact-stamp.draft", "");
  const [sample, setSample] = useKept("fact-stamp.sample", "shown");
  const title = useFocused();
  const [run, setRun] = useState(0);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string>();
  const shown = drafts.length === 0 && sample === "shown";
  const over = text.length > LONGEST.text;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() === "" || over || sending) return;
    setSending(true);
    setProblem(undefined);
    try {
      const id = await send(text);
      setText("");
      onOpen(id);
    } catch (error) {
      setProblem(errorText(error));
      setSending(false);
    }
  };
  return (
    <>
      {gone ? <p className="fs-quiet">That draft isn’t here any more.</p> : null}
      <h2 ref={title} tabIndex={-1} className="fs-title">{drafts.length === 0 ? "See which claims hold up" : "Check another draft"}</h2>
      {shown ? (
        <>
          <p className="fs-bar">
            <span>
              <strong>Sample.</strong> Each claim is stamped checked, disputed or no source. The sources are real, but nothing was looked up just now.
            </span>
            <Button look="quiet" onClick={() => setRun(run + 1)}>
              Play again
            </Button>
            <Button look="quiet" onClick={() => {
                setSample("hidden");
                document.getElementById("fs-text")?.focus();
              }}>
              Hide sample
            </Button>
          </p>
          <Sample key={run} />
        </>
      ) : drafts.length === 0 ? (
        <p className="fs-quiet">Paste a draft. Each claim is stamped checked, disputed or no source.</p>
      ) : null}
      <form className="fs-send" onSubmit={(event) => void submit(event)}>
        <label htmlFor="fs-text">{shown ? "Now yours" : "Your draft"}</label>
        <textarea id="fs-text" className="fs-field" rows={shown ? 3 : 6} placeholder="Paste a post, an email, a report…" value={text} disabled={sending} aria-describedby="fs-room" onChange={(event) => setText(event.target.value)} />
        <div className="fs-acts">
          <Button type="submit" look="primary" disabled={text.trim() === "" || over || sending}>
            {sending ? "Sending" : "Check this draft"}
          </Button>
          {drafts.length > 0 || shown ? null : (
            <Button look="quiet" onClick={() => setSample("shown")}>
              Show me the sample
            </Button>
          )}
          <span id="fs-room" className="fs-quiet" data-over={over || undefined}>
            {text.length > LONGEST.text * 0.8 ? `${text.length.toLocaleString("en-US")} of ${LONGEST.text.toLocaleString("en-US")} characters` : "Or press “Check the facts” under any teammate’s reply."}
          </span>
        </div>
      </form>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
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
  if (busy) return draft.read ? `Checking ${Math.min(draft.claims.length - left + 1, draft.claims.length)} of ${draft.claims.length}` : "Reading the draft";
  if (!draft.read) return "Not checked yet";
  if (draft.claims.length === 0) return "Nothing to check";
  return [inShort(draft), left > 0 && `${left} not checked`].filter(Boolean).join(", ");
}

/** The sample, which only this page has. */
function Sample() {
  const [draft, setDraft] = useState(SAMPLE);
  const [busy, setBusy] = useState(false);
  const [settled, setSettled] = useState(false);
  const step = useCallback((work: Parameters<typeof apply>[1]) => setDraft((now) => apply({ drafts: [now], version: 0 }, work).drafts[0]!), []);
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => {
      const [claim] = draft.claims.filter((one) => one.stamp === null);
      if (claim !== undefined) step({ do: "stamp", id: draft.id, claim: claim.id, says: claim.says, stamp: AFTER });
      setBusy(false);
    }, 700);
    return () => clearTimeout(timer);
  }, [busy, draft, step]);
  return (
    <>
      <Announce>{settled && !busy ? `${inShort(draft)}.` : ""}</Announce>
      <Paper
        draft={draft}
        busy={busy}
        fromStart
        onSettled={setSettled}
        onReword={(claim) => {
          step({ do: "reword", id: draft.id, claim: claim.id });
          setBusy(true);
        }}
        onRestore={(claim) => step({ do: "restore", id: draft.id, claim: claim.id })}
      />
    </>
  );
}

/** One of your drafts. */
function Opened({ draft, held, onBack, openTeammate }: { draft: Draft; held: Desk; onBack: () => void } & Links) {
  const check = useCheck();
  const at = useBusy().has(draft.conversation);
  const stumble = useStumble(draft.conversation);
  const [asked, setAsked] = useState(0);
  const [problem, setProblem] = useState<string>();
  const [settled, setSettled] = useState(true);
  const [copied, setCopied] = useState(false);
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
  const busy = open && (at || fresh);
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
  const reword = async (claim: Claim) => {
    if (await attempt(() => held.edit({ do: "reword", id: draft.id, claim: claim.id }))) await again();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    } catch {
      setProblem("Your browser didn’t allow the copy.");
    }
  };
  // While stamps are still coming down, the words wait for them.
  const said = settled || busy ? lineOf(draft, busy) : "Stamping";
  return (
    <>
      <nav className="fs-acts">
        <Button look="quiet" className="fs-back" onClick={onBack}>
          ‹ All drafts
        </Button>
        <span className="fs-gap" />
        {sure === true ? (
          <span className="fs-acts" role="group" aria-label="Remove this draft?">
            <Button look="danger" autoFocus onClick={() => void attempt(() => held.edit({ do: "remove", id: draft.id }))}>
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
        <Button aria-label={copied ? undefined : "Copy draft"} onClick={() => void copy()}>
          {copied ? "Copied" : "Copy"}
        </Button>
      </nav>
      <header className="fs-head">
        <h2 ref={title} tabIndex={-1} className="fs-title" data-busy={busy || !settled || undefined}>
          {said}
        </h2>
        <p className="fs-quiet">{madeBy(draft)}</p>
      </header>
      <Announce>{done ? `${lineOf(draft, false)}.` : ""}</Announce>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {busy || !open || !settled ? null : (
        <div role="status" className="fs-note">
          <span>{stumble !== undefined ? `Checker stopped. ${stumble}` : (draft.trouble ?? (draft.read ? "Checker stopped before the end." : "Checker hasn’t read this draft."))}</span>
          {openTeammate === undefined ? null : (
            <Button look="quiet" onClick={() => openTeammate(CHECKER)}>
              Open Checker
            </Button>
          )}
          <Button look="primary" onClick={() => void again()}>
            {draft.read ? "Check the rest" : "Check this draft"}
          </Button>
        </div>
      )}
      <Paper draft={draft} busy={busy} onSettled={setSettled} onReword={(claim) => void reword(claim)} onRestore={(claim) => void attempt(() => held.edit({ do: "restore", id: draft.id, claim: claim.id }))} />
      {draft.read && !busy ? (
        <p className="fs-quiet">
          {draft.claims.length === 0 ? "Nothing here can be looked up: no numbers, dates, names or events." : `${left > 0 ? "" : "Only the underlined words were checked."}${draft.more ? ` This draft makes more claims than the ${MOST.claims} that are checked at a time.` : ""}`}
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
  const wrote = writer === null ? "You pasted this." : on === undefined ? `Written by ${writer.name}.` : `Written by ${writer.name} on ${on}.`;
  if (read && claims.length === 0) return wrote;
  if (stamper.same) return writer === null ? `${wrote} ${by} reads each source and decides. It is the only model set up here.` : `${wrote} It is the only model set up here, so it judges the sources too. Read the stamps with care.`;
  return `${wrote} ${on === undefined ? by : `A different model, ${by},`} reads each source and decides.`;
}
