/**
 * The closed box a prototype runs in, and the memory of which ones were running when the page
 * stopped answering.
 *
 * Two frames, one in the other, both sandboxed without the app's origin. The inner one holds the
 * code. One frame alone isn't enough: a sandboxed page may still navigate itself, and take what it
 * knows along in the address. The outer frame's policy forbids that, since it decides what its
 * child may load.
 *
 * What is left: a browser may look up the host of an address before it refuses to go there, so
 * hostile code can still say a few letters to a server that listens. Nothing here can stop that.
 */
import { LONGEST } from "./rules";

const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'; frame-src 'none'";
/** Scripts, and forms so a form's submit handler runs; the policy still stops the form from going anywhere. Never the app's origin, windows, dialogs or downloads. */
export const SANDBOX = "allow-scripts allow-forms";

const policy = `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`;
const quoted = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

// Runs before the prototype's own code. No policy covers WebRTC, so it goes, and so does any frame made
// inside, which would bring a fresh one, and every way to a shadow tree one could hide in. The code
// shares its page with this, so what this uses later it takes now, before the code can swap it. It passes on Escape,
// which a frame keeps to itself. It tells the page of an
// error, and in its first moments whether words or controls are cut off or squeezed: a model can't see
// what it drew, so the page then gives it a larger canvas. What is still cut off then, or after the
// user did something, can be scrolled to, and the page says so.
const PRELUDE = `<style>[hidden]{display:none!important}</style><script>(function(){var up=parent.parent,open=true;
function gone(r){return r.right<=0||r.bottom<=0||r.left>=innerWidth||r.top>=innerHeight}
function parked(e){if(e.getBoundingClientRect().right<=0||e.getBoundingClientRect().bottom<=0)return true;for(var p=e;p&&p!==document.body;p=p.parentElement){var c=getComputedStyle(p);if((/fixed|absolute/.test(c.position)||c.transform!=="none"||c.translate&&c.translate!=="none")&&gone(p.getBoundingClientRect()))return true}return false}
function off(r){return r.right>innerWidth+2||r.bottom>innerHeight+2||r.left<-2||r.top<-2}
function holder(e){for(var p=e.parentElement;p&&p!==document.body;p=p.parentElement){var c=getComputedStyle(p);if(/auto|scroll/.test(c.overflowY)&&p.scrollHeight>p.clientHeight+1||/auto|scroll/.test(c.overflowX)&&p.scrollWidth>p.clientWidth+1)return p}}
function late(){if(!document.body||tight()!=="cut")return;tell({prototype:"cut"});[].forEach.call(document.body.querySelectorAll("*"),function(e){if(getComputedStyle(e).overflowY==="hidden"&&e.scrollHeight>e.clientHeight+2)e.style.setProperty("overflow","auto","important")});[document.documentElement,document.body].forEach(function(e){e.style.setProperty("overflow","auto","important")})}
var due;["click","input","change","keyup"].forEach(function(n){addEventListener(n,function(){if(open)return;clearTimeout(due);due=setTimeout(late,400)},true)});
function tight(){var squeezed=false,cut=[].some.call(document.body.querySelectorAll("*"),function(e){if(e.closest("svg")||!e.getClientRects().length)return false;var c=getComputedStyle(e);if(c.visibility==="hidden"||c.opacity==="0")return false;
var words=e.matches("button,input,select,textarea")||[].some.call(e.childNodes,function(n){return n.nodeType===3&&n.data.trim()}),r=e.getBoundingClientRect();if(words){var s=holder(e);if(s)r=s.getBoundingClientRect();if(off(r)&&!parked(e))return true}
squeezed=squeezed||e.children.length>0&&!/auto|scroll/.test(c.overflowY)&&c.display!=="inline"&&e.scrollHeight>e.clientHeight+6&&[].some.call(e.children,function(k){return getComputedStyle(k).position!=="absolute"&&k.getBoundingClientRect().bottom>r.bottom+6})});return cut?"cut":squeezed?"squeezed":""}
function look(){if(open&&document.body)tell({prototype:"fit",tight:tight(),tall:innerHeight})}addEventListener("resize",function(){setTimeout(look,30)});["RTCPeerConnection","webkitRTCPeerConnection","RTCDataChannel","WebTransport"].forEach(function(n){try{Object.defineProperty(window,n,{value:undefined,writable:false,configurable:false})}catch(e){}});
[Element.prototype,ShadowRoot.prototype,Document.prototype,Document].forEach(function(o){Object.getOwnPropertyNames(o).forEach(function(n){if(/^attachShadow$|^(write|writeln|open)$|unsafe/i.test(n))try{delete o[n]}catch(e){}})});
var doc=document,run=Reflect.apply,find=Document.prototype.querySelector,drop=Element.prototype.remove;new MutationObserver(function(){for(var e;e=run(find,doc,["iframe,frame,object,embed"]);)run(drop,e,[])}).observe(doc,{childList:true,subtree:true});
addEventListener("keydown",function(e){if(e.key==="Escape"&&!e.defaultPrevented)tell({prototype:"escape"})});
function tell(m){up.postMessage(m,"*")}addEventListener("error",function(e){tell({prototype:"error",text:String(e.message||"Something broke")})});addEventListener("unhandledrejection",function(e){tell({prototype:"error",text:String(e.reason&&e.reason.message||e.reason)})});addEventListener("load",function(){setTimeout(function(){look();tell({prototype:"ready"})},50);setTimeout(function(){open=false;late()},1500)})})()</script>`;

