/** What a plugin works on with something beside it, such as a chat about it. Their styles are `plugin-ui.css`. */
import { useState, type ReactNode } from "react";
import { Button } from "./parts";

/** How the two sides of a {@link Split} stand, and what moves them. */
export interface SplitState {
  /** Whether the side is open, where there is room for both. */
  readonly open: boolean;
  /** Whether the side is the one on screen, where only one fits. */
  readonly over: boolean;
  /** Bring the side on screen, however wide the screen is. What the user chose for a wide one stays as they left it. */
  readonly showSide: () => void;
  /** Bring what it stands beside on screen, where only one fits. */
  readonly showMain: () => void;
  /** Open or close the side, where there is room for both. The browser remembers it. */
  readonly toggle: () => void;
}

/** `name` is what the browser keeps the user's choice under. `startOver`: where only one fits, begin with the side, until the user picks. */
export function useSplit(name: string, { startOver = false }: { startOver?: boolean } = {}): SplitState {
  const key = `workstation.split.${name}`;
  const [open, setOpen] = useState(() => read(key) !== "closed");
  const [picked, setPicked] = useState<boolean>();
  return {
    open,
    over: picked ?? startOver,
    showSide: () => {
      setOpen(true);
      setPicked(true);
    },
    showMain: () => setPicked(false),
    toggle: () => {
      setOpen(!open);
      write(key, open ? "closed" : "open");
    },
  };
}
function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage is off or full: the choice holds while the screen is open.
  }
}

/**
 * `children`, and `side` to the right of it. From 900px wide both are on screen; narrower, one at a
 * time. Put it straight into the plugin's `Screen`, which it then fills to the edges, and
 * a {@link SplitToggle} in the header of `children`.
 */
export function Split({ split, label, title, back, side, children }: {
  split: SplitState;
  /** What the side is, for a screen reader. */
  label: string;
  /** Stands at the top of the side: its name, or tabs. */
  title: ReactNode;
  /** What `children` is, on the button that goes back to it. */
  back: string;
  side: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="wsp-split">
      <div className="wsp-split-both" data-side={split.open ? "open" : "closed"} data-over={split.over || undefined}>
        <div className="wsp-split-main">{children}</div>
        <aside className="wsp-split-side" aria-label={label}>
          <header>
            <Button look="quiet" className="wsp-if-narrow" onClick={split.showMain}>
              ‹ {back}
            </Button>
            {title}
          </header>
          {side}
        </aside>
      </div>
    </div>
  );
}

/** Shows and hides the side of a {@link Split}. `children` names it, on the button where only one fits. Use it inside the `Split`. */
export function SplitToggle({ split, children }: { split: SplitState; children: string }) {
  const says = split.open ? `Hide ${children}` : `Show ${children}`;
  return (
    <>
      <Button className="wsp-if-wide" aria-pressed={split.open} aria-label={says} title={says} onClick={split.toggle}>
        <svg viewBox="0 0 16 16" width="16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
          <rect x="1.7" y="2.7" width="12.6" height="10.6" rx="2" />
          <path d="M10 2.7v10.6" />
        </svg>
      </Button>
      <Button className="wsp-if-narrow" onClick={split.showSide}>
        {children}
      </Button>
    </>
  );
}
