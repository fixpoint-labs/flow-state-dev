/** The facts of a document: what needs a look, where the rest came from, and what the user can do about each. */
import { type ComponentType, type FormEvent, Fragment, type ReactNode, type RefObject, useMemo, useRef, useState } from "react";
import { Announce, Button, Loading, Problem, Screen, errorText } from "@flow-state-dev/workstation/plugin-ui";
import { type Document, type Facts, useEditions, useFacts, useNames } from "./api";
import { cameIn, type Fact, inShort, type Kind, type Passage, placed, toReview, withSources } from "./facts";
import { useMarks } from "./marks";
import { clip, diff, linkTo, LONGEST, modelName, readable, siteOf, type Source } from "./text";
import "./fact-stamp.css";

const MARKS: Readonly<Record<Kind, string>> = { backed: "M3 8.5l3.2 3.2L13 4.8", disputed: "M4 4l8 8M12 4l-8 8", none: "M5.2 5.6a2.8 2.8 0 1 1 4 2.6c-.8.4-1.2.9-1.2 1.8M8 12.6v.2" };
const Mark = ({ kind }: { kind: Kind }) => (
  <svg viewBox="0 0 16 16" aria-hidden="true" data-kind={kind}>
    <path d={MARKS[kind]} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const keyOfSource = ({ how, title, at }: Source): string => `${how} ${at || title}`;

export interface PanelProps {
  readonly document: Document;
  /** The newest version's text. */
  readonly content: string;
  /** Where that version is drawn, when it is on screen. */
  readonly drawn?: RefObject<HTMLElement | null>;
  /** Write a request to Maker for the user to send. */
  readonly ask?: (text: string) => void;
  /** Brings this list on screen, when something else may stand in its place. */
  readonly show?: () => void;
  /** Workstation's card for an item of a tab, which opens a fact beside the tab. Without it, a fact opens in the list. */
  readonly Item?: ComponentType<{ sheet: string; item: string; children: ReactNode }>;
  /** Over the facts, in place of their name. */
  readonly title?: ReactNode;
}

export function Panel({ document, content, drawn, ask, show, Item, title }: PanelProps) {
  const facts = useFacts(document, content);
  const { sheet, busy, left } = facts;
  const here = useMemo(() => placed(sheet.facts, content).map((one) => one.fact), [sheet.facts, content]);
  const [open, setOpen] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  /** The sources whose facts are listed. */
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());

  const settled = here.filter((fact) => !toReview(fact));
  const review = [...here.filter((fact) => toReview(fact) && fact.kind === "disputed"), ...here.filter((fact) => toReview(fact) && fact.kind === "none")];
  const groups = new Map<string, { name: string; how: Source["how"] | undefined; facts: Fact[] }>();
  for (const fact of settled) {
    const from = fact.kind === "backed" ? fact.passage!.source : undefined;
    const key = from === undefined ? "kept" : keyOfSource(from);
    if (!groups.has(key)) groups.set(key, { name: from === undefined ? "Kept by you" : siteOf(from), how: from?.how, facts: [] });
    groups.get(key)!.facts.push(fact);
  }

  const reveal = useMarks(drawn, content, here, open, (id) => {
    const fact = here.find((one) => one.id === id);
    if (fact !== undefined && !toReview(fact)) setShown((now) => new Set([...now, fact.kind === "backed" ? keyOfSource(fact.passage!.source) : "kept"]));
    show?.();
    setOpen(id);
    setTimeout(() => {
      root.current?.querySelector(`[data-fact="${id}"]`)?.scrollIntoView({ block: "nearest" });
    });
  });
  const attempt = async (work: () => Promise<unknown>) => {
    setProblem(undefined);
    setSaving(true);
    try {
      await work();
      return true;
    } catch (error) {
      setProblem(errorText(error));
      return false;
    } finally {
      setSaving(false);
    }
  };
  const row = (fact: Fact) => Item !== undefined ? (
    <li key={fact.id} className="fs-card" data-kind={lookOf(fact)}>
      <Item sheet={FACT_SHEET} item={itemOf(document.id, fact.id)}>
        <Line fact={fact} />
      </Item>
    </li>
  ) : (
    <Row
      key={fact.id}
      fact={fact}
      document={document}
      open={open === fact.id}
      saving={saving}
      onToggle={() => {
        setOpen(open === fact.id ? undefined : fact.id);
        if (open !== fact.id) reveal(fact.id);
      }}
      onCorrect={() => void attempt(() => facts.correct([fact]))}
      onKeep={(note) => void attempt(() => facts.keep(fact, note))}
      onAsk={ask}
    />
  );
  const wrong = review.filter((fact) => fact.wording !== null);
  const counts = inShort(here);

  return (
    <Screen accent="rose" className="fs-root fs-panel" ref={root}>
      <header>
        {title ?? <h3>Facts</h3>}
        {facts.loading ? null : (
          <p className="fs-quiet" data-busy={busy || undefined}>
            {busy ? `Checking ${left === 1 ? "1 sentence" : `${left} sentences`}` : counts || (facts.nothing || facts.asks || facts.trouble !== undefined ? "Not checked yet" : "Nothing here can be right or wrong")}
          </p>
        )}
      </header>
      <Announce>{busy || facts.loading ? "" : counts}</Announce>
      {facts.offline ? <Problem onRetry={facts.refresh}>This may be out of date.</Problem> : null}
      {facts.loading ? <Loading label="Loading the facts" /> : null}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {facts.trouble === undefined || busy ? null : <Problem onRetry={() => void facts.check()}>{facts.trouble}</Problem>}
      {!facts.asks || busy || facts.nothing ? null : (
        <div className="wsp-note">
          <span>This document has {left} sentences. Checking them takes a few minutes.</span>
          <Button onClick={() => void facts.check()}>Check them</Button>
        </div>
      )}
      {!facts.nothing ? null : <p className="fs-quiet">There is nothing to check this against: no file or page was read for it, and nothing was said about it. Add what it should agree with.</p>}

      {review.length === 0 ? null : <ul aria-label="Facts to look at">{review.map(row)}</ul>}
      {wrong.length < 2 ? null : (
        <Button disabled={saving || busy} onClick={() => void attempt(() => facts.correct(wrong))}>
          Correct all {wrong.length}
        </Button>
      )}
      {groups.size === 0 ? null : (
        <section className="fs-groups" aria-label="Where the facts came from">
          <h4>Where they came from</h4>
          {[...groups].map(([key, group]) => (
            <Fragment key={key}>
              <button
                type="button"
                className="fs-group"
                aria-expanded={shown.has(key)}
                onClick={() => setShown((now) => (now.has(key) ? new Set([...now].filter((one) => one !== key)) : new Set([...now, key])))}
              >
                <span>{group.name}</span>
                <span className="fs-quiet">{group.facts.length === 1 ? "1 fact" : `${group.facts.length} facts`}</span>
              </button>
              {shown.has(key) ? <ul>{group.facts.map(row)}</ul> : null}
            </Fragment>
          ))}
        </section>
      )}

      {sheet.added.length === 0 ? null : (
        <ul className="fs-added" aria-label="Sources you added">
          {sheet.added.map((one) => (
            <li key={one.id}>
              <span>{one.name}</span>
              <Button look="quiet" disabled={busy || saving} aria-label={`Remove ${one.name}`} onClick={() => void attempt(() => facts.removeSource(one.id))}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      {facts.loading ? null : adding ? (
        <AddSource onClose={() => setAdding(false)} onAdd={(name, text) => attempt(() => facts.addSource(name, text))} saving={saving} />
      ) : (
        <div className="fs-acts">
          <Button look={facts.nothing ? "primary" : undefined} onClick={() => setAdding(true)}>
            Add a source
          </Button>
          {here.length === 0 ? null : (
            // A sentence not checked yet would be missing from the list of what isn't confirmed.
            <Button
              disabled={busy || left > 0}
              onClick={() =>
                void attempt(async () => {
                  await navigator.clipboard.writeText(withSources(content, here));
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2_000);
                })
              }
            >
              {copied ? "Copied" : "Copy with sources"}
            </Button>
          )}
        </div>
      )}
      {here.length === 0 || sheet.judge === null ? null : <p className="fs-quiet fs-small">{sheet.judge.same ? `${modelName(sheet.judge.model)} decides, and it may have written this too. For a second opinion, choose another model for “Small helper jobs” in Settings.` : `${modelName(sheet.judge.model)} decides, which didn’t write this.`}</p>}
    </Screen>
  );
}

/** What a source says, and where. */
function Quote({ words, source }: Passage) {
  const link = linkTo(source, words);
  return (
    <figure>
      <blockquote>{words}</blockquote>
      <figcaption>
        {link === undefined ? (
          siteOf(source)
        ) : (
          <a href={link} target="_blank" rel="noreferrer noopener">
            {source.title}, {siteOf(source)}
          </a>
        )}
      </figcaption>
    </figure>
  );
}

/** The sheet of one fact, and what names a fact there. */
const FACT_SHEET = "fact-stamp/fact";
const itemOf = (document: string, fact: string): string => `${document}/${fact}`;
export const lookOf = ({ kept, kind }: Fact): string => (kept === null ? kind : "kept");

/** A fact in a list: how it stands, its words, and what is wrong when something is. */
export function Line({ fact }: { fact: Fact }) {
  const { kind, passage } = fact;
  return (
    <span className="fs-line">
      <Mark kind={kind} />
      <span>
        <span className="fs-says">{readable(fact.says).words}</span>
        {!toReview(fact) ? null : <span className="fs-quiet">{kind === "none" ? "No source" : `${passage!.source.how === "you" ? "You said" : `${siteOf(passage!.source)} says`} otherwise`}</span>}
      </span>
    </span>
  );
}

interface RowProps {
  readonly fact: Fact;
  readonly document: Document;
  readonly open: boolean;
  readonly saving: boolean;
  readonly onToggle: () => void;
  readonly onCorrect: () => void;
  readonly onKeep: (note: string | null) => void;
  readonly onAsk?: (text: string) => void;
}
function Row({ fact, open, ...rest }: RowProps) {
  return (
    <li className="fs-fact" data-fact={fact.id} data-kind={lookOf(fact)} data-open={open || undefined}>
      <button type="button" aria-expanded={open} onClick={rest.onToggle}>
        <Line fact={fact} />
      </button>
      {open ? <Details fact={fact} {...rest} /> : null}
    </li>
  );
}

/** Why a fact stands as it does, and what the user can do about it. */
export function Details({ fact, document, saving, onCorrect, onKeep, onAsk }: Omit<RowProps, "open" | "onToggle">) {
  const words = readable(fact.says).words;
  const { kind, kept, passage, other, wording, why } = fact;
  const names = useNames();
  const editions = useEditions(document, true);
  const came = useMemo(() => (editions === undefined ? undefined : cameIn(editions, fact.says)), [editions, fact.says]);
  const [note, setNote] = useState<string>();
  return (
    <div className="fs-details">
      {kind === "none" ? <p>{passage === null ? "Nothing that was read or said for this document speaks about it. That doesn’t mean it is wrong." : `The closest there is doesn’t settle it. ${why}`}</p> : <p>{why}</p>}
      {passage === null ? null : <Quote {...passage} />}
      {other === null ? null : (
        <>
          <p>{other.source.how === "you" ? "You said what the document says:" : "Another source agrees with the document:"}</p>
          <Quote {...other} />
        </>
      )}
      {came === undefined ? null : (
        <p className="fs-quiet">
          {came.edition.n === document.versions[0]!.n ? "In the document from the start" : `New in version ${came.edition.n}`}, by {names(came.edition.by)}.{came.before === undefined ? "" : ` Before, it said “${clip(came.before, 160)}”`}
        </p>
      )}
      {kept === null ? null : (
        <p>
          You kept this{kept.note === "" ? "." : `: ${kept.note}`}
        </p>
      )}
      {!toReview(fact) || wording === null ? null : (
        <p className="fs-wording">
          {diff(words, readable(wording).words).map(({ words: part, kind: change }, i) => (
            <Fragment key={i}>
              {i === 0 ? "" : " "}
              {change === "same" ? part : change === "out" ? <del>{part}</del> : <ins>{part}</ins>}
            </Fragment>
          ))}
        </p>
      )}
      {kept !== null ? (
        <Button disabled={saving} onClick={() => onKeep(null)}>
          Look at it again
        </Button>
      ) : !toReview(fact) ? null : note === undefined ? (
        <div className="fs-acts">
          {wording === null ? null : (
            <Button look="primary" disabled={saving} onClick={onCorrect}>
              Correct it
            </Button>
          )}
          {onAsk === undefined || wording !== null ? null : (
            <Button
              onClick={() =>
                // It goes to Maker as the user's words, so a source is named in it and never quoted.
                onAsk(
                  kind === "none"
                    ? `“${words}” has no source. Look for one in the project’s files. If nothing supports it, take it out or leave a marked gap.`
                    : `“${words}” doesn’t agree with ${passage!.source.how === "you" ? "what I said" : siteOf(passage!.source)}. Read that and put it right.`,
                )
              }
            >
              Ask Maker
            </Button>
          )}
          <Button look={wording === null ? undefined : "quiet"} disabled={saving} onClick={() => setNote("")}>
            Keep as is
          </Button>
        </div>
      ) : (
        <form
          className="fs-form"
          onSubmit={(event) => {
            event.preventDefault();
            onKeep(note.trim());
          }}
          onKeyDown={(event) => event.key === "Escape" && (event.stopPropagation(), setNote(undefined))}
        >
          <input className="wsp-field" aria-label="What it rests on" placeholder="What it rests on, if you like" autoFocus maxLength={LONGEST.why} value={note} onChange={(event) => setNote(event.target.value)} />
          <div className="fs-acts">
            <Button type="submit" look="primary" disabled={saving}>
              Keep it
            </Button>
            <Button look="quiet" onClick={() => setNote(undefined)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** Notes, a contract or numbers the document should agree with, pasted or from a file. */
function AddSource({ onAdd, onClose, saving }: { onAdd: (name: string, text: string) => Promise<boolean>; onClose: () => void; saving: boolean }) {
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  const file = useRef<HTMLInputElement>(null);
  const take = async (picked: File | undefined) => {
    if (picked === undefined) return;
    const read = await picked.text();
    if (read.includes("\0") || read.includes("\ufffd")) return setProblem(`${picked.name} isn’t a text file. Copy its text and paste it instead.`);
    setProblem(undefined);
    setText(read);
    setName(picked.name);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (await onAdd(name, text)) onClose();
  };
  return (
    <form className="fs-form" aria-label="Add a source" onSubmit={(event) => void submit(event)} onKeyDown={(event) => event.key === "Escape" && (event.stopPropagation(), onClose())}>
      <input className="wsp-field" aria-label="What it is" placeholder="What it is, such as Call notes" autoFocus maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
      <textarea className="wsp-field" aria-label="Its text" rows={6} placeholder="Paste the notes, contract or numbers the document should agree with." value={text} onChange={(event) => setText(event.target.value)} />
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <input
        ref={file}
        type="file"
        hidden
        aria-label="Source file"
        accept=".txt,.md,.markdown,.csv,.tsv,.json,.vtt,.srt,.log,text/*"
        onChange={(event) => {
          void take(event.target.files?.[0]);
          event.target.value = ""; // So the same file can be picked again.
        }}
      />
      <div className="fs-acts">
        <Button type="submit" look="primary" disabled={saving || text.trim() === ""}>
          Add it
        </Button>
        <Button onClick={() => file.current?.click()}>Open a text file</Button>
        <Button look="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
