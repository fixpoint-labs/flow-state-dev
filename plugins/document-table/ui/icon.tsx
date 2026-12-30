/** The plugin's icon, the same drawing as `icon.svg`. */
import type { ComponentProps } from "react";
import { Icon } from "@flow-state-dev/workstation/plugin-ui";

const DRAWING =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#tile)"><rect width="64" height="64" fill="#1f5f73"/><rect x="12" y="14" width="40" height="36" rx="4" fill="#fffdf8"/><path d="M12 18a4 4 0 0 1 4-4h32a4 4 0 0 1 4 4v5H12z" fill="#a9d3dd"/><rect x="27" y="32" width="25" height="9" fill="#f2c94c"/><path d="M12 23h40M12 32h40M12 41h40M27 14v36" fill="none" stroke="#1f5f73" stroke-width="2"/><path d="M32 36.500h14" stroke="#1b1a15" stroke-width="2.500" stroke-linecap="round"/><path d="M17 27.500h5M17 36.500h5M17 45.500h5M32 27.500h10M32 45.500h12" stroke="#1f5f73" stroke-width="2" stroke-linecap="round" opacity=".55"/></g></svg>`;

export const PluginIcon = (look: Omit<ComponentProps<typeof Icon>, "svg">) => <Icon svg={DRAWING} {...look} />;
