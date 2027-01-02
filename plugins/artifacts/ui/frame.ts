/**
 * The closed box an app runs in, and the memory of which ones were running when the page stopped
 * answering.
 *
 * Two frames, one in the other, both sandboxed without the page's origin. The inner one holds the
 * app. One frame alone isn't enough: a sandboxed page may still navigate itself, and take what it
 * knows along in the address. The outer frame's policy forbids that, since it decides what its
 * child may load. A worker made from the app's own code may run: it keeps the policy of the page that
 * made it, and has no page, frame or WebRTC of its own. Games use one.
 *
 * What is left: a browser may look up the host of an address before it refuses to go there, so
 * hostile code can still say a few letters to a server that listens. Nothing here can stop that.
 */
import { type Data, type DataChange, LIMITS, readChanges } from "./rules";

const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; worker-src blob:; form-action 'none'; base-uri 'none'; frame-src 'none'";
/** Scripts, and forms so a form's submit handler runs; the policy still stops the form from going anywhere. Never the page's origin, windows, dialogs or downloads. */
export const SANDBOX = "allow-scripts allow-forms";

const policy = `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`;
const quoted = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** What the page gives an app to start with: what its artifact kept, and whether its changes are kept in turn. */
export interface Keep {
  readonly data: Data;
  readonly write: boolean;
}
/** Text as a JavaScript string that can stand inside a page's script: nothing in it ends the script or the line. */
const literal = (text: string): string => JSON.stringify(text).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/**
 * Runs before the app's own code, which shares its page: what this uses later it takes now, before
 * the code can swap it.
 *
 * - No policy covers WebRTC, so it goes, and so does any frame made inside, which would bring a
 *   fresh one, and every way to a shadow tree one could hide in.
 * - The real localStorage throws in a sandboxed frame. This one is filled with what the artifact kept,
 *   and where the page keeps the app's changes it tells the page of each one and fails as a full
 *   storage does when they would pass the limit. Anywhere else it holds what it is given until the
 *   app restarts.
 * - A sandboxed frame may not use the clipboard, so copying goes the old way, which works on a press.
 * - Pop-up questions and downloads do nothing in here, which it says instead of leaving a dead button.
 * - A link within the page would load the host's address, so it scrolls instead. A link away, or a form sent off, would replace the app with the browser's own error, so it is stopped. The user is shown where the link goes and may open it.
 * - It passes on Escape, which a frame keeps to itself, errors, and what the policy refused.
 */
