/** The pages being checked and what they say now, the form that adds one, and the two settings. */
import { type FormEvent, useId, useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { HOUR, LONGEST, MOST, type Page, sameRival, type Watch } from "./rules";
import { focusOn, type Held, useKept } from "./api";
import { inLine, stampOf } from "./times";

/** What is typed in the form, kept above it: the first page moves the form elsewhere on the screen. */
export function useTyped() {
  const [url, setUrl] = useKept("rival-watch.url");
  const [rival, setRival] = useKept("rival-watch.rival");
  return { url: url ?? "", setUrl, rival: rival ?? "", setRival };
}
type Typed = ReturnType<typeof useTyped>;

/** The field for a competitor's page. `first`: the one thing to do on the first screen. */
export function AddPage({ held, typed, first }: { held: Held; typed: Typed; first?: boolean }) {
  const { url, setUrl, rival, setRival } = typed;
  const [address, name] = [useId(), useId()];
  const busy = held.busy === "add";
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!(await held.add(url, rival))) return focusOn(".rw-add input");
    setUrl(undefined);
    setRival(undefined);
    focusOn("#rw-pages");
  };
  return (
    <form className="rw-add" data-first={first} noValidate onSubmit={(event) => void submit(event)}>
      <span>
        <label htmlFor={address}>Competitor's page</label>
        <input id={address} className="wsp-field" readOnly={busy} inputMode="url" autoComplete="off" spellCheck={false} placeholder="https:// address of their pricing page" value={url} onChange={(event) => setUrl(event.target.value)} />
      </span>
      <span>
        <label htmlFor={name}>Name</label>
        <input id={name} className="wsp-field" readOnly={busy} autoComplete="off" maxLength={LONGEST.rival} placeholder="Optional" value={rival} onChange={(event) => setRival(event.target.value)} />
      </span>
      <Button type="submit" look={first ? "primary" : undefined} aria-disabled={busy}>
        {busy ? "Reading the page…" : "Add page"}
      </Button>
    </form>
  );
}

function PageEntry({ page, held }: { page: Page; held: Held }) {
  const { trouble } = page;
  const [sure, setSure] = useState(false);
  return (
    <li className="rw-page">
      <span className="rw-page-words">
        <strong>{page.rival}</strong>
        <a href={page.url} target="_blank" rel="noreferrer noopener">
          {page.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
        </a>
        <small>Read {inLine(stampOf(page.readAt))}</small>
        {page.facts.length === 0 ? null : <span className="rw-facts">Says now: {page.facts.join(" · ")}</span>}
      </span>
      {sure ? null : (
        <Button look="quiet" aria-label={`Stop checking ${page.rival}, ${page.url}`} onClick={() => setSure(true)}>
          Stop
        </Button>
      )}
      {sure ? (
        <p className="rw-trouble">
          <span>Stop checking this page? Its changes stay in the log. Added again, it starts from what it says that day.</span>
          <Button look="danger" onClick={async () => (await held.stop(page.id)) && focusOn("#rw-pages", ".rw-add input")}>
            Stop checking
          </Button>
          <Button autoFocus onClick={() => (setSure(false), focusOn("#rw-pages"))}>
            Keep
          </Button>
        </p>
      ) : null}
      {trouble === null ? null : (
        <p className="rw-trouble">
          <span>
            {trouble.said} {trouble.kind === "failed" ? "It will be tried again." : "Nothing is logged until you confirm."}
          </span>
          {trouble.kind === "failed" ? null : (
            <Button disabled={held.busy !== undefined} onClick={async () => (await held.accept(page.id)) && focusOn(".rw-entry[data-open] > button", "#rw-pages")}>
              {trouble.kind === "gone" ? "Yes, log it as it is now" : "Yes, compare with that page"}
            </Button>
          )}
        </p>
      )}
    </li>
  );
}

/** Competitors in the log without a page left, and how many changes each has. */
function withoutPage(watch: Watch): { rival: string; changes: number }[] {
  const found: { rival: string; changes: number }[] = [];
  for (const { rival } of watch.changes) {
    if (watch.pages.some((page) => sameRival(page.rival, rival))) continue;
    const known = found.find((one) => sameRival(one.rival, rival));
    if (known === undefined) found.push({ rival, changes: 1 });
    else known.changes += 1;
  }
  return found;
}

/** The history of a competitor no longer checked. Deleting it can't be undone, so it takes a second press. */
function Unwatched({ rival, changes, held }: { rival: string; changes: number; held: Held }) {
  const [sure, setSure] = useState(false);
  return sure ? (
    <p className="rw-quiet">
      Delete {changes === 1 ? "1 change" : `${changes} changes`} by {rival} for good?
      <Button look="danger" onClick={async () => (await held.act({ do: "forget", rival })) && focusOn("#rw-pages", ".rw-add input")}>
        Delete
      </Button>
      <Button autoFocus onClick={() => (setSure(false), focusOn("#rw-pages"))}>
        Keep
      </Button>
    </p>
  ) : (
    <p className="rw-quiet">
      {rival} is no longer checked. Its history is kept.
      <Button look="quiet" onClick={() => setSure(true)}>
        Delete its history
      </Button>
    </p>
  );
}

export function Pages({ held, typed }: { held: Held; typed: Typed }) {
  const { watch } = held;
  const about = useId();
  const [draft, setDraft] = useState<string>();
  const save = async () => {
    if (draft === undefined) return;
    if (draft.trim() === watch.about || (await held.act({ do: "settings", about: draft }))) setDraft(undefined);
  };
  return (
    <section className="rw-section rw-watched" aria-labelledby="rw-pages">
      <h3 id="rw-pages" tabIndex={-1}>Pages</h3>
      {watch.pages.length === 0 ? null : (
        <ul className="rw-pages">
          {watch.pages.map((page) => (
            <PageEntry key={page.id} page={page} held={held} />
          ))}
        </ul>
      )}
      <div className="rw-manage">
        {watch.pages.length < MOST.pages ? <AddPage held={held} typed={typed} /> : <p className="rw-quiet">That is all {MOST.pages}. Stop one to add another.</p>}
        <div className="rw-settings">
          <label className="rw-switch">
            <input type="checkbox" checked={!watch.paused} onChange={(event) => void held.act({ do: "settings", paused: !event.target.checked, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })} />
            <span>
              Check every morning after {HOUR}:00
              <small>Workstation has to be running. A morning it missed is caught up when it is back.</small>
            </span>
          </label>
          <label htmlFor={about}>
            What you sell
            <small>Used to word the suggested requests.</small>
          </label>
          <input
            id={about}
            className="wsp-field"
            maxLength={LONGEST.about}
            placeholder="Bookkeeping for small shops"
            value={draft ?? watch.about}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => void save()}
            onKeyDown={(event) => event.key === "Enter" && void save()}
          />
        </div>
      </div>
      {withoutPage(watch).map(({ rival, changes }) => (
        <Unwatched key={rival} rival={rival} changes={changes} held={held} />
      ))}
    </section>
  );
}
