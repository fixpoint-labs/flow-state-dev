/** The parts every plugin of this set draws the same way. Styles in `shared.css`. */
import { type ButtonHTMLAttributes, type ReactNode, useState } from "react";
import { PluginIcon } from "./icon";
import "./shared.css";

/** A button. `primary` once per screen. */
export function Button({ look, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: "primary" | "quiet" | "danger" }) {
  return <button type="button" data-look={look} {...rest} className={`it-btn ${rest.className ?? ""}`} />;
}

/** A button for something that can't be undone: the first press asks. */
export function Sure({ children, busy, onSure, className = "" }: { children: string; busy?: boolean; onSure: () => void; className?: string }) {
  const [asked, setAsked] = useState(false);
  if (!asked)
    return (
      <Button look="quiet" className={`it-start ${className}`} disabled={busy} onClick={() => setAsked(true)}>
        {children}
      </Button>
    );
  return (
    <div className={`it-actions ${className}`} role="group" aria-label={children}>
      <Button look="danger" disabled={busy} onClick={onSure}>
        {children} for good
      </Button>
      <Button autoFocus disabled={busy} onClick={() => setAsked(false)}>
        Keep it
      </Button>
    </div>
  );
}

/** The sidebar row's words: the icon, the plugin's name and one live line. */
export function Launch({ name, line }: { name: string; line: string }) {
  return (
    <span className="it-launch">
      <PluginIcon size={34} style={{ marginLeft: 1 }} />
      <span className="it-launch-words">
        <span className="it-launch-name">{name}</span>
        <span className="it-launch-line">{line}</span>
      </span>
    </span>
  );
}

/** The first screen: what this is in one line, and one thing to do. */
export function Welcome({ title, children, body, actions }: { title: string; children: ReactNode; body?: ReactNode; actions: ReactNode }) {
  return (
    <div className="it-welcome">
      <PluginIcon size={44} />
      <h2>{title}</h2>
      <p>{children}</p>
      {body === undefined ? null : <div className="it-welcome-body">{body}</div>}
      <div className="it-welcome-actions">{actions}</div>
    </div>
  );
}

/** Shown until the first read lands. */
export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="it-loading">
      <i style={{ width: "42%" }} />
      <i style={{ width: "88%" }} />
      <i style={{ width: "71%" }} />
    </div>
  );
}

/** Something failed: what, and a way on. */
export function Problem({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="it-note" data-tone="problem">
      <span>{children}</span>
      {onRetry === undefined ? null : <Button onClick={onRetry}>Try again</Button>}
    </div>
  );
}

/** Says the data on screen is a sample, and removes it in one press. */
export function SampleNote({ children, onRemove, busy }: { children: ReactNode; onRemove: () => void; busy?: boolean }) {
  return (
    <div className="it-note" data-sample>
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
    <div role="status" aria-live="polite" className="it-hidden">
      {children}
    </div>
  );
}
