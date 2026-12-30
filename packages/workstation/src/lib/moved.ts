/** `list` with `item` taken out and put back at place `to`: a drop, or a step up or down, on a list the user orders. */
export function moved<T>(list: readonly T[], item: T, to: number): T[] {
  const next = list.filter((each) => each !== item);
  next.splice(to, 0, item);
  return next;
}
