/** One questionnaire: its questions, the open one's answer, and giving it back. */
import { useEffect, useMemo, useRef, useState } from "react";
import { type Home, type One, useAct, useOne } from "./api";
import { Chips, dayText, Field, plural, Twice, useDoing, useWide } from "./bits";
import { Answer } from "./answer";
import { Bar } from "./forms";
import { GiveBack } from "./give-back";
import type { Go } from "./places";
import { isBlank, type Item, LONGEST, needsReview, type Questionnaire, type Standing, standing, tally } from "./rules";
import { Announce, Button, Loading, Problem } from "./shared/parts";
import { joined } from "./table";

type Shown = "all" | "check" | "gap" | "ready";
const WORDS: Record<Standing, string> = { todo: "Not looked up", gap: "No answer", match: "Same question?", draft: "Draft", ready: "Approved", changed: "Library changed" };
const inFilter = (now: Standing, shown: Shown): boolean => shown === "all" || (shown === "ready" ? now === "ready" : shown === "gap" ? now === "gap" || now === "todo" : now === "match" || now === "draft" || now === "changed");

export function Form({ id, start, home, refreshHome, go }: { id: string; start?: string; home: Home; refreshHome: () => void; go: Go }) {
  const { value, failed, refresh } = useOne(id);
  if (value === undefined) return failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This didn’t load.</Problem>;
  if (value.questionnaire === null)
    return (
      <>
        <p className="qn-quiet">That questionnaire was removed.</p>
        <div className="qn-actions">
          <Button onClick={() => go({ at: "forms" })}>See the others</Button>
        </div>
      </>
    );
  return (
    <>
      {failed === undefined ? null : <Problem onRetry={refresh}>This may be out of date.</Problem>}
      <Loaded
        one={value}
        it={value.questionnaire}
        start={start}
        home={home}
        go={go}
        refresh={() => {
          refresh();
          refreshHome();
        }}
      />
    </>
  );
}

