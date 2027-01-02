import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { harnessReadinessViewRef, refreshPullRequests } from "@flow-state-dev/harness-manager/browser";
import { useView } from "@flow-state-dev/react";
import type { HireWorkerInput, ListedWorkerSession, RosterEntry } from "@flow-state-dev/workforce/browser";
import { appContextView } from "../../flows/lab-context-ref.mts";
import { pluginAddsView, pluginIconsView } from "../../server/plugin-adds-ref.ts";
import { ConversationFollower, useAppClient, useConversationCalls } from "../app";
import { Conversation } from "./Conversation";
import { KeysSheet } from "@flow-state-dev/ui/components/keys-sheet.tsx";
import { PopupView, type FollowUp, type Popup } from "./Popups";
import { TaskAnchorsProvider } from "./task-anchors";
import { SessionMenu } from "./SessionMenu";
import { QuickMessageNotice, type QuickMessageNote } from "./QuickMessage";
import { Switcher } from "./Switcher";
import { TeammatePanel } from "./TeammatePanel";
import { CONVERSATION, TeammateScreen, useContentTabs } from "./TeammateScreen";
import { WorkersList } from "./WorkersList";
import { PageScreen } from "./PageScreen";
import { PluginChatProvider } from "./PluginChat";
import type { Prefill } from "./Composer";
import { HandOverProvider, type HandOver } from "./UseInConversation";
import type { MentionedItem } from "../lib/mentions";
import { useRailTabs, type RailTab } from "./rail-tabs";
import { SIDEBAR_WIDTH, useSidebar } from "../lib/sidebar";
import { DEFAULT_SIDEBAR, railPins, SESSIONS_SIDEBAR, useOpenSidebar, usePanelFolded, useRailPins, type RailPin } from "../lib/rail";
import { ConnectionScreen, type ConnectionFailure } from "@flow-state-dev/ui/components/connection-screen.tsx";
import { SessionOverlayArea, SessionOverlayProvider } from "@flow-state-dev/ui/components/session-overlay.tsx";
import type { HarnessReadinessChipRow } from "@flow-state-dev/ui/components/harness-readiness.tsx";
import { readAddress, writeAddress, type Address, type AddressWrite } from "../lib/address";
import type { OpenPage, WorkstationLinks, WorkstationSidebarProps } from "./fill-props";
import { FillLinksProvider } from "./fill-links";
import { focusComposer, focusWhenDrawn, useAppKeys } from "../lib/keys";
import { lookOf as lookOfRow } from "../lib/looks";
import { hiddenTeammates } from "../lib/hidden-teammates";
import { displayName, isTeammate, LEAD_WORKER, leadFirst, listOf, settingOf, takesTasks, teammateLists, useWorkforce } from "../lib/roster";
import { sessionName, useSessionCalls, WorkerSessionsFollower } from "../lib/sessions";
import { unreadIn, useSeen } from "../lib/unread";
import { errorText } from "@flow-state-dev/core/helpers";
import { SettingsScreen } from "./SettingsScreen";
import { PluginsScreen } from "./PluginsScreen";
import { PuzzleIcon, SettingsIcon } from "lucide-react";
import { UiFillArea } from "@flow-state-dev/app/react";
import { useLineRenderers } from "./lines";

