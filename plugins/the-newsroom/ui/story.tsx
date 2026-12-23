/** What is on paper so far: the draft with its red pencil marks, the facts and where they come from, and the pitch. */
import type { ReactNode } from "react";
import { DESK, type Fact, locate, nameOf, owed, type Story } from "./rules";

/** The newest thing the desks have made: the pitch, or the draft with the words that were sent back marked, and the facts under it. */
export function Paper({ story }: { story: Story }) {
  const { draft, pitch, facts } = story;
  return (
    <>
      {draft !== null ? (
        <article className="nr-paper" aria-label={story.place === "done" ? "The story" : "The draft"}>
          {story.place === "done" ? null : <p className="nr-kicker">Draft</p>}
          <h3 className="nr-headline">
            <Marked text={draft.headline} story={story} />
          </h3>
          {draft.body.split("\n\n").map((part, index) => (
            <p key={index}>
              <Marked text={part} story={story} />
            </p>
          ))}
        </article>
      ) : pitch !== null ? (
        <article className="nr-paper" aria-label="The pitch">
          <p className="nr-kicker">Pitch</p>
          <h3 className="nr-headline">{pitch.headline}</h3>
          <p>{pitch.angle}</p>
          <ul>
            {pitch.questions.map((one) => (
              <li key={one}>{one}</li>
            ))}
          </ul>
        </article>
      ) : (
        <div className="nr-blank">
          <p>The pitch will appear here.</p>
        </div>
      )}
      {facts.length === 0 ? null : (
        <section className="nr-facts" aria-label="Facts">
          <h3>The facts</h3>
          <ul>
            {facts.map((fact) => (
              <li key={fact.id} data-check={fact.check === null ? "none" : fact.check.holds ? "holds" : "open"}>
                <Tick fact={fact} />
                <div>
                  <p>{fact.text}</p>
                  <p className="nr-source">
                    <Source source={fact.source} />
                  </p>
                  {fact.check === null || fact.check.holds ? null : <p className="nr-doubt">Not confirmed. {fact.check.note}</p>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** `text` with the words a desk still has to answer for underlined. */
function Marked({ text, story }: { text: string; story: Story }): ReactNode {
  // A change to the facts reaches the draft only when it is written again, so the mark stays until the words go.
  const quote = [...story.returns].reverse().find((one) => one.quote !== "" && (owed(story).includes(one) || story.place === "write") && locate(text, one.quote) !== null)?.quote;
  const place = quote === undefined ? null : locate(text, quote);
  if (place === null) return text;
  return (
    <>
      {text.slice(0, place[0])}
      <mark className="nr-mark">{text.slice(...place)}</mark>
      {text.slice(place[1])}
    </>
  );
}

function Tick({ fact }: { fact: Fact }) {
  const said = fact.check === null ? "Not checked yet" : fact.check.holds ? `Checked by ${DESK.check.who}` : "Not confirmed";
  return (
    <svg className="nr-tick" width="16" height="16" viewBox="0 0 16 16" role="img" aria-label={said}>
      <title>{said}</title>
      {fact.check === null ? <circle cx="8" cy="8" r="5.5" /> : fact.check.holds ? <path d="M3 8.5l3.2 3.5L13 4.5" /> : <path d="M8 3v6M8 12.4v.2" />}
    </svg>
  );
}

/** A source: a link when it is a web address, else its words. */
function Source({ source }: { source: string }) {
  if (!/^https?:\/\/\S+$/.test(source)) return source;
  return (
    <a href={source} target="_blank" rel="noreferrer noopener">
      {source.replace(/^https?:\/\/(www\.)?/, "")}
    </a>
  );
}

/** What a finished story still leaves open. */
export function Open({ story }: { story: Story }) {
  const doubts = story.facts.filter((one) => one.check?.holds === false);
  if (story.place !== "done" || story.open.length + doubts.length === 0) return null;
  return (
    <div className="nr-open">
      <h3>Before you use it</h3>
      <ul>
        {doubts.map((one) => (
          <li key={one.id}>
            <strong>Not confirmed:</strong> {one.text}
          </li>
        ))}
        {story.open.map((one) => (
          <li key={`${one.desk} ${one.text}`}>
            {one.text} <span>{nameOf(one.desk)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The finished story as text to paste. */
export const asText = (story: Story) => (story.draft === null ? "" : `${story.draft.headline}\n\n${story.draft.body}\n`);
