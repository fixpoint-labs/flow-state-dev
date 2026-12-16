/**
 * The left side's slot-driven parts, every one a fill of the `teammates` kit's slots (`kit.mts`),
 * built-in and plugin fills alike listed by the fills view and drawn here, by one path.
 *
 * The default sidebar (the team) is a stack of sections, the `sections` slot: Teammates draws each
 * section's frame (`SidebarSection`: its title, fold and remembered open state), the section's body
 * under it, then its items (`sectionItems`); an item that names a sheet opens it. A plugin's own
 * sidebar, the `sidebars` slot, is a whole list panel of its own that the left rail picks
 * (`useSidebars`). Both go lowest `order` first, the unordered ones last in install order.
 *
 * Every body stays mounted while its sidebar is hidden, so what its rows report (needs you,
 * unread) keeps counting. An item whose section isn't listed (withheld, or never filled) is not
 * drawn, and is reported once on the console.
 */
import { useEffect, useMemo, type ReactNode } from "react";
import { UiFill, useUiSlot, type UiSlotFill } from "@flow-state-dev/app/react";
import { SidebarSection } from "./SidebarSection";
import { DEFAULT_SIDEBAR } from "../lib/rail";

/** The kit whose slots the sidebar draws, and its slots, as `kit.mts` declares them. */
export const TEAMMATES_KIT = "teammates";
const SIDEBARS = "sidebars";
const SECTIONS = "sections";
const ITEMS = "sectionItems";

/** One sidebar the left rail picks: its key, its title, and whether it is Teammates' default one. */
export interface RailSidebar {
  readonly key: string;
  readonly title: string;
  readonly default: boolean;
}

/** The `sidebars` slot's fills, in order, but one keyed as the default sidebar: that key is Teammates' own. */
function usePluginSidebars(): UiSlotFill[] {
  const sidebars = useUiSlot(TEAMMATES_KIT, SIDEBARS);
  const reserved = sidebars.fills.some((fill) => fill.key === DEFAULT_SIDEBAR);
  useEffect(() => {
    if (reserved) console.warn(`teammates: a plugin's sidebar is keyed "${DEFAULT_SIDEBAR}", the default sidebar's own key, so it isn't drawn.`);
  }, [reserved]);
  return useMemo(() => inOrder(sidebars.fills.filter((fill) => fill.key !== DEFAULT_SIDEBAR)), [sidebars.fills]);
}

/** The sidebars, in order: the default one (Team) first, then each plugin's, as the `sidebars` slot lists them. */
export function useSidebars(): readonly RailSidebar[] {
  const plugins = usePluginSidebars();
  return useMemo(
    () => [{ key: DEFAULT_SIDEBAR, title: "Team", default: true }, ...plugins.map((fill) => ({ key: fill.key, title: fill.title ?? fill.key, default: false }))],
    [plugins],
  );
}

/** What the sidebar adds to one section's frame: hide it for now, or note something beside its folded title. */
export interface SectionFrame {
  readonly hidden?: boolean;
  readonly folded?: ReactNode;
}

/** A fill's place: its `order`, unordered ones after every ordered one. */
const orderOf = (fill: UiSlotFill) => (typeof fill.fields?.order === "number" ? fill.fields.order : Number.POSITIVE_INFINITY);

/** The fills, in order: lowest first, a tie (and the unordered) in install order. */
function inOrder(fills: readonly UiSlotFill[]): UiSlotFill[] {
  return fills.map((fill, at) => ({ fill, at })).sort((a, b) => orderOf(a.fill) - orderOf(b.fill) || a.at - b.at).map(({ fill }) => fill);
}

/** The section an item is in: its key's part before the first `/`. */
const sectionOf = (item: UiSlotFill) => item.key.slice(0, Math.max(0, item.key.indexOf("/")));

/** The default sidebar: every section the `sections` slot lists, in order, each in its frame with its items under its body. */
export function SidebarSections({ frames = {}, onOpenSheet }: {
  /** The sidebar's own additions to a section's frame, by section key. */
  frames?: Readonly<Record<string, SectionFrame>>;
  /** Open the sheet an item names, by its key in the `sheets` slot. */
  onOpenSheet: (sheet: string) => void;
}) {
  const sections = useUiSlot(TEAMMATES_KIT, SECTIONS);
  const items = useUiSlot(TEAMMATES_KIT, ITEMS);
  const ordered = useMemo(() => inOrder(sections.fills), [sections.fills]);
  const listed = new Set(sections.fills.map((section) => section.key));
  // Only once both reads answered: an item isn't orphaned while its section is still being read.
  const orphans = sections.settled && items.settled ? items.fills.filter((item) => !listed.has(sectionOf(item))).map((item) => item.key) : [];
  const orphansKey = orphans.join(" ");
  useEffect(() => {
    for (const key of orphans) console.warn(`teammates: the sidebar item "${key}" names a section that isn't drawn ("${key.split("/")[0]}"), so it isn't drawn either.`);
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
            <UiFill fill={section} where={`${TEAMMATES_KIT}.${SECTIONS}`} />
            {inSection.length === 0 ? null : (
              <ul aria-label={`${title} items`} className="mt-0.5 flex flex-col gap-0.5">
                {inSection.map((item) => (
                  <li key={item.key} data-section-item={item.key}>
                    <SectionItem item={item} onOpenSheet={onOpenSheet} />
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
export function PluginSidebars({ open }: { open: string }) {
  const ordered = usePluginSidebars();
  return (
    <>
      {ordered.map((sidebar) => {
        const title = sidebar.title ?? sidebar.key;
        return (
          <section key={sidebar.key} aria-label={title} hidden={sidebar.key !== open} data-plugin-sidebar={sidebar.key} className="flex flex-col gap-1">
            <h2 className="px-2 pb-1 text-xs font-semibold tracking-wide text-text-3 uppercase">{title}</h2>
            <UiFill fill={sidebar} where={`${TEAMMATES_KIT}.${SIDEBARS}`} />
          </section>
        );
      })}
    </>
  );
}

/** One item: its fill, in a button that opens its sheet when it names one. */
function SectionItem({ item, onOpenSheet }: { item: UiSlotFill; onOpenSheet: (sheet: string) => void }) {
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