function Loaded({ one, it, start, home, refresh, go }: { one: One; it: Questionnaire; start?: string; home: Home; refresh: () => void; go: Go }) {
  const act = useAct();
  const { doing, run, setProblem, said } = useDoing();
  const [shown, setShown] = useState<Shown>("all");
  const [chosen, setChosen] = useState<string | undefined>(start);
  const [panel, setPanel] = useState<"give" | "details">();
  /** The question the user was brought to, rather than pressed. */
  const [brought, setBrought] = useState<string>();
  const [heard, setHeard] = useState("");
  const area = useRef<HTMLDivElement>(null);
  const wide = useWide(area, 860);
  const library = useMemo(() => ({ answers: one.known }), [one.known]);
  const standings = useMemo(() => new Map(it.items.map((item) => [item.id, standing(item, library, one.today)])), [it.items, library, one.today]);
  const count = tally(it.items, library, one.today);
  const sent = it.sentAt !== null;
  const items = it.items.filter((item) => item.id === chosen || inFilter(standings.get(item.id)!, shown));
  const open = it.items.find((item) => item.id === chosen) ?? (wide ? items[0] : undefined);
  const failedLooks = it.items.filter((item) => item.failed && item.status === "todo").length;
  // Only what the user can see and that is still current: a yes to all is a yes to these.
  const matches = shown === "check" ? items.filter((item) => standings.get(item.id) === "match" && one.known.some((known) => known.id === item.from?.id && known.version === item.from.version && needsReview(known, one.today) === null)) : [];

  // Tell a screen reader when a look ends, which nobody pressed.
  const was = useRef(one.running);
  useEffect(() => {
    if (was.current && !one.running) setHeard(`Finished looking. ${count.ready} approved, ${count.check} to check, ${count.gaps} without an answer.`);
    was.current = one.running;
  }, [one.running, count.ready, count.check, count.gaps]);

  const look = () =>
    void run("look", async () => {
      // The look runs for as long as it takes on the server; the page only starts it, and hears a refusal.
      const going = act("look", { questionnaire: it.id });
      going.catch((error: unknown) => setProblem(error instanceof Error ? error.message : String(error))).finally(refresh);
      await Promise.race([going.catch(() => undefined), new Promise((done) => setTimeout(done, 600))]);
      refresh();
    });
  /** The next question that waits for the user, after `from`, then from the top. */
  const next = (from: string) => {
    const at = it.items.findIndex((item) => item.id === from);
    const order = [...it.items.slice(at + 1), ...it.items.slice(0, at)];
    const waits = order.find((item) => {
      const now = standings.get(item.id)!;
      return now !== "ready" && (shown === "all" || shown === "ready" || inFilter(now, shown));
    });
    setChosen(waits?.id);
    setBrought(waits?.id);
    if (waits === undefined) setHeard(shown === "all" ? "That was the last one." : "That was the last of these.");
  };
  const choose = (which: string) => setChosen(!wide && which === chosen ? undefined : which);

  const answer = open === undefined ? null : (
    <Answer key={open.id} follow={brought === open.id} item={open} one={one} it={it} library={home.library} now={standings.get(open.id)!} refresh={refresh} onNext={() => next(open.id)} go={go} onGone={() => setChosen(undefined)} onLook={look} />
  );
  return (
    <>
      <Announce>{heard}</Announce>
      <div className="qn-form-head">
        <div>
          <h2>{it.name}</h2>
          <p className="qn-quiet">
            {[it.customer, sent ? `sent ${dayText(it.sentAt!)}` : it.due === null ? "" : `due ${dayText(it.due)}`].filter(Boolean).join(" · ")}
            <button type="button" className="qn-link" aria-expanded={panel === "details"} onClick={() => setPanel(panel === "details" ? undefined : "details")}>
              Edit
            </button>
          </p>
        </div>
        <div className="qn-actions">
          {sent ? (
            <Button disabled={doing !== undefined} onClick={() => void run("unsend", async () => (await act("unsend", { questionnaire: it.id }), refresh()))}>
              Reopen
            </Button>
          ) : one.running ? (
            <Button disabled={doing === "stop"} onClick={() => void run("stop", async () => (await act("stop", { questionnaire: it.id }), refresh()))}>
              Stop looking
            </Button>
          ) : count.todo > 0 ? (
            <Button look={home.library.answers.length + home.library.documents.length === 0 ? undefined : "primary"} disabled={doing !== undefined} onClick={look}>
              {it.items.some((item) => item.by === "model" || item.status === "gap") ? "Look for the rest" : "Look for answers"}
            </Button>
          ) : null}
          <Button look={count.ready === count.total && !sent ? "primary" : undefined} aria-expanded={panel === "give"} onClick={() => setPanel(panel === "give" ? undefined : "give")}>
            {sent ? "Copy or download" : "Give it back"}
          </Button>
        </div>
      </div>
      {said}
      {panel === "details" ? <Details it={it} busy={doing !== undefined} onSave={(input) => void run("details", async () => (await act("details", { questionnaire: it.id, ...input }), refresh(), setPanel(undefined)))} onRemove={() => void run("remove", async () => (await act("removeQuestionnaire", { questionnaire: it.id }), refresh(), go({ at: "forms" })))} /> : null}
      {panel === "give" ? <GiveBack it={it} count={count} standings={standings} refresh={refresh} /> : null}
      <div className="qn-progress">
        <Bar ready={count.ready} total={count.total} />
        <span role="status">
          {one.running ? `Looking for answers. ${plural(count.todo, "question")} to go.` : sent ? `Sent with ${it.items.filter((item) => item.sent !== null).length} of ${plural(count.total, "answer")}.` : count.ready === count.total ? "Every answer is approved." : `${count.ready} of ${count.total} approved`}
        </span>
      </div>
      {failedLooks > 0 && !one.running ? <Problem onRetry={look}>{`The model didn’t answer for ${plural(failedLooks, "question")}.`}</Problem> : null}
      {count.todo === count.total && home.library.answers.length + home.library.documents.length === 0 ? (
        <p className="qn-empty">
          There’s nothing to answer from yet.{" "}
          <button type="button" className="qn-link" onClick={() => go({ at: "documents" })}>
            Add your documents
          </button>{" "}
          or{" "}
          <button type="button" className="qn-link" onClick={() => go({ at: "load", into: "library" })}>
            load a questionnaire you already answered
          </button>
          , or write the answers here. What you approve fills the next one.
        </p>
      ) : null}
      <Chips
        label="Show"
        value={shown}
        onChange={(value) => {
          setShown(value);
          setChosen(undefined);
        }}
        options={[
          { value: "all", label: "All", count: count.total },
          { value: "check", label: "To check", count: count.check },
          { value: "gap", label: "No answer", count: count.gaps + count.todo },
          { value: "ready", label: "Approved", count: count.ready },
        ]}
      />
      {matches.length > 1 && !sent ? (
        <div className="qn-note">
          <span>{matches.length} of these have a library answer waiting for your yes. Read each question against its answer first.</span>
          <Button disabled={doing !== undefined} onClick={() => void run("matches", async () => (await act("approveMatches", { questionnaire: it.id, items: matches.map((item) => item.id) }), refresh(), setChosen(undefined)))}>
            Approve these {matches.length}
          </Button>
        </div>
      ) : null}
      <div ref={area} className="qn-work" data-wide={wide ? "" : undefined}>
        <List items={items} it={it} standings={standings} chosen={open?.id} onChoose={choose} matches={shown === "check" ? library : undefined} running={one.running}>
          {wide ? null : answer}
        </List>
        {wide ? <div className="qn-side">{answer}</div> : null}
      </div>
    </>
  );
}

