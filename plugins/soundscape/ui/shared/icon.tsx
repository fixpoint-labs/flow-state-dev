/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#f4b9c4"/><circle fill="#e4573d" cx="45" cy="17" r="8"/><rect fill="#7a68d8" x="5" y="42" width="6" height="28" rx="3"/><rect fill="#7a68d8" x="13" y="33" width="6" height="37" rx="3"/><rect fill="#7a68d8" x="21" y="24" width="6" height="46" rx="3"/><rect fill="#7a68d8" x="29" y="35" width="6" height="35" rx="3"/><rect fill="#7a68d8" x="37" y="44" width="6" height="26" rx="3"/><rect fill="#7a68d8" x="45" y="38" width="6" height="32" rx="3"/><rect fill="#7a68d8" x="53" y="46" width="6" height="24" rx="3"/><path fill="#263c4b" d="M0 56q16-8 32-2t32-3v13H0z"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="ss-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
