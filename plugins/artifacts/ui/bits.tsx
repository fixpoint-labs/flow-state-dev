/** Small parts of the plugin's own: a kind's sign, a menu, times. */
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";

const SIGNS: Record<string, string> = {
  document: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6",
  app: "M4 5h16v14H4zM4 9h16M7 7h.01M10 7h.01",
  design: "M3 5h12v14H3zM18 8h3v11h-3zM3 9h12M6 13h5",
  drawing: "M4 20V4h16v16zM4 16l5-5 4 4 3-3 4 4M15.5 8.5h.01",
};
/** A kind's sign. The words beside it name the kind. */
export function Sign({ kind }: { kind: string }) {
  return (
    <span className="af-sign" data-kind={kind} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d={SIGNS[kind] ?? "M5 5h6v6H5zM13 5h6v6h-6zM5 13h6v6H5zM13 13h6v6h-6z"} />
      </svg>
    </span>
  );
}

const MINUTE = 60_000;
/** When something was saved, in the fewest words that place it. */
export function when(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / MINUTE);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  const date = new Date(at);
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}
/** The exact time, for a tooltip. */
export const exactly = (at: number): string => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Puts the keyboard on `find`'s element when it is nowhere in particular: on the page, or on the region around it that Workstation picks. It picks a frame or two after a page is drawn, so this waits longer. */
export const settleOn = (find: () => HTMLElement | null | undefined) =>
  setTimeout(() => {
    const node = find();
    if (node && document.activeElement !== node && document.activeElement?.contains(node)) node.focus({ preventScroll: true });
  }, 60);

/** While `on`, Escape does this and nothing beneath hears it. An open menu goes first. */
export function useEscape(on: boolean, run: () => void) {
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  useEffect(() => {
    if (!on) return;
    const onKey = (event: KeyboardEvent) => {
      const at = document.activeElement;
      if (event.key !== "Escape" || event.isComposing || document.querySelector(".af-menu [role=menu]") !== null) return;
      if (at !== document.body && at?.closest(".af-root") == null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      latest.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [on]);
}

export interface Choice {
  readonly label: string;
  /** What it gives, in a few words under the label. */
  readonly hint?: string;
  readonly run: () => void;
  readonly danger?: boolean;
}
/** A button that opens a short list of things to do. */
export function Menu({ label, choices, disabled }: { label: string; choices: readonly Choice[]; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // It hangs from the button's right edge, or its left where that would run off the screen's side.
  useLayoutEffect(() => {
    const edge = root.current!.closest(".af-root")?.getBoundingClientRect().left ?? 0;
    if (list.current !== null && list.current.getBoundingClientRect().left < edge) list.current.dataset.side = "left";
  }, [open]);
  const id = useId();
  const items = () => [...root.current!.querySelectorAll<HTMLElement>("[role=menuitem]")];
  const button = () => root.current!.querySelector<HTMLElement>("[aria-haspopup]")!;
  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const away = (event: Event) => {
      if (!root.current!.contains(event.target as Node)) setOpen(false);
    };
    // Before a window around it hears it: Escape closes the menu alone.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
      button().focus();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("focusin", away);
    window.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("focusin", away);
      window.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  return (
    <div ref={root} className="af-menu">
      <Button disabled={disabled} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        {label}
        <svg viewBox="0 0 10 6" width="9" aria-hidden="true">
          <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </Button>
      {open ? (
        <div
          ref={list}
          id={id}
          role="menu"
          aria-label={label}
          onKeyDown={(event) => {
            const all = items();
            const at = all.indexOf(document.activeElement as HTMLElement);
            const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key];
            if (to === undefined) return;
            event.preventDefault();
            all.at(to % all.length)?.focus();
          }}
        >
          {choices.map((choice) => (
            <button
              key={choice.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              data-danger={choice.danger || undefined}
              onClick={() => {
                setOpen(false);
                button().focus();
                choice.run();
              }}
            >
              {choice.label}
              {choice.hint === undefined ? null : <small>{choice.hint}</small>}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
