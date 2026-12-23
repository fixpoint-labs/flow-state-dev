/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#e4573d"/><path fill="#fffdf8" d="M10 13h44a3 3 0 0 1 3 3v26a3 3 0 0 1-3 3H30L18 56V45h-8a3 3 0 0 1-3-3V16a3 3 0 0 1 3-3z"/><path fill="#f2a33a" d="M0-10l2.9 6.2 6.8.8-5 4.6 1.3 6.7L0 5 -6 8.300l1.300-6.700-5-4.600 6.800-.8z" transform="translate(18 30) scale(0.72)"/><path fill="#f2a33a" d="M0-10l2.9 6.2 6.8.8-5 4.6 1.3 6.7L0 5 -6 8.300l1.300-6.700-5-4.600 6.800-.8z" transform="translate(32 30) scale(0.72)"/><path fill="#c3c6f3" d="M0-10l2.9 6.2 6.8.8-5 4.6 1.3 6.7L0 5 -6 8.300l1.300-6.700-5-4.600 6.800-.8z" transform="translate(46 30) scale(0.72)"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="fg-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
