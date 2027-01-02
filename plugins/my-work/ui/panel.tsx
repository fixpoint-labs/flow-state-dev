/** A desk, opened: what waits on you, what its teammate is doing, what comes next, what it finished, and a way to talk to it. */
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useClient, useSessionFeed } from "@flow-state-dev/react";
import { Button, Problem, errorText, messageTeammate, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { type Answer, answer, answerableHere, canSkip, isTyped, type Presence } from "./api";
import { type Handed, rescueOf } from "./jobs";
import { useDraft } from "./kept";
import { gist, isLong, reviewOf, titleOf } from "./gist";
import { Rich } from "./rich";
import { useLastText, useLeft } from "./store";
import { useSummary } from "./summaries";
import { type Desk, from, keyOf, LEAD, span, type Task, type Teammate, to } from "./rules";
import { Face, stateWord } from "./stage";

interface Props extends Partial<WorkstationLinks> {
  readonly desk: Desk;
  readonly team: readonly Teammate[];
  readonly presence?: Presence;
  readonly now: number;
  /** What the sample's teammate said last. Set for the sample, whose desks can't be acted on. */
  readonly sample?: { readonly said?: string };
  /** The request made here that it opened by itself to answer. The answer comes first. */
  readonly answers?: string;
  /** The user opened it, so the keyboard goes there. */
  readonly takeFocus?: boolean;
  readonly onOpen: (id: string) => void;
  readonly onClose: () => void;
  readonly onHand?: (one: Handed) => void;
  /** When you last asked for each failed or silent task to be sorted out. */
  readonly rescued?: ReadonlyMap<string, number>;
}

export function DeskPanel({ desk, team, presence, now, sample, answers, takeFocus = false, onOpen, onClose, onHand, rescued, openTeammate, openTask }: Props) {
  const { who, task, asks, waitsFor, upNext, state } = desk;
  const node = useRef<HTMLElement>(null);
  // `void`: newer browsers answer with a promise, which an effect must not return.
  const show = useCallback(() => void node.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }), []);
  useEffect(() => {
    if (takeFocus) node.current?.focus({ preventScroll: true });
    show();
  }, [show, takeFocus]);
  const nameOf = (id: string) => team.find((one) => one.id === id)?.name ?? "someone who left";
  // A failure that has its own box above isn't listed twice.
  const ended = desk.ended.filter((one) => state !== "stuck" || one !== task).slice(0, 4);
  const working = state === "working" || state === "silent" || (state === "waiting" && task !== undefined);
  const heading = answers !== undefined ? "Here’s your answer" : "Last said";
  const said =
    sample?.said !== undefined ? (
      <Part title={heading}>
        <p className="of-said">{sample.said}</p>
      </Part>
    ) : presence?.conversation !== undefined ? (
      <LastSaid key={presence.conversation} title={heading} conversation={presence.conversation} answers={answers} onRead={show} />
    ) : null;
  return (
    <section ref={node} id="of-panel" tabIndex={-1} className="of-panel" aria-label={`${who.name}'s desk`} data-state={state}>
      <header>
        <Face who={who} />
        <div>
          <h3>{who.name}</h3>
          {answers !== undefined ? null : <p>{who.about}</p>}
        </div>
        <span className="of-pill" data-state={state}>
          {stateWord(desk)}
        </span>
        <Button look="quiet" aria-label={`Close ${who.name}'s desk`} onClick={onClose}>
          Close
        </Button>
      </header>

      {answers !== undefined ? said : null}
      {asks.map(({ ask, task: about }) => (
        <Question key={ask.id} ask={ask} about={about} name={who.name} sample={sample !== undefined} openTask={openTask} openTeammate={openTeammate} />
      ))}

      {working && task !== undefined ? (
        <Part title={state === "silent" ? "Was working on" : state === "waiting" ? "On hold" : "Working on"}>
          <TaskTitle task={task} openTask={openTask} />
          <Quiet>
            {desk.since === undefined ? "" : state === "silent" ? `No sign of life for ${span(now - desk.since)}. ` : `For ${span(now - desk.since)}. `}
            {from(task) === who.id ? "" : `From ${nameOf(from(task))}’s desk.`}
          </Quiet>
        </Part>
      ) : null}

      {state === "stuck" || state === "silent" ? <Rescue key={keyOf(task!)} task={task!} team={team} sample={sample !== undefined} silent={state === "silent"} onHand={onHand} askedAt={rescued?.get(task!.id)} /> : null}

      {waitsFor.length === 0 ? null : (
        <Part title="Handed work to">
          <span className="of-people">
            {waitsFor.map((id) =>
              team.some((one) => one.id === id) ? (
                <Button key={id} onClick={() => onOpen(id)}>
                  {nameOf(id)}
                </Button>
              ) : (
                <span key={id}>{nameOf(id)}</span>
              ),
            )}
          </span>
        </Part>
      )}

      {upNext.length === 0 ? null : (
        <Part title="Up next">
          <ul>
            {upNext.map((next) => (
              <li key={keyOf(next)}>
                <TaskTitle task={next} openTask={openTask} />
              </li>
            ))}
          </ul>
        </Part>
      )}

      {answers ? null : said}

      {ended.length === 0 ? null : (
        <Part title="Finished lately">
          <ul>
            {ended.map((done) => (
              <Ended key={keyOf(done)} task={done} now={now} openTask={openTask} />
            ))}
          </ul>
        </Part>
      )}

      {sample !== undefined ? null : who.talks ? who.id === LEAD ? null : <Talk key={who.id} who={who} conversation={presence?.conversation} /> : <Quiet>{who.name} works on tasks and has no conversation. Chief of Staff hands it work.</Quiet>}
      {openTeammate === undefined || sample !== undefined || !who.talks ? null : (
        <Button look="quiet" className="of-open" onClick={() => openTeammate(who.id)}>
          Open conversation
        </Button>
      )}
    </section>
  );
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="of-part">
    <h4>{title}</h4>
    {children}
  </div>
);
export const Quiet = ({ children }: { children: ReactNode }) => <p className="of-quiet">{children}</p>;

