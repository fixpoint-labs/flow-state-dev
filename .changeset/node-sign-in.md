---
"@flow-state-dev/node": patch
---

`@flow-state-dev/node/sign-in` puts a password sign-in in front of a Node HTTP server (FIX-3155).

- **`createSignIn({ cookie, name, password, username?, secret?, secureCookie?, trustProxy? })`** returns `handle(req, res)` (answers `GET`/`POST /sign-in` and `POST /sign-out`, sends a page load that isn't signed in to the sign-in page and answers anything else 401; `true` when it answered), `signedIn(req)` for an upgrade, and `strip(headers)`, which takes the session cookie off before the server behind sees a request. Leave `username` out to ask for the password alone. The cookie is `HttpOnly`, `SameSite=Lax`, signed with HMAC-SHA256 over the user name, a digest of the password and its expiry, lasts seven days, and is `Secure` over HTTPS (`x-forwarded-proto`) or with `secureCookie`. A new password signs everyone out.
- **Guessing is slow**: after five failures from one address (an IPv6 address counts as its /64) each further attempt waits twice as long, up to 15 minutes; past 60 failures a minute across all addresses, an address that has failed within that minute waits it out. The address is the socket's. With `trustProxy`, a request whose socket is loopback counts against the last `X-Forwarded-For` hop instead, for a reverse proxy on the same machine.
