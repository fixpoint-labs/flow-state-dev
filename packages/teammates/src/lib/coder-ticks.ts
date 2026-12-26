// FIX-3295 D3.
/**
 * Which coders a teammate can hand work to, read from its settings and
 * written back as settings: `delegates` (a list, or `"all"`) less
 * `delegatesExcept`, as Workforce reads them on every filing.
 */

type Settings = Readonly<Record<string, unknown>>;

const idsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []);

/** Whether a teammate with `settings` can hand work to the worker `id`. */
export const canHandTo = (settings: Settings, id: string): boolean =>
  (settings.delegates === "all" || idsOf(settings.delegates).includes(id)) && !idsOf(settings.delegatesExcept).includes(id);

/**
 * The two settings that let a teammate which started with `start` hand work to exactly the `ticked` of
 * `coders`. Unticking one adds an exception, so it holds in every conversation and leaves later hires
 * alone; ticking one takes its exception off, and lists it when the teammate has a written list. A
 * setting left as it started is `undefined`: there is nothing of it to save.
 */
export function settingsForCoders(start: Settings, coders: readonly string[], ticked: ReadonlySet<string>): { delegates: unknown; delegatesExcept: unknown } {
  const on = coders.filter((id) => ticked.has(id) && !canHandTo(start, id));
  const off = coders.filter((id) => !ticked.has(id) && canHandTo(start, id));
  const listed = idsOf(start.delegates);
  const unlisted = start.delegates === "all" ? [] : on.filter((id) => !listed.includes(id));
  const except = idsOf(start.delegatesExcept);
  const exceptNow = [...except.filter((id) => !on.includes(id)), ...off];
  return {
    delegates: unlisted.length === 0 ? undefined : [...listed, ...unlisted],
    delegatesExcept: exceptNow.length === except.length && off.length === 0 ? undefined : exceptNow,
  };
}
