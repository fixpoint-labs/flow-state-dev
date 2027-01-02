/** The plugin's icon, the same drawing as `icon.svg`. */
import type { ComponentProps } from "react";
import { Icon } from "@flow-state-dev/workstation/plugin-ui";

const DRAWING =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#tile)"><rect width="64" height="64" fill="#46566b"/><rect x="11" y="11" width="34" height="13" rx="3" fill="#fffdf8"/><rect x="11" y="27" width="34" height="13" rx="3" fill="#e8f551"/><rect x="11" y="43" width="34" height="13" rx="3" fill="#fffdf8"/><path d="M23 17.500h10M23 33.500h10M23 49.500h10" stroke="#1b1a15" stroke-width="3" stroke-linecap="round"/><path d="M50 49l7 8" stroke="#1b1a15" stroke-width="6" stroke-linecap="round"/><circle cx="43" cy="39" r="11" fill="#8fd0e8" fill-opacity=".55" stroke="#1b1a15" stroke-width="4"/></g></svg>`;

export const PluginIcon = (look: Omit<ComponentProps<typeof Icon>, "svg">) => <Icon svg={DRAWING} {...look} />;
