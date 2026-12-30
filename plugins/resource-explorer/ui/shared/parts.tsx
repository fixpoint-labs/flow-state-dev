/** The parts both screens draw the same way. Styles in `shared.css`. */
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { Closed } from "../api";
import { PluginIcon } from "./icon";
import "./shared.css";

/** A button. `primary` once per screen. */
export function Button({ look, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: "primary" | "quiet" | "danger" }) {
  return <button type="button" data-look={look} {...rest} className={`rx-btn ${rest.className ?? ""}`} />;
}

/** Shown until the first read lands. After a few seconds it says what it is doing and for how long. */
export function Loading({ label }: { label: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((now) => now + 1), 1_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div role="status" aria-label={label} className="rx-loading">
      <i style={{ width: "42%" }} />
      <i style={{ width: "88%" }} />
      <i style={{ width: "71%" }} />
      {seconds < 3 ? null : <p className="rx-quiet">{label}… <span aria-hidden="true">{seconds} seconds so far.</span></p>}
    </div>
  );
}

/** Something failed: what, and a way on. */
export function Problem({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="rx-note" data-tone="problem">
      <span>{children}</span>
      {onRetry === undefined ? null : <Button onClick={onRetry}>Try again</Button>}
    </div>
  );
}

/** Why there is nothing to show yet, and how to change that. `short` for the list. */
export function ClosedNote({ closed, short, onRetry }: { closed: Closed; short?: boolean; onRetry?: () => void }) {
  const title = closed === "off" ? "The DevTool is off" : "Workstation needs an update";
  const words = closed === "off" ? "Resource Explorer reads through the DevTool. In Settings, under Developer, turn on Show the DevTool, then restart. It works only on this computer, without a sign-in." : "This version of Workstation can’t list what it stores yet. Update it, then come back.";
  if (short) return <p className="rx-quiet">{title}.</p>;
  return (
    <div className="rx-welcome">
      <PluginIcon size={64} />
      <h2>{title}</h2>
      <p>{words}</p>
      {onRetry === undefined ? null : <Button look="primary" onClick={onRetry}>Look again</Button>}
    </div>
  );
}
