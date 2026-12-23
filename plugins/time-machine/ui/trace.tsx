/** One failure and what the user had said before it: the way back, where it led, and the choice of something else. */
import { useEffect, useRef, useState } from "react";
import { Button } from "./shared/parts";
import { type Failure, type History, type Lead, saidBefore, short, type Tie } from "./rules";
import { capital, contextOf, later, quoteOf, shortDate } from "./words";

const TIES: Readonly<Record<Tie, string>> = { linked: "Linked by you", answer: "You said this in the same task", message: "Your message that started the task" };
type Names = (id: string | undefined) => string | undefined;

/** The latest failure, and the one press that goes back to what led there. */
export function Prompt({ failure, lead, onFollow }: { failure: Failure; lead: Lead | undefined; onFollow: () => void }) {
  return (
    <div className="tm-prompt">
      <p>
        <strong>{failure.title} failed</strong>
        <span>
          {shortDate(failure.at)}
          {failure.why === undefined ? "" : `. ${short(failure.why, 120)}`}
        </span>
      </p>
      <Button look="primary" onClick={onFollow}>
        {lead === undefined ? "Find what led to it" : "Follow it back"}
      </Button>
    </div>
  );
}

export function Trace({
  history,
  failure,
  lead,
  arrived,
  choosing,
  nameOf,
  onChoosing,
  onPick,
  onUnlink,
  onFailure,
  onClose,
}: {
  history: History;
  failure: Failure;
  lead: Lead | undefined;
  /** The handle is there. Until then the card holds its place. */
  arrived: boolean;
  choosing: boolean;
  nameOf: Names;
  onChoosing: (on: boolean) => void;
  onPick: (said: string) => void;
  onUnlink: () => void;
  onFailure: () => void;
  onClose: () => void;
}) {
  const card = useRef<HTMLElement>(null);
  // The button that was pressed is gone, so the keyboard goes on from here.
  useEffect(() => card.current?.focus({ preventScroll: true }), [failure.key]);
  return (
    <section ref={card} tabIndex={-1} className="tm-trace" aria-label={`What came before: ${failure.title} failed`} data-arrived={arrived || undefined}>
      {lead === undefined ? (
        <p className="tm-trace-none">
          <strong>{failure.title} failed.</strong> Nothing you said is tied to it on record.
        </p>
      ) : (
        <>
          <blockquote>{quoteOf(lead.said)}</blockquote>
          <p className="tm-trace-context">
            {contextOf(lead.said, nameOf(lead.said.who))} <span className="tm-when">{shortDate(lead.said.at)}</span>
          </p>
          <button type="button" className="tm-trace-after" onClick={onFailure}>
            <span>{capital(later(lead.said.at, failure.at))}</span>
            <strong>{failure.title} failed</strong>
            {failure.why === undefined ? null : <em>{short(failure.why, 160)}</em>}
          </button>
        </>
      )}
      <div className="tm-trace-foot">
        {lead === undefined ? null : <span>{TIES[lead.tie]}</span>}
        <Button look="quiet" aria-expanded={choosing} onClick={() => onChoosing(!choosing)}>
          {lead === undefined ? "Choose what led to it" : "Choose something else"}
        </Button>
        {lead?.tie === "linked" ? (
          <Button look="quiet" onClick={onUnlink}>
            Remove link
          </Button>
        ) : null}
        <Button look="quiet" onClick={onClose}>
          Close
        </Button>
      </div>
      {choosing ? <Choices history={history} failure={failure} chosen={lead?.said.key} nameOf={nameOf} onPick={onPick} /> : null}
    </section>
  );
}

const PAGE = 8;
function Choices({ history, failure, chosen, nameOf, onPick }: { history: History; failure: Failure; chosen: string | undefined; nameOf: Names; onPick: (said: string) => void }) {
  const [shown, setShown] = useState(PAGE);
  const all = saidBefore(history, failure).filter((one) => one.key !== chosen);
  if (all.length === 0) return <p className="tm-quiet">There is nothing {chosen === undefined ? "" : "else "}you said before it.</p>;
  return (
    <div className="tm-choices">
      <h4>What led to it? You said, before it failed:</h4>
      <ul>
        {all.slice(0, shown).map((one) => (
          <li key={one.key}>
            <button type="button" onClick={() => onPick(one.key)}>
              <span className="tm-when">{shortDate(one.at)}</span>
              <span>
                {quoteOf(one)}
                <small>{contextOf(one, nameOf(one.who))}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {all.length <= shown ? null : (
        <Button look="quiet" onClick={() => setShown(shown + PAGE * 2)}>
          Show older
        </Button>
      )}
    </div>
  );
}
