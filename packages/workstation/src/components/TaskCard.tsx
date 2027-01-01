import { Fragment, memo, type HTMLAttributes, type ReactElement, type ReactNode } from "react";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { attemptRunningMs, destinationLabel, harnessOf, modelOf, taskStanding, taskStatus, workerOf } from "../lib/task";
import { useEntrySize } from "../lib/conversation-look";
import { isMerged, landedLabel } from "../lib/pull-requests";
import { taskPresentation } from "../lib/task-presentation";
import { cn } from "../lib/utils";
import { useNow } from "../lib/use-watch";
import { Spend } from "@flow-state-dev/ui/components/spend.tsx";
import { HarnessLogo, HarnessMark } from "./HarnessLogo";
import { LineTime } from "./LineTime";
import { Landed, TaskReply } from "./TaskResult";
import { EntryStateMark, WorkEntry, type EntryState } from "./WorkEntry";

/** "Draft the PM role" as it reads after "Asked writer to". */
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** A task's line, the same in the conversation and on the popup: a coding task, or what was asked of whom. */
export function taskLine(task: { title: string; to: string }, coding: boolean, nameOf: (id: string) => string): string {
  return coding ? `Coding task: ${task.title}` : `Asked ${nameOf(task.to)} to ${lowerFirst(task.title)}`;
}

/** What a coding task runs on, as its line names it: the harness, and the model when its run reported one. */
export function runsOn(task: { harness?: string; model?: string }): string | undefined {
  if (task.harness === undefined) return undefined;
  return task.model === undefined ? task.harness : `${task.harness} · ${task.model}`;
}

/** A coding task line's accessible name: its line, and what it runs on. */
export const taskLabel = (line: string, task: { harness?: string; model?: string }) => {
  const on = runsOn(task);
  return on === undefined ? line : `${line}, on ${on}`;
};

/** The `parts` there are, a dot between each two. */
const dotted = (parts: readonly (ReactElement | null)[]) =>
  parts.filter((part) => part !== null).map((part, i) => (
    <Fragment key={part.key}>
      {i === 0 ? null : <span aria-hidden>·</span>}
      {part}
    </Fragment>
  ));

