/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#4f6780"/><path fill="#fffdf8" d="M17 11h23l9 9v33a3 3 0 0 1-3 3H17a3 3 0 0 1-3-3V14a3 3 0 0 1 3-3z"/><path fill="#c9d3dc" d="M40 11v9h9z"/><path fill="none" stroke="#4f6780" stroke-width="4" stroke-linecap="round" d="M31 29h11M31 38h11M31 47h7"/><path fill="none" stroke="#2f8f5b" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" d="M20 29l2.5 2.5L27 27M20 38l2.5 2.5L27 36"/><circle cx="23" cy="47" r="2.6" fill="#e0a526"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="wk-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