export function TaskTitle({ task, openTask }: { task: Task } & Pick<Partial<WorkstationLinks>, "openTask">) {
  return openTask === undefined ? (
    <span className="of-task">{titleOf(task.title)}</span>
  ) : (
    <button type="button" className="of-task of-link" onClick={() => openTask({ sessionId: task.ownerSessionId, taskId: task.id })}>
      {titleOf(task.title)}
    </button>
  );
}

/** What a long text is about: the helper model's line, or its own first words until there is one. */
export function Gist({ text, about = text }: { text: string; about?: string }) {
  const line = useSummary(text);
  return (
    <p className="of-gist">
      {line === undefined ? null : <span title="Written by the helper model from the full text">Summary</span>}
      {line ?? gist(about, 260)}
    </p>
  );
}

/** What you are asked, folded when it is long. A coding run's review comes apart: what it did, its commits, and what was asked. */
export function Asked({ ask, id }: { ask: Desk["asks"][number]["ask"]; id: string }) {
  const [open, setOpen] = useLeft(`ask.${ask.id}`, false);
  const { prompt, kind } = ask.ask;
  const long = isLong(prompt);
  const review = kind === "review" ? reviewOf(prompt) : undefined;
  return (
    <div id={id} className="of-asked">
      {long && !open ? (
        <Gist text={prompt} about={review?.said ?? review?.asked} />
      ) : review === undefined ? (
        <Rich text={prompt} />
      ) : (
        [
          ["What it did", review.said],
          ["The changes", review.work],
          ["What was asked", review.asked],
        ].map(([title, text]) => (text === undefined || text === "" ? null : <Part key={title} title={title!}><Rich text={text} /></Part>))
      )}
      {long ? (
        <Button look="quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show all"}
        </Button>
      ) : null}
    </div>
  );
}

/** Send something and say how it went. */
export function useSend() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [sent, setSent] = useState(false);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await work();
      setSent(true);
      return true;
    } catch (error) {
      setProblem(errorText(error));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, problem, sent, run };
}

