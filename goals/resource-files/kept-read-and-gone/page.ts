/** A page on the shipped client: shows one picture entry and one text entry of the user's own. */
import { createClient } from "@flow-state-dev/client";

const query = new URLSearchParams(location.search);
const userId = query.get("user")!;
const session = query.get("session")!;
const client = createClient({
  userId,
  baseUrl: location.origin,
  fetcher: (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set("x-user", userId);
    headers.set("x-org", query.get("org")!);
    return fetch(input, { ...init, headers });
  },
});

const image = document.querySelector("img")!;
image.src = URL.createObjectURL(await client.resources.getCollectionResourceFile(session, "mine", query.get("picture")!));
await image.decode();
document.querySelector("pre")!.textContent = (await client.resources.getCollectionResourceContent(session, "mine", query.get("text")!)).content;
document.body.dataset.ready = "yes";
