/** The office as a list of work: what needs you, what is ready to read, and what is under way. */
import { type FormEvent, type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSessionFeed } from "@flow-state-dev/react";
import { type Office, useKeptList } from "./api";
import { type Handed, isSilent, type Job, jobsOf, type Line, sessionsOf, type Trail } from "./jobs";
import { ENDING, Long, Question, Rescue, Result, TaskTitle, useSend } from "./panel";
import { behind, type Facts, isAbout, isOpen, keyOf, span, type Desk, type Task, type Teammate, to } from "./rules";
import { type Links, messageTeammate, usePageClient } from "./shared/page";
import { Announce, Button } from "./shared/parts";
import { Face } from "./stage";

/** Reading more conversations than this at once would keep the browser busy for old news. */
const MOST = 12;
interface Heard {
  readonly lines: readonly Line[];
  readonly trail: Trail;
}
type Said = { type: string; dataType?: string; value?: { taskId?: string }; requestId?: string; role?: string; ts?: number; agentName?: string; content?: readonly { type: string; text?: string }[] };

/** Every piece of work you asked for in the past week, and which of the finished ones you have read. */
export interface Work {
  readonly jobs: readonly Job[] | undefined;
  readonly sessions: readonly string[];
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
  const open = useMemo(() => (facts === undefined ? [] : sessionsOf(facts.tasks, handed, now).slice(0, MOST)), [facts, handed, now]);
  const key = open.map((one) => one.session).join("\n");
  const sessions = useMemo(() => (key === "" ? [] : key.split("\n")), [key]);
  const jobs = useMemo(() => {
    if (facts === undefined || open.some(({ session }) => heard[session] === undefined)) return undefined;
    const loose = facts.waiting.flatMap((one) => (one.task === null ? one.holds : []));
    const busy = new Set(Object.values(presence).flatMap((one) => one.busy));
    return open
      .flatMap(({ session, lead }) => jobsOf({ session, lead, ...heard[session]!, tasks: facts.tasks, handed, replying: busy.has(session), asks: loose.filter((ask) => ask.source.sessionId === session).map((ask) => ({ requestId: ask.source.requestId, at: ask.openedAt })) }, now))
      .sort((a, b) => b.endedAt - a.endedAt);
  }, [facts, presence, open, heard, handed, now]);
  const seen = useMemo(() => new Set(done), [done]);
  return {
    jobs,
    sessions,
    hear,
    hand: useCallback((one: Handed) => addHanded([one]), [addHanded]),
    read: useCallback((those: readonly Job[]) => addDone(those.map(stamp)), [addDone]),
    isRead: useCallback((job: Job) => seen.has(stamp(job)), [seen]),
  };
}

const SCROLLS = new Set(["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown", " ", "Tab"]);
/** Teammates keeps a sheet that is at its end at its end, so a result that arrives would move what you are reading. Only you move this list. */
function useOwnPlace(list: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const places = new Map<Element, number>();
    let yours = 0;
    const onAct = (event: Event) => {
      const inside = list.current?.contains(event.target as Node) ?? false;
      // A press in the list makes it longer or shorter. Only one outside it, on a scrollbar say, moves it.
      if (event instanceof KeyboardEvent ? SCROLLS.has(event.key) : event.type !== "pointerdown" || !inside) yours = Date.now() + 800;
    };
    const onScroll = ({ target }: Event) => {
      if (!(target instanceof Element) || list.current === null || !target.contains(list.current)) return;
      if (Date.now() < yours) {
        places.set(target, target.scrollTop);
        // A long glide is one act.
        yours = Math.max(yours, Date.now() + 150);
      } else target.scrollTop = places.get(target) ?? 0;
    };
    const acts = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
    for (const act of acts) document.addEventListener(act, onAct, { capture: true, passive: true });
    document.addEventListener("scroll", onScroll, true);
    return () => {
      for (const act of acts) document.removeEventListener(act, onAct, true);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [list]);
}

