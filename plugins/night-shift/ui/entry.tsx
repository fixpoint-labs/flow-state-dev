/** One job on the list: where it stands, what came of it and the words that show it, and what the user can do about it. */
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { type Held, useKept } from "./api";
import { judge } from "./export";
import { isMoving, type Job, plain, readInPart, type Seen, STATUS, wordCount } from "./rules";
import { Button } from "./shared/parts";
import type { Links } from "./shared/page";

/** The time, with the day once that isn't today. */
const when = (at: number): string => {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
};

/** A button that can't be undone: the first press asks, in its place. The second press of a double-click is not an answer. */
export function Sure({ label, question, yes, no, busy, describedBy, onYes }: { label: string; question: string; yes: string; no: string; busy: boolean; describedBy?: string; onYes: () => void }) {
  const [open, setOpen] = useState<boolean>();
  const keep = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open !== undefined) (open ? keep : first).current?.focus();
  }, [open]);
  if (open !== true)
    return (
      <Button ref={first} look="quiet" disabled={busy} aria-describedby={describedBy} onClick={() => setOpen(true)}>
        {label}
      </Button>
    );
  return (
    <span className="ns-sure" role="group" aria-label={question}>
      <span>{question}</span>
      <Button look="danger" disabled={busy} onClick={(event) => event.detail < 2 && onYes()}>
        {yes}
      </Button>
      <Button ref={keep} disabled={busy} onClick={() => setOpen(false)}>
        {no}
      </Button>
    </span>
  );
}

/** `text` with its web addresses as links. Each shows where it goes, as an answer can't be trusted to say. */
const linked = (text: string): ReactNode[] =>
  text.split(/(https?:\/\/[^\s<>"')\]]*[^\s<>"')\].,;:!?])/).map((part, at) =>
    at % 2 === 0 ? (
      part
    ) : (
      <a key={at} href={part} target="_blank" rel="noreferrer noopener">
        {part}
      </a>
    ),
  );

/** Takes the user's words. What was typed stays when it doesn't go through. */
function Words({ keep, label, placeholder, send, busy, primary, focus = false, onSend, children }: { keep: string; label: string; placeholder: string; send: string; busy: boolean; primary: boolean; focus?: boolean; onSend: (words: string) => Promise<boolean>; children?: ReactNode }) {
  const [text, setText] = useKept(keep, "");
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus) field.current?.focus();
  }, [focus]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() !== "" && !busy && (await onSend(text.trim()))) setText("");
  };
  return (
    <form className="ns-answer" onSubmit={(event) => void submit(event)}>
      <input ref={field} className="ns-field" aria-label={label} placeholder={placeholder} value={text} maxLength={2_000} onChange={(event) => setText(event.target.value)} />
      <Button type="submit" look={primary ? "primary" : undefined} disabled={busy || text.trim() === ""}>
        {busy ? "Sending" : send}
      </Button>
      {children}
    </form>
  );
}

/** What can be done with a job that has ended. */
function Ended({ one, held, busy, title, onDrop }: { one: Seen; held: Held; busy: boolean; title: string; onDrop: () => void }) {
  const { job, is } = one;
  const [noting, setNoting] = useState<boolean>();
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (noting === false) opener.current?.focus();
  }, [noting]);
  if (noting === true)
    return (
      <Words keep={`night-shift.note ${job.id} ${job.turn}`} label={`What should change in: ${job.text}`} placeholder="What should change?" send="Send" busy={busy} primary={false} focus onSend={(words) => held.send(job, words)}>
        <Button look="quiet" onClick={() => setNoting(false)}>
          Cancel
        </Button>
      </Words>
    );
  return (
    <div className="ns-acts">
      {is === "blocked" || is === "unchecked" || is === "unsent" ? (
        <Button disabled={busy} onClick={() => void held.send(job)} aria-describedby={title}>
          {busy ? "Sending" : is === "unsent" ? "Start it now" : "Try again"}
        </Button>
      ) : null}
      {job.ending === null || is === "needs" ? null : (
        <Button ref={opener} look={is === "done" ? undefined : "quiet"} disabled={busy} onClick={() => setNoting(true)} aria-describedby={title}>
          Send back
        </Button>
      )}
      {job.ending === null || (is === "done" && !job.settled) ? null : (
        <Button look="quiet" disabled={busy} onClick={() => void held.settle(job, !job.settled)} aria-describedby={title}>
          {job.settled ? "Undo mark as done" : "Mark as done"}
        </Button>
      )}
      <Button look="quiet" disabled={busy} onClick={onDrop} aria-describedby={title}>
        Remove
      </Button>
    </div>
  );
}

/** One line of the list, when the open job is drawn whole beside it. */
export function Line({ one, open, onOpen }: { one: Seen; open: boolean; onOpen: () => void }) {
  const { job, is, line, at } = one;
  return (
    <li>
      <button type="button" className="ns-line" data-is={is} aria-current={open || undefined} onClick={onOpen}>
        <span className="ns-status">{STATUS[is]}</span>
        <span className="ns-line-words">
          <strong>{job.text}</strong>
          {line === "" ? null : <span>{line}</span>}
          {judge(one) === "Job Checker" && readInPart(job) ? <span className="ns-soft">Only the start of this long answer was checked</span> : null}
        </span>
        <span className="ns-entry-who">
          <span>{job.toName}</span>
          {at === null ? null : <span className="ns-time">{when(at)}</span>}
        </span>
      </button>
    </li>
  );
}