/**
 * The screen: the teammates on the left, one of the chosen teammate's
 * sessions in the center, and its panel on the right: who it is, and the
 * tasks its conversation filed. Coding is a background task, not a teammate:
 * the worker coding tasks run on is off the list, and each coding task is a
 * row in the panel of the teammate that started it.
 * A task opens in a sheet over the conversation, which blurs behind it, and
 * the panel stays live beside it: the open task is marked there, another task
 * picked there takes the sheet, and the open one picked again closes it, as a
 * click outside the sheet does. A message between workers opens in a popup
 * over the page. Both are read only and live. The app opens on the first teammate,
 * unless the page's address names what was open (`lib/address`): a reload, a
 * link and Back reopen the teammate, its session and the task popup.
 *
 * Which teammate is open, and which of its sessions, is one value (`Open`): the
 * conversation, the tabs over it, the panel, the address, follow-ups and *New
 * routine* all take the session from it. Picking a teammate opens the session
 * last open with it since the page loaded, else its main one. A task's teammate is
 * the one whose session filed it. The page keeps a live feed for each main
 * session and the open one; the rest are read from workforce's sessions and inbox views.
 *
 * The list follows the roster (workforce's `watchRoster`, over its roster
 * view): a hire, an edit or a fire,
 * made here, in another tab or by a worker's turn, shows without a reload. A
 * first read that fails draws the registry's `connection-screen`, which
 * watches again on its own until a read lands. Once the screen is up, a conversation's feed that
 * loses the server draws `connection-banner` over it and greys the status
 * lines drawn from that feed.
 *
 * The left side is a list panel (`WorkersList`) showing one sidebar: *Direct
 * Reports*, *Sessions*, or one a plugin adds. A rail beside it holds the lead and the
 * teammates and sessions you pinned from a conversation's header or the list, and the tabs (a sidebar, or a page a
 * plugin adds), each in the order you put them in. Settings and Plugins (the address's `screen`) and a
 * plugin's page (`page` and `item`) open in the conversation's place. The right panel has its own rail of tabs; clicking the
 * open one folds the panel. Pins, the rail's order, the open sidebar and both folds are kept in
 * this browser (`lib/rail`).
 *
 * Below a wide window the panel gives up its column, so a tablet or a phone
 * keeps the conversation: as the left side does, its rail stays, the panel
 * starts folded, and it opens over the conversation from the rail. A task
 * picked there folds it again for the task's sheet.
 *
 * Keys (`useAppKeys`): ⌘K finds any teammate, session or page, hires a teammate, and after `>` sends the lead a line, Alt+↑/↓
 * steps through the open list's teammates, ⌥0 opens the first pin and ⌥1–⌥9 the rail's tabs, `/` puts the cursor in the composer, `?` lists
 * the keys. Opening a teammate, however it is opened, puts the cursor in its
 * composer.
 */

// FIX-2624.
/** The harness kit's readiness view, on the flow it serves it on, read by scope with no session. */
const READINESS_VIEW = harnessReadinessViewRef("harnesses");

