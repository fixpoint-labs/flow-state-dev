/**
 * The sidebar's tabs, every one a fill of the `teammates` kit's slots (`kit.mts`): built-in and
 * plugin tabs alike are listed by the fills view and drawn here, by one path. Teammates draws each
 * tab's frame (`SidebarSection`: its title, fold and remembered open state), the tab's body under
 * it, then the tab's items; an item that names a sheet opens it. Tabs go lowest `order` first, the
 * unordered ones last in install order.
 *
 * The left rail picks which tabs the list panel shows (`useRailTabs`): the built-in ones together
 * under its Team tab, each plugin tab on its own. The others stay mounted, hidden, so what their
 * rows report (needs you, unread) keeps counting.
 *
 * An item whose tab isn't listed (withheld, or never filled) is not drawn, and is reported once on
 * the console.
 */
import { useEffect, useMemo, type ReactNode } from "react";
import { UiFill, useUiSlot, type UiSlotFill } from "@flow-state-dev/app/react";
import { SidebarSection } from "./SidebarSection";
import { TEAM_TAB } from "../lib/rail";

/** The kit whose slots the sidebar draws, and its slots, as `kit.mts` declares them. */
export const TEAMMATES_KIT = "teammates";
const TABS = "tabs";
const ITEMS = "tabItems";

/** The built-in tabs' keys (`BUILT_IN_TABS` in `kit.mts`, which the page can't import): they share the rail's Team tab. */
const BUILT_IN = new Set(["workers", "contributors"]);

/** The rail tab a `tabs` fill is drawn under: Team for a built-in, else its own. */
const railTabOf = (key: string) => (BUILT_IN.has(key) ? TEAM_TAB : key);

/** One tab on the left rail: its key, its title, and whether it is the built-in Team tab. */
export interface RailTab {
  readonly key: string;
  readonly title: string;
  readonly team: boolean;
}

/** The rail's tabs, in order: Team first, then each plugin tab, as the `tabs` slot lists them. */
export function useRailTabs(): readonly RailTab[] {
  const tabs = useUiSlot(TEAMMATES_KIT, TABS);
  return useMemo(() => {
    const plugins = inTabOrder(tabs.fills).filter((tab) => !BUILT_IN.has(tab.key));
    return [{ key: TEAM_TAB, title: "Team", team: true }, ...plugins.map((tab) => ({ key: tab.key, title: tab.title ?? tab.key, team: false }))];
  }, [tabs.fills]);
}

/** What the sidebar adds to one tab's frame: hide it for now, or note something beside its folded title. */
export interface TabFrame {
  readonly hidden?: boolean;
  readonly folded?: ReactNode;
}

/** A tab's place: its `order`, unordered ones after every ordered one. */
const orderOf = (fill: UiSlotFill) => (typeof fill.fields?.order === "number" ? fill.fields.order : Number.POSITIVE_INFINITY);

/** The tabs, in order: lowest first, a tie (and the unordered) in install order. */
function inTabOrder(tabs: readonly UiSlotFill[]): UiSlotFill[] {
  return tabs.map((tab, at) => ({ tab, at })).sort((a, b) => orderOf(a.tab) - orderOf(b.tab) || a.at - b.at).map(({ tab }) => tab);
}

/** The tab an item is in: its key's part before the first `/`. */
const tabOf = (item: UiSlotFill) => item.key.slice(0, Math.max(0, item.key.indexOf("/")));

/** Every tab the `tabs` slot lists, in order, each in its frame with its items under its body. */
export function SidebarTabs({ open, frames = {}, onOpenSheet }: {
  /** The rail tab the list panel shows; every other tab is drawn hidden. */
  open: string;
  /** The sidebar's own additions to a tab's frame, by tab key. */
  frames?: Readonly<Record<string, TabFrame>>;
  /** Open the sheet an item names, by its key in the `sheets` slot. */
  onOpenSheet: (sheet: string) => void;
}) {
  const tabs = useUiSlot(TEAMMATES_KIT, TABS);
  const items = useUiSlot(TEAMMATES_KIT, ITEMS);
  const ordered = useMemo(() => inTabOrder(tabs.fills), [tabs.fills]);
  const listedTabs = new Set(tabs.fills.map((tab) => tab.key));
  // Only once both reads answered: an item isn't orphaned while its tab is still being read.
  const orphans = tabs.settled && items.settled ? items.fills.filter((item) => !listedTabs.has(tabOf(item))).map((item) => item.key) : [];
  const orphansKey = orphans.join(" ");
  useEffect(() => {
    for (const key of orphans) console.warn(`teammates: the sidebar item "${key}" names a tab that isn't drawn ("${key.split("/")[0]}"), so it isn't drawn either.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reported once per distinct set.
  }, [orphansKey]);
  return (
    <>
      {ordered.map((tab) => {
        const frame = frames[tab.key];
        if (frame?.hidden === true) return null;
        const title = tab.title ?? tab.key;
        const inTab = items.fills.filter((item) => tabOf(item) === tab.key);
        return (
          <div key={tab.key} hidden={railTabOf(tab.key) !== open} data-in-rail-tab={railTabOf(tab.key)}>
            <SidebarSection sectionId={tab.key} title={title} testId={`sidebar-${tab.key}`} folded={frame?.folded}>
              <UiFill fill={tab} where={`${TEAMMATES_KIT}.${TABS}`} />
              {inTab.length === 0 ? null : (
                <ul aria-label={`${title} items`} className="mt-0.5 flex flex-col gap-0.5">
                  {inTab.map((item) => (
                    <li key={item.key} data-tab-item={item.key}>
                      <TabItem item={item} onOpenSheet={onOpenSheet} />
                    </li>
                  ))}
                </ul>
              )}
            </SidebarSection>
          </div>
        );
      })}
    </>
  );
}

/** One item: its fill, in a button that opens its sheet when it names one. */
function TabItem({ item, onOpenSheet }: { item: UiSlotFill; onOpenSheet: (sheet: string) => void }) {
  const fill = <UiFill fill={item} where={`${TEAMMATES_KIT}.${ITEMS}`} />;
  const opens = item.fields?.opens;
  if (typeof opens !== "string") return fill;
  return (
    <button
      type="button"
      onClick={() => onOpenSheet(opens)}
      className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
    >
      {fill}
    </button>
  );
}
