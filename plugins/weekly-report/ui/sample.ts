/** A made-up week of a made-up booking app. */
import { DAY, endOf, kindOf, type Merged, type Report } from "./rules";

const TITLES: Readonly<Record<number, string>> = {
  412: "feat(calendar): drag a booking to another day",
  409: "feat(calendar): warn before a move that clashes",
  405: "feat(export): bookings as a spreadsheet",
  411: "fix(mail): one reminder for each booking",
  403: "fix(login): stay signed in after an update",
  398: "Remove the old weekly view",
  414: "fix(calendar): a clash message names both rooms",
  407: "spec: recurring bookings",
  401: "test(calendar): moving across the end of a month",
  400: "test(mail): a reminder at midnight",
  396: "docs: how to import rooms",
  395: "chore: update the build tools",
};
const merged: readonly Merged[] = Object.entries(TITLES).map(([n, title]) => ({ n: Number(n), title, kind: kindOf(title) }));

export const sampleReport = (week: string): Report => {
  const at = endOf(week) + 9 * 3_600_000;
  return {
    repository: "sample/bookings",
    week,
    branch: "main",
    at,
    merged,
    total: merged.length,
    aside: [],
    asideTotal: 0,
    lines: [
      { section: "can", text: "Move a booking by dragging it to another day, with a warning when the room is taken", pulls: [412, 409] },
      { section: "can", text: "Download bookings as a spreadsheet, for one room or all of them", pulls: [405] },
      { section: "fixed", text: "Some customers got the same reminder two or three times", pulls: [411] },
      { section: "fixed", text: "Everyone was signed out after each update", pulls: [403] },
      { section: "careful", text: "The old weekly view is gone, and links to it now open the calendar", pulls: [398] },
    ],
    open: { total: 9, drafts: 4, still: [{ n: 371, title: "Pay by invoice", since: at - 19 * DAY }, { n: 384, title: "Show rooms on a map", since: at - 11 * DAY }], stillTotal: 2 },
    wording: "model",
    partial: false,
  };
};
