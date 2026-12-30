import { MoonIcon, PanelLeftCloseIcon, PanelLeftOpenIcon, PuzzleIcon, SettingsIcon, SunIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { HireWorkerInput, RosterEntry } from "@flow-state-dev/workforce/browser";
import { useView, type ItemLine } from "@flow-state-dev/react";
import { useAppClient, useConversation, useTasks } from "../app";
import type { Look } from "../lib/looks";
import { teammateAttention, supported, useAttention, useNotifyToggle, type TeammateAttention } from "../lib/attention";
import { useStable } from "../lib/stable";
import { displayName, roleLabel, teammateLists, type TeammateListKey } from "../lib/roster";
import { freshEndings, needsOf, PLAIN, statusOf, useActivity, type Status } from "../lib/status";
import { useSeen } from "../lib/unread";
import { useNow, useStale } from "../lib/use-watch";
import { SIDEBAR_WIDTH } from "../lib/sidebar";
import { useTheme } from "../lib/theme";
import { cn } from "../lib/utils";
import { Avatar } from "./Avatar";
import { STALE_CLASS } from "@flow-state-dev/ui/components/connection-banner.tsx";
import { HireForm, TeammateDialog, type SettingsChoices } from "./TeammateForms";
import { PluginTeammatesSection, SidebarBodiesContext, WorkersSection, type SidebarBodies } from "./sidebar-bodies";
import { SidebarSection } from "./SidebarSection";
import { PluginSidebars, SidebarSections } from "./SidebarSections";
import type { WorkstationSidebarProps } from "./fill-props";
import { DEFAULT_SIDEBAR, SESSIONS_SIDEBAR } from "../lib/rail";
import { BUILT_IN_LISTS, type RailTab } from "./rail-tabs";
import { useRailMove } from "./rail-move";
import { drawsLine } from "./lines";
import { WorkstationLogo } from "./WorkstationLogo";
import { RAIL_BUTTON, RAIL_ON, RailDivider, RailDot, RailTabs } from "./RailTabs";
import { RailTip, RailTips } from "./RailTip";
import { TeammateMenu } from "./TeammateMenu";

/** What a list says while none of the user's own team is in it: how a teammate gets there. */
const EMPTY: Record<TeammateListKey, string> = {
  "direct-reports": "None of your team is here. To move a teammate here, right-click it under Sessions, choose Edit, and set its List to Direct Reports.",
  sessions: "None of your team is here. A teammate you hire starts here, and Edit moves one here with List.",
};

const NO_TABS = { tabs: BUILT_IN_LISTS, open: DEFAULT_SIDEBAR, onPick: () => undefined, onMove: () => undefined };

/** No page is open and nothing opens one. */
const NO_NAVIGATION: WorkstationSidebarProps = { openPage: () => undefined, openTeammate: () => undefined };

/** The lines that count toward unread: every line the lab draws but your own. */
export const unreadable = (lines: readonly ItemLine[]) => lines.filter((line) => line.kind !== "user" && drawsLine(line)).length;

/**
 * The left side: a rail, and the list panel beside it.
 *
 * The rail holds the Workstation mark, the teammates pinned to it (`pins`: the lead, and the ones
 * you pinned from a conversation's header; ⌥0 opens the first), its tabs below a divider (*Direct Reports*, *Sessions*, and each
 * plugin's sidebar or page; ⌥1–⌥9; those that don't fit are under *More*), and Plugins, Settings and the panel's fold at its foot. The pins and the tabs
 * are each in the order you drag them into. A list's tab or a
 * pin carries a dot when something it holds waits on you. Clicking the open sidebar folds the
 * panel; any other opens it on that sidebar, with the page it names in the main area. A page's tab
 * opens the page and leaves the panel as it is.
 *
 * The list panel shows the open sidebar. *Direct Reports*, the default, and *Sessions* are the
 * team, each teammate in the one its `userSession` names (`lists`), one entry per teammate,
 * never a list of sessions: each is the teammate's bot on its color, drawn in its state, its
 * name and role, what it is doing, and how many new lines its conversation has since you last
 * looked; the selected one sits on a raised card. A right-click on one, there or pinned, offers Edit
 * (`TeammateMenu`), without opening its conversation. At the panel's foot, hire a teammate and
 * *Notify me*.
 *
 * A teammate that needs you (an approval it waits on, or a task of its that waits on you) says
 * so first on its line, with a badge in the attention colour, a yellow *you* pill; it keeps its
 * place in the list. The browser tab's title counts the teammates with something for you, and *Notify
 * me* adds a desktop notification while the tab is in the background.
 *
 * In either list, the ones plugins added are in a *From plugins* section at its end, under
 * each plugin's name, drawn as the same entries. The default sidebar's sections are
 * fills of the `workstation` kit's slots (`SidebarSections`), drawn by the path a plugin's section
 * is, which draw this list's rows (`SidebarBodies`); *Sessions* draws the same rows itself. An item a section lists opens its sheet
 * through `onOpenSheet`. Every row stays mounted while its sidebar is hidden or the panel
 * folded, so the section's title and
 * the notifications keep counting. With `overlay` the panel opens over the conversation instead
 * of taking its width.
 */
export function WorkersList({
  workers,
  sessions,
  selected,
  nameOf,
  lookOf,
  isCoding,
  onSelect,
  onHire,
  hiring,
  onHiring,
  lists = teammateLists(workers),
  choices,
  defaults,
  collapsed = false,
  overlay = false,
  onToggle,
  onClose,
  settings,
  plugins,
  onOpenSheet,
  pins = [],
  onMovePin = () => undefined,
  openSidebar = NO_TABS,
  navigation = NO_NAVIGATION,
}: {
  /** The teammates: the workers you can talk to. */
  workers: RosterEntry[];
  sessions: Record<string, string>;
  selected: string | undefined;
  nameOf: (id: string) => string;
  lookOf: (id: string) => Look;
  isCoding: (id: string) => boolean;
  onSelect: (worker: string) => void;
  onHire: (teammate: HireWorkerInput) => Promise<void>;
  /** The hire form is open; the switcher's *Hire a teammate* opens it too. */
  hiring: boolean;
  onHiring: (open: boolean) => void;
  /** The teammates in their two lists. */
  lists?: ReturnType<typeof teammateLists>;
  /** What a teammate's model is picked from, hiring or editing one. */
  choices?: SettingsChoices;
  /** The lab's model: where the hire form's settings start, and what a teammate with none of its own runs on. */
  defaults?: { model?: string };
  /** The list panel is folded: only the rail shows. */
  collapsed?: boolean;
  /** Opened on a narrow window: the panel lies over the conversation, over a dimmed backdrop that closes it, and picking a teammate closes it. */
  overlay?: boolean;
  /** Folds or opens the list panel; without it there is no fold button. */
  onToggle?: () => void;
  /** Folds the panel, for the overlay's backdrop and a pick. */
  onClose?: () => void;
  /** The Settings screen's button at the rail's foot: whether it is open, and how to open it. None without it. */
  settings?: { readonly open: boolean; readonly onOpen: () => void };
  /** The Plugins screen's button, beside Settings: whether it is open, and how to open it. None without it. */
  plugins?: { readonly open: boolean; readonly onOpen: () => void };
  /** Open the sheet a section's item names, by its key in the `sheets` slot. */
  onOpenSheet: (sheet: string) => void;
  /** The teammates pinned to the rail, by worker id, in rail order; ids no longer on the roster are skipped. */
  pins?: readonly string[];
  /** Put a pinned teammate in another's place. */
  onMovePin?: (worker: string, place: string) => void;
  /** The rail's tabs (`useRailTabs`), the sidebar the panel shows, and how to pick a tab and to put one in another's place; without it the panel stays on *Direct Reports*. */
  openSidebar?: { readonly tabs: readonly RailTab[]; readonly open: string; readonly onPick: (tab: RailTab) => void; readonly onMove: (tab: string, place: string) => void };
  /** What a plugin's sidebar, section or item opens in the main area, and the page open there now. */
  navigation?: WorkstationSidebarProps;
}) {
  const [seen, markSeen] = useSeen();
  const setHiring = onHiring;
  const notify = useNotifyToggle();
  // What each row reports: whether it has something for you, and what is new. A fired teammate's report leaves with its row.
  const [reports, setReports] = useState<Record<string, TeammateAttention>>({});
  const report = useCallback((worker: string, attention: TeammateAttention) => setReports((prev) => (prev[worker] === attention ? prev : { ...prev, [worker]: attention })), []);
  const current = useMemo(() => Object.fromEntries(workers.flatMap((w) => (reports[w.id] === undefined ? [] : [[w.id, reports[w.id]!]]))), [workers, reports]);
  useAttention(current, notify.on);
  const waitsOn = (id: string) => current[id]?.alerts.some((alert) => !alert.key.startsWith("ended:")) ?? false;
  // Something waits on you while notifications are off: point at the switch, so the next one isn't missed.
  const anyWaits = (entries: readonly RosterEntry[]) => entries.some((w) => waitsOn(w.id));
  const waiting = anyWaits(workers);
  const nudge = waiting && !notify.on && supported();
  // A section with nobody in it isn't drawn. Folded, it hides its entries' pills: its header carries one for them.
  const frame = (entries: readonly RosterEntry[]) => ({ hidden: entries.length === 0, folded: anyWaits(entries) ? <YouPill className="ml-auto normal-case tracking-normal" /> : null });
  const { tabs } = openSidebar;
  const open = tabs.some((tab) => tab.kind === "sidebar" && tab.key === openSidebar.open) ? openSidebar.open : DEFAULT_SIDEBAR;
  const page = navigation.page;
  const pinned = pins.flatMap((id) => workers.filter((w) => w.id === id));
  const movablePin = useRailMove(pinned.map((w) => w.id), onMovePin);
  // What opens in the main area shows: a panel lying over it closes.
  const sidebarNavigation = useMemo<WorkstationSidebarProps>(() => {
    if (!overlay) return navigation;
    return {
      ...navigation,
      openPage: (key, item) => {
        navigation.openPage(key, item);
        onClose?.();
      },
      openTeammate: (id, at) => {
        navigation.openTeammate(id, at);
        onClose?.();
      },
    };
  }, [navigation, overlay, onClose]);
  // A pick from the rail: a page opens in the main area. The panel opens on a sidebar, or folds when it was
  // already showing it, and its page with it.
  const pick = (tab: RailTab) => {
    if (tab.kind === "page") {
      openSidebar.onPick(tab);
      if (overlay) onClose?.();
    } else if (tab.key === open && !collapsed && (tab.opens === undefined || page?.key === tab.opens)) onToggle?.();
    else {
      openSidebar.onPick(tab);
      if (collapsed) onToggle?.();
    }
  };
  const list = (label: string, entries: readonly RosterEntry[]) => (
    <ul aria-label={label} className="flex flex-col gap-0.5">
      {entries.map((w) => (
        <TeammateMenu key={w.id} worker={w} look={lookOf(w.id)} choices={choices} defaults={defaults}>
          <WorkerItem
            worker={w}
            role={roleLabel(w, label)}
            nameOf={nameOf}
            look={lookOf(w.id)}
            isCoding={isCoding}
            sessionId={sessions[w.id]}
            selected={w.id === selected}
            seen={seen[w.id]}
            onSelect={() => {
              onSelect(w.id);
              if (overlay) onClose?.();
            }}
            onSeen={(count) => markSeen(w.id, count)}
            onReport={report}
          />
        </TeammateMenu>
      ))}
    </ul>
  );
  // Plugins, Settings and the panel's fold, at the rail's foot.
  const screenButton = (screen: { readonly open: boolean; readonly onOpen: () => void } | undefined, label: string, icon: ReactNode) =>
    screen === undefined ? null : (
      <RailTip side="right" label={label}>
      <button
        type="button"
        aria-current={screen.open ? "page" : undefined}
        aria-label={label}
        onClick={() => {
          screen.onOpen();
          if (overlay) onClose?.();
        }}
        className={cn(RAIL_BUTTON, screen.open && RAIL_ON)}
      >
        {icon}
      </button>
      </RailTip>
    );
  const pluginsButton = screenButton(plugins, "Plugins", <PuzzleIcon aria-hidden className="size-4" />);
  const settingsButton = screenButton(settings, "Settings", <SettingsIcon aria-hidden className="size-4" />);
  const foldButton = onToggle === undefined ? null : (
    <RailTip side="right" label={collapsed ? "Open sidebar" : "Collapse sidebar"}>
    <button
      type="button"
      aria-expanded={!collapsed}
      aria-label={collapsed ? "Open sidebar" : "Collapse sidebar"}
      onClick={onToggle}
      className={RAIL_BUTTON}
    >
      {collapsed ? <PanelLeftOpenIcon aria-hidden className="size-4" /> : <PanelLeftCloseIcon aria-hidden className="size-4" />}
    </button>
    </RailTip>
  );
  // What the two lists' bodies draw: the same rows, each from its own list.
  const bodies = (key: TeammateListKey, title: string): SidebarBodies => ({ list: lists[key], title, empty: workers.length === 0 ? "" : EMPTY[key], drawWorkstation: list });
  const fromPlugins = (key: TeammateListKey) => frame(lists[key].plugins.flatMap((each) => each.workers));
  return (
    // Every rail button's hover preview shares one delay.
    <RailTips>
    {/* The cell keeps the grid's column whatever the panel does: an overlay lies over the conversation from here. */}
    <div className="relative min-h-0">
      {overlay ? <div aria-hidden data-sidebar-backdrop onClick={onClose} className="fixed inset-0 z-20 bg-black/50" /> : null}
      <div className="flex h-full min-h-0">
          {/* Above the narrow window's backdrop, so its buttons work while the panel lies over the conversation. */}
          <nav aria-label="Rail" data-rail className="relative z-30 flex h-full shrink-0 flex-col items-center gap-1 border-r border-border bg-sidebar py-3" style={{ width: SIDEBAR_WIDTH.rail }}>
            <span title="Workstation" className="mb-1 flex size-9 items-center justify-center text-foreground">
              <WorkstationLogo className="size-6" />
            </span>
            {/* Many pins scroll; Settings and the fold stay in reach below them. */}
            <div data-rail-entries className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto">
              {pinned.length === 0 ? null : (
                <>
                  <RailDivider />
                  <ul aria-label="Pinned" className="flex flex-col items-center gap-1">
                    {pinned.map((w, at) => {
                      const name = displayName(w);
                      const asks = current[w.id]?.asks ?? false;
                      return (
                        <TeammateMenu key={w.id} worker={w} look={lookOf(w.id)} choices={choices} defaults={defaults}>
                          <RailTip side="right" label={name} hint={w.description} note={at === 0 ? "⌥0" : undefined}>
                          <button
                            type="button"
                            data-rail-pin={name}
                            aria-label={name}
                            aria-current={w.id === selected ? "true" : undefined}
                            onClick={() => {
                              onSelect(w.id);
                              if (overlay) onClose?.();
                            }}
                            {...movablePin(w.id, cn(RAIL_BUTTON, "relative", w.id === selected && RAIL_ON))}
                          >
                            <Avatar look={lookOf(w.id)} />
                            <RailDot waits={waitsOn(w.id)} asks={asks} />
                          </button>
                          </RailTip>
                        </TeammateMenu>
                      );
                    })}
                  </ul>
                </>
              )}
              <RailDivider />
              {/* A page's tab is on while its page is open; a sidebar's, while the panel shows it. */}
              <RailTabs
                tabs={tabs}
                isOn={(tab) => (tab.kind === "page" ? page?.key === tab.key : tab.key === open && !collapsed)}
                onPick={pick}
                onMove={openSidebar.onMove}
                needsYou={(key) => anyWaits(lists[key].all)}
              />
            </div>
            {pluginsButton}
            {settingsButton}
            {foldButton}
          </nav>
        {/* Folded, the panel stays mounted and hidden: its rows keep reporting. */}
        <nav
          aria-label="Workers"
          data-list-panel
          hidden={collapsed}
          style={{ width: SIDEBAR_WIDTH.panel, ...(overlay ? { left: SIDEBAR_WIDTH.rail } : {}) }}
          className={cn("flex h-full min-h-0 shrink-0 flex-col border-r border-border bg-sidebar", overlay && "absolute inset-y-0 z-30 shadow-2xl")}
        >
          <div className="flex items-center gap-2.5 px-4 pt-4 pb-3">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-foreground">Workstation</span>
              {/* eslint-disable-next-line fsd/no-hardcoded-text-size -- a decorative tagline, hidden from assistive tech, sized to fit beside the header's buttons. */}
              <span aria-hidden className="block truncate text-[11px] text-text-3">
                {/* eslint-disable-next-line fsd/no-hardcoded-text-size -- part of the same decorative tagline. */}
                <span className="text-[10px]">powered by</span> <span className="font-semibold text-text-2">Flow State</span>
              </span>
            </span>
            <ThemeSwitch />
          </div>
          <div className="flex-1 overflow-y-auto px-2 pt-1 pb-4">
            {/* Every section of the default sidebar, the team's included, is a fill of the workstation kit's slots; the rail picks the sidebar. */}
            <div hidden={open !== DEFAULT_SIDEBAR} data-default-sidebar>
              <SidebarBodiesContext.Provider value={bodies("direct-reports", "Direct Reports")}>
                <SidebarSections
                  frames={{ plugins: fromPlugins("direct-reports") }}
                  navigation={sidebarNavigation}
                  onOpenSheet={(sheet) => {
                    onOpenSheet(sheet);
                    if (overlay) onClose?.();
                  }}
                />
              </SidebarBodiesContext.Provider>
            </div>
            <div hidden={open !== SESSIONS_SIDEBAR} data-sessions-sidebar>
              <SidebarBodiesContext.Provider value={bodies("sessions", "Sessions")}>
                {/* Ids no plugin's section can have: a section's key holds no "/". */}
                <SidebarSection sectionId="sessions/workers" title="Sessions" testId="sidebar-sessions" folded={anyWaits(lists.sessions.own) ? <YouPill className="ml-auto normal-case tracking-normal" /> : null}>
                  <WorkersSection />
                </SidebarSection>
                {lists.sessions.plugins.length === 0 ? null : (
                  <SidebarSection sectionId="sessions/plugins" title="From plugins" testId="sidebar-sessions-plugins" folded={fromPlugins("sessions").folded}>
                    <PluginTeammatesSection />
                  </SidebarSection>
                )}
              </SidebarBodiesContext.Provider>
            </div>
            <PluginSidebars open={open} navigation={sidebarNavigation} />
          </div>
          <div className="flex flex-col gap-3 border-t border-border px-4 py-3 text-xs text-text-2">
            <button
              type="button"
              onClick={() => setHiring(true)}
              className="flex w-full items-center justify-center gap-2 rounded-md border border-border-strong bg-card px-3 py-2 text-sm font-medium text-foreground shadow-(--shadow-card) hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
            >
              <PlusIcon />
              Hire a teammate
            </button>
            <div className="flex flex-col gap-1.5" data-notify-nudge={nudge ? "" : undefined}>
              <label className="flex items-center justify-between gap-2">
                <span>Notify me when tasks finish</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={notify.on}
                  disabled={!supported()}
                  onClick={() => void notify.toggle()}
                  className={cn(
                    "relative h-[18px] w-8 shrink-0 rounded-full border transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                    notify.on ? "border-brand bg-brand" : "border-border-strong bg-accent",
                  )}
                >
                  <span aria-hidden className={cn("absolute top-1/2 size-3 -translate-y-1/2 rounded-full transition-all", notify.on ? "left-[15px] bg-brand-foreground" : "left-0.5 bg-text-3")} />
                </button>
              </label>
              {nudge ? (
                <span className="flex items-baseline gap-1.5 text-text-2">
                  <YouPill />
                  <span>Something is waiting on you. Turn this on to hear about the next one.</span>
                </span>
              ) : null}
            </div>
            {notify.blocked === undefined ? null : <span data-notify-blocked>{notify.blocked}</span>}
          </div>
        </nav>
        {/* The hire dialog is the page's, whatever the panel does: the switcher opens it too. */}
        <TeammateDialog open={hiring} onOpenChange={setHiring} title="Hire a teammate" description="A new teammate with its own conversation. Lead asks it for work that fits its role.">
          {/* Mounted only while open, so each hire starts from an empty form. */}
          {hiring ? (
            <HireForm
              choices={choices}
              defaults={defaults}
              onHire={async (teammate) => {
                await onHire(teammate);
                setHiring(false);
              }}
              onCancel={() => setHiring(false)}
            />
          ) : null}
        </TeammateDialog>
      </div>
    </div>
    </RailTips>
  );
}

/** The sun/moon switch between Paper and Night; it owns the theme's state, so a switch redraws only itself. */
function ThemeSwitch() {
  const { theme, toggle } = useTheme();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={theme === "night"}
      aria-label="Night theme"
      title={theme === "night" ? "Switch to Paper" : "Switch to Night"}
      onClick={toggle}
      className={ICON_BUTTON}
    >
      {theme === "night" ? <MoonIcon aria-hidden className="size-4" /> : <SunIcon aria-hidden className="size-4" />}
    </button>
  );
}

