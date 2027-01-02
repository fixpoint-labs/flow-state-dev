// FIX-3295 D3; FIX-3583.
/**
 * Which workers a teammate can hand work to, its coders and other teammates, read from its settings
 * and written back as settings: `delegates` (a list, or `"all"`) less
 * `delegatesExcept`, as Workforce reads them on every filing.
 */

type Settings = Readonly<Record<string, unknown>>;

const idsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []);

/** Whether a teammate with `settings` can hand work to the worker `id`. */
export const canHandTo = (settings: Settings, id: string): boolean =>
  (settings.delegates === "all" || idsOf(settings.delegates).includes(id)) && !idsOf(settings.delegatesExcept).includes(id);

/**
 * The two settings once `id` is ticked or unticked in a form that opened on `saved` and shows
 * `settings`. The other ticks the form staged are kept: the coders and the teammates are two lists in
 * it that write the same two settings. Unticking adds an exception, so it holds in every conversation
 * and leaves later hires alone; ticking takes the exception off, and lists the worker when the teammate
 * has a written list. A setting left as it was saved is `undefined`: there is nothing of it to save.
 */
export function settingsWithTick(saved: Settings, settings: Settings, id: string, on: boolean): { delegates: unknown; delegatesExcept: unknown } {
  const ticked = (each: string) => (each === id ? on : canHandTo(settings, each));
  const named = new Set([saved, settings].flatMap((each) => [...idsOf(each.delegates), ...idsOf(each.delegatesExcept)]).concat(id));
  const changed = [...named].filter((each) => ticked(each) !== canHandTo(saved, each));
  const added = changed.filter(ticked);
  const removed = changed.filter((each) => !ticked(each));
  const listed = idsOf(saved.delegates);
  const unlisted = saved.delegates === "all" ? [] : added.filter((each) => !listed.includes(each));
  const except = idsOf(saved.delegatesExcept);
  const exceptNow = [...except.filter((each) => !added.includes(each)), ...removed];
  return {
    delegates: unlisted.length === 0 ? undefined : [...listed, ...unlisted],
    delegatesExcept: exceptNow.length === except.length && removed.length === 0 ? undefined : exceptNow,
  };
}
