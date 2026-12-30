/** One questionnaire: its questions, the open one's answer, and giving it back. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Announce, Button, Loading, Problem } from "@flow-state-dev/workstation/plugin-ui";
import { useAct, useOne } from "./api";
import type { Home, One } from "./shapes";
import { Asked, Chips, dayText, Field, plural, Twice, useDoing, useWide } from "./bits";
import { Answer } from "./answer";
import { Bar } from "./forms";
import { GiveBack } from "./give-back";
import { TakenOff } from "./settle";
import type { Go } from "./places";
import { isBlank, type Item, LONGEST, needsReview, type Questionnaire, type Standing, standing, type Tally, tally, wordingFor } from "./rules";
import { joined } from "./table";

export type Shown = "all" | "check" | "gap" | "ready";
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
  /** The last one was dealt with: say so, where the next would be. */
  const [ended, setEnded] = useState(false);
  const [heard, setHeard] = useState("");
  const area = useRef<HTMLDivElement>(null);
  const wide = useWide(area, 860);
  const library = useMemo(() => ({ answers: one.known }), [one.known]);
  const sent = it.sentAt !== null;
  const went = it.items.filter((item) => item.sent !== null).length;
  // Once sent, how each went out, whatever the library has done since.
  const standings = useMemo<Map<string, Standing>>(() => new Map(it.items.map((item) => [item.id, !sent ? standing(item, library, one.today) : item.sent === null ? "gap" : "ready"])), [it.items, library, one.today, sent]);
  const count = sent ? { total: it.items.length, ready: went, check: 0, gaps: it.items.length - went, todo: 0 } : tally(it.items, library, one.today);
  const items = it.items.filter((item) => item.id === chosen || inFilter(standings.get(item.id)!, shown));
  const open = it.items.find((item) => item.id === chosen) ?? (wide && !ended ? items[0] : undefined);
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
  /** On to what waits: everything to check first, and questions with no answer only once the user is among them. */
  const next = (from: string) => {
    const at = it.items.findIndex((item) => item.id === from);
    const order = [...it.items.slice(at + 1), ...it.items.slice(0, at)];
    const first = (which: Shown) => order.find((item) => inFilter(standings.get(item.id)!, which));
    const amongGaps = shown === "gap" || (shown !== "check" && inFilter(standings.get(from)!, "gap"));
    const waits = shown === "gap" ? first("gap") : (first("check") ?? (amongGaps ? first("gap") : undefined));
    setChosen(waits?.id);
    setBrought(waits?.id);
    setEnded(waits === undefined);
  };
  const show = (which: Shown) => {
    setShown(which);
    setChosen(undefined);
    setEnded(false);
  };
  const choose = (which: string) => {
    setEnded(false);
    setChosen(!wide && which === chosen ? undefined : which);
  };

  /** From the list of what is left to settle, to one of its questions. */
  const toQuestion = (which: string) => {
    show("all");
    setChosen(which);
    setBrought(which);
    setPanel(undefined);
  };
  const answer = open === undefined ? null : (
    <Answer key={open.id} follow={brought === open.id} item={open} one={one} it={it} library={home.library} now={standings.get(open.id)!} refresh={refresh} onNext={() => next(open.id)} go={go} onGone={() => setChosen(undefined)} onLook={look} />
  );
  const end = ended ? <End count={count} onShow={show} onGive={() => setPanel("give")} /> : null;
  return (
    <>
      <Announce>{heard}</Announce>
      <div className="qn-form-head">
        <div>
          <h2>{it.name}</h2>
          <p className="qn-quiet">
            <span>{[it.customer, sent ? `sent ${dayText(it.sentAt!)}` : it.due === null ? "" : `due ${dayText(it.due)}`].filter(Boolean).join(" · ")}</span>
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
            Copy or download
          </Button>
        </div>
      </div>
      {said}
      {panel === "details" ? <Details it={it} busy={doing !== undefined} onSave={(input) => void run("details", async () => (await act("details", { questionnaire: it.id, ...input }), refresh(), setPanel(undefined)))} onRemove={() => void run("remove", async () => (await act("removeQuestionnaire", { questionnaire: it.id }), refresh(), go({ at: "forms" })))} /> : null}
      {panel === "give" ? <GiveBack it={it} count={count} standings={standings} refresh={refresh} onShow={(which) => (setPanel(undefined), show(which))} onOpen={toQuestion} /> : null}
      <div className="qn-progress">
        <Bar ready={count.ready} total={count.total} />
        <span role="status" data-plain={one.running || sent ? undefined : ""}>
          {one.running ? `Looking for answers. ${plural(count.todo, "question")} to go.` : sent ? `Sent with ${went} of ${plural(count.total + it.removed.length, "answer")}.` : count.ready === count.total ? (it.removed.length === 0 ? "Every answer is approved." : `Every answer is approved. You took ${plural(it.removed.length, "question")} off the form.`) : `${count.ready} of ${count.total} approved`}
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
        onChange={show}
        options={[
          { value: "all", label: "All", count: count.total },
          { value: "check", label: "To check", count: count.check },
          { value: "gap", label: "No answer", count: count.gaps + (one.running ? 0 : count.todo) },
          { value: "ready", label: "Approved", count: count.ready },
        ]}
      />
      {it.removed.length === 0 || sent || panel === "give" ? null : <TakenOff it={it} refresh={refresh} />}
      {matches.length > 1 && !sent ? (
        <div className="wsp-note">
          <span>{matches.length} of these have a library answer waiting for your yes. Read each question against its answer first.</span>
          <Button disabled={doing !== undefined} onClick={() => void run("matches", async () => (await act("approveMatches", { questionnaire: it.id, items: matches.map((item) => item.id) }), refresh(), setChosen(undefined)))}>
            Approve these {matches.length}
          </Button>
        </div>
      ) : null}
      {wide ? null : end}
      <div ref={area} className="qn-work" data-wide={wide ? "" : undefined}>
        <List items={items} it={it} standings={standings} chosen={open?.id} brought={brought} onChoose={choose} matches={shown === "check" ? library : undefined} running={one.running}>
          {wide ? null : answer}
        </List>
        {wide ? <div className="qn-side">{end ?? answer}</div> : null}
      </div>
    </>
  );
}

