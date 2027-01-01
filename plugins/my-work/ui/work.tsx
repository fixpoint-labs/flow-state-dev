/** The office as a list of work: what needs you, what is ready to read, and what is under way. */
import { type FormEvent, Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Client } from "@flow-state-dev/client";
import { useClient } from "@flow-state-dev/react";
import { Announce, Button, messageTeammate, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import type { Office } from "./api";
import { changeOf, type Handed, isSilent, type Job, jobsOf, type Line, type Reason, reasonOf, type Recorded, rescues, sessionsOf, type Trail, trailOf, type Turn, unresolved } from "./jobs";
import { gist, isLong, plain, titleOf } from "./gist";
import { hasDraft, useDraft, useKeptList } from "./kept";
import { Asked, ENDING, Gist, Question, Rescue, Result, TaskTitle, useSend } from "./panel";
import { behind, DAY, type Facts, isAbout, isOpen, keyOf, LEAD, span, type Desk, type Task, type Teammate, to } from "./rules";
import { countOf, Offered, type Offering } from "./offers";
import { Rich } from "./rich";
import { Face } from "./stage";
import { Shapes } from "./shapes";
import { conversationOf, perClient, useLast, useLeft, useSources, viewOf } from "./store";
import { useAsks, useSummary } from "./summaries";

/** Reading more conversations than this at once would keep the browser busy for old news. */
const MOST = 12;
interface Heard {
  readonly lines: readonly Line[];
  readonly trail: Trail;
  readonly from: number;
}
type Said = Recorded & { role?: string; itemVisibility?: { client?: boolean }; agentName?: string; content?: readonly { type: string; text?: string }[] };

/** Every piece of work you asked for in the past week, and which of the finished ones you have read. */
export interface Work {
  readonly jobs: readonly Job[] | undefined;
  /** False while this is the last list, and the newest is still being read. */
  readonly current: boolean;
  /** When you last asked for each failed or silent task to be sorted out. */
  readonly rescued: ReadonlyMap<string, number>;
  readonly hand: (one: Handed) => void;
  /** You are done with these, whatever they ask. */
  readonly settle: (jobs: readonly Job[]) => void;
  /** You want this one in sight, though it is finished. */
  readonly keep: (job: Job) => void;
  /** You have looked at it. */
  readonly look: (job: Job) => void;
  /** What you did about it. */
  readonly markOf: (job: Job) => { readonly done: boolean; readonly kept: boolean; readonly looked: boolean };
}
const stamp = (job: Job) => `${job.key}@${job.endedAt}`;

export function useWork({ facts, presence, current }: Office, now: number): Work {
  const client = useClient();
  const [handed, addHanded] = useKeptList<Handed>("my-work.handed", 40);
  const [done, addDone, dropDone] = useKeptList<string>("my-work.read", 400);
  const [keeps, addKept, dropKept] = useKeptList<string>("my-work.kept", 100);
  const [looked, addLooked] = useKeptList<string>("my-work.looked", 400);
  // What you set aside still belongs to its work. What was asked by someone who left has no work here.
  const loose = useMemo(() => [...(facts?.waiting.flatMap((one) => (one.task === null ? one.holds : [])) ?? []), ...(facts?.aside?.flatMap(({ ask, held, left }) => (left || held !== null ? [] : [ask])) ?? [])], [facts]);
  const home = presence[LEAD];
  const main = home?.conversation;
  const always = useMemo(
    () => [...(main === undefined ? [] : [{ session: main, lead: LEAD }]), ...loose.flatMap(({ source, detail }) => (source.sessionId == null ? [] : [{ session: source.sessionId, lead: detail?.workerId ?? LEAD }]))],
    [main, loose],
  );
  const open = useMemo(() => (facts === undefined ? [] : sessionsOf(facts.tasks, handed, now, always).slice(0, MOST)), [facts, handed, now, always]);
  const heard = useHeard(client, open);
  const read = useMemo(() => {
    // Until the main conversation is known, what it holds isn't either.
    if (facts === undefined || (home === undefined && facts.team.some((one) => one.id === LEAD)) || open.some(({ session }) => heard[session] === undefined)) return undefined;
    return open
      .flatMap(({ session, lead }) => jobsOf({ session, lead, ...heard[session]!, tasks: facts.tasks, handed, asks: loose.filter((ask) => ask.source.sessionId === session).map((ask) => ({ id: ask.id, requestId: ask.source.requestId, at: ask.openedAt })) }, now))
      .sort((a, b) => b.endedAt - a.endedAt);
  }, [facts, loose, home, open, heard, handed, now]);
  // While one more conversation is read, and on coming back, the last list stays. Its tasks are as new as they come.
  const last = useLast(client, "jobs", read);
  const jobs = useMemo(() => {
    if (read !== undefined || last === undefined || facts === undefined) return read ?? last;
    const tasks = new Map(facts.tasks.map((task) => [keyOf(task), task]));
    return last.map((job) => ({ ...job, pieces: job.pieces.map((task) => tasks.get(keyOf(task)) ?? task) }));
  }, [read, last, facts]);
  const marks = useMemo(() => ({ done: new Set(done), kept: new Set(keeps), looked: new Set(looked) }), [done, keeps, looked]);
  const asked = useMemo(
    () => [...rescues([...Object.values(heard).flatMap(({ lines }) => lines.flatMap((line) => (line.by === "you" ? [{ text: line.text, at: line.ts }] : []))), ...handed.map(({ title, at }) => ({ text: title, at }))])],
    [heard, handed],
  );
  const before = useLast(client, "rescued", read === undefined ? undefined : asked);
  const rescued = useMemo(() => new Map([...(before ?? []), ...asked].sort(([, a], [, b]) => a - b)), [before, asked]);
  return {
    jobs,
    current: current && read !== undefined,
    rescued,
    hand: useCallback((one: Handed) => addHanded([one]), [addHanded]),
    settle: useCallback(
      (those: readonly Job[]) => {
        const stamps = those.map(stamp);
        dropKept((one) => stamps.includes(one));
        addDone(stamps);
      },
      [addDone, dropKept],
    ),
    keep: useCallback(
      (job: Job) => {
        dropDone((one) => one === stamp(job));
        addKept([stamp(job)]);
      },
      [addKept, dropDone],
    ),
    look: useCallback((job: Job) => addLooked([stamp(job)]), [addLooked]),
    markOf: useCallback((job: Job) => ({ done: marks.done.has(stamp(job)), kept: marks.kept.has(stamp(job)), looked: marks.looked.has(stamp(job)) }), [marks]),
  };
}

/** The helper model reads the newest answers, not a whole week's at once. */
const READS = 24;
/** The work by where it belongs: under way, finished but still asking something of you, or simply finished. */
function useSorted({ jobs, markOf, rescued }: Work, now: number) {
  const ended = useMemo(() => jobs?.filter((job) => job.state !== "open") ?? [], [jobs]);
  const unsure = useMemo(() => ended.flatMap((job) => (job.answer !== undefined && reasonOf(job, { ...markOf(job), rescued, asks: () => true }) === "asks" ? [job.answer] : [])).slice(0, READS), [ended, markOf, rescued]);
  const askOf = useAsks(unsure);
  const sorted = ended.map((job) => ({ job, reason: reasonOf(job, { ...markOf(job), rescued, asks: (answer) => askOf(answer) !== "" }) }));
  const completed = sorted.flatMap(({ job, reason }) => {
    const { done, looked } = markOf(job);
    return reason === undefined ? [{ job, isNew: !done && !looked && !job.passed && now - job.endedAt < DAY }] : [];
  });
  return {
    under: jobs?.filter((job) => job.state === "open") ?? [],
    look: sorted.flatMap(({ job, reason }) => (reason === undefined ? [] : [{ job, reason, ask: reason === "asks" ? askOf(job.answer!) : "" }])),
    completed,
    news: completed.filter((one) => one.isNew).length,
  };
}
const newAnswers = (count: number) => `${count} new ${count === 1 ? "answer" : "answers"}`;

const ITEMS = ["message", "data", "error"];
/** A conversation's history comes 200 entries at a time. This is a week of heavy use, and a bound on what one screen reads. */
const PAGES = 15;
/** A conversation, read back to the request before `reach.since`. */
function listenTo(client: Client, session: string) {
  const reach = perClient(client, `reach ${session}`, () => ({ since: Infinity }));
  const turnsOf = viewOf<Turn[]>(client, "workforce-roster", "sessionTurns", { sessionId: session }, { passing: true });
  const heard = conversationOf<Heard, Turn[]>(client, session, ITEMS, turnsOf, (feed) => {
    let pages = 0;
    let gaveUp = false;
    let reading = false;
    return (turns, had, again) => {
      const { items: all, historyLoaded, hasEarlier, error } = feed.getSnapshot();
      const items = historyLoaded ? (all as readonly Said[]) : undefined;
      const lines = (items ?? []).flatMap((item): Line[] => {
        // Some of it is written for the teammate alone.
        if (item.type !== "message" || item.itemVisibility?.client === false) return [];
        const text = (item.content ?? []).map((part) => (part.type === "output_text" ? (part.text ?? "") : "")).join("").trim();
        const by = item.role === "assistant" ? "teammate" : item.role === "user" && item.agentName === undefined ? "you" : undefined;
        return by === undefined || item.requestId === undefined ? [] : [{ requestId: item.requestId, by, ts: item.ts ?? 0, text }];
      });
      if (items !== undefined && hasEarlier && !gaveUp && !lines.some((line) => line.by === "you" && line.ts <= reach.since)) {
        if (reading) return undefined;
        if (pages < PAGES) {
          pages += 1;
          reading = true;
          const read = (ok: boolean) => {
            reading = false;
            gaveUp ||= !ok;
            again();
          };
          feed.loadEarlier().then(
            () => read(true),
            () => read(false),
          );
          return undefined;
        }
        gaveUp = true;
      }
      // One that can't be read has nothing in it, unless it was read before.
      if ((items === undefined && (error === null || had)) || (turns.value === undefined && turns.failed === undefined)) return undefined;
      return { lines, trail: trailOf(items ?? [], turns.value), from: hasEarlier ? (items?.[0]?.ts ?? 0) : 0 };
    };
  });
  return { heard, reach };
}
/** What was said in each of `open`, by conversation. */
function useHeard(client: Client, open: readonly { readonly session: string; readonly since: number }[]): Readonly<Record<string, Heard>> {
  const ids = open.map(({ session }) => session).join("\n");
  const sessions = useMemo(() => (ids === "" ? [] : ids.split("\n")), [ids]);
  const sources = useMemo(() => sessions.map((session) => listenTo(client, session).heard), [client, sessions]);
  useEffect(() => {
    for (const { session, since } of open) {
      const { heard, reach } = listenTo(client, session);
      if (since >= reach.since) continue;
      reach.since = since;
      heard.look();
    }
  }, [client, open]);
  const reads = useSources(sources);
  return useMemo(() => Object.fromEntries(sessions.flatMap((session, at) => (reads[at]?.value === undefined ? [] : [[session, reads[at].value]]))), [sessions, reads]);
}

interface Props extends Partial<WorkstationLinks> {
  readonly work: Work;
  readonly facts: Facts;
  readonly desks: readonly Desk[];
  readonly now: number;
  /** Takes an answer in the sample. */
  readonly play?: (answer: string) => void;
  /** Whether everything was read, so that what isn't here isn't there. */
  readonly checked: boolean;
  /** What other plugins have for you, and how one is put aside or brought back. */
  readonly offerings?: readonly Offering[];
  readonly onOfferAside?: (flow: string, id: string, away: boolean) => void;
  /** Moves a question out of the list, or back into it. */
  readonly onAside?: (id: string, away: boolean) => void;
}
/** As many finished cards as show before you ask for more. */
const SHOWN = 10;
/** As many completed ones as show before you ask for more. They are a line each. */
const LINES = 6;
const NONE: readonly Offering[] = [];
export function WorkList({ work, facts, desks, now, checked, play, onAside, offerings = NONE, onOfferAside, openPage, openTask, openTeammate }: Props) {
  const [away, setAway] = useLeft("aside", false);
  const [most, setMost] = useLeft("most", SHOWN);
  const [lines, setLines] = useLeft("lines", LINES);
  const aside = facts.aside ?? [];
  const offered = offerings.filter((one) => one.offers.length > 0 || one.failed !== undefined);
  const offersAside = offerings.flatMap((from) => from.aside.map((one) => ({ from, one })));
  const needs = countOf(offerings);
  const { jobs, hand } = work;
  const { under, look, completed, news } = useSorted(work, now);
  const asks = desks.flatMap((desk) => desk.asks.map((one) => ({ ...one, who: desk.who })));
  const list = useRef<HTMLDivElement>(null);
  // The card moves to what is under way, so the keyboard stays with the list.
  const onHand = (one: Handed) => {
    hand(one);
    list.current?.focus({ preventScroll: true });
  };
  const shared = { team: facts.team, now, openTask, openTeammate, onHand, rescued: work.rescued };
  // The button that was pressed goes with its card, so the keyboard stays with the list.
  const settle = (those: readonly Job[]) => {
    work.settle(those);
    list.current?.focus({ preventScroll: true });
  };
  // A question that goes takes the keyboard with it. It stays with the list, not in the next field: what you were writing must not land in another question.
  const inside = useRef(false);
  const waiting = asks.map(({ ask }) => ask.id).join();
  useEffect(() => {
    if (inside.current && (document.activeElement === null || document.activeElement === document.body)) list.current?.focus({ preventScroll: true });
  }, [waiting]);
  const putAway = (id: string, gone: boolean) => {
    onAside?.(id, gone);
    list.current?.focus({ preventScroll: true });
  };
  const reading = jobs === undefined;
  const nothing = !reading && asks.length + offered.length + offersAside.length + under.length + look.length + completed.length + aside.length === 0;
  return (
    <div className="of-work" ref={list} tabIndex={-1} onFocus={() => (inside.current = true)} onBlur={(event) => (inside.current = event.relatedTarget === null)} data-empty={nothing || undefined}>
      <div className="of-column">
      {asks.length + offered.length === 0 ? null : (
        <Section title="Needs you" count={asks.length + needs}>
          {asks.map(({ ask, task, who }) => (
            <li key={ask.id} className="of-card" data-tone="needs">
              <Who who={who} note={`waiting ${span(now - ask.openedAt)}`} />
              <Question aside={onAside === undefined ? null : (
                  <Button look="quiet" className="of-last" aria-label={`Set aside the question from ${who.name}`} onClick={() => putAway(ask.id, true)}>
                    Set aside
                  </Button>
                )} ask={ask} about={task} request={jobs?.find((job) => job.asks.includes(ask.id))?.title} name={who.name} sample={false} play={play} blocks={task === undefined ? 0 : behind(task, facts.tasks)} openTask={openTask} openTeammate={openTeammate} />
            </li>
          ))}
          {offered.map((from) => (
            <Offered
              key={from.flow}
              from={from}
              openPage={openPage}
              onAside={(id) => {
                onOfferAside?.(from.flow, id, true);
                list.current?.focus({ preventScroll: true });
              }}
            />
          ))}
        </Section>
      )}
      {look.length === 0 ? null : (
        <Section
          title="Worth a look"
          count={look.length}
          action={
            look.length < 2 ? null : (
              <Button look="quiet" onClick={() => settle(look.map(({ job }) => job))}>
                Mark all done
              </Button>
            )
          }
        >
          {look.slice(0, most).map(({ job, reason, ask }) => (
            <Finished key={job.key} job={job} reason={reason} ask={ask} onDone={() => settle([job])} {...shared} />
          ))}
          {look.length <= most ? null : (
            <li>
              <Button onClick={() => setMost(most + SHOWN)}>Show {Math.min(SHOWN, look.length - most)} more</Button>
            </li>
          )}
        </Section>
      )}
      {aside.length + offersAside.length === 0 ? null : (
        <Section
          title="Set aside"
          count={aside.length + offersAside.length}
          action={
            <Button look="quiet" aria-expanded={away} aria-label={`${away ? "Hide" : "Show"} what is set aside`} onClick={() => setAway(!away)}>
              {away ? "Hide" : "Show"}
            </Button>
          }
        >
          {away
            ? aside.map(({ ask, held, left }) => (
                <li key={ask.id} className="of-card" data-tone="read">
                  <Who who={facts.team.find((one) => one.id === ask.detail?.workerId)} note={`waiting ${span(now - ask.openedAt)}`} name={held === null ? undefined : (facts.tasks.find((task) => isAbout({ task: held }, task))?.title ?? "A task")} />
                  {left ? <p className="of-quiet">Whoever asked this isn’t on your team any more, so it no longer counts as needing you.</p> : null}
                  <Asked ask={ask} id={`of-aside-${ask.id}`} />
                  {left ? null : (
                    <div className="of-people">
                      <Button onClick={() => putAway(ask.id, false)}>Bring back</Button>
                    </div>
                  )}
                </li>
              ))
            : null}
          {away
            ? offersAside.map(({ from, one }) => (
                <li key={`${from.flow}/${one.id}`} className="of-card" data-tone="read">
                  <p className="of-who">
                    <strong>{one.title}</strong>
                    <span>{from.name}</span>
                  </p>
                  <div className="of-people">
                    <Button aria-label={`Bring back ${one.title}`} onClick={() => onOfferAside?.(from.flow, one.id, false)}>
                      Bring back
                    </Button>
                  </div>
                </li>
              ))
            : null}
        </Section>
      )}
        {reading ? <Shapes of="cards" most={asks.length + offered.length > 0 ? 1 : 2} /> : asks.length + offered.length + look.length > 0 || nothing ? null : <p className="of-quiet of-spare">{checked ? "Nothing needs you right now." : <Checking />}</p>}
      </div>
      <div className="of-column">
      {under.length === 0 ? null : (
        <Section title="Under way" count={under.length}>
          {under.map((job) => (
            <Going key={job.key} job={job} facts={facts} {...shared} />
          ))}
        </Section>
      )}
      {completed.length === 0 ? null : (
        <Section title="Recently completed" count={completed.length} rows>
          {completed.slice(0, lines).map(({ job, isNew }) => (
            <Completed
              key={job.key}
              job={job}
              isNew={isNew}
              onOpen={() => work.look(job)}
              onKeep={() => {
                work.keep(job);
                list.current?.focus({ preventScroll: true });
              }}
              {...shared}
            />
          ))}
          {completed.length <= lines ? null : (
            <li>
              <Button look="quiet" onClick={() => setLines(lines + SHOWN)}>
                Show {Math.min(SHOWN, completed.length - lines)} more
              </Button>
            </li>
          )}
        </Section>
      )}
        {reading ? <Shapes of="rows" /> : under.length + completed.length > 0 || nothing ? null : <p className="of-quiet of-spare">{checked ? "Nothing else is under way." : <Checking />}</p>}
      </div>
      {nothing ? <p className="of-quiet of-nothing">{checked ? "Nothing is open. Questions from your team, finished work and work under way all show up here, whichever conversation they are in." : <Checking />}</p> : null}
      <Announce>{[...(asks.length + needs > 0 ? [`${asks.length + needs} waiting for you.`] : []), ...(look.length > 0 ? [`${look.length} worth a look.`] : []), ...(news > 0 ? [`${newAnswers(news)}.`] : [])].join(" ")}</Announce>
    </div>
  );
}

/** Instead of saying there is nothing, while that is only what it was last time. Seen when it takes a while. */
export const Checking = () => <span className="of-checking">Checking for anything new</span>;

/** The work in one line. */
export function WorkLine({ work, desks, offerings = NONE, now, checked }: { work: Work; checked: boolean; desks: readonly Desk[]; offerings?: readonly Offering[]; now: number }) {
  const { under, look, news } = useSorted(work, now);
  const needs = desks.reduce((sum, desk) => sum + desk.asks.length, countOf(offerings));
  const parts = [...(needs > 0 ? [needs === 1 ? "1 needs you" : `${needs} need you`] : []), ...(look.length > 0 ? [`${look.length} worth a look`] : []), ...(news > 0 ? [newAnswers(news)] : []), ...(under.length > 0 ? [`${under.length} under way`] : [])];
  return <h2>{parts.length > 0 ? parts.join(", ") : !checked || work.jobs === undefined ? "Your team’s work" : "All clear"}</h2>;
}

export function Section({ title, count, action, rows, children }: { title: string; count: number; action?: ReactNode; rows?: boolean; children: ReactNode }) {
  return (
    <section className="of-section" aria-label={title}>
      <header>
        <h3>
          {title} <span>{count}</span>
        </h3>
        {action}
      </header>
      <ul data-rows={rows}>{children}</ul>
    </section>
  );
}

const Who = ({ who, note, name = who?.name ?? "Someone who left" }: { who: Teammate | undefined; note: string; name?: string }) => (
  <p className="of-who">
    {who === undefined ? null : <Face who={who} />}
    <strong>{titleOf(name)}</strong>
    <span>{note}</span>
  </p>
);

interface CardProps extends Partial<WorkstationLinks> {
  readonly job: Job;
  readonly team: readonly Teammate[];
  readonly now: number;
  readonly onHand: Work["hand"];
  readonly rescued: Work["rescued"];
}
/** Someone who isn't on the team now still has an id made of words, such as `teammates.claude-code`. */
export const nameIn = (team: readonly Teammate[], id: string) => {
  const words = /(?:^|\.)([a-z]+(?:-[a-z]+)*)$/.exec(id)?.[1];
  return team.find((one) => one.id === id)?.name ?? words?.replace(/(^|-)([a-z])/g, (_, gap: string, first: string) => `${gap === "" ? "" : " "}${first.toUpperCase()}`) ?? "someone who left";
};

/** What you said about it since, so the answer under it makes sense. */
const Then = ({ job: { then, title } }: { job: Job }) => (then === undefined || then.text === title ? null : <p className="of-then">{then.rescue ? "You asked for what failed to be sorted out." : `You then said: “${titleOf(then.text)}”`}</p>);

/** What you asked for, as a heading. A long one shows its first words, and all of it on request. */
const JobTitle = ({ id, text }: { id: string; text: string }) => (
  <>
    <h4 className="of-job">{titleOf(text)}</h4>
    <FullRequest id={id} text={text} />
  </>
);
function FullRequest({ id, text }: { id: string; text: string }) {
  const [open, setOpen] = useLeft(`request.${id}`, false);
  // Its first words end in dots when there is more. So may what you wrote, or a title that was cut before it got here.
  const more = titleOf(text) !== plain(text);
  return (
    <>
      {more ? (
        <button type="button" className="of-link of-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide the full request" : "Show the full request"}
        </button>
      ) : null}
      {open ? <Rich text={text} /> : null}
    </>
  );
}

