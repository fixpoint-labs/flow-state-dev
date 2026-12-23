import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { harnessReadinessViewRef } from "@flow-state-dev/harness-manager/browser";
import { useView } from "@flow-state-dev/react";
import type { HireWorkerInput, RosterEntry } from "@flow-state-dev/workforce/browser";
import { appContextView } from "../../flows/lab-context-ref.mts";
import { ConversationFollower, useAppClient, useConversationCalls } from "../app";
import { Conversation } from "./Conversation";
import { KeysSheet } from "@flow-state-dev/ui/components/keys-sheet.tsx";
import { PopupView, type FollowUp, type Popup } from "./Popups";
import { TaskAnchorsProvider } from "./task-anchors";
import { Switcher } from "./Switcher";
import { TeammatePanel } from "./TeammatePanel";
import { CONVERSATION, TeammateScreen, useContentTabs } from "./TeammateScreen";
import { WorkersList } from "./WorkersList";
import { PageScreen } from "./PageScreen";
import { useRailTabs, type RailTab } from "./rail-tabs";
import { SIDEBAR_WIDTH, useSidebar } from "../lib/sidebar";
import { DEFAULT_SIDEBAR, useOpenSidebar, usePanelFolded, useRailPins } from "../lib/rail";
import { ConnectionScreen, type ConnectionFailure } from "@flow-state-dev/ui/components/connection-screen.tsx";
import { SessionOverlayArea, SessionOverlayProvider } from "@flow-state-dev/ui/components/session-overlay.tsx";
import type { HarnessReadinessChipRow } from "@flow-state-dev/ui/components/harness-readiness.tsx";
import { readAddress, writeAddress, type Address, type AddressWrite } from "../lib/address";
import type { OpenPage, TeammatesLinks, TeammatesSidebarProps } from "./fill-props";
import { FillLinksProvider } from "./fill-links";
import { focusComposer, focusWhenDrawn, useAppKeys } from "../lib/keys";
import { type behindOf, catchUpText, leadOf } from "../lib/catch-up";
import { sidebarGroups } from "../lib/first-run";
import { lookOf as lookOfRow } from "../lib/looks";
import { displayName, leadFirst, settingOf, takesTasks, useWorkforce } from "../lib/roster";
import { errorText } from "@flow-state-dev/core/helpers";
import { SettingsScreen } from "./SettingsScreen";
import { UiFillArea } from "@flow-state-dev/app/react";
import { useLineRenderers } from "./lines";

/**
 * The screen: the teammates on the left, the chosen teammate's one
 * conversation in the center, and its panel on the right: who it is, and the
 * tasks its conversation filed. Coding is a background task, not a teammate:
 * the worker coding tasks run on is off the list, and each coding task is a
 * row in the panel of the teammate that started it.
 * A task opens in a sheet over the conversation, which blurs behind it, and
 * the panel stays live beside it: the open task is marked there, another task
 * picked there takes the sheet, and the open one picked again closes it, as a
 * click outside the sheet does. A message between workers opens in a popup
 * over the page. Both are read only and live. The app opens on the first teammate,
 * unless the page's address names what was open (`lib/address`): a reload, a
 * link and Back reopen the teammate and the task popup.
 *
 * The list follows the roster (workforce's `watchRoster`, over its roster
 * view): a hire, an edit or a fire,
 * made here, in another tab or by a worker's turn, shows without a reload. A
 * first read that fails draws the registry's `connection-screen`, which
 * watches again on its own until a read lands. Once the screen is up, a conversation's feed that
 * loses the server draws `connection-banner` over it and greys the status
 * lines drawn from that feed.
 *
 * The left side is a list panel (`WorkersList`) showing one sidebar: Team, or
 * one a plugin adds. A rail beside it holds the tabs (a sidebar, or a page a
 * plugin adds) and the
 * teammates you pinned from a conversation's header, once there is more than
 * the default sidebar to show (a plugin's tab, or a pin), or the panel is
 * folded or the window narrow. Settings (the address's `screen`) and a
 * plugin's page (`page` and `item`) open in the conversation's place. The right panel has its own rail of tabs; clicking the
 * open one folds the panel. Pins, the open sidebar and both folds are kept in
 * this browser (`lib/rail`).
 *
 * Below a wide window the panel gives up its column, so a tablet or a phone
 * keeps the conversation: as the left side does, its rail stays, the panel
 * starts folded, and it opens over the conversation from the rail. A task
 * picked there folds it again for the task's sheet.
 *
 * Keys (`useAppKeys`): ⌘K switches to any teammate or hires one, Alt+↑/↓
 * steps through the teammates, ⌥0 opens the first pin and ⌥1–⌥9 the rail's tabs, `/` puts the cursor in the composer, `?` lists
 * the keys. Opening a teammate, however it is opened, puts the cursor in its
 * composer.
 */