/** A quiet square button in the sidebar's chrome. */
const ICON_BUTTON =
  "flex size-7 shrink-0 items-center justify-center rounded-md text-text-3 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

/** The highlighter's small *you* pill: the user needs to act. */
function YouPill({ className }: { className?: string }) {
  return <span className={cn("inline-flex shrink-0 items-center rounded-full bg-attention px-1.5 font-mono text-xs leading-4 font-semibold text-attention-foreground", className)}>you</span>;
}

function PlusIcon() {
  return (
    <svg aria-hidden width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function WorkerItem({
  worker,
  role,
  nameOf,
  look,
  isCoding,
  sessionId,
  selected,
  seen,
  onSelect,
  onSeen,
  onReport,
}: {
  worker: RosterEntry;
  /** What stands beside its name, when that says more than the name and the list's heading. */
  role: string | undefined;
  nameOf: (id: string) => string;
  look: Look;
  isCoding: (id: string) => boolean;
  sessionId: string | undefined;
  selected: boolean;
  seen: number | undefined;
  onSelect: () => void;
  onSeen: (count: number) => void;
  onReport: (worker: string, attention: TeammateAttention) => void;
}) {
  // A row whose conversation's feed lost the server greys its status, and its age stops.
  const stale = useStale(sessionId);
  const now = useNow(undefined, !stale);
  const activity = useActivity(worker.id);
  const view = useConversation(sessionId)?.view;
  const count = view ? unreadable(view.lines) : undefined;
  // The open conversation is seen as it grows; a worker never seen starts with nothing unread.
  useEffect(() => {
    if (count !== undefined && (selected || seen === undefined)) onSeen(count);
  }, [count, selected, seen, onSeen]);
  const unread = count !== undefined && seen !== undefined ? Math.max(0, count - seen) : 0;

  const taskList = useTasks(sessionId).value;
  const tasks = taskList ?? [];
  // Loaded once its conversation and its tasks have arrived; a teammate with no conversation yet has nothing to load.
  const loaded = sessionId === undefined || (view !== undefined && taskList !== undefined);
  const inputs = { activity, lines: view?.lines ?? [], tasks, now };
  const status = statusOf(inputs, nameOf, isCoding);
  // Reported up for the tab's title and the notifications; the same object while its content holds, so it reports only on change.
  const attention = useStable(teammateAttention(displayName(worker), loaded, unread, needsOf(inputs), freshEndings(tasks, now, isCoding)));
  useEffect(() => onReport(worker.id, attention), [onReport, worker.id, attention]);
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      data-worker={displayName(worker)}
      onClick={onSelect}
      className={cn(
        "relative flex w-full items-center gap-3 rounded-lg border border-transparent px-2 py-2 text-left focus-visible:outline-2 focus-visible:outline-ring",
        selected ? "border-border bg-card shadow-(--shadow-card)" : "hover:bg-accent",
      )}
    >
      <Avatar look={look} state={status.state} />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className={cn("max-w-full shrink-0 truncate text-sm font-medium text-foreground", unread > 0 && "font-semibold")}>{displayName(worker)}</span>
          {role !== undefined ? (
            <span className="min-w-0 truncate text-xs font-medium tracking-[0.06em] text-text-3 uppercase" data-role>
              {role}
            </span>
          ) : null}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs">
          {status.needsYou ? <YouPill /> : null}
          <span className={cn("truncate", statusClass(status), stale && STALE_CLASS)} data-status>
            {status.text}
          </span>
        </span>
      </span>
      <span className={cn("flex flex-col items-end gap-1", stale && STALE_CLASS)}>
        {activity?.running ? <span className="sr-only">answering</span> : null}
        <AttentionBadges needsYou={status.needsYou} unread={unread} />
      </span>
    </button>
  );
}

/**
 * A status line's colour: live work in blue, a line that needs you in the
 * body's grey beside its *you* pill (the highlighter is the pill, never the
 * words), a task's own tone where it has one (red for failed), else quiet.
 */
function statusClass(status: Status): string {
  if (status.needsYou) return "text-text-2";
  if (status.state === "running") return "text-brand";
  return status.tone === PLAIN ? "text-text-3" : status.tone;
}

/** A teammate's badges: *needs you* in the attention colour (its pill is on the status line, so this one is for screen readers), then its unread count. */
export function AttentionBadges({ needsYou, unread }: { needsYou: boolean; unread: number }) {
  return (
    <>
      {needsYou ? <span aria-label="needs you" data-needs-you className="sr-only" /> : null}
      {unread > 0 ? (
        <span aria-label={`${unread} unread`} className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand px-1.5 font-mono text-xs font-semibold text-brand-foreground">
          {unread}
        </span>
      ) : null}
    </>
  );
}
