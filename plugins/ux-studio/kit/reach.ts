/**
 * What the browser that photographs an app can reach: this computer and the open web, never a private
 * network or a cloud's own addresses. Whoever is signed in names the page, and the browser runs where
 * Workstation runs. The browser has no other way out than this, so redirects and a page's own requests are held to it too.
 */
import { lookup } from "node:dns/promises";
import { BlockList, connect, createServer, isIPv6, type LookupFunction, type Socket } from "node:net";

/** Where an address is. `nowhere`: its name isn't known. */
export type Where = "here" | "web" | "private" | "nowhere";

const HERE = new BlockList();
HERE.addSubnet("127.0.0.0", 8);
HERE.addAddress("0.0.0.0");
HERE.addAddress("::1", "ipv6");
const WEB6 = new BlockList();
WEB6.addSubnet("2000::", 3, "ipv6");
/** What isn't the open web: private, link-local (a cloud's metadata), shared, reserved, multicast, and IPv6 that wraps an IPv4 address. */
const CLOSED = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]] as const) CLOSED.addSubnet(net, bits);
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) CLOSED.addSubnet(net, bits, "ipv6");

export function whereIs(address: string): Where {
  const family = isIPv6(address) ? "ipv6" : "ipv4";
  if (HERE.check(address, family)) return "here";
  return CLOSED.check(address, family) || (family === "ipv6" && !WEB6.check(address, family)) ? "private" : "web";
}

interface Found {
  readonly where: Where;
  readonly addresses: readonly { address: string; family: number }[];
}
async function find(host: string): Promise<Found> {
  // Browsers take these for this computer without asking anybody.
  const local = /^(.+\.)?localhost$/i.test(host);
  const addresses = local ? [{ address: "127.0.0.1", family: 4 }, { address: "::1", family: 6 }] : await lookup(host, { all: true, verbatim: true }).catch(() => []);
  const all = new Set(addresses.map(({ address }) => whereIs(address)));
  // A name that is in two places at once is neither's.
  return { addresses, where: all.size === 0 ? "nowhere" : all.size === 1 ? [...all][0]! : "private" };
}

export interface Way {
  /** The flags that leave a browser this way out and no other. */
  readonly flags: readonly string[];
  where(host: string): Promise<Where>;
  /** Whether the page that was asked for is on this computer: only then may it reach others here. */
  local: boolean;
  allows(where: Where): boolean;
  /** The browser goes on to the web: from here on it reaches nothing on this computer, over an open connection either. */
  leave(): void;
  close(): void;
}

/** Open a way out for one browser: a SOCKS5 proxy on this computer that looks up, checks and connects by itself. */
export async function openWay(): Promise<Way> {
  // Looked up once: a name can't pass the check with one address and be opened at another.
  const known = new Map<string, Promise<Found>>();
  const look = (named: string): Promise<Found> => {
    const host = named.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
    const there = known.get(host) ?? find(host);
    known.set(host, there);
    return there;
  };
  const open = new Set<Socket>();
  const toHere = new Set<Socket>();
  const hold = (socket: Socket) => {
    open.add(socket);
    socket.on("close", () => open.delete(socket)).on("error", () => socket.destroy());
    return socket;
  };
  const serve = async (from: Socket): Promise<void> => {
    /** The next `size` bytes the browser sends. */
    const take = async (size: number): Promise<Buffer> => {
      for (;;) {
        const bytes = from.read(size) as Buffer | null;
        if (bytes !== null) return bytes;
        if (from.destroyed || from.readableEnded) throw new Error("closed");
        await new Promise<void>((done) => {
          const next = () => {
            from.off("readable", next).off("close", next).off("end", next);
            done();
          };
          from.on("readable", next).on("close", next).on("end", next);
        });
      }
    };
    const greeting = await take(2);
    await take(greeting[1]!);
    from.write(Buffer.from([5, 0]));
    const asked = await take(4);
    const answer = (code: number) => from.write(Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]));
    const kind = asked[3]!;
    const bytes = await take(kind === 1 ? 4 : kind === 4 ? 16 : (await take(1))[0]!);
    const host = kind === 1 ? bytes.join(".") : kind === 4 ? bytes.toString("hex").match(/.{4}/g)!.join(":") : bytes.toString("latin1");
    const port = (await take(2)).readUInt16BE();
    const { where, addresses } = await look(host);
    if (asked[1] !== 1 || !way.allows(where)) {
      answer(2);
      from.end();
      return;
    }
    const checked: LookupFunction = (_host, _options, done) => done(null, addresses as { address: string; family: number }[]);
    // Any name will do: the addresses are the ones that were checked.
    const to = hold(connect({ host: "checked.invalid", port, lookup: checked, autoSelectFamily: true }));
    if (where === "here") for (const socket of [from, to]) toHere.add(socket.on("close", () => toHere.delete(socket)));
    let answered = false;
    to.once("connect", () => {
      answered = true;
      answer(0);
      from.pipe(to).pipe(from);
    });
    to.once("error", () => {
      if (!answered) answer(5);
      from.end();
    });
    from.once("close", () => to.destroy());
  };
  const server = createServer((socket) => void serve(hold(socket)).catch(() => socket.destroy()));
  await new Promise<void>((done, failed) => server.once("error", failed).listen(0, "127.0.0.1", done));
  const way: Way = {
    // Without the second flag a browser goes to this computer's own addresses by itself.
    flags: [`--proxy-server=socks5://127.0.0.1:${(server.address() as { port: number }).port}`, "--proxy-bypass-list=<-loopback>"],
    where: async (host) => (await look(host)).where,
    local: false,
    allows: (where) => where === "web" || (where === "here" && way.local),
    leave: () => {
      way.local = false;
      for (const socket of toHere) socket.destroy();
    },
    close: () => {
      server.close();
      for (const socket of open) socket.destroy();
    },
  };
  return way;
}
