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
    const onKey = (event: KeyboardEvent) => {
      const node = frame.current;
      // A focused control that goes away leaves the keyboard on the page's body: that is still this window's.
      const lost = document.activeElement === document.body;
      if (node === null || !(lost || node.contains(document.activeElement))) return;
      if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented) {
        event.preventDefault();
        close.current();
      } else if (event.key === "Tab") {
        // A disabled or hidden last stop would let Tab out.
        const stops = [...node.querySelectorAll<HTMLElement>(STOPS)].filter((el) => !el.hasAttribute("disabled") && el.checkVisibility?.() !== false);
        const edge = event.shiftKey ? stops[0] : stops.at(-1);
        if (lost || document.activeElement === edge || document.activeElement === node) {
          event.preventDefault();
          (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
        }
      }
    };
    // With the keyboard on the page's body, what is beneath would take Escape for its own and close too.
    const onLost = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || document.activeElement !== document.body) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      close.current();
    };
    window.addEventListener("keydown", onLost, true);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onLost, true);
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, []);
  return createPortal(
    <Screen {...look} ref={frame} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className={className ? `wsp-window ${className}` : "wsp-window"}>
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
