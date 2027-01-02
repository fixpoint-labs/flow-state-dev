import { MoonIcon, PanelLeftCloseIcon, PanelLeftOpenIcon, PuzzleIcon, SettingsIcon, SunIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import type { HireWorkerInput, ListedWorkerSession, RosterEntry } from "@flow-state-dev/workforce/browser";
import { useConversation, useTasks } from "../app";
import type { Look } from "../lib/looks";
import { teammateAttention, supported, useAttention, useNotifyToggle, type TeammateAttention } from "../lib/attention";
import { useStable } from "../lib/stable";
import { displayName, listOf, roleLabel, teammateLists, type TeammateListKey } from "../lib/roster";
import { sessionName, useInbox, useWorkerSessions } from "../lib/sessions";
import { freshEndings, PLAIN, statusOf, useActivity, useNeeds, type Status, type StatusInputs } from "../lib/status";
import type { hiddenTeammates } from "../lib/hidden-teammates";
import { newestOf, unreadIn } from "../lib/unread";
import { useNow, useStale } from "../lib/use-watch";
import { errorText } from "@flow-state-dev/core/helpers";
import { SIDEBAR_WIDTH } from "../lib/sidebar";
import { useTheme } from "../lib/theme";
import { cn } from "../lib/utils";
import { Avatar } from "./Avatar";
import { STALE_CLASS } from "@flow-state-dev/ui/components/connection-banner.tsx";
import { HireForm, TeammateDialog, type SettingsChoices } from "./TeammateForms";
import { Toggle } from "./Toggle";
import { PluginTeammatesSection, SidebarBodiesContext, WorkersSection, type SidebarBodies } from "./sidebar-bodies";
import { SidebarSection } from "./SidebarSection";
import { PluginSidebars, SidebarSections } from "./SidebarSections";
import type { WorkstationSidebarProps } from "./fill-props";
import { DEFAULT_SIDEBAR, SESSIONS_SIDEBAR, type RailPin } from "../lib/rail";
import { BUILT_IN_LISTS, type RailTab } from "./rail-tabs";
import { useRailMove } from "./rail-move";
import { UnreadCount, YouPill } from "./marks";
import { SessionsList } from "./SessionsList";
import { WorkstationLogo } from "./WorkstationLogo";
import { RAIL_BUTTON, RAIL_ON, RAIL_PIN_ON, RailDivider, RailDot, RailTabs } from "./RailTabs";
import { RailTip, RailTips } from "./RailTip";
import { TeammateMenu } from "./TeammateMenu";

/** What a list says while none of the user's own team is in it: how a teammate gets there. */
const EMPTY: Record<TeammateListKey, string> = {
  "direct-reports": "None of your team is here. To move a teammate here, right-click it under Sessions, choose Edit, and set its List to Direct Reports.",
  sessions: "None of your team is here. A teammate you hire starts here, and Edit moves one here with List.",
};

const NONE_HIDDEN: ReturnType<typeof hiddenTeammates> = [];

const NO_TABS = { tabs: BUILT_IN_LISTS, open: DEFAULT_SIDEBAR, onPick: () => undefined, onMove: () => undefined };

/** No page is open and nothing opens one. */
const NO_NAVIGATION: WorkstationSidebarProps = { openPage: () => undefined, openTeammate: () => undefined };

/**
 * The left side: a rail, and the list panel beside it.
 *
 * The rail holds the Workstation mark, what is pinned to it (`pins`: the lead, and the teammates and
 * sessions you pinned from a conversation's header or the list; a session's pin carries its initials; ⌥0 opens the first), its tabs below a divider (*Direct Reports*, *Sessions*, and each
 * plugin's sidebar or page; ⌥1–⌥9; those that don't fit are under *More*), and Plugins, Settings and the panel's fold at its foot. The pins and the tabs
 * are each in the order you drag them into. A list's tab or a
 * pin carries a dot when something it holds waits on you. Clicking the open sidebar folds the
 * panel; any other opens it on that sidebar, with the page it names in the main area. A page's tab
 * opens the page and leaves the panel as it is.
 *
 * The list panel shows the open sidebar. *Direct Reports*, the default, and *Sessions* are the
 * team, each teammate in the one its `userSession` names (`lists`), one entry per teammate:
 * the teammate's bot on its color, drawn in its state, its
 * name and role, what it is doing in any of its sessions, and how many new replies its main one has since you last
 * looked; the selected one sits on a raised card. Under *Sessions* an entry also starts a session (+), and lists
 * them under it once there is more than the main one (`SessionsList`). A direct report never does: it is one
 * conversation. A right-click on one, there or pinned, offers Edit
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
  hidden = NONE_HIDDEN,
  mains,
  seen,
  onSeen,
  open: at,
  selected,
  nameOf,
  lookOf,
  isCoding,
  onSelect,
  onPickSession = () => undefined,
  onStartSession = async () => undefined,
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
  onPickPin = () => undefined,
  onTogglePin = () => undefined,
  openSidebar = NO_TABS,
  navigation = NO_NAVIGATION,
}: {
  /** The teammates: the workers you can talk to. */
  workers: RosterEntry[];
  /** The plugins' teammates on no list: what waits on you with one shows on its plugin's tab, in the title and as a notification. */
  hidden?: ReturnType<typeof hiddenTeammates>;
  /** Each teammate's main session, by worker id. */
  mains: Readonly<Record<string, string>>;
  /** How far each teammate's main session has been read, and how to record more (`useSeen`). */
  seen: Readonly<Record<string, number>>;
  onSeen: (worker: string, upTo: number) => void;
  /** The session last open with each teammate, by worker id, where that isn't its main one. */
  open?: Readonly<Record<string, string>>;
  selected: string | undefined;
  nameOf: (id: string) => string;
  lookOf: (id: string) => Look;
  isCoding: (id: string) => boolean;
  onSelect: (worker: string) => void;
  /** Open one of a teammate's sessions. */
  onPickSession?: (worker: string, sessionId: string) => void;
  /** Start a session with a teammate, and open it; rejects with why it couldn't. */
  onStartSession?: (worker: string) => Promise<void>;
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
  /** What is pinned to the rail, in rail order. */
  pins?: readonly RailPin[];
  /** Put a pin in another's place. */
  onMovePin?: (pin: string, place: string) => void;
  onPickPin?: (pin: RailPin) => void;
  /** Pin one of a teammate's sessions, or unpin it. */
  onTogglePin?: (sessionId: string) => void;
  /** The rail's tabs (`useRailTabs`), the sidebar the panel shows, and how to pick a tab and to put one in another's place; without it the panel stays on *Direct Reports*. */
  openSidebar?: { readonly tabs: readonly RailTab[]; readonly open: string; readonly onPick: (tab: RailTab) => void; readonly onMove: (tab: string, place: string) => void };
  /** What a plugin's sidebar, section or item opens in the main area, and the page open there now. */
  navigation?: WorkstationSidebarProps;
}) {
  const setHiring = onHiring;
  const notify = useNotifyToggle();
  // What each row reports: whether it has something for you, and what is new. A fired teammate's report leaves with its row.
  const [reports, setReports] = useState<Record<string, TeammateAttention>>({});
  const report = useCallback((worker: string, attention: TeammateAttention) => setReports((prev) => (prev[worker] === attention ? prev : { ...prev, [worker]: attention })), []);
  const current = useMemo(() => Object.fromEntries([...workers, ...hidden.map((each) => each.worker)].flatMap((w) => (reports[w.id] === undefined ? [] : [[w.id, reports[w.id]!]]))), [workers, hidden, reports]);
  useAttention(current, notify.on);
  const needsIn = (id: string) => current[id]?.alerts.filter((alert) => !alert.key.startsWith("ended:")).length ?? 0;
  const waitsOn = (id: string) => needsIn(id) > 0;
  const hiddenNeeds = (tab: RailTab) => {
    const opens = tab.kind === "page" ? tab.key : tab.opens;
    return opens === undefined ? 0 : hidden.reduce((sum, each) => sum + (each.page === opens ? needsIn(each.worker.id) : 0), 0);
  };
  // Something waits on you while notifications are off: point at the switch, so the next one isn't missed.
  const anyWaits = (entries: readonly RosterEntry[]) => entries.some((w) => waitsOn(w.id));
  const waiting = anyWaits(workers) || hidden.some((each) => waitsOn(each.worker.id));
  const nudge = waiting && !notify.on && supported();
  // A section with nobody in it isn't drawn. Folded, it hides its entries' pills: its header carries one for them.
  const frame = (entries: readonly RosterEntry[]) => ({ hidden: entries.length === 0, folded: anyWaits(entries) ? <YouPill className="ml-auto normal-case tracking-normal" /> : null });
  const { tabs } = openSidebar;
  const open = tabs.some((tab) => tab.kind === "sidebar" && tab.key === openSidebar.open) ? openSidebar.open : DEFAULT_SIDEBAR;
  const page = navigation.page;
  const pinIds = useMemo(() => new Set(pins.map((pin) => pin.id)), [pins]);
  const movablePin = useRailMove(pins.map((pin) => pin.id), onMovePin);
  const needs = useNeeds();
  // The pin of what is on screen: the open session's own, else its teammate's.
  const beside = selected === undefined ? undefined : at?.[selected];
  const onPin = beside !== undefined && pinIds.has(beside) ? beside : selected;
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
            mainId={mains[w.id]}
            besideId={at?.[w.id]}
            selected={w.id === selected}
            seen={seen[w.id]}
            onSelect={() => {
              onSelect(w.id);
              if (overlay) onClose?.();
            }}
            onPickSession={(sessionId) => {
              onPickSession(w.id, sessionId);
              if (overlay) onClose?.();
            }}
            onStart={async () => {
              await onStartSession(w.id);
              if (overlay) onClose?.();
            }}
            pinned={pinIds}
            onTogglePin={onTogglePin}
            onSeen={(upTo) => onSeen(w.id, upTo)}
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
              {pins.length === 0 ? null : (
                <>
                  <RailDivider />
                  <ul aria-label="Pinned" className="flex flex-col items-center gap-1">
                    {pins.map((pin, at) => {
                      const { id, worker: w, session } = pin;
                      const name = session === undefined ? displayName(w) : `${sessionName(session)}, ${displayName(w)}`;
                      return (
                        <TeammateMenu key={id} worker={w} look={lookOf(w.id)} choices={choices} defaults={defaults}>
                          <RailTip side="right" label={session === undefined ? name : sessionName(session)} hint={session === undefined ? w.description : `Session with ${displayName(w)}`} note={at === 0 ? "⌥0" : undefined}>
                          <button
                            type="button"
                            data-rail-pin={name}
                            aria-label={name}
                            aria-current={id === onPin ? "true" : undefined}
                            onClick={() => {
                              onPickPin(pin);
                              if (overlay) onClose?.();
                            }}
                            {...movablePin(id, cn(RAIL_BUTTON, "relative", id === onPin && RAIL_PIN_ON))}
                          >
                            <Avatar look={lookOf(w.id)} />
                            {session === undefined ? null : <SessionInitials name={sessionName(session)} />}
                            {session === undefined ? <RailDot waits={waitsOn(id)} asks={current[id]?.asks ?? false} /> : <RailDot waits={needs?.some((need) => need.sessionId === id) === true} asks={false} />}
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
                hiddenNeeds={hiddenNeeds}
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
                <Toggle on={notify.on} label="Notify me when tasks finish" disabled={!supported()} onChange={() => void notify.toggle()} />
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
        {hidden.map(({ worker }) => (
          <HiddenTeammateReport key={worker.id} worker={worker} isCoding={isCoding} onReport={report} />
        ))}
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

/** What tells one teammate's pinned sessions apart: the first letters of the session's first two words, on the avatar's corner. */
function SessionInitials({ name }: { name: string }) {
  const initials = name.split(/\s+/).slice(0, 2).map((word) => [...word][0] ?? "").join("").toUpperCase();
  return (
    // eslint-disable-next-line fsd/no-hardcoded-text-size -- a mark in the corner of a 36px button, its words in the button's name and preview.
    <span aria-hidden data-session-initials className="absolute -right-0.5 -bottom-0.5 flex h-4 min-w-4 items-center justify-center rounded-sm border border-border bg-popover px-0.5 text-[10px] leading-none font-semibold text-foreground">
      {initials}
    </span>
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

function PlusIcon() {
  return (
    <svg aria-hidden width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** Reads session `sessionId`'s tasks for the entry it is under. Draws nothing. */
function SessionTasks({ sessionId, onRead }: { sessionId: string; onRead: (sessionId: string, tasks: readonly CodingBoardTask[]) => void }): null {
  const tasks = useTasks(sessionId).value;
  useEffect(() => {
    if (tasks !== undefined) onRead(sessionId, tasks);
  }, [sessionId, tasks, onRead]);
  return null;
}

/**
 * What waits on you in any of `worker`'s sessions, one it has in a group chat or a task included, and the tasks of
 * its sessions, with whether both were read. Draw `readers`: they read the tasks. `mainId` and `besideId` are its
 * main session and the one last open, whose tasks are read even while none is open.
 */
function useWorkOf(worker: string, listed: readonly ListedWorkerSession[] | undefined, mainId?: string, besideId?: string) {
  const inbox = useInbox();
  const all = useNeeds();
  const isIts = (id: string) => id === mainId || listed?.some((s) => s.id === id) === true;
  const needs = (all ?? []).filter((need) => need.worker === worker || isIts(need.sessionId));

  // Each session with an open task is kept for the entry's life, as a task that ends leaves the inbox just when its ending is news.
  const [watched] = useState(() => new Set<string>());
  for (const id of [mainId, besideId, ...(inbox?.tasks ?? []).map((t) => t.ownerSessionId).filter(isIts)]) if (id !== undefined) watched.add(id);
  const [tasksOf, setTasksOf] = useState<Readonly<Record<string, readonly CodingBoardTask[]>>>({});
  const onTasks = useCallback((sessionId: string, read: readonly CodingBoardTask[]) => setTasksOf((had) => ({ ...had, [sessionId]: read })), []);
  return {
    needs,
    tasks: [...watched].flatMap((id) => tasksOf[id] ?? []),
    read: listed !== undefined && all !== undefined && [...watched].every((id) => tasksOf[id] !== undefined),
    readers: [...watched].map((id) => <SessionTasks key={id} sessionId={id} onRead={onTasks} />),
  };
}

/** Reports what waits on you with a plugin's teammate that has no row, and its coding tasks that just ended. Its replies aren't counted: its page shows those. */
function HiddenTeammateReport({ worker, isCoding, onReport }: { worker: RosterEntry; isCoding: (id: string) => boolean; onReport: (worker: string, attention: TeammateAttention) => void }) {
  const { needs, tasks, read, readers } = useWorkOf(worker.id, useWorkerSessions(worker.id));
  const attention = useStable(teammateAttention(displayName(worker), read, 0, needs, freshEndings(tasks, useNow(), isCoding)));
  useEffect(() => onReport(worker.id, attention), [onReport, worker.id, attention]);
  return <>{readers}</>;
}

function WorkerItem({
  worker,
  role,
  nameOf,
  look,
  isCoding,
  mainId,
  besideId,
  selected,
  seen,
  onSelect,
  onPickSession,
  onStart,
  pinned,
  onTogglePin,
  onSeen,
  onReport,
}: {
  worker: RosterEntry;
  /** What stands beside its name, when that says more than the name and the list's heading. */
  role: string | undefined;
  nameOf: (id: string) => string;
  look: Look;
  isCoding: (id: string) => boolean;
  /** Its main session. */
  mainId: string | undefined;
  /** The other session last open with it, if one was. */
  besideId: string | undefined;
  selected: boolean;
  seen: number | undefined;
  onSelect: () => void;
  onPickSession: (sessionId: string) => void;
  onStart: () => Promise<void>;
  /** The ids pinned to the rail. */
  pinned: ReadonlySet<string>;
  onTogglePin: (sessionId: string) => void;
  onSeen: (upTo: number) => void;
  onReport: (worker: string, attention: TeammateAttention) => void;
}) {
  const name = displayName(worker);
  // A row whose conversation's feed lost the server greys its status, and its age stops.
  const stale = useStale(mainId);
  const now = useNow(undefined, !stale);
  const listed = useWorkerSessions(worker.id);
  const inMain = useActivity(worker.id, mainId);
  const beside = useActivity(worker.id, besideId);
  const main = useConversation(mainId)?.view;
  const besideView = useConversation(besideId)?.view;
  const newest = main ? newestOf(main.lines) : undefined;
  // The open conversation is seen as it grows; a worker never seen starts with nothing unread.
  const onScreen = selected && besideId === undefined;
  useEffect(() => {
    if (newest !== undefined && (seen === undefined || (onScreen && newest > seen))) onSeen(newest);
  }, [newest, onScreen, seen, onSeen]);
  const unread = main ? unreadIn(main.lines, seen) : 0;

  const { needs, tasks, read, readers } = useWorkOf(worker.id, listed, mainId, besideId);
  const waitsOnYou = (id: string) => needs.some((need) => need.sessionId === id);

  // Loaded once its main conversation, its tasks and what waits on you have arrived; a teammate with no conversation yet has nothing to load.
  const loaded = mainId === undefined || (main !== undefined && read);
  // Its busiest session's: it runs while any does, and what it answers is read where a feed is live.
  const activity: StatusInputs["activity"] =
    inMain === undefined ? undefined : { running: listed?.some((s) => s.running) === true, lastActiveAt: Math.max(inMain.lastActiveAt, beside?.lastActiveAt ?? 0) };
  const lines = (inMain?.running ? main?.lines : beside?.running ? besideView?.lines : undefined) ?? [];
  const status = statusOf({ activity, needs, lines, tasks, now }, nameOf, isCoding);
  // Reported up for the tab's title and the notifications; the same object while its content holds, so it reports only on change.
  const attention = useStable(teammateAttention(name, loaded, unread, needs, freshEndings(tasks, now, isCoding)));
  useEffect(() => onReport(worker.id, attention), [onReport, worker.id, attention]);

  const offers = listOf(worker) === "sessions";
  const [refused, setRefused] = useState<string>();
  const start = () => {
    setRefused(undefined);
    onStart().catch((error: unknown) => setRefused(errorText(error)));
  };
  return (
    <>
      {readers}
      <div className="relative">
        <button
          type="button"
          aria-current={selected ? "true" : undefined}
          data-worker={name}
          onClick={onSelect}
          className={cn(
            "relative flex w-full items-center gap-3 rounded-lg border border-transparent px-2 py-2 text-left focus-visible:outline-2 focus-visible:outline-ring",
            offers && "pr-9",
            selected ? "border-border bg-card shadow-(--shadow-card)" : "hover:bg-accent",
          )}
        >
          <Avatar look={look} state={status.state} />
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-baseline gap-2">
              <span className={cn("max-w-full shrink-0 truncate text-sm font-medium text-foreground", unread > 0 && "font-semibold")}>{name}</span>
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
        {offers ? (
          <button
            type="button"
            aria-label={`New session with ${name}`}
            title="New session"
            onClick={start}
            className="absolute top-1/2 right-1.5 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-text-3 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <PlusIcon />
          </button>
        ) : null}
      </div>
      {refused === undefined ? null : (
        <p role="alert" className="px-2 py-1 text-xs text-destructive">
          Not started: {refused}
        </p>
      )}
      {offers && listed !== undefined ? (
        <SessionsList name={name} listed={listed} waitsOnYou={waitsOnYou} current={selected ? (besideId ?? mainId) : undefined} unread={unread} onPick={onPickSession} pinned={pinned} onTogglePin={onTogglePin} />
      ) : null}
    </>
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
      <UnreadCount count={unread} />
    </>
  );
}
