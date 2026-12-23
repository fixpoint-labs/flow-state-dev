/** What the server's views answer with. Types only, so a test can read them without the screens. */
import type { Choice, Known, Library, Questionnaire, Tally } from "./rules";

export interface Line extends Tally {
  readonly id: string;
  readonly name: string;
  readonly customer: string;
  readonly due: string | null;
  readonly at: number;
  readonly sentAt: number | null;
  readonly running: boolean;
}
export interface Moved {
  readonly questionnaire: string;
  readonly name: string;
  readonly customer: string;
  readonly item: string;
  readonly question: string;
  readonly was: { readonly choice: Choice; readonly answer: string };
  readonly now: { readonly choice: Choice; readonly answer: string } | null;
  readonly version: number;
}
export interface Home {
  readonly today: string;
  /** The model that reads the documents, by name. */
  readonly model: string;
  readonly library: Library;
  readonly questionnaires: readonly Line[];
  readonly moved: readonly Moved[];
  /** Where each library answer was used. */
  readonly uses: Readonly<Record<string, readonly { readonly id: string; readonly name: string; readonly customer: string; readonly sent: boolean }[]>>;
}
export interface One {
  readonly today: string;
  readonly owner: string;
  readonly months: number;
  readonly questionnaire: Questionnaire | null;
  readonly running: boolean;
  readonly known: readonly Known[];
}
export interface Waiting {
  readonly open: readonly { readonly id: string; readonly name: string; readonly customer: string; readonly left: number; readonly gaps: number; readonly running: boolean }[];
  readonly moved: number;
  readonly review: number;
  readonly empty: boolean;
}
