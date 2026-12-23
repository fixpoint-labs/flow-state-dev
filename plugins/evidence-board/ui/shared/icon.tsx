/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#8a5a3c"/><rect fill="#fffdf8" x="8" y="10" width="19" height="17" rx="1"/><rect fill="#ecd7ae" x="37" y="16" width="19" height="17" rx="1"/><rect fill="#fffdf8" x="18" y="38" width="21" height="17" rx="1"/><path fill="none" stroke="#e4573d" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" d="M17 14l29 6-18 22z"/><circle fill="#e4573d" cx="17" cy="14" r="3.5"/><circle fill="#e4573d" cx="46" cy="20" r="3.5"/><circle fill="#e4573d" cx="28" cy="42" r="3.5"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="eb-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
