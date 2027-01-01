/**
 * The icons a plugin's tab or reply button can take, by name: the `icon` of a `sidebars`, `pages`, `panelTabs` or `replyButtons` fill
 * (`server/slots.ts`), which refuses a name that isn't here. A name, never a file, so a tab can't run code
 * or load anything, and every tab is drawn in the page's own set. Names only, as the kit loads in
 * Node; `components/TabIcon.tsx` draws them.
 */
export const TAB_ICONS = [
  "archive", "bell", "book-open", "briefcase", "building", "calendar", "chart-column", "chart-line", "circle-check",
  "circle-help", "clipboard-check", "clipboard-list", "clock", "file-text", "files", "flag", "flask", "folder",
  "git-branch", "globe", "history", "inbox", "kanban", "layers", "layout-grid", "library", "lightbulb", "link",
  "list-checks", "mail", "map-pin", "message", "pencil", "phone", "quote", "receipt", "route", "scale", "search",
  "shield", "star", "table", "tag", "target", "user", "volume", "wallet", "wrench",
] as const;