const ITEMS = ["message", "data"];
/** Follows one conversation for as long as it is drawn. */
export function Listen({ session, hear }: { session: string; hear: Work["hear"] }) {
  const client = usePageClient();
  const feed = useSessionFeed(session, { client: client as never, itemTypes: ITEMS });
  const items = feed?.items as readonly Said[] | undefined;
  const failed = feed?.error != null;
  useEffect(() => {
    if (items === undefined && !failed) return;
    const lines = (items ?? []).flatMap((item): Line[] => {
      if (item.type !== "message") return [];
      const text = (item.content ?? []).map((part) => (part.type === "output_text" ? (part.text ?? "") : "")).join("").trim();
      const by = item.role === "assistant" ? "teammate" : item.role === "user" && item.agentName === undefined ? "you" : undefined;
      return by === undefined || item.requestId === undefined ? [] : [{ requestId: item.requestId, by, ts: item.ts ?? 0, text }];
    });
    const filedIn: Record<string, string> = {};
    const about: Record<string, string> = {};
    for (const { dataType, value, requestId } of items ?? []) {
      if (value?.taskId === undefined || requestId === undefined) continue;
      // The first word of a task is from the turn that filed it.
      if (dataType === "task-change") filedIn[value.taskId] ??= requestId;
      if (dataType === "workforce:result") about[requestId] ??= value.taskId;
    }
    hear(session, { lines, trail: { filedIn, about } });
  }, [session, items, failed, hear]);
  useEffect(() => () => hear(session, undefined), [session, hear]);
  return null;
}

