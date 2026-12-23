/** Where the screen is: three lists, and what opens from them. As one short id, for a page's address. */
export type Place = { readonly at: "forms" | "library" | "documents" | "reply" } | { readonly at: "load"; readonly into: "form" | "library" } | { readonly at: "form"; readonly id: string; readonly item?: string } | { readonly at: "answer"; readonly id: string };
export type Go = (place: Place) => void;

/** `undefined` is the first list. */
export function addressOf(place: Place): string | undefined {
  if (place.at === "forms") return undefined;
  if (place.at === "load") return place.into === "form" ? "load" : "load-answers";
  if (place.at === "answer") return `answer.${place.id}`;
  if (place.at === "form") return ["form", place.id, place.item].filter((part) => part !== undefined).join(".");
  return place.at;
}
/** An address nobody made here shows the first list. */
export function placeAt(address: string | undefined): Place {
  if (address === "library" || address === "documents" || address === "reply") return { at: address };
  if (address === "load" || address === "load-answers") return { at: "load", into: address === "load" ? "form" : "library" };
  const [kind, id, item] = (address ?? "").split(".");
  if (kind === "answer" && id) return { at: "answer", id };
  if (kind === "form" && id) return { at: "form", id, ...(item ? { item } : {}) };
  return { at: "forms" };
}
