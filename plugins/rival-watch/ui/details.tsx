/** One change in full: why it matters, the page before and now, and a request for a draft. */
import { useEffect, useId, useRef, useState } from "react";
import { canHandOver, type Change, isNews, LONGEST, messageFor, pattern } from "./rules";
import { focusOn, type Held, type Teammate, useCopy, useKept } from "./api";
import { Compare } from "./compare";
import { Button } from "./shared/parts";
import type { Links } from "./shared/page";

const BUSY_FOR = 60_000;

export function Details({ id, change, held, writer, sample, openTeammate }: { id: string; change: Change; held: Held; writer: Teammate | undefined; sample: boolean; openTeammate?: Links["openTeammate"] }) {
  const adds = pattern(held.watch.changes, change);
  return (
    <div className="rw-details" id={id}>
      {change.reading === null ? <NotRead change={change} held={held} /> : <p className="rw-why">{change.reading.why}</p>}
      <Compare change={change} />
      <p className="rw-quiet">
        {adds === undefined ? null : <span>{adds}.</span>}
        {change.reading === null ? null : <span>Summary, type and suggested request by AI. The text above is copied from the page.</span>}
      </p>
      {isNews(change) ? <Answer change={change} held={held} writer={writer} sample={sample} openTeammate={openTeammate} /> : null}
    </div>
  );
}

function NotRead({ change, held }: { change: Change; held: Held }) {
  const busy = held.busy === `again ${change.id}` || (change.tries === 0 && Date.now() - change.at < BUSY_FOR);
  return busy ? (
    <p className="rw-why" role="status">
      Writing the summary…
    </p>
  ) : (
    <p className="rw-why rw-unread">
      This change has no summary yet, so the title is the page's own text.
      <Button onClick={() => (focusOn(".rw-entry[data-open] > button"), void held.again(change.id))}>Try again</Button>
    </p>
  );
}

function Answer({ change, held, writer, sample, openTeammate }: { change: Change; held: Held; writer: Teammate | undefined; sample: boolean; openTeammate?: Links["openTeammate"] }) {
  const { handover } = change;
  const field = useId();
  const suggested = change.reading?.response ?? "";
  // What was typed is kept until it is handed over; an untouched field follows the suggestion.
  const [typed, setTyped] = useKept(`rival-watch.request.${sample ? "sample." : ""}${change.id}`);
  const [sending, setSending] = useState(false);
  const [now, setNow] = useState(Date.now);
  // An unconfirmed handover can be tried again once its time is up.
  useEffect(() => {
    if (handover?.state !== "sending") return;
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, [handover?.state]);

  // The button that was pressed goes with the form, so the keyboard moves to what takes its place.
  const said = useRef<HTMLElement>(null);
  const pressed = useRef(false);
  const handedOver = handover !== null && !canHandOver(change, now);
  useEffect(() => {
    if (!handedOver || !pressed.current) return;
    pressed.current = false;
    said.current?.focus();
  }, [handedOver]);

  const request = typed ?? handover?.request ?? suggested;
  if (handedOver) {
    const name = openTeammate === undefined || sample ? handover.name : (
      <button type="button" className="rw-link" onClick={() => openTeammate(handover.to)}>
        {handover.name}
      </button>
    );
    return (
      <section className="rw-do" aria-label="Response" ref={said} tabIndex={-1}>
        <p className="rw-asked">
          <strong>You asked {name}:</strong> {handover.request}
        </p>
        {handover.state === "answered" ? (
          <Draft text={handover.answer} name={handover.name} />
        ) : (
          <p className="rw-working" role="status">
            {handover.name} is writing the draft. You can close this.
          </p>
        )}
      </section>
    );
  }
  return (
    <section className="rw-do" aria-label="Response">
      <label htmlFor={field}>Request for Writer</label>
      <textarea
        id={field}
        aria-describedby={`${field}-from`}
        className="rw-field"
        rows={3}
        maxLength={LONGEST.request}
        placeholder={`Say what to write, and what ${change.rival} changed.`}
        value={request}
        onChange={(event) => setTyped(event.target.value)}
      />
      <p className="rw-quiet" id={`${field}-from`}>
        {suggested !== "" && request === suggested ? `Suggested from ${change.rival}'s page. It goes out as your own words, so read it first.` : "This goes out as your own words."}
      </p>
      <div className="rw-hand">
        <Button
          look="primary"
          disabled={writer === undefined || sending || request.trim() === ""}
          onClick={async () => {
            setSending(true);
            pressed.current = true;
            if (await held.handOver(change, writer!, request)) setTyped(undefined);
            else pressed.current = false;
            setSending(false);
          }}
        >
          Ask {writer?.name ?? "Writer"} for a draft
        </Button>
      </div>
      {handover === null ? null : (
        <p className="rw-quiet">
          {handover.requestId === "" ? `It isn't certain that ${handover.name} got this. Look in ${handover.name}'s conversation before you ask again.` : `${handover.name} didn't finish this the last time. You can ask again.`}
        </p>
      )}
      <details className="rw-whole">
        <summary>See the whole message</summary>
        <pre>{messageFor(change, request, held.watch.about)}</pre>
      </details>
    </section>
  );
}

/** A teammate's answer. Copying is the one thing everybody does with it. */
function Draft({ text, name }: { text: string; name: string }) {
  const [copied, copy] = useCopy();
  return (
    <div className="rw-draft">
      <header>
        <strong>{name}'s draft</strong>
        <span role="status">{copied}</span>
        <Button onClick={() => void copy(text)}>Copy</Button>
      </header>
      <div className="rw-draft-text">{text}</div>
    </div>
  );
}