/** How long an active task has run, coarse for its card: "42s", "2m", "3h", "2d". */
function sinceShort(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86_400)}d`;
}

/**
 * A task's one line, shared by its card and a review's line in the conversation: a tile, the title (after an
 * optional mark), a mono meta line under it, and what trails it (a pill, buttons).
 */
export function TaskRow({
  tile,
  mark,
  title,
  meta,
  trailing,
  wraps = false,
  className,
  ...rest
}: {
  tile: ReactNode;
  mark?: ReactNode;
  title: string;
  /** The mono line under the title; left out when `undefined`. */
  meta?: ReactNode;
  trailing: ReactNode;
  /** In a narrow conversation, put what trails it on a line of its own rather than squeeze the title out. */
  wraps?: boolean;
} & Omit<HTMLAttributes<HTMLElement>, "title">) {
  return (
    <div {...rest} className={cn("relative flex w-full items-center gap-3 rounded-xl border border-border bg-card px-3 py-2 text-sm", wraps && "flex-wrap", className)}>
      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-md bg-(--wash2) text-text-2">
        {tile}
      </span>
      <span className={cn("flex flex-1 flex-col gap-0.5", wraps ? "min-w-40" : "min-w-0")}>
        <span className="flex min-w-0 items-center gap-1.5">
          {mark}
          <span className="truncate font-medium text-foreground" title={title}>
            {title}
          </span>
        </span>
        {meta === undefined ? null : <span className="flex min-w-0 items-center gap-1.5 font-mono text-xs text-text-3">{meta}</span>}
      </span>
      {wraps ? <span className="ml-auto flex items-center gap-2">{trailing}</span> : trailing}
    </div>
  );
}

/**
 * A task a conversation filed, in the thread, at the size this viewer chose
 * (`lib/conversation-look`): a line, a small box, or a full-width card. Each
 * shows whose it is (a harness's mark for a coding task, the teammate's
 * picture for a teammate's), its title and how it stands, and opens the
 * task's run in a popup, where its buttons are. What it runs on, what it
 * spent and where it lands are on the card, and in what a line opens to; a
 * finished one's line opens to its result too.
 * Memoized, like a conversation's entries.
 */
export const TaskCard = memo(function TaskCard({
  task,
  nameOf,
  avatar,
  coding = false,
  stale = false,
  onOpen,
}: {
  /** The board's row, or a filed task's stand-in before its row is read. */
  task: CodingBoardTask;
  nameOf: (id: string) => string;
  /** The teammate's avatar, shown on a teammate's task. */
  avatar?: ReactNode;
  /** It is a coding task: a background task, not a teammate's. */
  coding?: boolean;
  /** The conversation's feed is behind: a lease isn't read as lapsed, as the panel's sections don't. */
  stale?: boolean;
  onOpen: (taskId: string) => void;
}) {
  const size = useEntrySize(coding ? "coding" : "task");
  const line = taskLine({ title: task.title, to: workerOf(task) }, coding, nameOf);
  const runs = { harness: harnessOf(task), model: modelOf(task) };
  // The tile's mark names the harness, so the line names only the model.
  const on = coding ? runs.model : undefined;
  const goes = coding ? destinationLabel(task) : undefined;
  // A clock that ticks while a lease is on it (its run's or filed work's), so the card leaves Running when that lease lapses, as the panel's does.
  const now = useNow(1_000, !stale && (task.leaseUntil != null || task.filedWork != null));
  const standing = taskStanding(task, now, { stale });
  const state = taskPresentation(task, undefined, standing);
  const status = taskStatus(task);
  // Only a task that runs or waits on you counts up (`taskStanding`), and not past its hold; an idle one says what it waits on, an ended one how it ended.
  const running = standing === "running" || standing === "waiting" ? attemptRunningMs(task, now) : undefined;
  const since = running === undefined ? undefined : sinceShort(running);
  const stood: EntryState = state.word === "done" && isMerged(task) ? { ...state, word: "merged" } : state;
  const spent = coding && task.spend != null;
  // What it runs on and spent, and where it goes: mono, like every other model, token and path in the app.
  const facts = [
    on === undefined ? null : (
      <span key="on" className="truncate" data-harness>
        {on}
      </span>
    ),
    // What its runs spent: tokens, and the charge when the vendor reported one. The tag before names the model.
    spent ? <Spend key="spend" spend={{ ...task.spend!, model: null }} className="w-auto shrink-0" /> : null,
    goes === undefined ? null : (
      <span key="goes" data-task-destination className="shrink-0">
        {goes}
      </span>
    ),
  ];
  const label = coding ? taskLabel(line, runs) : line;
  const open = () => onOpen(task.id);
  const drawn = { "data-entry": "task", "data-status": status };
  if (size !== "large") {
    const ended = status === "done" || status === "failed" || status === "cancelled";
    const told = dotted([
      ...facts,
      coding && status === "done" ? <Landed key="landed" task={task} /> : null,
      ended && task.completedAt != null ? (
        <span key="ended">
          ended <LineTime ts={task.completedAt} />
        </span>
      ) : null,
    ]);
    return (
      <WorkEntry
        {...drawn}
        size={size}
        face={coding ? <HarnessLogo harness={task.harness} /> : avatar}
        who={coding ? (runs.harness ?? "Coding task") : nameOf(workerOf(task))}
        title={task.title}
        state={stood}
        time={since}
        label={label}
        onOpen={open}
      >
        {told.length === 0 ? null : <span className="flex max-w-full flex-wrap items-center gap-1.5 font-mono text-xs text-text-3">{told}</span>}
        {/* What was asked, for a task whose title is only its name. */}
        {task.goal === task.title ? null : <p className="line-clamp-3 wrap-anywhere text-text-2">{task.goal}</p>}
        {ended ? <TaskReply taskId={task.id} /> : null}
      </WorkEntry>
    );
  }
  return (
    <TaskRow
      {...drawn}
      className="hover:border-border-strong"
      tile={coding ? <HarnessMark harness={task.harness} className="size-4" /> : avatar}
      // A coding task leads with its title (the tile says it is code); a teammate's says what was asked of whom.
      title={coding ? task.title : line}
      // The card is one control, so where its work landed is words here, and the link is in its popup.
      meta={dotted([
        ...facts,
        task.landed == null ? null : (
          <span key="landed" data-task-landed={task.landed.kind} className="shrink-0">
            {landedLabel(task.landed)}
          </span>
        ),
      ])}
      trailing={
        <>
          <EntryStateMark state={stood} time={since} pill />
          <button
            type="button"
            aria-label={label}
            onClick={open}
            // One control: its ::after stretches over the card, so a click anywhere on the card is this button's, with one tab stop.
            className="shrink-0 rounded-md border border-border-strong px-2.5 py-1 text-xs font-medium text-foreground after:absolute after:inset-0 after:rounded-xl after:content-[''] hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
          >
            Open
          </button>
        </>
      }
    />
  );
});
