/** The pages being watched, the form that adds one, and the two settings. */
import { type FormEvent, useId, useState } from "react";
import { HOUR, LONGEST, MOST, type Page, sameRival } from "./rules";
import { type Held, useKept } from "./api";
import { lanesOf } from "./history";
import { Button } from "./shared/parts";
import { inLine, stampOf } from "./times";

/** What is typed in the form, kept above it: the first page moves the form elsewhere on the screen. */
export function useTyped() {
  const [url, setUrl] = useKept("rival-watch.url");
  const [rival, setRival] = useKept("rival-watch.rival");
  return { url, setUrl, rival, setRival };
}
type Typed = ReturnType<typeof useTyped>;

/** The field for a rival's page. `first`: the one thing to do on the first screen. */
export function AddPage({ held, typed, first }: { held: Held; typed: Typed; first?: boolean }) {
  const { url, setUrl, rival, setRival } = typed;
  const [address, name] = [useId(), useId()];
  const busy = held.busy === "add";
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !(await held.add(url, rival))) return;
    setUrl("");
    setRival("");
  };
  return (
    <form className="rw-add" onSubmit={(event) => void submit(event)}>
      <span>
        <label htmlFor={address}>A rival's page</label>
        <input id={address} className="rw-field" inputMode="url" autoComplete="off" spellCheck={false} placeholder="Paste the address of their pricing page" value={url} onChange={(event) => setUrl(event.target.value)} />
      </span>
      <span>
        <label htmlFor={name}>Their name</label>
        <input id={name} className="rw-field" autoComplete="off" maxLength={LONGEST.rival} placeholder="Optional" value={rival} onChange={(event) => setRival(event.target.value)} />
      </span>
      <Button type="submit" look={first ? "primary" : undefined} disabled={busy || url.trim() === ""}>
        {busy ? "Reading the page…" : "Watch this page"}
      </Button>
    </form>
  );
}

function PageEntry({ page, held }: { page: Page; held: Held }) {
  const { trouble } = page;
  return (
    <li className="rw-page">
      <span className="rw-page-words">
        <strong>{page.rival}</strong>
        <a href={page.url} target="_blank" rel="noreferrer noopener">
          {page.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
        </a>
        <small>Read {inLine(stampOf(page.readAt))}</small>
      </span>
      <Button look="quiet" aria-label={`Stop watching ${page.rival}, ${page.url}`} onClick={() => void held.stop(page.id)}>
        Stop
      </Button>
      {trouble === null ? null : (
        <p className="rw-trouble">
          <span>
            {trouble.said} {trouble.kind === "failed" ? "It will be tried again." : "Nothing is counted as news until you say so."}
          </span>
          {trouble.kind === "gone" ? (
            <Button disabled={held.busy !== undefined} onClick={() => void held.accept(page.id)}>
              They did cut it
            </Button>
          ) : null}
        </p>
      )}
    </li>
  );
}

export function Pages({ held, typed }: { held: Held; typed: Typed }) {
  const { watch } = held;
  const about = useId();
  const [draft, setDraft] = useState<string>();
  const old = lanesOf(watch).filter((lane) => !lane.watched);
  const save = async () => {
    if (draft === undefined) return;
    if (draft.trim() === watch.about || (await held.act({ do: "settings", about: draft }))) setDraft(undefined);
  };
  return (
    <section className="rw-section" aria-labelledby="rw-pages">
      <h3 id="rw-pages">Pages you watch</h3>
      {watch.pages.length === 0 ? null : (
        <ul className="rw-pages">
          {watch.pages.map((page) => (
            <PageEntry key={page.id} page={page} held={held} />
          ))}
        </ul>
      )}
      {watch.pages.length < MOST.pages ? <AddPage held={held} typed={typed} /> : <p className="rw-quiet">That is all {MOST.pages}. Stop one to watch another.</p>}
      <div className="rw-settings">
        <label className="rw-switch">
          <input type="checkbox" checked={!watch.paused} onChange={(event) => void held.act({ do: "settings", paused: !event.target.checked, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })} />
          <span>
            Check every morning after {HOUR}:00
            <small>Teammates has to be running. A morning it missed is caught up when it is back.</small>
          </span>
        </label>
        <label htmlFor={about}>
          What you sell
          <small>So suggestions fit you.</small>
        </label>
        <input
          id={about}
          className="rw-field"
          maxLength={LONGEST.about}
          placeholder="Bookkeeping for small shops"
          value={draft ?? watch.about}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => void save()}
          onKeyDown={(event) => event.key === "Enter" && void save()}
        />
      </div>
      {old.map((lane) => (
        <p key={lane.rival} className="rw-quiet">
          You no longer watch {lane.rival}. Its history is still here.
          <Button look="quiet" onClick={() => void held.act({ do: "forget", rival: watch.changes.find((one) => sameRival(one.rival, lane.rival))!.rival })}>
            Delete {lane.rival}'s history
          </Button>
        </p>
      ))}
    </section>
  );
}
