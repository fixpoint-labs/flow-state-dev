/** The sample on the first screen. It is made up, lives in the page only, and is never stored. */
import { apply, type Board, type NewCard, type NewTie, NO_BOARD } from "./rules";

const cards: NewCard[] = [
  { id: "form", kind: "theory", text: "The new signup form is broken", x: 420, y: 40 },
  { id: "price", kind: "theory", text: "The price change put people off", x: 756, y: 78 },
  { id: "week", kind: "theory", text: "It was just a slow week", x: 24, y: 60 },
  { id: "log", kind: "clue", text: "214 failed signups in the error log", source: "Error log, Tuesday", weight: "solid", x: 236, y: 300, by: "Sleuth" },
  { id: "mail", kind: "clue", text: "Two people wrote in: “the button does nothing”", source: "Support inbox", x: 438, y: 486, by: "You" },
  { id: "desk", kind: "clue", text: "Signups on laptops fell just as much", source: "Weekly numbers", x: 566, y: 296, by: "Skeptic" },
  { id: "exit", kind: "clue", text: "More people leave on the pricing page", source: "Page visits", x: 784, y: 352, by: "Sleuth" },
  { id: "chat", kind: "clue", text: "“Too expensive now” came up in three calls", source: "Sales notes", x: 690, y: 500, by: "You" },
  { id: "hols", kind: "clue", text: "Monday was a holiday", source: "Calendar", x: 24, y: 440, by: "You" },
];
const ties: NewTie[] = [
  { id: "s1", clue: "log", theory: "form", side: "for", doubt: { by: "Skeptic", why: "All 214 came from our own test account." } },
  { id: "s2", clue: "mail", theory: "form", side: "for" },
  { id: "s3", clue: "desk", theory: "form", side: "against" },
  { id: "s4", clue: "exit", theory: "price", side: "for" },
  { id: "s5", clue: "chat", theory: "price", side: "for" },
  { id: "s6", clue: "hols", theory: "week", side: "for" },
];

export const SAMPLE: Board = apply(NO_BOARD, [
  { do: "start", question: "Why did signups drop last week?" },
  ...cards.map((card) => ({ do: "pin" as const, card })),
  ...ties.map((tie) => ({ do: "tie" as const, tie })),
]);
