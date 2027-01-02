/** Finds the web apps running on this computer, by asking the ports they usually use. */

const PORTS = [3000, 3001, 3002, 3003, 3004, 3005, 3100, 3333, 4000, 4173, 4200, 4321, 5000, 5001, 5173, 5174, 5175, 5500, 6006, 7000, 8000, 8080, 8081, 8088, 8888, 9000, 1313, 1420, 2368];

export interface Running {
  readonly url: string;
  /** The page's own title, else empty. */
  readonly title: string;
}

async function at(port: number): Promise<Running | undefined> {
  const url = `http://localhost:${port}/`;
  try {
    const answer = await fetch(url, { headers: { accept: "text/html" }, signal: AbortSignal.timeout(1_500) });
    if (!(answer.headers.get("content-type") ?? "").includes("text/html")) return void (await answer.body?.cancel());
    // The title is near the top. A page that streams for ever is not read to its end.
    let text = "";
    const reader = answer.body!.getReader();
    const decoder = new TextDecoder();
    while (text.length < 60_000 && !/<\/title>/i.test(text)) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    await reader.cancel();
    const title = /<title[^>]*>([^<]*)/i.exec(text)?.[1] ?? "";
    return { url, title: title.replace(/&amp;/g, "&").replace(/\s+/g, " ").trim().slice(0, 80) };
  } catch {
    return undefined;
  }
}

export const running = async (): Promise<Running[]> => (await Promise.all(PORTS.map(at))).filter((one) => one !== undefined);
