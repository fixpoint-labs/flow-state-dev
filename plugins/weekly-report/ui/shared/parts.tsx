/** The parts every plugin of this set draws the same way. Styles in `shared.css`. */
import { type ButtonHTMLAttributes, type ReactNode } from "react";
import { PluginIcon } from "./icon";
import "./shared.css";

/** A button. `primary` once per screen. */
export function Button({ look, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: "primary" | "quiet" | "danger" }) {
  return <button type="button" data-look={look} {...rest} className={`wk-btn ${rest.className ?? ""}`} />;
}

/** The sidebar row's words: the icon, the plugin's name and one live line. */
export function Launch({ name, line }: { name: string; line: string }) {
  return (
    <span className="wk-launch">
      <PluginIcon size={34} style={{ marginLeft: 1 }} />
      <span className="wk-launch-words">
        <span className="wk-launch-name">{name}</span>
        <span className="wk-launch-line">{line}</span>
      </span>
    </span>
  );
}

/** The first screen: what this is in one line, and one thing to do. */
export function Welcome({ title, children, body, actions }: { title: string; children: ReactNode; body?: ReactNode; actions: ReactNode }) {
  return (
    <div className="wk-welcome">
      <PluginIcon size={64} />
      <h2>{title}</h2>
      <p>{children}</p>
      {body === undefined ? null : <div className="wk-welcome-body">{body}</div>}
      <div className="wk-welcome-actions">{actions}</div>
    </div>
  );
}

/** Shown until the first read lands. */
export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="wk-loading">
      <i style={{ width: "42%" }} />
      <i style={{ width: "88%" }} />
      <i style={{ width: "71%" }} />
    </div>
  );
}

/** Something failed: what, and a way on. */
export function Problem({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="wk-note" data-tone="problem">
      <span>{children}</span>
      {onRetry === undefined ? null : <Button onClick={onRetry}>Try again</Button>}
    </div>
  );
}

/** Says the data on screen is a sample, and removes it in one press. */
export function SampleNote({ children, onRemove, busy }: { children: ReactNode; onRemove: () => void; busy?: boolean }) {
  return (
    <div className="wk-note" data-sample>
      <span>
        <strong>Sample.</strong> {children}
      </span>
      <Button onClick={onRemove} disabled={busy}>
        Remove sample
      </Button>
    </div>
  );
}

/** Words for a screen reader when something changes by itself. */
export function Announce({ children }: { children: string }) {
  return (
    <div role="status" aria-live="polite" className="wk-hidden">
      {children}
    </div>
  );
}
