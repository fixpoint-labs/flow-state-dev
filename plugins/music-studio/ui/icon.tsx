/** The plugin's icon, the same drawing as `icon.svg`. */
import type { ComponentProps } from "react";
import { Icon } from "@flow-state-dev/workstation/plugin-ui";

const DRAWING =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#tile)"><rect width="64" height="64" fill="#cfe3dc"/><circle fill="#1f3a3d" cx="37" cy="36" r="33"/><circle fill="none" stroke="#3c5f61" stroke-width="1.6" cx="37" cy="36" r="26"/><circle fill="none" stroke="#3c5f61" stroke-width="1.6" cx="37" cy="36" r="20"/><circle fill="#ef8354" cx="37" cy="36" r="13"/><circle fill="#cfe3dc" cx="37" cy="36" r="2.6"/><path fill="none" stroke="#f6c453" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" d="M9 9v20l15 15"/><circle fill="#f6c453" cx="9" cy="9" r="5.5"/></g></svg>`;

export const PluginIcon = (look: Omit<ComponentProps<typeof Icon>, "svg">) => <Icon svg={DRAWING} {...look} />;
