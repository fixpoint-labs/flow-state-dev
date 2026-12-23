/** The parts every plugin of this set draws the same way. Styles in `shared.css`. */
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { PluginIcon } from "./icon";
import "./shared.css";

/** A button. `primary` once per screen. */
export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { look?: "primary" | "quiet" | "danger" }>(function Button({ look, ...rest }, ref) {
  return <button ref={ref} type="button" data-look={look} {...rest} className={`bk-btn ${rest.className ?? ""}`} />;
});

/** The sidebar row's words: the icon, the plugin's name and one live line. */
export function Launch({ name, line }: { name: string; line: string }) {
  return (
    <span className="bk-launch">
      <PluginIcon size={34} style={{ marginLeft: 1 }} />
      <span className="bk-launch-words">
        <span className="bk-launch-name">{name}</span>
        <span className="bk-launch-line">{line}</span>
      </span>
    </span>
  );
}

/** The first screen: what this is in one line, and one thing to do. */
export function Welcome({ title, children, body, actions }: { title: string; children: ReactNode; body?: ReactNode; actions: ReactNode }) {
  return (
    <div className="bk-welcome">
      <PluginIcon size={64} />
      <h2>{title}</h2>
      <p>{children}</p>
      {body === undefined ? null : <div className="bk-welcome-body">{body}</div>}
      <div className="bk-welcome-actions">{actions}</div>
    </div>
  );
}

/** Shown until the first read lands. */
export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="bk-loading">
      <i style={{ width: "42%" }} />
      <i style={{ width: "88%" }} />
      <i style={{ width: "71%" }} />
    </div>
  );
}

/** Something failed: what, and a way on. */
export function Problem({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="bk-note" data-tone="problem">
      <span>{children}</span>
      {onRetry === undefined ? null : <Button onClick={onRetry}>Try again</Button>}
    </div>
  );
}

/** Words for a screen reader when something changes by itself. */
export function Announce({ children }: { children: string }) {
  return (
    <div role="status" aria-live="polite" className="bk-hidden">
      {children}
    </div>
  );
}
