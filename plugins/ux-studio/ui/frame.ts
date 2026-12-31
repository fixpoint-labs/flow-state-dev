/**
 * The closed box a working idea runs in. A coding agent wrote its scripts, so they may use nothing of the app's.
 *
 * Two frames, one in the other, both sandboxed without the app's origin. The inner one holds the page.
 * One alone isn't enough: a sandboxed page may still send itself to another address, and take what it
 * knows along in it. The outer frame's policy forbids that, since it decides what its child may load.
 *
 * What is left: a browser may look up the name in an address before it refuses to go there, so hostile
 * code can still say a few letters to a server that listens. Nothing here can stop that.
 */

const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'; frame-src 'none'";
/** Scripts, and forms so that a form's submit handler runs. Never the app's origin, windows, dialogs or downloads. */
export const SANDBOX = "allow-scripts allow-forms";
/** The same box for a page opened by itself, as a header. */
export const BOX_HEADER = `sandbox ${SANDBOX}; ${POLICY}`;

const policy = `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`;
const quoted = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

// Runs before the page's own code. No policy covers WebRTC, so it goes, and so does any frame made inside,
// which would bring a fresh one, and every way to a shadow tree one could hide in. The code shares its page
// with this, so what this uses later it takes now, before the code can swap it. It passes on Escape, which a
// frame keeps to itself, and tells of an error. `hidden` hides whatever the page's styles say: agents count on it.
const FIRST = `<style>[hidden]{display:none!important}</style><script>(function(){var up=parent.parent;
["RTCPeerConnection","webkitRTCPeerConnection","RTCDataChannel","WebTransport"].forEach(function(n){try{Object.defineProperty(window,n,{value:undefined,writable:false,configurable:false})}catch(e){}});
[Element.prototype,ShadowRoot.prototype,Document.prototype,Document].forEach(function(o){Object.getOwnPropertyNames(o).forEach(function(n){if(/^attachShadow$|^(write|writeln|open)$|unsafe/i.test(n))try{delete o[n]}catch(e){}})});
var doc=document,run=Reflect.apply,find=Document.prototype.querySelector,drop=Element.prototype.remove;new MutationObserver(function(){for(var e;e=run(find,doc,["iframe,frame,object,embed"]);)run(drop,e,[])}).observe(doc,{childList:true,subtree:true});
function tell(m){up.postMessage(m,"*")}
addEventListener("keydown",function(e){if(e.key==="Escape"&&!e.defaultPrevented)tell({idea:"escape"})});
addEventListener("error",function(e){tell({idea:"error",text:String(e.message||"Something broke")})});addEventListener("unhandledrejection",function(e){tell({idea:"error",text:String(e.reason&&e.reason.message||e.reason)})})})()</script>`;

/** The page as it runs: `html` behind its policy and what must run first. */
export const guarded = (html: string): string => `<!doctype html>${policy}${FIRST}${html}`;
/** The document of the outer frame, with a page that is already {@link guarded} inside. */
export const boxed = (page: string): string =>
  `<!doctype html>${policy}<style>html,body,iframe{display:block;margin:0;border:0;width:100%;height:100%;overflow:hidden}</style><iframe title="The idea" sandbox="${SANDBOX}" srcdoc="${quoted(page)}"></iframe>`;

/** An error in a page, short enough to show. Nothing for the browser's own notice about a size that changed while it was measured. */
export const errorIn = (text: string): string | undefined => (text.startsWith("ResizeObserver loop") ? undefined : text.replace(/\s+/g, " ").trim().slice(0, 200));

/** What a page's own frame said, or nothing when the message came from anywhere else. */
export function heard(event: MessageEvent, frame: HTMLIFrameElement | null): { readonly escape: true } | { readonly error: string } | undefined {
  const outer = frame?.contentWindow;
  // Asking a closed frame for a child it doesn't have yet throws.
  if (!outer?.length || event.source !== outer[0]) return undefined;
  const said = event.data as { idea?: unknown; text?: unknown } | null;
  if (said?.idea === "escape") return { escape: true };
  const error = said?.idea === "error" ? errorIn(String(said.text)) : undefined;
  return error === undefined ? undefined : { error };
}
