import { errorText } from "@flow-state-dev/core/helpers";
import { isSendKey, useDraftSend } from "@flow-state-dev/react";
import { ChevronRightIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** Who ⌘K's `>` writes to, and what the page does with the line. */
export interface QuickMessageTo {
  /** The teammate's name. */
  readonly name: string;
  /** The conversation the line goes to. */
  readonly sessionId: string;
  readonly send: (text: string) => Promise<void>;
  /** The line landed; `open` when its conversation should show. */
  readonly onSent: (open: boolean) => void;
  /** The line didn't land, and the box had closed by then, so nothing on screen says so. */
  readonly onLost: (why: string) => void;
}

/**
 * The line ⌘K writes after `>`. Enter sends it and leaves you where you are, ⌘Enter (Ctrl+Enter) sends
 * it and opens the conversation, Shift+Enter is a new line, and Backspace in an empty box goes back to
 * the search. As in the composer, the words stay until the send lands, so a failed one loses nothing.
 */
export function QuickMessage({ to, start, onBack, onClose }: {
  to: QuickMessageTo;
  /** What was typed or pasted after the `>`. */
  start: string;
  onBack: () => void;
  /** The line landed while the box was open; `open` when focus goes to the conversation. */
  onClose: (open: boolean) => void;
}) {
  // A draft of its own, apart from the one in the conversation's composer.
  const { text, setText, sending, failure, submit, canSend } = useDraftSend("workstation:quick", to.sessionId);
  const [started, setStarted] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  // Before the next key lands: the cursor goes after what is there.
  useLayoutEffect(() => {
    const at = box.current;
    at?.focus();
    at?.setSelectionRange(at.value.length, at.value.length);
  }, [started]);
  useEffect(() => {
    // Words kept from a line that didn't go stay, with these after them, as the composer adds to a draft.
    if (start !== "") setText(text.trim() === "" ? start : `${text.trimEnd()}\n\n${start}`);
    setStarted(true);
  }, []);
  const send = (open: boolean) => {
    if (sending || !canSend) return;
    void submit(async (line) => {
      try {
        await to.send(line);
      } catch (error) {
        if (box.current === null) to.onLost(errorText(error));
        throw error;
      }
      // Closed meanwhile, you have gone on with something else: nothing opens over it.
      const here = box.current !== null;
      if (here) onClose(open);
      to.onSent(open && here);
    });
  };
  return (
    <div data-quick-message>
      <div className="flex items-start gap-2 px-3 py-3">
        <ChevronRightIcon aria-hidden className="mt-1 size-4 shrink-0 text-text-3" />
        <textarea
          ref={box}
          aria-label={`Message ${to.name}`}
          rows={1}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (isSendKey(event, { enterSends: true })) {
              event.preventDefault();
              send(event.metaKey || event.ctrlKey);
            } else if (event.key === "Backspace" && text === "" && !sending) {
              event.preventDefault();
              onBack();
            }
          }}
          placeholder={`Message ${to.name}…`}
          className="block field-sizing-content max-h-48 min-h-6 w-full min-w-0 resize-none overflow-y-auto bg-transparent text-base leading-6 outline-none placeholder:text-text-3"
        />
      </div>
      {failure === undefined ? null : (
        <p role="alert" className="px-3 pb-2 text-xs text-destructive">
          Not sent: {failure}. Press Enter to try again.
        </p>
      )}
      <div className="flex items-center gap-2 border-t px-3 py-2">
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{sending ? "Sending…" : `To ${to.name}`}</span>
        <button
          type="button"
          disabled={sending || !canSend}
          onClick={() => send(true)}
          className="h-8 rounded-md px-3 text-xs text-text-2 hover:bg-accent hover:text-foreground disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-ring"
        >
          Send and open <kbd className="ml-1 font-mono text-text-3">⌘⏎</kbd>
        </button>
        <button
          type="button"
          disabled={sending || !canSend}
          onClick={() => send(false)}
          className="h-8 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Send <kbd className="ml-1 font-mono opacity-70">⏎</kbd>
        </button>
      </div>
    </div>
  );
}

/** What became of a line sent from ⌘K, said once it has closed: where it went, or why it didn't go. */
export interface QuickMessageNote {
  readonly text: string;
  readonly failed?: boolean;
}

/** How long a note that the line went stays up. One that it didn't stays until dismissed. */
const NOTE_MS = 5_000;

export function QuickMessageNotice({ note, onOpen, onDismiss }: { note: QuickMessageNote | undefined; onOpen: () => void; onDismiss: () => void }) {
  useEffect(() => {
    if (note === undefined || note.failed) return;
    const timer = setTimeout(onDismiss, NOTE_MS);
    return () => clearTimeout(timer);
  }, [note, onDismiss]);
  // Above the composer, so it never covers Send. The live region stays, so what it comes to say is read out.
  return (
    <div role="status" data-quick-note className="pointer-events-none fixed inset-x-0 bottom-40 z-40 flex justify-center px-4">
      {note === undefined ? null : (
        <div className="pointer-events-auto flex min-w-0 items-center gap-3 rounded-lg border border-border-strong bg-popover px-4 py-2 text-sm text-popover-foreground shadow-lg">
          <span className={note.failed ? "text-destructive" : undefined}>{note.text}</span>
          {note.failed ? null : (
            <button type="button" onClick={onOpen} className="font-semibold underline focus-visible:outline-2 focus-visible:outline-ring">
              Open
            </button>
          )}
          <button type="button" onClick={onDismiss} className="text-text-3 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
