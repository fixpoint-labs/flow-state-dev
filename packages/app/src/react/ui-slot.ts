/**
 * A UI slot in the page. {@link useUiSlot} reads one slot's fills through the
 * view, then starts every fill's import at once, so one slow fill holds none
 * of the others; {@link UiSlot} draws each inside its own error boundary
 * ({@link UiFill}, for a page that lays them out itself),
 * where a fill that throws, didn't build or didn't load shows its error and
 * the rest of the page carries on. {@link UiRenderers} turns the renderers
 * slot into the `RendererRegistry` `FlowProvider` takes.
 *
 * A fill's module default-exports its component. The host libraries go on the
 * page's table before the first import (`host-libraries.ts`).
 */
import { Component, createContext, createElement, Fragment, useContext, useEffect, useMemo, useRef, useState, type ComponentType, type ErrorInfo, type ReactNode } from "react";
import { viewRef, type ViewRef } from "@flow-state-dev/client";
import { errorText } from "@flow-state-dev/core/helpers";
import { FlowProvider, useFlowContext, useView, type BlockComponentType, type RendererRegistry } from "@flow-state-dev/react";
import { CLASS_KEYS, MAP_KEYS, mergeRenderers, RenderersProvider } from "@flow-state-dev/react/internal";
import { ITEM_RENDERERS_KIT, ITEM_RENDERERS_SLOT, UI_FILLS_FLOW, UI_FILLS_VIEW, type ListedUiFill } from "../ui/contract";
import { hostLibraryTable } from "./host-libraries";
import { importFill, loadFillStylesheet } from "./load-fill";
import { Suspense } from "react";
import { UiFillArea } from "./ui-fill-area";

const FILLS: ViewRef = viewRef(UI_FILLS_FLOW, UI_FILLS_VIEW);

/** One fill as the page has it: still loading, drawn by `component`, or why it can't draw. */
export type UiSlotFill = { readonly key: string; readonly title?: string; readonly fields?: Readonly<Record<string, string | number | boolean>> } & (
  | { readonly state: "loading" }
  | { readonly state: "ready"; readonly component: ComponentType<any> }
  | { readonly state: "error"; readonly error: string }
);

type Loaded = { readonly component: ComponentType<any> } | { readonly error: string };
const modules = new Map<string, Promise<Loaded>>();
/** What each of `modules` came to, so a slot drawn again has its fills at once rather than a moment later. */
const arrived = new Map<string, Loaded>();

/** Import the fill at `url` once, with the stylesheet at `css` when it has one. Never rejects. */
function load(url: string, css: string | undefined): Promise<Loaded> {
  let loading = modules.get(url);
  if (loading === undefined) {
    hostLibraryTable();
    loading = Promise.all([importFill(url), css === undefined ? undefined : loadFillStylesheet(css)]).then(
      ([module]) => (typeof module.default === "function" || isComponentObject(module.default) ? { component: module.default as ComponentType<any> } : { error: "The fill's module doesn't default-export a component." }),
      (error: unknown) => ({ error: errorText(error) }),
    );
    modules.set(url, loading);
    void loading.then((result) => {
      if (modules.get(url) === loading) arrived.set(url, result);
    });
  }
  return loading;
}

/** A `memo` or `forwardRef` component, which is an object. */
const isComponentObject = (value: unknown) => typeof value === "object" && value !== null && "$$typeof" in value;

/**
 * The address a fill is imported from, as the page's user. An import carries
 * no body, so the user the view read names in its body rides on the address,
 * for a host with no resolver of its own; a host that signs its callers in
 * reads the page's cookie instead, and this changes nothing for it.
 */
function addressFor(url: string, userId: string | undefined): string {
  return userId === undefined ? url : `${url}${url.includes("?") ? "&" : "?"}userId=${encodeURIComponent(userId)}`;
}

/**
 * The fills of `kit`'s slot `slot`, in the slot's order: each one loading,
 * ready, or why not. Every import starts once the view answers. An address
 * the view stops listing (its fill rebuilt) is forgotten.
 */
