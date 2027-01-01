/**
 * Five readers each paged a collection across a user's sessions with their own
 * loop. The one they share must not lose rows: a page can come back empty
 * while more follow (its entries belong to sessions the caller isn't
 * answered), so a loop that ends on an empty page drops the rest.
 */
import { describe, expect, it } from "vitest";
import { entriesAcrossSessions } from "../src/helpers/entries-across-sessions";
import type { AcrossSessionsListQuery } from "../src/types";

const entry = (id: string) => ({ session: `s-${id}`, key: `notes/${id}`, value: { id } });

/** A reach whose `notes` answer these pages in turn, and the queries they were asked with. */
function reachOf(pages: string[][]) {
  const asked: AcrossSessionsListQuery[] = [];
  const list = async (query: AcrossSessionsListQuery = {}) => {
    asked.push(query);
    const at = Number(query.after ?? 0);
    return { entries: pages[at]!.map(entry), ...(at + 1 < pages.length ? { next: String(at + 1) } : {}) };
  };
  return { asked, reach: { acrossSessions: () => ({ notes: { list } }) } };
}

describe("entriesAcrossSessions", () => {
  it("reads every page, past an empty one, with the same filter", async () => {
    const { reach, asked } = reachOf([["a", "b"], [], ["c"]]);
    const where = { index: "phase", value: "open" };
    expect((await entriesAcrossSessions(reach, "notes", where)).map((found) => found.key)).toEqual(["notes/a", "notes/b", "notes/c"]);
    expect(asked).toEqual([{ where }, { where, after: "1" }, { where, after: "2" }]);
  });

  it("stops asking once it has enough", async () => {
    const { reach, asked } = reachOf([["a"], ["b"], ["c"]]);
    await entriesAcrossSessions(reach, "notes", undefined, 2);
    expect(asked).toHaveLength(2);
  });

  it("answers none for a collection the flow does not install", async () => {
    expect(await entriesAcrossSessions(reachOf([]).reach, "missing")).toEqual([]);
  });
});