/** `play`: takes the answer in the sample, and nothing is sent. `aside`: one more button, last in the row. `blocks`: how many open tasks can’t start until it is answered. `request`: what you had asked for when it came up. */
export function Question({ ask, about, name, sample, play, request, blocks = 0, aside, openTask, openTeammate }: { ask: Desk["asks"][number]["ask"]; about: Task | undefined; name: string; sample: boolean; play?: (answer: string) => void; request?: string; blocks?: number; aside?: ReactNode } & Partial<WorkstationLinks>) {
  const client = useClient();
  const { busy, problem, sent, run } = useSend();
  const [how, setHow] = useState<"no" | "skipped">();
  const [text, setText] = useDraft(ask.id);
  const field = `of-answer-${ask.id}`;
  const typed = !sample && !sent && answerableHere(ask) && isTyped(ask);
  const say = (said: Answer) => {
    if (busy) return;
    setHow("skip" in said ? "skipped" : "yes" in said && !said.yes ? "no" : undefined);
    void run(async () => (play !== undefined && "text" in said ? play(said.text) : answer(client, ask, said))).then((ok) => ok && setText(""));
  };
  // A No to an approval kept on the task cancels it, unless whoever asked said otherwise. One asked midway doesn't say which.
  const cancels = ask.source.kind === "task" && about?.holds.find((hold) => hold.id === ask.id)?.ask.onReject !== "continue";
  const more = about?.holds.some((hold) => hold.id !== ask.id && hold.source.kind === "task" && !about.steers?.some((steer) => steer.answers === hold.id)) ?? false;
  return (
    <div className="of-question" {...(typed ? {} : { role: "group", "aria-label": gist(ask.ask.prompt) })}>
      <Asked ask={ask} id={`${field}-asked`} />
      {about !== undefined ? <Quiet>About “{titleOf(about.title)}”</Quiet> : request === undefined ? null : <Quiet>For your request “{titleOf(request)}”</Quiet>}
      {blocks === 0 ? null : <Quiet>{blocks === 1 ? "1 more task waits behind this." : `${blocks} more tasks wait behind this.`}</Quiet>}
      {sample ? (
        <Quiet>In the sample, this one answers itself.</Quiet>
      ) : sent ? (
        <p role="status" tabIndex={-1} ref={(line) => line?.focus({ preventScroll: true })}>
          {how === "skipped" ? `Skipped. ${name} goes on without your answer.` : how === "no" ? (cancels ? "Answered. The task is cancelled." : "Answered with a No.") : more ? "Answered. Another question about this is still open." : `Answered. ${name} can go on.`}
        </p>
      ) : !answerableHere(ask) ? (
        <span className="of-people">
          <Quiet>{ask.ask.kind !== "review" ? "This needs more than a line. Answer it where it was asked." : about !== undefined ? "Its changes wait for your review in the task." : "Its changes wait for your review."}</Quiet>
          {about !== undefined && openTask !== undefined ? (
            <Button onClick={() => openTask({ sessionId: about.ownerSessionId, taskId: about.id })}>Open the task</Button>
          ) : about === undefined && openTeammate !== undefined && ask.detail?.workerId != null ? (
            <Button onClick={() => openTeammate(ask.detail!.workerId!)}>Open conversation</Button>
          ) : null}
          {aside}
        </span>
      ) : ask.ask.kind === "approval" ? (
        <span className="of-people">
          <Button look="primary" disabled={busy} onClick={() => say({ yes: true })}>
            Yes, go ahead
          </Button>
          <Button disabled={busy} onClick={() => say({ yes: false })}>
            {cancels ? "No, cancel the task" : "No"}
          </Button>
          {cancels || about === undefined ? null : <Quiet>A No usually cancels the task.</Quiet>}
          {aside}
        </span>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim() !== "") say({ text: text.trim() });
          }}
        >
          <input id={field} aria-labelledby={`${field}-asked`} className="wsp-field" value={text} placeholder="Your answer" readOnly={busy} onChange={(event) => setText(event.target.value)} />
          <Button type="submit" look="primary" disabled={busy || text.trim() === ""}>
            {busy ? "Sending" : "Answer"}
          </Button>
          {play === undefined && canSkip(ask) ? (
            <Button look="quiet" disabled={busy} onClick={() => say({ skip: true })}>
              Skip
            </Button>
          ) : null}
          {aside}
        </form>
      )}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </div>
  );
}

/** What went wrong, and one press that puts it to whoever handed the task out. */
/** `askedAt`: when you last pressed it, here or in another window. `of`: the work the task is a piece of. */
export function Rescue({ task, team, sample, silent, askedAt = 0, of, onHand }: { task: Task; team: readonly Teammate[]; sample: boolean; silent: boolean; askedAt?: number; of?: string; onHand?: (one: Handed) => void }) {
  const client = useClient();
  const { busy, problem, sent, run } = useSend();
  const helper = team.find((one) => one.id === from(task) && one.talks);
  const why = task.error ?? "No reason was given.";
  // It moved since, so what you asked was about an earlier time.
  const asked = sent || askedAt > (task.completedAt ?? task.updatedAt ?? 0);
  const ask = async () => {
    const at = Date.now();
    const words = rescueOf(task, silent);
    // It isn't sent with the task's title or error: a teammate wrote those, and it goes out as your words.
    const { requestId, sessionId } = await messageTeammate(client, helper!.id, words, { sessionId: task.ownerSessionId });
    onHand?.({ id: requestId, session: sessionId, lead: helper!.id, title: words, at, of });
  };
  return (
    <div className="of-question" data-bad>
      {silent ? <p>The task still says it is running, but nothing has moved. The app may have stopped partway.</p> : null}
      {silent ? null : (
        <>
          <strong>“{titleOf(task.title)}” failed</strong>
          <Long text={why} />
        </>
      )}
      {sample || helper === undefined || to(task) === helper.id ? null : asked ? (
        <p role="status">You asked {helper.name} to sort it out.</p>
      ) : (
        <span className="of-people">
          <Button disabled={busy} onClick={() => void run(ask)}>
            Ask {helper.name} to sort it out
          </Button>
        </span>
      )}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </div>
  );
}

