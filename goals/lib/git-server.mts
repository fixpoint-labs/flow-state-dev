/**
 * A git server over https on this machine: `git http-backend` behind a
 * self-signed certificate, serving the bare repositories under one folder.
 * Git reaches it through the certificate (`GIT_SSL_CAINFO` set to `ca`), so a
 * goal can add a plugin from a real git URL with nothing in `add` patched.
 * Every request's header names are kept in `headers`, for a leg that asks
 * what the client sent.
 */
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

/** A running server: its base URL, the certificate git must trust, the header names it saw, and how to stop it. */
export interface GitServer {
  readonly url: string;
  readonly ca: string;
  readonly headers: string[];
  close(): void;
}

/** Serve the bare repositories under `repos` over https on 127.0.0.1, its key and certificate written under `tmp`. */
export async function gitServer(repos: string, tmp: string): Promise<GitServer> {
  const headers: string[] = [];
  const key = join(tmp, "tls-key.pem");
  const ca = join(tmp, "tls-cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", ca, "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });
  const server = createServer({ key: readFileSync(key), cert: readFileSync(ca) }, (req, res) => {
    const url = new URL(req.url ?? "/", "https://127.0.0.1");
    headers.push(...Object.keys(req.headers));
    const cgi = spawn("git", ["http-backend"], {
      env: {
        PATH: process.env.PATH,
        GIT_PROJECT_ROOT: repos,
        GIT_HTTP_EXPORT_ALL: "1",
        PATH_INFO: url.pathname,
        QUERY_STRING: url.search.slice(1),
        REQUEST_METHOD: req.method ?? "GET",
        CONTENT_TYPE: req.headers["content-type"] ?? "",
        HTTP_CONTENT_ENCODING: String(req.headers["content-encoding"] ?? ""),
        GIT_PROTOCOL: String(req.headers["git-protocol"] ?? ""),
        REMOTE_ADDR: "127.0.0.1",
      },
    });
    req.pipe(cgi.stdin);
    let head = Buffer.alloc(0);
    let body = false;
    cgi.stdout.on("data", (chunk: Buffer) => {
      if (body) return void res.write(chunk);
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) return;
      let status = 200;
      for (const line of head.subarray(0, end).toString().split("\r\n")) {
        const [name, ...rest] = line.split(":");
        if (name!.toLowerCase() === "status") status = Number.parseInt(rest.join(":").trim(), 10);
        else res.setHeader(name!, rest.join(":").trim());
      }
      res.writeHead(status);
      res.write(head.subarray(end + 4));
      body = true;
    });
    cgi.stdout.on("end", () => res.end());
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { url: `https://127.0.0.1:${(server.address() as AddressInfo).port}`, ca, headers, close: () => server.close() };
}
