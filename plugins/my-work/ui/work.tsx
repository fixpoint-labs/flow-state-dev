/** The office as a list of work: what needs you, what is ready to read, and what is under way. */
import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useClient, useSessionFeed } from "@flow-state-dev/react";
import { Announce, Button, messageTeammate, useLive, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import type { Office } from "./api";
import { changeOf, type Handed, isSilent, type Job, jobsOf, type Line, type Recorded, rescues, sessionsOf, type Trail, trailOf, type Turn } from "./jobs";
import { isLong, plain, titleOf } from "./gist";
import { hasDraft, useDraft, useKeptList } from "./kept";
import { Asked, ENDING, Gist, Long, Question, Rescue, Result, TaskTitle, useSend } from "./panel";
import { behind, type Facts, isAbout, isOpen, keyOf, LEAD, span, type Desk, type Task, type Teammate, to } from "./rules";
import { Rich } from "./rich";
import { Face } from "./stage";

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
  /** The conversations it is in, and since when to read each. */
  readonly sessions: readonly { readonly session: string; readonly since: number }[];
  /** When you last asked for each failed or silent task to be sorted out. */
  readonly rescued: ReadonlyMap<string, number>;
  readonly hear: (session: string, heard: Heard | undefined) => void;
  readonly hand: (one: Handed) => void;
  readonly read: (jobs: readonly Job[]) => void;
  readonly isRead: (job: Job) => boolean;
}
const stamp = (job: Job) => `${job.key}@${job.endedAt}`;

export function useWork({ facts, presence }: Office, now: number): Work {
  const [heard, setHeard] = useState<Readonly<Record<string, Heard>>>({});
  const [handed, addHanded] = useKeptList<Handed>("my-work.handed", 40);
  const [done, addDone] = useKeptList<string>("my-work.read", 400);
  const hear = useCallback(
    (session: string, next: Heard | undefined) =>
      setHeard((all) => {
        const { [session]: _, ...rest } = all;
        return next === undefined ? rest : { ...rest, [session]: next };
      }),
    [],
  );
  // What you set aside still belongs to its work. What was asked by someone who left has no work here.
  const loose = useMemo(() => [...(facts?.waiting.flatMap((one) => (one.task === null ? one.holds : [])) ?? []), ...(facts?.aside?.flatMap(({ ask, held, left }) => (left || held !== null ? [] : [ask])) ?? [])], [facts]);
  const home = presence[LEAD];
  const main = home?.conversation;
  const always = useMemo(
    () => [...(main === undefined ? [] : [{ session: main, lead: LEAD }]), ...loose.flatMap(({ source, detail }) => (source.sessionId == null ? [] : [{ session: source.sessionId, lead: detail?.workerId ?? LEAD }]))],
    [main, loose],
  );
  const open = useMemo(() => (facts === undefined ? [] : sessionsOf(facts.tasks, handed, now, always).slice(0, MOST)), [facts, handed, now, always]);
  const jobs = useMemo(() => {
    // Until the main conversation is known, what it holds isn't either.
    if (facts === undefined || (home === undefined && facts.team.some((one) => one.id === LEAD)) || open.some(({ session }) => heard[session] === undefined)) return undefined;
    return open
      .flatMap(({ session, lead }) => jobsOf({ session, lead, ...heard[session]!, tasks: facts.tasks, handed, asks: loose.filter((ask) => ask.source.sessionId === session).map((ask) => ({ id: ask.id, requestId: ask.source.requestId, at: ask.openedAt })) }, now))
      .sort((a, b) => b.endedAt - a.endedAt);
  }, [facts, loose, home, open, heard, handed, now]);
  const seen = useMemo(() => new Set(done), [done]);
  const rescued = useMemo(
    () => rescues([...Object.values(heard).flatMap(({ lines }) => lines.flatMap((line) => (line.by === "you" ? [{ text: line.text, at: line.ts }] : []))), ...handed.map(({ title, at }) => ({ text: title, at }))]),
    [heard, handed],
  );
  return {
    jobs,
    sessions: open,
    rescued,
    hear,
    hand: useCallback((one: Handed) => addHanded([one]), [addHanded]),
    read: useCallback((those: readonly Job[]) => addDone(those.map(stamp)), [addDone]),
    isRead: useCallback((job: Job) => seen.has(stamp(job)), [seen]),
  };
}

