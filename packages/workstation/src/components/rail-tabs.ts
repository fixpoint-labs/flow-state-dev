/**
 * The left rail's tabs. The default one is the team's sidebar. A plugin adds the rest: a sidebar of
 * its own (the `sidebars` slot), or a page of its own (the `pages` slot), which fills the main area.
 * Both slots' tabs stand in one order, lowest `order` first. A page has a tab of its own unless it
 * says `rail: false` or a sidebar opens it (`opens`), when that sidebar's tab stands for both.
 */
import { useMemo } from "react";
import { DEFAULT_SIDEBAR } from "../lib/rail";
import { inOrder, usePluginFills } from "../lib/plugin-fills";
import type { UiSlotFill } from "@flow-state-dev/app/react";

/** One tab of the left rail. */
export interface RailTab {
  /** The sidebar's or the page's key in its slot; a sidebar and a page may share one. */
  readonly key: string;
  readonly kind: "sidebar" | "page";
  readonly title: string;
  readonly icon?: string;
  /** The view, `<flow>/<view>`, that counts what in it waits on the user. */
  readonly waiting?: string;
  /** The page picking this sidebar also opens. */
  readonly opens?: string;
}

/** The team's own sidebar. */
export const TEAM_TAB: RailTab = { key: DEFAULT_SIDEBAR, kind: "sidebar", title: "Team" };

const RESERVED_SIDEBARS = [DEFAULT_SIDEBAR];
const NO_KEYS: readonly string[] = [];

/** The `sidebars` slot's fills, in order, but one keyed as the default sidebar: that key is Workstation's own. */
export function usePluginSidebars(): UiSlotFill[] {
  return usePluginFills("sidebars", RESERVED_SIDEBARS, "sidebar", "the default sidebar's own key").fills;
}

/** The `pages` slot's fills, in order, and whether the read has answered. */
export function usePluginPages(): { settled: boolean; fills: UiSlotFill[] } {
  return usePluginFills("pages", NO_KEYS, "page", "Workstation's own key");
}

const textField = (fill: UiSlotFill, name: string) => {
  const value = fill.fields?.[name];
  return typeof value === "string" ? value : undefined;
};

/** The rail's tabs, in order, the team's first. */
export function useRailTabs(): readonly RailTab[] {
  const sidebars = usePluginSidebars();
  const pages = usePluginPages().fills;
  return useMemo(() => {
    const opened = new Set(sidebars.map((fill) => textField(fill, "opens")));
    const own = new Set(sidebars);
    const shown = [...sidebars, ...pages.filter((page) => page.fields?.rail !== false && !opened.has(page.key))];
    return [
      TEAM_TAB,
      ...inOrder(shown).map((fill): RailTab => {
        const icon = textField(fill, "icon");
        const waiting = textField(fill, "waiting");
        const opens = own.has(fill) ? textField(fill, "opens") : undefined;
        return { key: fill.key, kind: own.has(fill) ? "sidebar" : "page", title: fill.title ?? fill.key, ...(icon === undefined ? {} : { icon }), ...(waiting === undefined ? {} : { waiting }), ...(opens === undefined ? {} : { opens }) };
      }),
    ];
  }, [sidebars, pages]);
}
