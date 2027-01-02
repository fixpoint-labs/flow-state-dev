/**
 * The left rail's tabs, drawn: the two lists of teammates and each plugin's, one icon each, in the user's
 * order: dragged, or moved with Alt+Shift+↑/↓ (`useRailMove`). With more than the window is
 * tall enough for, the ones that don't fit are under *More*, by name, and what waits in them shows
 * on it. The open tab is always on the rail: when it is one of those, it takes the last place.
 */
import { EllipsisIcon, MessagesSquareIcon, UsersIcon, type LucideIcon } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useView } from "@flow-state-dev/react";
import { namedViewRef } from "../../server/named-view-ref.ts";
import { useAppClient } from "../app";
import type { TeammateListKey } from "../lib/roster";
import { cn } from "../lib/utils";
import { RailTip } from "./RailTip";
import { TabIcon } from "./TabIcon";
import { tabId, type RailTab } from "./rail-tabs";
import { useRailMove } from "./rail-move";

/** A rail entry: one 36px square. */
export const RAIL_BUTTON =
  "flex size-9 shrink-0 items-center justify-center rounded-md border border-transparent text-text-2 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";
/** The rail entry that is open now, on either side's rail: solid ink with the icon cut out of it, so it reads at a glance in both themes. */
export const RAIL_ON = "bg-foreground text-background hover:bg-foreground hover:text-background";
/** The list the panel still shows while a page is open: quieter than the page's own entry, so only one reads as open. */
const RAIL_BEHIND = "border-border bg-card text-foreground";
/** The pinned teammate whose conversation is open: its avatar covers a fill, so the ink is a ring around it. */
export const RAIL_PIN_ON = "ring-2 ring-foreground";

/** One entry and the gap under it, in pixels. */
const ENTRY = 40;

/** Each built-in list's icon, and the line its preview says. */
const LISTS: Record<TeammateListKey, { readonly icon: LucideIcon; readonly hint: string }> = {
  "direct-reports": { icon: UsersIcon, hint: "The teammates you talk to all the time" },
  sessions: { icon: MessagesSquareIcon, hint: "The teammates you turn to for a piece of work" },
};

/** A tab's mark: a built-in list's own icon, else the one its plugin names. */
function TabMark({ tab }: { tab: RailTab }) {
  if (tab.list === undefined) return <TabIcon icon={tab.icon} title={tab.title} />;
  const Icon = LISTS[tab.list].icon;
  return <Icon aria-hidden className="size-4 shrink-0" />;
}

/** Which tabs stand on the rail when `height` pixels are free, and which go under *More*. */
export function fitTabs(tabs: readonly RailTab[], height: number, isOn: (tab: RailTab) => boolean): { shown: readonly RailTab[]; more: readonly RailTab[] } {
  const places = Math.floor((height + ENTRY - 36) / ENTRY);
  if (tabs.length <= places) return { shown: tabs, more: [] };
  // One place is the More button's. Two tabs stay whatever the height; the rail scrolls then.
  const shown = tabs.slice(0, Math.max(places - 1, 2));
  const open = tabs.slice(shown.length).find(isOn);
  if (open !== undefined) shown[shown.length - 1] = open;
  return { shown, more: tabs.filter((tab) => !shown.includes(tab)) };
}

