/** Asking Maker, and how it is going. */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Order } from "./api";
import { Words } from "./document-view";
import { errorText } from "./shared/page";
import { Button, Problem } from "./shared/parts";

export interface MakerFormProps {
  readonly label: string;
  readonly hint: string;
  readonly button: string;
  /** The words so far, kept by whoever draws this, so they outlive it. */
  readonly text: string;
  readonly onText: (text: string) => void;
  readonly onSend: (text: string) => Promise<void>;
  readonly busy?: boolean;
  readonly autoFocus?: boolean;
  /** Each new number puts the keyboard at the end of the words. */
  readonly start?: number;
  /** More to choose, beside the button. */
  readonly children?: ReactNode;
}

export function MakerForm({ label, hint, button, text, onText, onSend, busy = false, autoFocus, start, children }: MakerFormProps) {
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
  const ready = text.trim() !== "" && !busy && !sending;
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
      <textarea
        ref={box}
        id={id}
        className="af-field"
        rows={2}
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
      <div className="af-maker-foot">
        {children}
        <Button type="submit" look="primary" disabled={!ready}>
          {sending ? "Sending" : button}
        </Button>
      </div>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </form>
  );
}

/** What Maker is doing, or said when it was done. */
export function Progress({ order, onForget, onStop, onAgain, children }: { order: Order; onForget: () => void; onStop: () => Promise<void>; onAgain: (text: string) => void; children?: ReactNode }) {
  const [stopping, setStopping] = useState<string>();
  if (order.state === "failed")
    return (
      <Problem
        onRetry={() => {
          onAgain(order.text);
          onForget();
        }}
      >
        Maker didn’t finish. {order.said}
      </Problem>
    );
  return (
    <div className="af-note" role="status" data-working={order.state === "working" || undefined}>
      {order.state === "working" ? (
        <>
          <span>
            <strong>Maker is working on it.</strong> “{order.text.length > 140 ? `${order.text.slice(0, 139)}…` : order.text}”
          </span>
          <Button
            look="quiet"
            disabled={stopping === order.requestId}
            onClick={() => {
              setStopping(order.requestId);
              void onStop();
            }}
          >
            {stopping === order.requestId ? "Stopping" : "Stop"}
          </Button>
        </>
      ) : (
        <>
          <span>
            <strong>Maker:</strong> {order.said === "" || order.said === undefined ? "Done." : <Words>{order.said}</Words>}
          </span>
          {children}
          <Button look="quiet" onClick={onForget}>
            Dismiss
          </Button>
        </>
      )}
    </div>
  );
}
