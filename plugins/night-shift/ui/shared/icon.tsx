/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#1b1a15"/><path fill="#e8f551" d="M40 6a17 17 0 1 0 12 25a14 14 0 0 1-12-25z"/><circle fill="#fffdf8" cx="14" cy="16" r="2"/><circle fill="#fffdf8" cx="52" cy="14" r="2"/><path fill="#c3c6f3" d="M8 42h13q2 6 11 6t11-6h13v12a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4z"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="ns-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
