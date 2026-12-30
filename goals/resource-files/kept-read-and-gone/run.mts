/**
 * Goal check for a resource that holds a file: what one server saves, another
 * that shares only the stores serves byte for byte, to whoever may read the
 * resource and nobody else, until the resource goes. Legs, signal and controls
 * are in goal.md.
 *
 * Run: pnpm tsx goals/resource-files/kept-read-and-gone/run.mts
 * Controls: GOAL_CONTROL=as-text | kept-by-hand | no-disk-check (`--list` prints the tags each must fail)
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import Database from "better-sqlite3";
import { build } from "esbuild";
import { createClient } from "@flow-state-dev/client";
import { checkoutFor } from "../../lib/checkout.mts";
import { goal } from "../../lib/goal.mts";
import { REPO_ROOT } from "../../lib/index.mts";
import { forkPeer } from "../../lib/peers.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { bytesOf, type Made } from "./input.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
/** The last commit on main before a resource could hold a file. */
const BEFORE = "7b7f90dbe";

type Who = { user: string; org: string; session: string; tenant?: string };
type Place = { in: "mine" | "team" | "own"; key: string };
type Answer = { status: number; bytes: Uint8Array; type: string | null; disposition: string | null; nosniff: boolean };

const headersOf = (who: Who) => ({ "x-user": who.user, "x-org": who.org, ...(who.tenant !== undefined ? { "x-tenant-id": who.tenant } : {}) });

/** A person at one server. */
function at(origin: string, who: Who) {
  const client = createClient({
    userId: who.user,
    baseUrl: origin,
    fetcher: (input, init) => {
      const headers = new Headers(init?.headers);
      for (const [name, value] of Object.entries(headersOf(who))) headers.set(name, value);
      return fetch(input, { ...init, headers });
    },
  });
  const act = async <T,>(flow: "saver" | "cleaner", action: string, input: object): Promise<T> => {
    // A session belongs to one flow.
    const sessionId = flow === "saver" ? who.session : `${who.session}-clean`;
    const sent = await client.flow(flow).send(action, input, { sessionId });
    const result = await sent.result();
    if (result.status !== "completed") throw new Error(`${flow}.${action}: ${result.status} ${result.error?.message ?? ""}`);
    return result.output as T;
  };
  const get = async (path: string): Promise<Answer> => {
    const response = await fetch(`${origin}/api/flows/${path}`, { headers: headersOf(who) });
    return {
      status: response.status,
      bytes: new Uint8Array(await response.arrayBuffer()),
      type: response.headers.get("content-type"),
      disposition: response.headers.get("content-disposition"),
      nosniff: response.headers.get("x-content-type-options") === "nosniff",
    };
  };
  return {
    client,
    /** Save `file`; the error's code, or null when it saved. */
    save: async (place: Place, file: Made) => (await act<{ code: string | null }>("saver", "save", { ...place, file })).code,
    keep: async (file: Made) => (await act<{ code: string | null }>("saver", "keep", { file })).code,
    remove: (place: Place) => act("cleaner", "remove", place),
    /** Start the person's session, so a read is refused for who asks and not for a missing session. */
    open: () => act("cleaner", "remove", { in: "mine", key: "nothing" }).then(() => client.flow("saver").createSession({ sessionId: who.session })),
    get,
    /**
     * The entry's file, over HTTP. Under a control nothing is served as a file,
     * so it is read the way an app had to: the text, or the attachment it names.
     */
    read: async ({ in: ref, key }: Place, session = who.session): Promise<Answer> => {
      const entry = `sessions/${session}/resources/${ref}/${key}`;
      const file = await get(`${entry}/file`);
      if (file.status !== 404) return file;
      const text = await get(`${entry}/content`);
      const content = text.status === 200 ? ((JSON.parse(Buffer.from(text.bytes).toString("utf8")) as { content: string | null }).content ?? null) : null;
      if (content === null) return file;
      return content.startsWith("fsd-blob:") ? get(`blobs/${content.slice("fsd-blob:".length)}`) : { ...text, bytes: new Uint8Array(Buffer.from(content, "utf8")) };
    },
  };
}

