import type { FileContent } from "@flow-state-dev/core/items";
import { interruptChordLabel, isSendKey, useDraftSend } from "@flow-state-dev/react";
import { AtSignIcon } from "lucide-react";
import { useEffect, useId, useRef, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../lib/utils";
import type { MentionedItem } from "../lib/mentions";
import { useMentions, type Mentioned } from "./Mentions";
import { AttachButton, AttachmentStrip, downscaleImage, useAttachments, type AttachmentUploader } from "@flow-state-dev/ui/components/attachments.tsx";

/** The file the user picked, by what was made of it: the smaller copy that is uploaded, then the uploaded file's reference. */
const pickedAs = new WeakMap<object, File>();
async function prepare(file: File): Promise<Blob> {
  const blob = await downscaleImage(file);
  pickedAs.set(blob, file);
  return blob;
}
const keepingPicked = (uploader: AttachmentUploader): AttachmentUploader => ({
  async upload(request) {
    const uploaded = await uploader.upload(request);
    // A plugin's item comes as a file already.
    pickedAs.set(uploaded, pickedAs.get(request.data) ?? (request.data as File));
    return uploaded;
  },
});

/** Words for the box, and one of a plugin's items to attach. */
export interface Prefill {
  readonly text: string;
  readonly n: number;
  readonly item?: MentionedItem;
}

/**
 * Where you type to the open worker. Enter or Cmd+Enter (Ctrl+Enter) sends,
 * Shift+Enter is a new line.
 * A line sent while the worker answers gets its own answer at once, beside
 * the one already running: the worker's door starts every line you send. It sits in the
 * conversation's column (`--thread-width`), and the box grows with what you
 * type up to a cap, then scrolls.
 *
 * Files come in by paste, the + button or a drop on the box, and show above
 * the text with a remove button each (the registry's `attachments`); a file
 * refused says why under them. Each uploads as it is added, so Send carries
 * references; Backspace in an empty box removes the last one. A box with
 * files and no text sends too.
 *
 * A line stays in the box until its send lands, so a failed send loses
 * nothing: the box keeps it and its files and says why, with Retry. A send
 * that lands clears the box, unless something else was typed meanwhile. The
 * text draft is kept per conversation across a reload; files are not, and a
 * switch drops them.
 *
 * While the worker answers, Stop sits beside Send and stops every turn it is
 * answering; it reads *Stopping…* until they have ended, and a refused stop
 * says why beside it.
 *
 * A `prefill` (a popup's "Ask … to follow up") adds its words to the box,
 * after a blank line when something is already typed, and puts the cursor at
 * the end; nothing is sent. It calls `onPrefilled` once the words are in, so
 * the parent drops them: a box that closes and reopens (a switch away and
 * back) must not add them again. Its `item` (a plugin screen's *Use in a conversation*) is attached.
 *
 * `sessionMenu` stands in the box's button row: which of the teammate's sessions you write in.
 *
 * An `@` offers, as you type, the other `teammates` and the items plugins offer; where several answer
 * (`people`), only them. An item picked is attached as a file; once sent, its chip opens the item. One that couldn't be read holds Send until it is removed.
 *
 * With coding off, a line under the box says why.
 */
export function Composer({
  sessionId,
  workerName,
  running,
  stopping = false,
  stopRefused,
  armed = false,
  onStop,
  seed,
  uploader,
  onSend,
  prefill,
  onPrefilled,
  codingOff,
  sessionMenu,
  draft = sessionId ?? "",
  label = `Message ${workerName}`,
  placeholder = `${label}…`,
  compact = false,
  people,
  teammates,
  about,
  tools,
  notes,
  files = true,
}: {
  /** What its draft is kept under: the session's id, where there is one from the start. */
  draft?: string;
  /** What the box is called. */
  label?: string;
  placeholder?: string;
  /** Beside or inside something else: less around it, and its *Mention* button and Enter hint only where they fit. */
  compact?: boolean;
  /** Who answers, where several do: an `@` offers them and nothing else. */
  people?: readonly Mentioned[];
  /** Who else an `@` offers, beside plugins' items. */
  teammates?: readonly Mentioned[];
  /** What the next line is about, said over the words. */
  about?: ReactNode;
  /** More buttons beside the one that attaches files, which can attach some themselves. */
  tools?: (add: (files: File[]) => void) => ReactNode;
  /** Whether it takes files. Without them there is no button for it, a pasted or dropped one is refused, and an `@` offers no items. */
  files?: boolean;
  /** Said beside Stop and Send. */
  notes?: ReactNode;
  sessionMenu?: ReactNode;
  /** Coding is off here (the app context's `coding`): a line under the box says why and what to do. */
  codingOff?: { readonly reason: string; readonly remedy: string };
  /** A line to put in the box, as a starter line's click hands it; `at` makes a second click of the same line count. Never sent by itself. */
  seed?: { text: string; at: number };
  /** The conversation it types to; `/` and a switch find its composer by it. */
  sessionId?: string;
  workerName: string;
  running: boolean;
  /** A Stop is under way: the button waits until the turns have ended. */
  stopping?: boolean;
  /** Why the server refused the last Stop, shown beside the button. */
  stopRefused?: string;
  /** A first Esc is waiting for its second: say so under the box. */
  armed?: boolean;
  /** Stop the worker's answering turns. */
  onStop: () => void;
  /** Where an attached file is stored. With none, a file is refused with a line that says so. */
  uploader?: AttachmentUploader;
  /** Resolves once the line has landed; rejects with why it didn't. `originals` are the files as picked, one for each attachment. */
  onSend: (text: string, attachments: FileContent[], originals: File[]) => Promise<void>;
  /** What to add to the box, once per `n`. */
  prefill?: Prefill;
  /** Called once `prefill`'s words are in the box, for the parent to drop them. */
  onPrefilled?: () => void;
}) {
  const attachments = useAttachments({ client: files && uploader ? keepingPicked(uploader) : undefined, prepare, sessionId: draft });
  const labelId = useId();
  const { text, setText, sending: busy, failure: error, submit, canSend } = useDraftSend("workstation:draft", draft, attachments);
  const current = useRef(text);
  current.current = text;
  const box = useRef<HTMLTextAreaElement>(null);
  const attach = ({ source, read }: MentionedItem) => attachments.addItem(source, read);
  const attached = attachments.files.flatMap(({ source }) => source?.title ?? []);
  const mentions = useMentions({ people, teammates, attached, attach: files ? attach : undefined }, box, text, setText);
  const attachItem = useRef(attach);
  attachItem.current = attach;
  const applied = useRef(0);
  const toEnd = useRef(false);
  useEffect(() => {
    if (prefill === undefined || prefill.n === applied.current) return;
    applied.current = prefill.n;
    if (prefill.item !== undefined) attachItem.current(prefill.item);
    const typed = current.current.trimEnd();
    toEnd.current = prefill.text !== "";
    // With no words it only calls for the box.
    if (prefill.text === "") box.current?.focus();
    else setText(typed === "" ? prefill.text : `${typed}\n\n${prefill.text}`);
    onPrefilled?.();
  }, [prefill, setText, onPrefilled]);
  useEffect(() => {
    if (!toEnd.current) return;
    toEnd.current = false;
    box.current?.focus();
    box.current?.setSelectionRange(text.length, text.length);
  }, [text]);
  useEffect(() => {
    if (seed === undefined) return;
    setText(seed.text);
    box.current?.focus();
  }, [seed]);
  const send = () => {
    if (!canSend || busy) return;
    mentions.close();
    void submit((line, files) => onSend(line, files, files.map((file) => pickedAs.get(file)!)));
  };
  // *Mention* types the `@` where the cursor is, which opens the list.
  const mention = () => {
    const at = box.current?.selectionStart ?? text.length;
    const before = text.slice(0, at);
    const insert = before === "" || /\s$/.test(before) ? "@" : " @";
    setText(before + insert + text.slice(at));
    const end = at + insert.length;
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(end, end);
      mentions.look();
    });
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    send();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentions.onKeyDown(event)) return;
    if (isSendKey(event, { enterSends: true })) {
      event.preventDefault();
      send();
      return;
    }
    const last = attachments.files.at(-1);
    if (event.key === "Backspace" && event.currentTarget.value === "" && last !== undefined) {
      event.preventDefault();
      attachments.remove(last.id);
    }
  };
  return (
    // A plugin's page sets `--accent` to its own color, too loud for what is only pointed at here.
    <form onSubmit={onSubmit} className={cn("[--accent:var(--wash2)]", compact ? "@container px-4 pb-3" : "px-7 pb-4")}>
      <div data-column className="mx-auto max-w-(--thread-width)">
        <div
          {...attachments.dropTarget}
          data-dragging={attachments.dragging ? "true" : undefined}
          className={cn(
            "relative rounded-xl border border-border-strong bg-card shadow-(--shadow-card) focus-within:border-ring",
            attachments.dragging && "border-ring bg-(--bluebg)",
          )}
        >
          {mentions.list}
          <AttachmentStrip attachments={attachments} className="px-3 pt-3 empty:hidden" />
          <label htmlFor={labelId} className="sr-only">
            {label}
          </label>
          {about === undefined ? null : <p className="truncate px-4 pt-3 text-xs text-text-3">{about}</p>}
          <textarea
            ref={box}
            id={labelId}
            data-composer
            data-session-id={sessionId}
            rows={1}
            value={text}
            {...mentions.box}
            onChange={(event) => (setText(event.target.value), mentions.look())}
            onKeyDown={onKeyDown}
            onPaste={attachments.onPaste}
            placeholder={placeholder}
            className="block field-sizing-content max-h-48 min-h-14 w-full resize-none overflow-y-auto bg-transparent px-4 pt-3 pb-1 text-base leading-[1.6] outline-none placeholder:text-text-3"
          />
          <div className="flex items-center gap-1 px-2 pb-2">
            {files ? (
              <AttachButton
                attachments={attachments}
                className="size-8 rounded-md text-text-2 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              />
            ) : null}
            {/* Where the button doesn't fit, a typed `@` still offers what it does. It stays where several answer. */}
            <button
              type="button"
              onClick={mention}
              title={people === undefined ? "Mention a teammate, or something a plugin keeps" : "Name someone in your line"}
              aria-label="Mention"
              className={cn(
                "h-8 items-center gap-1 rounded-md px-2 text-xs text-text-2 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
                compact && people === undefined ? "hidden @lg:flex" : "flex",
              )}
            >
              <AtSignIcon aria-hidden className="size-3.5" />
              {/* A phone keeps the composer's row on one line: the icons stay, the words go. */}
              <span className={compact ? "hidden @lg:inline" : "hidden sm:inline"}>Mention</span>
            </button>
            {tools?.(attachments.add)}
            {sessionMenu}
            <span aria-hidden className="flex-1" />
            {notes === undefined ? null : <span className="mr-2 min-w-0 truncate text-xs text-text-3">{notes}</span>}
            <span className={cn("mr-2 hidden font-mono text-xs text-text-3", compact ? "@lg:inline" : "sm:inline")}>
              <kbd className="rounded-sm border border-border px-1 font-mono">⏎</kbd> send
            </span>
            {running || stopping ? (
              <button
                type="button"
                onClick={onStop}
                disabled={stopping}
                className="h-8 rounded-md border border-border-strong px-3 text-xs font-semibold text-destructive hover:bg-accent disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-ring"
              >
                {stopping ? "Stopping…" : "Stop"}
              </button>
            ) : null}
            <button
              type="submit"
              aria-label={busy ? "Sending…" : "Send"}
              title={busy ? "Sending…" : "Send"}
              disabled={!canSend || busy}
              className="h-8 rounded-md bg-primary px-3.5 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              Send
            </button>
          </div>
        </div>
        {codingOff === undefined ? null : (
          <p data-testid="coding-off" className="mt-1.5 text-xs text-muted-foreground">
            Coding is off: {codingOff.reason}. {codingOff.remedy}
          </p>
        )}
        {running && stopRefused !== undefined ? (
          <p role="alert" className="mt-1 text-xs text-destructive">
            Not stopped: {stopRefused}
          </p>
        ) : null}
        {error !== undefined ? (
          <p role="alert" className="mt-1 text-xs text-destructive">
            Not sent: {error} ·{" "}
            <button type="button" className="underline" onClick={() => send()}>
              Retry
            </button>
          </p>
        ) : null}
        {running && !compact ? (
          <p className="mt-1 text-xs text-muted-foreground">
            {workerName} is answering · a line you send now gets its own answer at once ·{" "}
            {armed ? "press Esc again to stop" : `Esc Esc or ${interruptChordLabel()} to stop`}
          </p>
        ) : null}
      </div>
    </form>
  );
}
