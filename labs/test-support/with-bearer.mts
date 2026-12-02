/**
 * A fetch that carries a bearer, for the labs' tests and the goals that call a
 * lab as its operator, with the credential its start minted.
 */

/**
 * `fetcher` with `Authorization: Bearer <bearer>` on each call that doesn't
 * set its own. An empty `bearer` (a host that declares none) sends calls as given.
 */
export function withBearer(fetcher: typeof globalThis.fetch, bearer: string): typeof globalThis.fetch {
  if (bearer === "") return fetcher;
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (!headers.has("authorization")) headers.set("authorization", `Bearer ${bearer}`);
    return fetcher(input, { ...init, headers });
  }) as typeof globalThis.fetch;
}
