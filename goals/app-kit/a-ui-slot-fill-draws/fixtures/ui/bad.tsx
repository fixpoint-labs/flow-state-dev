/** A fill with a bug: it throws as it draws. */
export default function Bad(): never {
  throw new Error("the bad fill threw on purpose");
}
