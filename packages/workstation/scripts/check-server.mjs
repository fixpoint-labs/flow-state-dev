#!/usr/bin/env node
/**
 * Check a Workstation server install from outside, as a person's browser meets it: `flow-state serve`
 * in the Docker image, or under systemd from `install.sh`.
 *
 *     node scripts/check-server.mjs <url> <password>
 *
 * Waits for `/healthz`, then checks that nothing passes without signing in, that the password
 * signs in, and that once signed in the page and the flow API answer, the page names its user, and
 * the server takes that user as the caller. Prints `server: ok` or the first thing that failed, and
 * exits non-zero then. No dependencies: plain Node.
 */
const [url, password] = process.argv.slice(2);
if (url === undefined || password === undefined) {
  console.error("usage: node scripts/check-server.mjs <url> <password>");
  process.exit(2);
}
const at = (path) => new URL(path, url);
const fail = (step, detail) => {
  console.error(`server: FAIL at ${step}: ${detail}`);
  process.exit(1);
};

const deadline = Date.now() + 180_000;
for (;;) {
  const health = await fetch(at("healthz")).catch(() => undefined);
  if (health?.status === 200) break;
  if (Date.now() > deadline) fail("healthz", `no 200 within 3 minutes (last: ${health?.status ?? "no answer"})`);
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

const page = await fetch(url, { headers: { accept: "text/html" }, redirect: "manual" });
if (page.status !== 302 || !page.headers.get("location")?.startsWith("/sign-in")) fail("signed out", `/ answered ${page.status}, not a redirect to /sign-in`);
const api = await fetch(at("api/flows"));
if (api.status !== 401) fail("signed out", `/api/flows answered ${api.status}, not 401`);
const wrong = await fetch(at("sign-in"), { method: "POST", body: new URLSearchParams({ password: `${password}-not`, next: "/" }), redirect: "manual" });
if (wrong.status !== 401) fail("wrong password", `answered ${wrong.status}, not 401`);

const signedIn = await fetch(at("sign-in"), { method: "POST", body: new URLSearchParams({ password, next: "/" }), redirect: "manual" });
const cookie = signedIn.headers.get("set-cookie")?.split(";")[0];
if (signedIn.status !== 303 || cookie === undefined) fail("sign in", `answered ${signedIn.status}${cookie === undefined ? " with no cookie" : ""}`);
const app = await fetch(url, { headers: { accept: "text/html", cookie } });
const html = await app.text();
if (app.status !== 200 || !html.includes('name="workstation-sign-in"')) fail("page", `answered ${app.status}${app.status === 200 ? " without the sign-in meta tag" : ""}`);
const flows = await fetch(at("api/flows"), { headers: { cookie } });
if (flows.status !== 200) fail("api", `/api/flows answered ${flows.status}`);
// The page calls as the user it was served for. A page that names none, or someone the server doesn't
// take the caller to be, opens on "Can't reach the lab" with every request refused (FIX-3245).
const config = /window\.__FSD_DEVTOOL_CONFIG__ = (\{.*?\});<\/script>/.exec(html)?.[1];
const user = config === undefined ? undefined : JSON.parse(config).userId;
if (typeof user !== "string" || user === "") fail("page user", "the page names no user, so it calls as the DevTool's default one");
const own = await fetch(at(`api/flows/users/${encodeURIComponent(user)}/interrupted-requests`), { headers: { cookie } });
if (own.status !== 200) fail("page user", `the server answered ${own.status} to "${user}", the user its own page names`);
console.log(`server: ok (${url} signs in, then serves the page as "${user}" and /api/flows)`);
