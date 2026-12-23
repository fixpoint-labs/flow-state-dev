/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#c3c6f3"/><rect fill="#1b1a15" x="6" y="46" width="15" height="8" rx="2"/><rect fill="#1b1a15" x="19" y="35" width="15" height="8" rx="2"/><g transform="rotate(38 41 42)"><rect fill="#e4573d" x="34" y="38" width="15" height="8" rx="2"/></g><rect fill="#1b1a15" x="44" y="14" width="15" height="8" rx="2"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="dr-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
