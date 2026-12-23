/** The sample on the first screen. It is made up, lives in the page only, and is never stored. */
import { apply, type Board, EMPTY, type NewEvidence } from "./rules";

const answers = [
  { id: "form", text: "The new signup form is broken" },
  { id: "price", text: "The price change put people off" },
  { id: "week", text: "It was only a slow week" },
];
const evidence: NewEvidence[] = [
  { id: "log", text: "214 failed signups in the error log", source: "Error log, Tuesday", quote: "signup failed: 214 today", weight: "strong", by: "Analyst", marks: { form: "for", week: "against" }, doubt: { by: "Analyst", why: "All 214 come from one address, our own test account." } },
  { id: "exit", text: "Twice as many people leave on the pricing page", source: "Page visits, last 14 days", quote: "Pricing, exits: 31% before, 62% after", weight: "strong", by: "Analyst", marks: { price: "for", week: "against" } },
  { id: "mail", text: "Two people wrote that the button does nothing", source: "Support inbox", by: "You", marks: { form: "for" } },
  { id: "both", text: "Signups fell on laptops and phones alike", source: "Weekly numbers", quote: "Laptop 410 to 250, phone 380 to 240", by: "Analyst", marks: { form: "for" } },
  { id: "holiday", text: "Monday was a holiday", source: "Calendar", by: "You", marks: { week: "for" } },
];

export const SAMPLE: Board = apply(EMPTY, [{ do: "open", id: "sample", text: "Why did signups drop last week?" }, ...answers.map((answer) => ({ do: "addAnswer" as const, question: "sample", answer })), ...evidence.map((piece) => ({ do: "addEvidence" as const, question: "sample", evidence: piece }))]);
