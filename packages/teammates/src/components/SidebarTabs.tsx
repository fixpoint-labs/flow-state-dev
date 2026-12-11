/**
 * The sidebar's tabs, every one a fill of the `teammates` kit's slots (`kit.mts`): built-in and
 * plugin tabs alike are listed by the fills view and drawn here, by one path. Teammates draws each
 * tab's frame (`SidebarSection`: its title, fold and remembered open state), the tab's body under
 * it, then the tab's items; an item that names a sheet opens it. Tabs go lowest `order` first, the
 * unordered ones last in install order.
 *
 * An item whose tab isn't listed (withheld, or never filled) is not drawn, and is reported once on
 * the console.
 */
import { useEffect, useMemo, type ReactNode } from "react";
import { UiFill, useUiSlot, type UiSlotFill } from "@flow-state-dev/app/react";
import { SidebarSection } from "./SidebarSection";

/** The kit whose slots the sidebar draws, and its slots, as `kit.mts` declares them. */
export const TEAMMATES_KIT = "teammates";
const TABS = "tabs";
const ITEMS = "tabItems";

/** What the sidebar adds to one tab's frame: hide it for now, or note something beside its folded title. */
export interface TabFrame {
  readonly hidden?: boolean;
  readonly folded?: ReactNode;
}

/** A tab's place: its `order`, unordered ones after every ordered one. */
const orderOf = (fill: UiSlotFill) => (typeof fill.fields?.order === "number" ? fill.fields.order : Number.POSITIVE_INFINITY);

/** The tabs, in order: lowest first, a tie (and the unordered) in install order. */
export function inTabOrder(tabs: readonly UiSlotFill[]): UiSlotFill[] {
  return tabs.map((tab, at) => ({ tab, at })).sort((a, b) => orderOf(a.tab) - orderOf(b.tab) || a.at - b.at).map(({ tab }) => tab);
}

/** The tab an item is in: its key's part before the first `/`. */
const tabOf = (item: UiSlotFill) => item.key.slice(0, Math.max(0, item.key.indexOf("/")));

/** Every tab the `tabs` slot lists, in order, each in its frame with its items under its body. */
export function SidebarTabs({ collapsed, frames = {}, onOpenSheet }: {
  /** The sidebar is its rail: every tab draws without its header. */
  collapsed: boolean;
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
  const props = useMemo(() => ({ collapsed }), [collapsed]);
  return (
    <>
      {ordered.map((tab) => {
        const frame = frames[tab.key];
        if (frame?.hidden === true) return null;
        const title = tab.title ?? tab.key;
        const inTab = items.fills.filter((item) => tabOf(item) === tab.key);
        return (
          <SidebarSection key={tab.key} sectionId={tab.key} title={title} testId={`sidebar-${tab.key}`} bare={collapsed} folded={frame?.folded}>
            <UiFill fill={tab} where={`${TEAMMATES_KIT}.${TABS}`} props={props} />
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
