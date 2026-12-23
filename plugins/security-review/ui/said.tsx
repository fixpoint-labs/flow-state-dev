/** A model's words, with the names it put in backticks drawn as code. Text only: nothing in it becomes markup. */
import { SPANS } from "./words";

export function Said({ children }: { children: string }) {
  return children.split(SPANS).map((part, at) => (at % 2 === 1 ? <code key={at}>{part}</code> : part));
}