type Said = { readonly requestId?: string; readonly role?: string; readonly content?: readonly { type: string; text?: string }[] };
/** What was said for request `id`: its own reply, and what followed on its own once tasks finished. Not the replies to anything else you wrote. */
function answerTo(items: readonly Said[], id: string): readonly Said[] {
  const yours = new Set(items.filter((item) => item.role === "user").map((item) => item.requestId));
  const start = items.findIndex((item) => item.requestId === id);
  return start === -1 ? [] : items.slice(start).filter((item) => item.requestId === id || !yours.has(item.requestId));
}
/** The last thing said in a conversation: live, and `undefined` until it was read. Requests and tasks share a conversation, so `pick` narrows it to the words of one. */
function useLastSaid(conversation: string | undefined, pick?: (items: readonly Said[]) => readonly Said[]): string | null | undefined {
  const client = useClient();
  const feed = useSessionFeed(conversation, { client: client as never, itemTypes: ["message"] });
  if (feed?.items === undefined) return undefined;
  const items = feed.items as readonly Said[];
  for (const item of [...(pick?.(items) ?? items)].reverse()) {
    const text = item.role === "assistant" ? (item.content ?? []).map((part) => (part.type === "output_text" ? (part.text ?? "") : "")).join("").trim() : "";
    if (text !== "") return text;
  }
  return null;
}

export function Long({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const long = text.length > 700 || text.split("\n").length > 14;
  return (
    <>
      <div className="of-long" data-cut={(long && !all) || undefined}>
        <Rich text={text} />
      </div>
      {long ? (
        <Button look="quiet" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show less" : "Show all"}
        </Button>
      ) : null}
    </>
  );
}

function LastSaid({ title, conversation, answers, onRead }: { title: string; conversation: string; answers: string | undefined; onRead: () => void }) {
  const said = useLastSaid(conversation, answers === undefined ? undefined : (items) => answerTo(items, answers));
  // It arrives after the desk opened, and makes it taller.
  const read = said != null;
  useEffect(() => {
    if (read) onRead();
  }, [read, onRead]);
  return said == null ? null : (
    <Part title={title}>
      <Long text={said} />
    </Part>
  );
}

export const ENDING: Record<string, string> = { done: "Done", failed: "Failed", cancelled: "Cancelled" };
/** A finished task, with its answer on request. The answer is in the conversation the task ran in. */
function Ended({ task, now, openTask }: { task: Task; now: number } & Pick<Partial<WorkstationLinks>, "openTask">) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <span className="of-ended">
        <TaskTitle task={task} openTask={openTask} />
        <span className="of-quiet" data-bad={task.status === "failed" || undefined}>
          {ENDING[task.status]} {span(now - (task.completedAt ?? task.updatedAt ?? now))} ago
        </span>
        {task.run === null || task.status !== "done" ? null : (
          <Button look="quiet" aria-expanded={open} aria-label={`${open ? "Hide" : "Read"} the result of ${titleOf(task.title)}`} onClick={() => setOpen(!open)}>
            {open ? "Hide" : "Read"}
          </Button>
        )}
      </span>
      {open ? <Result conversation={task.run!.sessionId} turn={task.run!.requestId} /> : null}
    </li>
  );
}
export function Result({ conversation, turn }: { conversation: string; turn: string | undefined }) {
  const now = useLastSaid(conversation, (items) => {
    const own = items.filter((item) => item.requestId === turn);
    return own.length > 0 ? own : items;
  });
  const said = useLastText(`said.${conversation}.${turn}`, now);
  return said === undefined ? <Quiet>Loading</Quiet> : said === null ? <Quiet>It finished without writing anything.</Quiet> : <Long text={said} />;
}

/** A line straight to this teammate, in its own conversation. Its answer shows above as it is written. */
function Talk({ who, conversation }: { who: Teammate; conversation: string | undefined }) {
  const client = useClient();
  const { busy, problem, run } = useSend();
  const [text, setText] = useState("");
  const send = (event: FormEvent) => {
    event.preventDefault();
    const message = text.trim();
    if (message !== "") void run(() => messageTeammate(client, who.id, message, { sessionId: conversation })).then((ok) => ok && setText((now) => (now.trim() === message ? "" : now)));
  };
  return (
    <form className="of-talk" onSubmit={send}>
      <input className="wsp-field" aria-label={`Message ${who.name}`} placeholder={`Ask ${who.name} directly`} value={text} onChange={(event) => setText(event.target.value)} />
      <Button type="submit" disabled={busy || text.trim() === ""}>
        Send
      </Button>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </form>
  );
}
