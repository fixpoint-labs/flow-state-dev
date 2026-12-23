/** Focus Group's screen (`teammates.sheets`): a sample to press, then the user's own six. */
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { errorText, messageTeammate, type Links, usePageClient, useStartAtTop } from "./shared/page";
import { Announce, Button, Loading, Problem } from "./shared/parts";
import { type Held, type Model, useKept, useModels, useSampleGroup, useStoredGroup } from "./api";
import { type Look, Portrait } from "./faces";
import { nameOf, PEOPLE } from "./people";
import { type Answer, type Ask, dayOf, deal, type Group, type Kind, LONGEST, modelName, type Person, settledSince, type Show, since, stillAnswering, thinking } from "./rules";
import { day, sampleShow } from "./sample";
import { lastWord, Proof, Stage, useHeard, useOpening } from "./stage";
import "./focus-group.css";

const today = () => day(Date.now());

export default function GroupSheet({ openTeammate }: Links) {
  const held = useStoredGroup();
  const models = useModels();
  const top = useStartAtTop();
  return (
    <div className="fg-root" ref={top}>
      {held.failed === undefined ? null : <Problem onRetry={held.refresh}>{held.loaded ? "This may be out of date. Teammates isn't answering." : "The group didn't load."}</Problem>}
      {!held.loaded ? held.failed === undefined ? <Loading label="Loading the group" /> : null : held.group.product === "" ? <Start held={held} models={models} /> : <Own held={held} models={models} openTeammate={openTeammate} />}
    </div>
  );
}

// --- Before there is a group -------------------------------------------------------------------

function Start({ held, models }: { held: ReturnType<typeof useStoredGroup>; models: readonly Model[] | undefined }) {
  const { group, play } = useSampleGroup();
  const [hidden, setHidden] = useKept("focus-group.sample", "shown");
  const [product, setProduct] = useKept("focus-group.product", "");
  const [busy, setBusy] = useState(false);
  const played = group.shows.length === 4;
  const heard = useHeard(group);
  const over = played && heard.done;
  const usable = models?.filter((one) => one.available).map((one) => one.id) ?? [];
  const shown = hidden === "shown";
  const start = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    if (await held.start(product.trim(), deal(usable, PEOPLE.length))) setProduct("");
    setBusy(false);
  };
  return (
    <>
      <header className="fg-intro">
        <h2>Six customers who remember what they asked for</h2>
        <p>They’re invented. Show them each release and hear what they think, and what they’re still waiting for.</p>
      </header>
      {shown ? (
        <>
          <p className="fg-sample">
            <span>
              <strong>Sample.</strong> An invoicing app. We wrote the lines.
            </span>
            <Button look="quiet" onClick={() => setHidden("hidden")}>
              Hide sample
            </Button>
          </p>
          <Room group={group} heard={heard} sample>
            {played ? null : (
              <div className="fg-play">
                <p>
                  <strong>Today’s release:</strong> {sampleShow(Date.now()).text}
                </p>
                <Button look="primary" onClick={play}>
                  Show them today’s release
                </Button>
              </div>
            )}
          </Room>
        </>
      ) : null}
      <form className="fg-card fg-start" onSubmit={(event) => void start(event)} aria-busy={busy}>
        <label htmlFor="fg-product">{over ? "Now yours. What do you make?" : "What do you make?"}</label>
        <div className="fg-line">
          <input id="fg-product" className="fg-field" placeholder="An app that…" maxLength={LONGEST.product} value={product} disabled={busy} onChange={(event) => setProduct(event.target.value)} />
          <Button type="submit" look={!shown || over ? "primary" : undefined} disabled={busy || product.trim() === "" || usable.length === 0}>
            {busy ? "Inviting them" : "Invite my six"}
          </Button>
        </div>
        <p className="fg-hint" role={busy ? "status" : undefined}>
          {models !== undefined && usable.length === 0
            ? "No model is ready to answer. Add a key in Settings first."
            : busy
              ? "Finding six people who would use it. This takes a few seconds."
              : "One line is enough. Each of the six gets a job and a reason to use it."}
        </p>
        {shown ? null : (
          <Button look="quiet" onClick={() => setHidden("shown")}>
            Show me the sample
          </Button>
        )}
      </form>
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
    </>
  );
}

