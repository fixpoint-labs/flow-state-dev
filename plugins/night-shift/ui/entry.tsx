/** One job on the card: where it stands, its one line, and what the user can do about it. */
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { type Held, useKept } from "./api";
import { isMoving, type Job, plain, type Seen, type Standing } from "./rules";
import { Button } from "./shared/parts";
import type { Links } from "./shared/page";
import { clock } from "./sky";

const WORD: Readonly<Record<Standing, string>> = { tray: "In the tray", unsent: "Not started", queued: "Starting", working: "Working", checking: "Checking", needs: "Needs you", blocked: "Blocked", done: "Done", unchecked: "Finished, not checked" };

function Mark({ is }: { is: Standing }) {
  return (
    <svg className="ns-mark" data-is={is} viewBox="0 0 20 20" aria-hidden>
      <circle cx="10" cy="10" r="8.5" />
      {is === "done" ? <path d="m6 10.3 2.8 2.800L14.2 7.3" /> : null}
      {is === "unchecked" ? <path d="M6.5 10h7" /> : null}
      {is === "blocked" || is === "unsent" ? <path d="m7 7 6 6m0-6-6 6" /> : null}
      {is === "needs" ? <path d="M7.7 7.800a2.4 2.4 0 1 1 3.4 2.200c-.8.4-1.1.8-1.1 1.600m0 2.600v.1" /> : null}
    </svg>
  );
}

/** A button that can't be undone: the first press asks, in its place. */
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
      <Button look="danger" disabled={busy} onClick={onYes}>
        {yes}
      </Button>
      <Button ref={keep} disabled={busy} onClick={() => setOpen(false)}>
        {no}
      </Button>
    </span>
  );
}

/** Takes the user's answer. What was typed stays when it doesn't go through. */
function Answer({ keep, question, yesNo, busy, primary, onAnswer }: { keep: string; question: string; yesNo: boolean; busy: boolean; primary: boolean; onAnswer: (answer: string | boolean) => Promise<boolean> }) {
  const [text, setText] = useKept(keep, "");
  const look = primary ? "primary" : undefined;
  if (yesNo)
    return (
      <div className="ns-acts">
        <Button look={look} disabled={busy} onClick={() => void onAnswer(true)}>
          Yes, go ahead
        </Button>
        <Button disabled={busy} onClick={() => void onAnswer(false)}>
          No
        </Button>
      </div>
    );
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() !== "" && !busy && (await onAnswer(text.trim()))) setText("");
  };
  return (
    <form className="ns-answer" onSubmit={(event) => void send(event)}>
      <input className="ns-field" aria-label={`Your answer to: ${question}`} placeholder="Your answer" value={text} maxLength={2_000} onChange={(event) => setText(event.target.value)} />
      <Button type="submit" look={look} disabled={busy || text.trim() === ""}>
        {busy ? "Sending" : "Answer"}
      </Button>
    </form>
  );
}

export type EntryProps = { one: Seen; held?: Held; primary?: boolean; links?: Links; onEdit?: (job: Job) => void; onDrop?: (job: Job) => void; };
/** Without `held` it is only to look at. */
export function Entry({ one, held, primary = false, links = {}, onEdit, onDrop }: EntryProps) {
  const { job, is, line, at, wait } = one;
  const title = useId();
  const busy = held?.busy.has(job.id) ?? false;
  const open = is === "queued" || is === "working" || is === "checking" || wait !== null;
  const ended = !isMoving(is);
  const said = job.ending === null ? "" : plain(job.ending.said);
  const { openTask, openTeammate } = links;
  const elsewhere = wait?.takes === "elsewhere" ? wait : undefined;
  const go = elsewhere === undefined ? undefined : openTask !== undefined && job.taskId !== null ? () => openTask({ sessionId: elsewhere.sessionId, taskId: job.taskId! }) : openTeammate === undefined ? undefined : () => openTeammate(job.to);
  return (
    <li className="ns-entry" data-is={is} aria-labelledby={title}>
      {is === "tray" ? null : <Mark is={is} />}
      <div className="ns-entry-body">
        {/* In the morning the news comes first, and the job it answers below. */}
        {ended ? (
          <p className="ns-entry-news" key={line}>
            {line}
          </p>
        ) : null}
        <h3 id={title}>{job.text}</h3>
        {ended || is === "tray" ? null : (
          <p className="ns-entry-line" key={line}>
            {line}
          </p>
        )}
        {ended || is === "tray" ? (
          <p className="ns-entry-who">
            {is === "tray" ? null : <strong>{WORD[is]}</strong>}
            <span>{job.toName}</span>
            {at === null ? null : <span className="ns-time">{clock(at)}</span>}
          </p>
        ) : null}
        {held === undefined ? null : (
          <>
            {is === "needs" && elsewhere === undefined ? (
              <Answer key={wait?.id ?? job.turn} keep={`night-shift.answer ${wait?.id ?? `${job.id} ${job.turn}`}`} question={line} yesNo={wait?.takes === "yes-no"} busy={busy} primary={primary} onAnswer={(answer) => (wait === null ? held.send(job, String(answer)) : held.answer(job, wait, answer))} />
            ) : null}
            {elsewhere !== undefined && go === undefined ? <p className="ns-entry-who">Open Owl in the sidebar to answer this one.</p> : null}
            {said === "" || said === line ? null : (
              <details>
                <summary>Read the full answer</summary>
                <div className="ns-said" tabIndex={0} role="group" aria-label={`Answer from ${job.toName}`}>
                  {said}
                </div>
              </details>
            )}
            <div className="ns-acts" data-aside={is === "tray" || (open && wait === null) || undefined}>
              {go === undefined ? null : <Button onClick={go}>See the question</Button>}
              {is === "blocked" || is === "unsent" || is === "unchecked" ? (
                <Button disabled={busy} onClick={() => void held.send(job)} aria-describedby={title}>
                  {busy ? "Sending" : is === "unsent" ? "Start it now" : "Try again"}
                </Button>
              ) : null}
              {onEdit === undefined || is !== "tray" ? null : (
                <Button look="quiet" disabled={busy} onClick={() => onEdit(job)} aria-describedby={title}>
                  Edit
                </Button>
              )}
              {is === "done" ? null : open && job.taskId !== null ? (
                <Sure label="Call off" question="Stop this job?" yes="Stop it" no="Keep it going" busy={busy} describedBy={title} onYes={() => onDrop?.(job)} />
              ) : (
                <Button look="quiet" disabled={busy} onClick={() => onDrop?.(job)} aria-describedby={title}>
                  {open ? "Call off" : "Remove"}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </li>
  );
}
