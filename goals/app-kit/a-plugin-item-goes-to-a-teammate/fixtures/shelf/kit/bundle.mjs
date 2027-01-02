// goals/app-kit/a-plugin-item-goes-to-a-teammate/fixtures/shelf/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFlow, defineKit, defineResourceCollection, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
var WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", mentions: "workstation.mentions" } };
var book = z.object({ title: z.string(), text: z.string() });
var books = defineResourceCollection({ scope: "user", pattern: "shelf/books/*", flowIsolation: false, stateSchema: book, userVisible: true });
var resources = { books };
var idOf = (key) => key.split("/").pop();
var put = handler({
  name: "put",
  inputSchema: book.extend({ id: z.string() }),
  outputSchema: z.null(),
  resources,
  execute: async ({ id, ...state }, ctx) => {
    await ctx.resources.books.create(id, state);
    return null;
  }
});
var find = defineView({
  scope: "user",
  block: handler({
    name: "find",
    inputSchema: z.object({ words: z.string() }),
    outputSchema: z.array(z.object({ id: z.string(), title: z.string() })),
    resources,
    execute: async ({ words }, ctx) => (await ctx.resources.books.list()).map((ref) => ({ id: idOf(ref.path), title: ref.state.title })).filter(({ title }) => title.toLowerCase().includes(words.toLowerCase()))
  })
});
var read = defineView({
  scope: "user",
  block: handler({ name: "read", inputSchema: z.object({ id: z.string() }), outputSchema: book, resources, execute: async ({ id }, ctx) => (await ctx.resources.books.get(id)).state })
});
var index_default = defineKit({
  name: "shelf",
  requires: [WORKSTATION],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { shelf: { title: "Shelf", icon: "book-open", entry: join(dirname(fileURLToPath(import.meta.url)), "..", "ui", "page.tsx") } },
    [WORKSTATION.slots.mentions]: { books: { title: "Books", page: "shelf", find: "shelf-books/find", read: "shelf-books/read" } }
  }),
  install: () => ({
    flows: [
      defineFlow({ kind: "shelf", actions: { put: { inputSchema: put.inputSchema, block: put } } })({ id: "shelf" }),
      defineFlow({ kind: "shelf-books", actions: {}, views: { find, read } })({ id: "shelf-books" })
    ]
  })
});
export {
  index_default as default
};
