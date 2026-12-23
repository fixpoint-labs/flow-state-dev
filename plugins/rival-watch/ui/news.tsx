/** One change, told large: what they did, before and now, and what to do about it. */
import { useEffect, useId, useRef, useState } from "react";
import { canHandOver, type Change, headlineOf, isNews, LONGEST, messageFor, pattern, plainRequest } from "./rules";
import { focusOn, type Held, type Teammate, useKept } from "./api";
import { Slips } from "./slips";
import { Button } from "./shared/parts";
import type { Links } from "./shared/page";
import { whenOf } from "./times";

const BUSY_FOR = 60_000;

export function News({ change, held, team, sample, openTeammate }: { change: Change; held: Held; team: readonly Teammate[]; sample: boolean; openTeammate: Links["openTeammate"] }) {
  const adds = pattern(held.watch.changes, change);
  const news = isNews(change);
  return (
    <article className="rw-news" aria-labelledby="rw-headline">
      <p className="rw-eyebrow">
        {change.rival}, found {whenOf(change.at)}
        {adds === undefined ? null : <span className="rw-adds">{adds}</span>}
        {news ? null : <span className="rw-adds">Small change</span>}
      </p>
      <h2 id="rw-headline" tabIndex={-1}>
        {headlineOf(change)}
      </h2>
      {change.reading === null ? <NotRead change={change} held={held} /> : <p className="rw-why">{change.reading.why}</p>}
      <Slips key={change.id} change={change} />
      {news ? <Answer key={`${change.id} answer`} change={change} held={held} team={team} sample={sample} openTeammate={openTeammate} /> : null}
    </article>
  );
}

function NotRead({ change, held }: { change: Change; held: Held }) {
  const busy = held.busy === `again ${change.id}` || (change.tries === 0 && Date.now() - change.at < BUSY_FOR);
  return busy ? (
    <p className="rw-why" role="status">
      Working out what it means…
    </p>
  ) : (
    <p className="rw-why rw-unread">
      These are the page's own words. Nobody has worked out what they mean yet.
      <Button onClick={() => (focusOn("#rw-headline"), void held.again(change.id))}>Try again</Button>
    </p>
  );
}

function Answer({ change, held, team, sample, openTeammate }: { change: Change; held: Held; team: readonly Teammate[]; sample: boolean; openTeammate: Links["openTeammate"] }) {
  const { handover } = change;
  const field = useId();
  const suggested = change.reading?.response || plainRequest(change);
  // What was typed is kept until it is handed over; an untouched field follows the suggestion.
  const [typed, setTyped] = useKept(`rival-watch.request.${sample ? "sample." : ""}${change.id}`);
  const [to, setTo] = useState("");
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
  const chosen = team.find((one) => one.id === to) ?? team[0];
  if (handedOver) {
    const name = openTeammate === undefined || sample ? handover.name : (
      <button type="button" className="rw-link" onClick={() => openTeammate(handover.to)}>
        {handover.name}
      </button>
    );
    return (
      <section className="rw-do" aria-label="What to do" ref={said} tabIndex={-1}>
        <p className="rw-asked">
          <strong>You asked {name}:</strong> {handover.request}
        </p>
        {handover.state === "answered" ? (
          <Draft text={handover.answer} name={handover.name} />
        ) : (
          <p className="rw-working" role="status">
            {handover.name} is on it. You can close this.
          </p>
        )}
      </section>
    );
  }
  return (
    <section className="rw-do" aria-label="What to do">
      <label htmlFor={field}>What to do about it</label>
      <textarea id={field} className="rw-field" rows={3} maxLength={LONGEST.request} value={request} onChange={(event) => setTyped(event.target.value)} />
      <div className="rw-hand">
        {team.length > 1 ? (
          <select className="rw-field" aria-label="Who to hand it to" value={chosen?.id ?? ""} onChange={(event) => setTo(event.target.value)}>
            {team.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </select>
        ) : null}
        <Button
          look="primary"
          disabled={chosen === undefined || sending || request.trim() === ""}
          onClick={async () => {
            setSending(true);
            pressed.current = true;
            if (await held.handOver(change, chosen!, request)) setTyped(undefined);
            else pressed.current = false;
            setSending(false);
          }}
        >
          Hand it to {chosen?.name ?? "a teammate"}
        </Button>
      </div>
      {handover === null ? null : (
        <p className="rw-quiet">
          {handover.requestId === "" ? `It isn't certain that ${handover.name} got this. Look in ${handover.name}'s conversation before you hand it over again.` : `${handover.name} didn't finish this the last time. You can hand it over again.`}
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
  const [copied, setCopied] = useState<string>();
  const copy = async () => {
    try {
      // Missing on a page served over plain HTTP from another machine.
      await navigator.clipboard.writeText(text);
      setCopied("Copied");
    } catch {
      setCopied("Couldn't copy. Select the text instead.");
    }
  };
  return (
    <div className="rw-draft">
      <header>
        <strong>{name}'s draft</strong>
        <span role="status">{copied}</span>
        <Button onClick={() => void copy()}>Copy</Button>
      </header>
      <div className="rw-draft-text">{text}</div>
    </div>
  );
}
