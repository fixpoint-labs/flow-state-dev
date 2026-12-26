/** What there is so far: the text with the words that are wrong marked, the facts and where they come from, and the plan. */
import { type ReactNode, useMemo, useState } from "react";
import { changes } from "./changes";
import { DESK, type Fact, flagged, KINDS, locate, nameOf, NO_SOURCE, type Story } from "./rules";

/** The newest thing the desks have made: the plan, or the text with the words that were sent back marked. */
export function Paper({ story }: { story: Story }) {
  const { draft, pitch, yours } = story;
  const [compare, setCompare] = useState(true);
  if (draft === null && pitch === null)
    return (
      <div className="nr-blank">
        <p>The plan will appear here, then the draft.</p>
      </div>
    );
  if (draft === null)
    return (
      <article className="nr-paper" aria-label="The plan">
        <p className="nr-kicker">Plan</p>
        <h3 className="nr-headline">{pitch!.headline}</h3>
        <p>{pitch!.angle}</p>
        <ul>
          {pitch!.questions.map((one) => (
            <li key={one}>{one}</li>
          ))}
        </ul>
      </article>
    );
  const changed = yours !== null && draft.by !== "you" && (yours.body !== draft.body || yours.headline !== draft.headline);
  const showing = changed && compare && flagged(story).length === 0;
  return (
    <article className="nr-paper" aria-label={story.place === "done" ? "The text" : "The draft"}>
      <div className="nr-paper-top">
        <p className="nr-kicker">{draft.by === "you" ? "Your draft" : `${KINDS[story.kind].name}${story.place === "done" ? "" : ", draft"}`}</p>
        {changed ? (
          <label>
            <input type="checkbox" checked={compare} onChange={() => setCompare(!compare)} /> Show changes to your draft
          </label>
        ) : null}
      </div>
      {draft.headline === "" ? null : <h3 className="nr-headline">{showing ? <Changed from={yours!.headline} to={draft.headline} /> : <Marked text={draft.headline} story={story} />}</h3>}
      {showing ? (
        <div className="nr-changes">
          <Changed from={yours!.body} to={draft.body} />
        </div>
      ) : (
        <Body text={draft.body} story={story} />
      )}
    </article>
  );
}

/** The text as it reads: paragraphs, lists and subheadings. */
function Body({ text, story }: { text: string; story: Story }) {
  const parts: { kind: "p" | "ul" | "h4"; lines: string[] }[] = [];
  let open = false;
  for (const line of text.split("\n")) {
    const kind = /^#+ /.test(line) ? "h4" : line.startsWith("- ") ? "ul" : "p";
    const last = parts.at(-1);
    if (line === "") open = false;
    else if (open && last?.kind === kind && kind !== "h4") last.lines.push(line);
    else {
      parts.push({ kind, lines: [line] });
      open = true;
    }
  }
  return parts.map(({ kind, lines }, index) =>
    kind === "h4" ? (
      <h4 key={index}>
        <Marked text={lines[0]!.replace(/^#+ /, "")} story={story} />
      </h4>
    ) : kind === "ul" ? (
      <ul key={index}>
        {lines.map((line, at) => (
          <li key={at}>
            <Marked text={line.slice(2)} story={story} />
          </li>
        ))}
      </ul>
    ) : (
      <p key={index}>
        <Marked text={lines.join("\n")} story={story} />
      </p>
    ),
  );
}

/** `text` with the words a desk still has to answer for underlined. */
function Marked({ text, story }: { text: string; story: Story }): ReactNode {
  const places = flagged(story)
    .flatMap((quote) => {
      const place = locate(text, quote);
      return place === null ? [] : [place];
    })
    .sort((a, b) => a[0] - b[0]);
  let at = 0;
  return (
    <>
      {places.map(([from, to]) => {
        if (from < at) return null; // It overlaps the one before.
        const plain = text.slice(at, from);
        at = to;
        return (
          <span key={from}>
            {plain}
            <mark className="nr-mark">{text.slice(from, to)}</mark>
          </span>
        );
      })}
      {text.slice(at)}
    </>
  );
}

/** `to` with what is new in it, and what is gone from `from`. */
function Changed({ from, to }: { from: string; to: string }) {
  const pieces = useMemo(() => changes(from, to), [from, to]);
  return pieces.map(({ kind, text }, index) => {
    if (kind === "same") return text;
    // The space behind the words isn't part of the change.
    const said = text.trimEnd();
    const Mark = kind === "gone" ? "del" : "ins";
    return (
      <span key={index}>
        <Mark>{said}</Mark>
        {text.slice(said.length)}
      </span>
    );
  });
}

/** Each fact, what the fact-checker says of it, and where it comes from. */
export function Facts({ story }: { story: Story }) {
  if (story.facts.length === 0) return null;
  return (
    <section className="nr-facts" aria-label="Facts">
      <h3>Facts and sources</h3>
      <ul>
        {story.facts.map((fact) => (
          <li key={fact.id} data-check={fact.check === null ? "none" : fact.check.holds ? "holds" : "open"}>
            <Tick fact={fact} />
            <div>
              <p>{fact.text}</p>
              <p className="nr-source">
                <Source source={fact.source} />
                {fact.check === null || fact.check.says === "" ? null : <q>{fact.check.says}</q>}
              </p>
              {fact.check === null || fact.check.holds ? null : <p className="nr-doubt">Not confirmed. {fact.check.note}</p>}
            </div>
          </li>
        ))}
      </ul>
    </section>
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

/** What a finished text still leaves open. */
export function Open({ story }: { story: Story }) {
  const doubts = story.facts.filter((one) => one.check?.holds === false);
  if (story.place !== "done" || story.open.length + doubts.length === 0) return null;
  return (
    <div className="nr-open">
      <h3>Before you use it</h3>
      <ul>
        {doubts.map((one) => (
          <li key={one.id}>
            <strong>{one.source === NO_SOURCE ? "No source found:" : "Not confirmed:"}</strong> {one.text}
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

/** The finished text to paste. An email's headline is its subject. */
export function asText({ draft, kind }: Story): string {
  if (draft === null) return "";
  return `${draft.headline === "" ? "" : `${kind === "email" ? "Subject: " : ""}${draft.headline}\n\n`}${draft.body}\n`;
}
/** The same with each fact and its source under it, for whoever has to approve it. */
export const withSources = (story: Story) =>
  story.facts.length === 0 ? asText(story) : `${asText(story)}\nSources\n${story.facts.map(({ text, source, check }) => `- ${text} (${source}${check?.says ? `: “${check.says}”` : ""})${check?.holds === false ? " NOT CONFIRMED" : ""}`).join("\n")}\n`;
