/** The plugin's icon, the same drawing as `icon.svg`. */
import type { ComponentProps } from "react";
import { Icon } from "@flow-state-dev/workstation/plugin-ui";

const DRAWING =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#bfe3de"/><rect x="28" y="14" width="24" height="6" rx="3" fill="#1b1a15"/><rect x="28" y="29" width="24" height="6" rx="3" fill="#1b1a15"/><rect x="28" y="44" width="15" height="6" rx="3" fill="#1b1a15" opacity=".35"/><path d="M11.500 17.200l3.600 3.600 6.700-7.300M11.500 32.200l3.600 3.600 6.700-7.300" fill="none" stroke="#1b1a15" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="16.500" cy="47" r="5.500" fill="#e4573d"/></svg>`;

export const PluginIcon = (look: Omit<ComponentProps<typeof Icon>, "svg">) => <Icon svg={DRAWING} {...look} />;
