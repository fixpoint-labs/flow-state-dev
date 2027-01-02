/** Task Monitor's page (`workstation.pages`): where task handling goes wrong, what was found out, and whether the fixes hold. */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Announce, Button, Loading, Problem, SampleNote, Screen, Split, SplitToggle, Welcome, errorText, useSplit, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { PluginIcon } from "./icon";
import { type Area, AREA_KEYS, AREAS, type Case, effect, type Fix, live, RULES, type Signal, started, type State, tally } from "./rules";
import { type About, type Conversation, conversationsSince, PAST_DAYS, useActions, useInvestigate, useLook, useNames, useRule, useShown } from "./api";
import { clock, FindingView } from "./finding";
import { ReportForm } from "./report-form";
import { Talk } from "./talk";
import "./task-monitor.css";

const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

function Bars({ days, label }: { days: readonly number[]; label: string }) {
  const most = Math.max(1, ...days);
  return (
    <svg className="tkm-bars" viewBox="0 0 112 28" role="img" aria-label={label}>
      {days.map((n, at) => (
        <rect key={at} x={at * 8 + 1} y={n === 0 ? 26 : 28 - Math.max(5, (n / most) * 28)} width="6" height={n === 0 ? 2 : Math.max(5, (n / most) * 28)} rx="1.5" data-empty={n === 0 || undefined} data-week={at > 6 || undefined} />
      ))}
    </svg>
  );
}

type Shared = { state: State; names: (id: string) => string; refresh: () => void; look: (about: About) => void; busy: boolean; onAsk: (id: string) => void; onAsked: () => void } & WorkstationLinks;

function Spotted({ signal, shared, onDismiss }: { signal: Signal; shared: Shared; onDismiss: (key: string) => void }) {
  const { state, names, look, busy, openTask, openTeammate } = shared;
  return (
    <li className="tkm-spotted">
      <div>
        <strong>{signal.title}</strong>
        <p>{signal.detail}</p>
        <span className="tkm-quiet">
          {RULES[signal.rule]} · {names(signal.worker)} · {clock(signal.at)}
        </span>
      </div>
      {state.sample ? null : (
        <div className="tkm-actions">
          <Button disabled={busy} onClick={() => look({ area: signal.area, note: "", sessionId: signal.sessionId, worker: signal.worker, turn: signal.turn, taskId: signal.taskId, title: signal.title })}>
            Find out why
          </Button>
          <Button look="quiet" onClick={() => (signal.taskId === "" ? openTeammate(signal.worker) : openTask({ sessionId: signal.sessionId, taskId: signal.taskId }))}>
            Open
          </Button>
          <Button look="quiet" onClick={() => onDismiss(signal.key)}>
            Not a problem
          </Button>
        </div>
      )}
    </li>
  );
}

const SHOWN = 6;
function AreaPanel({ area, shared, now, onDismiss }: { area: Area; shared: Shared; now: number; onDismiss: (key: string) => void }) {
  const signals = live(shared.state).filter((signal) => signal.area === area);
  const { week, before, days } = tally(signals, now);
  const [all, setAll] = useState(false);
  const listed = all ? signals : signals.slice(0, SHOWN);
  return (
    <details className="tkm-area" data-quiet={signals.length === 0 || undefined}>
      <summary>
        <span className="tkm-area-words">
          <strong>{AREAS[area].title}</strong>
          <span>{AREAS[area].about}</span>
        </span>
        <Bars days={days} label={`Last 14 days: ${count(week + before, "problem")}`} />
        <span className="tkm-count">
          <b>{week}</b>
          <span>this week, was {before}</span>
        </span>
      </summary>
      {signals.length === 0 ? <p className="tkm-quiet tkm-none">Nothing spotted.</p> : null}
      <ul className="tkm-list">
        {listed.map((signal) => (
          <Spotted key={signal.key} signal={signal} shared={shared} onDismiss={onDismiss} />
        ))}
      </ul>
      {signals.length > SHOWN && !all ? (
        <Button look="quiet" onClick={() => setAll(true)}>
          Show all {signals.length}
        </Button>
      ) : null}
    </details>
  );
}

