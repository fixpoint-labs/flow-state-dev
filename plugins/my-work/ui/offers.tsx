/**
 * What other plugins have for you. A plugin whose tab counts with a view called `needsYouCount` has the items themselves in
 * the view `needsYou` beside it. They are read there each time and never stored, so one that is settled is gone by itself.
 */
import { useMemo } from "react";
import { useClient } from "@flow-state-dev/react";
import { Button, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useKeptList } from "./kept";
import { useLeft, isRead, useSource, useSources, viewOf } from "./store";

export interface Offer {
  /** Its own for as long as it stands. The same thing coming back later has a new one. */
  readonly id: string;
  readonly title: string;
  readonly why: string;
  /** The page it opens on, and what is open there. */
  readonly page: string;
  readonly item: string | undefined;
}
export interface Offering {
  /** The plugin's flow, and its name on the rail. */
  readonly flow: string;
  readonly name: string;
  readonly offers: readonly Offer[];
  readonly aside: readonly Offer[];
  readonly failed: string | undefined;
}
interface Fill {
  readonly key: string;
  readonly title?: string;
  readonly fields?: Readonly<Record<string, string | number | boolean>>;
}
const COUNT = /^([^/]+)\/needsYouCount$/;
/** More than this from one plugin is a list of its own, and its page has it. */
const MOST = 50;

const words = (value: unknown, most: number) => {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return text.length > most ? `${text.slice(0, most).trimEnd()}…` : text;
};
/** Today where you are, as `from` is written. */
const dayOf = (now: number) => new Date(now - new Date(now).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
/** The items in `answer` that can be shown on the day of `now`. Another plugin wrote it, so nothing in it is taken for granted. */
export function offersIn(answer: unknown, page: string, now: number): Offer[] {
  const seen = new Set<string>();
  return (Array.isArray(answer) ? (answer as unknown[]) : []).slice(0, MOST).flatMap((one) => {
    const { id, title, why, from, page: other, item } = (one ?? {}) as Record<string, unknown>;
    const name = words(title, 200);
    if (typeof id !== "string" || id === "" || seen.has(id) || name === "" || (typeof from === "string" && from > dayOf(now))) return [];
    seen.add(id);
    return [{ id, title: name, why: words(why, 300), page: typeof other === "string" && other !== "" ? other : page, item: typeof item === "string" && item !== "" ? item : undefined }];
  });
}

const asideKey = (flow: string, id: string) => `${flow}/${id}`;
/** What every other plugin has for you now, and a way to put one aside in this browser. */
export function useOffers(now: number): { offerings: readonly Offering[]; /** Every plugin has answered, or can't. */ complete: boolean; /** And did so since the page was opened. */ current: boolean; putAside: (flow: string, id: string, away: boolean) => void } {
  const client = useClient();
  const onPages = useSource(viewOf<Fill[]>(client, "app-ui", "fills", { slot: "workstation.pages" }));
  const onSidebars = useSource(viewOf<Fill[]>(client, "app-ui", "fills", { slot: "workstation.sidebars" }));
  const pages = onPages.value;
  const sidebars = onSidebars.value;
  const plugins = useMemo(() => {
    const found = new Map<string, { flow: string; name: string; page: string }>();
    for (const { key, title, fields } of [...(sidebars ?? []), ...(pages ?? [])]) {
      const flow = COUNT.exec(String(fields?.waiting ?? ""))?.[1];
      if (flow !== undefined && !found.has(flow)) found.set(flow, { flow, name: title ?? key, page: typeof fields?.opens === "string" ? fields.opens : key });
    }
    return [...found.values()];
  }, [pages, sidebars]);
  const reads = useSources(useMemo(() => plugins.map(({ flow }) => viewOf<unknown>(client, flow, "needsYou")), [client, plugins]));
  const [away, putAway, bringBack] = useKeptList<string>("my-work.offers-aside", 200);
  const today = dayOf(now);
  const offerings = useMemo(
    () =>
      plugins.flatMap(({ flow, name, page }, at): Offering[] => {
        const all = offersIn(reads[at]?.value, page, now);
        const isAway = (one: Offer) => away.includes(asideKey(flow, one.id));
        const failed = reads[at]?.failed;
        return all.length === 0 && failed === undefined ? [] : [{ flow, name, offers: all.filter((one) => !isAway(one)), aside: all.filter(isAway), failed }];
      }),
    // The day counts, not every tick of the clock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plugins, reads, away, today],
  );
  const putAside = useMemo(() => (flow: string, id: string, gone: boolean) => (gone ? putAway([asideKey(flow, id)]) : bringBack((one) => one === asideKey(flow, id))), [putAway, bringBack]);
  const all = [onPages, onSidebars, ...reads];
  return { offerings, complete: all.every(isRead), current: all.every((one) => one.current || one.failed !== undefined), putAside };
}
export const countOf = (offerings: readonly Offering[]) => offerings.reduce((sum, one) => sum + one.offers.length, 0);

/** As many of one plugin's items as show before you ask for more. */
const SHOWN = 3;
/** One plugin's items, as a card in the list of what needs you. */
export function Offered({ from, openPage, onAside }: { from: Offering; openPage: WorkstationLinks["openPage"] | undefined; onAside: (id: string) => void }) {
  const [all, setAll] = useLeft(`offers.${from.flow}`, false);
  const more = from.offers.length - SHOWN;
  return (
    <li className="of-card of-offered" data-tone="needs">
      <p className="of-who">
        <strong>{from.name}</strong>
        {from.offers.length > 1 ? <span>{from.offers.length}</span> : null}
      </p>
      {from.failed === undefined ? null : <p className="of-quiet">{from.offers.length === 0 ? "What it has for you didn’t load." : "This may be out of date. It didn’t load just now."}</p>}
      {from.offers.length === 0 ? null : (
        <ul className="of-pieces">
          {(all ? from.offers : from.offers.slice(0, SHOWN)).map((one) => (
            <li key={one.id}>
              <div className="of-offer">
                <strong>{one.title}</strong>
                {one.why === "" ? null : <span className="of-quiet">{one.why}</span>}
              </div>
              <Button aria-label={`Open ${one.title}`} onClick={() => openPage?.(one.page, one.item)}>
                Open
              </Button>
              <Button look="quiet" aria-label={`Set aside ${one.title}`} onClick={() => onAside(one.id)}>
                Set aside
              </Button>
            </li>
          ))}
        </ul>
      )}
      {more <= 0 ? null : (
        <div className="of-people">
          <Button look="quiet" aria-expanded={all} aria-label={`${all ? "Show fewer" : `Show ${more} more`} from ${from.name}`} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show ${more} more`}
          </Button>
        </div>
      )}
    </li>
  );
}
