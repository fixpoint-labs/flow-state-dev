/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#fffdf8"/><rect fill="#c3c6f3" x="8" y="9" width="48" height="30" rx="4"/><path fill="none" stroke="#1b1a15" stroke-width="3" stroke-linecap="round" stroke-dasharray="0.1 6" d="M15 31C21 15 29 15 33 26"/><circle fill="#1b1a15" cx="38" cy="29" r="5"/><path fill="#fffdf8" d="M47 31v-9l6 4.500z"/><path fill="none" stroke="#1b1a15" stroke-width="3" stroke-linecap="round" d="M10 50h44"/><circle fill="#e8f551" stroke="#1b1a15" stroke-width="3" cx="40" cy="50" r="6"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="gd-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
