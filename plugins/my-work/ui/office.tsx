/** My Work, a page of its own: the request box with the list of work or the drawn office under it, and the history of the past month. */
import { type FormEvent, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Announce, Button, Problem, SampleNote, Screen, errorText, messageTeammate, useReducedMotion, type WorkstationLinks, type WorkstationPageProps } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { type Office, useNow, useOffice } from "./api";
import { useKept, useKeptList } from "./kept";
import type { Handed, Job } from "./jobs";
import { History } from "./history";
import { DeskPanel } from "./panel";
import { type Desk, type Facts, type Flight, headline, LEAD, setAside } from "./rules";
import { COMPARED, SAMPLE_ASK, SAMPLE_ANSWER, SAMPLE_REQUEST, useSample, useSampleWork } from "./sample";
import { Stage, useDesks } from "./stage";
import { type Offering, useOffers } from "./offers";
import { PageShapes } from "./shapes";
import { useRemembered } from "./remember";
import { Fleeting, useLast, useLeft, useLeftPlace } from "./store";
import { useWritten, WithNote, WithSummaries } from "./summaries";
import { useWork, type Work, WorkLine, WorkList } from "./work";
import "./my-work.css";

type View = "work" | "history" | "floor";
/** It opens on what it showed last, once the browser has handed that over, which is at once. */
export default function MyWork(props: WorkstationPageProps) {
  return useRemembered(useClient()) ? <Page {...props} /> : null;
}

/** With less than everything, the page opens after this long rather than stay a sketch. */
const LATE = 8_000;
/** Whether to draw the page rather than its sketch: once all of it is there, and from then on for good. */
function useDrawn(has: boolean, complete: boolean): boolean {
  const client = useClient();
  const [late, setLate] = useState(false);
  const last = useLast(client, "drawn", has && (complete || late) ? true : undefined) === true;
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), LATE);
    return () => clearTimeout(timer);
  }, []);
  return has && (complete || last || late);
}

/** Which of its views is open is in the address, so a reload or a link lands on it. */
function Page({ item, openPage, ...links }: WorkstationPageProps) {
  const view = item === "floor" || item === "history" ? item : "work";
  const onView = useCallback((next: View) => openPage("my-work", next === "work" ? undefined : next), [openPage]);
  const live = useOffice(view === "floor");
  const [away, putAway, bringBack] = useKeptList<string>("my-work.aside", 200);
  const office = useMemo(() => (live.facts === undefined ? live : { ...live, facts: setAside(live.facts, new Set(away)) }), [live, away]);
  const onAside = useCallback((id: string, gone: boolean) => (gone ? putAway([id]) : bringBack((one) => one === id)), [putAway, bringBack]);
  const [sample, setSample] = useState(false);
  const { facts, failed, refresh } = office;
  const opened = useOpenDesk();
  const now = useNow(2_000);
  const work = useWork(office, now);
  const { offerings, putAside, ...offers } = useOffers(now);
  const written = useWritten();
  const drawn = useDrawn(facts !== undefined, offers.complete && (view === "floor" ? office.complete : view === "history" || (written && work.jobs !== undefined)));
  const request = useRequest(office.presence[LEAD]?.conversation, work.hand, live.facts);
  const sampleButton = useRef<HTMLButtonElement>(null);
  const [back, setBack] = useState(false);
  // The keyboard goes back to the button that started the sample.
  useEffect(() => {
    if (back && !sample) sampleButton.current?.focus({ preventScroll: true });
  }, [back, sample]);
  const page = useRef<HTMLDivElement>(null);
  useLeftPlace(page, view);
  return (
    <Screen ref={page} accent="amber" className="of-root" role="group" aria-label="My Work">
      {failed === undefined ? null : <Problem onRetry={refresh}>{facts === undefined ? "Your work didn't load." : "This may be out of date. Workstation isn't answering."}</Problem>}
      {sample ? (
        <Fleeting.Provider value>
          <Sample
            startsOn={view === "floor" ? "floor" : "work"}
            onEnd={() => {
              setSample(false);
              setBack(true);
            }}
          />
        </Fleeting.Provider>
      ) : facts === undefined || !drawn ? (
        facts === undefined && failed !== undefined ? null : <PageShapes view={view} />
      ) : (
        <WithSummaries>
        <RealOffice checked={work.current && offers.current} offerings={offerings} onOfferAside={putAside} openPage={openPage} onAside={onAside} view={view} onView={onView} work={work} office={office} facts={facts} opened={opened} request={request} sampleButton={sampleButton} onSample={() => setSample(true)} {...links} />
        </WithSummaries>
      )}
    </Screen>
  );
}

