/**
 * The left rail's tabs. Two are built in, the lists of teammates: *Direct Reports*, the default
 * sidebar, and *Sessions*. A plugin adds the rest: a sidebar of
 * its own (the `sidebars` slot), or a page of its own (the `pages` slot), which fills the main area.
 * Built in and plugins' tabs stand in one order, the user's; until they move one, the built-in ones
 * first and then the slots' tabs, lowest `order` first. A page has a tab of its own unless it
 * says `rail: false` or a sidebar opens it (`opens`), when that sidebar's tab stands for both.
 */
import { useCallback, useMemo } from "react";
import { useAppClient } from "../app";
import { DEFAULT_SIDEBAR, inKeptOrder, SESSIONS_SIDEBAR, useRailOrder } from "../lib/rail";
import type { TeammateListKey } from "../lib/roster";
import { inOrder, usePluginFills } from "../lib/plugin-fills";
import type { UiSlotFill } from "@flow-state-dev/app/react";
import { useView } from "@flow-state-dev/react";
import { pluginAddsView, pluginIconsView } from "../../server/plugin-adds-ref.ts";

/** One tab of the left rail. */
export interface RailTab {
  /** The sidebar's or the page's key in its slot; a sidebar and a page may share one. */
  readonly key: string;
  readonly kind: "sidebar" | "page";
  readonly title: string;
  readonly icon?: string;
  /** Its plugin's own icon, as a `data:` address: what a tab that names no `icon` shows. */
  readonly logo?: string;
  /** The view, `<flow>/<view>`, that counts what in it waits on the user. */
  readonly waiting?: string;
  /** The page picking this sidebar also opens. */
  readonly opens?: string;
  /** Built in: the list of teammates it opens, whose waiting ones put a dot on it. */
  readonly list?: TeammateListKey;
}

/** A tab's id: a sidebar and a page may share a key. */
export const tabId = (tab: RailTab) => `${tab.kind}:${tab.key}`;

/** The built-in lists of teammates. */
export const BUILT_IN_LISTS: readonly RailTab[] = [
  { key: DEFAULT_SIDEBAR, kind: "sidebar", title: "Direct Reports", list: "direct-reports" },
  { key: SESSIONS_SIDEBAR, kind: "sidebar", title: "Sessions", list: "sessions" },
];

const RESERVED_SIDEBARS = BUILT_IN_LISTS.map((tab) => tab.key);
const NO_KEYS: readonly string[] = [];

/** The `sidebars` slot's fills, in order, but one keyed as a built-in list: those keys are Workstation's own. */
export function usePluginSidebars(): UiSlotFill[] {
  return usePluginFills("sidebars", RESERVED_SIDEBARS, "sidebar", "a built-in list's own key").fills;
}

/** The `pages` slot's fills, in order, and whether the read has answered. */
export function usePluginPages(): { settled: boolean; fills: UiSlotFill[] } {
  return usePluginFills("pages", NO_KEYS, "page", "Workstation's own key");
}

/**
 * The logo of the plugin that adds a sidebar or a page, as a `data:` address. A fill doesn't say whose
 * it is, so its plugin is the one whose adds list it. Both reads are set at the server's start, so no timer.
 */
export function usePluginLogo(): (kind: RailTab["kind"], key: string) => string | undefined {
  const { client } = useAppClient();
  const adds = useView(pluginAddsView, {}, { client, pollIntervalMs: null }).value;
  const icons = useView(pluginIconsView, {}, { client, pollIntervalMs: null }).value;
  return useCallback((kind, key) => {
    const plugin = Object.keys(adds ?? {}).find((name) => adds![name]!.some((add) => add.kind === kind && add.key === key));
    return plugin === undefined ? undefined : icons?.[plugin];
  }, [adds, icons]);
}

const textField = (fill: UiSlotFill, name: string) => {
  const value = fill.fields?.[name];
  return typeof value === "string" ? value : undefined;
};

/** The rail's tabs in the user's order, and `move`, which puts one in another's place, both by id. */
export function useRailTabs(): { tabs: readonly RailTab[]; move: (tab: string, place: string) => void } {
  const { order, move } = useRailOrder();
  const sidebars = usePluginSidebars();
  const pages = usePluginPages().fills;
  const logoOf = usePluginLogo();
  const tabs = useMemo(() => {
    const opened = new Set(sidebars.map((fill) => textField(fill, "opens")));
    const own = new Set(sidebars);
    const shown = [...sidebars, ...pages.filter((page) => page.fields?.rail !== false && !opened.has(page.key))];
    const listed: RailTab[] = [
      ...BUILT_IN_LISTS,
      ...inOrder(shown).map((fill): RailTab => {
        const icon = textField(fill, "icon");
        const waiting = textField(fill, "waiting");
        const opens = own.has(fill) ? textField(fill, "opens") : undefined;
        const kind = own.has(fill) ? "sidebar" : "page";
        const logo = logoOf(kind, fill.key);
        return { key: fill.key, kind, title: fill.title ?? fill.key, ...(logo === undefined ? {} : { logo }), ...(icon === undefined ? {} : { icon }), ...(waiting === undefined ? {} : { waiting }), ...(opens === undefined ? {} : { opens }) };
      }),
    ];
    return inKeptOrder(listed.map(tabId), order).map((id) => listed.find((tab) => tabId(tab) === id)!);
  }, [sidebars, pages, order, logoOf]);
  return { tabs, move: (tab, place) => move(tabs.map(tabId), tab, place) };
}
