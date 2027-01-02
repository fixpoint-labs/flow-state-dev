/**
 * What plugins offer to mention (the `mentions` slot), as the message box, *Use in a conversation* and
 * ⌘K read it. Each fill names the views that find and read its items, so nothing here knows a plugin.
 */
import { useEffect, useMemo, useState } from "react";
import type { Client } from "@flow-state-dev/client";
import type { FileSource } from "@flow-state-dev/core/attachments";
import { useClient, useView } from "@flow-state-dev/react";
import { z } from "zod";
import { mentionsView } from "../../server/mentions-ref.ts";
import { namedViewRef } from "../../server/named-view-ref.ts";

/** One of a plugin's items, as a message box takes it: where it is from, and the read of its text. */
export interface MentionedItem {
  readonly source: FileSource;
  readonly read: () => Promise<{ title: string; text: string }>;
}
/** A plugin's items that match what was typed. */
export interface FoundItems {
  readonly key: string;
  readonly title: string;
  readonly items: readonly MentionedItem[];
}

const NONE: Readonly<Record<string, { words: string; items: readonly MentionedItem[] }>> = {};

/** The slot's fills, by key; `undefined` until read. Set at the server's start, so read once. */
export const useOffered = () => useView(mentionsView, {}, { pollIntervalMs: null }).value;
type Offer = NonNullable<ReturnType<typeof useOffered>>[string];

const ask = async (client: Client, view: string, input: unknown): Promise<unknown> => (await client.view(namedViewRef(view), input as never)).value;

// A plugin's own code answers, so what it gives is checked before it is drawn or sent.
const foundSchema = z.array(z.object({ id: z.string(), title: z.string() }));
const readSchema = z.object({ title: z.string(), text: z.string() });

/** Item `id` of a fill. */
export const mentionedItem = (client: Client, { page, read }: Offer, id: string, title: string): MentionedItem => ({
  source: { page, item: id, title },
  read: async () => readSchema.parse(await ask(client, read, { id })),
});

/**
 * What each plugin finds for `words`, its most recent for none, in the slot's order: a plugin is in it once it
 * answers, and left out when it fails or finds nothing. Until it answers new words, those of its last items
 * whose title has them stay, so the list holds still as you type. Nothing is asked while `words` is absent.
 */
export function useFoundItems(words: string | undefined): readonly FoundItems[] {
  const client = useClient();
  const offered = useOffered();
  const [found, setFound] = useState(NONE);
  // Asks each plugin over the network for what matches. Closed, it forgets what they found: an item may be gone by the next time.
  useEffect(() => {
    if (words === undefined) return setFound(NONE);
    if (offered === undefined) return;
    let current = true;
    const land = (key: string, items: readonly MentionedItem[]) => current && setFound((had) => ({ ...had, [key]: { words, items } }));
    for (const [key, offer] of Object.entries(offered)) {
      ask(client, offer.find, { words })
        .then((answer) => land(key, foundSchema.parse(answer).map(({ id, title }) => mentionedItem(client, offer, id, title))))
        .catch((error: unknown) => {
          land(key, []);
          console.warn(`workstation: "${offer.title}" can't be searched with the view "${offer.find}":`, error);
        });
    }
    return () => {
      current = false;
    };
  }, [client, offered, words]);
  return useMemo(() => {
    if (words === undefined) return [];
    const sought = words.trim().toLowerCase();
    return Object.entries(offered ?? {}).flatMap(([key, { title }]) => {
      const last = found[key];
      const items = last === undefined || last.words === words ? (last?.items ?? []) : last.items.filter(({ source }) => source.title.toLowerCase().includes(sought));
      return items.length === 0 ? [] : [{ key, title, items }];
    });
  }, [found, offered, words]);
}
