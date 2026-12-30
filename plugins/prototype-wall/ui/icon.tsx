/** The plugin's icon, the same drawing as `icon.svg`. */
import type { ComponentProps } from "react";
import { Icon } from "@flow-state-dev/workstation/plugin-ui";

const DRAWING =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#tile)"><rect width="64" height="64" fill="#fffdf8"/><rect fill="#f4b9c4" x="8" y="9" width="22" height="22" rx="1"/><rect fill="#a8d8bd" x="34" y="8" width="22" height="22" rx="1"/><rect fill="#c3c6f3" x="8" y="35" width="22" height="22" rx="1"/><g transform="rotate(8 46 46)"><rect fill="#e8f551" x="34" y="34" width="24" height="24" rx="1"/></g><path fill="none" stroke="#1b1a15" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="M14 17h10M14 23h6"/><circle fill="#1b1a15" cx="45" cy="19" r="5"/><rect fill="#1b1a15" x="14" y="41" width="10" height="10" rx="1"/><path fill="#1b1a15" d="M41 39l12 8-6 1.500-3 5.500z"/></g></svg>`;

export const PluginIcon = (look: Omit<ComponentProps<typeof Icon>, "svg">) => <Icon svg={DRAWING} {...look} />;
