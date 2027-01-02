import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { BanIcon, BookOpenIcon, BrainIcon, CircleAlertIcon, ClockIcon, GitPullRequestIcon, GlobeIcon, HourglassIcon, ListChecksIcon, ListTodoIcon, MessageSquareTextIcon, PanelRightCloseIcon, PencilIcon, RepeatIcon, SearchIcon, ShieldCheckIcon, TerminalIcon, WrenchIcon, XIcon, type LucideIcon } from "lucide-react";
import { useView } from "@flow-state-dev/react";
import { UiFill } from "@flow-state-dev/app/react";
import { listedRoutineSchema, routinesView, type ListedRoutine, type RosterEntry } from "@flow-state-dev/workforce/browser";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import type { TaskStanding } from "../lib/task";
import { useAppClient, useTasks } from "../app";
import { displayName } from "../lib/roster";
import { useNow, useStale } from "../lib/use-watch";
import { attemptRunningMs, elapsedText, holdPrompt, harnessOf, isLongRunning, modelOf, nowLine, taskStanding, timeSignalOf, taskStatus, waitsOnLine, workerOf } from "../lib/task";
import { clearMark, useCleared } from "../lib/cleared";
import { taskPresentation } from "../lib/task-presentation";
import { cn } from "../lib/utils";
import { STALE_CLASS } from "@flow-state-dev/ui/components/connection-banner.tsx";
import { costAmount, tokenCount, tokenTotal } from "@flow-state-dev/ui/components/spend.tsx";
import { taskSignal } from "@flow-state-dev/ui/components/task-signals.tsx";
import { reasonLine, type Popup } from "./Popups";
import { taskLabel, taskLine } from "./TaskCard";
import { AttentionDot } from "./marks";
import { RAIL_ON } from "./RailTabs";
import { RailTip, RailTips } from "./RailTip";
import { PanelSection, panelSectionListId } from "./PanelSection";
import { PullRequestBadge, PullRequestsList } from "./PullRequestsList";
import { AnchorsOff, TaskAnchor } from "./task-anchors";
import { PanelCard } from "./PanelCard";
import { Avatar } from "./Avatar";
import { HarnessLogo } from "./HarnessLogo";
import type { BotStatus, Look } from "../lib/looks";
import { PanelSheetsProvider, SheetItem, type PanelSheets } from "./SheetItem";
import { TabIcon } from "./TabIcon";
import { useFillLinks } from "./fill-links";
import type { WorkstationPanelTabProps } from "./fill-props";
import { PANEL_TABS, usePanelTab, type PanelTab } from "../lib/panel-tab";
import { WORKSTATION_KIT, usePluginFills } from "../lib/plugin-fills";
import { useSidebarLook } from "../lib/sidebar-look";
import { useNeeds } from "../lib/status";
import { groupedByItem, useTaskItems, WORK_PAGE, type TaskItem } from "../lib/work-items";
import { workTypeOf, type WorkType } from "../lib/work-type";
import { useOpenSections } from "../lib/task-sections";
import { isOpenPullRequest, openPullRequestsByTask, teammatePullRequests } from "../lib/pull-requests";
import { errorText } from "@flow-state-dev/core/helpers";

/**
 * How many cards a section shows before *Show N more*: enough to answer
 * "what is going on?" at a glance, few enough that one busy section never
 * pushes the others out of sight.
 */
const FIRST_SHOWN = 5;

/**
 * The panel's task sections, in order, and whether each starts open. The
 * three sections of open tasks start open; *Failed* and *Done* start closed, one click
 * away. A section with no tasks isn't drawn.
 */
const SECTIONS = [
  { id: "running", label: "Running", open: true },
  { id: "waiting", label: "Waiting on You", open: true },
  { id: "idle", label: "Idle", open: true },
  { id: "failed", label: "Failed", open: false },
  { id: "done", label: "Done", open: false },
] as const;
type Section = (typeof SECTIONS)[number]["id"];
const SECTION_DEFAULTS = Object.fromEntries(SECTIONS.map((s) => [s.id, s.open])) as Record<Section, boolean>;

/** The name of the work item some tasks are under, with a dot while it waits on you. It opens the item. */
function ItemName({ item, waits, onOpen }: { item: TaskItem; waits: boolean; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="flex min-w-0 items-center gap-2 rounded-sm px-1 text-left text-xs font-medium text-text-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
      {waits ? <AttentionDot /> : null}
      <span className="min-w-0 truncate">{item.name}</span>
    </button>
  );
}

/** Each tab's name: its accessible name and the title of its hover preview, as the rail shows only its icon. */
const PANEL_NAMES: Record<PanelTab, string> = { tasks: "Tasks", "pull-requests": "Pull requests", routines: "Routines" };

/** What each tab holds: the line under its name in the rail's hover preview. */
const PANEL_HINTS: Record<PanelTab, string> = {
  tasks: "This teammate's coding tasks, by where each stands",
  "pull-requests": "The pull requests this teammate's tasks opened",
  routines: "What this teammate runs on a schedule",
};