const prelude = (keep?: Keep): string => `<script>(function(){var up=parent.parent,post=up.postMessage.bind(up),str=String;
function tell(m){post(m,"*")}
["RTCPeerConnection","webkitRTCPeerConnection","RTCDataChannel","WebTransport"].forEach(function(n){try{Object.defineProperty(window,n,{value:undefined,writable:false,configurable:false})}catch(e){}});
[Element.prototype,ShadowRoot.prototype,Document.prototype,Document].forEach(function(o){Object.getOwnPropertyNames(o).forEach(function(n){if(/^attachShadow$|^(write|writeln|open)$|unsafe/i.test(n))try{delete o[n]}catch(e){}})});
var doc=document,run=Reflect.apply,find=Document.prototype.querySelector,drop=Element.prototype.remove;new MutationObserver(function(){for(var e;e=run(find,doc,["iframe,frame,object,embed"]);)run(drop,e,[])}).observe(doc,{childList:true,subtree:true});
function store(seed,limit){var held=new Map(seed),size=0;held.forEach(function(v,k){size+=k.length+v.length});
function put(k,v){k=str(k);v=str(v);if(limit){var was=held.has(k)?k.length+held.get(k).length:0,next=size-was+k.length+v.length;if(next>limit){tell({app:"full"});throw new DOMException("The saved data of this app is full.","QuotaExceededError")}size=next;tell({app:"data",ops:[{op:"set",key:k,value:v}]})}held.set(k,v)}
function del(k){k=str(k);if(!held.has(k))return;size-=k.length+held.get(k).length;held.delete(k);if(limit)tell({app:"data",ops:[{op:"remove",key:k}]})}
function wipe(){held.clear();size=0;if(limit)tell({app:"data",ops:[{op:"clear"}]})}
var own={getItem:function(k){k=str(k);return held.has(k)?held.get(k):null},setItem:put,removeItem:del,clear:wipe,key:function(i){return Array.from(held.keys())[i]===undefined?null:Array.from(held.keys())[i]}};
return new Proxy(own,{get:function(t,k){return k==="length"?held.size:k in t?t[k]:held.has(k)?held.get(k):undefined},set:function(t,k,v){put(k,v);return true},deleteProperty:function(t,k){del(k);return true},has:function(t,k){return k in t||held.has(k)},ownKeys:function(){return Array.from(held.keys())},getOwnPropertyDescriptor:function(t,k){return held.has(k)?{value:held.get(k),enumerable:true,configurable:true,writable:true}:undefined}})}
try{Object.defineProperty(window,"localStorage",{value:store(${keep ? `Object.entries(JSON.parse(${literal(JSON.stringify(keep.data))}))` : "[]"},${keep?.write ? LIMITS.data : 0}),configurable:true})}catch(e){}
try{Object.defineProperty(window,"sessionStorage",{value:store([],0),configurable:true})}catch(e){}
function copy(t){var b=doc.createElement("textarea"),was=doc.activeElement;b.value=str(t);b.style.cssText="position:fixed;opacity:0";doc.body.appendChild(b);b.select();var done=doc.execCommand("copy");b.remove();if(was&&was.focus)was.focus();return done?Promise.resolve():Promise.reject(new Error("Copying was refused."))}
try{Object.defineProperty(navigator,"clipboard",{value:{writeText:copy},configurable:true})}catch(e){}
["alert","confirm","prompt"].forEach(function(n){window[n]=function(){tell({app:"cannot",what:"question"});return n==="confirm"?false:n==="prompt"?null:undefined}});
var press=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.isConnected)return press.call(this);follow(this)&&press.call(this)};
function follow(a){var to=a.getAttribute("href")||"";if(/^\\s*javascript:/i.test(to))return true;if(/^\\s*#/.test(to)){location.hash=to.trim();return false}
if(a.hasAttribute("download")||/^\\s*(blob|data):/i.test(to))tell({app:"cannot",what:"download"});else tell({app:"link",what:str(a.href)});return false}
addEventListener("click",function(e){var a=e.target&&e.target.closest&&e.target.closest("a[href]");if(a&&!e.defaultPrevented&&!follow(a))e.preventDefault()});
addEventListener("submit",function(e){if(!e.defaultPrevented){e.preventDefault();if(e.target.getAttribute("action"))tell({app:"blocked",what:str(e.target.action)})}});
addEventListener("keydown",function(e){if(e.key==="Escape"&&!e.defaultPrevented)tell({app:"escape"})});
addEventListener("securitypolicyviolation",function(e){tell({app:"blocked",what:str(e.blockedURI)})});
addEventListener("error",function(e){if(e.message)tell({app:"error",text:str(e.message),line:e.filename==="about:srcdoc"?e.lineno:0})});
addEventListener("unhandledrejection",function(e){tell({app:"error",text:str(e.reason&&e.reason.message||e.reason)})});
})()</script>`;

/**
 * For a picture of an app, after the prelude: two seconds in, its timers, frames, animations and
 * workers stop, so a page of them stays quick. It never takes the keyboard or makes a sound.
 */
const STILL = `<script>(function(){var over=false,none=function(){},made=[],later=setTimeout,Real=window.Worker;
HTMLElement.prototype.focus=SVGElement.prototype.focus=none;HTMLMediaElement.prototype.play=function(){return Promise.resolve()};
["setTimeout","setInterval","requestAnimationFrame"].forEach(function(n){var own=window[n];window[n]=function(f){var rest=[].slice.call(arguments,1);return over?0:own.apply(window,[typeof f==="function"?function(){if(!over)return f.apply(this,arguments)}:none].concat(rest))}});
if(Real)window.Worker=function(u,o){var w=new Real(u,o);made.push(w);if(over)w.terminate();return w};
later(function(){over=true;made.forEach(function(w){w.terminate()});document.getAnimations().forEach(function(a){a.pause()})},2000);
})()</script>`;

