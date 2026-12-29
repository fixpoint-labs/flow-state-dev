/**
 * A teammate in the sidebar, as a list item with a menu of its own: a
 * right-click (a long press, or the keyboard's menu key) offers Edit, which
 * opens the teammate's form over whatever is open. Its conversation doesn't open.
 */
import { ContextMenu } from "radix-ui";
import { useRef, useState, type ReactNode } from "react";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { ownEscape } from "@flow-state-dev/ui/components/dialog-focus.ts";
import type { Look } from "../lib/looks";
import { displayName } from "../lib/roster";
import { EditTeammateDialog } from "./EditTeammateDialog";
import type { SettingsChoices } from "./TeammateForms";

export function TeammateMenu({ worker, look, choices, defaults, children }: { worker: RosterEntry; look: Look; choices?: SettingsChoices; defaults?: { model?: string }; children: ReactNode }) {
  const [editing, setEditing] = useState(false);
  const picked = useRef(false);
  const item = useRef<HTMLLIElement>(null);
  return (
    <>
      <ContextMenu.Root>
        <ContextMenu.Trigger asChild>
          <li ref={item}>{children}</li>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content
            aria-label={`Actions for ${displayName(worker)}`}
            onEscapeKeyDown={ownEscape}
            // The form opens once the menu is gone, with focus on the teammate: closing the form gives focus back there.
            onCloseAutoFocus={(event) => {
              if (!picked.current) return;
              picked.current = false;
              event.preventDefault();
              item.current?.querySelector("button")?.focus();
              setEditing(true);
            }}
            className="z-50 min-w-40 rounded-md border border-border-strong bg-popover p-1 text-popover-foreground shadow-lg outline-none"
          >
            <ContextMenu.Item
              onSelect={() => {
                picked.current = true;
              }}
              className="flex h-9 cursor-default items-center rounded-sm px-2 text-sm outline-none select-none data-highlighted:bg-accent"
            >
              Edit
            </ContextMenu.Item>
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
      {/* Outside the trigger: React passes a right-click in the form up to it otherwise. */}
      <EditTeammateDialog worker={worker} look={look} choices={choices} defaults={defaults} open={editing} onOpenChange={setEditing} />
    </>
  );
}
