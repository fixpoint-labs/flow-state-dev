/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import type { CSSProperties } from "react";

const DRAWING = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#1f8a8d"/><rect x="13" y="12" width="38" height="40" rx="5" fill="#fffdf8"/><path d="M19 23l3 3 5-6M19 33l3 3 5-6" fill="none" stroke="#1f8a8d" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M32 23h13M32 33h13M32 43h9" stroke="#263c4b" stroke-width="3" stroke-linecap="round"/><circle cx="22.5" cy="43" r="3.5" fill="#f2a33a"/></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  return <span aria-hidden="true" className="of-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: DRAWING }} />;
}
