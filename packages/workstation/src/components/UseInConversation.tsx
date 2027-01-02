/**
 * *Use in a conversation*, the button a plugin's screen puts on one of its items (`UseInConversation`
 * of `@flow-state-dev/workstation/plugin-ui`): it opens a recent conversation, or one with a teammate,
 * with the item attached in the message box. Nothing is sent. The page says which conversations there
 * are and opens the one picked ({@link HandOverProvider}).
 */
import { DropdownMenu } from "radix-ui";
import { createContext, useContext, useState } from "react";
import { errorText } from "@flow-state-dev/core/helpers";
import { useClient } from "@flow-state-dev/react";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { Button } from "../../plugin-ui/parts";
import type { UseInConversationProps } from "../../plugin-ui/chat";
import { mentionedItem, useOffered, type MentionedItem } from "../lib/mentions";
import { displayName, listOf } from "../lib/roster";
import type { SwitcherSession } from "./Switcher";

/** Where the page can take an item. */
export interface HandOver {
  /** The latest conversations, latest first. */
  readonly recent: readonly SwitcherSession[];
  readonly teammates: readonly RosterEntry[];
  /** Opens `session` of a teammate's, or without one a new conversation (a direct report's only one), with `item` in its box. */
  readonly give: (item: MentionedItem, worker: string, session?: string) => Promise<void>;
}
const Over = createContext<HandOver>({ recent: [], teammates: [], give: async () => undefined });
export const HandOverProvider = Over.Provider;

const ITEM = "flex min-h-8 cursor-default items-center gap-3 rounded-sm px-2 py-1 text-sm outline-none select-none data-highlighted:bg-accent";
const LABEL = "px-2 pt-1.5 pb-0.5 text-xs text-text-3";

export function UseInConversation({ mention, item, title }: UseInConversationProps) {
  const client = useClient();
  const offer = useOffered()?.[mention];
  const { recent, teammates, give } = useContext(Over);
  const [failed, setFailed] = useState<string>();
  // Nothing to read it by: not read yet, or its plugin doesn't offer it.
  if (offer === undefined) return null;
  const pick = (worker: string, session?: string) => {
    setFailed(undefined);
    give(mentionedItem(client, offer, item, title), worker, session).catch((error: unknown) => setFailed(errorText(error)));
  };
  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button>Use in a conversation</Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={6}
            collisionPadding={12}
            // The message box takes the cursor.
            onCloseAutoFocus={(event) => event.preventDefault()}
            className="z-50 max-h-(--radix-dropdown-menu-content-available-height) w-72 overflow-y-auto rounded-md border border-border-strong bg-popover p-1 text-popover-foreground shadow-lg"
          >
            {recent.length === 0 ? null : (
              <DropdownMenu.Group>
                <DropdownMenu.Label className={LABEL}>Recent conversations</DropdownMenu.Label>
                {recent.map(({ id, name, worker }) => (
                  <DropdownMenu.Item key={id} className={ITEM} onSelect={() => pick(worker.id, id)}>
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    <span className="shrink-0 text-xs text-text-3">{displayName(worker)}</span>
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Group>
            )}
            <DropdownMenu.Group>
              <DropdownMenu.Label className={LABEL}>Teammates</DropdownMenu.Label>
              {teammates.map((worker) => (
                <DropdownMenu.Item key={worker.id} className={ITEM} onSelect={() => pick(worker.id)}>
                  <span className="min-w-0 flex-1 truncate">{displayName(worker)}</span>
                  {listOf(worker) === "direct-reports" ? null : <span className="shrink-0 text-xs text-text-3">new conversation</span>}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Group>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {failed === undefined ? null : <span role="alert">Not opened: {failed}</span>}
    </>
  );
}
