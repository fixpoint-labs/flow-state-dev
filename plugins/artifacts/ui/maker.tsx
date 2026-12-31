/** Asking Maker, and how it is going. */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, Problem, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { forget, useHidden, useWork, type Order, type Standing, type Work } from "./api";
import { exactly, when } from "./bits";
import { Markdown, Words } from "./document-view";
import { gist } from "./markdown";

export interface MakerFormProps {
  readonly label: string;
  readonly hint: string;
  readonly button: string;
  /** The words so far, kept by whoever draws this, so they outlive it. */
  readonly text: string;
  readonly onText: (text: string) => void;
  readonly onSend: (text: string) => Promise<void>;
  readonly busy?: boolean;
  /** There is something to send without any words. */
  readonly ready?: boolean;
  readonly autoFocus?: boolean;
  /** Each new number puts the keyboard at the end of the words. */
  readonly start?: number;
  /** What the words are for, in the box before them. With this, even `null`, the button is an arrow in the box. */
  readonly chip?: ReactNode;
}

export function MakerForm({ label, hint, button, text, onText, onSend, busy = false, ready: enough = false, autoFocus, start, chip }: MakerFormProps) {
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  // Words put in from elsewhere: go on writing after them.
  useEffect(() => {
    if (start === undefined || start === 0) return;
    box.current!.focus();
    box.current!.setSelectionRange(box.current!.value.length, box.current!.value.length);
  }, [start]);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string>();
  const ready = (enough || text.trim() !== "") && !busy && !sending;
  const send = async () => {
    if (!ready) return;
    setSending(true);
    setProblem(undefined);
    try {
      await onSend(text.trim());
      onText("");
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setSending(false);
    }
  };
  return (
    <form
      className="af-maker"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <label htmlFor={id}>{label}</label>
      <div className={chip === undefined ? "af-maker" : "af-box"}>
        {chip}
        <textarea
          ref={box}
          id={id}
          className="wsp-field"
          rows={chip === undefined ? 2 : 1}
          value={text}
          placeholder={hint}
          autoFocus={autoFocus}
          maxLength={4_000}
          onChange={(event) => onText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void send();
          }}
        />
        <Button type="submit" look="primary" disabled={!ready} aria-label={chip === undefined ? undefined : button} title={chip === undefined ? undefined : button}>
          {chip === undefined ? (
            sending ? "Sending" : button
          ) : (
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 13V3.5M3.8 7.5L8 3.3l4.2 4.2" />
            </svg>
          )}
        </Button>
      </div>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </form>
  );
}

/** What Maker is doing, asks, or said when it was done. With something `saved`, that is what matters and a long reply starts folded; without, the reply is all there is. */
export function Progress({ order, standing, saved, name = "Maker", onStop, onAgain, onOpen, children }: { order: Order; standing: Standing; saved: boolean; /** What was made, where several replies stand together. */ name?: string; onStop?: () => Promise<void>; onAgain?: (text: string) => void; onOpen?: () => void; children?: ReactNode }) {
  const [stopping, setStopping] = useState<string>();
  /** The reply the user folded or unfolded, and which of the two. */
  const [turned, setTurned] = useState<{ taskId: string; open: boolean }>();
  const { state, said } = standing;
  const { line, more } = useMemo(() => gist(said), [said]);
  const open = more && (turned?.taskId === order.taskId ? turned.open : !saved);
  const look = (label: string) => (onOpen === undefined ? null : <Button onClick={onOpen}>{label}</Button>);
  if (state === "failed")
    return (
      <div role="alert" className="wsp-note" data-tone="problem">
        <span>Maker didn’t finish. {said}</span>
        {look("See what happened")}
        <Button
          onClick={() => {
            onAgain?.(order.text);
            forget(order);
          }}
        >
          Try again
        </Button>
      </div>
    );
  if (state !== "done")
    return (
      <div className="wsp-note" role="status" data-working={state === "working" || undefined}>
        <span>
          <strong>{state === "waiting" ? "Maker needs your answer." : "Maker is working on it."}</strong> “{clip(state === "waiting" ? said : order.text)}”
        </span>
        {look(state === "waiting" ? "Answer" : "See its work")}
        <Button
          look="quiet"
          disabled={stopping === order.taskId}
          onClick={() => {
            setStopping(order.taskId);
            void onStop?.();
          }}
        >
          {stopping === order.taskId ? "Stopping" : "Stop"}
        </Button>
      </div>
    );
  return (
    <div className="wsp-note" role="status">
      <span>
        {open ? <strong>Maker’s reply</strong> : <><strong>{name}:</strong> {more ? line : line !== "" ? <Words>{said}</Words> : saved ? "Done." : "It ended without saving anything or saying why. Its reply may have been cut off."}</>}
      </span>
      {more ? (
        <Button look="quiet" aria-expanded={open} onClick={() => setTurned({ taskId: order.taskId, open: !open })}>
          {open ? "Show less" : "Read all"}
        </Button>
      ) : null}
      {saved ? null : look("See its work")}
      {children}
      <Button look="quiet" onClick={() => forget(order)}>
        Dismiss
      </Button>
      {open ? (
        <div className="af-said" tabIndex={0} role="group" aria-label="Maker’s reply">
          <Markdown>{said}</Markdown>
        </div>
      ) : null}
    </div>
  );
}
const clip = (text: string) => (text.length > 140 ? `${text.slice(0, 139)}…` : text);

/** What a task's line says under its title. */
const says = (one: Work) =>
  one.state === "failed" ? `Failed. ${one.said}` : one.state === "waiting" ? `Needs your answer. ${one.said}` : one.state === "queued" ? "Waiting to start" : "Working";

/** Every task Maker has going, and those that failed lately, whoever gave them. Each opens as every task in Workstation does: what Maker did, its question, and a way to try again. */
export function Tasks({ openTask }: { openTask: WorkstationLinks["openTask"] }) {
  const [hidden, hide] = useHidden();
  const work = useWork().filter((one) => !hidden.has(one.taskId));
  const id = useId();
  if (work.length === 0) return null;
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>Maker’s work</h3>
      <ul className="af-list af-work">
        {work.map((one) => (
          <li key={one.sessionId + one.taskId} data-state={one.state}>
            <button type="button" onClick={() => openTask({ sessionId: one.sessionId, taskId: one.taskId })}>
              <i aria-hidden />
              <span className="af-title">
                <span title={one.title}>{one.title}</span>
                <span className="af-quiet" title={one.said || undefined}>
                  {says(one)}
                </span>
              </span>
              <time className="af-quiet" dateTime={new Date(one.at).toISOString()} title={exactly(one.at)}>
                {when(one.at)}
              </time>
            </button>
            {one.state === "failed" ? (
              <Button look="quiet" aria-label={`Dismiss ${one.title}`} onClick={() => hide(one.taskId)}>
                Dismiss
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