interface Props extends Links {
  readonly work: Work;
  readonly facts: Facts;
  readonly desks: readonly Desk[];
  readonly now: number;
}
export function WorkList({ work, facts, desks, now, openTask, openTeammate }: Props) {
  const [earlier, setEarlier] = useState(false);
  const { jobs, read, isRead, hand } = work;
  const asks = desks.flatMap((desk) => desk.asks.map((one) => ({ ...one, who: desk.who })));
  const under = jobs?.filter((job) => job.state === "open") ?? [];
  const ended = jobs?.filter((job) => job.state !== "open") ?? [];
  const ready = ended.filter((job) => !isRead(job));
  const past = ended.filter(isRead);
  const shared = { team: facts.team, now, openTask, openTeammate, onHand: hand };
  const list = useRef<HTMLDivElement>(null);
  useOwnPlace(list);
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
  const nothing = asks.length + under.length + ended.length === 0;
  return (
    <div className="of-work" ref={list} tabIndex={-1} onFocus={() => (inside.current = true)} onBlur={(event) => (inside.current = event.relatedTarget === null)} data-empty={nothing || undefined}>
      <div className="of-column">
      {asks.length === 0 ? null : (
        <Section title="Needs you" count={asks.length}>
          {asks.map(({ ask, task, who }) => (
            <li key={ask.id} className="of-card" data-tone="needs">
              <Who who={who} note={`waiting ${span(now - ask.openedAt)}`} />
              <Question ask={ask} about={task} name={who.name} sample={false} blocks={task === undefined ? 0 : behind(task, facts.tasks)} openTask={openTask} openTeammate={openTeammate} />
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
          {ready.map((job) => (
            <Finished key={job.key} job={job} onRead={() => settle([job])} {...shared} />
          ))}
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

const Who = ({ who, note }: { who: Teammate | undefined; note: string }) => (
  <p className="of-who">
    {who === undefined ? null : <Face who={who} />}
    <strong>{who?.name ?? "Someone who left"}</strong>
    <span>{note}</span>
  </p>
);

interface CardProps extends Links {
  readonly job: Job;
  readonly team: readonly Teammate[];
  readonly now: number;
  readonly onHand: Work["hand"];
}
const nameIn = (team: readonly Teammate[], id: string) => team.find((one) => one.id === id)?.name ?? "someone who left";

/** Work that is still going: each piece, who has it, and where it stands. */
function Going({ job, facts, team, now, openTask }: CardProps & { facts: Facts }) {
  const done = job.pieces.filter((task) => !isOpen(task)).length;
  const word = (task: Task) => {
    if (facts.waiting.some((one) => isAbout(one, task))) return ["Waiting for you", "needs"];
    if (isSilent(task, now)) return [`Not responding for ${span(now - (task.updatedAt ?? now))}`, "bad"];
    if (task.status === "running") return [`At work for ${span(now - (task.startedAt ?? now))}`, "working"];
    return task.status === "queued" ? ["Up next", ""] : task.status === "waiting" ? ["On hold", ""] : [ENDING[task.status] ?? task.status, task.status === "failed" ? "bad" : "done"];
  };
  return (
    <li className="of-card">
      <h4 className="of-job">{job.title}</h4>
      <p className="of-quiet">
        {nameIn(team, job.lead)} · {job.asks ? "waiting for your answer" : job.pieces.length === 0 ? "thinking" : done === job.pieces.length ? "putting it together" : `${done} of ${job.pieces.length} done`} · asked {span(now - job.at)} ago
      </p>
      {job.pieces.length === 0 ? null : (
        <ul className="of-pieces">
          {job.pieces.map((task) => {
            const [text, tone] = word(task) as [string, string];
            return (
              <li key={keyOf(task)}>
                <TaskTitle task={task} openTask={openTask} />
                <span className="of-quiet">{nameIn(team, to(task))}</span>
                <span className="of-stand" data-tone={tone}>
                  {text}
                </span>
                {isSilent(task, now) ? <Rescue task={task} team={team} sample={false} silent /> : null}
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

/** Work that is through: the answer first, then the pieces it was made from, and a way to ask for more. */
function Finished({ job, team, now, onHand, onRead, openTask, openTeammate }: CardProps & { onRead?: () => void }) {
  const lead = team.find((one) => one.id === job.lead);
  const [shown, setShown] = useState<string>();
  const [asking, setAsking] = useState(false);
  const failed = job.pieces.filter((task) => task.status === "failed");
  return (
    <li className="of-card" data-tone={onRead === undefined ? "read" : undefined}>
      <h4 className="of-job">{job.title}</h4>
      <Who who={lead} note={`${span(now - job.endedAt)} ago`} />
      {job.answer === undefined ? <p className="of-quiet">{job.state === "lost" ? "No reply came back. The app may have stopped partway. Ask again below." : "The pieces are done. Nothing was said about them together."}</p> : <Long text={job.answer} />}
      {job.pieces.length === 0 ? null : (
        <ul className="of-pieces" aria-label="Made from">
          {job.pieces.map((task) => (
            <li key={keyOf(task)}>
              <TaskTitle task={task} openTask={openTask} />
              <span className="of-quiet">{nameIn(team, to(task))}</span>
              {task.status === "done" && task.run !== null ? (
                <Button look="quiet" aria-expanded={shown === keyOf(task)} aria-label={`${shown === keyOf(task) ? "Hide" : "Read"} the result of ${task.title}`} onClick={() => setShown((was) => (was === keyOf(task) ? undefined : keyOf(task)))}>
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
      )}
      {failed.map((task) => (
        <Rescue key={keyOf(task)} task={task} team={team} sample={false} silent={false} />
      ))}
      <div className="of-people">
        {onRead === undefined ? null : (
          <Button aria-label={`Done with ${job.title}`} onClick={onRead}>
            Done
          </Button>
        )}
        {lead?.talks ? (
          <Button look="quiet" aria-expanded={asking} onClick={() => setAsking(!asking)}>
            {job.state === "lost" ? "Ask again" : "Ask for a change"}
          </Button>
        ) : null}
        {job.answer === undefined ? null : <Copy text={job.answer} />}
        {openTeammate === undefined || !lead?.talks ? null : (
          <Button look="quiet" onClick={() => openTeammate(job.lead)}>
            Open conversation
          </Button>
        )}
      </div>
      {asking ? (
        <Change
          job={job}
          name={lead!.name}
          onSent={(one) => {
            onHand(one);
            onRead?.();
            setAsking(false);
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
      <span aria-live="polite">{said ?? "Copy"}</span>
    </Button>
  );
}

/** Your words about an answer. Sent as yours, so it quotes only what you wrote yourself, never what a teammate did. */
function aboutAnswer({ title, yours, pieces }: Job, message: string): string {
  const which = yours ? `to my request “${title.length > 200 ? `${title.slice(0, 200).trimEnd()}…` : title}”` : `about task ${pieces[0]!.id}`;
  return `This is about your answer ${which}. Change that answer, not the request: ${message}`;
}
/** What should be different. It goes to whoever put the work together, in the conversation that holds it. */
function Change({ job, name, onSent }: { job: Job; name: string; onSent: (one: Handed) => void }) {
  const client = usePageClient();
  const { busy, problem, run } = useSend();
  const [text, setText] = useState(job.state === "lost" ? job.title : "");
  const send = (event: FormEvent) => {
    event.preventDefault();
    const message = text.trim();
    if (message === "" || busy) return;
    void run(async () => {
      const at = Date.now();
      const sent = await messageTeammate(client, job.lead, job.state === "lost" ? message : aboutAnswer(job, message), job.session);
      onSent({ id: sent.requestId, session: sent.sessionId, lead: job.lead, title: message, at });
    });
  };
  return (
    <form className="of-talk" onSubmit={send}>
      <input className="of-field" autoFocus aria-label={`What should ${name} change?`} placeholder={`Tell ${name} what to change`} value={text} onChange={(event) => setText(event.target.value)} />
      <Button type="submit" look="primary" disabled={busy || text.trim() === ""}>
        {busy ? "Sending" : "Send"}
      </Button>
      {problem === undefined ? null : <p role="alert">{problem}</p>}
    </form>
  );
}
