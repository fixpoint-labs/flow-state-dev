/** The plugin's screen, for its page and its sheet: three lists, and what opens from them. */
import { useEffect, useRef } from "react";
import { useAct, useHome } from "./api";
import type { Home } from "./shapes";
import { useDoing } from "./bits";
import { Documents } from "./documents";
import { Form } from "./form";
import { Forms } from "./forms";
import { LibraryPlace } from "./library";
import { Load } from "./load";
import { PlaceReply } from "./place-reply";
import { addressOf, type Go, type Place } from "./places";
import { Button, Loading, Problem, SampleNote } from "./shared/parts";
import "./questionnaires.css";
import { needsReview } from "./rules";

/** `onFull` offers the whole window, where there is less than that. */
export function Questionnaires({ place, go, onFull }: { place: Place; go: Go; onFull?: () => void }) {
  const home = useHome();
  const body = useRef<HTMLDivElement>(null);
  // A new place starts at its top, and the keyboard goes with it. The first one leaves both alone.
  const address = addressOf(place);
  const was = useRef(address);
  useEffect(() => {
    if (was.current === address) return;
    was.current = address;
    body.current?.focus({ preventScroll: true });
    body.current?.scrollIntoView?.({ block: "start" });
  }, [address]);
  return (
    <div ref={body} tabIndex={-1} className="qn-body">
      {home.failed === undefined ? null : <Problem onRetry={home.refresh}>{home.value === undefined ? "This didn’t load." : "This may be out of date."}</Problem>}
      {home.value === undefined ? home.failed === undefined ? <Loading /> : null : <Inside home={home.value} refresh={home.refresh} place={place} go={go} onFull={onFull} />}
    </div>
  );
}

function Inside({ home, refresh, place, go, onFull }: { home: Home; refresh: () => void; place: Place; go: Go; onFull?: () => void }) {
  const act = useAct();
  const { doing, run, said } = useDoing();
  const tab = place.at === "library" || place.at === "documents" ? place.at : place.at === "answer" || (place.at === "load" && place.into === "library") ? "library" : "forms";
  const review = home.library.answers.filter((one) => needsReview(one, home.today) !== null).length;
  const first = home.questionnaires.length === 0 && home.library.answers.length === 0 && home.library.documents.length === 0;
  return (
    <>
      {first && place.at === "forms" ? null : (
        <div className="qn-top">
          <nav aria-label="Questionnaires" className="qn-tabs">
            {(
              [
                ["forms", "Forms", 0],
                ["library", "Library", review],
                ["documents", "Documents", 0],
              ] as const
            ).map(([at, label, count]) => (
              <button key={at} type="button" aria-current={tab === at ? "page" : undefined} onClick={() => go({ at })}>
                {label}
                {count === 0 ? null : (
                  <span className="qn-need" title={`${count} due for review`}>
                    {count}
                  </span>
                )}
              </button>
            ))}
          </nav>
          {onFull === undefined ? null : (
            <Button look="quiet" className="qn-full" onClick={onFull}>
              Full window
            </Button>
          )}
        </div>
      )}
      {home.library.sample ? (
        <SampleNote busy={doing !== undefined} onRemove={() => void run("clear", async () => (await act("clearSample"), refresh(), go({ at: "forms" })))}>
          An invented company. Whatever you load or add first replaces it.
        </SampleNote>
      ) : null}
      {said}
      {place.at === "load" ? (
        <Load key={place.into} into={place.into} home={home} refresh={refresh} go={go} />
      ) : place.at === "form" ? (
        <Form key={place.id} id={place.id} start={place.item} home={home} refreshHome={refresh} go={go} />
      ) : place.at === "reply" ? (
        <PlaceReply home={home} go={go} />
      ) : place.at === "library" || place.at === "answer" ? (
        <LibraryPlace key={place.at === "answer" ? place.id : ""} home={home} refresh={refresh} go={go} start={place.at === "answer" ? place.id : undefined} />
      ) : place.at === "documents" ? (
        <Documents home={home} refresh={refresh} go={go} />
      ) : (
        <Forms home={home} refresh={refresh} go={go} first={first} />
      )}
    </>
  );
}
