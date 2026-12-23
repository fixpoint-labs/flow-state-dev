/** The parts every plugin of this set draws the same way. Styles in `shared.css`. */
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { PluginIcon } from "./icon";
import "./shared.css";

/** A button. `primary` once per screen. */
export function Button({ look, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: "primary" | "quiet" | "danger" }) {
  return <button type="button" data-look={look} {...rest} className={`eb-btn ${rest.className ?? ""}`} />;
}

/** The sidebar row's words: the icon, the plugin's name and one live line. */
export function Launch({ name, line }: { name: string; line: string }) {
  return (
    <span className="eb-launch">
      <PluginIcon size={34} style={{ marginLeft: 1 }} />
      <span className="eb-launch-words">
        <span className="eb-launch-name">{name}</span>
        <span className="eb-launch-line">{line}</span>
      </span>
    </span>
  );
}

/** Shown until the first read lands. */
export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="eb-loading">
      <i style={{ width: "42%" }} />
      <i style={{ width: "88%" }} />
      <i style={{ width: "71%" }} />
    </div>
  );
}

/** Something failed: what, and a way on. */
export function Problem({ children, onRetry, retry = "Try again" }: { children: ReactNode; onRetry?: () => void; retry?: string }) {
  return (
    <div role="alert" className="eb-note" data-tone="problem">
      <span>{children}</span>
      {onRetry === undefined ? null : <Button onClick={onRetry}>{retry}</Button>}
    </div>
  );
}
