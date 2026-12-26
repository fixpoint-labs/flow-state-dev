/** The parts every plugin of this set draws the same way. Styles in `shared.css`. */
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { PluginIcon } from "./icon";
import "./shared.css";

/** A button. `primary` once per screen. */
export function Button({ look, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: "primary" | "quiet" | "danger" }) {
  return <button type="button" data-look={look} {...rest} className={`gd-btn ${rest.className ?? ""}`} />;
}

/** The first screen: what this is in one line, and one thing to do. */
export function Welcome({ title, children, body, actions }: { title: string; children: ReactNode; body?: ReactNode; actions: ReactNode }) {
  return (
    <div className="gd-welcome">
      <PluginIcon size={64} />
      <h2>{title}</h2>
      <p>{children}</p>
      {body === undefined ? null : <div className="gd-welcome-body">{body}</div>}
      <div className="gd-welcome-actions">{actions}</div>
    </div>
  );
}

/** Shown until the first read lands. */
export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="gd-loading">
      <i style={{ width: "42%" }} />
      <i style={{ width: "88%" }} />
      <i style={{ width: "71%" }} />
    </div>
  );
}

/** Something failed: what, and a way on. */
export function Problem({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="gd-note" data-tone="problem">
      <span>{children}</span>
      {onRetry === undefined ? null : <Button onClick={onRetry}>Try again</Button>}
    </div>
  );
}

/** Words for a screen reader when something changes by itself. */
export function Announce({ children }: { children: string }) {
  return (
    <div role="status" aria-live="polite" className="gd-hidden">
      {children}
    </div>
  );
}
