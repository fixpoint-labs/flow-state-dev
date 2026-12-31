/**
 * The composer's session menu: it names the session you write in, and moves to another of the
 * teammate's, starts one, and renames or closes the open one. Main is neither renamed nor closed, and
 * one that is answering or waits on you can't be closed. A direct report's has no *New session*,
 * and shows only once it has other sessions: the list a teammate is in decides (`userSession`).
 */
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ListedWorkerSession, RosterEntry } from "@flow-state-dev/workforce/browser";
import { errorText } from "@flow-state-dev/core/helpers";
import { focusComposer } from "../lib/keys";
import { displayName, listOf } from "../lib/roster";
import { sessionGroups, sessionName, useSessionCalls, useWorkerSessions } from "../lib/sessions";
import { useNeeds } from "../lib/status";
import { YouPill } from "./marks";
import { field, plain, primary, TeammateDialog } from "./TeammateForms";

const ITEM = "flex min-h-8 cursor-default items-center gap-2 rounded-sm px-2 py-1 text-sm outline-none select-none data-highlighted:bg-accent";
const LABEL = "px-2 pt-1.5 pb-0.5 text-xs text-text-3";

export function SessionMenu({ worker, sessionId, onPick, onStart, onClosed }: {
  worker: RosterEntry;
  /** The session on screen. */
  sessionId: string;
  onPick: (sessionId: string) => void;
  /** Start a session with the teammate, and open it. */
  onStart: () => Promise<void>;
  /** The session on screen was closed. */
  onClosed: () => void;
}) {
  const calls = useSessionCalls();
  const listed = useWorkerSessions(worker.id);
  const needs = useNeeds();
  const [all, setAll] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [failed, setFailed] = useState<string>();
  // Set by a pick that opens the rename form, which takes focus itself.
  const opensForm = useRef(false);
  const offers = listOf(worker) === "sessions";
  if (listed === undefined || (!offers && listed.every((s) => s.isDefault))) return null;
  const waitsOnYou = (id: string) => needs?.some((need) => need.sessionId === id) === true;
  // A session just started is on screen before the list has it.
  const current = listed.find((s) => s.id === sessionId);
  const { open, short, closed } = sessionGroups(listed, waitsOnYou, sessionId);
  // Until the inbox is read, whether it waits on you isn't known.
  const closable = current !== undefined && !current.isDefault && !current.closed && !current.running && needs !== undefined && !waitsOnYou(sessionId);
  const run = (act: () => Promise<void>, what: string) => {
    setFailed(undefined);
    act().catch((error: unknown) => setFailed(`${what}: ${errorText(error)}`));
  };
  const entry = (session: ListedWorkerSession) => (
    <DropdownMenu.RadioItem key={session.id} value={session.id} className={ITEM}>
      <span className="flex size-4 shrink-0 items-center justify-center">
        <DropdownMenu.ItemIndicator>
          <CheckIcon aria-hidden className="size-4" />
        </DropdownMenu.ItemIndicator>
      </span>
      <span className="min-w-0 flex-1 truncate">{sessionName(session)}</span>
      {session.running ? <span className="shrink-0 text-xs text-brand">answering</span> : null}
      {waitsOnYou(session.id) ? <YouPill /> : null}
    </DropdownMenu.RadioItem>
  );
  return (
    <>
      <DropdownMenu.Root onOpenChange={(next) => next && setAll(false)}>
        <DropdownMenu.Trigger
          data-session-menu
          aria-label={`Session: ${sessionName(current)}`}
          title="Switch, start, rename or close a session"
          className="flex h-8 max-w-56 min-w-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-text-2 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-accent"
        >
          <span className="truncate">{sessionName(current)}</span>
          <ChevronDownIcon aria-hidden className="size-3.5 shrink-0" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            side="top"
            align="start"
            sideOffset={6}
            collisionPadding={12}
            aria-label={`${displayName(worker)}'s sessions`}
            onCloseAutoFocus={(event) => {
              if (!opensForm.current) return;
              opensForm.current = false;
              event.preventDefault();
              setRenaming(true);
            }}
            className="z-50 max-h-(--radix-dropdown-menu-content-available-height) w-64 overflow-y-auto rounded-md border border-border-strong bg-popover p-1 text-popover-foreground shadow-lg"
          >
            <DropdownMenu.RadioGroup value={sessionId} onValueChange={onPick}>
              {(all ? open : short).map(entry)}
              {all && closed.length > 0 ? (
                <>
                  <DropdownMenu.Label className={LABEL}>Closed</DropdownMenu.Label>
                  {closed.map(entry)}
                </>
              ) : null}
            </DropdownMenu.RadioGroup>
            {all || (short.length === open.length && closed.length === 0) ? null : (
              <DropdownMenu.Item
                className={`${ITEM} text-text-2`}
                onSelect={(event) => {
                  event.preventDefault();
                  setAll(true);
                }}
              >
                <span className="pl-6">Show all ({listed.length})</span>
              </DropdownMenu.Item>
            )}
            {offers || (current !== undefined && !current.isDefault) ? <DropdownMenu.Separator className="my-1 h-px bg-border" /> : null}
            {offers ? (
              <DropdownMenu.Item className={ITEM} onSelect={() => run(onStart, "Not started")}>
                <span className="pl-6">New session</span>
              </DropdownMenu.Item>
            ) : null}
            {current === undefined || current.isDefault ? null : (
              <DropdownMenu.Item className={ITEM} onSelect={() => (opensForm.current = true)}>
                <span className="pl-6">Rename</span>
              </DropdownMenu.Item>
            )}
            {closable ? (
              <DropdownMenu.Item
                className={ITEM}
                onSelect={() =>
                  run(async () => {
                    await calls.close(sessionId);
                    onClosed();
                  }, "Not closed")
                }
              >
                <span className="flex flex-col pl-6">
                  Close
                  <span className="text-xs text-text-3">Nothing is deleted</span>
                </span>
              </DropdownMenu.Item>
            ) : null}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {failed === undefined ? null : (
        <span role="alert" className="min-w-0 truncate text-xs text-destructive" title={failed}>
          {failed}
        </span>
      )}
      <TeammateDialog open={renaming} onOpenChange={setRenaming} title="Rename session" description={`What this session with ${displayName(worker)} is called.`}>
        {renaming ? (
          <RenameForm
            name={sessionName(current)}
            onSave={async (name) => {
              if (name !== "") await calls.rename(sessionId, name);
              setRenaming(false);
              focusComposer(sessionId);
            }}
            onCancel={() => setRenaming(false)}
          />
        ) : null}
      </TeammateDialog>
    </>
  );
}

/** The new name, starting from the one it has. Saved empty, the old one stays. */
function RenameForm({ name, onSave, onCancel }: { name: string; onSave: (name: string) => Promise<void>; onCancel: () => void }) {
  const [next, setNext] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.select(), []);
  const save = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    onSave(next.trim()).catch((thrown: unknown) => {
      setBusy(false);
      setError(errorText(thrown));
    });
  };
  return (
    <form aria-label="Rename session" onSubmit={save} className="flex flex-col gap-3 text-sm">
      <input ref={input} aria-label="Session name" value={next} onChange={(event) => setNext(event.target.value)} className={field} />
      {error === undefined ? null : (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={plain}>
          Cancel
        </button>
        <button type="submit" disabled={busy} className={primary}>
          Save
        </button>
      </div>
    </form>
  );
}
