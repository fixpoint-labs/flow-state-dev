/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#1f8a8d"/><rect fill="#fffdf8" x="15" y="9" width="34" height="48" rx="2"/><rect fill="#263c4b" x="20" y="16" width="6" height="7" rx="1"/><rect fill="#263c4b" x="29" y="16" width="6" height="7" rx="1"/><rect fill="#f2a33a" x="38" y="16" width="6" height="7" rx="1"/><rect fill="#263c4b" x="20" y="27" width="6" height="7" rx="1"/><rect fill="#f2a33a" x="29" y="27" width="6" height="7" rx="1"/><rect fill="#263c4b" x="38" y="27" width="6" height="7" rx="1"/><rect fill="#263c4b" x="20" y="38" width="6" height="7" rx="1"/><rect fill="#263c4b" x="29" y="38" width="6" height="7" rx="1"/><rect fill="#263c4b" x="38" y="38" width="6" height="7" rx="1"/><rect fill="#1b1a15" x="28" y="48" width="8" height="9" rx="0"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="of-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
