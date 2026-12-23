/** The six, as they look on screen: always the same faces and tempers, whatever the user makes. How each one talks is in `kit/voices.ts`. */
export interface Face {
  readonly id: string;
  readonly name: string;
  /** Their temper, in a few words. */
  readonly temper: string;
}
export const PEOPLE: readonly Face[] = [
  { id: "marge", name: "Marge", temper: "Keeps receipts" },
  { id: "theo", name: "Theo", temper: "Wants it faster" },
  { id: "ines", name: "Ines", temper: "Counts every cent" },
  { id: "walt", name: "Walt", temper: "Gets lost, says so" },
  { id: "otto", name: "Otto", temper: "Expects the worst" },
  { id: "bea", name: "Bea", temper: "Your biggest fan" },
];
export const nameOf = (id: string): string => PEOPLE.find((one) => one.id === id)?.name ?? "A customer";