/** What each tab's count, beside its name in the header, counts. */
const PANEL_COUNTED: Record<PanelTab, string> = { tasks: "active", "pull-requests": "open", routines: "scheduled" };

/** Each panel tab's icon, beside its name: drawn in the tab's own text colour, and hidden from its accessible name. */
const PANEL_ICONS: Record<PanelTab, LucideIcon> = { tasks: ListChecksIcon, "pull-requests": GitPullRequestIcon, routines: RepeatIcon };

/** The icon a compact card has for the work its run is doing. */
const WORK_ICONS: Record<WorkType, LucideIcon> = {
  thinking: BrainIcon,
  command: TerminalIcon,
  edit: PencilIcon,
  read: BookOpenIcon,
  search: SearchIcon,
  fetch: GlobeIcon,
  plan: ListTodoIcon,
  tool: WrenchIcon,
  check: ShieldCheckIcon,
  start: HourglassIcon,
  message: MessageSquareTextIcon,
};

/** The `workstation` kit's slot a plugin adds a tab of this panel with (`kit.mts`). */
const PLUGIN_TABS = "panelTabs";

/** Whether `id` names a built-in tab, not a plugin's. */
const isBuiltIn = (id: string): id is PanelTab => (PANEL_TABS as readonly string[]).includes(id);

/**
 * The plugins' tabs on teammate `workerId`'s panel, in order (`order`, then install order), after
 * the built-in ones: each with no `worker`, and each whose `worker` is this one. One keyed as a
 * built-in tab is not drawn, and is reported once on the console. `settled` is whether the fills
 * view has answered: until it has, a kept plugin tab isn't known to be gone.
 */
function usePluginTabs(workerId: string) {
  const { settled, fills } = usePluginFills(PLUGIN_TABS, PANEL_TABS, "panel tab", "a built-in tab's own key");
  const shown = useMemo(() => fills.filter((fill) => typeof fill.fields?.worker !== "string" || fill.fields.worker === workerId), [fills, workerId]);
  return { settled, fills: shown };
}

/**
 * Newest first: by when it ended, else when it first started, else when it
 * was filed, as the row's view reads them. A retry keeps the first start, so a
 * retried task holds its place. A row with no time keeps its board order,
 * after the timed ones.
 */
function newestFirst(tasks: readonly CodingBoardTask[]): CodingBoardTask[] {
  const at = (t: CodingBoardTask) => t.completedAt ?? t.startedAt ?? t.createdAt ?? undefined;
  return tasks
    .map((t, i) => ({ t, i }))
    .sort((a, b) => {
      const x = at(a.t);
      const y = at(b.t);
      if (x === undefined || y === undefined) return x === y ? a.i - b.i : x === undefined ? 1 : -1;
      return y - x || a.i - b.i;
    })
    .map(({ t }) => t);
}

/**
 * A teammate's tasks, split into the panel's sections, each newest first:
 * the open ones holding something for you (*Waiting on You*), the others
 * something is actually working on right now (*Running*, `taskStanding`: a run
 * holds its lease, or the lease of work it filed, at any depth, at `now`), the
 * rest of the open ones, just waiting on something (*Idle*: queued, owing a
 * turn, waiting on a pull request, parked on filed work that is only queued
 * or held, or a run whose lease lapsed), the failed ones
 * less those the viewer cleared, and the done ones: completed, cancelled,
 * and failed ones the viewer cleared. Every task lands in one section, so
 * finished work stays findable and *Clear* moves a failure out of the way,
 * never out of reach.
 *
 * `now` is the cards' own tick, so a card's section and its time signal
 * agree. While the feed is `stale` a lapsed lease isn't read as stopped, as
 * the signal doesn't call it quiet: the task keeps its section.
 */
function groupTasks(tasks: readonly CodingBoardTask[], cleared: ReadonlySet<string>, now: number, stale: boolean): Record<Section, CodingBoardTask[]> {
  const standing = new Map(tasks.map((t) => [t, taskStanding(t, now, { stale })]));
  const of = (...standings: TaskStanding[]) => newestFirst(tasks.filter((t) => standings.includes(standing.get(t)!)));
  const isCleared = (t: CodingBoardTask) => standing.get(t) === "failed" && cleared.has(clearMark(t));
  return {
    running: of("running"),
    waiting: of("waiting"),
    idle: of("idle"),
    failed: of("failed").filter((t) => !isCleared(t)),
    done: newestFirst(tasks.filter((t) => standing.get(t) === "done" || standing.get(t) === "cancelled" || isCleared(t))),
  };
}

/** The bot on a teammate's task card, by the section it is listed in: running, waiting on you, idle, else ended. */
function botState(task: CodingBoardTask, section: Section): BotStatus {
  if (task.status === "queued") return "queued";
  return section === "running" ? "running" : section === "waiting" ? "needs" : section === "idle" ? "idle" : "done";
}