const ITEMS = ["message", "data", "error"];
/** A conversation's history comes 200 entries at a time. This is a week of heavy use, and a bound on what one screen reads. */
const PAGES = 15;
/** Follows one conversation for as long as it is drawn, and reads it back to the request before `since`. */
export function Listen({ session, since, hear }: { session: string; since: number; hear: Work["hear"] }) {
  const client = useClient();
  const feed = useSessionFeed(session, { client: client as never, itemTypes: ITEMS });
  const { value: turns, failed: noTurns } = useLive<Turn[]>("workforce-roster", "sessionTurns", { sessionId: session });
  const items = feed?.items as readonly Said[] | undefined;
  const unread = feed?.error != null;
  const lines = useMemo(
    () =>
      (items ?? []).flatMap((item): Line[] => {
        // Some of it is written for the teammate alone.
        if (item.type !== "message" || item.itemVisibility?.client === false) return [];
        const text = (item.content ?? []).map((part) => (part.type === "output_text" ? (part.text ?? "") : "")).join("").trim();
        const by = item.role === "assistant" ? "teammate" : item.role === "user" && item.agentName === undefined ? "you" : undefined;
        return by === undefined || item.requestId === undefined ? [] : [{ requestId: item.requestId, by, ts: item.ts ?? 0, text }];
      }),
    [items],
  );
  const pages = useRef(0);
  const [gaveUp, giveUp] = useState(false);
  const short = feed !== undefined && items !== undefined && feed.hasEarlier && !gaveUp && !lines.some((line) => line.by === "you" && line.ts <= since);
  const loadEarlier = feed?.loadEarlier;
  useEffect(() => {
    if (!short || loadEarlier === undefined) return;
    if (pages.current >= PAGES) return giveUp(true);
    pages.current += 1;
    loadEarlier().catch(() => giveUp(true));
  }, [short, items, loadEarlier]);
  const cut = feed?.hasEarlier ? (items?.[0]?.ts ?? 0) : 0;
  useEffect(() => {
    if (short || (items === undefined && !unread) || (turns === undefined && noTurns === undefined)) return;
    hear(session, { lines, trail: trailOf(items ?? [], turns), from: cut });
  }, [session, items, lines, turns, noTurns, unread, short, cut, hear]);
  useEffect(() => () => hear(session, undefined), [session, hear]);
  return null;
}

