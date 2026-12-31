/** What the page's address names: an item, a review, or an item within a review as `<review>.<item>`. */
const WITHIN = /^(.+?)(?:\.(sr-\d+))?$/;

export function placeAt(address: string | undefined): { readonly review: string | undefined; readonly item: string | undefined } {
  if (address === undefined || address === "coverage" || address === "report" || /^sr-\d+$/.test(address)) return { review: undefined, item: address };
  const [, review, item] = WITHIN.exec(address) ?? [];
  return { review, item };
}
export const placeIn = (review: string | undefined, item: string | undefined): string | undefined => (review === undefined ? item : item === undefined ? review : `${review}.${item}`);
