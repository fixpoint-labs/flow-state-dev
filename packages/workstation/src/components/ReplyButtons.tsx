/**
 * The buttons plugins put in a teammate's reply's toolbar, beside its Copy: the `replyButtons` slot
 * (`kit.mts`), each fill drawn once per reply with `WorkstationReplyButtonProps`.
 *
 * One fill is drawn as many times as there are replies, so unlike the other slots' fills one that
 * doesn't load, or throws while drawing, draws nothing: an error in its place would repeat down the
 * conversation. The console has it once.
 */
import { Component, createContext, Suspense, useContext, useEffect, useMemo, type ComponentProps, type ComponentType, type ReactNode } from "react";
import type { RootOptions } from "react-dom/client";
import { errorText } from "@flow-state-dev/core/helpers";
import { useUiSlot, type UiSlotFill } from "@flow-state-dev/app/react";
import { WORKSTATION_KIT } from "../lib/plugin-fills";
import { useFillLinks } from "./fill-links";
import type { WorkstationReplyButtonProps } from "./fill-props";
import { RailTip } from "./RailTip";
import { TabIcon } from "./TabIcon";

/**
 * One button of a reply's toolbar, Copy's included: its icon, with its words in a tip and as its name.
 * Where nothing hovers there is no tip, so the words stand beside the icon.
 */
export function ToolbarButton({ icon, words, ...button }: { icon: ReactNode; words: ReactNode } & Omit<ComponentProps<"button">, "children">) {
  return (
    <RailTip side="top" label={words}>
      <button
        type="button"
        {...button}
        className="inline-flex h-7 min-w-7 items-center justify-center gap-1.5 rounded-md px-1.5 text-xs text-text-3 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-text-3"
      >
        {icon}
        <span className="sr-only pointer-coarse:not-sr-only">{words}</span>
      </button>
    </RailTip>
  );
}

/** The fill a {@link ReplyButton} is drawn by, whose icon it takes. */
const DrawnFill = createContext<UiSlotFill | undefined>(undefined);

/** The button a plugin draws: its words and its click, under its fill's icon. */
function ReplyButton({ onClick, disabled, children }: ComponentProps<WorkstationReplyButtonProps["ReplyButton"]>) {
  const fill = useContext(DrawnFill);
  const icon = typeof fill?.fields?.icon === "string" ? fill.fields.icon : undefined;
  return (
    <ToolbarButton
      onClick={onClick}
      disabled={disabled}
      // A letter stands in for an icon only where the words aren't drawn.
      icon={<span className={icon === undefined ? "pointer-coarse:hidden" : undefined}><TabIcon icon={icon} title={fill?.title ?? fill?.key ?? ""} /></span>}
      words={children}
    />
  );
}

/** Says on the console why a fill's button isn't drawn. */
const report = (fill: UiSlotFill, problem: string, ...rest: unknown[]) => console.error(`workstation: a plugin's reply button, "${fill.title ?? fill.key}", ${problem}`, ...rest);

/** The load errors reported, by fill and error: every conversation opened reads the slot again. A rebuild that fails the same way says nothing new. */
const unloaded = new Set<string>();
/** The fills that threw and were reported. A rebuilt fill is a new component, so it is reported again. */
const threw = new WeakSet<ComponentType<any>>();

/** Draws nothing in place of a fill that throws, and reports that fill the first time. Nor of one that waits (React's `use`), for as long as it does. */
class QuietBoundary extends Component<{ fill: UiSlotFill & { state: "ready" }; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: unknown) {
    const { fill } = this.props;
    if (threw.has(fill.component)) return;
    threw.add(fill.component);
    report(fill, `stopped: ${errorText(error)}`, error);
  }
  override render() {
    return this.state.failed ? null : <Suspense>{this.props.children}</Suspense>;
  }
}

/** The page root's `onCaughtError`: React's own report of a caught error, but for a reply button's, which is reported above, once. */
export const onCaughtError: NonNullable<RootOptions["onCaughtError"]> = (error, { errorBoundary, componentStack }) => {
  if (!(errorBoundary instanceof QuietBoundary)) console.error(error, componentStack);
};

/** What every reply of one conversation hands its buttons. */
type Shared = Omit<WorkstationReplyButtonProps, "replyId" | "text" | "ReplyButton">;
const Buttons = createContext<(Shared & { fills: readonly UiSlotFill[] }) | undefined>(undefined);

/** Reads the slot once for a conversation, so each of its replies draws the fills without a read of its own. */
export function ReplyButtonsProvider({ workerId, sessionId, children }: Pick<Shared, "workerId" | "sessionId"> & { children: ReactNode }) {
  const links = useFillLinks();
  const { fills } = useUiSlot(WORKSTATION_KIT, "replyButtons");
  useEffect(() => {
    for (const fill of fills) {
      if (fill.state !== "error" || unloaded.has(`${fill.key} ${fill.error}`)) continue;
      unloaded.add(`${fill.key} ${fill.error}`);
      report(fill, `didn't load: ${fill.error}`);
    }
  }, [fills]);
  const value = useMemo(() => ({ workerId, sessionId, ...links, fills }), [workerId, sessionId, links, fills]);
  return <Buttons.Provider value={value}>{children}</Buttons.Provider>;
}

/** The plugins' buttons on one reply, in install order; nothing outside a conversation. */
export function ReplyButtons({ replyId, text }: Pick<WorkstationReplyButtonProps, "replyId" | "text">) {
  const conversation = useContext(Buttons);
  if (conversation === undefined) return null;
  const { fills, ...shared } = conversation;
  return fills.map((fill) =>
    fill.state === "ready" ? (
      <QuietBoundary key={fill.key} fill={fill}>
        <DrawnFill.Provider value={fill}>
          <fill.component {...shared} replyId={replyId} text={text} ReplyButton={ReplyButton} />
        </DrawnFill.Provider>
      </QuietBoundary>
    ) : null,
  );
}
