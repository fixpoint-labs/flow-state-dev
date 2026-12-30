/**
 * The HTML a host writes into every page it serves: extra `<meta>` tags, an
 * inline script, and the DevTool connection config
 * (`window.__FSD_DEVTOOL_CONFIG__`).
 *
 * `serve()` applies it to the `index.html`, any other `.html` file, and the SPA
 * fallback under `staticDir`. A page handler that renders its own index (a dev
 * server's middleware, say) applies the same transform, so there is one writer
 * and one loopback rule for the credential.
 */
import type { DevToolConnectionConfig } from "@flow-state-dev/engine/host";
import { isLoopbackHost } from "./sign-in";
import { injectDevtoolConfig, insertBeforeHeadClose } from "./devtool-config-injection";

/** Options for {@link createPageHtmlTransform}. */
export interface PageHtmlOptions {
  /** The host the server binds. Off loopback the DevTool config's token is never written. */
  host: string;
  /**
   * DevTool connection config (userId / bearer token). Written whole on a loopback host. On any
   * other host only the `userId` is, and only with `signedIn`.
   */
  devtoolConfig?: DevToolConnectionConfig;
  /** Whether the host signs callers in before it serves a page. Default `false`. */
  signedIn?: boolean;
  /** `<meta name content>` tags, written on any host. Not for secrets. */
  pageMeta?: Record<string, string>;
  /** Inline script body, written after the meta tags on any host. Not for secrets. */
  pageScript?: string;
}

/**
 * The part of a page's DevTool config this host may write. The bearer token stays on loopback. The
 * user's name is no secret from a caller who signed in, and a page that isn't told it calls as the
 * DevTool's default user, whom every per-user route refuses. With no sign-in the page stays unnamed:
 * a flow with no credential takes the name itself as proof.
 */
export function servedDevtoolConfig(
  options: Pick<PageHtmlOptions, "host" | "devtoolConfig" | "signedIn">,
): DevToolConnectionConfig | undefined {
  const { host, devtoolConfig, signedIn } = options;
  if (devtoolConfig === undefined || isLoopbackHost(host)) return devtoolConfig;
  return signedIn === true && devtoolConfig.userId !== undefined ? { userId: devtoolConfig.userId } : undefined;
}

/**
 * Build the transform a host applies to each HTML page it serves, or
 * `undefined` when there is nothing to write: no `pageMeta` entries, no
 * `pageScript`, and no `devtoolConfig` this host may write. A host that
 * gets `undefined` serves its HTML byte for byte.
 *
 * The meta tags go just before `</head>`, then the page script (so it can read
 * them), then the config script. Meta names and values are attribute-escaped;
 * a `</` in the script is written `<\/` so it can't close the element.
 */
export function createPageHtmlTransform(
  options: PageHtmlOptions,
): ((html: string) => string) | undefined {
  const { pageMeta, pageScript } = options;
  const config = servedDevtoolConfig(options);
  const metaTags = Object.entries(pageMeta ?? {})
    .map(([name, content]) => `<meta name="${escapeAttribute(name)}" content="${escapeAttribute(content)}">`)
    .join("");
  const scriptTag = pageScript === undefined ? "" : `<script>${pageScript.replace(/<\//g, "<\\/")}</script>`;
  const tags = metaTags + scriptTag;
  if (config === undefined && tags.length === 0) return undefined;
  return (html) => {
    const withMeta = tags.length === 0 ? html : insertBeforeHeadClose(html, tags);
    return config === undefined ? withMeta : injectDevtoolConfig(withMeta, config);
  };
}

/** Escape a value for a double-quoted HTML attribute. */
function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
