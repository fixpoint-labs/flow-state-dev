import type { FileContent } from "@flow-state-dev/core/items";
import { interruptChordLabel, isSendKey, useDraftSend } from "@flow-state-dev/react";
import { AtSignIcon, ChevronDownIcon, TerminalIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { CodeWith, HarnessModelsView } from "@flow-state-dev/harness-manager/browser";
import { modelName, pickFields } from "../lib/code-with";
import { HARNESS_DOT as DOT, HARNESS_STATUS_WORDS as STATE_WORDS, harnessName, harnessState, harnessWarning } from "../lib/harness";
import { cn } from "../lib/utils";
import { AttachButton, AttachmentStrip, useAttachments, type AttachmentUploader } from "@flow-state-dev/ui/components/attachments.tsx";
import type { HarnessReadinessChipRow } from "@flow-state-dev/ui/components/harness-readiness.tsx";
import { shortModelName } from "./TeammateForms";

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
 * back) must not add them again.
 *
 * The toolbar under the text is *Code with*: the coder, and optionally one of
 * its models, this conversation's coding tasks run on. It shows the pick the
 * conversation holds (`codeWith`), or the lab's default when it holds none. A
 * pick made there goes beside the next line you send, as a field the server
 * writes on the conversation, never in the line, which goes as typed; a line
 * sent with no new pick carries no field. When the coder shown can't run
 * here, a warning under the box says why before you send and offers the ones
 * that can; nothing is blocked, since most lines ask for no coding at all.
 * With coding off there is no *Code with*: a line under the box says why.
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
  harnesses,
  defaultHarness,
  codeWith,
  readModels,
  replyModel,
  codingOff,
}: {
  /** Coding is off here (the app context's `coding`): no *Code with*, and a line under the box says why and what to do. */
  codingOff?: { readonly reason: string; readonly remedy: string };
  /** Which coding harnesses can run here, or `undefined` while the first read is out. No rows: no harness picker. */
  harnesses?: readonly HarnessReadinessChipRow[];
  /** The harness a coding task runs on when none is picked: the row the readiness view marks chosen. Absent: none is chosen, and the composer asks for a pick. */
  defaultHarness?: string;
  /** The pick the conversation holds, as the server has it: `null` for none, `undefined` until read. */
  codeWith?: CodeWith | null;
  /** Reads one harness's models, for the picker's model list. With none, the picker offers harnesses only. */
  readModels?: (harness: string) => Promise<HarnessModelsView>;
  /** The model the teammate's own replies run on (set in Edit teammate): Code with says it doesn't choose it. */
  replyModel?: string;
  /** A line to put in the box, as a starter line's click hands it; `at` makes a second click of the same line count. Never sent by itself. */
  seed?: { text: string; at: number };
  /** The conversation it types to; `/` and a switch find its composer by it. */
  sessionId: string;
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
  /** Resolves once the line has landed; rejects with why it didn't. `fields` is a new pick, when one was made. */
  onSend: (text: string, attachments: FileContent[], fields?: Record<string, unknown>) => Promise<void>;
  /** Words to add to the box, once per `n`. */
  prefill?: { text: string; n: number };
  /** Called once `prefill`'s words are in the box, for the parent to drop them. */
  onPrefilled?: () => void;
}) {
  const attachments = useAttachments({ client: uploader, sessionId });
  // A pick made here and not yet sent; a switch to another conversation drops it, and that conversation shows its own.
  const [pick, setPick] = useState<{ sessionId: string; value: CodeWith }>();
  const picked = pick?.sessionId === sessionId ? pick.value : undefined;
  const choose = (value: CodeWith) => setPick({ sessionId, value });
  const coding = picked ?? codeWith ?? (defaultHarness === undefined ? undefined : { harness: defaultHarness });
  const warning = codingOff === undefined ? harnessWarning(harnesses, coding?.harness) : undefined;
  const labelId = useId();
  const { text, setText, sending: busy, failure: error, submit, canSend } = useDraftSend("teammates:draft", sessionId, attachments);
  const current = useRef(text);
  current.current = text;
  const box = useRef<HTMLTextAreaElement>(null);
  const applied = useRef(0);
  const toEnd = useRef(false);
  useEffect(() => {
    if (prefill === undefined || prefill.n === applied.current) return;
    applied.current = prefill.n;
    const typed = current.current.trimEnd();
    toEnd.current = true;
    setText(typed === "" ? prefill.text : `${typed}\n\n${prefill.text}`);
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
    const fields = pickFields(picked, codeWith);
    void submit(async (typed, files) => {
      await (fields === undefined ? onSend(typed, files) : onSend(typed, files, fields));
      // The conversation holds the pick now: what it holds shows from here on, a later re-run's change included.
      setPick((held) => (held?.value === picked ? undefined : held));
    });
  };
  // *Mention* starts a teammate's name where the cursor is: the teammate reads "@writer" as words, like the rest of the line.
  const mention = () => {
    const at = box.current?.selectionStart ?? text.length;
    const before = text.slice(0, at);
    const insert = before === "" || /\s$/.test(before) ? "@" : " @";
    setText(before + insert + text.slice(at));
    const end = at + insert.length;
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(end, end);
    });
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    send();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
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
    <form onSubmit={onSubmit} className="px-6 pb-4">
      <div data-column className="mx-auto max-w-(--thread-width)">
        <div
          {...attachments.dropTarget}
          data-dragging={attachments.dragging ? "true" : undefined}
          className={cn(
            "rounded-xl border border-border-strong bg-card shadow-(--shadow-card) focus-within:border-ring",
            attachments.dragging && "border-ring bg-(--bluebg)",
          )}
        >
          <AttachmentStrip attachments={attachments} className="px-3 pt-3 empty:hidden" />
          <label htmlFor={labelId} className="sr-only">
            Message {workerName}
          </label>
          <textarea
            ref={box}
            id={labelId}
            data-composer
            data-session-id={sessionId}
            rows={1}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
            onPaste={attachments.onPaste}
            placeholder={`Message ${workerName}…`}
            className="block field-sizing-content max-h-48 min-h-14 w-full resize-none overflow-y-auto bg-transparent px-4 pt-3 pb-1 text-base leading-[1.6] outline-none placeholder:text-text-3"
          />
          <div className="flex items-center gap-1 px-2 pb-2">
            <AttachButton
              attachments={attachments}
              className="size-8 rounded-md text-text-2 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            />
            <button
              type="button"
              onClick={mention}
              title="Name a teammate in your line"
              aria-label="Mention"
              className="flex h-8 items-center gap-1 rounded-md px-2 text-xs text-text-2 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <AtSignIcon aria-hidden className="size-3.5" />
              {/* A phone keeps the composer's row on one line: the icons stay, the words go. */}
              <span className="hidden sm:inline">Mention</span>
            </button>
            {codingOff === undefined && harnesses !== undefined && harnesses.length > 0 ? (
              <HarnessPicker rows={harnesses} current={coding} fallback={defaultHarness} onPick={choose} readModels={readModels} workerName={workerName} replyModel={replyModel} />
            ) : null}
            <span aria-hidden className="flex-1" />
            <span className="mr-2 hidden font-mono text-xs text-text-3 sm:inline">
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
        {codingOff !== undefined || coding !== undefined || harnesses === undefined || harnesses.length === 0 ? null : (
          // No pick and no setting: nothing is chosen, and a coding task is refused until one is.
          <p role="status" data-testid="harness-unchosen" className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {harnesses.some((row) => row.ready) ? (
              <>
                <span>No coding agent is chosen. Pick one in Code with:</span>
                {harnesses
                  .filter((row) => row.ready)
                  .map((row) => (
                    <button
                      key={row.harness}
                      type="button"
                      onClick={() => choose({ harness: row.harness })}
                      className="rounded-md border border-border-strong px-2 py-0.5 font-medium text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      {row.label}
                    </button>
                  ))}
              </>
            ) : (
              <span>
                No coding agent is chosen, and none is ready here.
                {harnesses.map((row) => ` ${row.label}: ${row.remedy ?? row.reason ?? "its check failed"}.`).join("")}
              </span>
            )}
          </p>
        )}
        {warning === undefined ? null : (
          <p role="status" data-testid="harness-warning" className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-danger">
            <span>
              {warning.label} can't run coding tasks here{warning.why === null ? "" : `: ${warning.why}`}.
            </span>
            {warning.ready.length === 0 ? (
              <span>No coding harness is ready.</span>
            ) : (
              <>
                <span>Use</span>
                {warning.ready.map((row) => (
                  <button
                    key={row.harness}
                    type="button"
                    onClick={() => choose({ harness: row.harness })}
                    className="rounded-md border border-border-strong px-2 py-0.5 font-medium text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    {row.label}
                  </button>
                ))}
              </>
            )}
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
        {running ? (
          <p className="mt-1 text-xs text-muted-foreground">
            {workerName} is answering · a line you send now gets its own answer at once ·{" "}
            {armed ? "press Esc again to stop" : `Esc Esc or ${interruptChordLabel()} to stop`}
          </p>
        ) : null}
      </div>
    </form>
  );
}


/** One row of the picker's list. */
const MENU_ROW = "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring";

/**
 * The toolbar's *Code with* picker: a dot for whether the current harness can
 * run here, its name, and the model when one is picked; opens a list of every
 * harness with the same dot, the default marked, and under it the current
 * harness's models (its own default first), read when the list opens. A
 * harness whose models can't be listed offers no model, so its default runs.
 * Esc or a click elsewhere closes it, and Esc there never counts toward the
 * composer's Esc Esc stop.
 */
function HarnessPicker({
  rows,
  current,
  fallback,
  onPick,
  readModels,
  workerName,
  replyModel,
}: {
  rows: readonly HarnessReadinessChipRow[];
  current: CodeWith | undefined;
  fallback: string | undefined;
  onPick: (pick: CodeWith) => void;
  readModels: ((harness: string) => Promise<HarnessModelsView>) | undefined;
  workerName: string;
  replyModel: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const items = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]") ?? [])];
  // Opening moves focus into the menu, onto the current choice (else the first), so arrow keys work at once.
  useEffect(() => {
    if (!open) return;
    const all = items();
    (all.find((item) => item.getAttribute("aria-checked") === "true") ?? all[0])?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const harness = current?.harness;
  // The current harness's models, read once the list is open; kept with the harness they were read for.
  const [listed, setListed] = useState<HarnessModelsView>();
  useEffect(() => {
    if (!open || harness === undefined || readModels === undefined) return;
    let live = true;
    readModels(harness).then((view) => live && setListed(view), () => {});
    return () => {
      live = false;
    };
  }, [open, harness, readModels]);
  const models = listed?.harness === harness && listed?.list.status === "models" ? listed.list.models : [];
  const model = current?.model === undefined ? undefined : modelName(current.model);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const row = rows.find((r) => r.harness === harness);
  const state = row === undefined ? "unknown" : harnessState(row);
  const name = row?.label ?? (harness === undefined ? "Harness" : harnessName(harness));
  // It picks where coding tasks start, never what the teammate itself answers on: say both.
  const replies = replyModel === undefined ? `${workerName}'s own replies don't use it.` : `${workerName}'s replies use ${shortModelName(replyModel)}.`;
  return (
    <div
      ref={root}
      // The one control in the row that gives way on a phone: its harness name truncates, so Stop and Send stay on screen.
      className="relative min-w-0"
      onKeyDown={(event) => {
        if (!open) return;
        if (event.key === "Escape") {
          // The menu's own Esc: it closes the menu and never counts toward the composer's Esc-Esc stop.
          event.stopPropagation();
          setOpen(false);
          button.current?.focus();
          return;
        }
        if (event.key === "Tab") return setOpen(false);
        const all = items();
        const at = all.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          event.key === "ArrowDown" ? (at + 1) % all.length : event.key === "ArrowUp" ? (at - 1 + all.length) % all.length : event.key === "Home" ? 0 : event.key === "End" ? all.length - 1 : undefined;
        if (next === undefined || all.length === 0) return;
        event.preventDefault();
        all[next]?.focus();
      }}
    >
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Code with ${name}${model === undefined ? "" : `, ${model}`}, ${STATE_WORDS[state]}`}
        title={`Coding tasks start on this harness. ${replies}`}
        onClick={() => setOpen((v) => !v)}
        className="flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-xs whitespace-nowrap text-text-2 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        {/* The task cards' terminal mark: this picks where coding tasks start. On a phone it and the harness say it. */}
        <TerminalIcon aria-hidden className="size-3.5 shrink-0 text-text-3" />
        <span className="hidden text-text-3 sm:inline">Code with</span>
        <span aria-hidden className={cn("size-1.5 rounded-full", DOT[state])} />
        <span className="min-w-0 truncate text-foreground">{name}</span>
        {model === undefined ? null : <span className="hidden font-mono text-text-3 sm:inline">{model}</span>}
        <ChevronDownIcon aria-hidden className="size-3.5" />
      </button>
      {open ? (
        <div ref={menu} role="menu" aria-label="Start coding tasks on" className="absolute bottom-full left-0 z-20 mb-1 min-w-52 rounded-lg border border-border bg-card p-1 shadow-(--shadow-card)">
          <div aria-hidden className="px-2 pt-1 pb-1.5 font-mono text-xs font-medium tracking-[0.08em] text-text-3 uppercase">
            Start coding tasks on
          </div>
          {rows.map((r) => {
            const s = harnessState(r);
            return (
              <button
                key={r.harness}
                type="button"
                role="menuitemradio"
                aria-checked={r.harness === harness}
                tabIndex={-1}
                onClick={() => {
                  // Another harness starts on its own default model: a picked model belongs to the harness it was picked on.
                  onPick(r.harness === harness && current !== undefined ? current : { harness: r.harness });
                  close();
                }}
                className={cn(MENU_ROW, r.harness === harness && "bg-(--bluebg)")}
              >
                <span aria-hidden className={cn("size-1.5 rounded-full", DOT[s])} />
                <span className="text-foreground">{r.label}</span>
                {r.harness === fallback ? <span className="text-text-3">default</span> : null}
                <span className="ml-auto text-text-3">{STATE_WORDS[s]}</span>
              </button>
            );
          })}
          {harness === undefined || models.length === 0 ? null : (
            <div role="group" aria-label={`${name}'s models`}>
              <div aria-hidden className="px-2 pt-2 pb-1.5 font-mono text-xs font-medium tracking-[0.08em] text-text-3 uppercase">
                Model
              </div>
              {[undefined, ...models].map((m) => (
                <button
                  key={m?.id ?? ""}
                  type="button"
                  role="menuitemradio"
                  aria-checked={m?.id === model}
                  tabIndex={-1}
                  onClick={() => {
                    onPick(m === undefined ? { harness } : { harness, model: m.id });
                    close();
                  }}
                  className={cn(MENU_ROW, m?.id === model && "bg-(--bluebg)")}
                >
                  <span className="text-foreground">{m === undefined ? `${name}'s default` : m.label}</span>
                  {m?.isDefault ? <span className="ml-auto text-text-3">default</span> : null}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
