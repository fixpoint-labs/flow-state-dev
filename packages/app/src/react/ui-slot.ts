/**
 * A UI slot in the page. {@link useUiSlot} reads one slot's fills through the
 * view, then starts every fill's import at once, so one slow fill holds none
 * of the others; {@link UiSlot} draws each inside its own error boundary,
 * where a fill that throws, didn't build or didn't load shows its error and
 * the rest of the page carries on. {@link UiRenderers} turns the renderers
 * slot into the `RendererRegistry` `FlowProvider` takes.
 *
 * A fill's module default-exports its component. The host libraries go on the
 * page's table before the first import (`host-libraries.ts`).
 */
import { Component, createElement, Fragment, useEffect, useMemo, useState, type ComponentType, type ErrorInfo, type ReactNode } from "react";
import { viewRef, type ViewRef } from "@flow-state-dev/client";
import { errorText } from "@flow-state-dev/core/helpers";
import { FlowProvider, useFlowContext, useView, type BlockComponentType, type RendererRegistry } from "@flow-state-dev/react";
import { mergeRenderers, RenderersProvider } from "@flow-state-dev/react/internal";
import { ITEM_RENDERERS_KIT, ITEM_RENDERERS_SLOT, UI_FILLS_FLOW, UI_FILLS_VIEW, type ListedUiFill } from "../ui/contract";
import { hostLibraryTable } from "./host-libraries";
import { importFill } from "./load-fill";

const FILLS: ViewRef = viewRef(UI_FILLS_FLOW, UI_FILLS_VIEW);

/** One fill as the page has it: still loading, drawn by `component`, or why it can't draw. */
export type UiSlotFill = { readonly key: string; readonly title?: string } & (
  | { readonly state: "loading" }
  | { readonly state: "ready"; readonly component: ComponentType<any> }
  | { readonly state: "error"; readonly error: string }
);

type Loaded = { readonly component: ComponentType<any> } | { readonly error: string };
const modules = new Map<string, Promise<Loaded>>();

/** Import the fill at `url` once. Never rejects. */
function load(url: string): Promise<Loaded> {
  let loading = modules.get(url);
  if (loading === undefined) {
    hostLibraryTable();
    loading = importFill(url).then(
      (module) => (typeof module.default === "function" || isComponentObject(module.default) ? { component: module.default as ComponentType<any> } : { error: "The fill's module doesn't default-export a component." }),
      (error: unknown) => ({ error: errorText(error) }),
    );
    modules.set(url, loading);
  }
  return loading;
}

/** A `memo` or `forwardRef` component, which is an object. */
const isComponentObject = (value: unknown) => typeof value === "object" && value !== null && "$$typeof" in value;

/**
 * The fills of `kit`'s slot `slot`, in the slot's order: each one loading,
 * ready, or why not. Every import starts once the view answers.
 */
export function useUiSlot(kit: string, slot: string): { readonly settled: boolean; readonly fills: readonly UiSlotFill[] } {
  const read = useView(FILLS, { slot: `${kit}.${slot}` } as never);
  const listed = read.value as readonly ListedUiFill[] | undefined;
  const urls = (listed ?? []).flatMap((fill) => ("url" in fill ? [fill.url] : []));
  const [loaded, setLoaded] = useState<Readonly<Record<string, Loaded>>>({});
  const urlsKey = urls.join(" ");
  useEffect(() => {
    let current = true;
    for (const url of urls) {
      void load(url).then((result) => {
        if (current) setLoaded((before) => (before[url] === result ? before : { ...before, [url]: result }));
      });
    }
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- imports again only when the listed addresses change.
  }, [urlsKey]);
  const fills = useMemo<readonly UiSlotFill[]>(
    () =>
      (listed ?? []).map((fill) => {
        const named = { key: fill.key, ...(fill.title !== undefined ? { title: fill.title } : {}) };
        if ("error" in fill) return { ...named, state: "error", error: fill.error };
        const result = loaded[fill.url];
        if (result === undefined) return { ...named, state: "loading" };
        return "error" in result ? { ...named, state: "error", error: result.error } : { ...named, state: "ready", component: result.component };
      }),
    [listed, loaded],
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
    Fragment,
    null,
    fills.map((fill) => {
      const label = fill.title ?? fill.key;
      if (fill.state === "loading") return createElement(Fragment, { key: fill.key }, placeholder);
      if (fill.state === "error") return createElement(FillError, { key: fill.key, label, where, verb: "didn't load", message: fill.error });
      return createElement(FillBoundary, { key: fill.key, label, where }, createElement(fill.component, props));
    }),
  );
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

/** Catches a fill's throw at render, and draws it in the fill's place. */
class FillBoundary extends Component<{ label: string; where: string; children?: ReactNode }, { error: Error | undefined }> {
  override state = { error: undefined as Error | undefined };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`${this.props.label}, in ${this.props.where}, stopped`, error, info.componentStack);
  }
  override render() {
    const { error } = this.state;
    if (error === undefined) return this.props.children;
    return createElement(FillError, { label: this.props.label, where: this.props.where, verb: "stopped", message: error.message });
  }
}

/** The item types a renderer fill may be keyed by on its own; the rest take `<map>:<name>`. */
const CLASS_KEYS = new Set(["message", "reasoning", "block_trace", "tool_output", "status", "source", "error", "suspension", "stopped"]);
const MAP_KEYS = new Set(["data", "container", "component"]);

/** Each renderer component wrapped in its boundary once, so the registry keeps its identity across renders. */
const wrapped = new WeakMap<ComponentType<any>, BlockComponentType>();
function boundaryFor(component: ComponentType<any>, label: string): BlockComponentType {
  let found = wrapped.get(component);
  if (found === undefined) {
    const where = `${ITEM_RENDERERS_KIT}.${ITEM_RENDERERS_SLOT}`;
    found = (props: Record<string, unknown>) => createElement(FillBoundary, { label, where }, createElement(component, props));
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
  return createElement(underProvider ? RenderersProvider : FlowProvider, { renderers: registry, children });
}