/** The document of the outer frame, with the prototype inside. */
export function boxed(html: string): string {
  const inner = `<!doctype html>${policy}${PRELUDE}${html}`;
  return `<!doctype html>${policy}<style>html,body,iframe{display:block;margin:0;border:0;width:100%;height:100%;overflow:hidden}</style><iframe title="Prototype" sandbox="${SANDBOX}" srcdoc="${quoted(inner)}"></iframe>`;
}

/** What a prototype's own frame said, or nothing when the message came from anywhere else. */
export function heard(event: MessageEvent, frame: HTMLIFrameElement | null): { ready: true } | { escape: true } | { tight: "" | "squeezed" | "cut"; tall: number } | { cut: true } | { error: string } | undefined {
  const outer = frame?.contentWindow;
  // Asking a closed frame for a child it doesn't have yet throws.
  if (!outer?.length || event.source !== outer[0]) return undefined;
  const said = event.data as { prototype?: unknown; text?: unknown; tight?: unknown; tall?: unknown } | null;
  if (said?.prototype === "ready") return { ready: true };
  if (said?.prototype === "escape") return { escape: true };
  if (said?.prototype === "fit") return { tight: said.tight === "cut" || said.tight === "squeezed" ? said.tight : "", tall: Number(said.tall) };
  if (said?.prototype === "cut") return { cut: true };
  // The browser's own notice about a size that changed while it was measured. Nothing broke.
  if (said?.prototype === "error" && String(said.text).startsWith("ResizeObserver loop")) return undefined;
  if (said?.prototype === "error") return { error: String(said.text).replace(/\s+/g, " ").slice(0, LONGEST.error) };
  return undefined;
}

// An endless loop in a frame can stop the whole page, and would again each time the wall opens. So a
// running version leaves a mark that only a page that still answers can renew or take away.
const KEY = "prototype-wall.running.";
/** A mark older than this, in milliseconds, was left by a page that stopped answering. */
const COLD = 5_000;
/** The frames on this page that run a version: on the wall, and large. The last one to settle takes the mark away. */
const running = new Map<string, Set<object>>();
export const mark = (id: string, frame: object): void => {
  running.set(id, (running.get(id) ?? new Set()).add(frame));
  localStorage.setItem(KEY + id, String(Date.now()));
};
export const unmark = (id: string, frame: object): void => {
  running.get(id)?.delete(frame);
  if (!running.get(id)?.size) forgive(id);
};
/** Let a version run again. */
export const forgive = (id: string): void => localStorage.removeItem(KEY + id);
export const stoppedThePage = (id: string): boolean => {
  const left = localStorage.getItem(KEY + id);
  return left !== null && Date.now() - Number(left) > COLD;
};
