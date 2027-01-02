/**
 * A teammate's sessions under its name in *Sessions*: *Main* and the latest few, *Show all* for the
 * rest, then the closed ones. One says when it is answering and when it waits on you, whether or not
 * it is the one on screen. Each but Main and the closed ones pins to the rail from here. Nothing is drawn while Main is the only one.
 */
import { ChevronRightIcon, PinIcon, PinOffIcon } from "lucide-react";
import { useState } from "react";
import type { ListedWorkerSession } from "@flow-state-dev/workforce/browser";
import { sessionGroups, sessionName } from "../lib/sessions";
import { cn } from "../lib/utils";
import { UnreadCount, YouPill } from "./marks";

const MORE = "flex w-full items-center gap-1 rounded-md px-2 py-1 text-left text-xs text-text-3 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

export function SessionsList({ name, listed, waitsOnYou, current, unread, onPick, pinned, onTogglePin }: {
  /** The teammate's name. */
  name: string;
  listed: readonly ListedWorkerSession[];
  waitsOnYou: (sessionId: string) => boolean;
  /** The session on screen, when it is one of these. */
  current: string | undefined;
  /** The new replies in Main since you last looked. */
  unread: number;
  onPick: (sessionId: string) => void;
  /** The sessions pinned to the rail, among other pins. */
  pinned: ReadonlySet<string>;
  onTogglePin: (sessionId: string) => void;
}) {
  const [all, setAll] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const { open, short, closed } = sessionGroups(listed, waitsOnYou, current);
  // A closed one on screen shows where it is.
  const closedOpen = showClosed || closed.some((s) => s.id === current);
  if (listed.every((s) => s.isDefault)) return null;
  const entry = (session: ListedWorkerSession) => {
    const waits = waitsOnYou(session.id);
    const isPinned = pinned.has(session.id);
    const pinWords = `${isPinned ? "Unpin" : "Pin"} ${sessionName(session)} ${isPinned ? "from" : "to"} the rail`;
    return (
      <li key={session.id} className="group/session relative">
        <button
          type="button"
          data-session={session.id}
          aria-current={session.id === current ? "true" : undefined}
          title={sessionName(session)}
          onClick={() => onPick(session.id)}
          className={cn(
            "flex w-full items-center gap-2 rounded-md border border-transparent px-2 py-1 text-left text-sm focus-visible:outline-2 focus-visible:outline-ring",
            !session.isDefault && !session.closed && "pr-8",
            session.id === current ? "border-border bg-card font-medium text-foreground shadow-(--shadow-card)" : "text-text-2 hover:bg-accent hover:text-foreground",
          )}
        >
          <span className="min-w-0 flex-1 truncate">{sessionName(session)}</span>
          {session.running ? (
            <span data-answering className="block size-1.5 shrink-0 animate-pulse rounded-full bg-brand motion-reduce:animate-none">
              <span className="sr-only">answering</span>
            </span>
          ) : null}
          {waits ? <YouPill /> : null}
          {session.isDefault ? <UnreadCount count={unread} /> : null}
        </button>
        {session.isDefault || session.closed ? null : (
          <button
            type="button"
            aria-label={pinWords}
            title={pinWords}
            aria-pressed={isPinned}
            onClick={() => onTogglePin(session.id)}
            className={cn(
              "absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded-md text-text-3 hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:opacity-100",
              !isPinned && "opacity-0 group-hover/session:opacity-100",
            )}
          >
            {isPinned ? <PinOffIcon aria-hidden className="size-3.5" /> : <PinIcon aria-hidden className="size-3.5" />}
          </button>
        )}
      </li>
    );
  };
  return (
    <div data-sessions-of={name} className="mt-0.5 mb-1 ml-5 border-l border-border pl-2">
      <ul aria-label={`${name}'s sessions`} className="flex flex-col gap-0.5">
        {(all ? open : short).map(entry)}
      </ul>
      {short.length === open.length ? null : (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={MORE}>
          {all ? "Show fewer" : `Show all (${open.length})`}
        </button>
      )}
      {closed.length === 0 ? null : (
        <>
          <button type="button" aria-expanded={closedOpen} onClick={() => setShowClosed(!closedOpen)} className={MORE}>
            <ChevronRightIcon aria-hidden className={cn("size-3 shrink-0 transition-transform", closedOpen && "rotate-90")} />
            Closed ({closed.length})
          </button>
          {closedOpen ? (
            <ul aria-label={`${name}'s closed sessions`} className="flex flex-col gap-0.5">
              {closed.map(entry)}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}