/** More pieces than this that are through are counted, and listed on request. */
const FEW = 3;
/** The pieces that are through in one line, such as "1 done, 4 failed". */
const tally = (pieces: readonly Task[]) =>
  ["done", "failed", "cancelled"]
    .map((status) => [pieces.filter((task) => task.status === status).length, ENDING[status]!.toLowerCase()] as const)
    .filter(([count]) => count > 0)
    .map(([count, word]) => `${count} ${word}`)
    .join(", ");

/** Work that is still going: each piece, who has it, and where it stands. */
function Going({ job, facts, team, now, openTask, onHand, rescued }: CardProps & { facts: Facts }) {
  const [all, setAll] = useLeft(`pieces.${job.key}`, false);
  const through = job.pieces.filter((task) => !isOpen(task));
  const done = through.length;
  const folds = done > FEW;
  const word = (task: Task) => {
    if (facts.waiting.some((one) => isAbout(one, task))) return ["Waiting for you", "needs"];
    if (facts.aside?.some(({ held }) => isAbout({ task: held }, task))) return ["You set it aside", ""];
    if (isSilent(task, now)) return [`Not responding for ${span(now - (task.updatedAt ?? now))}`, "bad"];
    if (task.status === "running") return [`At work for ${span(now - (task.startedAt ?? now))}`, "working"];
    return task.status === "queued" ? ["Up next", ""] : task.status === "waiting" ? ["On hold", ""] : [ENDING[task.status] ?? task.status, task.status === "failed" ? "bad" : "done"];
  };
  return (
    <li className="of-card">
      <JobTitle id={job.key} text={job.title} />
      <p className="of-quiet">
        {nameIn(team, job.lead)} · {job.asks.length > 0 ? "waiting for your answer" : job.pieces.length === 0 ? "thinking" : done === job.pieces.length ? "putting it together" : `${done} of ${job.pieces.length} done`} · asked {span(now - job.askedAt)} ago
      </p>
      <Then job={job} />
      {job.pieces.length === 0 ? null : (
        <ul className="of-pieces">
          {job.pieces.map((task) => {
            if (folds && !all && !isOpen(task)) return null;
            const [text, tone] = word(task) as [string, string];
            return (
              <li key={keyOf(task)}>
                <TaskTitle task={task} openTask={openTask} />
                <span className="of-quiet">{nameIn(team, to(task))}</span>
                <span className="of-stand" data-tone={tone}>
                  {text}
                </span>
                {isSilent(task, now) ? <Rescue task={task} team={team} sample={false} silent of={job.key} onHand={onHand} askedAt={rescued.get(task.id)} /> : null}
              </li>
            );
          })}
          {folds ? (
            <li>
              <span className="of-quiet">{tally(through)}</span>
              <Button look="quiet" aria-expanded={all} aria-label={`${all ? "Hide" : "Show"} the pieces that are through`} onClick={() => setAll(!all)}>
                {all ? "Hide" : "Show"}
              </Button>
            </li>
          ) : null}
        </ul>
      )}
    </li>
  );
}

