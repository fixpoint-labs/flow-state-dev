/**
 * The conversation's header, drawn as a notch: a small pill centred on the
 * top edge of the conversation, over it, that the conversation scrolls under.
 * Closed, it says who you are talking to and what it is doing, on one line:
 * the sidebar's avatar in its {@link WorkingRing}, the name, a short status,
 * and how many coding harnesses can run here. A click (or a hover) opens it
 * to the rest: the whole status, the description, the settings line, the
 * harness list, and the teammate's actions (Edit, and ⋯ for one you hired). Pin / Unpin sits on the
 * notch's own row, so pinning a teammate to the rail is one click.
 * Escape or a click outside closes it. What would make a coding task fail
 * here stays on it, open or closed. What waits on you never shows here, open
 * or closed, and never turns it yellow: the conversation's cards, the
 * sidebar's chip and the task panel's dots say it.
 */
import { ChevronDownIcon, PinIcon, PinOffIcon } from "lucide-react";
import { MotionConfig, motion } from "motion/react";
import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from "react";
import type { AppContext } from "../../flows/lab-context.mts";
import { HARNESS_DOT, harnessState } from "../lib/harness";
import type { BotStatus, Look } from "../lib/looks";
import type { Status } from "../lib/status";
import { cn } from "../lib/utils";
import { Avatar } from "./Avatar";
import { ContextProblems, ContextStrip } from "./ContextStrip";
import { STALE_CLASS } from "@flow-state-dev/ui/components/connection-banner.tsx";
import type { HarnessReadinessChipRow } from "@flow-state-dev/ui/components/harness-readiness.tsx";
import { HarnessesPill } from "./HarnessesPill";

/**
 * The status follows the bot: blue while it works, green once done, a dashed ring while it waits on someone else,
 * quiet when idle.
 */
const PILL: Record<BotStatus, string> = {
  running: "text-brand",
  needs: "text-foreground",
  done: "text-success-text",
  queued: "text-text-2",
  idle: "text-text-2",
};
const DOT: Record<BotStatus, string> = { running: "bg-brand", needs: "bg-attention-foreground", done: "bg-success", queued: "border border-dashed border-current", idle: "bg-presence-idle" };

/** How long the pointer rests on the notch before it opens, and leaves it before it closes: a pass across it does neither. */
const HOVER_OPEN_MS = 180;
const HOVER_CLOSE_MS = 240;

/** Floating layers drawn outside the notch that still belong to it: a How to fix popover, the Edit dialog. A click in one keeps it open. */
const ITS_LAYERS = "[data-radix-popper-content-wrapper], [role='dialog']";

/**
 * Wraps any avatar in a ring that turns while the worker runs, so a custom
 * avatar moves as the bot does. Still otherwise; for a viewer who asks for
 * reduced motion, a still ring in the working colour (`styles.css`).
 */
function WorkingRing({ working, children }: { working: boolean; children: ReactNode }) {
  return (
    <span data-working-ring data-working={working ? "true" : "false"} className="relative inline-flex shrink-0 rounded-[8px]">
      {children}
    </span>
  );
}