/** `open` is 0, or counts the times something opened it. */
function CaseEntry({ one, open, shared }: { one: Case; open: number; shared: Shared }) {
  const { state, names, refresh, onAsk, onAsked, openTask, openTeammate } = shared;
  const [shown, setShown] = useState(open > 0);
  useEffect(() => {
    if (open > 0) setShown(true);
  }, [open]);
  const status = one.state === "looking" ? "Looking" : one.state === "failed" ? "Didn’t finish" : one.settled ? "Dealt with" : "To read";
  return (
    <details className="tkm-case" id={`tkm-${one.id}`} open={shown} onToggle={(event) => setShown((event.target as HTMLDetailsElement).open)}>
      <summary>
        <span className="tkm-area-words">
          <strong>{one.finding?.summary ?? one.title}</strong>
          <span>
            {one.area === "other" ? "Something else" : AREAS[one.area].title} · {names(one.worker)} · {clock(one.at)}
            {one.note === "" ? "" : ` · “${one.note}”`}
          </span>
        </span>
        <span className="tkm-state" data-state={one.settled ? "settled" : one.state}>
          {status}
        </span>
      </summary>
      {shown ? <FindingView one={one} fix={state.fixes.find((fix) => fix.caseId === one.id)} name={names(one.worker)} sample={state.sample} refresh={refresh} onAsk={() => onAsk(one.id)} onAsked={onAsked} openTask={openTask} openTeammate={openTeammate} /> : null}
    </details>
  );
}

function FixEntry({ fix, shared, now }: { fix: Fix; shared: Shared; now: number }) {
  const { state, names, refresh } = shared;
  const rules = useRule();
  const [problem, setProblem] = useState<string>();
  const { days, before, filedBefore, since, filedSince } = effect(state, fix, now);
  const span = days < 1 ? "under a day" : count(Math.round(days), "day");
  return (
    <li className="tkm-spotted">
      <div>
        <strong>{fix.text}</strong>
        <p>
          {fix.area === "other"
            ? `Added ${clock(fix.at)}.`
            : `${AREAS[fix.area].title}: ${since} in the ${span} since, over ${count(filedSince, "task")}. ${before} in the ${span} before, over ${count(filedBefore, "task")}.`}
          {filedSince < 10 ? " Too few tasks yet to tell." : ""}
        </p>
        <span className="tkm-quiet">
          {names(fix.worker)} · added {clock(fix.at)}
        </span>
        {problem === undefined ? null : <Problem>{problem}</Problem>}
      </div>
      <div className="tkm-actions">
        <Button look="quiet" onClick={() => void rules.remove({ id: fix.caseId, area: fix.area, worker: fix.worker }, fix.text).then(refresh, (error: unknown) => setProblem(errorText(error)))}>
          Remove rule
        </Button>
      </div>
    </li>
  );
}

