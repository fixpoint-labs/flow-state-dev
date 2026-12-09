/**
 * Kits' screens in the page: {@link KitScreensProvider} reads which kits the server built screens
 * for (the admin flow's `kits` view), loads each one's module and stylesheet once, and hands the
 * page their panel tabs and pages through {@link useKitScreens}. {@link KitScreen} draws one inside
 * an error boundary: a screen that throws, or a module that doesn't load, shows a box saying which
 * kit and why in its place, and the rest of the page carries on.
 *
 * With no admin flow (the page served by `fsdev dev`, not from an app folder) there are no kits'
 * screens, and no Settings or Kits screens either: `available` is `false`.
 */
import { Component, createContext, createElement, useContext, useEffect, useMemo, useState, type ComponentType, type ErrorInfo, type ReactNode } from "react";
import { useView } from "@flow-state-dev/react";
import { errorText } from "@flow-state-dev/core/helpers";
import type { KitScreens } from "../../../sdk/ui";
import { useAppClient } from "../../app";
import { adminKitsView } from "../../../server/admin-ref.ts";
import { installKitRuntime } from "./runtime";

/** One kit screen, loaded: a panel tab or a page. `key` is unique in the page. */
export interface LoadedKitScreen {
  readonly key: string;
  readonly kit: string;
  readonly id: string;
  readonly label: string;
  readonly component: ComponentType<any>;
}

/** What the page knows of kits' screens. */
export interface KitScreensState {
  /** Whether the admin flow answers: Teammates is running from an app folder. */
  readonly available: boolean;
  /** Whether the first read has answered or failed, so `available` is known. */
  readonly settled: boolean;
  readonly panelTabs: readonly LoadedKitScreen[];
  readonly pages: readonly LoadedKitScreen[];
  /** Kits whose screens didn't build or load, and why. */
  readonly failures: readonly { readonly kit: string; readonly error: string }[];
}

const NONE: KitScreensState = { available: false, settled: false, panelTabs: [], pages: [], failures: [] };
const Context = createContext<KitScreensState>(NONE);

/** Kits' screens, under {@link KitScreensProvider}; none outside it. */
export const useKitScreens = () => useContext(Context);

type Loaded = { readonly screens: KitScreens } | { readonly error: string };
const modules = new Map<string, Promise<Loaded>>();

/** Load the screens module at `url` once, and its stylesheet once. Never rejects. */
function load(url: string, css: string | null): Promise<Loaded> {
  let loading = modules.get(url);
  if (loading !== undefined) return loading;
  installKitRuntime();
  if (css !== null) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = new URL(css.replace(/^\//, ""), document.baseURI).href;
    document.head.append(link);
  }
  loading = import(/* @vite-ignore */ new URL(url.replace(/^\//, ""), document.baseURI).href).then(
    (module: { default?: KitScreens }) => (module.default?.kind === "teammates-screens" ? { screens: module.default } : { error: "components.tsx doesn't default-export defineScreens({ … })." }),
    (error: unknown) => ({ error: errorText(error) }),
  );
  modules.set(url, loading);
  return loading;
}

/** Reads and loads every kit's screens for everything under it. */
export function KitScreensProvider({ children }: { children?: ReactNode }) {
  const { client, pollIntervalMs } = useAppClient();
  const read = useView(adminKitsView, {}, { client, pollIntervalMs });
  const kits = read.value;
  const absent = kits === undefined && read.stale;
  const built = useMemo(() => (kits ?? []).flatMap((kit) => (kit.screens === null ? [] : [{ kit: kit.name, entry: kit.screens }])), [kits]);
  const [loaded, setLoaded] = useState<Readonly<Record<string, Loaded>>>({});
  const urls = built.map(({ entry }) => ("url" in entry ? entry.url : "")).join(" ");
  useEffect(() => {
    let current = true;
    for (const { kit, entry } of built) {
      if (!("url" in entry)) continue;
      void load(entry.url, entry.css).then((result) => {
        if (current) setLoaded((before) => (before[kit] === result ? before : { ...before, [kit]: result }));
      });
    }
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloads only when the built addresses change.
  }, [urls]);
  const state = useMemo<KitScreensState>(() => {
    if (kits === undefined) return absent ? { ...NONE, settled: true } : NONE;
    const panelTabs: LoadedKitScreen[] = [];
    const pages: LoadedKitScreen[] = [];
    const failures: { kit: string; error: string }[] = [];
    for (const { kit, entry } of built) {
      if ("error" in entry) {
        failures.push({ kit, error: entry.error });
        continue;
      }
      const result = loaded[kit];
      if (result === undefined) continue;
      if ("error" in result) {
        failures.push({ kit, error: result.error });
        continue;
      }
      for (const tab of result.screens.panelTabs ?? []) panelTabs.push({ key: `kit:${kit}/${tab.id}`, kit, id: tab.id, label: tab.label, component: tab.component });
      for (const page of result.screens.pages ?? []) pages.push({ key: `kit:${kit}/${page.id}`, kit, id: page.id, label: page.label, component: page.component });
    }
    return { available: true, settled: true, panelTabs, pages, failures };
  }, [kits, absent, built, loaded]);
  return createElement(Context.Provider, { value: state }, children);
}

/** One kit screen, drawn with `props`, its errors caught and shown in its place. */
export function KitScreen({ screen, props }: { screen: LoadedKitScreen; props: Record<string, unknown> }) {
  return (
    <KitBoundary key={screen.key} kit={screen.kit} label={screen.label}>
      {createElement(screen.component, props)}
    </KitBoundary>
  );
}

class KitBoundary extends Component<{ kit: string; label: string; children: ReactNode }, { error: Error | undefined }> {
  override state = { error: undefined as Error | undefined };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`kit "${this.props.kit}": ${this.props.label} stopped`, error, info.componentStack);
  }
  override render() {
    const { error } = this.state;
    if (error === undefined) return this.props.children;
    return (
      <div role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
        <p className="font-medium">
          {this.props.label}, from the {this.props.kit} kit, stopped.
        </p>
        <p className="mt-1 font-mono text-xs break-words">{error.message}</p>
        <button type="button" onClick={() => this.setState({ error: undefined })} className="mt-2 text-xs font-medium underline underline-offset-2">
          Try again
        </button>
      </div>
    );
  }
}
