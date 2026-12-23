/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#263c4b"/><path fill="#fffdf8" d="M32 9l19 7v14c0 12-8 20.500-19 25-11-4.500-19-13-19-25V16z"/><path fill="#9bd8d9" d="M32 9l19 7v14c0 12-8 20.500-19 25z"/><path fill="none" stroke="#1b1a15" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" d="M23 32l7 7 12-14"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="sr-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