// --- The user's own group ----------------------------------------------------------------------

function Own({ held, models, openTeammate }: { held: ReturnType<typeof useStoredGroup>; models: readonly Model[] | undefined } & Links) {
  const { group } = held;
  const heard = useHeard(group);
  const latest = group.shows[group.shows.length - 1];
  const [writing, setWriting] = useState(false);
  const head = useRef<HTMLElement>(null);
  // A new group, or something new for them to read: back to the top.
  useEffect(() => {
    head.current?.scrollIntoView?.({ block: "start" });
    if (document.activeElement === null || document.activeElement === document.body) head.current?.querySelector("h2")?.focus({ preventScroll: true });
  }, [latest?.id]);
  const opener = useRef<HTMLDivElement>(null);
  const reading = stillAnswering(group, Date.now());
  const using = [...new Set(group.people.map((one) => one.model))];
  const close = () => {
    setWriting(false);
    requestAnimationFrame(() => opener.current?.querySelector("button")?.focus({ preventScroll: true }));
  };
  return (
    <>
      <header ref={head} className="fg-top">
        <div>
          <h2 tabIndex={-1}>{latest === undefined ? "They’re ready. Show them something." : latest.name}</h2>
          <p>
            {latest === undefined ? group.product : `${latest.kind === "release" ? "Released" : "An idea from"} ${dayOf(latest.date, today())}`}
            {latest === undefined ? null : <TakeBack key={latest.id} held={held} show={latest} disabled={reading} />}
          </p>
          {latest === undefined ? null : (
            <details key={latest.id} className="fg-more">
              <summary>What they read</summary>
              <p className="fg-notes">{latest.text}</p>
            </details>
          )}
        </div>
        {latest === undefined || writing ? null : (
          <div ref={opener}>
            <Button look="primary" disabled={reading || !heard.done} onClick={() => setWriting(true)}>
              {reading ? "They’re reading" : "Show a release or idea"}
            </Button>
          </div>
        )}
      </header>
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      {writing || latest === undefined ? <ShowForm held={held} first={latest === undefined} onDone={close} onCancel={latest === undefined ? undefined : close} /> : null}
      <Room group={group} heard={heard} held={held} models={models} />
      <footer className="fg-foot">
        {using.length === 1 ? (
          <p>
            All six answer on {modelName(using[0]!)}. {(models?.filter((one) => one.available).length ?? 0) > 1 ? "Give them different ones below their words." : "Add models in Settings and they’ll differ more."}
          </p>
        ) : (
          <p>The six are invented. Let them argue with your plans, not decide them.</p>
        )}
        <Clear held={held} />
      </footer>
      {latest === undefined || reading ? null : <Moderator openTeammate={openTeammate} />}
    </>
  );
}

