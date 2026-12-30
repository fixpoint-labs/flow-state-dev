/**
 * The id of the message board two workers share, as Workforce names it: the pair, sorted, each
 * id URI-encoded, so either side names the same board and no two pairs share one. For goals that
 * find a pair's board sessions or grade what landed on it.
 */
export const pairBoard = (a: string, b: string): string => {
  const [first, second] = [a, b].sort();
  return `pair:${encodeURIComponent(first!)}:${encodeURIComponent(second!)}`;
};
