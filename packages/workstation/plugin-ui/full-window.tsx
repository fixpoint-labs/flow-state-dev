/** A plugin's own dialog over the whole window, for a view its page or sheet is too small for. */
import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, Screen } from "./parts";

const STOPS = "button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])";

/**
 * `children` over the whole window until `onClose`. Escape closes it and nothing beneath. It is drawn
 * at the end of the page, outside the plugin's `Screen`, so pass the same `accent` and `className`.
 */
export function FullWindow({ title, icon, closeLabel = "Close", onClose, className, children, ...look }: { title: string; icon?: ReactNode; closeLabel?: string; onClose: () => void } & Pick<ComponentProps<typeof Screen>, "accent" | "className" | "children">) {
  const frame = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  // The listeners below live as long as the window, and must call what the last drawing gave.
  useEffect(() => {
    close.current = onClose;
  });
  // Takes focus while open, keeps Tab inside, and gives focus back after.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!frame.current!.contains(before)) frame.current!.focus();
    // A focused control that goes away leaves the keyboard on the page's body. The key then never passes through
    // the window's own handler, and what is beneath would take it, so the window on top takes it first.
    const onLost = (event: KeyboardEvent) => {
      if (document.activeElement !== document.body || [...document.querySelectorAll(".wsp-window")].at(-1) !== frame.current) return;
      if (take(event, frame.current!)) event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onLost, true);
    return () => {
      window.removeEventListener("keydown", onLost, true);
      before?.focus?.();
    };
  }, []);
  /** Escape closes, and Tab comes round at either end. True for a key that is this window's alone. */
  const take = (event: KeyboardEvent, node: HTMLElement) => {
    if (event.isComposing || event.defaultPrevented) return false;
    if (event.key === "Escape") {
      event.preventDefault();
      close.current();
      return true;
    }
    if (event.key !== "Tab") return false;
    // A disabled or hidden last stop would let Tab out.
    const stops = [...node.querySelectorAll<HTMLElement>(STOPS)].filter((el) => !el.hasAttribute("disabled") && el.checkVisibility?.() !== false);
    const at = document.activeElement;
    if (at === document.body || at === node || at === (event.shiftKey ? stops[0] : stops.at(-1))) {
      event.preventDefault();
      (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
    }
    return true;
  };
  return createPortal(
    <Screen
      {...look}
      ref={frame}
      // A React handler, because the panel or sheet that drew this window hears its keys through React too.
      onKeyDown={(event) => {
        if (event.currentTarget.contains(event.target as Node) && take(event.nativeEvent, event.currentTarget)) event.stopPropagation();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabIndex={-1}
      className={className ? `wsp-window ${className}` : "wsp-window"}
    >
      <header className="wsp-window-bar">
        {icon}
        <h2>{title}</h2>
        <Button onClick={onClose}>{closeLabel}</Button>
      </header>
      <div className="wsp-window-body">{children}</div>
    </Screen>,
    document.body,
  );
}