/**
 * The right pane: three tabs, *Tasks*, *Routines* and *PRs*, each counted
 * (the open tasks, the routines, the open pull requests), then a tab for each
 * fill of the `panelTabs` slot, uncounted, its icon the one it names (`TabIcon`) and
 * its body the fill drawn with this teammate (`WorkstationPanelTabProps`). The open
 * tab is kept per teammate in this browser. The tabs are icons on a rail at the far right;
 * clicking the open one folds the panel to that rail (`folded`), and any tab
 * opens it again. Folded, the lists stay mounted and hidden. No tab carries a yellow count: on *Tasks* the
 * *Waiting on You* title and each card under it carry a small yellow dot, and
 * *PRs* lists what the runs of this conversation's tasks recorded opening
 * (`PullRequestsList`), which has nothing to answer here, it only links out.
 *
 * *Tasks*: one list of collapsible sections, *Running*, *Waiting on You*,
 * *Idle*, *Failed* and *Done*, each headed by its name and count and listing
 * its tasks as cards, newest first. A section with no tasks isn't drawn; the
 * first three start open, *Failed* and *Done* closed, and each one's state is
 * kept per teammate in this browser. A section shows its first five cards,
 * then *Show N more* / *Show fewer*. *Failed* has *Clear*, which moves its
 * tasks to *Done* in this browser; the tasks themselves are unchanged. *Done*
 * holds completed and cancelled tasks too, a cancelled one marked so on its
 * card. A card with an open pull request carries a `#N` badge per pull request,
 * linking to it on GitHub. A card opens its task in the sheet beside the panel, or closes it when it is the open one, and carries its time: an
 * active one's clock on this attempt, with a line saying what it is doing now,
 * and *Long-running* once it has been open a day; an ended one's age. An idle
 * card is doing nothing, so it has no clock, no activity line and no
 * *Long-running*: only what it waits on, when the row says. With compact tasks chosen in Settings
 * (`sidebar-look`) a card is its title, its time and its pull requests, with an icon for the work its
 * run is doing; pointing at it shows the rest. Then
 * what this conversation's coding tasks spent. *Routines*: each clock routine
 * it files and event routine it hears, with when it next runs or what it
 * follows, and *Paused* on a paused one. Only a teammate that can save a routine
 * has the tab (`managesRoutines`).
 * The teammate's own description and *Edit* live in the conversation's header.
 */
