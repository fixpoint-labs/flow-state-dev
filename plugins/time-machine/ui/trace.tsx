/** One failure and what the user had said before it: the way back, where it led, and the choice of something else. */
import { useEffect, useRef, useState } from "react";
import { Button } from "./shared/parts";
import type { Names } from "./list";
import { type Failure, type History, type Lead, saidBefore, short, type Tie } from "./rules";
import { releaseScroll } from "./scroll";
import { capital, contextOf, later, quoteOf, when } from "./words";

const TIES: Readonly<Record<Tie, (of: string) => string>> = {
  linked: () => "Linked by you",
  answer: () => "Answered in this task before it failed",
  word: () => "Told to the teammate about this task before it failed",
  above: (of) => `Said in “${of}”, which this task was part of`,
  message: () => "Your message that started the task",
  aboveMessage: (of) => `Your message that started “${of}”, which this task was part of`,
};
export function Trace({
  history,
  failure,
  lead,
  causes,
  arrived,
  focus,
  choosing,
  nameOf,
  onChoosing,
  onView,
  onPick,
  onUnlink,
  onFailure,
  onClose,
}: {
  history: History;
  failure: Failure;
  lead: Lead | undefined;
  /** Everything said that is shown with this failure, `lead` included. */
  causes: readonly Lead[];
  /** The handle is there. Until then the card holds its place. */
  arrived: boolean;
  /** Opened by a press, so the keyboard comes along. Not when the handle was dragged here. */
  focus: boolean;
  choosing: boolean;
  nameOf: Names;
  onChoosing: (on: boolean) => void;
  /** Look at another of `causes`. */
  onView: (said: string) => void;
  onPick: (said: string) => void;
  onUnlink: () => void;
  onFailure: () => void;
  onClose: () => void;
}) {
  const card = useRef<HTMLElement>(null);
  // The button that was pressed is gone, so the keyboard goes on from here: after "Follow it back", and after a choice.
  const chosen = lead?.said.key;
  const others = causes.filter((one) => one.said.key !== chosen);
  useEffect(() => {
    if (focus) card.current?.focus({ preventScroll: true });
  }, [focus, failure.key, chosen]);
  useEffect(() => {
    if (!focus || !arrived) return;
    // Again on arrival: opening a day in a page takes the keyboard to the page.
    card.current?.focus({ preventScroll: true });
    releaseScroll();
    card.current?.scrollIntoView?.({ block: "nearest" });
  }, [focus, arrived]);
  return (
    <section ref={card} tabIndex={-1} className="tm-trace" aria-label={`What came before: ${failure.title}`} data-arrived={arrived || undefined}>
      {lead === undefined ? (
        <p className="tm-trace-none">
          <strong>Failed: {failure.title}.</strong> Nothing you said is tied to it on record.
        </p>
      ) : (
        <>
          <blockquote>{quoteOf(lead.said)}</blockquote>
          <p className="tm-trace-context">
            {contextOf(lead.said, nameOf)} <span className="tm-when">{when(lead.said.at)}</span>
          </p>
          <button type="button" className="tm-trace-after" onClick={onFailure}>
            <span>{capital(later(lead.said.at, failure.at))}</span>
            <strong>Failed: {failure.title}</strong>
            {failure.why === undefined ? null : <em>{short(failure.why, 160)}</em>}
          </button>
        </>
      )}
      {others.length === 0 ? null : (
        <div className="tm-causes">
          <p>Also said before it failed:</p>
          <ul>
            {others.map((one) => (
              <li key={one.said.key}>
                <button type="button" onClick={() => onView(one.said.key)}>
                  <span>{quoteOf(one.said)}</span>
                  <small>
                    {contextOf(one.said, nameOf)} · {when(one.said.at)}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="tm-trace-foot">
        {lead === undefined ? null : <span>{others.length === 0 ? TIES[lead.tie](lead.of ?? "") : `One of ${causes.length} things said before it failed`}</span>}
        {lead === undefined || others.length === 0 ? null : (
          <Button look="quiet" onClick={() => onPick(lead.said.key)}>
            This one led to it
          </Button>
        )}
        <Button look="quiet" aria-expanded={choosing} onClick={() => onChoosing(!choosing)}>
          {lead === undefined ? "Choose what led to it" : choosing ? "Keep this one" : "Choose something else"}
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
      <h4>Which of these led to it?</h4>
      <ul>
        {all.slice(0, shown).map((one) => (
          <li key={one.key}>
            <button type="button" onClick={() => onPick(one.key)}>
              <span className="tm-when">{when(one.at)}</span>
              <span>
                {quoteOf(one)}
                <small>{contextOf(one, nameOf)}</small>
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
