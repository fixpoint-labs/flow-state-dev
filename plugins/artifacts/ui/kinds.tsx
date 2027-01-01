/** Every kind of artifact and how each is drawn: the built-in ones, and those other plugins add through the `artifacts.kinds` slot. */
import { Component, useEffect, useMemo, useState, type ComponentType, type ReactNode } from "react";
import { useFlowContext } from "@flow-state-dev/react";
import { Loading, useLive } from "@flow-state-dev/workstation/plugin-ui";
import { AppView } from "./app-view";
import { DesignView } from "./design-view";
import { DocumentView } from "./document-view";
import { DrawingView } from "./drawing-view";
import { BUILT_IN, type KindFacts } from "./rules";

/** What a kind's component is drawn with. */
export interface KindProps {
  readonly content: string;
  readonly title: string;
  readonly version: number;
  /** Say that something in it doesn't work, in one plain sentence. The user can then ask Maker for a fix. */
  readonly onProblem?: (problem: string) => void;
}
/** What the built-in ones also get. */
export interface BuiltInProps extends KindProps {
  /** Tells one running copy from another. */
  readonly id: string;
  /** Fill the space there is, rather than take what it needs. */
  readonly fill?: boolean;
  /** Ask Maker for a change to one part, called `part`. Not there when it can't be changed. */
  readonly onAsk?: (part: string) => void;
  /** A link to `address` on the web was pressed in it, which can't open there. "" when the address is no good. */
  readonly onLink?: (address: string) => void;
  /** Escape was pressed inside it, where the page can't hear it. */
  readonly onEscape?: () => void;
  /**
   * The artifact whose saved data an app starts with, and whether what it changes is kept. Only the
   * artifact's own page on its newest version keeps; anywhere else it is a copy to read. Not there for
   * a picture or a template: it starts with nothing and keeps nothing.
   */
  readonly keeps?: { readonly artifact: string; readonly write: boolean };
}

interface Kind extends KindFacts {
  readonly Drawn: ComponentType<BuiltInProps>;
}

export type Fill = { key: string; title?: string; fields?: { plural?: string; extension?: string; mime?: string; about?: string; kind?: string }; url?: string; css?: string; error?: string };
const DRAWN: Record<string, ComponentType<BuiltInProps>> = { document: DocumentView, app: AppView, design: DesignView, drawing: DrawingView };
const OWN: readonly Kind[] = BUILT_IN.map((kind) => ({ ...kind, Drawn: DRAWN[kind.id]! }));

/** All of them. The built-in ones are there from the start. */
export function useKinds(): readonly Kind[] {
  const { value } = useLive<readonly Fill[]>("app-ui", "fills", { slot: "artifacts.kinds" });
  return useMemo(
    () => [
      ...OWN,
      ...(value ?? []).map((fill): Kind => {
        const { key, title = key, fields } = fill;
        return { id: key, title, plural: fields?.plural ?? `${title}s`, extension: fields?.extension ?? "txt", mime: fields?.mime ?? "text/plain", about: fields?.about ?? "", Drawn: drawnBy(fill) };
      }),
    ],
    [value],
  );
}

/** One component for each address, so a drawn artifact isn't drawn afresh when the list is read again. */
const made = new Map<string, ComponentType<BuiltInProps>>();
function drawnBy(fill: Fill): ComponentType<BuiltInProps> {
  const at = fill.url ?? `error:${fill.key}`;
  let drawn = made.get(at);
  if (drawn === undefined) {
    drawn = (props) => <Added {...props} kind={fill} />;
    made.set(at, drawn);
  }
  return drawn;
}

const modules = new Map<string, Promise<ComponentType<never>>>();
/** The page doesn't hand plugins its own loader for a slot's components, so this is the short of it: one import, and its stylesheet. */
function load<Props>(fill: Fill, userId: string | undefined): Promise<ComponentType<Props>> {
  // An import carries no body, so the user rides on the address, as in the page's own.
  const address = (path: string) => {
    const url = new URL(path, document.baseURI);
    if (userId !== undefined) url.searchParams.set("userId", userId);
    return url.href;
  };
  let loading = modules.get(fill.url!);
  if (loading === undefined) {
    if (fill.css !== undefined) document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: address(fill.css) }));
    loading = import(/* @vite-ignore */ address(fill.url!)).then((module: { default: ComponentType<never> }) => module.default);
    loading.catch(() => modules.delete(fill.url!));
    modules.set(fill.url!, loading);
  }
  return loading as Promise<ComponentType<Props>>;
}

/** Another plugin's component, once it is here. */
export function useLoaded<Props>(fill: Fill): { component?: ComponentType<Props>; failed?: boolean } {
  const { userId } = useFlowContext();
  const [loaded, setLoaded] = useState<{ component?: ComponentType<Props>; failed?: boolean }>({ failed: fill.url === undefined });
  useEffect(() => {
    if (fill.url === undefined) return;
    let current = true;
    load<Props>(fill, userId).then(
      (component) => current && setLoaded({ component }),
      () => current && setLoaded({ failed: true }),
    );
    return () => {
      current = false;
    };
  }, [fill, userId]);
  return loaded;
}

function Added({ kind, content, title, version, onProblem }: BuiltInProps & { kind: Fill }) {
  const Drawn = useLoaded<KindProps>(kind);
  if (Drawn.failed) return <Source why="What draws this kind didn’t load, so here is its source." content={content} />;
  if (Drawn.component === undefined) return <Loading />;
  return (
    <Guard key={content} instead={<Source why="This couldn’t be drawn, so here is its source." content={content} />}>
      <Drawn.component content={content} title={title} version={version} onProblem={onProblem} />
    </Guard>
  );
}

/** Another plugin's component that breaks costs its own place, not the page. */
export class Guard extends Component<{ instead: ReactNode; children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  override render() {
    return this.state.broken ? this.props.instead : this.props.children;
  }
}

/** An artifact as it is written. */
function Source({ why, content }: { why: string; content: string }) {
  return (
    <div className="af-source">
      <p className="af-quiet">{why}</p>
      <pre tabIndex={0}>{content}</pre>
    </div>
  );
}

/** One version, drawn as its kind is. A kind whose plugin was removed shows its source. */
export function Drawn({ kinds, kind, ...props }: BuiltInProps & { kinds: readonly Kind[]; kind: string }) {
  const found = kinds.find((one) => one.id === kind);
  return found === undefined ? <Source why="The plugin that draws this kind isn’t installed, so here is its source." content={props.content} /> : <found.Drawn {...props} />;
}
