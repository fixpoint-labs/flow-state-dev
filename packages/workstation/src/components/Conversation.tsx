import { EllipsisIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import type { AppContext } from "../../flows/lab-context.mts";
import { useConversation } from "../app";
import { emptyLine, ownTeamFirst, starterLines } from "../lib/first-run";
import type { Look } from "../lib/looks";
import { displayName, LEAD_WORKER, settingOf } from "../lib/roster";
import { PLAIN, useStatus } from "../lib/status";
import { cn } from "../lib/utils";
import type { Prefill } from "./Composer";
import { ConversationNotch } from "./ConversationNotch";
import { EditTeammateDialog } from "./EditTeammateDialog";
import { namesGateway } from "../../server/model-list.ts";
import { ConnectionBanner, isFeedStale } from "@flow-state-dev/ui/components/connection-banner.tsx";
import type { HarnessReadinessChipRow } from "@flow-state-dev/ui/components/harness-readiness.tsx";
import { OtherSessionsWaits } from "./OtherSessionsWaits";
import { ItemWaits } from "./work/ItemWaits";
import type { Popup } from "./Popups";
import { ConversationBody } from "./ConversationBody";
import { useDelegates } from "../lib/coders";
import { workerOf } from "../lib/task";

/** Nobody to hand work to, as before the first read. */
const NONE: readonly RosterEntry[] = [];

/** A borderless button in the conversation's header. */
const HEADER_BUTTON =
  "h-7 shrink-0 rounded-md border border-transparent px-2.5 text-sm font-medium text-text-2 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/**
 * The center: one of the worker's sessions, the one that is open. A divider marks where the turns
 * the worker reads word for word begin. The lines and the message box are `ConversationBody`'s; the
 * header is a notch over the top of the conversation (`ConversationNotch`):
 * the teammate and its status, opening to its description, settings, coders
 * and *Edit teammate*, which opens the rename-and-instructions form (with
 * *Reset to default* on a file's teammate you edited). A teammate the user
 * hired also gets *Fire* in the notch's ⋯ menu, which asks first in a row above
 * the conversation, with Keep focused, so a stray Enter keeps the teammate.
 */
export function Conversation({
  worker,
  sessionId,
  main = false,
  nameOf,
  lookOf,
  isCoding,
  onFire,
  onOpen,
  prefill,
  onPrefilled,
  workers = [],
  context,
  harnesses,
  onRecheck,
  onViewTasks,
  pin,
  sessionMenu,
}: {
  worker: RosterEntry;
  /** The roster as read: an empty conversation names the worker's delegates from it. */
  workers?: readonly RosterEntry[];
  /** What the lab works on and with; drawn over the conversation. */
  context?: AppContext;
  harnesses?: HarnessReadinessChipRow[];
  onRecheck?: () => Promise<unknown>;
  sessionId: string;
  /** It is the worker's main session: what waits on you in its other sessions shows here too. */
  main?: boolean;
  nameOf: (id: string) => string;
  lookOf: (id: string) => Look;
  /** The worker is the one coding tasks run on, not a teammate. */
  isCoding: (id: string) => boolean;
  onFire: () => Promise<void>;
  /** Open a popup over the conversation: a task it filed, or a message it sent. */
  onOpen: (popup: Popup) => void;
  /** Words a popup's follow-up adds to this conversation's composer, once per `n`. */
  prefill?: Prefill;
  /** Called once the composer took `prefill`'s words. */
  onPrefilled?: () => void;
  /** Show where this conversation's tasks are listed. */
  onViewTasks?: () => void;
  /** Whether what is open (this teammate, or one of its sessions) is pinned to the rail, and the header's Pin / Unpin; no button without it. */
  pin?: { readonly what: "teammate" | "session"; readonly pinned: boolean; readonly onToggle: () => void };
  /** The composer's menu of the teammate's sessions; none without it. */
  sessionMenu?: ReactNode;
}) {
  const followed = useConversation(sessionId);
  const view = followed?.view;
  // What the conversation's feed last heard from the server; a stale one greys the status and stops its clock.
  const connection = followed?.connection ?? "connecting";
  const stale = isFeedStale(connection);
  const model = settingOf(worker, "model") ?? context?.model;
  const status = useStatus(worker.id, sessionId, nameOf, isCoding, stale);
  const [panel, setPanel] = useState<"fire" | "edit">();
  // The header's ⋯ menu, and its button, where focus goes back to after Keep.
  const [menu, setMenu] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  // The notch's own button, where focus goes when ⋯ closed with the notch.
  const notchToggle = useRef<HTMLButtonElement>(null);
  // Who this conversation can hand work to now, as the board checks a filing: the view reads what it reads.
  const listed = useDelegates(worker, sessionId, workers);
  const delegates = useMemo(() => ownTeamFirst(listed.list ?? NONE, context), [listed.list, context]);
  // A starter line picked from the empty conversation: the composer takes it as its text, and nothing is sent.
  const [seed, setSeed] = useState<{ text: string; at: number }>();
  const keep = useRef<HTMLButtonElement>(null);
  // Keep (or Esc) closes the fire confirmation and puts focus back on the header's ⋯, where Fire was picked.
  const keepWorker = () => {
    setPanel(undefined);
    // A click on Keep can close the notch, taking ⋯ with it: then the notch's button takes focus.
    (moreButton.current?.isConnected ? moreButton.current : notchToggle.current)?.focus();
  };
  useEffect(() => {
    if (panel === "fire") keep.current?.focus();
  }, [panel]);
  const openTask = useCallback((taskId: string) => onOpen({ kind: "task", sessionId, taskId }), [onOpen, sessionId]);
  const openMessage = useCallback((sent: { to: string; messageId: string; text: string }) => onOpen({ kind: "message", from: worker.id, ...sent }), [onOpen, worker.id]);
  // A lost feed may be out of date: the bot and the pill both drop to idle, the words stay, dimmed.
  const shown = stale ? "idle" : status.state;
  // A failed coding task leaves the bot idle, but its pill keeps the failure's red, as the sidebar's line does.
  const failed = shown === "idle" && status.tone !== PLAIN;
  return (
    <main aria-label="Conversation" className="flex h-full min-h-0 min-w-0 flex-col">
      <EditTeammateDialog
        open={panel === "edit"}
        onOpenChange={(open) => setPanel(open ? "edit" : undefined)}
        worker={worker}
        look={lookOf(worker.id)}
        choices={{ models: context?.models }}
        defaults={{ model: context?.model }}
      />
      {/* A stopped feed comes back with the page: every conversation's feed reopens on load. */}
      <ConnectionBanner feed={{ state: connection }} onRetry={() => window.location.reload()} />
      {panel === "fire" ? (
        <div
          role="group"
          aria-label={`Fire ${displayName(worker)}?`}
          className="flex items-center gap-3 border-b border-border bg-(--redbg) px-6 py-2 text-sm"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              keepWorker();
            }
          }}
        >
          <span className="min-w-0 flex-1">Fire {displayName(worker)}? It leaves your roster; this conversation stays readable.</span>
          <button type="button" onClick={() => void onFire()} className={cn(HEADER_BUTTON, "border-border-strong text-destructive")}>
            Fire
          </button>
          <button ref={keep} type="button" onClick={keepWorker} className={cn(HEADER_BUTTON, "border-border-strong")}>
            Keep
          </button>
        </div>
      ) : null}
      <ConversationBody
        worker={worker}
        sessionId={sessionId}
        workers={workers}
        nameOf={nameOf}
        lookOf={lookOf}
        isCoding={isCoding}
        openTask={openTask}
        openMessage={openMessage}
        onViewTasks={onViewTasks}
        top={
          <ConversationNotch
            name={displayName(worker)}
            look={lookOf(worker.id)}
            state={shown}
            status={status}
            failed={failed}
            stale={stale}
            description={worker.description}
            context={context}
            preferredCoder={settingOf(worker, "preferredCoder")}
            delegates={listed.list}
            harnesses={harnesses}
            onRecheck={onRecheck}
            model={namesGateway(model) ? context?.model : model}
            toggleRef={notchToggle}
            pin={pin}
            actions={
              <>
                  <button type="button" onClick={() => setPanel("edit")} aria-haspopup="dialog" aria-label="Edit teammate" title="Edit teammate" className={HEADER_BUTTON}>
                    Edit
                  </button>
                  {worker.standard ? null : (
                    <div
                      className="relative"
                      onKeyDown={(event) => event.key === "Escape" && menu && (event.stopPropagation(), setMenu(false), moreButton.current?.focus())}
                      // A click outside or a Tab away closes it: focus leaving the button and its menu.
                      onBlur={(event) => menu && !event.currentTarget.contains(event.relatedTarget as Node | null) && setMenu(false)}
                    >
                      <button
                        ref={moreButton}
                        type="button"
                        aria-label={`More for ${displayName(worker)}`}
                        aria-haspopup="menu"
                        aria-expanded={menu}
                        onClick={() => setMenu((open) => !open)}
                        className={cn(HEADER_BUTTON, "grid w-8 place-items-center px-0")}
                      >
                        <EllipsisIcon aria-hidden className="size-4" />
                      </button>
                      {menu ? (
                        <div role="menu" className="absolute right-0 bottom-full z-20 mb-1 min-w-40 rounded-lg border border-border bg-card p-1 shadow-(--shadow-card)">
                          <button
                            type="button"
                            role="menuitem"
                            autoFocus
                            onClick={() => {
                              setMenu(false);
                              setPanel("fire");
                            }}
                            className="flex w-full rounded-md px-2.5 py-1.5 text-left text-sm text-danger hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            Fire {displayName(worker)}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  )}
              </>
            }
          />
        }
        // Its first words name who it hands work to, so they wait for that read.
        empty={listed.list === undefined && !listed.stale ? null : (
          <div className="mt-24 flex flex-col items-center gap-3 text-center text-sm text-muted-foreground">
            <p data-testid="conversation-empty">{emptyLine(worker, delegates)}</p>
            <ul aria-label="Starter lines" className="flex flex-col gap-1.5">
              {starterLines(worker, delegates).map((line) => (
                <li key={line}>
                  <button
                    type="button"
                    onClick={() => setSeed({ text: line, at: Date.now() })}
                    className="rounded-full border border-border bg-card px-3 py-1 text-xs text-foreground hover:bg-muted"
                  >
                    {line}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        composer={{ seed, prefill, onPrefilled, sessionMenu, codingOff: context?.coding.on === false ? context.coding : undefined }}
      >
        {main ? (
          <OtherSessionsWaits
            workerId={worker.id}
            sessionId={sessionId}
            whoOf={(task) => (isCoding(workerOf(task)) ? "The coding task" : nameOf(workerOf(task)))}
            onOpen={(at, taskId) => onOpen({ kind: "task", sessionId: at, taskId })}
          />
        ) : null}
        {main && worker.id === LEAD_WORKER ? <ItemWaits /> : null}
      </ConversationBody>
    </main>
  );
}