export function useUiSlot(kit: string, slot: string): { readonly settled: boolean; readonly fills: readonly UiSlotFill[] } {
  const read = useView(FILLS, { slot: `${kit}.${slot}` } as never);
  const { userId } = useFlowContext();
  const listed = read.value as readonly ListedUiFill[] | undefined;
  const sources = (listed ?? []).flatMap((fill) =>
    "url" in fill ? [{ url: addressFor(fill.url, userId), css: fill.css === undefined ? undefined : addressFor(fill.css, userId) }] : [],
  );
  const urls = sources.map((source) => source.url);
  const [loaded, setLoaded] = useState<Readonly<Record<string, Loaded>>>({});
  const owned = useRef<readonly string[]>([]);
  const urlsKey = urls.join(" ");
  useEffect(() => {
    let current = true;
    const now = new Set(urls);
    for (const url of owned.current) if (!now.has(url)) {
      modules.delete(url);
      arrived.delete(url);
    }
    owned.current = urls;
    setLoaded((before) => {
      const kept = Object.entries(before).filter(([url]) => now.has(url));
      return kept.length === Object.keys(before).length ? before : Object.fromEntries(kept);
    });
    for (const { url, css } of sources) {
      void load(url, css).then((result) => {
        if (current) setLoaded((before) => (before[url] === result ? before : { ...before, [url]: result }));
      });
    }
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- imports again only when the listed addresses change; a stylesheet shares its module's build hash.
  }, [urlsKey]);
  const fills = useMemo<readonly UiSlotFill[]>(
    () =>
      (listed ?? []).map((fill) => {
        const named = { key: fill.key, ...(fill.title !== undefined ? { title: fill.title } : {}), ...(fill.fields !== undefined ? { fields: fill.fields } : {}) };
        if ("error" in fill) return { ...named, state: "error", error: fill.error };
        const address = addressFor(fill.url, userId);
        const result = loaded[address] ?? arrived.get(address);
        if (result === undefined) return { ...named, state: "loading" };
        return "error" in result ? { ...named, state: "error", error: result.error } : { ...named, state: "ready", component: result.component };
      }),
    [listed, loaded, userId],
  );
  return { settled: listed !== undefined, fills };
}

/** Props for {@link UiSlot}. */
export interface UiSlotProps {
  /** The kit that declares the slot, by name. */
  readonly kit: string;
  /** The slot's name on that kit. */
  readonly slot: string;
  /** What every fill is drawn with. */
  readonly props?: Readonly<Record<string, unknown>>;
  /** Drawn in a fill's place until it loads. Default: nothing. */
  readonly placeholder?: ReactNode;
}

/** Every fill of `kit`'s slot `slot`, each in its own error boundary, drawn with `props`. */
export function UiSlot({ kit, slot, props, placeholder = null }: UiSlotProps): ReactNode {
  const { fills } = useUiSlot(kit, slot);
  const where = `${kit}.${slot}`;
  return createElement(
    UiFillArea,
    null,
    fills.map((fill) => createElement(UiFill, { key: fill.key, fill, where, props, placeholder })),
  );
}

/** Props for {@link UiFill}. */
export interface UiFillProps {
  /** One fill, as {@link useUiSlot} has it. */
  readonly fill: UiSlotFill;
  /** Its slot, `<kit>.<slot>`, which its error names. */
  readonly where: string;
  /** What the fill is drawn with. */
  readonly props?: Readonly<Record<string, unknown>>;
  /** Drawn in its place until it loads, and while it waits for something of its own (React's `use`). Default: nothing. */
  readonly placeholder?: ReactNode;
}

/**
 * One fill of {@link useUiSlot}, in its own error boundary, for a page that
 * lays a slot's fills out itself: drawn with `props` once it loads, and its
 * error in its place when it throws, didn't build or didn't load.
 */
export function UiFill({ fill, where, props, placeholder = null }: UiFillProps): ReactNode {
  const label = fill.title ?? fill.key;
  if (fill.state === "loading") return createElement(Fragment, null, placeholder);
  if (fill.state === "error") return createElement(FillError, { label, where, verb: "didn't load", message: fill.error });
  return createElement(FillBoundary, { label, where, placeholder }, createElement(fill.component, props));
}

/** A fill's error, drawn in its place. */
function FillError({ label, where, verb, message }: { label: string; where: string; verb: string; message: string }): ReactNode {
  return createElement(
    "div",
    { role: "alert", "data-ui-fill-error": label },
    createElement("p", null, `${label}, in ${where}, ${verb}.`),
    createElement("pre", { style: { whiteSpace: "pre-wrap" } }, message),
  );
}