/** Which desk is open, and the way back to it for the keyboard. */
function useOpenDesk() {
  const [was, leave] = useLeft<string | undefined>("desk", undefined);
  const [open, setOpen] = useState(was);
  useEffect(() => leave(open), [leave, open]);
  const opener = useRef<HTMLElement>(null);
  const choose = useCallback((id: string, from: HTMLElement) => {
    opener.current = from;
    setOpen((now) => (now === id ? undefined : id));
  }, []);
  const close = useCallback(() => {
    setOpen(undefined);
    // The keyboard goes back to the desk it came from.
    if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
  }, []);
  return { open, setOpen, choose, close, opener };
}

/** A request made here, from the press until its answer is on Chief of Staff's desk. */
interface Sent {
  /** Which request it is. Two can say the same words. */
  readonly id: string;
  readonly title: string;
  /** Your own paper, while it is in the air. */
  readonly flight?: Flight;
  /** Chief of Staff's first reply is through. It may have handed out work that isn't. */
  readonly replied: boolean;
}

function useRequest(conversation: string | undefined, onHand: (one: Handed) => void, facts: Facts | undefined) {
  const client = useClient();
  const still = useReducedMotion();
  const [text, setText] = useKept("my-work.request", "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  /** Why it couldn’t be answered. The list says so on the request itself. */
  const [failure, setFailure] = useState<string>();
  const waiting = useRef(facts?.waiting);
  waiting.current = facts?.waiting;
  const [sent, setSent] = useState<Sent>();
  /** The request whose answer is on show. */
  const [answered, setAnswered] = useState<string>();
  // Aborted when a newer request takes its place, or the office closes. The request itself carries on.
  const following = useRef<AbortController>(undefined);
  useEffect(() => {
    following.current = new AbortController();
    return () => following.current?.abort();
  }, []);
  // One after another, in the order you made them.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const waitingToGo = useRef(0);
  const typed = useRef(text);
  typed.current = text;
  const send = () => {
    const message = typed.current.trim();
    if (message === "") return;
    // The field is free for the next one at once.
    typed.current = "";
    setText("");
    waitingToGo.current += 1;
    setBusy(true);
    queue.current = queue.current.then(() => deliver(message));
  };
  const deliver = async (message: string) => {
    setProblem(undefined);
    setFailure(undefined);
    try {
      const at = Date.now();
      const { flow, sessionId, requestId } = await messageTeammate(client, LEAD, message, { sessionId: conversation });
      const mine: Sent = { id: requestId, title: message, replied: false, ...(still ? {} : { flight: { key: `ask/${requestId}`, title: message, from: "you", to: LEAD, kind: "handout" } }) };
      onHand({ id: requestId, session: sessionId, lead: LEAD, title: message, at });
      if (following.current?.signal.aborted) return;
      setSent(mine);
      following.current?.abort();
      following.current = new AbortController();
      const { signal } = following.current;
      const reply = client.flow(flow).request(requestId);
      const ended = async () => {
        const wait = { pollMs: 500, timeoutMs: 60 * 60_000, signal };
        let done = await reply.result(wait);
        // It stopped to ask you something. Your answer sets it going again.
        while (done.status === "suspended" && !signal.aborted) {
          do await new Promise((again) => setTimeout(again, 1_000));
          while (!signal.aborted && waiting.current?.some(({ holds }) => holds.some((hold) => hold.source.requestId === requestId)));
          if (signal.aborted) break;
          done = await reply.result(wait);
        }
        return done;
      };
      void ended().then(
        (done) => {
          if (signal.aborted) return;
          if (done.status === "completed") return setSent((now) => now && { ...now, replied: true });
          setSent(undefined);
          setFailure(`Chief of Staff couldn’t answer. ${done.error?.message ?? "Try again."}`);
        },
        // Workstation went away. The office says so itself, and shows the rest once it is back.
        () => signal.aborted || setSent(undefined),
      );
    } catch (error) {
      setProblem(`Chief of Staff didn’t get that. ${errorText(error)}`);
      // What you typed meanwhile stays, after it.
      setText((now) => `${message} ${now}`.trim());
    } finally {
      waitingToGo.current -= 1;
      setBusy(waitingToGo.current > 0);
    }
  };
  const land = useCallback(() => setSent((now) => now && { id: now.id, title: now.title, replied: now.replied }), []);
  const clear = useCallback(() => setSent(undefined), []);
  return { text, setText, busy, problem, failure, send, sent, land, clear, answered, setAnswered };
}

interface RealProps extends Pick<WorkstationLinks, "openPage" | "openTask" | "openTeammate"> {
  readonly checked: boolean;
  readonly offerings: readonly Offering[];
  readonly onOfferAside: (flow: string, id: string, away: boolean) => void;
  readonly view: View;
  readonly onView: (view: View) => void;
  readonly work: Work;
  readonly office: Office;
  readonly facts: Facts;
  readonly opened: ReturnType<typeof useOpenDesk>;
  readonly request: ReturnType<typeof useRequest>;
  readonly sampleButton: RefObject<HTMLButtonElement | null>;
  readonly onSample: () => void;
  readonly onAside: (id: string, away: boolean) => void;
}
function RealOffice({ checked, offerings, onOfferAside, onAside, view, onView, work, office, facts, opened, request, sampleButton, onSample, ...links }: RealProps) {
  const onFloor = view === "floor";
  const past = view === "history";
  // Papers only fly over the drawing.
  const still = useReducedMotion() || !onFloor;
  const { sent, land: landRequest, clear, answered, setAnswered } = request;
  // Chief of Staff's lamp comes on when your paper lands, and stays on until its reply is through.
  const known = useMemo(() => {
    if (sent === undefined || (sent.flight === undefined && sent.replied)) return facts;
    const replying = new Set(facts.replying);
    if (sent.flight === undefined) replying.add(LEAD);
    else replying.delete(LEAD);
    return { ...facts, replying };
  }, [facts, sent]);
  const { desks: working, air, land, now } = useDesks(known, still);
  useEffect(() => {
    if (onFloor) return;
    if (sent?.flight !== undefined) landRequest();
    for (const flight of air) land(flight.key);
  }, [onFloor, sent, landRequest, air, land]);
  const { open, setOpen, choose, close, opener } = opened;
  const doorway = useRef<HTMLFormElement>(null);
  const lead = working.find((desk) => desk.who.id === LEAD);
  const followedId = sent?.id;
  const through = sent?.replied === true && sent.flight === undefined && lead !== undefined && lead.state !== "working" && lead.state !== "waiting";
  // When the request you made here is through, its answer opens on Chief of Staff's desk. It waits a moment: a finished task may start one more reply.
  useEffect(() => {
    if (!through || followedId === undefined) return;
    const timer = setTimeout(() => {
      clear();
      // The list of work has the answer already.
      if (!onFloor) return;
      setAnswered(followedId);
      setOpen(LEAD);
    }, 1_500);
    return () => clearTimeout(timer);
  }, [through, followedId, onFloor, clear, setAnswered, setOpen]);
  useEffect(() => {
    if (sent !== undefined || (open !== LEAD && open !== undefined)) setAnswered(undefined);
  }, [sent, open, setAnswered]);
  // Read on the desk is no news in the list.
  const { jobs, markOf, look } = work;
  useEffect(() => {
    const job = answered === undefined ? undefined : jobs?.find((one) => one.key === answered && one.state === "ready" && !markOf(one).looked);
    if (job !== undefined) look(job);
  }, [answered, jobs, markOf, look]);
  const flying = useMemo(() => (sent?.flight === undefined ? air : [sent.flight, ...air]), [sent?.flight, air]);
  const onLand = useCallback((key: string) => (key.startsWith("ask/") ? landRequest() : land(key)), [landRequest, land]);
  // Not while it has a question for you, or went on working.
  const fresh = answered !== undefined && (lead?.state === "free" || lead?.state === "stuck");
  const desks = useMemo(() => (fresh ? working.map((desk) => (desk.who.id === LEAD ? { ...desk, state: "free" as const, line: "Has your answer" } : desk)) : working), [fresh, working]);
  const chosen = desks.find((desk) => desk.who.id === open);
  const isNew = facts.tasks.length === 0 && sent === undefined && answered === undefined;
  const panel =
    chosen === undefined ? null : (
      <DeskPanel key={chosen.who.id} desk={chosen} team={facts.team} presence={office.presence[chosen.who.id]} now={now} answers={fresh && open === LEAD ? answered : undefined} takeFocus={answered === undefined} onOpen={setOpen} onClose={close} onHand={work.hand} rescued={work.rescued} {...links} />
    );
  return (
    <div className="of-office" data-view={view}>
      <div className="of-main">
        <header className="of-top">
          {onFloor ? <Headline
            desks={desks}
            answered={fresh}
            open={open}
            onOpen={(id, from) => {
              opener.current = from;
              setOpen(id);
            }}
          /> : past ? <h2>What changed</h2> : <WorkLine work={work} desks={desks} offerings={offerings} now={now} checked={checked} />}
          {!past && (onFloor || isNew) ? (
            <button ref={sampleButton} type="button" className="wsp-btn" data-look={isNew ? undefined : "quiet"} onClick={onSample}>
              Watch a sample
            </button>
          ) : null}
          <Views view={view} onView={onView} />
        </header>
        {past ? null : lead === undefined ? (
          <p className="of-quiet">Chief of Staff isn’t on your team, so there is nobody to hand out work. Press a desk to ask that teammate directly.</p>
        ) : (
          <RequestBox label={onFloor ? "Hand the team something big and watch the lamps come on." : "Hand the team something big. Chief of Staff splits it up, and the answer comes back here."} form={doorway} request={request} problem={request.problem ?? (onFloor ? request.failure : undefined)} suggest={isNew && EXAMPLE_FOR.every((name) => facts.team.some((one) => one.name === name))} />
        )}
        {onFloor ? <Stage desks={desks} air={flying} onLand={onLand} now={now} chosen={open} onChoose={choose} doorway={doorway} /> : past ? <History team={facts.team} openTask={links.openTask} /> : <WorkList work={work} facts={facts} desks={desks} offerings={offerings} onOfferAside={onOfferAside} now={now} checked={checked} onAside={onAside} {...links} />}
      </div>
      {onFloor ? panel : null}
      <Announce>{sent !== undefined ? "Chief of Staff has your request." : fresh ? "Your answer is ready on Chief of Staff’s desk." : ""}</Announce>
    </div>
  );
}

const VIEWS: readonly (readonly [View, string])[] = [["work", "Work"], ["history", "History"], ["floor", "Office"]];
/** The sample has no history of its own. */
const SAMPLE_VIEWS = VIEWS.filter(([view]) => view !== "history");
const Views = ({ view, onView, of = VIEWS }: { view: View; onView: (view: View) => void; of?: typeof VIEWS }) => (
  <span className="of-views" role="group" aria-label="Show">
    {of.map(([one, name]) => (
      <button key={one} type="button" aria-pressed={one === view} onClick={() => onView(one)}>
        {name}
      </button>
    ))}
  </span>
);

/** What is going on, in one line. Each part opens the desks it counts, one press after another. */
function Headline({ desks, answered = false, open, onOpen }: { desks: readonly Desk[]; answered?: boolean; open: string | undefined; onOpen: (id: string, from: HTMLElement) => void }) {
  const parts = headline(desks);
  const quiet = parts[0]!.desks.length === 0;
  return (
    <h2>
      {answered ? "Your answer is ready" : null}
      {answered && !quiet ? ", " : null}
      {answered && quiet
        ? null
        : parts.map(({ text, desks: those }, i) => (
            <span key={text}>
              {i > 0 ? ", " : null}
              {those.length === 0 ? (
                text
              ) : (
                <button type="button" className="of-jump" onClick={(event) => onOpen(those[(those.indexOf(open ?? "") + 1) % those.length]!, event.currentTarget)}>
                  {text}
                </button>
              )}
            </span>
          ))}
    </h2>
  );
}

/** Separate pieces for two teammates, so several desks light up. Offered when both are on the team. */
const EXAMPLE_FOR = ["Researcher", "Writer"];
const EXAMPLE = "Write a short welcome note for a tea shop: Researcher names three kinds of tea, no web search needed, Writer drafts a warm opening line, then put both together";

function RequestBox({ label, form, request, problem, suggest }: { label: string; problem: string | undefined; form: RefObject<HTMLFormElement | null>; request: ReturnType<typeof useRequest>; suggest: boolean }) {
  const { text, setText, busy, send } = request;
  const field = useRef<HTMLInputElement>(null);
  return (
    <>
      <form
        ref={form}
        className="of-request"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          send();
        }}
      >
        <label htmlFor="of-request">{label}</label>
        <input ref={field} id="of-request" className="wsp-field" placeholder="What should they do?" value={text} onChange={(event) => setText(event.target.value)} />
        <Button type="submit" look="primary" disabled={text.trim() === ""}>
          {busy && text === "" ? "Handing it over" : "Hand it over"}
        </Button>
        {suggest && text === "" ? (
          <button
            type="button"
            className="of-example"
            onClick={() => {
              setText(EXAMPLE);
              field.current?.focus();
            }}
          >
            <strong>Try this one:</strong> {EXAMPLE}
          </button>
        ) : null}
      </form>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </>
  );
}