/** Nothing left of what the user was going through, and what is. */
function End({ count, onShow, onGive }: { count: Tally; onShow: (which: Shown) => void; onGive: () => void }) {
  const gaps = count.gaps + count.todo;
  return (
    <section className="qn-card" role="status">
      <h3>{count.check > 0 ? `${count.check} still to check` : gaps > 0 ? "Nothing left to check" : "Every answer is approved"}</h3>
      {count.check === 0 && gaps > 0 ? <p className="qn-quiet">{plural(gaps, "question")} {gaps === 1 ? "has" : "have"} no answer. You can write one, or leave it blank.</p> : null}
      <div className="qn-actions">
        {count.check > 0 ? (
          <Button onClick={() => onShow("check")}>See {count.check === 1 ? "it" : "them"}</Button>
        ) : gaps > 0 ? (
          <Button look="primary" onClick={() => onShow("gap")}>
            See {gaps === 1 ? "it" : `those ${gaps}`}
          </Button>
        ) : (
          <Button look="primary" onClick={onGive}>
            Copy or download
          </Button>
        )}
      </div>
    </section>
  );
}

function List({ items, it, standings, chosen, brought, onChoose, matches, running, children }: { items: readonly Item[]; it: Questionnaire; standings: ReadonlyMap<string, Standing>; chosen?: string; brought?: string; onChoose: (id: string) => void; matches?: { answers: One["known"] }; running: boolean; children: React.ReactNode }) {
  const list = useRef<HTMLUListElement>(null);
  // The list follows the user from one question to the next.
  useEffect(() => {
    if (brought === undefined) return;
    list.current?.querySelector('[aria-expanded="true"]')?.scrollIntoView?.({ block: "center" });
  }, [brought]);
  if (items.length === 0) return <p className="qn-empty">None of these.</p>;
  const move = (event: React.KeyboardEvent, by: number) => {
    const all = [...list.current!.querySelectorAll<HTMLElement>(".qn-item")];
    const to = all[all.indexOf(event.target as HTMLElement) + by];
    if (to === undefined || !(event.target as HTMLElement).classList.contains("qn-item")) return;
    event.preventDefault();
    to.focus();
  };
  const sent = it.sentAt !== null;
  let place = "";
  return (
    <ul ref={list} className="qn-plain qn-items" onKeyDown={(event) => (event.key === "ArrowDown" ? move(event, 1) : event.key === "ArrowUp" ? move(event, -1) : undefined)}>
      {items.map((item) => {
        const here = item.section;
        const heading = here === place ? null : here;
        place = here;
        const now = standings.get(item.id)!;
        // Once sent, what went out and nothing else.
        const out = sent ? item.sent : item;
        const known = now === "match" ? matches?.answers.find((one) => one.id === item.from?.id) : undefined;
        return (
          <li key={item.id}>
            {heading === null || heading === "" ? null : <h3 className="qn-label">{heading}</h3>}
            <button type="button" className="qn-item" aria-expanded={chosen === item.id} data-standing={now} onClick={() => onChoose(item.id)}>
              <span className="qn-question">{item.question}</span>
              {/* Side by side with what it would say yes to, so a yes to several is read and not guessed. */}
              {known === undefined ? null : <span className="qn-known">Library: <Asked one={wordingFor(known, item.question)} /></span>}
              {out === null || isBlank(out) ? null : <span className="qn-preview" data-whole={known === undefined ? undefined : ""}>{joined(out)}</span>}
              <span className="qn-mark" data-standing={now}>
                {sent ? (item.sent === null ? "Left blank" : "Sent") : now === "todo" && running ? "Looking" : now === "ready" && item.by === "library" && item.approvedAt === null ? "From library" : WORDS[now]}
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
        <Field label="Name">{(id) => <input id={id} className="wsp-field" maxLength={LONGEST.name} value={name} onChange={(event) => setName(event.target.value)} />}</Field>
        <Field label="Customer">{(id) => <input id={id} className="wsp-field" maxLength={LONGEST.name} value={customer} onChange={(event) => setCustomer(event.target.value)} />}</Field>
        <Field label="Due">{(id) => <input id={id} type="date" className="wsp-field" value={due} onChange={(event) => setDue(event.target.value)} />}</Field>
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
