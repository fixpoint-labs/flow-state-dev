/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#2f4a6d"/><rect x="14" y="12" width="36" height="40" rx="4" fill="#fffdf8"/><path stroke="#9aa3ae" stroke-width="3.5" stroke-linecap="round" d="M21 22h22M21 42h14"/><path stroke="#c2492f" stroke-width="3.5" stroke-linecap="round" d="M21 32h8"/><path stroke="#2f7d54" stroke-width="3.5" stroke-linecap="round" d="M35 32h8"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="rw-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