interface Props extends Partial<WorkstationLinks> {
  readonly work: Work;
  readonly facts: Facts;
  readonly desks: readonly Desk[];
  readonly now: number;
  /** Takes an answer in the sample. */
  readonly play?: (answer: string) => void;
  /** Moves a question out of the list, or back into it. */
  readonly onAside?: (id: string, away: boolean) => void;
}
/** As many finished cards as show before you ask for more. */
const SHOWN = 10;
export function WorkList({ work, facts, desks, now, play, onAside, openTask, openTeammate }: Props) {
  const [earlier, setEarlier] = useState(false);
  const [away, setAway] = useState(false);
  const [most, setMost] = useState(SHOWN);
  const aside = facts.aside ?? [];
  const { jobs, read, isRead, hand } = work;
  const asks = desks.flatMap((desk) => desk.asks.map((one) => ({ ...one, who: desk.who })));
  const under = jobs?.filter((job) => job.state === "open") ?? [];
  const ended = jobs?.filter((job) => job.state !== "open") ?? [];
  const ready = ended.filter((job) => !isRead(job));
  const past = ended.filter(isRead);
  const list = useRef<HTMLDivElement>(null);
  // The card moves to what is under way, so the keyboard stays with the list.
  const onHand = (one: Handed) => {
    hand(one);
    list.current?.focus({ preventScroll: true });
  };
  const shared = { team: facts.team, now, openTask, openTeammate, onHand, rescued: work.rescued };
  // The button that was pressed goes with its card, so the keyboard stays with the list.
  const settle = (those: readonly Job[]) => {
    read(those);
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
  const nothing = asks.length + under.length + ended.length + aside.length === 0;
  return (
    <div className="of-work" ref={list} tabIndex={-1} onFocus={() => (inside.current = true)} onBlur={(event) => (inside.current = event.relatedTarget === null)} data-empty={nothing || undefined}>
      <div className="of-column">
      {asks.length === 0 ? null : (
        <Section title="Needs you" count={asks.length}>
          {asks.map(({ ask, task, who }) => (
            <li key={ask.id} className="of-card" data-tone="needs">
              <Who who={who} note={`waiting ${span(now - ask.openedAt)}`}>
                {onAside === undefined ? null : (
                  <Button look="quiet" aria-label={`Set aside the question from ${who.name}`} onClick={() => putAway(ask.id, true)}>
                    Set aside
                  </Button>
                )}
              </Who>
              <Question ask={ask} about={task} request={jobs?.find((job) => job.asks.includes(ask.id))?.title} name={who.name} sample={false} play={play} blocks={task === undefined ? 0 : behind(task, facts.tasks)} openTask={openTask} openTeammate={openTeammate} />
            </li>
          ))}
        </Section>
      )}
      {ready.length === 0 ? null : (
        <Section
          title="Ready for you"
          count={ready.length}
          action={
            ready.length < 2 ? null : (
              <Button look="quiet" onClick={() => settle(ready)}>
                Mark all done
              </Button>
            )
          }
        >
          {ready.slice(0, most).map((job) => (
            <Finished key={job.key} job={job} onRead={() => settle([job])} {...shared} />
          ))}
          {ready.length <= most ? null : (
            <li>
              <Button onClick={() => setMost(most + SHOWN)}>Show {Math.min(SHOWN, ready.length - most)} more</Button>
            </li>
          )}
        </Section>
      )}
      {aside.length === 0 ? null : (
        <Section
          title="Set aside"
          count={aside.length}
          action={
            <Button look="quiet" aria-expanded={away} aria-label={`${away ? "Hide" : "Show"} what is set aside`} onClick={() => setAway(!away)}>
              {away ? "Hide" : "Show"}
            </Button>
          }
        >
          {away
            ? aside.map(({ ask, held, left }) => (
                <li key={ask.id} className="of-card" data-tone="read">
                  <Who who={facts.team.find((one) => one.id === ask.detail?.workerId)} note={`waiting ${span(now - ask.openedAt)}`} name={held === null ? undefined : (facts.tasks.find((task) => isAbout({ task: held }, task))?.title ?? "A task")}>
                    {left ? null : (
                      <Button look="quiet" onClick={() => putAway(ask.id, false)}>
                        Bring back
                      </Button>
                    )}
                  </Who>
                  {left ? <p className="of-quiet">Whoever asked this isn’t on your team any more, so it no longer counts as needing you.</p> : null}
                  <Asked ask={ask} id={`of-aside-${ask.id}`} />
                </li>
              ))
            : null}
        </Section>
      )}
        {asks.length + ready.length > 0 || nothing ? null : <p className="of-quiet of-spare">Nothing needs you right now.</p>}
      </div>
      <div className="of-column">
      {under.length === 0 ? null : (
        <Section title="Under way" count={under.length}>
          {under.map((job) => (
            <Going key={job.key} job={job} facts={facts} {...shared} />
          ))}
        </Section>
      )}
      {past.length === 0 ? null : (
        <Section
          title="Earlier"
          count={past.length}
          action={
            <Button look="quiet" aria-expanded={earlier} onClick={() => setEarlier(!earlier)}>
              {earlier ? "Hide" : "Show"}
            </Button>
          }
        >
          {earlier ? past.slice(0, 20).map((job) => <Finished key={job.key} job={job} {...shared} />) : null}
        </Section>
      )}
        {under.length + past.length > 0 || nothing ? null : <p className="of-quiet of-spare">Nothing else is under way.</p>}
      </div>
      {nothing && jobs !== undefined ? <p className="of-quiet of-nothing">Nothing is open. Questions from your team, finished work and work under way all show up here, whichever conversation they are in.</p> : null}
      <Announce>{[...(asks.length > 0 ? [`${asks.length} waiting for you.`] : []), ...(ready.length > 0 ? [`${ready.length} ready to read.`] : [])].join(" ")}</Announce>
    </div>
  );
}

/** The work in one line. */
export function WorkLine({ work, desks }: { work: Work; desks: readonly Desk[] }) {
  const needs = desks.reduce((sum, desk) => sum + desk.asks.length, 0);
  const ready = work.jobs?.filter((job) => job.state !== "open" && !work.isRead(job)).length ?? 0;
  const under = work.jobs?.filter((job) => job.state === "open").length ?? 0;
  const parts = [...(needs > 0 ? [needs === 1 ? "1 needs you" : `${needs} need you`] : []), ...(ready > 0 ? [`${ready} ready for you`] : []), ...(under > 0 ? [`${under} under way`] : [])];
  return <h2>{parts.length > 0 ? parts.join(", ") : work.jobs === undefined ? "Your team’s work" : "All clear"}</h2>;
}

function Section({ title, count, action, children }: { title: string; count: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="of-section" aria-label={title}>
      <header>
        <h3>
          {title} <span>{count}</span>
        </h3>
        {action}
      </header>
      <ul>{children}</ul>
    </section>
  );
}

const Who = ({ who, note, name = who?.name ?? "Someone who left", children }: { who: Teammate | undefined; note: string; name?: string; children?: ReactNode }) => (
  <p className="of-who">
    {who === undefined ? null : <Face who={who} />}
    <strong>{titleOf(name)}</strong>
    <span>{note}</span>
    {children}
  </p>
);

interface CardProps extends Partial<WorkstationLinks> {
  readonly job: Job;
  readonly team: readonly Teammate[];
  readonly now: number;
  readonly onHand: Work["hand"];
  readonly rescued: Work["rescued"];
}
const nameIn = (team: readonly Teammate[], id: string) => team.find((one) => one.id === id)?.name ?? "someone who left";

/** What you said about it since, so the answer under it makes sense. */
const Then = ({ job: { then, title } }: { job: Job }) => (then === undefined || then.text === title ? null : <p className="of-then">{then.rescue ? "You asked for what failed to be sorted out." : `You then said: “${titleOf(then.text)}”`}</p>);

/** What you asked for, as a heading. A long one shows its first words, and all of it on request. */
function JobTitle({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const title = titleOf(text);
  // Its first words end in dots when there is more. So may what you wrote, or a title that was cut before it got here.
  const more = title !== plain(text);
  return (
    <>
      <h4 className="of-job">{title}</h4>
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
  const [all, setAll] = useState(false);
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
      <JobTitle text={job.title} />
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
function MadeFrom({ pieces, team, openTask }: { pieces: readonly Task[]; team: readonly Teammate[]; openTask: CardProps["openTask"] }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<string>();
  const ids = [...new Set(pieces.map(to))];
  // One left over is named as well: "and 1 more" is no shorter.
  const those = ids.length === NAMED + 1 ? ids : ids.slice(0, NAMED);
  const more = ids.length - those.length;
  const names = those.map((id) => nameIn(team, id));
  // What didn't make it into the answer is said without opening anything.
  const missing = tally(pieces.filter((task) => task.status !== "done"));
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
          {missing === "" ? null : (
            <>
              {" · "}
              <span className="of-lost">{missing}</span>
            </>
          )}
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
                <Button look="quiet" aria-expanded={shown === keyOf(task)} aria-label={`${shown === keyOf(task) ? "Hide" : "Read"} the result of ${titleOf(task.title)}`} onClick={() => setShown((was) => (was === keyOf(task) ? undefined : keyOf(task)))}>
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

/** Work that is through: the answer first, then the pieces it was made from, and a way to ask for more. */
function Finished({ job, team, now, onHand, onRead, openTask, openTeammate, rescued }: CardProps & { onRead?: () => void }) {
  const lead = team.find((one) => one.id === job.lead);
  const [asking, setAsking] = useState(() => hasDraft(`change.${job.key}`));
  // A long answer starts as one line, with the pieces it was made from. Not when it came to nothing: asking again is what matters then.
  const long = job.answer !== undefined && job.state !== "lost" && isLong(job.answer);
  const [open, setOpen] = useState(false);
  const folded = long && !open;
  // Asking again is what matters when nothing came of it. Otherwise it is being done with it.
  const finish =
    onRead === undefined ? null : (
      <Button look={job.state === "lost" ? undefined : "primary"} aria-label={`Done with ${titleOf(job.title)}`} onClick={onRead}>
        Done
      </Button>
    );
  // One you had sorted out is listed as failed, and the answer says the rest.
  const failed = job.pieces.filter((task) => task.status === "failed" && (job.state === "lost" || !((rescued.get(task.id) ?? 0) >= (task.completedAt ?? 0))));
  return (
    <li className="of-card" data-tone={onRead === undefined ? "read" : undefined}>
      <JobTitle text={job.title} />
      <Who who={lead} note={`${span(now - job.endedAt)} ago`}>
        {long ? (
          <span className="of-people">
            <Button aria-expanded={open} aria-label={`${open ? "Close" : "Open"} the answer to ${titleOf(job.title)}`} onClick={() => setOpen(!open)}>
              {open ? "Close" : "Open"}
            </Button>
            {folded ? finish : null}
          </span>
        ) : null}
      </Who>
      <Then job={job} />
      {job.state === "lost" ? (
        <p className="of-lost">
          {job.why === undefined ? "No reply came back. The app may have stopped partway." : `${lead?.name ?? "Your teammate"} couldn’t answer: ${job.why}`} Ask again below.{job.answer === undefined ? "" : " This is the answer from before."}
        </p>
      ) : null}
      {job.state !== "lost" && (job.answer === undefined || job.early) ? <p className="of-quiet">{job.early ? "The pieces are through, but nothing was said about them since. This was said before:" : "The pieces are through. Nothing was said about them together."}</p> : null}
      {job.answer === undefined ? null : folded ? <Gist text={job.answer} /> : long ? <Rich text={job.answer} /> : <Long text={job.answer} />}
      {job.pieces.length === 0 || folded ? null : <MadeFrom pieces={job.pieces} team={team} openTask={openTask} />}
      {failed.map((task) => (
        <Rescue key={keyOf(task)} task={task} team={team} sample={false} silent={false} of={job.key} onHand={onHand} askedAt={job.state === "lost" ? undefined : rescued.get(task.id)} />
      ))}
      {folded ? null : (
        <div className="of-people">
          {finish}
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
      )}
      {asking ? (
        <Change
          job={job}
          name={lead!.name}
          onSent={(one) => {
            setAsking(false);
            onHand(one);
          }}
        />
      ) : null}
    </li>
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
