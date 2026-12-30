/**
 * The DevTool's reads of stored resources name one record exactly: a flow, a
 * name or a storage key with a `/`, a space or a `&` in it must reach the
 * server as one value, or the read answers for another record.
 */
import { describe, expect, it } from "vitest";
import { createClient } from "../src";

describe("client.debug stored reads", () => {
  it("sends each address part as one encoded value, with the caller", async () => {
    const seen: URL[] = [];
    const client = createClient({
      userId: "ann",
      fetcher: async (input) => {
        seen.push(new URL(String(input), "http://host"));
        return new Response(JSON.stringify({ items: [], nextCursor: null }), { headers: { "content-type": "application/json" } });
      }
    });

    await client.debug.listStored();
    await client.debug.listStoredRecords("hired/one", "my notes", { limit: 5, cursor: "abc", topic: "a&b" });
    await client.debug.fetchStoredRecord("alpha", "notes", "notes/a & b");
    await client.debug.fetchStoredContent("alpha", "notes", "notes/a & b");

    expect(seen.map((url) => url.pathname)).toEqual([
      "/api/flows/debug/resources",
      "/api/flows/debug/resources/hired%2Fone/my%20notes/items",
      "/api/flows/debug/resources/alpha/notes/record",
      "/api/flows/debug/resources/alpha/notes/content"
    ]);
    expect(seen.map((url) => Object.fromEntries(url.searchParams))).toEqual([
      { userId: "ann" },
      { userId: "ann", limit: "5", cursor: "abc", topic: "a&b" },
      { userId: "ann", key: "notes/a & b" },
      { userId: "ann", key: "notes/a & b" }
    ]);
  });
});
