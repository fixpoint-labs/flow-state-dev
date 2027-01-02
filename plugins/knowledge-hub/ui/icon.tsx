/** The plugin's icon, the same drawing as `icon.svg`. */
import type { ComponentProps } from "react";
import { Icon } from "@flow-state-dev/workstation/plugin-ui";

const DRAWING =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="r"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#r)"><rect width="64" height="64" fill="#1F4E5F"/><path d="M32 20c-5-4-12-5-19-4v29c7-1 14 0 19 4z" fill="#F6EFE0"/><path d="M32 20c5-4 12-5 19-4v29c-7-1-14 0-19 4z" fill="#DCE9E4"/><path d="M18 25h8M18 31h8M18 37h6" stroke="#1F4E5F" stroke-width="2.4" stroke-linecap="round" opacity=".45"/><path d="M41 15h6v15l-3-3-3 3z" fill="#F2A541"/></g></svg>`;

export const PluginIcon = (look: Omit<ComponentProps<typeof Icon>, "svg">) => <Icon svg={DRAWING} {...look} />;
