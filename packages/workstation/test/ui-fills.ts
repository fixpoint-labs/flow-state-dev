/**
 * The UI slots' fills a screen test's page reads, stood in: what the host's fills view lists
 * (the `workstation` kit's slots, filled by `workstationSidebar` unless a test says otherwise) and
 * the modules each listed address imports. The built-in sections import their real fill modules
 * (`src/sidebar-fills/`) and the `coder` plugin's its own (`src/coder-fills/`), which re-export the page's bodies; a test's own fills are components it
 * hands {@link setUiFills}. A real build and a real import are the goal check's
 * (`goals/app-kit/a-plugin-section-in-workstation`).
 *
 * `setup.ts` stands the page's fill import in with {@link importTestFill}, and the scripted
 * server answers the fills view with {@link listedFills}.
 */
import type { ComponentType } from "react";
import { BUILT_IN_SECTIONS } from "../kit.mts";

/** One fill a test adds: its slot on the `workstation` kit (or `renderers`, the app kit's `item-renderers.renderers`), key, value fields and component. */
export interface TestFill {
  readonly slot: "pages" | "contentTabs" | "sidebars" | "sections" | "sectionItems" | "sheets" | "panelTabs" | "replyButtons" | "resultSections" | "workerSettings" | "renderers";
  readonly key: string;
  readonly title?: string;
  readonly fields?: Readonly<Record<string, string | number | boolean>>;
  readonly component: ComponentType<any>;
}

type Listed = { slot: string; key: string; title?: string; fields?: Record<string, string | number | boolean>; url: string };

const ADDRESS = "/test-fills/";
const builtIn = (without: readonly string[]): Listed[] => [
  ...(without.includes("coder") ? [] : [{ slot: "workstation.workerSettings", key: "coder", title: "Can hand coding to", fields: { order: 10 }, url: `${ADDRESS}built-in/coder` }]),
  ...Object.entries(BUILT_IN_SECTIONS)
    .filter(([key]) => !without.includes(key))
    .map(([key, section]) => ({ slot: "workstation.sections", key, title: section.title, fields: { order: section.order }, url: `${ADDRESS}built-in/${key}` })),
];

let listed: Listed[] = builtIn([]);
let components = new Map<string, ComponentType<any>>();
/** Each set's addresses are new, as a rebuilt fill's are: the page imports an address once. */
let generation = 0;

let views: Readonly<Record<string, unknown>> = {};
/** What a plugin's own view answers at the request path `path`, when {@link setUiFills} was given one: a function is asked with the request's input. */
export const pluginViewAt = (path: string, input: () => unknown): unknown => {
  const view = Object.entries(views).find(([name]) => path.endsWith(`/${name.replace("/", "/views/")}`))?.[1];
  return typeof view === "function" ? view(input()) : view;
};

/** The fills from now on: the built-in sections and the `coder` plugin's, but `without` by key, then `fills`, as a host started with them lists them; `pluginViews` answers their own views, by `<flow>/<view>`. */
export function setUiFills(fills: readonly TestFill[] = [], without: readonly string[] = [], pluginViews: Readonly<Record<string, unknown>> = {}): void {
  views = pluginViews;
  generation += 1;
  const at = (fill: TestFill) => `${ADDRESS}${generation}/${fill.slot}/${fill.key}`;
  components = new Map(fills.map((fill) => [at(fill), fill.component]));
  listed = [
    ...builtIn(without),
    ...fills.map((fill) => ({
      slot: fill.slot === "renderers" ? "item-renderers.renderers" : `workstation.${fill.slot}`,
      key: fill.key,
      ...(fill.title === undefined ? {} : { title: fill.title }),
      ...(fill.fields === undefined ? {} : { fields: { ...fill.fields } }),
      url: at(fill),
    })),
  ];
}

/** What the fills view answers for `slot` (`<kit>.<slot>`). */
export const listedFills = (slot: string): Listed[] => listed.filter((fill) => fill.slot === slot);

/** The module a listed address imports: a built-in's real fill module, or a test's component. */
export async function importTestFill(url: string): Promise<Record<string, unknown>> {
  const path = url.replace(/[?&]userId=[^&]*/, "");
  const builtInKey = path.startsWith(`${ADDRESS}built-in/`) ? path.slice(`${ADDRESS}built-in/`.length) : undefined;
  if (builtInKey === "coder") return (await import("../src/coder-fills/coders.ts")) as Record<string, unknown>;
  if (builtInKey !== undefined) return (await import(`../src/sidebar-fills/${builtInKey}.ts`)) as Record<string, unknown>;
  const component = components.get(path);
  if (component === undefined) throw new Error(`no test fill at ${url}`);
  return { default: component };
}
