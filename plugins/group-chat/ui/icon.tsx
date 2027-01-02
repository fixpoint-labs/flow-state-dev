/** The plugin's icon, the same drawing as `icon.svg`. */
import type { ComponentProps } from "react";
import { Icon } from "@flow-state-dev/workstation/plugin-ui";

const DRAWING = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="15" fill="#0f766e"/><path fill="#99f6e4" d="M25 12h23a7 7 0 0 1 7 7v13a7 7 0 0 1-7 7h-1v8l-9-8H25a7 7 0 0 1-7-7V19a7 7 0 0 1 7-7z"/><path fill="#fff" stroke="#0f766e" stroke-width="3" d="M15 23h21a7.500 7.500 0 0 1 7.500 7.500v11a7.500 7.500 0 0 1-7.500 7.500h-9l-10 8.500V49h-2a7.500 7.500 0 0 1-7.500-7.500v-11A7.500 7.500 0 0 1 15 23z"/><circle cx="18" cy="36" r="2.800" fill="#0f766e"/><circle cx="25.500" cy="36" r="2.800" fill="#0f766e"/><circle cx="33" cy="36" r="2.800" fill="#0f766e"/></svg>`;

export const PluginIcon = (look: Omit<ComponentProps<typeof Icon>, "svg">) => <Icon svg={DRAWING} {...look} />;
