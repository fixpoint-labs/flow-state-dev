/**
 * The hover preview on a rail button: the rails show only icons, so hovering
 * or focusing one shows a card beside it with its name, a line on what it
 * holds, and a note such as the key that opens it. Both rails use it, the left
 * one previewing to the right and the right one to the left; so does a reply's
 * toolbar, previewing above, and a compact task card, to the left.
 */
import type { ReactElement, ReactNode } from "react";
import { Tooltip } from "radix-ui";

/**
 * Wraps one rail: moving from button to button shows the next preview at once,
 * not after the delay again. A preview has nothing to click, so it closes as
 * the pointer leaves its button, rather than staying while the pointer moves
 * down the rail toward the card.
 */
export function RailTips({ children }: { children: ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={300} disableHoverableContent>
      {children}
    </Tooltip.Provider>
  );
}

/** One rail button's preview, inside {@link RailTips}. The button keeps its own accessible name. */
export function RailTip({ label, hint, note, side, children }: {
  /** The button's name, the preview's title. */
  label: ReactNode;
  /** What it holds, under the name. */
  hint?: string | null;
  /** A last quiet line: the key that opens it, or what a click does. */
  note?: string;
  /** Which side of the button the preview opens on: away from the window's edge. */
  side: "left" | "right" | "top";
  /** The rail button itself. */
  children: ReactElement;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side={side}
          sideOffset={8}
          className="z-50 w-max max-w-64 rounded-md border border-border-strong bg-popover px-3 py-2 text-popover-foreground shadow-lg"
        >
          <p className="text-sm font-medium">{label}</p>
          {hint ? <p className="line-clamp-4 text-xs wrap-anywhere text-text-2">{hint}</p> : null}
          {note ? <p className="mt-1 text-xs text-text-3">{note}</p> : null}
          <Tooltip.Arrow className="fill-popover" />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