export function TeammatePanel({
  worker,
  sessionId,
  openTask,
  openedSheet,
  isCoding,
  nameOf,
  lookOf,
  onOpen,
  onNewRoutine,
  folded = false,
  onFold,
}: {
  worker: RosterEntry;
  /** The teammate's one conversation: the tasks listed are the ones it filed. */
  sessionId: string;
  /** The task open in the sheet, if one is: its card is marked. */
  openTask: string | undefined;
  /** The plugin sheet open, if one is, and the item it was opened for: that `SheetItem` is marked. */
  openedSheet?: { sheet: string; item?: string };
  nameOf: (id: string) => string;
  /** A teammate's look, for the avatar on its tasks' cards. */
  lookOf: (id: string) => Look;
  isCoding: (id: string) => boolean;
  onOpen: (popup: Popup) => void;
  /** *New routine*: routines are asked for in words, so this hands the teammate's composer a start. */
  onNewRoutine?: () => void;
  /** Folded to its rail: only the tab icons show. */
  folded?: boolean;
  /** Fold or open the panel; without it the open tab never folds it. */
  onFold?: (folded: boolean) => void;
}) {
  // The board's read can fail while the conversation's feed is live: its rows are then the last read, and stale too.
  const board = useTasks(sessionId);
  // Its routines: Workforce's routines view, read with no session, kept to the ones acting through this teammate.
  const { client, pollIntervalMs } = useAppClient();
  const listed = useView(routinesView, {}, { client, pollIntervalMs }).value;
  const routines = useMemo(() => routinesOf(listed, worker.id), [listed, worker.id]);
  const tasks = useMemo(() => board.value ?? [], [board.value]);
  const stale = useStale(sessionId) || board.stale;
  const [cleared, clearFailed] = useCleared(sessionId);
  // A running clock ticks each second; it holds while the feed is stale, as the status line's age does.
  const now = useNow(1_000, !stale);
  // Sectioned on the cards' own tick: a run whose lease lapses leaves Running as its card stops saying working.
  const groups = useMemo(() => groupTasks(tasks, cleared, now, stale), [tasks, cleared, now, stale]);
  const compact = useSidebarLook().tasks === "compact";
  // Which work item each task is for, and the items that wait on you.
  const itemsOf = useTaskItems(sessionId);
  const needs = useNeeds();
  const itemsThatWait = useMemo(() => new Set((needs ?? []).flatMap(({ item }) => item ?? [])), [needs]);
  // Each section open or closed, kept per teammate; and the ones showing all their cards, for this visit only.
  const [isOpen, toggleSection] = useOpenSections(worker.id, SECTION_DEFAULTS);
  const [showingAll, setShowingAll] = useState<ReadonlySet<Section>>(new Set());
  const name = displayName(worker);
  // The panel's own tabs, the open one kept per teammate; the pull requests its tasks' runs recorded, newest task first.
  const panelTabs = useRef<Record<string, HTMLButtonElement | null>>({});
  const pullRequests = useMemo(() => (board.value === undefined ? undefined : teammatePullRequests(newestFirst(board.value))), [board.value]);
  // Tasks shows once it has a task, Pull Requests once it has a pull request; until a read answers, each shows. Routines shows on a teammate that can keep its own. Every plugin tab always shows.
  const { settled: pluginTabsSettled, fills: pluginTabs } = usePluginTabs(worker.id);
  const withContent: string[] = [
    ...PANEL_TABS.filter((id) =>
      id === "tasks" ? board.value === undefined || tasks.length > 0 : id === "pull-requests" ? pullRequests === undefined || pullRequests.length > 0 : worker.managesRoutines,
    ),
    ...pluginTabs.map((fill) => fill.key),
  ];
  // With none of them, Tasks shows its empty state, so the panel always has a tab to fold to and open from.
  const visibleTabs = withContent.length > 0 ? withContent : ["tasks"];
  const [panelTab, setPanelTab] = usePanelTab(worker.id, visibleTabs, !pluginTabsSettled);
  const pluginTab = pluginTabs.find((fill) => fill.key === panelTab);
  // A kept plugin tab whose fill hasn't been listed yet is named once it is.
  const tabName = (id: string) => (isBuiltIn(id) ? PANEL_NAMES[id] : (pluginTabs.find((fill) => fill.key === id)?.title ?? ""));
  const tabIcon = (id: string) => {
    const icon = pluginTabs.find((fill) => fill.key === id)?.fields?.icon;
    return typeof icon === "string" ? icon : undefined;
  };
  // What a plugin tab is drawn with: `openSheet` closes the sheet it names when that is the open one; `SheetItem` is a card that does it.
  const sheets = useMemo<PanelSheets>(
    () => ({ opened: openedSheet, open: (sheet, item) => onOpen({ kind: "sheet", sheet, ...(item === undefined ? {} : { item }) }) }),
    [openedSheet, onOpen],
  );
  const links = useFillLinks();
  const pluginProps = useMemo(
    () => ({ workerId: worker.id, sessionId, ...links, openSheet: sheets.open, SheetItem }) satisfies WorkstationPanelTabProps,
    [worker.id, sessionId, links, sheets.open],
  );
  // The rail shows once there is more than one tab to pick, or as the way back into a folded panel; with one tab its header folds it.
  const rail = visibleTabs.length > 1 || folded;
  // Set by a fold from the header, which hides itself, or a click on the open tab, which needn't focus it.
  const refocusTab = useRef(false);
  useEffect(() => {
    if (!folded || !refocusTab.current) return;
    refocusTab.current = false;
    panelTabs.current[panelTab]?.focus();
  }, [folded, panelTab]);
  // Tasks counts the open ones, by the sections' own grouping: what *Running*, *Waiting on You* and *Idle* list.
  const panelCounts: Record<PanelTab, number> = { tasks: groups.running.length + groups.waiting.length + groups.idle.length, routines: routines.length, "pull-requests": pullRequests?.filter(isOpenPullRequest).length ?? 0 };
  // Each task's open pull requests, for the badges on its card: the ones the PRs tab lists under that task.
  const openPullRequests = useMemo(() => openPullRequestsByTask(pullRequests ?? []), [pullRequests]);
  const onPanelTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const next = visibleTabs[(visibleTabs.indexOf(panelTab) + step + visibleTabs.length) % visibleTabs.length]!;
    setPanelTab(next);
    panelTabs.current[next]?.focus();
  };

  const toggleShowAll = (id: Section) =>
    setShowingAll((before) => {
      const next = new Set(before);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const card = (t: CodingBoardTask, section: Section, item?: TaskItem) => {
    const coding = isCoding(workerOf(t));
    const line = taskLine({ title: t.title, to: workerOf(t) }, coding, nameOf);
    const status = taskStatus(t);
    // Its section says how it stands: an idle one is doing nothing, so it shows no clock, no activity and no Long-running.
    const idle = section === "idle";
    const active = section === "running" || section === "waiting";
    const slim = status === "done" || idle;
    const runs = { harness: harnessOf(t), model: modelOf(t) };
    const { view, run } = timeSignalOf(t);
    const signal = taskSignal(view, run, now, { stale });
    const long = active && isLongRunning(t, now);
    const elapsed = idle ? undefined : elapsedOf(t, active, now, signal);
    const tokens = tokenTotal(t.spend);
    // The harness's mark already names it, so the line carries only the model and spend (its accessible name keeps the harness).
    const meta = [runs.model, tokens].filter((x): x is string => x !== undefined);
    const words = cardWords(t, signal?.kind === "quiet" ? signal.text : undefined);
    // Under *Waiting on You* the section says it waits on you: the line is just what it asks, when it asks in words.
    // An idle one's line is only what it waits on, when the row says; never its last run's activity.
    const doing = idle ? waitsOnLine(t) || undefined : !active ? undefined : (section === "waiting" && holdPrompt(t)) || nowLine(t, now, stale);
    const prs = openPullRequests.get(t.id) ?? [];
    const mark = compact ? compactMark(status, section, doing, signal?.kind === "quiet") : undefined;
    return (
      <li key={t.id} className="relative">
        <PanelCard
          open={t.id === openTask}
          label={coding ? taskLabel(line, runs) : line}
          data={{ "data-task": status }}
          tip={compact ? { label: coding ? t.title : line, hint: [words?.text, doing].filter(Boolean).join(" · "), note: [...meta, ...(long ? ["Long-running"] : [])].join(" · ") } : undefined}
          onClick={() => onOpen({ kind: "task", sessionId, taskId: t.id })}
          anchor={<TaskAnchor sessionId={sessionId} taskId={t.id} />}
          // A stale feed greys the whole card: STALE_CLASS only reaches descendants.
          className={stale ? STALE_CLASS : undefined}
        >
          <span className="flex items-start justify-between gap-3">
            {section === "waiting" ? <AttentionDot className="mt-1.5 -mr-1.5" /> : null}
            {/* Who does it, at a glance: its harness's mark for a coding task, the teammate's bot for a teammate's. */}
            {coding ? (
              <HarnessLogo harness={t.harness} className="-mr-1" />
            ) : workerOf(t) === "" ? null : (
              <span className="-mr-1 inline-flex" data-task-avatar={workerOf(t)}>
                <Avatar look={lookOf(workerOf(t))} size="sm" state={botState(t, section)} />
              </span>
            )}
            <span className="mr-auto line-clamp-2 text-sm leading-snug font-medium" title={compact ? undefined : line}>
              {coding ? t.title : line}
            </span>
            <span className="flex shrink-0 flex-col items-end gap-1">
              <span className="flex items-center gap-1.5">
                {mark === undefined ? null : <mark.Icon aria-hidden data-work={mark.work} className={cn("size-3.5 shrink-0", mark.tone)} />}
                {elapsed === undefined ? null : (
                  <span className={cn("pt-px font-mono text-xs tabular-nums", active && signal?.kind !== "idle" ? "text-brand" : "text-text-3")} data-elapsed>
                    {elapsed}
                  </span>
                )}
              </span>
              {/* A compact card's pull request badges go under its time, beside a two-line title: their space, kept by the same words. */}
              {compact && prs.length > 0 ? (
                <span aria-hidden className="invisible flex max-w-28 gap-1.5 overflow-hidden font-mono text-xs leading-4">
                  {prs.map((pr) => (
                    <span key={`${pr.repository ?? ""}#${pr.number}`} className="px-1.5">{`#${pr.number}`}</span>
                  ))}
                </span>
              ) : null}
            </span>
          </span>
          {/* What it is doing now, on one fixed-height line, so the list never jumps as the line changes. */}
          {/* An idle card draws the line only when it names what the task waits on. */}
          {!compact && (active || doing !== undefined) ? (
            <span className="-mt-1 block h-4 truncate text-xs leading-4 text-text-3" data-now={active ? "" : undefined} data-waits-on={idle ? "" : undefined} title={doing}>
              {doing}
            </span>
          ) : null}
          {/* A done or idle card is one line: what it was and how long it took. What it ran on and spent is in its sheet. */}
          {slim || compact ? null : (
            <span className="flex min-w-0 items-center gap-2 text-xs text-text-3">
              {meta.length > 0 ? <span className="min-w-0 truncate font-mono">{meta.join(" · ")}</span> : null}
              <span className="ml-auto flex shrink-0 items-center gap-2">
                {words === undefined ? null : (
                  <span className={cn("max-w-[14rem] truncate rounded-full px-1.5 py-px", words.pill, stale && STALE_CLASS)} data-status title={words.text}>
                    {words.text}
                  </span>
                )}
                {long ? (
                  <span className="rounded-full bg-muted px-1.5 py-px text-text-2" data-long-running>
                    Long-running
                  </span>
                ) : null}
              </span>
            </span>
          )}
          {item === undefined ? null : (
            <span data-task-item={item.id} className="block truncate text-xs text-text-3">
              For {item.name}
            </span>
          )}
          {/* A line kept for the pull request badges, drawn over it below: a link can't sit inside the card's button. */}
          {!compact && prs.length > 0 ? <span aria-hidden className="block h-4" /> : null}
        </PanelCard>
        {prs.length > 0 ? (
          <span className={cn("absolute right-3 bottom-2.5 flex h-4 items-center gap-1.5 overflow-hidden", compact ? "max-w-28" : "left-3", stale && STALE_CLASS)} data-task-pull-requests>
            {prs.map((pr) => (
              <PullRequestBadge key={`${pr.repository ?? ""}#${pr.number}`} pr={pr} />
            ))}
          </span>
        ) : null}
      </li>
    );
  };

  return (
    <aside aria-label={`${name}'s panel`} data-folded={folded ? "" : undefined} className="flex h-full min-h-0 flex-row border-l border-border bg-inspector">
      {/* Folded, its cards stay mounted out of sight and show no task: a popup centres rather than docking beside the rail. */}
      <AnchorsOff off={folded}>
      <div
        role={rail ? "tabpanel" : "region"}
        id="panel-tabpanel"
        aria-labelledby={rail ? `panel-tab-${panelTab}` : "panel-heading"}
        hidden={folded}
        className="flex min-w-0 flex-1 flex-col"
      >
        {/* The open tab's name and count head it, so it is clear which one you are in: the rail shows only icons. */}
        <header data-panel-header className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-3">
          <h2 id="panel-heading" className="text-sm font-semibold">{tabName(panelTab)}</h2>
          {isBuiltIn(panelTab) ? <span className="text-xs text-text-3 tabular-nums">{`${panelCounts[panelTab]} ${PANEL_COUNTED[panelTab]}`}</span> : null}
          {rail || onFold === undefined ? null : (
            <button
              type="button"
              aria-label="Fold the panel"
              title="Fold the panel"
              onClick={() => {
                // The button hides itself: the cursor goes to the open tab on the rail that folding brings back.
                refocusTab.current = true;
                onFold(true);
              }}
              className="ml-auto grid size-7 place-items-center rounded-md text-text-2 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <PanelRightCloseIcon aria-hidden className="size-4" />
            </button>
          )}
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-4">
          {panelTab === "tasks" ? (
            <section aria-label="Tasks" className="flex flex-col gap-3">
              <CodingSpend tasks={tasks.filter((t) => isCoding(workerOf(t)))} />
              {tasks.length === 0 ? <p className="text-xs text-text-3">{`${name} hasn't started any tasks yet.`}</p> : null}
              <RailTips>
              {SECTIONS.map(({ id, label }) => {
                const all = groups[id];
                if (all.length === 0) return null;
                const open = isOpen(id);
                const showAll = showingAll.has(id);
                const shown = showAll ? all : all.slice(0, FIRST_SHOWN);
                return (
                  <PanelSection
                    key={id}
                    id={`tasks-section-${id}`}
                    section={id}
                    label={label}
                    marker={id === "waiting" ? <AttentionDot /> : undefined}
                    count={all.length}
                    open={open}
                    onToggle={() => toggleSection(id)}
                    actions={
                      id === "failed" ? (
                        <button
                          type="button"
                          aria-label={`Clear failed (${all.length})`}
                          title="Move these to Done, in this browser. The tasks themselves stay."
                          onClick={() => clearFailed(all.map(clearMark))}
                          className="ml-auto text-xs text-text-3 underline-offset-2 hover:text-foreground hover:underline"
                        >
                          Clear
                        </button>
                      ) : null
                    }
                  >
                    <ul id={panelSectionListId(`tasks-section-${id}`)} aria-label={label} className="flex flex-col gap-2">
                      {groupedByItem(shown, (t) => itemsOf.get(t.id), (item) => itemsThatWait.has(item)).map((entry) =>
                        "task" in entry ? (
                          card(entry.task, id, entry.item)
                        ) : (
                          <li key={entry.item.id} data-item-tasks={entry.item.id} className="flex flex-col gap-2 rounded-lg border border-border p-2">
                            <ItemName item={entry.item} waits={itemsThatWait.has(entry.item.id)} onOpen={() => links.openPage(WORK_PAGE, entry.item.id)} />
                            <ul aria-label={entry.item.name} className="flex flex-col gap-2">
                              {entry.tasks.map((t) => card(t, id))}
                            </ul>
                          </li>
                        ),
                      )}
                    </ul>
                  {all.length > FIRST_SHOWN ? (
                    <button
                      type="button"
                      aria-expanded={showAll}
                      onClick={() => toggleShowAll(id)}
                      className="self-start text-xs text-text-3 underline-offset-2 hover:text-foreground hover:underline"
                    >
                      {showAll ? "Show fewer" : `Show ${all.length - FIRST_SHOWN} more`}
                    </button>
                  ) : null}
                  </PanelSection>
                );
              })}
              </RailTips>
            </section>
          ) : null}
          {panelTab === "routines" ? (
            <section aria-label="Routines" className="flex flex-col gap-3">
              {routines.length > 0 ? (
                <ul aria-label={`${name}'s routines`} className="flex flex-col gap-2">
                  {routines.map((r) => (
                    <li key={r.id} data-routine={r.id} className="flex flex-col gap-1 rounded-lg border border-border bg-card px-3 py-2.5 text-xs">
                      <span className="flex items-center gap-2 font-medium">
                        <ClockIcon aria-hidden className="size-3.5 shrink-0 text-text-3" />
                        <span className="min-w-0 truncate">{r.name}</span>
                        {r.paused ? <span className="ml-auto rounded-sm bg-muted px-1.5 text-text-3">Paused</span> : null}
                      </span>
                      <span className="text-text-2">{routineWhen(r)}</span>
                      {r.description === undefined ? null : <span className="line-clamp-2 text-text-3">{r.description}</span>}
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border-strong p-3">
                <p className="flex items-start gap-2.5 text-xs text-text-2">
                  <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-md bg-muted text-text-3">
                    <ClockIcon className="size-3.5" />
                  </span>
                  Schedule a routine for {name}.
                </p>
                {onNewRoutine === undefined ? null : (
                  <button type="button" onClick={onNewRoutine} aria-label="New routine" className="rounded-md border border-border-strong px-3 py-1 text-xs font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
                    + New routine
                  </button>
                )}
              </div>
            </section>
          ) : null}
          {panelTab === "pull-requests" ? <PullRequestsList rows={pullRequests} tasks={tasks} workerId={worker.id} sessionId={sessionId} onOpen={onOpen} /> : null}
          {pluginTab === undefined ? null : (
            <section aria-label={tabName(pluginTab.key)} data-plugin-panel-tab={pluginTab.key}>
              <PanelSheetsProvider value={sheets}>
                <UiFill fill={pluginTab} where={`${WORKSTATION_KIT}.${PLUGIN_TABS}`} props={pluginProps} />
              </PanelSheetsProvider>
            </section>
          )}
        </div>
      </div>
      </AnchorsOff>
      <div role="tablist" aria-label="Panel" aria-orientation="vertical" hidden={!rail} className="flex w-12 shrink-0 flex-col items-center gap-1 border-l border-border py-3" onKeyDown={onPanelTabKey}>
        <RailTips>
        {visibleTabs.map((id) => {
          const selected = panelTab === id;
          const builtIn = isBuiltIn(id);
          const Icon = builtIn ? PANEL_ICONS[id] : undefined;
          const count = builtIn ? panelCounts[id] : 0;
          return (
            <RailTip key={id} side="left" label={tabName(id)} hint={builtIn ? PANEL_HINTS[id] : "A plugin's tab"} note={selected && !folded ? "Click to fold the panel" : undefined}>
            <button
              ref={(el) => {
                panelTabs.current[id] = el;
              }}
              type="button"
              role="tab"
              id={`panel-tab-${id}`}
              aria-selected={selected}
              aria-expanded={selected ? !folded : undefined}
              aria-controls="panel-tabpanel"
              aria-label={builtIn ? `${tabName(id)} ${count}` : tabName(id)}
              tabIndex={selected ? 0 : -1}
              onClick={() => {
                if (selected && !folded) {
                  // A click needn't focus the tab (Safari's doesn't): the cursor goes to it, off the body that folds away.
                  refocusTab.current = true;
                  onFold?.(true);
                } else {
                  setPanelTab(id);
                  if (folded) onFold?.(false);
                }
              }}
              className={cn(
                "relative flex size-9 flex-col items-center justify-center rounded-md border border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                selected && !folded ? RAIL_ON : "text-text-2 hover:bg-accent hover:text-foreground",
              )}
            >
              {Icon === undefined ? (
                <TabIcon icon={tabIcon(id)} title={tabName(id)} />
              ) : (
                <Icon aria-hidden data-tab-icon={id} className="size-4 shrink-0" />
              )}
              {count > 0 ? (
                <span aria-hidden className={cn("absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-muted px-1 font-mono text-xs leading-none text-text-2 tabular-nums", selected && !folded && "bg-card text-foreground ring-2 ring-inspector")}>
                  {count}
                </span>
              ) : null}
            </button>
            </RailTip>
          );
        })}
        </RailTips>
      </div>
    </aside>
  );
}

/**
 * The routines a routines view answered that act through `workerId` (a clock
 * routine it files, an event routine it hears), in the view's order, each
 * parsed by Workforce's own schema; one that doesn't parse is left out.
 */
function routinesOf(output: unknown, workerId: string): ListedRoutine[] {
  const rows = (output as { routines?: unknown } | null | undefined)?.routines;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const parsed = listedRoutineSchema.safeParse(row);
    return parsed.success && parsed.data.worker === workerId ? [parsed.data] : [];
  });
}

/**
 * When a routine acts, in a line: a clock routine's cron and zone, and its next
 * run (none while paused); for an event routine, what it listens for (its
 * name already says what it follows).
 */
function routineWhen(r: ListedRoutine): string {
  if ("event" in r.trigger) return r.trigger.event.interest;
  const { cron, timezone, nextRunAt } = r.trigger.clock;
  const next = nextRunAt === null ? "" : ` · next ${new Date(nextRunAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}`;
  return `${cron} (${timezone})${next}`;
}

const PANEL_BUTTON = "w-fit rounded-md border border-border-strong px-2.5 py-1 text-xs font-medium hover:bg-accent disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-ring";

/**
 * Put a file's teammate the user edited back as the file has it: their copy
 * goes, and its next turn reads the file's name and instructions. Drawn by
 * the conversation's header, beside *Edit teammate*.
 */
export function ResetButton({ name, onReset }: { name: string; onReset: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const reset = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await onReset();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" disabled={busy} onClick={() => void reset()} aria-label={`Reset ${name} to default`} className={PANEL_BUTTON}>
        Reset to default
      </button>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </>
  );
}

/** A card's time: a running or waiting-on-you task's clock on this attempt (`active`), stopped while it waits on you; an ended one's age, as its signal reads it. An idle card has none. */
function elapsedOf(task: CodingBoardTask, active: boolean, now: number, signal: ReturnType<typeof taskSignal>): string | undefined {
  if (active) {
    const ms = attemptRunningMs(task, now);
    return ms === undefined ? undefined : elapsedText(ms);
  }
  return signal?.kind === "ended" ? signal.text : undefined;
}

/**
 * What a card says of how its task stands, beside its meta, when that adds to
 * its time: how long a run has been quiet, a failed or cancelled task's
 * reason. One waiting on you says nothing of it: its section, *Waiting on
 * You*, and its dot say it. A running task whose run answers says nothing
 * more: its clock and its now line say it. An idle card is slim and shows none.
 */
function cardWords(task: CodingBoardTask, quiet: string | undefined): { text: string; pill: string } | undefined {
  const status = taskStatus(task);
  if (status === "running") return quiet === undefined ? undefined : { text: quiet, pill: taskPresentation(task, "quiet").pill };
  if (status === "failed" || status === "cancelled") {
    const reason = reasonLine(task);
    return { text: reason ? `${status} · ${reason}` : status, pill: taskPresentation(task).pill };
  }
  return undefined;
}

/**
 * What this conversation's coding tasks spent, all together: their tokens, and
 * the charges vendors reported. Each task's own count is its row's folded view;
 * a task whose runs reported nothing adds nothing, and a subscription run adds
 * tokens but no charge. A total missing a count reads as partial. Nothing shows
 * until a coding task has reported spend. (The registry's line never sums; this
 * total is the panel's own.)
 */
function CodingSpend({ tasks }: { tasks: readonly CodingBoardTask[] }) {
  const value = codingSpendLine(tasks);
  if (value === "") return null;
  return (
    <p className="flex items-baseline justify-between gap-3 text-xs text-text-3" data-coding-spend>
      <span>Coding tokens</span>
      <span className="font-mono text-text-2 tabular-nums" data-coding-spend-value>
        {value}
      </span>
    </p>
  );
}

/**
 * A compact card's one icon, in place of its words: the work a running task is doing (`doing`, its now line), red once
 * it has gone quiet; how a failed or cancelled one ended. One waiting on you has its section's dot, and an idle
 * or completed one nothing more to say.
 */
function compactMark(status: ReturnType<typeof taskStatus>, section: Section, doing: string | undefined, quiet: boolean): { work: WorkType | "quiet" | "failed" | "cancelled"; Icon: LucideIcon; tone: string } | undefined {
  if (section === "running") {
    if (quiet) return { work: "quiet", Icon: CircleAlertIcon, tone: "text-danger" };
    const work = workTypeOf(doing ?? "");
    return { work, Icon: WORK_ICONS[work], tone: "text-text-3" };
  }
  if (status === "failed") return { work: status, Icon: XIcon, tone: "text-destructive" };
  if (status === "cancelled") return { work: status, Icon: BanIcon, tone: "text-text-3" };
  return undefined;
}

/**
 * {@link CodingSpend}'s figure, "87.6M · $1.20 · partial": the tokens, the
 * charge when any task reported one, and *partial* while a count is missing.
 * `""` until some task has reported a count or a charge. Exported for its tests.
 */
export function codingSpendLine(tasks: readonly Pick<CodingBoardTask, "spend">[]): string {
  const spent = tasks.flatMap((t) => (t.spend == null ? [] : [t.spend]));
  // Nothing measured yet, only runs that started: no line, never a measured-looking zero.
  if (!spent.some((s) => s.inputTokens !== null || s.outputTokens !== null || s.costUsd != null)) return "";
  const tokens = spent.reduce((sum, s) => sum + (s.inputTokens ?? 0) + (s.outputTokens ?? 0), 0);
  const charged = spent.filter((s) => s.costUsd != null);
  const cost = charged.reduce((sum, s) => sum + (s.costUsd ?? 0), 0);
  // Some count still missing, or a source not yet reported: the total is a floor, and says so, as each task's line does.
  const partial = spent.some((s) => s.unreported || s.inputTokens === null || s.outputTokens === null);
  return [tokenCount(tokens), charged.length === 0 ? null : costAmount(cost), partial ? "partial" : null].filter(Boolean).join(" · ");
}