const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;
const bare = (type: string | null) => type?.split(";")[0] ?? null;

await goal("resource-files › it is kept, read and gone with its resource", { model: "n/a", issue: "FIX-367" })
  .control("as-text", { mustFail: ["a:same-bytes"], legs: ["a"] })
  .control("kept-by-hand", { mustFail: ["b:org-member", "e:entry", "e:session"], legs: ["b", "e"] })
  .control("no-disk-check", {
    patches: [{ module: "packages/engine/src/blobs/host-disk.ts", from: "if \\(hostDisk === (undefined|void 0) \\|\\| hostDisk\\.persists \\|\\| !blobs\\.local\\) return (undefined|void 0);", to: "return undefined;" }],
    mustFail: ["f:refused", "f:kept-refused", "f:nothing-added"],
    legs: ["f"],
  })
  .setup(async ({ scratch, defer, control }) => {
    const run = randomUUID().slice(0, 8);
    const db = join(scratch, "app.db");
    const blobDir = join(scratch, "blobs");
    const staticDir = join(scratch, "page");
    for (const dir of [blobDir, staticDir]) mkdirSync(dir, { recursive: true });

    // Text saved by the old code, over the file the servers open next. Only the page reads it.
    const old = { key: "note", text: `an old note, ${run}: é 🎈` };
    if (control === "") {
      const { root } = checkoutFor(BEFORE, "resource-files");
      const wrote = spawnSync(join(REPO_ROOT, "node_modules/.bin/tsx"), [join(HERE, "before.mts")], {
        env: { ...process.env, OLD_ROOT: root, GOAL_DB: db, BEFORE: JSON.stringify({ userId: `ada-${run}`, orgId: `acme-${run}`, ...old }) },
        encoding: "utf8",
      });
      if (wrote.status !== 0) throw new Error(`setup: ${wrote.stderr.slice(-1500)}`);
      await build({ entryPoints: [join(HERE, "page.ts")], bundle: true, format: "esm", outfile: join(staticDir, "page.js"), logLevel: "error" });
      writeFileSync(join(staticDir, "index.html"), `<!doctype html><title>Files</title><img alt=""><pre></pre><script type="module" src="/page.js"></script>`);
    }

    const store = await forkPeer(join(HERE, "blob-process.mts"), "blob store", { BLOB_DIR: blobDir });
    defer(() => store.stop());
    const env = { MODE: "shared", GOAL_DB: db, BLOB_URL: `http://127.0.0.1:${await store.call<number>("port")}`, STATIC_DIR: staticDir };
    // One at a time: the first makes the tables.
    const servers = [await forkPeer(join(HERE, "server.mts"), "server A", env), await forkPeer(join(HERE, "server.mts"), "server B", env)];
    const origins: string[] = [];
    for (const server of servers) {
      defer(() => server.stop());
      origins.push(`http://127.0.0.1:${await server.call<number>("port")}`);
    }
    const [A, B] = origins as [string, string];

    const ada: Who = { user: `ada-${run}`, org: `acme-${run}`, session: `ada-1-${run}` };
    const made = (name: string, mediaType: string, size: number): Made => ({ seed: `${run}/${name}`, mediaType, filename: name, size });
    await at(A, ada).open();
    return { run, A, B, ada, made, old, held: () => store.call<number>("held") };
  })
  .leg("a", "every file comes back from the other server byte for byte, with its type", async ({ A, B, ada, made, check, equal, evidence }) => {
    const files = [
      made("shot.png", "image/png", 40_000),
      made("page.html", "text/html", 12_345),
      made("face.woff2", "font/woff2", 1),
      made("near-the-limit.bin", "application/octet-stream", 20 * 1024 * 1024 - 7),
    ];
    for (const file of files) {
      const place: Place = { in: "mine", key: `a/${file.filename}` };
      equal("saved", await at(A, ada).save(place, file), null, `saving ${file.filename}`);
      const back = await at(B, ada).read(place);
      const wanted = bytesOf(file);
      check("same-bytes", same(back.bytes, wanted) && bare(back.type) === file.mediaType, `${file.filename}: status ${back.status}, ${back.bytes.length} bytes as ${back.type}, wanted ${wanted.length} as ${file.mediaType}`);
      evidence(`${file.filename} saved on A, read on B: ${back.bytes.length} bytes, ${back.type}`);
    }
  })
  .leg("b", "whoever can read the resource can read its file, and nobody else", async ({ run, A, B, ada, made, check, evidence }) => {
    const file = made("team.png", "image/png", 5_000);
    const key = "b/team.png";
    for (const name of ["mine", "team", "own"] as const) await at(A, ada).save({ in: name, key }, file);
    const bo: Who = { ...ada, user: `bo-${run}`, session: `bo-1-${run}` };
    const elsewhere: Who = { ...ada, org: `other-${run}`, session: `ada-other-${run}` };
    const tenant: Who = { ...ada, tenant: `t-${run}` };
    for (const who of [bo, elsewhere, tenant]) await at(B, who).open();
    const wanted = bytesOf(file);
    const got = async (who: Who, place: Place, session?: string) => {
      const back = await at(B, who).read(place, session);
      return { ok: back.status === 200 && same(back.bytes, wanted), status: back.status };
    };

    const member = await got(bo, { in: "team", key });
    check("org-member", member.ok, `an org member who didn't save the org's file got ${member.status}`);
    // The same request, from its owner and from someone it isn't for.
    const own = [
      ["another user", { in: "mine", key }, ada, bo],
      ["the same user id in another org", { in: "mine", key }, ada, elsewhere],
      ["the same org file from another org", { in: "team", key }, ada, elsewhere],
      ["the same session id in another tenant", { in: "own", key }, ada, tenant],
    ] as const;
    for (const [whose, place, owner, other] of own) {
      const kept = await got(owner, place);
      check("owner", kept.ok, `${place.in}/${key}: its owner got ${kept.status}`);
      const refused = await got(other, place);
      check("refused", !refused.ok && refused.status >= 400, `${whose} read ${place.in}/${key}: ${refused.status}`);
      evidence(`${place.in}/${key}: owner ${kept.status}, ${whose} ${refused.status}`);
    }
    const inHers = await got(bo, { in: "team", key }, ada.session);
    check("refused", !inHers.ok, `another user read it through her session: ${inHers.status}`);
    evidence(`an org member who didn't save it: ${member.status}`);
  })
  .leg("c", "a file that could run in the app's origin arrives as a download", async ({ A, B, ada, made, check, evidence }) => {
    for (const [name, type] of [["art.svg", "image/svg+xml"], ["page.html", "text/html"], ["pic.png", "image/png"]] as const) {
      const place: Place = { in: "mine", key: `c/${name}` };
      await at(A, ada).save(place, made(name, type, 3_000));
      const back = await at(B, ada).read(place);
      const wanted = type === "image/png" ? "inline" : "attachment";
      check("safe", back.status === 200 && back.nosniff && back.disposition?.startsWith(wanted) === true, `${name}: ${back.status}, ${back.disposition}, nosniff ${back.nosniff}`);
      evidence(`${name}: ${back.disposition}`);
    }
  })
  .leg("d", "a second save replaces the first", async ({ A, B, ada, made, held, check, equal }) => {
    const place: Place = { in: "mine", key: "d/x.png" };
    const before = await held();
    await at(A, ada).save(place, made("one.png", "image/png", 4_000));
    const next = made("two.png", "image/png", 6_000);
    await at(B, ada).save(place, next);
    check("replaced", same((await at(A, ada).read(place)).bytes, bytesOf(next)), "the second file did not read back");
    equal("one-file", (await held()) - before, 1, "files stored for one entry saved twice");
  })
  .leg("e", "the file goes with its entry, whichever flow deletes it, and with its session", async ({ run, A, B, ada, made, held, check, equal, evidence }) => {
    for (const name of ["mine", "team"] as const) {
      const place: Place = { in: name, key: "e/x.png" };
      const before = await held();
      await at(A, ada).save(place, made(`${name}.png`, "image/png", 2_000));
      equal("stored", (await held()) - before, 1, `files stored for a saved ${name} entry`);
      await at(B, ada).remove(place);
      equal("entry", (await held()) - before, 0, `files left after another flow deleted the ${name} entry`);
      const back = await at(A, ada).read(place);
      check("unreadable", back.status === 404, `the deleted ${name} entry's file answered ${back.status}`);
    }
    const who: Who = { ...ada, session: `ada-2-${run}` };
    const before = await held();
    for (const key of ["e/1.png", "e/2.png"]) await at(A, who).save({ in: "own", key }, made(key, "image/png", 2_000));
    equal("stored", (await held()) - before, 2, "files stored for two session entries");
    await at(B, who).client.sessions.delete(who.session);
    equal("session", (await held()) - before, 0, "files left after the session was deleted");
    evidence("2 entries deleted by another flow on the other server, 1 session with 2 files deleted; none left stored");
  })
  .leg("f", "a host that wipes its disk refuses a file by name, and keeps nothing of it", async ({ run, scratch, defer, ada, made, equal, evidence }) => {
    const db = join(scratch, "wiped.db");
    const blobDir = join(scratch, "wiped-blobs");
    mkdirSync(blobDir, { recursive: true });
    const server = await forkPeer(join(HERE, "server.mts"), "server on Vercel", { MODE: "wiped", GOAL_DB: db, BLOB_DIR: blobDir });
    defer(() => server.stop());
    const she = at(`http://127.0.0.1:${await server.call<number>("port")}`, { ...ada, session: `ada-3-${run}` });
    const file = made("lost.png", "image/png", 2_000);
    equal("refused", await she.save({ in: "mine", key: "f/x.png" }, file), "attachments_unavailable", "saving a file in a resource");
    equal("kept-refused", await she.keep(file), "attachments_unavailable", "keeping a file for the user");
    const rows = new Database(db, { readonly: true });
    const stored = { rows: (rows.prepare("SELECT count(*) AS n FROM resource_content").get() as { n: number }).n, files: readdirSync(blobDir).filter((name) => name.endsWith(".bin")).length };
    rows.close();
    equal("nothing-added", stored, { rows: 0, files: 0 }, "what the refused saves left");
    evidence("both ways to keep a file refused with attachments_unavailable; 0 content rows, 0 files");
  })
  .leg("g", "a page on the shipped client shows the picture, and text the old code saved", async ({ run, A, B, ada, old, defer, equal, evidence }) => {
    const width = 11 + (Number.parseInt(run.slice(0, 2), 16) % 50);
    await at(A, ada).save({ in: "mine", key: "g/pic" }, { seed: `${run}/pic`, mediaType: "image/png", filename: "pic.png", width });
    const browser = await launchChromium();
    defer(() => browser.close());
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${B}/?${new URLSearchParams({ user: ada.user, org: ada.org, session: ada.session, picture: "g/pic", text: old.key })}`);
    await page.locator("body[data-ready=yes]").waitFor({ timeout: 15_000 }).catch(() => undefined);
    const seen = await page.evaluate(() => ({ width: document.querySelector("img")!.naturalWidth, height: document.querySelector("img")!.naturalHeight, text: document.querySelector("pre")!.textContent }));
    equal("seen", { width: seen.width, height: seen.height }, { width, height: 9 }, `the decoded picture (page errors: ${errors.join("; ") || "none"})`);
    equal("old-text", seen.text, old.text, "the text the old code saved");
    evidence(`Chromium decoded a ${seen.width}x${seen.height} picture; old text reads "${seen.text}"`);
  })
  .run();
