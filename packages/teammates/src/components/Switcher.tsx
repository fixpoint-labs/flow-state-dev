import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { displayName } from "../lib/roster";
import { TEAM_TAB, type RailTab } from "./rail-tabs";
import { TabIcon } from "./TabIcon";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ownEscape, useFocusReturn } from "@flow-state-dev/ui/components/dialog-focus.ts";

/**
 * A result matches when its value or a keyword holds the query, ignoring case; no fuzzy match, so
 * "hire" finds Hire and no one else. The name you see (the first keyword, else the value) counts for
 * more than a role or an id, and the whole name for most: Enter on a page's name opens that page, not
 * a teammate whose role mentions it.
 */
const match = (value: string, search: string, keywords: string[] = []) => {
  const sought = search.trim().toLowerCase();
  const name = (keywords[0] ?? value).toLowerCase();
  if (name === sought) return 1;
  if (name.includes(sought)) return 0.75;
  return [value, ...keywords].some((word) => word.toLowerCase().includes(sought)) ? 0.5 : 0;
};

/**
 * ⌘K: every teammate, found by its name, its role or its id, each plugin's tab
 * on the rail by its title, and *Hire a teammate*. Focus goes back where it was when it closes without a pick.
 */
export function Switcher({
  open,
  onOpenChange,
  teammates,
  tabs = [],
  onPickTab,
  onPick,
  onHire,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  teammates: RosterEntry[];
  /** The rail's tabs; the team's own is left out, as its teammates are listed. */
  tabs?: readonly RailTab[];
  onPickTab?: (tab: RailTab) => void;
  onPick: (worker: string) => void;
  onHire: () => void;
}) {
  const focus = useFocusReturn(open);
  const plugins = tabs.filter((tab) => tab !== TEAM_TAB);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        onCloseAutoFocus={focus.onCloseAutoFocus}
        onEscapeKeyDown={ownEscape}
        className="top-24 translate-y-0 gap-0 overflow-hidden p-0"
      >
        <DialogTitle className="sr-only">Switch to a teammate</DialogTitle>
        <DialogDescription className="sr-only">Find a teammate by name or role, or hire one.</DialogDescription>
        <Command label="Switch to a teammate" filter={match}>
          <CommandInput placeholder={plugins.length === 0 ? "A teammate…" : "A teammate or a page…"} />
          <CommandList>
            <CommandEmpty>{plugins.length === 0 ? "No teammate matches." : "Nothing matches."}</CommandEmpty>
            <CommandGroup heading="Teammates">
              {teammates.map((w) => (
                <CommandItem
                  key={w.id}
                  value={w.id}
                  keywords={[displayName(w), w.description ?? ""]}
                  onSelect={() => {
                    focus.picked();
                    onPick(w.id);
                  }}
                >
                  <span className="truncate">{displayName(w)}</span>
                  {w.description ? <span className="ml-auto truncate text-xs text-muted-foreground">{w.description}</span> : null}
                </CommandItem>
              ))}
            </CommandGroup>
            {plugins.length === 0 ? null : (
              <CommandGroup heading="Pages">
                {plugins.map((tab) => (
                  <CommandItem
                    key={`${tab.kind}:${tab.key}`}
                    value={`${tab.kind}:${tab.key}`}
                    keywords={[tab.title]}
                    onSelect={() => {
                      focus.picked();
                      onPickTab?.(tab);
                    }}
                  >
                    <TabIcon icon={tab.icon} title={tab.title} />
                    <span className="truncate">{tab.title}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            <CommandGroup heading="Actions">
              <CommandItem
                value="Hire a teammate"
                onSelect={() => {
                  focus.picked();
                  onHire();
                }}
              >
                Hire a teammate
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