/** The list and the office as yours, on the one you started it from. */
interface SampleProps {
  readonly onEnd: () => void;
  readonly onView: (view: View) => void;
  /** The view was changed, so the keyboard goes back to the button that did it. */
  readonly moved: boolean;
}
function Sample({ startsOn, onEnd }: Pick<SampleProps, "onEnd"> & { startsOn: View }) {
  const [view, setView] = useState<View>(startsOn);
  const [moved, setMoved] = useState(false);
  const onView = (next: View) => {
    setView(next);
    setMoved(true);
  };
  const Shown = view === "floor" ? SampleOffice : SampleWork;
  return <Shown onEnd={onEnd} onView={onView} moved={moved} />;
}
/** The button that was pressed is gone, so the keyboard starts at the sample. */
function useSampleStart(moved: boolean) {
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const from = moved ? top.current?.querySelector<HTMLElement>(".of-views [aria-pressed=true]") : undefined;
    (from ?? top.current)?.focus({ preventScroll: true });
    // Once, as it opens.
  }, []);
  return top;
}

const NOBODY: ReadonlyMap<string, number> = new Map();
const nothing = () => {};
function SampleWork({ onEnd, onView, moved }: SampleProps) {
  const top = useSampleStart(moved);
  const { facts, jobs, over, answer } = useSampleWork();
  const { desks, now } = useDesks(facts, true);
  const [marks, setMarks] = useState<Readonly<Record<string, { done?: boolean; kept?: boolean; looked?: boolean }>>>({});
  const mark = (those: readonly Job[], what: { done?: boolean; kept?: boolean; looked?: boolean }) => setMarks((was) => ({ ...was, ...Object.fromEntries(those.map(({ key }) => [key, { ...was[key], ...what }])) }));
  const work: Work = { jobs, current: true, rescued: NOBODY, hand: nothing, settle: (those) => mark(those, { done: true, kept: false }), keep: (job) => mark([job], { done: false, kept: true }), look: (job) => mark([job], { looked: true }), markOf: ({ key }) => ({ done: false, kept: false, looked: false, ...marks[key] }) };
  return (
    <WithNote text={COMPARED} ask={SAMPLE_ASK}>
    <div className="of-office" data-view="work" ref={top} tabIndex={-1} aria-label="Sample" role="group">
      <div className="of-main">
        <SampleNote onRemove={onEnd}>{over ? "Your answer got it finished. On your own work you can ask for changes too." : "An invented team and invented work. Answer the question to see it carry on. Nothing is sent."}</SampleNote>
        <header className="of-top">
          <WorkLine work={work} desks={desks} now={now} checked />
          <Views view="work" of={SAMPLE_VIEWS} onView={onView} />
        </header>
        <WorkList work={work} facts={facts} desks={desks} now={now} checked play={answer} />
      </div>
    </div>
    </WithNote>
  );
}