function List({ items, it, standings, chosen, onChoose, matches, running, children }: { items: readonly Item[]; it: Questionnaire; standings: ReadonlyMap<string, Standing>; chosen?: string; onChoose: (id: string) => void; matches?: { answers: One["known"] }; running: boolean; children: React.ReactNode }) {
  const list = useRef<HTMLUListElement>(null);
  if (items.length === 0) return <p className="qn-empty">None of these.</p>;
  const move = (event: React.KeyboardEvent, by: number) => {
    const all = [...list.current!.querySelectorAll<HTMLElement>(".qn-item")];
    const to = all[all.indexOf(event.target as HTMLElement) + by];
    if (to === undefined || !(event.target as HTMLElement).classList.contains("qn-item")) return;
    event.preventDefault();
    to.focus();
  };
  let place = "";
  return (
    <ul ref={list} className="qn-plain qn-items" onKeyDown={(event) => (event.key === "ArrowDown" ? move(event, 1) : event.key === "ArrowUp" ? move(event, -1) : undefined)}>
      {items.map((item) => {
        const here = [it.tabs.length > 1 ? it.tabs[item.tab]?.name : "", item.section].filter(Boolean).join(" · ");
        const heading = here === place ? null : here;
        place = here;
        const now = standings.get(item.id)!;
        const known = now === "match" ? matches?.answers.find((one) => one.id === item.from?.id) : undefined;
        return (
          <li key={item.id}>
            {heading === null || heading === "" ? null : <h3 className="qn-label">{heading}</h3>}
            <button type="button" className="qn-item" aria-expanded={chosen === item.id} data-standing={now} onClick={() => onChoose(item.id)}>
              <span className="qn-question">{item.question}</span>
              {/* Side by side with what it would say yes to, so a yes to several is read and not guessed. */}
              {known === undefined ? null : <span className="qn-known">Library: {known.wordings[0]!.says}</span>}
              {isBlank(item) ? null : <span className="qn-preview">{joined(item)}</span>}
              <span className="qn-mark" data-standing={now}>
                {now === "todo" && running ? "Looking" : now === "ready" && item.by === "library" && item.approvedAt === null ? "From library" : WORDS[now]}
              </span>
            </button>
            {chosen === item.id ? children : null}
          </li>
        );
      })}
    </ul>
  );
}

function Details({ it, busy, onSave, onRemove }: { it: Questionnaire; busy: boolean; onSave: (input: { name: string; customer: string; due: string | null }) => void; onRemove: () => void }) {
  const [name, setName] = useState(it.name);
  const [customer, setCustomer] = useState(it.customer);
  const [due, setDue] = useState(it.due ?? "");
  return (
    <section className="qn-card qn-stack" aria-label="Edit this questionnaire">
      <div className="qn-grid">
        <Field label="Name">{(id) => <input id={id} className="qn-field" maxLength={LONGEST.name} value={name} onChange={(event) => setName(event.target.value)} />}</Field>
        <Field label="Customer">{(id) => <input id={id} className="qn-field" maxLength={LONGEST.name} value={customer} onChange={(event) => setCustomer(event.target.value)} />}</Field>
        <Field label="Due">{(id) => <input id={id} type="date" className="qn-field" value={due} onChange={(event) => setDue(event.target.value)} />}</Field>
      </div>
      <div className="qn-actions">
        <Button look="primary" disabled={busy || name.trim() === ""} onClick={() => onSave({ name: name.trim(), customer: customer.trim(), due: due === "" ? null : due })}>
          Save
        </Button>
        <Twice disabled={busy} sure="Remove it for good" onSure={onRemove}>
          Remove questionnaire
        </Twice>
      </div>
    </section>
  );
}