const NEEDED = { yes: "Needed", no: "Not needed", unsure: "Can’t tell" } as const;
function Tasks({ shared }: { shared: Shared }) {
  const { state, names, refresh, look, busy, openTask } = shared;
  const run = useActions();
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [told, setTold] = useState("");
  const [most, setMost] = useState(25);
  const due = state.filed.filter((one) => state.reviews[one.taskId] === undefined).length;
  const check = async () => {
    setChecking(true);
    setProblem(undefined);
    try {
      const { judged, unneeded } = await run<{ judged: number; unneeded: number }>("reviewTasks");
      setTold(`Checked ${count(judged, "task")}: ${unneeded} not needed.`);
      refresh();
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setChecking(false);
    }
  };
  return (
    <section className="tkm-section" aria-labelledby="tkm-tasks">
      <header>
        <h3 id="tkm-tasks">Tasks filed, and why</h3>
        {state.sample || due === 0 ? null : (
          <Button disabled={checking} onClick={() => void check()}>
            {checking ? "Checking…" : `Check whether the newest ${due > 25 ? 25 : due} were needed`}
          </Button>
        )}
      </header>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {told === "" ? null : <p className="tkm-quiet">{told}</p>}
      <Announce>{told}</Announce>
      {state.filed.length === 0 ? (
        <p className="tkm-quiet">No teammate has filed a task yet.</p>
      ) : (
        <ul className="tkm-list">
          {state.filed.slice(0, most).map((one) => {
            const review = state.reviews[one.taskId];
            return (
              <li key={one.taskId} className="tkm-spotted">
                <div>
                  <strong>{one.title}</strong>
                  <p>{one.after === "" ? "Filed on its own, after another task ended." : <>After you wrote: “{one.after}”</>}</p>
                  <span className="tkm-quiet">
                    {names(one.worker)} · {clock(one.at)} · {one.status}
                  </span>
                  {review === undefined ? null : (
                    <p className="tkm-review" data-needed={review.needed}>
                      <b>{NEEDED[review.needed]}.</b> {review.why}
                    </p>
                  )}
                </div>
                {state.sample ? null : (
                  <div className="tkm-actions">
                    <Button disabled={busy} onClick={() => look({ area: "unneeded", note: "", sessionId: one.sessionId, worker: one.worker, turn: "", taskId: one.taskId, title: one.title })}>
                      Find out why
                    </Button>
                    <Button look="quiet" onClick={() => openTask({ sessionId: one.sessionId, taskId: one.taskId })}>
                      Open
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {state.filed.length > most ? (
        <Button look="quiet" onClick={() => setMost(most + 50)}>
          Show more
        </Button>
      ) : null}
    </section>
  );
}

/** Report something from the page: which conversation, then what wasn't right. */
function Report({ shared, onDone }: { shared: Shared; onDone: () => void }) {
  const client = useClient();
  const { names, look, busy } = shared;
  const field = useId();
  const filed = useRef(new Set(shared.state.filed.map((one) => one.sessionId)));
  const [listed, setListed] = useState<Conversation[]>();
  const [chosen, setChosen] = useState("");
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    let live = true;
    conversationsSince(client, 0).then(
      (found) => {
        if (!live) return;
        const newest = found.slice(0, 30);
        setListed(newest);
        // Most reports are about a conversation that files tasks.
        setChosen((newest.find((one) => filed.current.has(one.id)) ?? newest[0])?.id ?? "");
      },
      (error: unknown) => live && setProblem(errorText(error)),
    );
    return () => void (live = false);
  }, [client]);
  const one = listed?.find((conversation) => conversation.id === chosen);
  return (
    <section className="tkm-report" aria-label="Report a problem">
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {listed === undefined ? (
        problem === undefined ? <Loading /> : null
      ) : listed.length === 0 ? (
        <p>You have no conversations yet.</p>
      ) : (
        <>
          <label htmlFor={field}>In which conversation?</label>
          <select id={field} className="wsp-field" value={chosen} onChange={(event) => setChosen(event.target.value)}>
            {listed.map((conversation) => (
              <option key={conversation.id} value={conversation.id}>
                {names(conversation.worker)}
                {conversation.title === "" ? "" : `: ${conversation.title}`}, {clock(conversation.at)}
                {conversation.closed ? " (closed)" : ""}
              </option>
            ))}
          </select>
          <ReportForm
            busy={busy || one === undefined}
            onCancel={onDone}
            onSend={(area, note) => {
              look({ area, note, sessionId: one!.id, worker: one!.worker, turn: "", taskId: "", title: note || `A conversation with ${names(one!.worker)}` });
              onDone();
            }}
          />
          <p className="tkm-quiet">It reads the latest part of that conversation. For something earlier, use “Look into this” under the reply itself, or “Find out why” on a task below.</p>
        </>
      )}
    </section>
  );
}

export default function MainPage({ item, ...links }: WorkstationLinks & { item?: string }) {
  const { value: state, failed, refresh } = useShown();
  const run = useActions();
  const names = useNames();
  const investigate = useInvestigate();
  const past = useLook(state, refresh);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState(false);
  const split = useSplit("task-monitor");
  const [about, setAbout] = useState<string>();
  const [called, setCalled] = useState(0);
  const [{ id: open, times }, setOpened] = useState({ id: item, times: 1 });
  const setOpen = useCallback((id: string | undefined) => setOpened((now) => ({ id, times: now.times + 1 })), []);
  const [gone, setGone] = useState<string>();
  useEffect(() => setOpen(item), [item, setOpen]);
  const act = useCallback(
    async (work: () => Promise<unknown>) => {
      setBusy(true);
      setProblem(undefined);
      try {
        await work();
      } catch (error) {
        setProblem(errorText(error));
      } finally {
        setBusy(false);
        refresh();
      }
    },
    [refresh],
  );
  // What is on screen has been seen.
  const newest = state === undefined || state.sample ? 0 : Math.max(0, ...live(state).map((signal) => signal.at));
  useEffect(() => {
    if (state !== undefined && state.seenAt > 0 && newest > state.seenAt) void run("seen").catch(() => undefined);
  }, [newest, state, run]);
  // Bring the look that was asked for into view, once it is there.
  const there = state?.cases.some((one) => one.id === open) ?? false;
  useEffect(() => {
    const entry = there ? document.getElementById(`tkm-${open}`) : null;
    // Only the page scrolls: `scrollIntoView` would move the app around it too.
    const page = entry?.closest<HTMLElement>("main") ?? null;
    if (entry === null || page === null) return;
    let scroller: HTMLElement | null = entry.parentElement;
    while (scroller !== null && scroller !== page && scroller.scrollHeight <= scroller.clientHeight) scroller = scroller.parentElement;
    if (scroller !== null) scroller.scrollTop += entry.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16;
  }, [there, open, times]);

  if (state === undefined)
    return <Screen accent="coral" className="tkm-root tkm-page">{failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This didn’t load.</Problem>}</Screen>;

  const now = Date.now();
  const look = (about: About) => void act(() => investigate(about, (id) => {
    setOpen(id);
    refresh();
  }));
  const dismiss = (key: string, back = false) => {
    setGone(back ? undefined : key);
    void act(() => run("dismiss", { key, back }));
  };
  const talk = (id?: string) => {
    setAbout(id);
    split.showSide();
    setCalled((now) => now + 1);
  };
  const shared: Shared = { state, names, refresh, look, busy, onAsk: talk, onAsked: () => talk(), ...links };
  const reading = past.progress === undefined ? undefined : past.progress.of === 0 ? "Finding your conversations" : `Reading ${past.progress.done} of ${count(past.progress.of, "conversation")}`;
  const troubles = (
    <>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {failed === undefined ? null : <Problem onRetry={refresh}>This may be out of date.</Problem>}
      {past.failed === undefined ? null : <Problem onRetry={past.start}>Past conversations weren’t read. {past.failed}</Problem>}
      {past.unread === 0 ? null : <Problem onRetry={past.start}>{count(past.unread, "conversation")} couldn’t be read.</Problem>}
    </>
  );

  if (!state.sample && state.lookedAt === 0 && state.cases.length === 0 && state.signals.length === 0)
    return (
      <Screen accent="coral" className="tkm-root tkm-page">
        {troubles}
        <Welcome icon={<PluginIcon size={64} />}
          title="Find out where task handling goes wrong"
          actions={
            reading === undefined ? (
              <>
                <Button look="primary" disabled={busy} onClick={past.start}>
                  Check the last {PAST_DAYS} days
                </Button>
                {started(state) ? null : (
                  <Button look="quiet" disabled={busy} onClick={() => void act(() => run("loadSample"))}>
                    Show me a sample
                  </Button>
                )}
              </>
            ) : (
              <p role="status">{reading}</p>
            )
          }
        >
          It watches every task your teammates file, close and bring up. When something isn’t right, it traces what happened to the step where it went wrong.
        </Welcome>
      </Screen>
    );

  const week = tally(live(state), now);
  const filed = tally(state.filed, now);
  const cases = [...state.cases].sort((a, b) => Number(a.settled) - Number(b.settled) || b.at - a.at);
  const areas = [...AREA_KEYS].sort((a, b) => {
    const of = (area: Area) => tally(live(state).filter((signal) => signal.area === area), now);
    return of(b).week - of(a).week || of(b).before - of(a).before;
  });
  const work = (
    <>
      {troubles}
      {state.sample ? (
        <SampleNote busy={busy} onRemove={() => void act(() => run("clearSample"))}>
          None of this is real.
        </SampleNote>
      ) : null}
      {!state.sample && state.lookedAt === 0 && reading === undefined ? (
        <div className="wsp-note">
          <span>This is only what happened since the plugin was added.</span>
          <Button onClick={past.start}>Check the last {PAST_DAYS} days</Button>
        </div>
      ) : null}
      <header className="tkm-top">
        <p>
          <b>{count(week.week, "problem")}</b> spotted this week over <b>{count(filed.week, "task")}</b> filed.
          <span className="tkm-quiet"> {reading ?? `The week before: ${week.before} over ${filed.before}.`}</span>
        </p>
        {state.sample ? null : (
          <div className="tkm-actions">
            <Button look="primary" disabled={busy} aria-expanded={report} onClick={() => setReport(!report)}>
              Report a problem
            </Button>
            <SplitToggle split={split}>Session Analyst</SplitToggle>
          </div>
        )}
      </header>
      {report ? <Report shared={shared} onDone={() => setReport(false)} /> : null}
      {gone === undefined ? null : (
        <div className="wsp-note">
          <span role="status">Taken off the list.</span>
          <Button onClick={() => dismiss(gone, true)}>Undo</Button>
        </div>
      )}
      <section className="tkm-section" aria-labelledby="tkm-found">
        <h3 id="tkm-found">What was found out</h3>
        {cases.length === 0 ? (
          <p className="tkm-quiet">Nothing looked into yet. Press “Find out why” on a problem below, “Look into this” under any reply, or tell Session Analyst.</p>
        ) : (
          cases.map((one) => <CaseEntry key={one.id} one={one} open={one.id === open || (state.sample && one === cases[0]) ? times : 0} shared={shared} />)
        )}
      </section>
      <section className="tkm-section" aria-labelledby="tkm-areas">
        <h3 id="tkm-areas">Problem areas</h3>
        {areas.map((area) => (
          <AreaPanel key={area} area={area} shared={shared} now={now} onDismiss={dismiss} />
        ))}
      </section>
      {state.fixes.length === 0 ? null : (
        <section className="tkm-section" aria-labelledby="tkm-fixes">
          <h3 id="tkm-fixes">Rules you added, and whether they help</h3>
          <ul className="tkm-list">
            {state.fixes.map((fix) => (
              <FixEntry key={fix.id} fix={fix} shared={shared} now={now} />
            ))}
          </ul>
        </section>
      )}
      <Tasks shared={shared} />
    </>
  );
  // A sample has no conversation the analyst could read.
  if (state.sample) return <Screen accent="coral" className="tkm-root tkm-page">{work}</Screen>;
  const beside = (
    <Talk
      cases={state.cases}
      about={about}
      onAbout={setAbout}
      called={called}
      onOpen={(id) => {
        split.showMain();
        setOpen(id);
      }}
    />
  );
  return (
    <Screen accent="coral" className="tkm-root">
      <Split split={split} label="Conversation" title={<strong>Session Analyst</strong>} back="Task Monitor" side={beside}>
        {work}
      </Split>
    </Screen>
  );
}