/** One object for good: a new one would send the paper off again. */
const SAMPLE_PAPER: Flight = { key: "ask/sample", title: "Get launch week ready", from: "you", to: "sample.juno", kind: "handout" };
function SampleOffice({ onEnd, onView, moved }: SampleProps) {
  const still = useReducedMotion();
  const { facts, asked, over, again } = useSample();
  const [sent, setSent] = useState(false);
  const inAir = asked && !sent && !still;
  const known = useMemo(() => (inAir ? { ...facts, replying: new Set<string>() } : facts), [facts, inAir]);
  const { desks, air, land, now } = useDesks(known, still);
  const { open, choose, close, setOpen, opener } = useOpenDesk();
  const top = useSampleStart(moved);
  const doorway = useRef<HTMLDivElement>(null);
  const flying = useMemo(() => (inAir ? [SAMPLE_PAPER, ...air] : air), [inAir, air]);
  const onLand = useCallback((key: string) => (key === "ask/sample" ? setSent(true) : land(key)), [land]);
  useEffect(() => void (over && setOpen((was) => was ?? "sample.juno")), [over, setOpen]);
  const chosen = desks.find((desk) => desk.who.id === open);
  const panel = chosen === undefined ? null : <DeskPanel key={chosen.who.id} desk={chosen} team={facts.team} now={now} sample={over && chosen.who.id === "sample.juno" ? { said: SAMPLE_ANSWER } : {}} answers={over && chosen.who.id === "sample.juno" ? "sample" : undefined} takeFocus={!over} onOpen={setOpen} onClose={close} />;
  return (
    <div className="of-office" ref={top} tabIndex={-1} aria-label="Sample" role="group">
      <div className="of-main">
        <SampleNote onRemove={onEnd}>{over ? "That’s the whole idea. Now try it with your own team." : "An invented team on an invented job. Yours is untouched."}</SampleNote>
        <header className="of-top">
          <Headline
            desks={desks}
            answered={over}
            open={open}
            onOpen={(id, from) => {
              opener.current = from;
              setOpen(id);
            }}
          />
          {over ? (
            <Button
              onClick={() => {
                setSent(false);
                setOpen(undefined);
                again();
              }}
            >
              Play again
            </Button>
          ) : null}
          <Views view="floor" of={SAMPLE_VIEWS} onView={onView} />
        </header>
        <div ref={doorway} className="of-request" data-sample>
          <p className="wsp-field">{SAMPLE_REQUEST}</p>
        </div>
        <Stage desks={desks} air={flying} onLand={onLand} now={now} chosen={open} onChoose={choose} doorway={doorway} />
      </div>
      {panel}
    </div>
  );
}
