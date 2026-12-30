/**
 * The left side's slot-driven parts, every one a fill of the `workstation` kit's slots (`kit.mts`),
 * built-in and plugin fills alike listed by the fills view and drawn here, by one path.
 *
 * The default sidebar (the team) is a stack of sections, the `sections` slot: Workstation draws each
 * section's frame (`SidebarSection`: its title, fold and remembered open state), the section's body
 * under it, then its items (`sectionItems`); an item that names a sheet or a page opens it. A plugin's
 * own sidebar, the `sidebars` slot, is a whole list panel of its own that the left rail picks
 * (`rail-tabs`). A section and a sidebar are drawn with what they can open and the page that is
 * open (`WorkstationSidebarProps`). Both go lowest `order` first, the unordered ones last in install order.
 *
 * Every body stays mounted while its sidebar is hidden, so what its rows report (needs you,
 * unread) keeps counting. An item whose section isn't listed (withheld, or never filled) is not
 * drawn, and is reported once on the console.
 */
import { useEffect, useMemo, type ReactNode } from "react";
import { UiFill, useUiSlot, type UiSlotFill } from "@flow-state-dev/app/react";
import { SidebarSection } from "./SidebarSection";
import { inOrder, WORKSTATION_KIT } from "../lib/plugin-fills";
import { usePluginSidebars } from "./rail-tabs";
import { cn } from "../lib/utils";
import type { WorkstationSidebarProps } from "./fill-props";

/** The kit's slots the sidebar draws, as `kit.mts` declares them. */
const SIDEBARS = "sidebars";
const SECTIONS = "sections";
const ITEMS = "sectionItems";

/** What the sidebar adds to one section's frame: hide it for now, or note something beside its folded title. */
export interface SectionFrame {
  readonly hidden?: boolean;
  readonly folded?: ReactNode;
}

/** The section an item is in: its key's part before the first `/`. */
const sectionOf = (item: UiSlotFill) => item.key.slice(0, Math.max(0, item.key.indexOf("/")));

/** The default sidebar: every section the `sections` slot lists, in order, each in its frame with its items under its body. */
export function SidebarSections({ frames = {}, navigation, onOpenSheet }: {
  /** The sidebar's own additions to a section's frame, by section key. */
  frames?: Readonly<Record<string, SectionFrame>>;
  /** What a section and an item open in the main area, and the page open there now. */
  navigation: WorkstationSidebarProps;
  /** Open the sheet an item names, by its key in the `sheets` slot. */
  onOpenSheet: (sheet: string) => void;
}) {
  const sections = useUiSlot(WORKSTATION_KIT, SECTIONS);
  const items = useUiSlot(WORKSTATION_KIT, ITEMS);
  const ordered = useMemo(() => inOrder(sections.fills), [sections.fills]);
  const listed = new Set(sections.fills.map((section) => section.key));
  // Only once both reads answered: an item isn't orphaned while its section is still being read.
  const orphans = sections.settled && items.settled ? items.fills.filter((item) => !listed.has(sectionOf(item))).map((item) => item.key) : [];
  const orphansKey = orphans.join(" ");
  useEffect(() => {
    for (const key of orphans) console.warn(`workstation: the sidebar item "${key}" names a section that isn't drawn ("${key.split("/")[0]}"), so it isn't drawn either.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reported once per distinct set.
  }, [orphansKey]);
  return (
    <>
      {ordered.map((section) => {
        const frame = frames[section.key];
        if (frame?.hidden === true) return null;
        const title = section.title ?? section.key;
        const inSection = items.fills.filter((item) => sectionOf(item) === section.key);
        return (
          <SidebarSection key={section.key} sectionId={section.key} title={title} testId={`sidebar-${section.key}`} folded={frame?.folded}>
            <UiFill fill={section} where={`${WORKSTATION_KIT}.${SECTIONS}`} props={{ ...navigation }} />
            {inSection.length === 0 ? null : (
              <ul aria-label={`${title} items`} className="mt-0.5 flex flex-col gap-0.5">
                {inSection.map((item) => (
                  <li key={item.key} data-section-item={item.key}>
                    <SectionItem item={item} navigation={navigation} onOpenSheet={onOpenSheet} />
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

/** Each plugin sidebar's body under its title, only the `open` one shown; the others stay mounted, hidden. */
export function PluginSidebars({ open, navigation }: { open: string; navigation: WorkstationSidebarProps }) {
  const ordered = usePluginSidebars();
  return (
    <>
      {ordered.map((sidebar) => {
        const title = sidebar.title ?? sidebar.key;
        return (
          <section key={sidebar.key} aria-label={title} hidden={sidebar.key !== open} data-plugin-sidebar={sidebar.key} className="flex flex-col gap-1">
            <h2 className="px-2 pb-1 text-xs font-semibold tracking-wide text-text-3 uppercase">{title}</h2>
            <UiFill fill={sidebar} where={`${WORKSTATION_KIT}.${SIDEBARS}`} props={{ ...navigation }} />
          </section>
        );
      })}
    </>
  );
}

/** One item: its fill, in a button that opens its page or its sheet when it names one; its page open, it is marked. */
function SectionItem({ item, navigation, onOpenSheet }: { item: UiSlotFill; navigation: WorkstationSidebarProps; onOpenSheet: (sheet: string) => void }) {
  const fill = <UiFill fill={item} where={`${WORKSTATION_KIT}.${ITEMS}`} />;
  const { opens, page } = item.fields ?? {};
  const open = typeof page === "string" ? () => navigation.openPage(page) : typeof opens === "string" ? () => onOpenSheet(opens) : undefined;
  if (open === undefined) return fill;
  const current = typeof page === "string" && navigation.page?.key === page;
  return (
    <button
      type="button"
      aria-current={current ? "page" : undefined}
      onClick={open}
      className={cn(
        "flex w-full items-center rounded-md border border-transparent px-2 py-1.5 text-left text-sm text-foreground focus-visible:outline-2 focus-visible:outline-ring",
        current ? "border-border bg-card shadow-(--shadow-card)" : "hover:bg-accent",
      )}
    >
      {fill}
    </button>
  );
}