/** What stands before the app's own code in its page. The data is one line, so it moves no line of the app's own. */
const before = (still: boolean, keep?: Keep) => `<!doctype html>${policy}${prelude(keep)}${still ? STILL : ""}`;
/** The lines a running app's page has before the app's own first one, which its errors count too. */
const LINES_BEFORE = before(false).split("\n").length - 1;

/** The document of the outer frame, with the app inside. `still` for a picture of it. `keep` for an app whose artifact keeps what it saves. */
export function boxed(html: string, still = false, keep?: Keep): string {
  // A doctype of the app's own after the prelude is ignored, so the page is never drawn in quirks mode.
  // A shadow tree written in the page itself is made by the browser, out of the prelude's sight, and could hide a frame.
  const inner = `${before(still, keep)}${html.replace(/shadowrootmode/gi, "data-shadow")}`;
  return `<!doctype html>${policy}<style>html,body,iframe{display:block;margin:0;border:0;width:100%;height:100%;overflow:hidden}</style><iframe title="App" sandbox="${SANDBOX}" srcdoc="${quoted(inner)}"></iframe>`;
}

/** What an app's own frame said, or nothing when the message came from anywhere else. Its words are the app's: short, and never more than words. */
export function heard(event: MessageEvent, frame: HTMLIFrameElement | null): { escape: true } | { error: string; line?: number } | { blocked: string } | { link: string } | { cannot: "question" | "download" } | { data: DataChange[] } | { full: true } | { refused: true } | undefined {
  const outer = frame?.contentWindow;
  // Asking a closed frame for a child it doesn't have yet throws.
  if (!outer?.length || event.source !== outer[0]) return undefined;
  const said = event.data as { app?: unknown; text?: unknown; line?: unknown; what?: unknown; ops?: unknown } | null;
  if (said?.app === "escape") return { escape: true };
  // The app can post to the page itself, so what it says is read as changes or refused, never passed on as it came.
  if (said?.app === "data") {
    const data = readChanges(said.ops);
    return data === undefined ? { refused: true } : { data };
  }
  if (said?.app === "full") return { full: true };
  if (said?.app === "error") {
    const line = Math.floor(Number(said.line)) - LINES_BEFORE;
    return { error: String(said.text).replace(/\s+/g, " ").slice(0, 160), ...(line > 0 && Number.isSafeInteger(line) ? { line } : {}) };
  }
  if (said?.app === "cannot") return { cannot: said.what === "download" ? "download" : "question" };
  if (said?.app === "link") return { link: webAddress(String(said.what)) };
  if (said?.app === "blocked") return { blocked: hostIn(String(said.what)) };
  return undefined;
}
/** An address a browser tab may be opened at, all of it, or "". Any code in the app can say one, so only the web's own kinds count. */
function webAddress(address: string): string {
  try {
    const { protocol, href, username } = new URL(address);
    return /^https?:$/.test(protocol) && username === "" && href.length <= 2_000 ? href : "";
  } catch {
    return "";
  }
}
/** The site in an address, which is all of it worth showing. */
function hostIn(address: string): string {
  try {
    return new URL(address).host.slice(0, 80) || "the web";
  } catch {
    return "the web";
  }
}

// An endless loop in a frame can stop the whole page, and would again each time the app opens. So a
// running app leaves a mark that only a page that still answers can renew or take away.
const KEY = "artifacts.running.";
/** A mark older than this, in milliseconds, was left by a page that stopped answering. */
const COLD = 8_000;
const BEAT = 1_000;

/** Keep the mark of `id` fresh while it runs in a window that is looked at. The answer stops it. */
export function watch(id: string): () => void {
  const beat = () => {
    // A hidden window's timers sleep, which would look like a page that stopped.
    if (document.visibilityState === "visible") localStorage.setItem(KEY + id, String(Date.now()));
    else forgive(id);
  };
  const leave = () => forgive(id);
  beat();
  const timer = setInterval(beat, BEAT);
  document.addEventListener("visibilitychange", beat);
  window.addEventListener("pagehide", leave);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", beat);
    window.removeEventListener("pagehide", leave);
    leave();
  };
}
/** Let `id` run again. */
export const forgive = (id: string): void => localStorage.removeItem(KEY + id);
export const stoppedThePage = (id: string): boolean => {
  const left = localStorage.getItem(KEY + id);
  return left !== null && Date.now() - Number(left) > COLD;
};