// FIX-2624.
/** The harness kit's readiness view, on the flow it serves it on, read by scope with no session. */
const READINESS_VIEW = harnessReadinessViewRef("harnesses");
/** No harness rows: the readiness read hasn't answered yet. */
const NO_HARNESSES: readonly never[] = [];

/** What `?` lists: every key the lab has. */
const KEYS = [
  ["⌘K / Ctrl+K", "Switch to any teammate, or hire one"],
  ["Alt+↑ / Alt+↓", "The previous or next teammate"],
  ["Alt+0", "The first teammate pinned to the rail"],
  ["Alt+1 … Alt+9", "The tabs on the rail, in order"],
  ["/", "Put the cursor in the composer"],
  ["?", "This list"],
  ["Enter", "Send, in the composer"],
  ["Esc", "Close a dialog"],
] as const;
/**
 * A failed roster read as the connection screen shows it: a status the server answered with, read off the error
 * itself, apart from a dead socket, which has none.
 */
function failureOf(error: unknown): ConnectionFailure {
  const message = errorText(error);
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? { httpStatus: status, message } : { message };
}

export function App() {
  const calls = useConversationCalls();
  const { client, pollIntervalMs } = useAppClient();
  const workforce = useWorkforce();
  // The registry a conversation's lines are decided with: plugins' cards under Teammates' own (`PluginCards`, around the page).
  const lineRenderers = useLineRenderers();
  const [workers, setWorkers] = useState<RosterEntry[]>([]);
  const [sessions, setSessions] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string>();
  // A screen open in the conversation's place: Settings, or a plugin's page.
  const [screen, setScreen] = useState<Screen>();
  // Per teammate, the tab last open over its conversation, and what each of its tabs was opened on; without one, its first tab.
  const [places, setPlaces] = useState<Readonly<Record<string, Place>>>({});
  // A task or a message, open in a popup over the conversation.
  const [popup, setPopup] = useState<Popup>();
  const [switching, setSwitching] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const [hiring, setHiring] = useState(false);
  // What the address named when the page loaded, until the roster is read.
  const start = useRef<Address | null>(null);
  if (start.current === null) start.current = readAddress();
  const [ready, setReady] = useState(false);
  // The first roster read's failure, until a read lands: the page has nothing yet to keep on screen.
  const [unreachable, setUnreachable] = useState<ConnectionFailure>();
  // Bumped by each Retry: a new watch, which reads at once. Only the current watch's answers land,
  // so a slow read a Retry overtook can't redraw the failure.
  const [attempt, setAttempt] = useState(0);
  // How the next address write lands: a pick adds a Back step, anything else replaces.
  const how = useRef<AddressWrite>("replace");
  const conversations = useRef<Record<string, string>>({});
  // The popup the address opened. Only it is dropped when its task is gone: a
  // task filed a moment ago can be opened before its row arrives.
  const addressed = useRef<Popup | undefined>(undefined);
  // The teammates the last landed roster drew, and a pick waiting for a roster: a hire picks its
  // teammate once its row lands; a fire picks from the roster that no longer has the fired one.
  const landedTalking = useRef<RosterEntry[]>([]);
  const waitingPick = useRef<((talking: RosterEntry[]) => boolean) | null>(null);
  const pickWhenLanded = (pick: (talking: RosterEntry[]) => boolean) => {
    waitingPick.current = pick(landedTalking.current) ? null : pick;
  };
  const fromAddress = (named: Address) => {
    addressed.current = taskIn(named, conversations.current);
    return addressed.current;
  };

  // The roster, followed: each roster the watch reports opens the teammates' conversations and
  // redraws the list. The first lands the page on the address's teammate and task, when they are
  // still here, or the first teammate: the lead, whatever order the roster reads in.
  useEffect(() => {
    let current = true;
    let landed = false;
    let latest = 0;
    const failed = (error: unknown) => {
      if (current && !landed) setUnreachable(failureOf(error));
    };
    const stop = workforce.watchRoster((read) => {
      const mine = ++latest;
      const roster = leadFirst(read);
      const talking = roster.filter((w) => !takesTasks(w));
      Promise.allSettled(talking.map((w) => calls.open(w.id))).then((opened) => {
        if (!current || mine !== latest) return;
        // Before the page lands, a conversation that won't open is the lab being unreachable.
        const refused = opened.find((o): o is PromiseRejectedResult => o.status === "rejected");
        if (!landed && refused) return failed(refused.reason);
        // After, one conversation that won't open never holds back the roster: that teammate keeps
        // the conversation it had, or opens when picked.
        const byWorker: Record<string, string> = {};
        talking.forEach((w, i) => {
          const o = opened[i]!;
          const id = o.status === "fulfilled" ? o.value : conversations.current[w.id];
          if (id !== undefined) byWorker[w.id] = id;
        });
        conversations.current = byWorker;
        landedTalking.current = talking;
        setWorkers(roster);
        setSessions(byWorker);
        if (waitingPick.current?.(talking)) waitingPick.current = null;
        if (landed) return;
        landed = true;
        setUnreachable(undefined);
        const named = start.current ?? {};
        setSelected((open) => open ?? (talking.some((w) => w.id === named.worker) ? named.worker : talking[0]?.id));
        setPlaces((had) => placesAt(had, named));
        setPopup((open) => open ?? fromAddress(named));
        setScreen((open) => open ?? screenOf(named));
        setReady(true);
      }, failed);
    }, { onError: failed });
    return () => {
      current = false;
      stop();
    };
  }, [calls, workforce, attempt]);

  // The watch brings the new row and its conversation; the pick waits for them.
  // What the lab works on and with (its context view), and which harnesses can run (the harness kit's readiness view);
  // Re-check reads readiness again, checked anew.
  const context = useView(appContextView, {}, { client, pollIntervalMs }).value;
  // Coding off: the harness kit serves no readiness view, so nothing reads it and there are no chips.
  const codingOff = context?.coding.on === false;
  const readiness = useView(READINESS_VIEW, {}, { client, pollIntervalMs, enabled: !codingOff });
  const [rechecked, setRechecked] = useState<HarnessReadinessChipRow[]>();
  // A failed read draws no chips rather than "checking" forever.
  const harnesses = codingOff ? [] : (rechecked ?? readiness.value ?? (readiness.stale ? [] : undefined));
  const recheck = async () => setRechecked((await client.view(READINESS_VIEW, { refresh: true })).value);

  const hire = async (teammate: HireWorkerInput) => {
    const hired = await workforce.hire(teammate);
    pickWhenLanded((talking) => {
      if (!talking.some((w) => w.id === hired.id)) return false;
      selectWorker(hired.id);
      return true;
    });
  };
  const fire = async (worker: string) => {
    await workforce.fire(worker);
    pickWhenLanded((talking) => {
      if (talking.some((w) => w.id === worker)) return false;
      setSelected(talking[0]?.id);
      return true;
    });
  };

  // Stable between roster reads, so a memoized entry doesn't redraw for a new function.
  const nameOf = useCallback((id: string) => {
    const found = workers.find((w) => w.id === id);
    return found === undefined ? id : displayName(found);
  }, [workers]);
  const isCoding = useCallback((id: string) => workers.some((w) => w.id === id && takesTasks(w)), [workers]);
  const lookOf = useCallback((id: string) => {
    const found = workers.find((w) => w.id === id);
    return lookOfRow(found === undefined ? { id, name: id } : { id, name: displayName(found), icon: settingOf(found, "icon"), color: settingOf(found, "color") });
  }, [workers]);
  const teammates = workers.filter((w) => !takesTasks(w));
  const groups = useMemo(() => sidebarGroups(teammates, context), [teammates, context]);
  const worker = teammates.find((w) => w.id === selected);
  // A user's pick: a step Back returns from, and the teammate opens with the cursor in its composer.
  const selectWorker = useCallback((id: string) => {
    how.current = "push";
    setScreen(undefined);
    setSelected(id);
    const sessionId = conversations.current[id];
    if (sessionId !== undefined) focusComposer(sessionId);
  }, []);
  /** A tab over a teammate's conversation, on `item` or on none. */
  const openTab = useCallback((id: string, tab: string, item?: string) => {
    how.current = "push";
    setPlaces((had) => ({ ...had, [id]: { tab, items: { ...had[id]?.items, [tab]: item } } }));
  }, []);
  const openScreen = useCallback((next: Screen) => {
    how.current = "push";
    setPopup(undefined);
    setScreen(next);
  }, []);
  // A plugin's page, opened from one of its screens or the rail: the cursor goes to it, as it does to a teammate's composer.
  const openPage = useCallback((key: string, item?: string) => {
    openScreen({ key, ...(item === undefined ? {} : { item }) });
    focusWhenDrawn("[data-page]");
  }, [openScreen]);
  const openPopup = useCallback((next: Popup) => {
    how.current = "push";
    setPopup(next);
  }, []);
  // The panel's cards toggle the sheet: the task or plugin sheet item already open, picked again, closes it.
  const togglePopup = useCallback((next: Popup) => {
    how.current = "push";
    setPopup((open) =>
      (next.kind === "task" && open?.kind === "task" && open.taskId === next.taskId && open.sessionId === next.sessionId) ||
      (next.kind === "sheet" && open?.kind === "sheet" && open.sheet === next.sheet && open.item === next.item)
        ? undefined
        : next,
    );
  }, []);
  const closePopup = useCallback(() => {
    how.current = "push";
    setPopup(undefined);
  }, []);
  // Words a task popup's follow-up hands the composer of the conversation that filed the task.
  const [prefill, setPrefill] = useState<{ sessionId: string; text: string; n: number }>();
  // Counts every follow-up, so a composer that stayed open never mistakes a new one for the one it took.
  const followUps = useRef(0);
  // Who filed the open task: the worker whose conversation it is, when that conversation is on the roster.
  const filer = popup?.kind === "task" ? Object.entries(sessions).find(([, session]) => session === popup.sessionId)?.[0] : undefined;
  const followUp = useMemo<FollowUp | undefined>(() => {
    if (filer === undefined || popup?.kind !== "task") return undefined;
    const session = popup.sessionId;
    return {
      name: nameOf(filer),
      start: (text) => {
        how.current = "push";
        setPopup(undefined);
        // The task may have been opened over a plugin's page: its conversation takes the page's place.
        setScreen(undefined);
        setSelected(filer);
        openTab(filer, CONVERSATION);
        followUps.current += 1;
        setPrefill({ sessionId: session, text, n: followUps.current });
      },
    };
  }, [filer, popup, nameOf, openTab]);
  // Taken once: a composer that remounts (a switch away and back) doesn't add the words again.
  const consumePrefill = useCallback(() => setPrefill(undefined), []);
  // Catch me up: the lead's conversation opens, and the question is sent there; it opens first when it hasn't yet.
  const lead = leadOf(context);
  // One question at a time: a second click while the first is on its way would start a second, paid-for answer.
  const catchingUp = useRef(false);
  const catchUp = useCallback((behind: ReturnType<typeof behindOf>) => {
    if (lead === undefined || catchingUp.current) return;
    catchingUp.current = true;
    selectWorker(lead);
    const text = catchUpText(behind);
    const opened = conversations.current[lead];
    void (opened === undefined ? calls.open(lead) : Promise.resolve(opened))
      .then(
        (id) =>
          calls.send(id, text).catch(() => {
            // Not sent: the question waits in the lead's composer instead, for you to send.
            followUps.current += 1;
            setPrefill({ sessionId: id, text, n: followUps.current });
          }),
        // Not opened: there is no conversation to hold the question, so nothing to prefill; a second click tries again.
        () => {},
      )
      .finally(() => {
        catchingUp.current = false;
      });
  }, [lead, calls, selectWorker]);
  // A task the address named that its conversation doesn't hold: dropped, not a step.
  const dropPopup = useCallback(() => {
    how.current = "replace";
    setPopup(undefined);
  }, []);

  // The tabs over the open teammate's conversation. One that a plugin's slot no longer fills falls back to the first.
  const content = useContentTabs(worker);
  const place = selected === undefined ? undefined : places[selected];
  const firstTab = content.tabs[0]!.key;
  const contentTab = place !== undefined && (!content.settled || content.tabs.some((tab) => tab.key === place.tab)) ? place.tab : firstTab;
  const contentItem = place?.items[contentTab];
  // The address leaves the conversation's tab out unless another would open without it.
  const namedTab = contentTab === CONVERSATION && firstTab === CONVERSATION ? undefined : contentTab;

  // Keep the address on what is open, once the roster is read.
  useEffect(() => {
    const task = popup?.kind === "task" ? popup : undefined;
    if (!ready) {
      // A pick the address doesn't name (a plugin's sheet) leaves no step to the first write, which names the teammate the page landed on.
      if (task === undefined && screen === undefined) how.current = "replace";
      return;
    }
    writeAddress({ worker: selected, session: task?.sessionId, task: task?.taskId, ...(screen === "settings" ? { screen } : screen !== undefined ? { page: screen.key, item: screen.item } : { tab: namedTab, item: contentItem }) }, how.current);
    how.current = "replace";
  }, [ready, selected, popup, screen, namedTab, contentItem]);
  // Back and Forward: draw what the address names now.
  useEffect(() => {
    const onPop = () => {
      const named = readAddress();
      how.current = "replace";
      const talking = Object.keys(conversations.current);
      // Before the roster is read: the load opens this address instead of the one the page loaded on.
      if (talking.length === 0) {
        start.current = named;
        return;
      }
      setSelected(named.worker !== undefined && talking.includes(named.worker) ? named.worker : talking[0]);
      setPlaces((had) => placesAt(had, named));
      setPopup(fromAddress(named));
      setScreen(screenOf(named));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const sessionId = selected ? sessions[selected] : undefined;
  // A teammate whose conversation didn't open with its roster opens when picked.
  const unopened = ready && worker !== undefined && sessionId === undefined ? worker.id : undefined;
  useEffect(() => {
    if (unopened === undefined) return;
    let current = true;
    calls.open(unopened).then((id) => {
      if (!current || conversations.current[unopened] !== undefined) return;
      conversations.current = { ...conversations.current, [unopened]: id };
      setSessions(conversations.current);
    }, () => {});
    return () => {
      current = false;
    };
  }, [calls, unopened]);
  // No teammate open, no panel column held for one.
  const panelShown = screen === undefined && worker !== undefined && sessionId !== undefined;
  const sidebar = useSidebar();
  const rail = useRailPins();
  const [openSidebar, setOpenSidebar] = useOpenSidebar();
  const tabs = useRailTabs();
  // The rail shows once it has more than the default sidebar to offer, or as the way back into a folded or narrow panel.
  const railShown = tabs.length > 1 || rail.pins.some((id) => teammates.some((w) => w.id === id)) || sidebar.collapsed || sidebar.narrow;
  // On a narrow window an opened list panel lies over the conversation, so its column keeps the rail's width.
  const sidebarColumn = sidebar.collapsed || sidebar.narrow ? SIDEBAR_WIDTH.rail : railShown ? SIDEBAR_WIDTH.open : SIDEBAR_WIDTH.panel;
  const { folded: panelFolded, narrow: panelNarrow, setFolded: setPanelFolded } = usePanelFolded();
  // On a narrow window an open panel lies over the conversation, so its column keeps the rail's width.
  const columns = [sidebarColumn, "minmax(0,1fr)", ...(panelShown ? [panelFolded || panelNarrow ? PANEL_WIDTH.rail : PANEL_WIDTH.open] : [])].join(" ");
  const panelOver = panelNarrow && !panelFolded;
  // Escape or the backdrop: the panel folds to its rail, and the cursor goes to the rail's open tab.
  const dismissPanel = useCallback(() => {
    setPanelFolded(true);
    focusWhenDrawn('[role="tablist"][aria-label="Panel"] [aria-selected="true"]');
  }, [setPanelFolded]);
  // A pick in the panel over the conversation shows what was picked: the task's sheet, or the composer, it covered.
  const fromPanel = useCallback(<A extends unknown[]>(act: (...args: A) => void) => (...args: A) => {
    if (panelOver) setPanelFolded(true);
    act(...args);
  }, [panelOver, setPanelFolded]);
  // Stable, as the panel's sheet context reads it.
  const openFromPanel = useMemo(() => fromPanel(togglePopup), [fromPanel, togglePopup]);
  // What a plugin's screens open things with. What opens shows: the sheet the click was in closes, and so
  // does a panel over the conversation. An id the list doesn't show opens nothing.
  const links = useMemo<TeammatesLinks>(
    () => ({
      openSheet: (sheet, item) => openPopup({ kind: "sheet", sheet, ...(item === undefined ? {} : { item }) }),
      openTeammate: (id, at) => {
        if (!landedTalking.current.some((w) => w.id === id)) return;
        setPopup(undefined);
        if (at !== undefined) openTab(id, at.tab, at.item);
        fromPanel(selectWorker)(id);
      },
      openTask: fromPanel((task) => openPopup({ kind: "task", ...task })),
      openPage: fromPanel(openPage),
    }),
    [openPopup, fromPanel, selectWorker, openPage, openTab],
  );
  const page = typeof screen === "object" ? screen : undefined;
  // The left side opens what the main area holds, and marks the page that is open there.
  const navigation = useMemo<TeammatesSidebarProps>(() => ({ openPage: links.openPage, openTeammate: links.openTeammate, ...(page === undefined ? {} : { page }) }), [links, page]);
  // A page and the sidebar that opens it are one place: however the page came to be open (Back, a link, a button under
  // a reply), its list is beside it. Another sidebar picked while it stays open is the user's.
  const listOfPage = page === undefined ? undefined : tabs.find((tab) => tab.opens === page.key)?.key;
  // A page with no list of its own never has another page's beside it: the team's is.
  const strayList = page !== undefined && listOfPage === undefined && tabs.some((tab) => tab.key === openSidebar && tab.opens !== undefined);
  useEffect(() => {
    if (listOfPage !== undefined) setOpenSidebar(listOfPage);
    else if (strayList) setOpenSidebar(DEFAULT_SIDEBAR);
  }, [listOfPage, strayList, setOpenSidebar]);
  const pickTab = (tab: RailTab) => {
    if (tab.kind === "page") return openPage(tab.key);
    setOpenSidebar(tab.key);
    // A sidebar that names its page opens it too, unless it is open already, on whatever item. The cursor stays on the list's side.
    if (tab.opens !== undefined && page?.key !== tab.opens) openScreen({ key: tab.opens });
  };
  const panelOverRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Opened over the conversation, the cursor goes into it: onto the panel's place, which stays while its tabs settle.
    if (panelOver) panelOverRef.current?.focus();
  }, [panelOver]);
  useAppKeys({
    palette: () => setSwitching((open) => !open),
    step: (by) => {
      // The teammates in the order the sidebar draws them: the team list, then Experts, then each plugin's. The ends hold.
      const drawn = [...groups.team, ...groups.delegates, ...groups.plugins.flatMap((each) => each.workers)];
      const at = drawn.findIndex((w) => w.id === selected);
      const next = drawn[at === -1 ? (by === 1 ? 0 : drawn.length - 1) : at + by];
      if (next !== undefined) selectWorker(next.id);
    },
    help: () => setKeysOpen(true),
    rail: (n) => {
      if (n === 0) {
        const first = rail.pins.find((id) => teammates.some((w) => w.id === id));
        if (first !== undefined) selectWorker(first);
        return;
      }
      const picked = tabs[n - 1];
      if (picked === undefined) return;
      pickTab(picked);
      if (picked.kind === "sidebar") sidebar.open();
      // From the keyboard the cursor goes to what opened: the composer it was in may be gone.
      if (picked.opens !== undefined) focusWhenDrawn("[data-page]");
    },
  });

  if (unreachable !== undefined) {
    return (
      <ConnectionScreen kind="unreachable" title="Can't reach the lab" failure={unreachable} onRetry={() => setAttempt((n) => n + 1)}>
        The roster read failed. Check that the lab's server is running; this page tries again on its own.
      </ConnectionScreen>
    );
  }
  return (
    // A task's sheet draws over the conversation's area, wherever it is opened from.
    <SessionOverlayProvider>
      {/* What the panel shows, for the task popup to dock beside. */}
      <TaskAnchorsProvider>
        <FillLinksProvider value={links}>
        <div
          className="grid h-full grid-rows-[minmax(0,1fr)] overflow-hidden"
          style={{ gridTemplateColumns: columns }}
        >
          {/* One follower per conversation: every screen on it reads what it read. */}
          {Object.values(sessions).map((id) => (
            <ConversationFollower key={id} sessionId={id} renderers={lineRenderers} />
          ))}
          <WorkersList
            workers={teammates}
            sessions={sessions}
            selected={screen ? undefined : worker?.id}
            nameOf={nameOf}
            lookOf={lookOf}
            isCoding={isCoding}
            onSelect={selectWorker}
            onHire={hire}
            hiring={hiring}
            onHiring={setHiring}
            groups={groups}
            choices={{ models: context?.models }}
            defaults={{ model: context?.model }}
            collapsed={sidebar.collapsed}
            overlay={sidebar.narrow && !sidebar.collapsed}
            onToggle={sidebar.toggle}
            onClose={sidebar.collapse}
            settings={{ open: screen === "settings", onOpen: () => openScreen("settings") }}
            onOpenSheet={(sheet) => openPopup({ kind: "sheet", sheet })}
            pins={rail.pins}
            rail={railShown}
            openSidebar={{ tabs, open: openSidebar, onPick: pickTab }}
            navigation={navigation}
            catchUp={lead === undefined ? undefined : { lead, onCatchUp: catchUp }}
          />
          <MainArea>
            {screen === "settings" ? (
              <SettingsScreen />
            ) : page !== undefined ? (
              <PageScreen page={page} />
            ) : worker && sessionId ? (
              <TeammateScreen
                worker={worker}
                sessionId={sessionId}
                tabs={content.tabs}
                open={contentTab}
                item={contentItem}
                // The open tab picked again goes back to where it starts; another comes back as it was left.
                onPick={(tab) => openTab(worker.id, tab, tab === contentTab ? undefined : place?.items[tab])}
                nameOf={nameOf}
                isCoding={isCoding}
              >
              <Conversation
                // One conversation per session: a draft typed to one worker never carries over to another.
                key={sessionId}
                worker={worker}
                sessionId={sessionId}
                nameOf={nameOf}
                lookOf={lookOf}
                isCoding={isCoding}
                onFire={() => fire(worker.id)}
                onOpen={openPopup}
                prefill={prefill?.sessionId === sessionId ? prefill : undefined}
                onPrefilled={consumePrefill}
                workers={workers}
                context={context}
                harnesses={harnesses}
                onRecheck={recheck}
                pin={{ pinned: rail.pins.includes(worker.id), onToggle: () => rail.toggle(worker.id) }}
                // The panel beside the conversation lists its tasks: View opens the panel (over the conversation on a narrow window) and brings that list into sight.
                onViewTasks={() => {
                  setPanelFolded(false);
                  document.getElementById("tasks-heading")?.scrollIntoView({ block: "start" });
                }}
              />
              </TeammateScreen>
            ) : (
              <main aria-label="Conversation" />
            )}
          </MainArea>
          {panelShown ? (
            <PanelPlace over={panelOver} placeRef={panelOverRef} onDismiss={dismissPanel}>
              <TeammatePanel
                // One panel per teammate: an opened group or an edit doesn't carry over to another.
                key={worker.id}
                worker={worker}
                sessionId={sessionId}
                openTask={popup?.kind === "task" ? popup.taskId : undefined}
                openedSheet={popup?.kind === "sheet" ? { sheet: popup.sheet, ...(popup.item === undefined ? {} : { item: popup.item }) } : undefined}
                nameOf={nameOf}
                lookOf={lookOf}
                isCoding={isCoding}
                onOpen={openFromPanel}
                folded={panelFolded}
                onFold={setPanelFolded}
                // Routines are asked for in words: *New routine* starts the sentence in this teammate's composer.
                onNewRoutine={fromPanel(() => {
                  openTab(worker.id, CONVERSATION);
                  followUps.current += 1;
                  setPrefill({ sessionId, text: "Set up a routine: ", n: followUps.current });
                })}
              />
            </PanelPlace>
          ) : null}
          <Switcher
            open={switching}
            onOpenChange={setSwitching}
            teammates={teammates}
            tabs={tabs}
            onPickTab={(tab) => {
              setSwitching(false);
              setKeysOpen(false);
              setPopup(undefined);
              pickTab(tab);
              if (tab.kind === "sidebar") sidebar.open();
            }}
            onPick={(id) => {
              // A pick goes somewhere: the key list or a popup, if one was open under the switcher, closes too.
              setSwitching(false);
              setKeysOpen(false);
              setPopup(undefined);
              selectWorker(id);
            }}
            onHire={() => {
              setSwitching(false);
              setKeysOpen(false);
              setPopup(undefined);
              setHiring(true);
              focusWhenDrawn('input[aria-label="Teammate name"]');
            }}
          />
          <KeysSheet open={keysOpen} onOpenChange={setKeysOpen} keys={KEYS} />
          <UiFillArea>{popup ? <PopupView popup={popup} nameOf={nameOf} lookOf={lookOf} isCoding={isCoding} harnesses={harnesses ?? NO_HARNESSES} followUp={followUp} onClose={closePopup} onMissing={popup === addressed.current ? dropPopup : undefined} onOpen={openPopup} /> : null}</UiFillArea>
        </div>
        </FillLinksProvider>
      </TaskAnchorsProvider>
    </SessionOverlayProvider>
  );
}

/**
 * Where the panel draws: its grid column, or, `over` the conversation on a narrow window, from the right edge (its
 * rail where the column's rail was) over a dimmed backdrop that always shows a strip on a phone. Escape or the
 * backdrop dismisses it. The same elements either way, so folding from inside keeps the cursor on the tab.
 */
function PanelPlace({ over, placeRef, onDismiss, children }: { over: boolean; placeRef: Ref<HTMLDivElement>; onDismiss: () => void; children: ReactNode }) {
  return (
    <div
      className={over ? "fixed inset-0 z-30" : "contents"}
      onKeyDown={
        over
          ? (event) => {
              if (event.key === "Tab") return holdTab(event);
              if (event.key !== "Escape" || event.defaultPrevented) return;
              event.stopPropagation();
              onDismiss();
            }
          : undefined
      }
    >
      {over ? <div aria-hidden data-panel-backdrop onClick={onDismiss} className="absolute inset-0 bg-black/50" /> : null}
      {/* A dialog while it covers the conversation: the page's keys (`/`, Alt+arrows) leave it be, and Tab stays in it. */}
      <div
        ref={placeRef}
        {...(over ? { role: "dialog", "aria-modal": true, "aria-label": "Panel", tabIndex: -1, "data-panel-drawer": "" } : {})}
        className={over ? "absolute inset-y-0 right-0 w-[min(25rem,calc(100%-3rem))] shadow-2xl outline-none" : "contents"}
      >
        {children}
      </div>
    </div>
  );
}

/** Tab past either end of the panel over the conversation comes round to its other end, so the covered page can't take the cursor. */
function holdTab(event: KeyboardEvent<HTMLElement>) {
  // Only what Tab can reach: a stop inside a hidden part (the panel's one-tab rail) is no stop.
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input, textarea, select, [tabindex="0"]')].filter((el) => el.closest("[hidden]") === null);
  const first = stops[0];
  const last = stops.at(-1);
  if (first === undefined || last === undefined) return;
  const at = document.activeElement;
  if (event.shiftKey && (at === first || !event.currentTarget.contains(at) || at === event.currentTarget.querySelector("[data-panel-drawer]"))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && at === last) {
    event.preventDefault();
    first.focus();
  }
}

/** The area between the sidebar and the panel, which a sheet draws over. A plugin's screen in it that throws as it goes away has the area drawn afresh, not the window. */
function MainArea({ children }: { children: ReactNode }) {
  return (
    <SessionOverlayArea>
      <UiFillArea>{children}</UiFillArea>
    </SessionOverlayArea>
  );
}

/** The right side's widths: its rail alone, and the panel with its rail beside it. */
const PANEL_WIDTH = { rail: "3rem", open: "25rem" } as const;

/** What is open in the conversation's place: Settings, or a plugin's page. */
type Screen = "settings" | OpenPage;

/** The screen an address names, when it is one the page has; a plugin's page is looked for when it is drawn. */
const screenOf = (address: Address): Screen | undefined => {
  if (address.screen === "settings") return address.screen;
  return address.page === undefined ? undefined : { key: address.page, ...(address.item === undefined ? {} : { item: address.item }) };
};

/** Where a teammate was left: the tab open over its conversation, and what each of its tabs was opened on. */
interface Place {
  readonly tab: string;
  readonly items: Readonly<Record<string, string | undefined>>;
}

/** The places with the one an address names for its teammate; an address that names no tab opens the teammate on its first. */
function placesAt(had: Readonly<Record<string, Place>>, named: Address): Readonly<Record<string, Place>> {
  if (named.worker === undefined || named.page !== undefined || named.screen !== undefined) return had;
  const { [named.worker]: _left, ...others } = had;
  return named.tab === undefined ? others : { ...others, [named.worker]: { tab: named.tab, items: { [named.tab]: named.item } } };
}

/** The task popup an address names, when the conversation it names is one of the teammates'. */
function taskIn(address: Address, conversations: Record<string, string>): Popup | undefined {
  if (address.session === undefined || address.task === undefined) return undefined;
  if (!Object.values(conversations).includes(address.session)) return undefined;
  return { kind: "task", sessionId: address.session, taskId: address.task };
}
