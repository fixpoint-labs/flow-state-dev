/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#c3c6f3"/><path fill="#fffdf8" d="M11 9h32v46H11z"/><path fill="none" stroke="#1b1a15" stroke-width="4" stroke-linecap="round" d="M18 19h18M18 28h9M18 37h16M18 46h11"/><path fill="#4358cf" d="M33 21h17a5 5 0 0 1 5 5v9a5 5 0 0 1-5 5h-8l-7 7v-7h-2a5 5 0 0 1-5-5v-9a5 5 0 0 1 5-5z"/><path fill="none" stroke="#fffdf8" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" d="M35 30.500l5 5 8-9"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="rv-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
