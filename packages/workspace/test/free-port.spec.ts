/**
 * `freePort`: a port nothing listens on, the one asked for when it is free. A server that restarts
 * keeps the address its page was opened at, and moves only when something else took the port.
 */
import { createServer, type Server } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { freePort } from "../src/index";

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

describe("freePort", () => {
  it("takes the port asked for when it is free, and another when something listens on it", async () => {
    const taken = createServer();
    servers.push(taken);
    await new Promise<void>((resolve) => taken.listen(0, "127.0.0.1", resolve));
    const port = (taken.address() as { port: number }).port;
    const other = await freePort(port);
    expect(other).not.toBe(port);
    expect(await freePort(other)).toBe(other);
  });
});