export function ConversationNotch({
  name,
  look,
  state,
  status,
  failed,
  stale,
  description,
  context,
  harnesses,
  onRecheck,
  model,
  actions,
  pin,
  toggleRef,
  aside,
}: {
  name: string;
  look: Look;
  /** What the worker is doing, as its avatar and status show it. */
  state: BotStatus;
  status: Status;
  /** A failed coding task: the status keeps its tone though the bot is idle. */
  failed: boolean;
  /** The feed may be out of date: the status is drawn dimmed. */
  stale: boolean;
  description: string | null | undefined;
  context: AppContext | undefined;
  harnesses: HarnessReadinessChipRow[] | undefined;
  /** Reads the harnesses again; without it the notch shows no settings line or harness list. */
  onRecheck?: () => Promise<unknown>;
  model?: string;
  /** The teammate's actions, shown open. */
  actions: ReactNode;
  /** Pin / Unpin to the rail, on the notch's own row; none without it. */
  pin?: { readonly pinned: boolean; readonly onToggle: () => void };
  /** The button that opens and closes it. */
  toggleRef?: Ref<HTMLButtonElement>;
  /** Drawn at the header's right end, beside the notch: the notch keeps clear of it. */
  aside?: ReactNode;
}) {
  // Pinned by a click (it stays until Escape or a click outside); hover opens it only while the pointer is on it.
  const [open, setOpen] = useState<false | "hover" | "pinned">(false);
  const root = useRef<HTMLDivElement>(null);
  const harnessList = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const bodyId = useId();
  const expanded = open !== false;

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!expanded) return;
    const inside = (target: EventTarget | null) => target instanceof Element && (root.current?.contains(target) || target.closest(ITS_LAYERS) !== null);
    const onPointerDown = (event: PointerEvent) => {
      if (!inside(event.target)) setOpen(false);
    };
    // A How to fix popover or the Edit dialog closes on its own Escape; the notch closes on one from anywhere else.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !(event.target instanceof Element && event.target.closest(ITS_LAYERS))) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [expanded]);

  const hover = (enter: boolean) => {
    clearTimeout(timer.current);
    if (enter && open === false) timer.current = setTimeout(() => setOpen("hover"), HOVER_OPEN_MS);
    if (!enter && open === "hover") timer.current = setTimeout(() => setOpen(false), HOVER_CLOSE_MS);
  };

  const ready = harnesses?.filter((r) => r.ready).length;
  const entry = context?.harness === undefined ? undefined : harnesses?.find((r) => r.harness === context.harness);
  const harnessDot = harnesses === undefined ? "unknown" : entry !== undefined && harnessState(entry) === "not-ready" ? "not-ready" : ready === harnesses.length ? "ready" : "unknown";
  // What waits on you is a card in the conversation, never words here: the sidebar's chip and the task panel's dots say it waits.
  const line = status.needsYou ? "" : status.text;
  const hidden = line === "";

  return (
    <header className={cn("pointer-events-none absolute inset-x-0 top-2 z-20 flex justify-center", aside === undefined ? "px-4" : "pr-14 pl-3")}>
      {aside === undefined ? null : <div className="pointer-events-auto absolute top-0 right-3">{aside}</div>}
      <MotionConfig reducedMotion="user" transition={{ type: "spring", bounce: 0.18, duration: 0.38 }}>
        <motion.div
          layout
          ref={root}
          data-notch
          data-expanded={expanded}
          style={{ borderRadius: 22 }}
          onMouseEnter={() => hover(true)}
          onMouseLeave={() => hover(false)}
          // Working inside it keeps it open: a hover-opened notch would otherwise close under a How to fix popover.
          onPointerDownCapture={() => open === "hover" && setOpen("pinned")}
          className={cn(
            "pointer-events-auto flex max-w-full min-w-0 flex-col overflow-hidden border border-border bg-card/95 shadow-(--shadow-card) backdrop-blur",
            expanded && "w-[min(36rem,100%)]",
          )}
        >
          <motion.div layout="position" className="relative flex min-w-0 items-center gap-2.5 py-1.5 pr-3 pl-1.5">
            {/* The whole row opens it: the button lies over it, so the name stays a heading and the status stays text. */}
            <button
              ref={toggleRef}
              type="button"
              aria-expanded={expanded}
              aria-controls={bodyId}
              aria-label={`Details for ${name}`}
              onClick={() => {
                clearTimeout(timer.current);
                setOpen((was) => (was === "pinned" ? false : "pinned"));
              }}
              className="absolute inset-0 z-10 rounded-[22px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            />
            <WorkingRing working={state === "running"}>
              <Avatar look={look} state={state} />
            </WorkingRing>
            <h1 className="max-w-48 shrink-0 truncate text-sm leading-5 font-semibold">{name}</h1>
            {/* Drawn while empty too (before the first read), hidden: what reads the line finds it from the start. */}
            <span
              hidden={hidden}
              // A failed coding task keeps its red, as the sidebar's line does: the one status drawn as a pill inside the notch.
              className={cn("inline-flex min-w-0 shrink items-center gap-1.5 text-xs font-medium", failed ? cn("rounded-full bg-(--redbg) px-1.5", status.tone) : PILL[state], stale && STALE_CLASS)}
              data-header-status
              data-state={state}
              title={line}
            >
              <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", failed ? "bg-current" : DOT[state])} />
              <span className={cn("truncate", !expanded && "max-w-56")}>{line}</span>
            </span>
            {onRecheck === undefined ? null : (
              <span
                data-testid="context-harnesses"
                title={harnesses === undefined ? "Checking harnesses…" : `${ready} of ${harnesses.length} harnesses can run here`}
                className="ml-auto inline-flex shrink-0 items-center gap-1 pl-1 font-mono text-xs text-text-3"
              >
                <span aria-hidden className={cn("size-1.5 rounded-full", HARNESS_DOT[harnessDot])} />
                <span aria-hidden>{harnesses === undefined ? "…" : `${ready}/${harnesses.length}`}</span>
                <span className="sr-only">{harnesses === undefined ? "Checking harnesses" : `${ready} of ${harnesses.length} harnesses can run here`}</span>
              </span>
            )}
            <ChevronDownIcon aria-hidden className={cn("size-3.5 shrink-0 text-text-3 transition-transform motion-reduce:transition-none", onRecheck === undefined && "ml-auto", expanded && "rotate-180")} />
            {pin === undefined ? null : (
              // Over the row's own button, so it pins rather than opening the notch.
              <button
                type="button"
                onClick={pin.onToggle}
                aria-pressed={pin.pinned}
                aria-label={pin.pinned ? "Unpin from the rail" : "Pin to the rail"}
                title={pin.pinned ? "Unpin from the rail" : "Pin to the rail"}
                className={cn(
                  "relative z-20 -my-1 grid size-7 shrink-0 place-items-center rounded-full hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring",
                  pin.pinned ? "text-foreground" : "text-text-3",
                )}
              >
                {pin.pinned ? <PinOffIcon aria-hidden className="size-3.5" /> : <PinIcon aria-hidden className="size-3.5" />}
              </button>
            )}
          </motion.div>
          <ContextProblems context={context} />
          {expanded ? (
            <motion.div
              id={bodyId}
              data-notch-body
              layout="position"
              className="flex min-w-0 flex-col gap-3 border-t border-border px-4 pt-3 pb-3"
            >
              {hidden ? null : (
                <p className={cn("text-sm", failed ? status.tone : "text-foreground", stale && STALE_CLASS)} data-notch-status>
                  {line}
                </p>
              )}
              {description ? <p className="text-sm text-text-2">{description}</p> : null}
              {onRecheck === undefined ? null : (
                <>
                  <ContextStrip
                    context={context}
                    harnesses={harnesses}
                    // Its harness's How to fix in the list below, which says what to do.
                    onSignIn={() => harnessList.current?.querySelector<HTMLElement>(`[data-harness="${context?.harness}"] button`)?.focus()}
                    model={model}
                    harness={context?.coding.on === false ? undefined : context?.harness}
                  />
                  <div ref={harnessList} className="-mx-2">
                    <HarnessesPill rows={harnesses} recheck={onRecheck} />
                  </div>
                </>
              )}
              <div className="-mr-1 flex items-center justify-end gap-1">{actions}</div>
            </motion.div>
          ) : null}
        </motion.div>
      </MotionConfig>
    </header>
  );
}
