/** The inbox: a place to put something down, what waits to be filed, and the filing itself. */
import { type FormEvent, useRef, useState } from "react";
import { Announce, Button, errorText, newId } from "@flow-state-dev/workstation/plugin-ui";
import { ago, useDraft, useFile, useHubPage } from "./api";
import { CaptureCard } from "./capture";
import { HOW_OFTEN, type HowOften, inShort, LONGEST, many } from "./rules";

function Write() {
  const { act, busy } = useHubPage();
  const [text, setText, clear] = useDraft("capture", "");
  const now = useRef(text);
  now.current = text;
  const keep = async (event?: FormEvent) => {
    event?.preventDefault();
    if (text.trim() === "" || busy) return;
    if (await act("keep", { id: newId("c"), text: text.trim(), by: "you" })) {
      // What was typed while it was being kept stays.
      const more = now.current.startsWith(text) ? now.current.slice(text.length) : now.current;
      setText(more);
      if (more === "") clear();
    }
  };
  return (
    <form className="kh-write" onSubmit={(event) => void keep(event)}>
      <textarea
        className="wsp-field"
        aria-label="Something to keep"
        placeholder="A thought, a decision, something to remember or to do"
        rows={3}
        maxLength={LONGEST.text}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void keep();
        }}
      />
      <Button type="submit" look="primary" disabled={busy || text.trim() === ""}>
        Keep
      </Button>
    </form>
  );
}

const OFTEN: Record<HowOften, string> = { off: "Only when I ask", hourly: "Every hour", daily: "Once a day" };

export function Inbox({ refresh }: { refresh: () => void }) {
  const { hub, act, busy, go, tell } = useHubPage();
  const file = useFile();
  const [starting, setStarting] = useState(false);
  const { waiting, waits, desk, notes } = hub;
  const real = waiting.filter((one) => !one.sample).length;
  const filing = hub.filing || starting;
  const start = async () => {
    setStarting(true);
    tell("");
    try {
      const refused = await file();
      if (refused !== undefined) tell(refused);
    } catch (error) {
      tell(errorText(error));
    } finally {
      refresh();
      setStarting(false);
    }
  };
  const { last } = desk;
  return (
    <>
      <Write />
      <section className="kh-filing" aria-label="Filing">
        <div>
          <strong>{waits === 0 ? "Nothing waits to be filed" : `${many(waits, "capture")} to file`}</strong>
          <p>
            {filing ? (
              "The Librarian reads them together and writes your notes. You can leave this page."
            ) : last === null ? (
              "The Librarian sorts what you kept into notes, with your team’s model."
            ) : (
              <>
                {last.trouble !== "" && last.captures === 0 ? null : `${inShort(last)} `}
                {last.trouble === "" ? null : <span className="kh-trouble">{last.trouble} </span>}
                <span className="kh-quiet">{ago(last.at)}</span>
              </>
            )}
          </p>
          {filing || last === null || last.notes.length === 0 ? null : (
            <p className="kh-links">
              {last.notes
                .filter((one) => notes.some((note) => note.id === one.id))
                .slice(0, 6)
                .map((one) => (
                  <button key={one.id} type="button" className="kh-link" onClick={() => go(one.id)}>
                    {one.title}
                  </button>
                ))}
            </p>
          )}
        </div>
        <Button look={real > 0 ? "primary" : undefined} disabled={filing || real + hub.heard === 0} onClick={() => void start()}>
          {filing ? "Filing" : "File now"}
        </Button>
        <label>
          File by itself
          <select className="wsp-field" value={desk.auto} disabled={busy} onChange={(event) => void act("edit", { do: "fileBy", auto: event.target.value })}>
            {HOW_OFTEN.map((often) => (
              <option key={often} value={often}>
                {OFTEN[often]}
              </option>
            ))}
          </select>
        </label>
      </section>
      <p className="kh-quiet kh-heard">
        {/* The space before the button is in the sentence: by itself, Chrome leaves it out once the sentence changes. */}
        {desk.listen ? `Listening to your conversations and tasks. ${hub.heard === 0 ? "" : `${many(hub.heard, "exchange")} to look at, within the hour or when you file. `}${desk.looked.seen === 0 ? "" : `Looked at ${desk.looked.seen.toLocaleString("en")} today and kept ${desk.looked.kept.toLocaleString("en")}.`}${hub.left === 0 ? " That is all for today. The rest waits until tomorrow." : hub.unheard ? " No model answered last time, so some are tried again." : ""} ` : "Listening is off. "}
        <button type="button" className="kh-link" onClick={() => go("more")}>
          Settings
        </button>
      </p>
      <Announce>{filing ? "Filing" : last === null ? "" : inShort(last)}</Announce>
      {waiting.length === 0 ? null : (
        <ul className="kh-captures" aria-label="Waiting to be filed">
          {waiting.map((one) => (
            <CaptureCard key={one.id} capture={one}>
              <Button look="quiet" disabled={busy || filing} onClick={() => void act("edit", { do: "setAside", id: one.id })}>
                Set aside
              </Button>
              <Button look="quiet" disabled={busy || filing} onClick={() => void act("edit", { do: "removeCapture", id: one.id })}>
                Delete
              </Button>
            </CaptureCard>
          ))}
        </ul>
      )}
      {waits > waiting.length ? <p className="kh-quiet">{many(waits - waiting.length, "older capture")} not shown.</p> : null}
    </>
  );
}

/** What isn't in any note, and why. */
export function Aside() {
  const { hub, act, busy } = useHubPage();
  if (hub.aside.length === 0) return <p className="kh-quiet">Nothing is set aside. What the Librarian finds not worth a note ends up here, with the reason.</p>;
  return (
    <ul className="kh-captures" aria-label="Set aside">
      {hub.aside.map((one) => (
        <CaptureCard key={one.id} capture={one} note={one.why === "" ? undefined : <em>{one.why}</em>}>
          <Button look="quiet" disabled={busy} onClick={() => void act("edit", { do: "putBack", id: one.id })}>
            Back to inbox
          </Button>
          <Button look="quiet" disabled={busy} onClick={() => void act("edit", { do: "removeCapture", id: one.id })}>
            Delete
          </Button>
        </CaptureCard>
      ))}
    </ul>
  );
}