function ShowForm({ held, first, onDone, onCancel }: { held: Held; first: boolean; onDone: () => void; onCancel?: () => void }) {
  const [kept, setKind] = useKept("focus-group.kind", "release");
  const kind: Kind = kept === "idea" ? "idea" : "release";
  const [name, setName] = useKept("focus-group.name", "");
  const [text, setText] = useKept("focus-group.text", "");
  // The first has no date filled in: taking today's would leave them nothing to remember.
  const [date, setDate] = useState(() => (first ? "" : today()));
  const box = useRef<HTMLFormElement>(null);
  const id = useId();
  useEffect(() => {
    if (first) return;
    box.current?.querySelector<HTMLElement>("input[type=text]")?.focus({ preventScroll: true });
    box.current?.scrollIntoView?.({ block: "nearest" });
  }, [first]);
  const send = (event: FormEvent) => {
    event.preventDefault();
    const stored = held.showThem({ kind, name, text, date: kind === "idea" ? today() : date });
    if (stored === undefined) return;
    onDone();
    // What was typed is kept until it is safe with them.
    void stored.then((ok) => {
      if (!ok) return;
      for (const [key, sent] of [["focus-group.name", name], ["focus-group.text", text]] as const) if (localStorage.getItem(key) === sent) localStorage.removeItem(key);
    });
  };
  return (
    <form ref={box} className="fg-card fg-form" onSubmit={send}>
      {first ? (
        <p className="fg-tip">
          <strong>Start with an older release,</strong> dated when it came out. Then show them today’s, and see who remembers.
        </p>
      ) : null}
      <fieldset className="fg-kinds">
        <legend className="fg-hidden">What is it?</legend>
        {(
          [
            ["release", "A release", "They check it for what they asked for"],
            ["idea", "An idea", "A price, a page, a plan. Nobody holds it against you"],
          ] as const
        ).map(([value, title, says]) => (
          <label key={value} data-on={kind === value || undefined}>
            <input type="radio" name={`${id}kind`} checked={kind === value} onChange={() => setKind(value)} />
            <span>
              <strong>{title}</strong>
              <span>{says}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="fg-line">
        <label className="fg-named">
          Name
          <input type="text" className="fg-field" required maxLength={LONGEST.name} placeholder={kind === "release" ? "Spring release" : "New pricing"} value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        {kind === "idea" ? null : (
          <label className="fg-dated">
            When did it come out?
            <input type="date" className="fg-field" required max={today()} value={date} onChange={(event) => setDate(event.target.value)} />
          </label>
        )}
      </div>
      <label className="fg-named">
        What they read
        <textarea className="fg-field" required rows={5} maxLength={LONGEST.text} placeholder={kind === "release" ? "Paste the release notes" : "Paste the page, the price or the plan"} value={text} onChange={(event) => setText(event.target.value)} />
      </label>
      <div className="fg-line fg-end">
        {onCancel === undefined ? null : (
          <Button look="quiet" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" look="primary" disabled={name.trim() === "" || text.trim() === "" || (kind === "release" && date === "")}>
          Show it to them
        </Button>
      </div>
    </form>
  );
}

/** Takes the last thing shown back, after one more press. */
function TakeBack({ held, show, disabled }: { held: Held; show: Show; disabled: boolean }) {
  return (
    <Sure label={`Remove this ${show.kind}`} sure="Remove it and what they said" keep="Keep it" disabled={disabled} onSure={() => held.edit({ do: "takeBack", show: show.id })} />
  );
}
const Clear = ({ held }: { held: Held }) => <Sure label="Start over" sure="Send them home and forget everything" keep="Keep my six" onSure={() => held.edit({ do: "clear" })} />;

function Sure({ label, sure, keep, disabled, onSure }: { label: string; sure: string; keep: string; disabled?: boolean; onSure: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  return (
    <span ref={box} className="fg-sure" role={open ? "group" : undefined} aria-label={open ? label : undefined}>
      {open ? (
        <>
          <Button look="danger" onClick={() => (setOpen(false), onSure())}>
            {sure}
          </Button>
          <Button look="quiet" autoFocus onClick={() => (setOpen(false), requestAnimationFrame(() => box.current?.querySelector("button")?.focus()))}>
            {keep}
          </Button>
        </>
      ) : (
        <Button look="quiet" disabled={disabled} onClick={() => setOpen(true)}>
          {label}
        </Button>
      )}
    </span>
  );
}

// --- The six and their words -------------------------------------------------------------------

/** The table, whoever has the word, and what everyone said. */
function Room({ group, heard, held, models, sample = false, children }: { group: Group; heard: ReturnType<typeof useHeard>; held?: Held; models?: readonly Model[]; sample?: boolean; children?: ReactNode }) {
  const [picked, setPicked] = useState<{ who: string; show: string | undefined }>();
  const opening = useOpening(group);
  const latest = group.shows[group.shows.length - 1];
  // A pick holds until the next thing is shown.
  const pick = picked?.show === latest?.id ? picked?.who : undefined;
  const speaker = pick ?? (heard.done ? opening : (heard.speaker ?? opening));
  const person = group.people.find((one) => one.id === speaker)!;
  const answer = lastWord(group, speaker);
  const hears = answer?.state === "done" && heard.isHeard(speaker);
  const choose = (who: string) => {
    heard.skip();
    setPicked({ who, show: latest?.id });
  };
  const table = useRef<HTMLDivElement>(null);
  return (
    <>
      <div ref={table} className="fg-room">
      <Stage showing={latest?.id} group={group} speaker={speaker} isHeard={heard.isHeard} onPick={choose}>
        <Word key={`${latest?.id}/${speaker}/${hears}`} group={group} person={person} answer={answer} heard={hears} held={held} onHold={() => choose(speaker)} />
        <Announce>{hears ? `${nameOf(speaker)}: ${answer.said}` : ""}</Announce>
      </Stage>
      </div>
      {held === undefined ? null : <About key={speaker} group={group} person={person} held={held} models={models} talkable={hears} onHold={() => choose(speaker)} />}
      {children}
      {/* Before the sample is played there is one thing to press. */}
      {latest === undefined || (children !== undefined && children !== null) ? null : (
        <section className="fg-everyone" aria-label={sample ? "What everyone in the sample said" : "What everyone said"}>
          <h3>Everyone’s words</h3>
          <ul>
            {group.people.map((one) => {
              const said = lastWord(group, one.id);
              const ready = said?.state === "done" && heard.isHeard(one.id);
              return (
                <li key={one.id} data-loud={(ready && (said.grudge?.passed.length ?? 0) > 0) || undefined}>
                  <button type="button" aria-current={one.id === speaker || undefined} onClick={() => (choose(one.id), table.current?.scrollIntoView?.({ block: "nearest" }))}>
                    <span className="fg-small">
                      <Portrait who={one.id} look={ready ? feelingLook(one, said) : "reading"} />
                    </span>
                    <span className="fg-said">
                      <strong>{nameOf(one.id)}</strong> <span>{ready ? said.said : said?.state === "failed" || (said !== undefined && !thinking(said, Date.now()) && said.state === "thinking") ? "Didn’t answer." : "Reading it…"}</span>
                    </span>
                    {ready ? <Outcome answer={said} person={one} show={latest.id} /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
const feelingLook = (person: Person, answer: Answer): Look =>
  settledSince(person, answer) ? "easy" : (answer.grudge?.passed.length ?? 0) >= 2 ? "cross" : (answer.grudge?.passed.length ?? 0) === 1 && answer.feeling !== "against" ? "unsure" : (({ keen: "glad", fine: "easy", unsure: "unsure", against: "sour" }) as const)[answer.feeling];

function Outcome({ answer, person, show }: { answer: Answer; person: Person; show: string }) {
  if (answer.settled !== null) return <span className="fg-tag" data-tone="good">Got {answer.settled.topic}</span>;
  if (person.left === show) return <span className="fg-tag" data-tone="bad">Walked out</span>;
  if (answer.grudge !== null && answer.grudge.passed.length > 0)
    return settledSince(person, answer) ? <span className="fg-tag" data-tone="good">Settled: {answer.grudge.topic}</span> : <span className="fg-tag" data-tone="bad">Waiting: {answer.grudge.topic}</span>;
  if (answer.asked !== null) return <span className="fg-tag">Asks: {answer.asked.topic}</span>;
  return null;
}

/** What the speaker says, and what it rests on. */
function Word({ group, person, answer, heard, held, onHold }: { group: Group; person: Person; answer: Answer | undefined; heard: boolean; held?: Held; onHold: () => void }) {
  const name = nameOf(person.id);
  const latest = group.shows[group.shows.length - 1];
  const temper = PEOPLE.find((one) => one.id === person.id)!.temper;
  if (answer === undefined)
    return (
      <Speech name={name} job={person.job}>
        <p className="fg-quiet">{temper}. {name} {person.uses}.</p>
      </Speech>
    );
  if (!heard) {
    const stuck = answer.state === "failed" || (answer.state === "thinking" && !thinking(answer, Date.now()));
    return (
      <Speech name={name} job={person.job}>
        {stuck ? (
          <div className="fg-quiet" role="alert">
            <p>
              {name} didn’t answer. {answer.model === "" ? "" : `${modelName(answer.model)} may not be available.`}
            </p>
            {held === undefined || latest === undefined ? null : <Button onClick={() => held.tryAgain(latest.id, person.id)}>Try again</Button>}
          </div>
        ) : (
          <p className="fg-dots" role="status" aria-label={`${name} is reading`}>
            <i />
            <i />
            <i />
          </p>
        )}
      </Speech>
    );
  }
  const loud = answer.grudge !== null && answer.grudge.passed.length > 0;
  const undo = held?.undo?.edit.do === "unsettle" && held.undo.edit.who === person.id ? held.undo : undefined;
  return (
    <Speech name={name} job={person.job} left={person.left !== null && person.left === latest?.id}>
      <blockquote>{answer.said}</blockquote>
      {loud ? (
        <Proof ask={answer.grudge!} today={today()} settled={settledSince(person, answer)}>
          {held === undefined || settledSince(person, answer) ? null : <Settle held={held} person={person} ask={person.waiting!} onHold={onHold} />}
        </Proof>
      ) : answer.settled !== null ? (
        <p className="fg-slip" data-tone="good">
          <span className="fg-slip-words">
            <strong>Got {answer.settled.topic}</strong>
            <span>“{answer.settled.proof}”</span>
          </span>
        </p>
      ) : null}
      {answer.asked !== null && person.waiting !== null ? (
        <p className="fg-now">
          Now waiting for: <strong>{answer.asked.want}</strong>
          {held === undefined ? null : <Settle held={held} person={person} ask={person.waiting} onHold={onHold} />}
        </p>
      ) : null}
      {held === undefined || undo === undefined ? null : (
        <p className="fg-now" role="status">
          {undo.said} <Takeover onClick={held.takeBack}>Undo</Takeover>
        </p>
      )}
    </Speech>
  );
}

/** A button that stands in for the one just pressed, and takes the keyboard on from it. */
function Takeover({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (document.activeElement === null || document.activeElement === document.body) box.current?.querySelector("button")?.focus({ preventScroll: true });
  }, []);
  return (
    <span ref={box}>
      <Button onClick={onClick}>{children}</Button>
    </span>
  );
}

const Speech = ({ name, job, left = false, children }: { name: string; job: string; left?: boolean; children: ReactNode }) => (
  <>
    <p className="fg-who">
      <strong>{name}</strong> <span>{job}</span>
      {left ? <span className="fg-tag" data-tone="bad">Walked out</span> : null}
    </p>
    {children}
  </>
);

/** Settles it by hand. `onHold` keeps the word with this customer, so the way back stays in sight. */
function Settle({ held, person, ask, onHold }: { held: Held; person: Person; ask: Ask; onHold: () => void }) {
  const name = nameOf(person.id);
  const settle = (how: "fixed" | "have") => {
    onHold();
    held.edit(
      { do: "settle", who: person.id, how },
      { said: how === "fixed" ? `${name} takes your word for it.` : `Noted. Nobody will ask for it again.`, edit: { do: "unsettle", who: person.id, ask, left: person.left, fact: how === "have" ? ask.want : null } },
    );
  };
  return (
    <span className="fg-settle">
      <Takeover onClick={() => settle("fixed")}>We fixed it</Takeover>
      <Button onClick={() => settle("have")}>We already have it</Button>
    </span>
  );
}

/** One customer up close: talk back, what they remember, and who answers for them. */
function About({ group, person, held, models, talkable, onHold }: { group: Group; person: Person; held: Held; models: readonly Model[] | undefined; talkable: boolean; onHold: () => void }) {
  const name = nameOf(person.id);
  const latest = group.shows[group.shows.length - 1];
  const answer = lastWord(group, person.id);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const past = group.shows.slice(0, -1).flatMap((show) => show.answers.filter((one) => one.who === person.id && one.state === "done").map((one) => ({ show, answer: one })));
  const choices = models?.filter((one) => one.available) ?? [];
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (latest === undefined || message.trim() === "" || busy) return;
    setBusy(true);
    if (await held.talk(latest.id, person.id, message.trim())) setMessage("");
    setBusy(false);
    requestAnimationFrame(() => field.current?.focus({ preventScroll: true }));
  };
  if (latest === undefined) return null;
  return (
    <section className="fg-about" aria-label={`${name}, up close`}>
      {!talkable ? null : (
        <>
          {answer === undefined || (answer.talk.length === 0 && !busy) ? null : (
            <ol className="fg-talk" aria-live="polite">
              {answer.talk.map((one, i) => (
                <li key={i}>
                  <p data-you>{one.you}</p>
                  <p>
                    <strong>{name}:</strong> {one.said}
                  </p>
                </li>
              ))}
              {busy ? (
                <li>
                  <p data-you>{message}</p>
                  <p className="fg-dots" aria-label={`${name} is thinking`}>
                    <i />
                    <i />
                    <i />
                  </p>
                </li>
              ) : null}
            </ol>
          )}
          <form className="fg-line" onSubmit={(event) => void send(event)}>
            <input ref={field} className="fg-field" aria-label={`Talk back to ${name}`} placeholder={`Talk back to ${name}`} maxLength={LONGEST.talk} value={busy ? "" : message} disabled={busy} onFocus={onHold} onChange={(event) => setMessage(event.target.value)} />
            <Button type="submit" disabled={busy || message.trim() === ""}>
              Say it
            </Button>
          </form>
        </>
      )}
      <details className="fg-more">
        <summary>What {name} remembers</summary>
        <p>
          {person.job}. {name} {person.uses}.
        </p>
        {past.length === 0 ? (
          <p className="fg-hint">Nothing before this one.</p>
        ) : (
          <ul>
            {past.reverse().map(({ show, answer: one }) => (
              <li key={show.id}>
                <span className="fg-hint">
                  {dayOf(show.date, today())}, “{show.name}”{one.asked === null ? "" : `. Asked for ${one.asked.topic}`}
                </span>
                <span>“{one.said}”</span>
              </li>
            ))}
          </ul>
        )}
        {person.waiting === null ? null : (
          <p className="fg-hint">
            Waiting for: {person.waiting.want}. {since(person.waiting)}.
          </p>
        )}
        <label className="fg-model">
          Answers on
          {choices.length > 1 ? (
            <select className="fg-field" value={person.model} onChange={(event) => held.edit({ do: "model", who: person.id, model: event.target.value })}>
              {choices.some((one) => one.id === person.model) ? null : <option value={person.model}>{modelName(person.model)} (not available)</option>}
              {choices.map((one) => (
                <option key={one.id} value={one.id}>
                  {modelName(one.id)}
                </option>
              ))}
            </select>
          ) : (
            <strong>{modelName(person.model)}</strong>
          )}
        </label>
      </details>
    </section>
  );
}

const MODERATOR = "teammates.focus-group-moderator";
/** Asks Moderator what to do about it all. */
function Moderator({ openTeammate }: Links) {
  const client = usePageClient();
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ said?: string; failed?: string }>();
  const send = async () => {
    setBusy(true);
    setAnswer(undefined);
    try {
      const { flow, requestId } = await messageTeammate(client, MODERATOR, "What should we fix first, and who does it win back? Two sentences.");
      const done = await client.flow(flow).request(requestId).result({ pollMs: 500 });
      if (done.status === "completed" && typeof done.output === "string" && done.output.trim() !== "") setAnswer({ said: done.output.trim().replaceAll("**", "") });
      else setAnswer({ failed: `Moderator couldn’t finish. ${done.error?.message ?? ""}` });
    } catch (error) {
      setAnswer({ failed: `Moderator didn’t get that. ${errorText(error)}` });
    }
    setBusy(false);
  };
  return (
    <section className="fg-card fg-moderator" aria-label="Moderator">
      <h3>Moderator</h3>
      {answer?.failed === undefined ? <p role="status">{answer?.said ?? "Sat behind the glass and heard it all."}</p> : <Problem>{answer.failed}</Problem>}
      <div className="fg-line">
        <Button disabled={busy} onClick={() => void send()}>
          {busy ? "Moderator is thinking" : answer === undefined ? "Ask what to fix first" : "Ask again"}
        </Button>
        {answer === undefined || openTeammate === undefined ? null : (
          <Button look="quiet" onClick={() => openTeammate(MODERATOR)}>
            Open conversation
          </Button>
        )}
      </div>
    </section>
  );
}

