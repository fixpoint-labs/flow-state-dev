/**
 * The time and size bounds of the built-in providers' fetch, against a real
 * HTTP server through the real fetch and dispatcher.
 *
 * The server listens on loopback, which the policy refuses, so the socket's
 * lookup is swapped for one that sends every name there. Everything else —
 * the deadline, the signal, the streamed body — is the production path.
 */
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo, LookupFunction } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/public-url", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/public-url")>();
  const loopback: LookupFunction = (_hostname, options, callback) => {
    if (options.all) callback(null, [{ address: "127.0.0.1", family: 4 }]);
    else callback(null, "127.0.0.1", 4);
  };
  return { ...original, publicAddressLookup: loopback };
});

const { fetchValidated, ResponseTooLargeError } = await import(
  "../src/fetch-validated"
);

const routes: Record<string, (res: ServerResponse, accept: string) => void> = {
  // Binary bytes, as a registry's tarball is, after the Accept header the request sent.
  "/bytes": (res, accept) => {
    res.writeHead(200, { "content-type": "application/octet-stream" });
    res.end(Buffer.concat([Buffer.from(`${accept}\n`), Buffer.from([0x1f, 0x8b, 0x00, 0xff])]));
  },
  // Accepts the request and never answers.
  "/hang": () => {},
  // Sends headers and a first chunk, then stalls mid-body.
  "/trickle": (res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.write("<html>");
  },
  // Answers after a pause, so a deadline of zero would fail it.
  "/slow": (res) => {
    setTimeout(() => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<p>late</p>");
    }, 50);
  },
  "/big": (res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end("x".repeat(2048));
  },
  "/small": (res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<p>héllo</p>");
  },
};

let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((req, res) => routes[req.url ?? ""]?.(res, req.headers.accept ?? ""));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://site.test:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe("fetchValidated bounds", () => {
  it("returns a body under the cap intact", async () => {
    const { readBody, finalUrl } = await fetchValidated(`${base}/small`, { maxBytes: 1024 });

    expect(await readBody()).toBe("<p>héllo</p>");
    expect(finalUrl).toBe(`${base}/small`);
  });

  it("times out a server that never answers", async () => {
    await expect(fetchValidated(`${base}/hang`, { timeoutMs: 100 })).rejects.toMatchObject({
      name: "TimeoutError",
    });
  });

  it("times out a body that stalls after the headers", async () => {
    // The deadline covers reading the body, not just waiting for headers.
    const { readBody } = await fetchValidated(`${base}/trickle`, { timeoutMs: 100 });

    await expect(readBody()).rejects.toMatchObject({
      name: "TimeoutError",
    });
  });

  // `false` is how a fetch tool with no limit of its own reaches here; the tool's caller bounds it instead.
  it("sets no deadline when told there is none", async () => {
    const { readBody } = await fetchValidated(`${base}/slow`, { timeoutMs: false });

    expect(await readBody()).toBe("<p>late</p>");
  });

  it("leaves no abort listener on the caller's signal once the body is read", async () => {
    // With no deadline the caller's long-lived signal is used as is, so a
    // listener left per read would pile up for the whole run.
    const run = new AbortController();
    const { readBody } = await fetchValidated(`${base}/small`, { timeoutMs: false, signal: run.signal });
    // Watch only the body read, which is ours: the request itself is Node's fetch.
    const added = vi.spyOn(run.signal, "addEventListener");
    const removed = vi.spyOn(run.signal, "removeEventListener");
    await readBody();

    const abortAdds = added.mock.calls.filter(([type]) => type === "abort").length;
    const abortRemoves = removed.mock.calls.filter(([type]) => type === "abort").length;
    expect(abortAdds).toBeGreaterThan(0);
    expect(abortRemoves).toBe(abortAdds);
  });

  it("cuts off a body past the byte cap", async () => {
    const { readBody } = await fetchValidated(`${base}/big`, { maxBytes: 1024 });

    await expect(readBody()).rejects.toBeInstanceOf(
      ResponseTooLargeError,
    );
  });

  it("aborts when the run's signal aborts", async () => {
    const run = new AbortController();
    const pending = fetchValidated(`${base}/hang`, { signal: run.signal });
    setTimeout(() => run.abort(), 20);

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  // FIX-3337: a plugin dependency's tarball is bytes, fetched under the same policy as a page.
  it("reads a body as bytes, sending the Accept the caller named, and cuts bytes off past the cap", async () => {
    const { readBytes } = await fetchValidated(`${base}/bytes`, { accept: "application/octet-stream" });
    expect(Buffer.from(await readBytes())).toEqual(Buffer.concat([Buffer.from("application/octet-stream\n"), Buffer.from([0x1f, 0x8b, 0x00, 0xff])]));
    const capped = await fetchValidated(`${base}/bytes`, { accept: "application/octet-stream", maxBytes: 8 });
    await expect(capped.readBytes()).rejects.toBeInstanceOf(ResponseTooLargeError);
  });
});
