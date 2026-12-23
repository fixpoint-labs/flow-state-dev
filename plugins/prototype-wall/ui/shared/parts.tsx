/** The parts every plugin of this set draws the same way. Styles in `shared.css`. */
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PluginIcon } from "./icon";
import "./shared.css";

/** A button. `primary` once per screen. */
export function Button({ look, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: "primary" | "quiet" | "danger" }) {
  return <button type="button" data-look={look} {...rest} className={`pw-btn ${rest.className ?? ""}`} />;
}

/** The sidebar row's words: the icon, the plugin's name and one live line. */
export function Launch({ name, line }: { name: string; line: string }) {
  return (
    <span className="pw-launch">
      <PluginIcon size={34} style={{ marginLeft: 1 }} />
      <span className="pw-launch-words">
        <span className="pw-launch-name">{name}</span>
        <span className="pw-launch-line">{line}</span>
      </span>
    </span>
  );
}

/** Shown until the first read lands. */
export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="pw-loading">
      <i style={{ width: "42%" }} />
      <i style={{ width: "88%" }} />
      <i style={{ width: "71%" }} />
    </div>
  );
}

/** Says by how much a text is too long, while it is typed. Nothing is cut. */
export const TooLong = ({ what, text, most }: { what?: string; text: string; most: number }) =>
  text.trim().length > most ? (
    <small role="status" className="pw-long">
      {what === undefined ? "" : `${what}: `}
      {text.trim().length.toLocaleString("en")} characters. There is space for {most.toLocaleString("en")}.
    </small>
  ) : null;

/** Something failed: what, and a way on. */
export function Problem({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="pw-note" data-tone="problem">
      <span>{children}</span>
      {onRetry === undefined ? null : <Button onClick={onRetry}>Try again</Button>}
    </div>
  );
}

/** Words for a screen reader when something changes by itself. */
export function Announce({ children }: { children: string }) {
  return (
    <div role="status" aria-live="polite" className="pw-hidden">
      {children}
    </div>
  );
}

/**
 * `children` over the whole window, for a view the sheet is too small for. A dialog of the plugin's
 * own: Esc closes it and leaves the sheet open, since Teammates' sheet lets a dialog over it keep its Esc.
 */
export function FullWindow({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const frame = useRef<HTMLElement>(null);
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
        const stops = [...node.querySelectorAll<HTMLElement>("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")].filter((el) => !el.hasAttribute("disabled") && el.checkVisibility?.() !== false); // A hidden last stop would let Tab out.
        const edge = event.shiftKey ? stops[0] : stops.at(-1);
        if (lost || document.activeElement === edge || document.activeElement === node) {
          event.preventDefault();
          (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
        }
      }
    };
    // With the keyboard on the page's body, the sheet beneath would take Escape for its own and close too.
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
    <section ref={frame} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="pw-root pw-window" style={{ gap: 0 }}>
      <header className="pw-window-bar">
        <PluginIcon size={24} />
        <h2>{title}</h2>
        <Button onClick={onClose}>Close</Button>
      </header>
      <div className="pw-window-body">{children}</div>
    </section>,
    document.body,
  );
}
