/** The office as a page of its own. Which of its two views is open is in the address, so a reload or a link lands on it. */
import { useMemo } from "react";
import { Office } from "./office";
import type { Links } from "./shared/page";

export default function MainPage({ item, openPage, ...links }: Links & { item?: string; openPage: (key: string, item?: string) => void }) {
  const page = useMemo(() => ({ view: item === "floor" ? "floor" : "work", onView: (view: string) => openPage("the-office", view === "floor" ? "floor" : undefined) }), [item, openPage]);
  return <Office page={page} {...links} />;
}