/** What `?` lists: every key the lab has. */
const KEYS = [
  ["⌘K / Ctrl+K", "Find a teammate, a session, a page or what a plugin keeps, or hire a teammate"],
  ["⌘K, then >", "Send the lead a message from wherever you are"],
  ["Alt+↑ / Alt+↓", "The previous or next teammate in the open list"],
  ["Alt+0", "The first pin on the rail"],
  ["Alt+1 … Alt+9", "The tabs on the rail, in order"],
  ["Alt+Shift+↑ / Alt+Shift+↓", "Move the pin or tab the cursor is on along the rail"],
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

/** The clients whose start-up pull-request refresh was sent: once a page, however often `App` mounts. */
const refreshedAtStart = new WeakSet<object>();

export function App() {
  const calls = useConversationCalls();
  const sessionCalls = useSessionCalls();
  const { client, pollIntervalMs, conversations: followed } = useAppClient();
  // FIX-3442: a merge or close the server missed reads open until something reads it again: once, as the page starts.
  useEffect(() => {
    if (refreshedAtStart.has(client)) return;
    refreshedAtStart.add(client);
    refreshPullRequests(client).catch(() => {});
  }, [client]);
  const workforce = useWorkforce();
  // The registry a conversation's lines are decided with: plugins' cards under Workstation's own (`PluginCards`, around the page).
  const lineRenderers = useLineRenderers();
  const [workers, setWorkers] = useState<RosterEntry[]>([]);
  // Each teammate's main session, by worker id, and every session listed with it.
  const [mains, setMains] = useState<Record<string, string>>({});
  const [listed, setListed] = useState<Readonly<Record<string, readonly ListedWorkerSession[]>>>({});
  const onListed = useCallback((id: string, read: readonly ListedWorkerSession[]) => setListed((had) => ({ ...had, [id]: read })), []);
  const [open, setOpen] = useState<Open>({ beside: {} });
  const openNow = useRef(open);
  openNow.current = open;
  // Held here, as both the sidebar's unread counts and what a pick opens go by it.
  const [seen, markSeen] = useSeen();
  const seenNow = useRef(seen);
  seenNow.current = seen;
  const selected = open.worker;
  // A screen open in the conversation's place: Settings, or a plugin's page.
  const [screen, setScreen] = useState<Screen>();
  // Per teammate, the tab last open over its conversation, and what each of its tabs was opened on; without one, its first tab.
  const [places, setPlaces] = useState<Readonly<Record<string, Place>>>({});
  // A task or a message, open in a popup over the conversation.
  const [popup, setPopup] = useState<Popup>();
  const [switching, setSwitching] = useState(false);
  // What became of the last line sent from ⌘K.
  const [quickNote, setQuickNote] = useState<QuickMessageNote>();
  const dismissQuickNote = useCallback(() => setQuickNote(undefined), []);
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
  /** Open teammate `id`: on `session`, or, with none named, on the one last open with it. */
  const openAt = useCallback((id: string | undefined, session?: string) => {
    setOpen((had) => {
      if (id === undefined || session === undefined) return { ...had, worker: id };
      const { [id]: _left, ...others } = had.beside;
      return { worker: id, beside: session === conversations.current[id] ? others : { ...others, [id]: session } };
    });
  }, []);
  const listedNow = useRef(listed);
  listedNow.current = listed;
  /** The teammate still here whose session `sessionId` is, as the page has read them. */
  const ownerOf = useCallback((sessionId: string): string | undefined => {
    return landedTalking.current.find((w) => conversations.current[w.id] === sessionId || listedNow.current[w.id]?.some((s) => s.id === sessionId))?.id;
  }, []);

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
      const talking = roster.filter(isTeammate);
      Promise.allSettled(talking.map((w) => calls.open(w.id))).then(async (opened) => {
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
        // The address can name any session: whose it is says which teammate opens. Back can move the address on meanwhile.
        const ids = talking.map((w) => w.id);
        let named: Address;
        let owner: string | undefined;
        do {
          named = start.current!;
          owner = landed || named.session === undefined ? undefined : (ids.find((id) => byWorker[id] === named.session) ?? (await sessionCalls.ownerOf(named.session, ids).catch(() => undefined)));
        } while (named !== start.current);
        if (!current || mine !== latest) return;
        conversations.current = byWorker;
        landedTalking.current = talking;
        setWorkers(roster);
        setMains(byWorker);
        if (waitingPick.current?.(talking)) waitingPick.current = null;
        if (landed) return;
        landed = true;
        setUnreachable(undefined);
        const at = placeOf(named, owner, byWorker, ids);
        addressed.current = at.popup;
        setOpen((had) => (had.worker === undefined ? at.open : had));
        setPlaces((had) => placesAt(had, at.open.worker, named));
        setPopup((had) => had ?? at.popup);
        setScreen((had) => had ?? screenOf(named));
        setReady(true);
      }, failed);
    }, { onError: failed });
    return () => {
      current = false;
      stop();
    };
  }, [calls, sessionCalls, workforce, attempt]);

  // The watch brings the new row and its conversation; the pick waits for them.
  // What the lab works on and with (its context view), and which harnesses can run (the harness kit's readiness view);
  // Re-check reads readiness again, checked anew.
  const context = useView(appContextView, {}, { client, pollIntervalMs }).value;
  // Set at the server's start, so no timer: the restart that changes one loads the page again.
  const pluginIcons = useView(pluginIconsView, {}, { client, pollIntervalMs: null }).value;
  const pluginAdds = useView(pluginAddsView, {}, { client, pollIntervalMs: null }).value;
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
      const landed = talking.find((w) => w.id === hired.id);
      if (landed === undefined) return false;
      setOpenSidebar(listOf(landed));
      selectWorker(hired.id);
      return true;
    });
  };
  const fire = async (worker: string) => {
    await workforce.fire(worker);
    pickWhenLanded((talking) => {
      if (talking.some((w) => w.id === worker)) return false;
      openAt(talking[0]?.id);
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
    const plugin = context?.plugins[id];
    const logo = plugin === undefined ? undefined : pluginIcons?.[plugin];
    return lookOfRow(found === undefined ? { id, name: id, logo } : { id, name: displayName(found), icon: settingOf(found, "icon"), color: settingOf(found, "color"), avatar: settingOf(found, "avatar"), logo });
  }, [workers, context?.plugins, pluginIcons]);
  const teammates = useMemo(() => workers.filter(isTeammate), [workers]);
  const hidden = useMemo(() => hiddenTeammates(workers, context?.plugins, pluginAdds), [workers, context?.plugins, pluginAdds]);
  const lists = useMemo(() => teammateLists(teammates, context?.plugins), [teammates, context]);
  const worker = teammates.find((w) => w.id === selected);
  // A user's pick, of a teammate or one of its sessions: a step Back returns from, and it opens with the cursor in its composer.
  const selectWorker = useCallback((id: string, session?: string) => {
    how.current = "push";
    setScreen(undefined);
    // A teammate's unread count is its main session's: a pick that left another one open would leave the count too.
    const main = conversations.current[id];
    if (session === undefined && main !== undefined && openNow.current.beside[id] !== undefined && unreadIn(followed.read(main)?.view?.lines ?? [], seenNow.current[id]) > 0) session = main;
    openAt(id, session);
    const sessionId = session ?? openNow.current.beside[id] ?? conversations.current[id];
    if (sessionId !== undefined) focusComposer(sessionId);
  }, [openAt, followed]);
  /** A tab over a teammate's conversation, on `item` or on none. */
  const openTab = useCallback((id: string, tab: string, item?: string) => {
    how.current = "push";
    setPlaces((had) => ({ ...had, [id]: { tab, items: { ...had[id]?.items, [tab]: item } } }));
  }, []);
  // One of a teammate's sessions, picked by name: its conversation, whatever tab was open over the last one.
  const pickSession = useCallback((id: string, session: string) => {
    selectWorker(id, session);
    openTab(id, CONVERSATION);
  }, [selectWorker, openTab]);
  const startSession = useCallback(async (id: string) => pickSession(id, await sessionCalls.start(id)), [sessionCalls, pickSession]);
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
  // What is handed to a conversation's composer: a task popup's follow-up, words; a plugin's screen, an item.
  const [prefill, setPrefill] = useState<Prefill & { sessionId: string }>();
  // Counts every follow-up, so a composer that stayed open never mistakes a new one for the one it took.
  const followUps = useRef(0);
  /** Opens teammate `id`'s conversation `session` with `text`, and `item`, in its box. */
  const openWith = useCallback((id: string, session: string, text: string, item?: MentionedItem) => {
    how.current = "push";
    setPopup(undefined);
    // It may have been asked for on a plugin's page: the conversation takes the page's place.
    setScreen(undefined);
    openAt(id, session);
    openTab(id, CONVERSATION);
    followUps.current += 1;
    setPrefill({ sessionId: session, text, n: followUps.current, item });
  }, [openAt, openTab]);
  // Who filed the open task: the teammate whose session it was filed in.
  const filer = popup?.kind === "task" ? ownerOf(popup.sessionId) : undefined;
  const followUp = useMemo<FollowUp | undefined>(() => {
    if (filer === undefined || popup?.kind !== "task") return undefined;
    const session = popup.sessionId;
    return { name: nameOf(filer), start: (text) => openWith(filer, session, text) };
  }, [filer, popup, nameOf, openWith]);
  // Taken once: a composer that remounts (a switch away and back) doesn't add the words again.
  const consumePrefill = useCallback(() => setPrefill(undefined), []);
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

  // The open teammate's session, when it isn't its main one: the address leaves the main one out.
  const beside = selected === undefined ? undefined : open.beside[selected];
  // Keep the address on what is open, once the roster is read.
  useEffect(() => {
    const task = popup?.kind === "task" ? popup : undefined;
    if (!ready) {
      // A pick the address doesn't name (a plugin's sheet) leaves no step to the first write, which names the teammate the page landed on.
      if (task === undefined && screen === undefined) how.current = "replace";
      return;
    }
    writeAddress({ worker: selected, session: task?.sessionId ?? beside, task: task?.taskId, ...(typeof screen === "string" ? { screen } : screen !== undefined ? { page: screen.key, item: screen.item } : { tab: namedTab, item: contentItem }) }, how.current);
    how.current = "replace";
  }, [ready, selected, beside, popup, screen, namedTab, contentItem]);
  // Back and Forward: draw what the address names now.
  useEffect(() => {
    let steps = 0;
    const onPop = () => {
      const named = readAddress();
      how.current = "replace";
      const talking = Object.keys(conversations.current);
      // Before the roster is read: the load opens this address instead of the one the page loaded on.
      if (talking.length === 0) {
        start.current = named;
        return;
      }
      const draw = (owner: string | undefined) => {
        const at = placeOf(named, owner, conversations.current, talking);
        how.current = "replace";
        openAt(at.open.worker, at.session);
        setPlaces((had) => placesAt(had, at.open.worker, named));
        addressed.current = at.popup;
        setPopup(at.popup);
        setScreen(screenOf(named));
      };
      const mine = ++steps;
      const owner = named.session === undefined ? undefined : ownerOf(named.session);
      if (named.session === undefined || owner !== undefined) return draw(owner);
      // A session the page hasn't read yet; another step meanwhile takes over.
      sessionCalls.ownerOf(named.session, talking).catch(() => undefined).then((found) => {
        if (mine === steps) draw(found);
      });
    };
    window.addEventListener("popstate", onPop);
    return () => {
      steps += 1;
      window.removeEventListener("popstate", onPop);
    };
  }, [openAt, ownerOf, sessionCalls]);
  const sessionId = selected === undefined ? undefined : (beside ?? mains[selected]);
  // A teammate whose conversation didn't open with its roster opens when picked.
  const unopened = ready && worker !== undefined && sessionId === undefined ? worker.id : undefined;
  useEffect(() => {
    if (unopened === undefined) return;
    let current = true;
    calls.open(unopened).then((id) => {
      if (!current || conversations.current[unopened] !== undefined) return;
      conversations.current = { ...conversations.current, [unopened]: id };
      setMains(conversations.current);
    }, () => {});
    return () => {
      current = false;
    };
  }, [calls, unopened]);
  // No teammate open, no panel column held for one.
  const panelShown = screen === undefined && worker !== undefined && sessionId !== undefined;
  const sidebar = useSidebar();
  const rail = useRailPins();
  const pins = railPins(rail.pins, teammates, listed);
  // A session's pin opens it. A teammate's opens the teammate as it was left, or on its main session when what was left has a pin of its own.
  const pickPin = ({ worker: { id }, session }: RailPin) => {
    if (session !== undefined) return pickSession(id, session.id);
    const left = open.beside[id];
    if (left !== undefined && pins.some((pin) => pin.id === left)) return pickSession(id, mains[id]!);
    selectWorker(id);
  };
  const [openSidebar, setOpenSidebar] = useOpenSidebar();
  const { tabs, move: moveTab } = useRailTabs();
  // On a narrow window an opened list panel lies over the conversation, so its column keeps the rail's width.
  const sidebarColumn = sidebar.collapsed || sidebar.narrow ? SIDEBAR_WIDTH.rail : SIDEBAR_WIDTH.open;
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
  // does a panel over the conversation. A plugin's teammate on no list opens its plugin's page; any other id the list doesn't show opens nothing.
  const links = useMemo<WorkstationLinks>(
    () => ({
      openSheet: (sheet, item) => openPopup({ kind: "sheet", sheet, ...(item === undefined ? {} : { item }) }),
      openTeammate: (id, at) => {
        if (!landedTalking.current.some((w) => w.id === id)) {
          const page = hidden.find((each) => each.worker.id === id)?.page;
          if (page !== undefined) fromPanel(openPage)(page);
          return;
        }
        setPopup(undefined);
        if (at !== undefined) openTab(id, at.tab, at.item);
        fromPanel(selectWorker)(id);
      },
      openTask: fromPanel((task) => openPopup({ kind: "task", ...task })),
      openPage: fromPanel(openPage),
    }),
    [openPopup, fromPanel, selectWorker, openPage, openTab, hidden],
  );
  const page = typeof screen === "object" ? screen : undefined;
  // The left side opens what the main area holds, and marks the page that is open there.
  const navigation = useMemo<WorkstationSidebarProps>(() => ({ openPage: links.openPage, openTeammate: links.openTeammate, ...(page === undefined ? {} : { page }) }), [links, page]);
  // A page and the sidebar that opens it are one place: however the page came to be open (Back, a link, a button under
  // a reply), its list is beside it. Another sidebar picked while it stays open is the user's.
  const listOfPage = page === undefined ? undefined : tabs.find((tab) => tab.opens === page.key)?.key;
  // A page with no list of its own never has another page's beside it: the default list is.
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
      // The open list's teammates in the order it draws them; a plugin's sidebar has none, so Direct Reports'. The ends hold.
      const drawn = lists[openSidebar === SESSIONS_SIDEBAR ? "sessions" : "direct-reports"].all;
      const at = drawn.findIndex((w) => w.id === selected);
      const next = drawn[at === -1 ? (by === 1 ? 0 : drawn.length - 1) : at + by];
      if (next !== undefined) selectWorker(next.id);
    },
    help: () => setKeysOpen(true),
    rail: (n) => {
      if (n === 0) {
        const first = pins[0];
        if (first !== undefined) pickPin(first);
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

  // Every session ⌘K finds, the latest first and closed ones last. A teammate's name opens it as it was left, so its main one is listed only beside others.
  const found = teammates.flatMap((w) => {
    const all = listed[w.id] ?? [];
    return all.every((s) => s.isDefault) ? [] : all.map((s) => ({ id: s.id, name: sessionName(s), worker: w, closed: s.closed, updatedAt: s.updatedAt }));
  }).sort((a, b) => Number(a.closed) - Number(b.closed) || b.updatedAt - a.updatedAt);
  // Where a plugin's item can go. A direct report has the one conversation to open.
  const handOver = useMemo<HandOver>(() => ({
    teammates,
    recent: teammates
      .flatMap((w) => (listed[w.id] ?? []).filter((s) => !s.closed).map((s) => ({ id: s.id, name: sessionName(s), worker: w, closed: false, updatedAt: s.updatedAt })))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 5),
    give: async (item, id, session) => {
      const to = session ?? (await (listOf(teammates.find((w) => w.id === id)!) === "direct-reports" ? calls.open(id) : sessionCalls.start(id)));
      fromPanel(openWith)(id, to, "", item);
    },
  }), [teammates, listed, calls, sessionCalls, fromPanel, openWith]);
  // What a teammate's model, and who it hands tasks to, are picked from, wherever one is hired or edited, and the lab's own model.
  const choices = { models: context?.models, teammates };
  const defaults = { model: context?.model };
  // Who ⌘K's `>` writes to: the lead, in its main conversation.
  const lead = teammates.find((w) => w.id === LEAD_WORKER);
  const leadSession = mains[LEAD_WORKER];
  const openLead = () => {
    setQuickNote(undefined);
    setKeysOpen(false);
    setPopup(undefined);
    if (leadSession !== undefined) pickSession(LEAD_WORKER, leadSession);
  };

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
        <PluginChatProvider workers={workers} nameOf={nameOf} lookOf={lookOf} isCoding={isCoding}>
        <HandOverProvider value={handOver}>
        {/* Clipped, not hidden: a hidden box still scrolls when something in it is brought into view, and takes the whole app with it. Relative, so what a plugin takes out of the flow is clipped here too. */}
        <div
          className="relative grid h-full grid-rows-[minmax(0,1fr)] overflow-clip"
          style={{ gridTemplateColumns: columns }}
        >
          {/* One follower per conversation: every screen on it reads what it read. Each main session's, and the open one's. */}
          {[...new Set([...Object.values(mains), ...(sessionId === undefined ? [] : [sessionId])])].map((id) => (
            <ConversationFollower key={id} sessionId={id} renderers={lineRenderers} />
          ))}
          {teammates.map((w) => (
            <WorkerSessionsFollower key={w.id} worker={w.id} onRead={onListed} />
          ))}
          <WorkersList
            workers={teammates}
            hidden={hidden}
            mains={mains}
            open={open.beside}
            seen={seen}
            onSeen={markSeen}
            selected={screen ? undefined : worker?.id}
            nameOf={nameOf}
            lookOf={lookOf}
            isCoding={isCoding}
            onSelect={selectWorker}
            onPickSession={pickSession}
            onStartSession={startSession}
            onHire={hire}
            hiring={hiring}
            onHiring={setHiring}
            lists={lists}
            choices={choices}
            defaults={defaults}
            collapsed={sidebar.collapsed}
            overlay={sidebar.narrow && !sidebar.collapsed}
            onToggle={sidebar.toggle}
            onClose={sidebar.collapse}
            settings={{ open: screen === "settings", onOpen: () => openScreen("settings") }}
            plugins={{ open: screen === "plugins", onOpen: () => openScreen("plugins") }}
            onOpenSheet={(sheet) => openPopup({ kind: "sheet", sheet })}
            pins={pins}
            onPickPin={pickPin}
            onTogglePin={rail.toggle}
            onMovePin={rail.move}
            openSidebar={{ tabs, open: openSidebar, onPick: pickTab, onMove: moveTab }}
            navigation={navigation}
          />
          <MainArea>
            {screen === "settings" ? (
              <SettingsScreen onOpenPlugins={() => openScreen("plugins")} />
            ) : screen === "plugins" ? (
              <PluginsScreen nameOf={nameOf} lookOf={lookOf} workers={workers} choices={choices} defaults={defaults} />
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
                main={sessionId === mains[worker.id]}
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
                sessionMenu={
                  <SessionMenu
                    worker={worker}
                    sessionId={sessionId}
                    onPick={(id) => selectWorker(worker.id, id)}
                    onStart={async () => selectWorker(worker.id, await sessionCalls.start(worker.id))}
                    // What is closed leaves the screen too: the main session takes its place.
                    onClosed={() => selectWorker(worker.id, mains[worker.id])}
                  />
                }
                // A session beside the main one is pinned itself; the main one is the teammate's own pin. The lead is always pinned, so it has nothing to toggle.
                pin={beside === undefined && worker.id === LEAD_WORKER ? undefined : { what: beside === undefined ? "teammate" : "session", pinned: rail.pins.includes(beside ?? worker.id), onToggle: () => rail.toggle(beside ?? worker.id) }}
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
                // One panel per session: an opened group or an edit doesn't carry over to another.
                key={sessionId}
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
            lookOf={lookOf}
            message={lead === undefined || leadSession === undefined ? undefined : {
              name: displayName(lead),
              sessionId: leadSession,
              send: (text) => calls.send(leadSession, text),
              // With that conversation on screen the line shows there, and needs no note.
              onSent: (opens) => (opens ? openLead() : panelShown && sessionId === leadSession ? setQuickNote(undefined) : setQuickNote({ text: `Sent to ${displayName(lead)}` })),
              onLost: (why) => setQuickNote({ text: `Not sent to ${displayName(lead)}: ${why}. Your words are kept: press ⌘K, then >.`, failed: true }),
            }}
            sessions={found}
            onPickSession={(picked) => {
              setSwitching(false);
              setKeysOpen(false);
              setPopup(undefined);
              pickSession(picked.worker.id, picked.id);
            }}
            tabs={tabs}
            onPickTab={(tab) => {
              setSwitching(false);
              setKeysOpen(false);
              setPopup(undefined);
              pickTab(tab);
              if (tab.kind === "sidebar") sidebar.open();
            }}
            onPickItem={({ page, item }) => {
              setSwitching(false);
              setKeysOpen(false);
              openPage(page, item);
            }}
            screens={SCREENS}
            onPickScreen={(key) => {
              setSwitching(false);
              setKeysOpen(false);
              openScreen(key as (typeof SCREENS)[number]["key"]);
              focusWhenDrawn("[data-screen]");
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
          <QuickMessageNotice note={quickNote} onOpen={openLead} onDismiss={dismissQuickNote} />
          <KeysSheet open={keysOpen} onOpenChange={setKeysOpen} keys={KEYS} />
          <UiFillArea>{popup ? <PopupView popup={popup} nameOf={nameOf} lookOf={lookOf} isCoding={isCoding} filer={workers.find((w) => w.id === filer)} workers={workers} followUp={followUp} onClose={closePopup} onMissing={popup === addressed.current ? dropPopup : undefined} onOpen={openPopup} /> : null}</UiFillArea>
        </div>
        </HandOverProvider>
        </PluginChatProvider>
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

/** What is open in the conversation's place: Settings, Plugins, or a plugin's page. */
type Screen = "settings" | "plugins" | OpenPage;

/** Workstation's own screens, as ⌘K lists them: marked as on the left rail. */
const SCREENS = [
  { key: "plugins", title: "Plugins", icon: <PuzzleIcon aria-hidden /> },
  { key: "settings", title: "Settings", icon: <SettingsIcon aria-hidden /> },
] as const;

/** The screen an address names, when it is one the page has; a plugin's page is looked for when it is drawn. */
const screenOf = (address: Address): Screen | undefined => {
  if (address.screen === "settings" || address.screen === "plugins") return address.screen;
  return address.page === undefined ? undefined : { key: address.page, ...(address.item === undefined ? {} : { item: address.item }) };
};

/** Where a teammate was left: the tab open over its conversation, and what each of its tabs was opened on. */
interface Place {
  readonly tab: string;
  readonly items: Readonly<Record<string, string | undefined>>;
}

/** The places with the one an address names for its teammate `id`; an address that names no tab opens the teammate on its first. */
function placesAt(had: Readonly<Record<string, Place>>, id: string | undefined, named: Address): Readonly<Record<string, Place>> {
  if (id === undefined || named.worker === undefined || named.page !== undefined || named.screen !== undefined) return had;
  const { [id]: _left, ...others } = had;
  return named.tab === undefined ? others : { ...others, [id]: { tab: named.tab, items: { [named.tab]: named.item } } };
}

/** The teammate that is open, and the session open with each teammate since the page loaded, by worker id, where that isn't its main one. */
interface Open {
  readonly worker?: string;
  readonly beside: Readonly<Record<string, string>>;
}

/**
 * What an address opens: the session it names, with the teammate `owner` whose it is, and its task; without one,
 * the main session of the teammate it names, else of the first of `talking`. A session nobody here has names nothing.
 */
function placeOf(named: Address, owner: string | undefined, mains: Readonly<Record<string, string>>, talking: readonly string[]): { open: Open; session?: string; popup?: Popup } {
  const worker = owner ?? (named.worker !== undefined && talking.includes(named.worker) ? named.worker : talking[0]);
  if (worker === undefined) return { open: { beside: {} } };
  const session = owner === undefined ? mains[worker] : named.session;
  return {
    open: { worker, beside: session === undefined || session === mains[worker] ? {} : { [worker]: session } },
    ...(session === undefined ? {} : { session }),
    ...(owner === undefined || named.session === undefined || named.task === undefined ? {} : { popup: { kind: "task", sessionId: named.session, taskId: named.task } }),
  };
}
