/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#ecd7ae"/><circle fill="#8a5a3c" cx="32" cy="15" r="9"/><path fill="#8a5a3c" d="M28 20h8l3 16H25z"/><rect fill="#1b1a15" x="14" y="35" width="36" height="9" rx="3"/><path fill="none" stroke="#e4573d" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" d="M14 54h36"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="fs-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
