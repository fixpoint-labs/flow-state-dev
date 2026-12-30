/** The open question: what the answer is, where it comes from, and the user's yes. */
import { useEffect, useRef, useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { useAct } from "./api";
import type { One } from "./shapes";
import { Asked, Choices, dayText, Field, Twice, useDoing, Words } from "./bits";
import { Find } from "./find";
import type { Go } from "./places";
import { beyond, type Choice, isBlank, type Item, isDay, later, type Library, LONGEST, needsReview, type Questionnaire, type Standing, wordingFor } from "./rules";
import { joined } from "./table";

export function Answer({ item, one, it, library, now, refresh, onNext, onGone, onLook, go, follow }: { follow: boolean; item: Item; one: One; it: Questionnaire; library: Library; now: Standing; refresh: () => void; onNext: () => void; onGone: () => void; onLook: () => void; go: Go }) {
  const act = useAct();
  const { doing, run, said } = useDoing();
  const known = item.from === null ? undefined : one.known.find((entry) => entry.id === item.from!.id);
  const near = library.answers.find((entry) => entry.id === item.near);
  const review = known === undefined ? null : needsReview(known, one.today);
  const sent = it.sentAt !== null;
  const withChoice = it.tabs[item.tab]?.columns.choice !== null || item.choice !== null;

  const [choice, setChoice] = useState<Choice>(item.choice);
  const [text, setText] = useState(item.answer);
  const [touched, setTouched] = useState(false);
  const typed = useRef("");
  typed.current = `${choice} ${text}`;
  /** The library answer the user had before them when they began to write; undefined to take the one shown now. */
  const read = useRef<Item["from"] | undefined>(undefined);
  // What another window or a look writes shows here, unless the user is writing.
  useEffect(() => {
    if (!touched) {
      read.current = item.from;
      setChoice(item.choice);
      setText(item.answer);
    } else if (item.choice === choice && item.answer === text) setTouched(false); // Saved, and nothing typed since.
  }, [item.choice, item.answer, item.from, touched, choice, text]);

  const same = known !== undefined && known.choice === choice && known.answer.trim() === text.trim();
  const [keepIt, setKeepIt] = useState<boolean>();
  const keep = same || (keepIt ?? known === undefined);
  const [owner, setOwner] = useState<string>();
  const [reviewBy, setReviewBy] = useState<string>();
  const until = reviewBy ?? (known !== undefined && review === null ? known.reviewBy : later(one.today, one.months));
  const [source, setSource] = useState<string>();
  const [more, setMore] = useState(false);

  const at = { questionnaire: it.id, item: item.id };
  const blank = isBlank({ choice, answer: text });
  const save = () => {
    if (!touched || (choice === item.choice && text === item.answer)) return;
    void run("write", async () => {
      await act("write", { ...at, choice, answer: text, by: "user" });
      refresh();
    });
  };
  // Words typed and left are kept as a draft, whichever way the user leaves.
  const leave = useRef(save);
  useEffect(() => {
    leave.current = save;
  });
  useEffect(() => () => leave.current(), []);
  // A pause saves too, so closing the tab costs a second of typing at most.
  useEffect(() => {
    if (!touched) return undefined;
    const pause = setTimeout(() => leave.current(), 1_000);
    return () => clearTimeout(pause);
  }, [touched, choice, text]);

  const approve = () =>
    void run("approve", async () => {
      const from = read.current === undefined ? item.from : read.current;
      // Turned down, the next try goes by what the page shows by then.
      read.current = undefined;
      try {
        await act("approve", { ...at, choice, answer: text, from, keep, owner: owner ?? known?.owner ?? one.owner, reviewBy: until, source: source ?? known?.source?.name ?? "" });
      } catch (error) {
        refresh();
        throw error;
      }
      setTouched(false);
      leave.current = () => undefined;
      refresh();
      onNext();
    });
  const step = (action: string, input: object = {}, after?: () => void) =>
    void run(action, async () => {
      const had = typed.current;
      await act(action, { ...at, ...input });
      // Words typed while it was under way are the user's next answer, and stay.
      if (typed.current === had) setTouched(false);
      refresh();
      after?.();
    });
  // Coming from the question before, the keyboard follows, so the next approval is one press away.
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!follow) return;
    section.current?.focus({ preventScroll: true });
  }, [follow]);
  const busy = doing !== undefined && doing !== "write";

  const quotes =
    item.quotes.length === 0 ? null : (
      <div className="qn-stack">
        {item.quotes.map((quote, index) => (
          <figure key={index} className="qn-quote">
            <blockquote>
              <span>{lead(quote.before)}</span>
              <mark>{quote.words}</mark>
              <span>{tail(quote.after)}</span>
            </blockquote>
            <figcaption>{quote.name}</figcaption>
          </figure>
        ))}
      </div>
    );

  if (sent || now === "ready" || now === "changed") {
    const words = sent ? item.sent : item;
    return (
      <section ref={section} tabIndex={-1} className="qn-answer" aria-label={`Answer to: ${item.question}`}>
        <p className="qn-full-question">{item.question}</p>
      <Also item={item} />
        {words === null || isBlank(words) ? <p className="qn-quiet">Sent blank.</p> : <p className="qn-said">{joined(words)}</p>}
        {said}
        {now !== "changed" || sent ? null : known === undefined ? (
          <div className="wsp-note">
            <span>This answer was removed from your library.</span>
          </div>
        ) : known.version !== item.from!.version ? (
          <div className="qn-aside">
            <span className="qn-label">Your library now says</span>
            <p>{joined(known)}</p>
          </div>
        ) : (
          <div className="wsp-note">
            <span>{review === "source" ? "The words this answer came from are no longer in your document." : `This answer was due for review by ${dayText(known.reviewBy)}.`}</span>
          </div>
        )}
        {quotes}
        <div className="qn-actions">
          {sent ? null : now === "changed" && known !== undefined && known.version !== item.from!.version ? (
            <>
              <Button look="primary" disabled={busy} onClick={() => step("useNew", { version: known.version }, onNext)}>
                Use the new answer
              </Button>
              <Button disabled={busy} onClick={() => step("keepAsIs", { version: known.version }, onNext)}>
                Keep this one
              </Button>
            </>
          ) : now === "changed" && known !== undefined ? (
            <Button look="primary" disabled={busy} onClick={() => void run("renew", async () => (await act("renew", { ids: [known.id] }), refresh(), onNext()))}>
              Still right
            </Button>
          ) : now === "changed" ? (
            <Button look="primary" disabled={busy} onClick={() => step("keepAsIs", { version: 0 }, onNext)}>
              Keep it here
            </Button>
          ) : null}
          {sent ? null : (
            <Button disabled={busy} onClick={() => step("reopen")}>
              Change
            </Button>
          )}
          {known === undefined ? null : (
            <Button look="quiet" onClick={() => go({ at: "answer", id: known.id })}>
              See it in the library
            </Button>
          )}
        </div>
      </section>
    );
  }

  const pick = (answer: string) => step("pick", { answer });
  const claims = item.quotes.length === 0 ? [] : beyond(text, item.quotes);
  return (
    <section
      ref={section}
      tabIndex={-1}
      className="qn-answer"
      aria-label={`Answer to: ${item.question}`}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || blank || busy || !isDay(until)) return;
        event.preventDefault();
        approve();
      }}
    >
      <p className="qn-full-question">{item.question}</p>
      <Also item={item} />
      {now === "match" && known !== undefined ? (
        <div className="qn-aside">
          <span className="qn-label">From your library, written for</span>
          <p><Asked one={wordingFor(known, item.question)} /></p>
          <small>{[known.owner, review === "source" ? "its source words have left the document" : review === "date" ? `was due for review by ${dayText(known.reviewBy)}` : `review by ${dayText(known.reviewBy)}`].filter(Boolean).join(" · ")}</small>
        </div>
      ) : null}
      {now === "gap" || now === "todo" ? <p className="qn-quiet">{now === "todo" && !one.running ? "Nobody has looked for this one yet." : one.running && now === "todo" ? "Looking for an answer." : item.by === "user" ? "This has no answer yet." : item.missing === null || near !== undefined ? "The look found no clear answer in your library or documents." : `The look found no clear answer in your library or documents. To find out: ${item.missing}`}</p> : null}
      {now === "gap" && near !== undefined && !touched ? (
        <div className="qn-aside">
          <span className="qn-label">Nearest in your library</span>
          <p><Asked one={wordingFor(near, item.question)} /></p>
          <p className="qn-quiet">{joined(near)}</p>
          <div className="qn-actions">
            <Button disabled={busy} onClick={() => pick(near.id)}>
              Use this answer
            </Button>
          </div>
        </div>
      ) : null}
      {(now === "gap" || now === "todo") && !touched && library.answers.length > 0 ? <Find item={item} answers={library.answers} busy={busy} onPick={pick} /> : null}
      <div className="qn-stack" onBlur={(event) => (event.currentTarget.contains(event.relatedTarget) || (event.relatedTarget as HTMLElement | null)?.closest(".qn-answer") ? undefined : save())}>
        {withChoice ? (
          <Choices
            value={choice}
            onChange={(value) => {
              setChoice(value);
              setTouched(true);
            }}
          />
        ) : null}
        <Words
          aria-label="Answer"
          placeholder="Write the answer"
          value={text}
          onChange={(value) => {
            setText(value.slice(0, LONGEST.answer));
            setTouched(true);
          }}
        />
      </div>
      {claims.length === 0 ? null : (
        <p className="qn-warn">
          Not in the quoted words: <strong>{claims.join(", ")}</strong>. Check before you approve.
        </p>
      )}
      {quotes}
      {now === "draft" && item.missing !== null ? <p className="qn-warn">Your documents don’t say: {item.missing}</p> : null}
      {said}
      <div className="qn-keep">
        {same ? (
          <span className="qn-quiet">{review === null ? "The library will know this wording next time." : "Approving renews it in the library."}</span>
        ) : (
          <label>
            <input type="checkbox" checked={keep} onChange={(event) => setKeepIt(event.target.checked)} /> {known === undefined ? "Keep in the library" : "Change the library’s answer too"}
          </label>
        )}
        {keep ? (
          <span className="qn-quiet">
            {[(owner ?? known?.owner ?? one.owner).trim() === "" ? "No owner" : `Owner: ${owner ?? known?.owner ?? one.owner}`, `review by ${isDay(until) ? dayText(until) : "…"}`].join(" · ")}{" "}
            <button type="button" className="qn-link" aria-expanded={more} aria-label="Change the owner and review date" onClick={() => setMore(!more)}>
              Change
            </button>
          </span>
        ) : null}
      </div>
      {keep && more ? (
        <div className="qn-grid">
          <Field label="Who owns it">{(id) => <input id={id} className="wsp-field" maxLength={LONGEST.name} value={owner ?? known?.owner ?? one.owner} placeholder="Priya, Security" onChange={(event) => setOwner(event.target.value)} />}</Field>
          <Field label="Review by">{(id) => <input id={id} type="date" className="wsp-field" value={until} onChange={(event) => setReviewBy(event.target.value)} />}</Field>
          {item.quotes.length > 0 ? null : <Field label="Where it comes from">{(id) => <input id={id} className="wsp-field" maxLength={300} value={source ?? known?.source?.name ?? ""} placeholder="Asked Tom, 12 March" onChange={(event) => setSource(event.target.value)} />}</Field>}
        </div>
      ) : null}
      {withChoice && choice === null && !blank ? <p className="qn-quiet">The form has a Yes/No column, and this leaves it empty.</p> : null}
      <div className="qn-actions">
        <Button look="primary" disabled={blank || busy || (keep && !isDay(until))} onClick={approve}>
          {now === "match" && same ? (review === null ? "Same question, use it" : "Still right, use it") : "Approve"}
        </Button>
        {now === "match" ? (
          <Button disabled={busy} onClick={() => step("refuse", {}, () => (library.documents.length > 0 || library.answers.length > 1 ? onLook() : undefined))}>
            Not the same question
          </Button>
        ) : null}
        {(now === "gap" || (now === "draft" && item.by === "model")) && !touched ? (
          <Button look="quiet" disabled={busy || one.running || library.documents.length + library.answers.length === 0} onClick={() => step("again", {}, onLook)}>
            Look again
          </Button>
        ) : null}
        {now === "draft" ? (
          <Button look="quiet" disabled={busy} onClick={() => step("write", { choice: null, answer: "", by: "user" })}>
            Discard draft
          </Button>
        ) : null}
        <Button look="quiet" onClick={onNext}>
          Skip
        </Button>
        <Twice disabled={busy} sure="Take it off the form" onSure={() => step("dropItem", {}, onGone)}>
          Not a question
        </Twice>
        <small className="qn-keys">Ctrl or ⌘ and Enter approves</small>
      </div>
    </section>
  );
}
/** What else the form says about this question. */
function Also({ item }: { item: Item }) {
  if (item.also.length === 0) return null;
  return (
    <dl className="qn-also">
      {item.also.map((one, at) => (
        <div key={at}>
          <dt>{one.name}</dt>
          <dd>{one.text}</dd>
        </div>
      ))}
    </dl>
  );
}
/** What stands around a quote in its own paragraph, cut between words. */
const lead = (text: string): string => {
  const line = text.split(/\n\s*\n/).at(-1)!.replace(/\s+/g, " ").trimStart();
  return line.length < 80 ? line : `…${line.slice(-80).replace(/^\S*/, "")}`;
};
const tail = (text: string): string => {
  const line = text.split(/\n\s*\n/)[0]!.replace(/\s+/g, " ").trimEnd();
  return line.length < 80 ? line : `${line.slice(0, 80).replace(/\S*$/, "")}…`;
};
