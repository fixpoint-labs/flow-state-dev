/** The links a user makes, and the one rule that changes them: the store and the screens share it. No imports, so the page can load it. */

/** What the user tied by hand: a failure, and what they had said that led to it. */
export interface Link {
  readonly failure: string;
  readonly said: string;
}
export interface Links {
  readonly links: readonly Link[];
  readonly version: number;
}
export const NO_LINKS: Links = { links: [], version: 0 };
export const MOST_LINKS = 200;
export type LinkEdit = { readonly failure: string; readonly said: string | null };
/** `links` with a failure tied to something said, or to nothing. The oldest go once there are too many. */
export const tie = (now: Links, { failure, said }: LinkEdit): Links => ({
  links: [...now.links.filter((link) => link.failure !== failure), ...(said === null ? [] : [{ failure, said }])].slice(-MOST_LINKS),
  version: now.version + 1,
});