export function RailTabs({ tabs, isOn, onPick, onMove, needsYou, hiddenNeeds = () => 0 }: {
  tabs: readonly RailTab[];
  /** Whether a tab is the open one. */
  isOn: (tab: RailTab) => boolean;
  onPick: (tab: RailTab) => void;
  /** Put a tab in another's place, both by id. */
  onMove: (tab: string, place: string) => void;
  /** Whether a teammate in a built-in list waits on the user, said on that list's tab. */
  needsYou: (list: TeammateListKey) => boolean;
  /** How many things wait on the user with the teammates on no list whose plugin's page this tab opens. */
  hiddenNeeds?: (tab: RailTab) => number;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [height, setHeight] = useState(Number.POSITIVE_INFINITY);
  // The free height is the scrolling column's height less what stands above the tabs. Pins above change it, so it is read after every draw too.
  const measure = useCallback(() => {
    const column = list.current?.parentElement;
    if (!list.current || !column || column.clientHeight === 0) return;
    setHeight(column.clientHeight - (list.current.getBoundingClientRect().top - column.getBoundingClientRect().top + column.scrollTop));
  }, []);
  useLayoutEffect(measure);
  useEffect(() => {
    const column = list.current?.parentElement;
    if (!column) return;
    const observer = new ResizeObserver(measure);
    observer.observe(column);
    return () => observer.disconnect();
  }, [measure]);
  const { shown, more } = fitTabs(tabs, height, isOn);
  const waits = (tab: RailTab) => tab.list !== undefined && needsYou(tab.list);
  // A step is one place in the whole order, so one down from the last that fits goes under More. The open
  // tab can be drawn out of that order, and still moves from its own place in it.
  const movable = useRailMove(tabs.map(tabId), onMove);
  const pageOpen = tabs.some((tab) => tab.kind === "page" && isOn(tab));
  return (
    <ul ref={list} aria-label="Tabs" className="flex flex-col items-center gap-1">
      {shown.map((tab) => {
        const on = isOn(tab);
        const at = tabs.indexOf(tab);
        return (
          <li key={tabId(tab)}>
            <RailTip side="right" label={tab.title} hint={tab.list === undefined ? undefined : LISTS[tab.list].hint} note={at < 9 ? `⌥${at + 1}` : undefined}>
              <button
                type="button"
                {...(tab.kind === "page" ? { "data-rail-page": tab.key, "aria-current": on ? ("page" as const) : undefined } : { "data-rail-sidebar": tab.key, "aria-pressed": on })}
                aria-label={tab.title}
                onClick={() => onPick(tab)}
                {...movable(tabId(tab), cn(RAIL_BUTTON, "relative", on && (pageOpen && tab.kind !== "page" ? RAIL_BEHIND : RAIL_ON)))}
              >
                <TabMark tab={tab} />
                <RailDot waits={waits(tab)} asks={false} />
                {tab.waiting === undefined ? <CountBadge count={hiddenNeeds(tab)} className="absolute -top-1 -right-1" /> : <WaitingCount view={tab.waiting} atLeast={hiddenNeeds(tab)} />}
              </button>
            </RailTip>
          </li>
        );
      })}
      {more.length === 0 ? null : (
        <li>
          <MoreTabs tabs={more} onPick={onPick} waits={waits} hiddenNeeds={hiddenNeeds} />
        </li>
      )}
    </ul>
  );
}

/** The tabs that didn't fit, by name, with what waits in each, and on the button the sum of it, or a dot for a teammate in a list. */
function MoreTabs({ tabs, onPick, waits, hiddenNeeds }: { tabs: readonly RailTab[]; onPick: (tab: RailTab) => void; waits: (tab: RailTab) => boolean; hiddenNeeds: (tab: RailTab) => number }) {
  const [counts, setCounts] = useState<Readonly<Record<string, number>>>({});
  const report = useCallback((view: string, count: number) => setCounts((had) => (had[view] === count ? had : { ...had, [view]: count })), []);
  const countOf = (tab: RailTab) => Math.max(tab.waiting === undefined ? 0 : (counts[tab.waiting] ?? 0), hiddenNeeds(tab));
  const count = tabs.reduce((sum, tab) => sum + countOf(tab), 0);
  return (
    <DropdownMenu.Root>
      {tabs.map((tab) => (tab.waiting === undefined ? null : <ReportWaiting key={tabId(tab)} view={tab.waiting} onCount={report} />))}
      <RailTip side="right" label="More" hint={tabs.length === 1 ? tabs[0]!.title : `${tabs.length} more`}>
        <DropdownMenu.Trigger aria-label="More" data-rail-more className={cn(RAIL_BUTTON, "relative data-[state=open]:bg-accent data-[state=open]:text-foreground")}>
          <EllipsisIcon aria-hidden className="size-4" />
          <CountBadge count={count} className="absolute -top-1 -right-1" />
          <RailDot waits={count === 0 && tabs.some(waits)} asks={false} />
        </DropdownMenu.Trigger>
      </RailTip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content side="right" align="end" sideOffset={8} collisionPadding={12} className="z-50 max-h-(--radix-dropdown-menu-content-available-height) w-60 overflow-y-auto rounded-md border border-border-strong bg-popover p-1 text-popover-foreground shadow-lg">
          {tabs.map((tab) => (
            <DropdownMenu.Item
              key={tabId(tab)}
              data-rail-more-tab={tab.key}
              onSelect={() => onPick(tab)}
              className="relative flex h-9 cursor-default items-center gap-2.5 rounded-sm px-2 text-sm outline-none select-none data-highlighted:bg-accent"
            >
              <TabMark tab={tab} />
              <span className="min-w-0 flex-1 truncate">{tab.title}</span>
              <RailDot waits={waits(tab)} asks={false} />
              <CountBadge count={countOf(tab)} />
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** A thin rule between the rail's groups. */
export function RailDivider() {
  return <span aria-hidden className="my-1 block w-6 border-t border-border" />;
}

/** A rail entry's corner dot: the attention colour when something waits on you, else the brand's when there is something new. */
export function RailDot({ waits, asks }: { waits: boolean; asks: boolean }) {
  if (waits) return <span aria-label="needs you" data-needs-you className="absolute top-0.5 right-0.5 block size-2.5 rounded-full bg-attention ring-2 ring-sidebar" />;
  if (asks) return <span aria-label="something new" data-rail-new className="absolute top-0.5 right-0.5 block size-2 rounded-full bg-brand ring-2 ring-sidebar" />;
  return null;
}

/** How often a count is read again with nothing having changed in the store: what waits can also depend on the time, or on files. */
const RECOUNT_MS = 10_000;

/** How many things in a plugin's tab wait on the user, as the view it names counts them, at most {@link RECOUNT_MS} behind while the page is in front. A view that can't be read, or answers no number, counts nothing and is reported on the console. */
function useWaiting(view: string): number {
  const { pollIntervalMs } = useAppClient();
  const ref = useMemo(() => namedViewRef(view), [view]);
  const read = useView(ref, {} as never, { pollIntervalMs });
  const count: unknown = read.value;
  const { refresh } = read;
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === "visible" && refresh(), RECOUNT_MS);
    return () => clearInterval(timer);
  }, [refresh]);
  const problem = read.stale && read.failure !== undefined ? read.failure.message : count !== undefined && typeof count !== "number" ? "it didn't answer a number" : undefined;
  useEffect(() => {
    if (problem !== undefined) console.warn(`workstation: a rail tab counts what waits with the view "${view}", which can't be read: ${problem}`);
  }, [view, problem]);
  return typeof count === "number" && count > 0 ? count : 0;
}

/**
 * A tab's own count, on its corner, or `atLeast` when that is more: what waits with its plugin's hidden
 * teammates. The larger, never the sum, since a plugin's count may hold some of the same things.
 */
function WaitingCount({ view, atLeast }: { view: string; atLeast: number }) {
  return <CountBadge count={Math.max(useWaiting(view), atLeast)} className="absolute -top-1 -right-1" />;
}

/** Reads a tab's count for *More* to add up and list; draws nothing. */
function ReportWaiting({ view, onCount }: { view: string; onCount: (view: string, count: number) => void }) {
  const count = useWaiting(view);
  useEffect(() => onCount(view, count), [view, count, onCount]);
  return null;
}

/** A count in the attention colour; nothing at zero. */
function CountBadge({ count, className }: { count: number; className?: string }) {
  if (count === 0) return null;
  return (
    <span aria-label={`${count} waiting on you`} data-rail-waiting className={cn("flex h-4 min-w-4 items-center justify-center rounded-full bg-attention px-1 font-mono text-xs leading-none font-semibold text-attention-foreground ring-2 ring-sidebar", className)}>
      {count > 99 ? "99+" : count}
    </span>
  );
}
