/** The parts a plugin's screen draws with. Their styles are `plugin-ui.css`, which the page carries. */
import { useId, useMemo, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import type { TeammateColor } from "../src/lib/looks";

const classes = (own: string, more?: string) => (more ? `${own} ${more}` : own);

/**
 * The outermost element of a plugin's screen: it sets the text, the spacing (`--s1` to `--s6`), the
 * motion (`--quick`, `--move`, `--settle`) and the plugin's color (`--accent`, `--accent-soft`) that
 * everything inside reads. Give it the plugin's own class and write the plugin's CSS under that.
 */
export function Screen({ accent = "slate", className, style, ...rest }: ComponentProps<"div"> & { accent?: TeammateColor }) {
  const color = { "--accent": `var(--team-${accent}-tile)`, "--accent-soft": `var(--team-${accent}-surface)` } as CSSProperties;
  return <div {...rest} className={classes("wsp-root", className)} style={{ ...color, ...style }} />;
}

/** A button. `primary` once per screen. */
export function Button({ look, className, ...rest }: ComponentProps<"button"> & { look?: "primary" | "quiet" | "danger" }) {
  return <button type="button" data-look={look} {...rest} className={classes("wsp-btn", className)} />;
}

/**
 * A plugin's icon from its SVG text, `size` pixels square. Decorative: the words beside it name it.
 * `svg` is drawn as markup, so pass only the plugin's own drawing, never text from data. Each copy
 * on the page gets ids of its own, so one that is hidden can't blank another's fills.
 */
export function Icon({ svg, size, className, style }: { svg: string; size: number; className?: string; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  const drawn = useMemo(() => svg.replace(/(\sid="|url\(["']?#|href="#)/g, `$1${id}`), [svg, id]);
  return <span aria-hidden="true" className={classes("wsp-icon", className)} style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawn }} />;
}

/** The first screen: what the plugin is in one line, and one thing to do. */
export function Welcome({ icon, title, children, body, actions }: { icon?: ReactNode; title: string; children: ReactNode; body?: ReactNode; actions: ReactNode }) {
  return (
    <div className="wsp-welcome">
      {icon}
      <h2>{title}</h2>
      <p>{children}</p>
      {body === undefined ? null : <div className="wsp-welcome-body">{body}</div>}
      <div className="wsp-welcome-actions">{actions}</div>
    </div>
  );
}

/** Shown until the first read lands. */
export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="wsp-loading">
      <i style={{ width: "42%" }} />
      <i style={{ width: "88%" }} />
      <i style={{ width: "71%" }} />
    </div>
  );
}

/** Something failed: what, and a way on. */
export function Problem({ children, onRetry, onClose }: { children: ReactNode; onRetry?: () => void; onClose?: () => void }) {
  return (
    <div role="alert" className="wsp-note" data-tone="problem">
      <span>{children}</span>
      {onRetry === undefined ? null : <Button onClick={onRetry}>Try again</Button>}
      {onClose === undefined ? null : (
        <Button look="quiet" onClick={onClose}>
          Dismiss
        </Button>
      )}
    </div>
  );
}

/** Says the data on screen is a sample, and removes it in one press. */
export function SampleNote({ children, onRemove, busy }: { children: ReactNode; onRemove: () => void; busy?: boolean }) {
  return (
    <div className="wsp-note" data-sample>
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
    <div role="status" aria-live="polite" className="wsp-hidden">
      {children}
    </div>
  );
}