/** `beside`: it stands on its own beside the list, with its answer open. */
export type EntryProps = { one: Seen; held?: Held; primary?: boolean; beside?: boolean; links?: Links; onEdit?: (job: Job) => void };
/** Without `held` it is only to look at. */
export function Entry({ one, held, primary = false, beside = false, links = {}, onEdit }: EntryProps) {
  const { job, is, line, at, wait } = one;
  const Root = beside ? "article" : "li";
  const title = useId();
  const busy = held?.busy.has(job.id) ?? false;
  /** Its task is still going, or stopped on a question of its own. */
  const open = is === "queued" || is === "working" || is === "checking" || wait !== null;
  const said = job.ending === null || open ? "" : plain(job.ending.said);
  const quote = isMoving(is) || wait !== null || job.signed?.quote === job.signed?.line ? null : (job.signed?.quote ?? null);
  const answer = (
    <div className="ns-said" tabIndex={0} role="group" aria-label={`Answer from ${job.toName}`}>
      {linked(said)}
    </div>
  );
  const by = judge(one);
  const { openTask, openTeammate } = links;
  const elsewhere = wait?.takes === "elsewhere" ? wait : undefined;
  const go = elsewhere === undefined ? undefined : openTask !== undefined && job.taskId !== null ? () => openTask({ sessionId: elsewhere.sessionId, taskId: job.taskId! }) : openTeammate === undefined ? undefined : () => openTeammate(job.to);
  /** Its question is answered here, so calling it off stands beside that. */
  const answering = is === "needs" && elsewhere === undefined;
  const drop = () => void held?.drop(job);
  const callOff = <Sure label="Call off" question="Stop this job? It stays on the list." yes="Stop it" no="Keep it going" busy={busy} describedBy={title} onYes={() => void held?.callOff(job)} />;
  return (
    <Root className="ns-entry" data-is={is} data-beside={beside || undefined} aria-labelledby={title}>
      <span className="ns-status">{STATUS[is]}</span>
      <div className="ns-entry-body">
        <h3 id={title}>{job.text}</h3>
        {line === "" ? null : <p className="ns-entry-line">{line}</p>}
        {quote === null ? null : (
          <blockquote className="ns-quote">
            <span className="ns-hidden">From {job.toName}'s answer: </span>“{quote}”
          </blockquote>
        )}
        {by === "" ? null : (
          <p className="ns-by" data-by={by}>
            {by === "You" ? "Marked done by you" : `${is === "done" ? "Checked by Job Checker" : "Job Checker's reading"}${readInPart(job) ? ", which read only the start of this long answer" : ""}`}
          </p>
        )}
        {said === "" || said === line ? null : beside ? (
          answer
        ) : (
          <details>
            <summary>Read the full answer ({wordCount(said).toLocaleString()} words)</summary>
            {answer}
          </details>
        )}
        {held === undefined ? null : is === "ready" ? (
          <div className="ns-acts">
            <Button look="quiet" disabled={busy} onClick={() => onEdit?.(job)} aria-describedby={title}>
              Edit
            </Button>
            <Button look="quiet" disabled={busy} onClick={drop} aria-describedby={title}>
              Remove
            </Button>
          </div>
        ) : (
          <>
            {is === "needs" && wait?.takes === "yes-no" ? (
              <div className="ns-acts">
                <Button look={primary ? "primary" : undefined} disabled={busy} onClick={() => void held.answer(job, wait, true)}>
                  Yes, go ahead
                </Button>
                <Button disabled={busy} onClick={() => void held.answer(job, wait, false)}>
                  No
                </Button>
                {callOff}
              </div>
            ) : answering ? (
              <Words key={wait?.id ?? job.turn} keep={`night-shift.answer ${wait?.id ?? `${job.id} ${job.turn}`}`} label={`Your answer to: ${line}`} placeholder="Your answer" send="Answer" busy={busy} primary={primary} onSend={(words) => (wait === null ? held.send(job, words) : held.answer(job, wait, words))}>
                {open ? callOff : null}
              </Words>
            ) : null}
            {elsewhere === undefined ? null : go === undefined ? <p className="ns-by">This version of Workstation can't open the question from here. Update it, or call the job off.</p> : null}
            {open && !answering ? (
              <div className="ns-acts">
                {go === undefined ? null : <Button onClick={go}>See the question</Button>}
                {/* Nothing is going any more, or not yet, so there is nothing to call off. */}
                {is === "checking" || job.taskId === null ? (
                  <Button look="quiet" disabled={busy} onClick={drop} aria-describedby={title}>
                    Remove
                  </Button>
                ) : (
                  callOff
                )}
              </div>
            ) : open ? null : (
              <Ended key={`${job.id} ${job.turn}`} one={one} held={held} busy={busy} title={title} onDrop={drop} />
            )}
          </>
        )}
      </div>
      <p className="ns-entry-who">
        <span>{job.toName}</span>
        {at === null ? null : <span className="ns-time">{when(at)}</span>}
      </p>
    </Root>
  );
}
