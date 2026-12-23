/** Releases: which themes the notes answer, with the line that says so, and a reply for every customer who waited. */
import { type FormEvent, useEffect, useRef, useState } from "react";
import { copy, dayWords, many, today, useLog, usePage, useReleases } from "./api";
import { Proof } from "./quote";
import type { FoundTheme, Letter, ReleasePage } from "./release-rules";
import { LONGEST, type Shown } from "./rules";
import { errorText, newId } from "./shared/page";
import { Button, Loading, Problem } from "./shared/parts";

/** Shown before the user asks for more. */
const PAGE = 20;

export function Releases() {
  const { shown, go } = useLog();
  if (shown.releases.length === 0 && shown.toTell === 0)
    return (
      <div className="fl-blank">
        <h2>See what a release answers</h2>
        <p>Paste its notes. Each open theme comes back as answered, only mentioned or left out, with the line that says so. Then you get a reply for every customer who waited.</p>
        <Button look="primary" onClick={() => go({ check: true })}>
          Check a release
        </Button>
      </div>
    );
  // What to mark comes before whom to tell.
  const marking = shown.releases.filter((one) => one.on !== null && one.toMark > 0);
  return (
    <>
      <header className="fl-review-head">
        <h2>Releases</h2>
        <Button look={shown.toTell === 0 ? "primary" : undefined} onClick={() => go({ check: true })}>
          Check a release
        </Button>
      </header>
      <Checked title="To mark as shipped" list={marking} />
      {shown.toTell > 0 ? <Letters /> : null}
      <Checked title="Checked releases" list={shown.releases.filter((one) => !marking.includes(one))} />
      {shown.toTell > 0 ? null : <p className="fl-none">{shown.themes.some((one) => one.state === "shipped") ? "Everyone who asked for something you shipped has been told." : "Mark what a release answers as shipped, and the customers to tell are listed here."}</p>}
    </>
  );
}
function Checked({ title, list }: { title: string; list: Shown["releases"] }) {
  const { go } = useLog();
  if (list.length === 0) return null;
  return (
    <section aria-label={title}>
      <h3 className="fl-heading">{title}</h3>
      <ul className="fl-lines">
        {list.map((one) => (
          <li key={one.id}>
            <span>
              <button type="button" className="fl-title" onClick={() => go({ release: one.id })}>
                {one.title}
              </button>
              <small>{one.on === null ? "Not out yet" : dayWords(one.on)}</small>
            </span>
            <span className="fl-num">
              Answers {one.answered} of {many(one.against, "theme")}
              {one.toMark === 0 ? null : <span className="fl-chip" data-tone="new">{one.on === null ? "Not out yet" : `${one.toMark} to mark as shipped`}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const NOTES = "feedback-log.notes";
export function CheckRelease() {
  const { shown, go } = useLog();
  const { check } = useReleases();
  const [notes, setNotes] = useState(() => localStorage.getItem(NOTES) ?? "");
  const [title, setTitle] = useState("");
  const [out, setOut] = useState(true);
  const [on, setOn] = useState(today);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const id = useRef(newId("release"));
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const open = shown.themes.filter((one) => one.state === "open" && one.requests > 0).length;
  const send = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(undefined);
    try {
      await check({ id: id.current, title, on: out ? on : null, notes });
      localStorage.removeItem(NOTES);
      if (here.current) go({ release: id.current });
    } catch (error) {
      setProblem(errorText(error));
      setBusy(false);
    }
  };
  return (
    <form className="fl-form fl-add" aria-busy={busy} onSubmit={(event) => void send(event)}>
      <header>
        <h2>Check a release</h2>
        <div className="fl-switch" role="group" aria-label="Is it out?">
          <button type="button" aria-pressed={out} disabled={busy} onClick={() => setOut(true)}>
            It’s out
          </button>
          <button type="button" aria-pressed={!out} disabled={busy} onClick={() => setOut(false)}>
            Not out yet
          </button>
        </div>
      </header>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <div className="fl-pair">
        <label>
          Name
          <input className="fl-field" required value={title} maxLength={80} placeholder="Version 4.2" autoFocus disabled={busy} onChange={(event) => setTitle(event.target.value)} />
        </label>
        {out ? (
          <label>
            Released on
            <input className="fl-field" type="date" required value={on} max={today()} disabled={busy} onChange={(event) => setOn(event.target.value)} />
          </label>
        ) : null}
      </div>
      <label>
        Release notes
        <textarea
          className="fl-field"
          rows={11}
          value={notes}
          maxLength={LONGEST.notes}
          disabled={busy}
          placeholder="Paste the notes as customers will read them."
          onChange={(event) => {
            setNotes(event.target.value);
            localStorage.setItem(NOTES, event.target.value);
          }}
        />
      </label>
      <div className="fl-send">
        <Button type="submit" look="primary" disabled={busy || open === 0 || notes.trim() === "" || title.trim() === ""}>
          {busy ? "Checking" : `Check against ${many(open, "open theme")}`}
        </Button>
        <small role="status">{busy ? "A model reads the notes. This takes a few seconds." : "Nothing is marked as shipped until you say so."}</small>
      </div>
    </form>
  );
}

export function ReleasePageView({ id, onGone }: { id: string; onGone: () => void }) {
  const { page, failed, refresh } = usePage<ReleasePage>("release", id);
  const { act, busy, go } = useLog();
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [all, setAll] = useState(false);
  if (page === undefined) return failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This release didn’t load.</Problem>;
  if (page === null) return <p className="fl-none">This release isn’t here any more.</p>;
  const { release, answered, mentioned, missing, toTell } = page;
  const open = answered.filter((one) => one.state === "open");
  const picked = open.filter((one) => !left.has(one.id));
  const line = (one: FoundTheme, box: boolean) => (
    <li key={one.id}>
      {box ? (
        <input
          type="checkbox"
          aria-label={`${one.title} is answered`}
          checked={one.state === "shipped" || !left.has(one.id)}
          disabled={one.state !== "open"}
          onChange={() => setLeft((now) => new Set(now.has(one.id) ? [...now].filter((each) => each !== one.id) : [...now, one.id]))}
        />
      ) : null}
      <div>
        <button type="button" className="fl-title" onClick={() => go({ theme: one.id })}>
          {one.title}
        </button>{" "}
        <small>{many(one.customers, "customer")}</small>
        {one.state === "shipped" ? (
          <span className="fl-chip" data-tone="done">
            Shipped
          </span>
        ) : null}
        {one.proof === "" ? null : <Proof proof={one.proof} under={one.under} />}
      </div>
    </li>
  );
  return (
    <article className="fl-page">
      <header className="fl-page-head">
        <div>
          <h2>{release.title}</h2>
          <p className="fl-facts">{release.on === null ? "Not out yet" : `Released ${dayWords(release.on)}`}</p>
        </div>
      </header>
      <section aria-label="Answers">
        <h3 className="fl-heading">{answered.length === 0 ? "Answers none of the open themes" : release.on === null ? "Would answer" : "Answers"}</h3>
        <ul className="fl-found">{answered.map((one) => line(one, true))}</ul>
        <div className="fl-send">
          {open.length === 0 ? null : (
            <Button look="primary" disabled={busy || picked.length === 0} onClick={() => void act({ do: "release", id, themes: picked.map((one) => one.id), on: release.on ?? today(), out: true }, `Marked ${many(picked.length, "theme")} as shipped.`)}>
              {release.on === null ? `It’s out: mark ${picked.length} as shipped` : `Mark ${picked.length} as shipped`}
            </Button>
          )}
          {toTell === 0 ? null : (
            <Button look={open.length === 0 ? "primary" : undefined} onClick={() => go({ tab: "releases" })}>
              Write to {many(toTell, "customer")}
            </Button>
          )}
        </div>
      </section>
      {mentioned.length === 0 ? null : (
        <section aria-label="Only mentioned">
          <h3 className="fl-heading">Mentioned, but not there yet</h3>
          <ul className="fl-found">{mentioned.map((one) => line(one, false))}</ul>
        </section>
      )}
      {missing.length === 0 ? null : (
        <section aria-label="Left out">
          <h3 className="fl-heading">Says nothing about</h3>
          <ul className="fl-found">{(all ? missing : missing.slice(0, 5)).map((one) => line(one, false))}</ul>
          {all || missing.length <= 5 ? null : (
            <Button look="quiet" onClick={() => setAll(true)}>
              Show all {missing.length}
            </Button>
          )}
        </section>
      )}
      <footer className="fl-manage">
        <Button look="quiet" disabled={busy} onClick={() => void act({ do: "removeRelease", id }, `Removed “${release.title}”. What you marked as shipped stays shipped.`).then((held) => held && onGone())}>
          Remove release
        </Button>
      </footer>
    </article>
  );
}

/** Everyone whose request shipped and who doesn't know. The user sends each reply. */
function Letters() {
  const { page, failed, refresh } = usePage<{ letters: readonly Letter[]; version: number }>("letters");
  const { draft } = useReleases();
  const [writing, setWriting] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [room, setRoom] = useState(PAGE);
  if (page == null) return failed === undefined ? <Loading /> : <Problem onRetry={refresh}>The list of customers to tell didn’t load.</Problem>;
  const { letters } = page;
  const blank = letters.filter((one) => one.reply === null).length;
  const write = async (customer?: string) => {
    setWriting(customer ?? "all");
    setProblem(undefined);
    try {
      await draft(customer);
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      refresh();
      setWriting(undefined);
    }
  };
  return (
    <section className="fl-letters" aria-label="Customers to tell">
      <header className="fl-review-head">
        <div>
          <h3 className="fl-heading">{many(letters.length, "customer")} to tell</h3>
          <p>What they asked for has shipped. You send the replies yourself.</p>
        </div>
        {blank === 0 ? null : (
          <Button look="primary" disabled={writing !== undefined} onClick={() => void write()}>
            {writing === "all" ? "Writing" : `Draft ${many(Math.min(blank, 12), "reply", "replies")}`}
          </Button>
        )}
      </header>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <ul>
        {letters.slice(0, room).map((one) => (
          <LetterCard key={one.id} letter={one} writing={writing} onWrite={() => void write(one.id)} />
        ))}
      </ul>
      {letters.length > room ? <Button onClick={() => setRoom(room + PAGE)}>Show more</Button> : null}
    </section>
  );
}
function LetterCard({ letter, writing, onWrite }: { letter: Letter; /** The customer whose reply is being written, or all. */ writing?: string; onWrite: () => void }) {
  const { act, go, notice } = useLog();
  // Leaving the box saves it, often by the press on a button below: that press waits for it, and isn't lost to it.
  const saved = useRef<Promise<unknown>>(undefined);
  const [text, setText] = useState(letter.reply ?? "");
  // The reply as last read: another window's or a model's new words replace it, never what is being typed.
  const [read, setRead] = useState(letter.reply);
  if (read !== letter.reply) {
    setRead(letter.reply);
    if (text === (read ?? "")) setText(letter.reply ?? "");
  }
  const themes = letter.about.map((one) => one.theme.id);
  return (
    <li className="fl-letter">
      <p>
        <button type="button" className="fl-title" onClick={() => go({ customer: letter.id })}>
          {letter.name}
        </button>{" "}
        <small>{letter.people.map((who) => [who.name === letter.name ? "" : who.name, who.email].filter(Boolean).join(", ")).filter(Boolean).join(" · ")}</small>
      </p>
      {letter.about.map((one) => (
        <div key={one.theme.id} className="fl-asked">
          <button type="button" className="fl-chip" onClick={() => go({ theme: one.theme.id })}>
            {one.theme.title}
          </button>
          <blockquote>{one.quote}</blockquote>
          {one.since === null ? null : (
            <p className="fl-flag">
              Said after it shipped: “{one.since}”
            </p>
          )}
        </div>
      ))}
      {letter.reply === null ? null : (
        <>
          {letter.changed ? <p className="fl-flag">What shipped for them has changed since this was written.</p> : null}
          <textarea className="fl-field" rows={8} maxLength={LONGEST.reply} aria-label={`Reply to ${letter.name}`} value={text} onChange={(event) => setText(event.target.value)} onBlur={() => {
              if (text !== letter.reply) saved.current = act({ do: "reply", customer: letter.id, text });
            }} />
        </>
      )}
      <div className="fl-group-acts">
        {letter.reply === null ? (
          <Button disabled={writing !== undefined} onClick={onWrite} aria-label={writing === letter.id ? undefined : `Draft a reply to ${letter.name}`}>
            {writing === letter.id ? "Writing" : "Draft reply"}
          </Button>
        ) : (
          <>
            {letter.people
              .filter((who) => who.email !== "")
              .slice(0, 3)
              .map((who, _, { length }) => (
                <a key={who.email} className="fl-btn" href={`mailto:${encodeURIComponent(who.email)}?body=${encodeURIComponent(text.replaceAll("\n", "\r\n"))}`}>
                  {length === 1 ? "Open in email" : `Email ${who.name || who.email}`}
                </a>
              ))}
            <Button onClick={() => void copy(text).then((held) => notice(held ? `Copied the reply to ${letter.name}.` : "The browser didn’t allow copying."))}>Copy reply</Button>
            <Button look="quiet" disabled={writing !== undefined} onClick={() => void Promise.resolve(saved.current).then(onWrite)}>
              {writing === letter.id ? "Writing" : "Draft again"}
            </Button>
          </>
        )}
        <Button look={letter.reply === null ? "quiet" : undefined} aria-label={`Mark ${letter.name} as told`} onClick={() => void Promise.resolve(saved.current).then(() => act({ do: "tell", themes, customer: letter.id, told: true }, `${letter.name} is marked as told.`))}>
          Mark as told
        </Button>
      </div>
    </li>
  );
}