/**
 * Catches a fill's throw while it is on the page, and draws it in the fill's place; one it throws
 * as it goes away is {@link UiFillArea}'s. A fill that waits (React's `use`) holds only its own place.
 */
class FillBoundary extends Component<{ label: string; where: string; placeholder?: ReactNode; children?: ReactNode }, { threw?: { readonly error: unknown } }> {
  override state: { threw?: { readonly error: unknown } } = {};
  static getDerivedStateFromError(error: unknown) {
    // Kept in a box: a fill can throw `undefined`.
    return { threw: { error } };
  }
  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(`${this.props.label}, in ${this.props.where}, stopped`, error, info.componentStack);
  }
  override render() {
    const { threw } = this.state;
    if (threw === undefined) return createElement(Suspense, { fallback: this.props.placeholder ?? null }, this.props.children);
    return createElement(FillError, { label: this.props.label, where: this.props.where, verb: "stopped", message: errorText(threw.error) });
  }
}

const RendererProps = createContext<Readonly<Record<string, unknown>>>({});
/**
 * What every renderer fill under it is drawn with beside its item, such as the
 * page's own ways to open something. It goes anywhere under {@link UiRenderers},
 * where the page has those to give; the item's own props win over a same name.
 * Pass a stable `value`. The app's own renderers don't get it.
 */
export const RendererPropsProvider = RendererProps.Provider;

/** Each renderer component wrapped in its boundary once, so the registry keeps its identity across renders. */
const wrapped = new WeakMap<ComponentType<any>, BlockComponentType>();
function boundaryFor(component: ComponentType<any>, label: string): BlockComponentType {
  let found = wrapped.get(component);
  if (found === undefined) {
    const where = `${ITEM_RENDERERS_KIT}.${ITEM_RENDERERS_SLOT}`;
    found = function RendererFill(props: Record<string, unknown>) {
      return createElement(FillBoundary, { label, where }, createElement(component, { ...useContext(RendererProps), ...props }));
    };
    wrapped.set(component, found);
  }
  return found;
}

/** Props for {@link UiRenderers}. */
export interface UiRenderersProps {
  /** The app's own renderers, over the slot's: the app keeps the last word. */
  readonly renderers?: RendererRegistry;
  readonly children?: ReactNode;
}

/**
 * The renderers slot (`itemRenderers`) as the registry the items under it
 * draw with, the app's own `renderers` over it. Until a renderer fill loads,
 * the built-in fallback draws its items. Under the app's `FlowProvider` it sets
 * only the renderers, so everything under it shares that provider's clients.
 * It is a {@link UiFillArea} too, since a card can go away with any item.
 */
export function UiRenderers({ renderers, children }: UiRenderersProps): ReactNode {
  const { fills } = useUiSlot(ITEM_RENDERERS_KIT, ITEM_RENDERERS_SLOT);
  const { registry, problems } = useMemo(() => {
    const fromSlot: RendererRegistry = {};
    const problems: string[] = [];
    for (const fill of fills) {
      if (fill.state === "error") problems.push(`renderer "${fill.key}" didn't load: ${fill.error}`);
      if (fill.state !== "ready") continue;
      const component = boundaryFor(fill.component, fill.title ?? fill.key);
      const colon = fill.key.indexOf(":");
      const map = fill.key.slice(0, colon);
      if (colon === -1 && CLASS_KEYS.has(fill.key)) (fromSlot as Record<string, BlockComponentType>)[fill.key] = component;
      else if (colon > 0 && MAP_KEYS.has(map) && colon < fill.key.length - 1) {
        const keyed = (fromSlot as Record<string, Record<string, BlockComponentType>>);
        keyed[map] = { ...keyed[map], [fill.key.slice(colon + 1)]: component };
      } else problems.push(`renderer "${fill.key}" names no item type: key it by an item type, or by data:, container: or component: and a name.`);
    }
    return { registry: mergeRenderers(fromSlot, renderers), problems };
  }, [fills, renderers]);
  const problemsKey = problems.join("\n");
  useEffect(() => {
    for (const problem of problems) console.error(problem);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reported once per distinct set.
  }, [problemsKey]);
  // Under a provider, only the renderers change: the hooks below keep its clients. With none, a
  // provider of its own.
  const underProvider = useFlowContext().clients !== undefined;
  return createElement(underProvider ? RenderersProvider : FlowProvider, { renderers: registry, children: createElement(UiFillArea, null, children) });
}