/** A small line drawing in front of a button's words. */
const Glyph = ({ d }: { d: string }) => (
  <svg className="of-glyph" viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} />
  </svg>
);

/** More people than this are counted, not named or drawn. */
const NAMED = 3;
/** The pieces the work was made from, as one line with the faces of who made them. The pieces and their results are under it. */
function MadeFrom({ id, pieces, team, openTask }: { id: string; pieces: readonly Task[]; team: readonly Teammate[]; openTask: CardProps["openTask"] }) {
  const [open, setOpen] = useLeft(`made.${id}`, false);
  const [shown, setShown] = useLeft<string | undefined>(`result.${id}`, undefined);
  const ids = [...new Set(pieces.map(to))];
  // One left over is named as well: "and 1 more" is no shorter.
  const those = ids.length === NAMED + 1 ? ids : ids.slice(0, NAMED);
  const more = ids.length - those.length;
  const names = those.map((id) => nameIn(team, id));
  // What didn't make it into the answer is said without opening anything.
  const missing = (["failed", "cancelled"] as const).flatMap((status) => {
    const count = pieces.filter((task) => task.status === status).length;
    return count === 0 ? [] : [{ status, text: `${count} ${status}` }];
  });
  return (
    <div className="of-made">
      <button type="button" className="of-made-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="of-faces">
          {those.map((id) => {
            const who = team.find((one) => one.id === id);
            return who === undefined ? null : <Face key={id} who={who} />;
          })}
        </span>
        <span>
          Made from {pieces.length === 1 ? "1 piece" : `${pieces.length} pieces`} · {names.join(", ")}
          {more > 0 ? ` and ${more} more` : ""}
          {missing.map(({ status, text }) => (
            <Fragment key={status}>
              {" · "}
              <span className={status === "failed" ? "of-lost" : undefined}>{text}</span>
            </Fragment>
          ))}
        </span>
        <Glyph d="M4 6.500l4 4 4-4" />
      </button>
      {open ? (
        <ul className="of-pieces" aria-label="Made from">
          {pieces.map((task) => (
            <li key={keyOf(task)}>
              <TaskTitle task={task} openTask={openTask} />
              <span className="of-quiet">{nameIn(team, to(task))}</span>
              {task.status === "done" && task.run !== null ? (
                <Button look="quiet" aria-expanded={shown === keyOf(task)} aria-label={`${shown === keyOf(task) ? "Hide" : "Read"} the result of ${titleOf(task.title)}`} onClick={() => setShown(shown === keyOf(task) ? undefined : keyOf(task))}>
                  {shown === keyOf(task) ? "Hide" : "Read"}
                </Button>
              ) : (
                <span className="of-stand" data-tone={task.status === "failed" ? "bad" : "done"}>
                  {ENDING[task.status]}
                </span>
              )}
              {shown === keyOf(task) ? <Result conversation={task.run!.sessionId} turn={task.run!.requestId} /> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Work that is through and still wants something from you. A long answer starts as one line. Its buttons are in the same place either way. */
function Finished({ job, reason, ask, onDone, ...rest }: CardProps & { reason: Reason; ask: string; onDone: () => void }) {
  // Not when it came to nothing: asking again is what matters then.
  const long = job.answer !== undefined && job.state !== "lost" && isLong(job.answer);
  const [open, setOpen] = useLeft(`answer.${job.key}`, false);
  return (
    <li className="of-card">
      <JobTitle id={job.key} text={job.title} />
      <Who who={rest.team.find((one) => one.id === job.lead)} note={`${span(rest.now - job.endedAt)} ago`} />
      {ask === "" ? null : (
        <p className="of-ask">
          <span>It asks you</span>
          {ask}
        </p>
      )}
      {reason === "kept" ? <p className="of-quiet of-why">You kept this here.</p> : null}
      <Outcome job={job} folded={long && !open} {...rest}>
        {/* Asking again is what matters when nothing came of it. Otherwise it is being done with it. */}
        <Button look={job.state === "lost" ? undefined : "primary"} aria-label={`Done with ${titleOf(job.title)}`} onClick={onDone}>
          Done
        </Button>
        {long ? (
          <Button aria-expanded={open} aria-label={`${open ? "Show less" : "Show all"} of the answer to ${titleOf(job.title)}`} onClick={() => setOpen(!open)}>
            {open ? "Show less" : "Show all"}
          </Button>
        ) : null}
      </Outcome>
    </li>
  );
}

/** Work that is through and wants nothing from you: one line, which opens to all of it. */
function Completed({ job, isNew, onOpen, onKeep, ...rest }: CardProps & { isNew: boolean; onOpen: () => void; onKeep: () => void }) {
  const [open, setOpen] = useLeft(`row.${job.key}`, () => hasDraft(`change.${job.key}`));
  const lead = rest.team.find((one) => one.id === job.lead);
  // What was said before the pieces were through doesn't say how they ended.
  const ending = job.answer === undefined || job.early ? tally(job.pieces) : undefined;
  return (
    <li>
      <h4>
        <button
          type="button"
          className="of-row"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
            onOpen();
          }}
        >
          <strong>{titleOf(job.title)}</strong>
          {isNew ? <em>New</em> : null}
          <span>{span(rest.now - job.endedAt)} ago</span>
          <Glyph d="M4 6.500l4 4 4-4" />
        </button>
      </h4>
      {open ? (
        <div className="of-opened">
          <FullRequest id={job.key} text={job.title} />
          <Who who={lead} note="" />
          <Outcome job={job} {...rest}>
            <Button aria-label={`Keep ${titleOf(job.title)} in sight`} onClick={onKeep}>
              Keep in sight
            </Button>
          </Outcome>
        </div>
      ) : ending !== undefined ? (
        <p className="of-quiet of-short">{ending === "" ? "Ended" : ending}</p>
      ) : (
        <Short text={job.answer!} />
      )}
    </li>
  );
}
/** An answer in a line. */
const Short = ({ text }: { text: string }) => <p className="of-quiet of-short">{useSummary(text) ?? gist(text, 160)}</p>;

/** What came of it: the answer, the pieces it was made from, and what you can do with it. `children` are its first buttons. */
function Outcome({ job, team, onHand, openTask, openTeammate, rescued, folded = false, children }: CardProps & { folded?: boolean; children: ReactNode }) {
  const lead = team.find((one) => one.id === job.lead);
  const [asking, setAsking] = useState(() => hasDraft(`change.${job.key}`));
  // One that was sorted out is listed as failed, and the answer says the rest.
  const failed = job.state === "lost" ? job.pieces.filter((task) => task.status === "failed") : unresolved(job, rescued);
  return (
    <>
      <Then job={job} />
      {job.state === "lost" ? (
        <p className="of-lost">
          {job.why === undefined ? "No reply came back. The app may have stopped partway." : `${lead?.name ?? "Your teammate"} couldn’t answer: ${job.why}`} Ask again below.{job.answer === undefined ? "" : " This is the answer from before."}
        </p>
      ) : null}
      {job.state !== "lost" && (job.answer === undefined || job.early) ? <p className="of-quiet">{job.early ? "The work ended without a closing word. This was said before:" : "The work ended without a closing word."}</p> : null}
      {job.answer === undefined ? null : folded ? <Gist text={job.answer} /> : <Rich text={job.answer} />}
      {job.pieces.length === 0 || folded ? null : <MadeFrom id={job.key} pieces={job.pieces} team={team} openTask={openTask} />}
      {failed.map((task) => (
        <Rescue key={keyOf(task)} task={task} team={team} sample={false} silent={false} of={job.key} onHand={onHand} askedAt={job.state === "lost" ? undefined : rescued.get(task.id)} />
      ))}
      <div className="of-people">
        {children}
        {lead?.talks ? (
          <Button look={job.state === "lost" ? "primary" : undefined} aria-expanded={asking} onClick={() => setAsking(!asking)}>
            {job.state === "lost" ? "Ask again" : "Ask for a change"}
          </Button>
        ) : null}
        <span className="of-right">
          {job.answer === undefined ? null : <Copy text={job.answer} />}
          {openTeammate === undefined || !lead?.talks ? null : (
            <Button look="quiet" onClick={() => openTeammate(job.lead)}>
              <Glyph d="M3 3.5h10v7H7L4 13v-2.500H3z" />
              Open conversation
            </Button>
          )}
        </span>
      </div>
      {asking && lead !== undefined ? (
        <Change
          job={job}
          name={lead.name}
          onSent={(one) => {
            setAsking(false);
            onHand(one);
          }}
        />
      ) : null}
    </>
  );
}

function Copy({ text }: { text: string }) {
  const [said, setSaid] = useState<string>();
  useEffect(() => {
    if (said === undefined) return;
    const timer = setTimeout(() => setSaid(undefined), 2_000);
    return () => clearTimeout(timer);
  }, [said]);
  return (
    <Button
      look="quiet"
      onClick={() =>
        void Promise.resolve(navigator.clipboard?.writeText(text) ?? Promise.reject(new Error())).then(
          () => setSaid("Copied"),
          () => setSaid("Couldn’t copy"),
        )
      }
    >
      <Glyph d="M6 6h7.500v7.500H6zM10 6V2.500H2.500V10H6" />
      <span aria-live="polite">{said ?? "Copy"}</span>
    </Button>
  );
}

/** What should be different. It goes to whoever put the work together, in the conversation that holds it. */
function Change({ job, name, onSent }: { job: Job; name: string; onSent: (one: Handed) => void }) {
  const client = useClient();
  const { busy, problem, run } = useSend();
  // Nothing came of it, so the same words go again, unless you change them.
  const again = job.state === "lost" && job.answer === undefined && job.pieces.length === 0;
  const [text, setText] = useDraft(`change.${job.key}`, job.state !== "lost" || job.then?.rescue ? "" : (job.then?.text ?? (again ? job.title : "Put the pieces together again.")));
  const send = (event: FormEvent) => {
    event.preventDefault();
    const message = text.trim();
    if (message === "" || busy) return;
    void run(async () => {
      const at = Date.now();
      const words = again ? message : changeOf(job, message);
      const sent = await messageTeammate(client, job.lead, words, { sessionId: job.session });
      setText("");
      onSent({ id: sent.requestId, session: sent.sessionId, lead: job.lead, title: words, at, of: job.key });
    });
  };
  return (
    <form className="of-talk" onSubmit={send}>
      <input className="wsp-field" autoFocus aria-label={`What should ${name} change?`} placeholder={`Tell ${name} what to change`} value={text} onChange={(event) => setText(event.target.value)} />
      <Button type="submit" look="primary" disabled={busy || text.trim() === ""}>
        {busy ? "Sending" : "Send"}
      </Button>
      {problem === undefined ? null : <p role="alert">{problem}</p>}
    </form>
  );
}
