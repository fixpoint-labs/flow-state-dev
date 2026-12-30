/**
 * The closed box a game runs in.
 *
 * A game is code a model wrote. It runs in a worker, inside a sandboxed frame without the app's
 * origin, whose policy lets nothing load. A worker has no page: no links to follow, no frames to
 * open, no storage, nothing of the app to read. It draws on one canvas it was given, and all it
 * hears is the time, the keys and its numbers. The page sets the pace, so a game that never answers
 * is noticed and stopped, and two games given the same steps play the same round.
 */

/** The space every game is drawn in, in its own units. The screen scales it. */
export const FIELD = { width: 800, height: 500 } as const;
/** Steps in a second of play. */
export const PACE = 60;

/** The frame's only right is to run scripts. Never the app's origin. */
export const SANDBOX = "allow-scripts";
const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; worker-src blob:";

/** The buttons a game can read, by the names it reads them by. */
export const KEYS = ["left", "right", "up", "down", "action", "second"] as const;
export type Key = (typeof KEYS)[number];

/** What the player does during one step. `pressed` is what went down since the last one. */
export interface Input {
  readonly held: readonly Key[];
  readonly pressed: readonly Key[];
  readonly pointer: { readonly x: number; readonly y: number; readonly down: boolean; readonly pressed: boolean };
}
/** One of the game's numbers, or a list of them. A `round` one is read when a round starts. */
export interface Setting {
  readonly key: string;
  readonly value: number | readonly number[];
  readonly round: boolean;
}

/** What the page tells a game. */
export type Told =
  | { readonly settings: readonly Setting[] }
  /** Start a round. The same seed gives the same luck. */
  | { readonly round: number }
  | { readonly steps: number; readonly input: Input };

export interface Ending {
  readonly won: boolean;
  readonly score: number | undefined;
  /** How long the round lasted, in seconds of play. */
  readonly seconds: number;
}
/** What a game tells the page. */
export type Said = { readonly ready: true } | { readonly done: true; readonly over?: Ending } | { readonly error: string };

// What a game's code is given: `game`, `tune`, `keys`, `pointer` and `random`. It takes what it
// needs from the worker before the game's code runs, and then takes away what would let a game talk
// to the page itself or keep a clock of its own, which would play a round differently each time. `random("wolves")` has luck of its own, so one more
// wolf in one version doesn't change where the trees stand.
const RUNTIME = `var game,tune={},keys={},pointer={x:400,y:250,down:false,pressed:false},random;
(function(){
var post=self.postMessage.bind(self),parts=null,settings=[],g=null,steps=0,over=null,dead=false,seed=1,luck={};
var KEYS=${JSON.stringify(KEYS)};
var drawing=false;
function clear(){keys.pressed={};KEYS.forEach(function(k){keys[k]=false;keys.pressed[k]=false})}clear();
random=function(name){name=(drawing?"draw$":"$")+(name===undefined?"":name);if(!(name in luck)){var h=seed;for(var i=0;i<name.length;i++)h=Math.imul(h^name.charCodeAt(i),16777619);luck[name]=h}
var s=luck[name]=luck[name]+0x6D2B79F5|0,t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
Math.random=function(){return random()};
function set(all){settings.forEach(function(s){if(all||!s.round)tune[s.key]=s.value})}
function fail(e){dead=true;post({error:String(e&&e.message||e).slice(0,300)})}
function draw(){g.setTransform(2,0,0,2,0,0);g.globalAlpha=1;g.globalCompositeOperation="source-over";g.filter="none";g.shadowBlur=0;g.setLineDash([]);g.textAlign="left";g.textBaseline="alphabetic";g.lineWidth=1;g.clearRect(0,0,800,500);g.save();drawing=true;try{parts.draw(g)}finally{drawing=false}g.restore();for(var i=0;i<20;i++)g.restore()}
function tell(){var m={done:true};if(over){m.over=over;over=null}post(m)}
var ended=false;
game={width:800,height:500,start:function(p){if(!p||typeof p.reset!=="function"||typeof p.update!=="function"||typeof p.draw!=="function")throw new Error("game.start needs reset, update and draw");parts=p},
over:function(r){if(ended)return;ended=true;r=r||{};over={won:r.won===true,score:typeof r.score==="number"&&isFinite(r.score)?r.score:undefined,seconds:steps/60}}};
self.addEventListener("message",function(e){var m=e.data;try{
if(m.canvas){g=m.canvas.getContext("2d");return}
if(dead&&!("round" in m))return;
if(m.settings){settings=m.settings;set(false);return}
if("round" in m){if(!parts)throw new Error("The game never called game.start");dead=false;ended=false;over=null;steps=0;seed=m.round|0;luck={};clear();set(true);parts.reset();draw();tell();return}
var i=m.input;pointer.x=i.pointer.x;pointer.y=i.pointer.y;pointer.down=i.pointer.down;pointer.pressed=i.pointer.pressed;
KEYS.forEach(function(k){keys[k]=i.held.indexOf(k)>=0;keys.pressed[k]=i.pressed.indexOf(k)>=0});
for(var n=0;n<m.steps&&!ended;n++){steps++;parts.update(1/60);pointer.pressed=false;KEYS.forEach(function(k){keys.pressed[k]=false})}
draw();tell()}catch(x){fail(x)}});
self.__ready=function(){post(parts?{ready:true}:{error:"The game never called game.start"})};self.__fail=fail;
})();
(function(){var ready=self.__ready,fail=self.__fail;delete self.__ready;delete self.__fail;
["fetch","XMLHttpRequest","WebSocket","WebSocketStream","EventSource","WebTransport","Worker","SharedWorker","BroadcastChannel","indexedDB","caches","importScripts","setTimeout","setInterval","requestAnimationFrame","postMessage","close","addEventListener","Date","performance","crypto","Atomics","navigator","location"].forEach(function(n){for(var o=self;o;o=Object.getPrototypeOf(o))try{delete o[n]}catch(x){}try{self[n]=undefined}catch(x){}});
try{__play()}catch(x){fail(x);return}ready()})();
`;

/** The worker's whole script. The game comes first and only as a function, so a name it declares stays its own. */
const script = (code: string): string => `function __play(){"use strict";\n${code}\n}\n${RUNTIME}`;
/** `text` as a script literal that can't end the script it stands in. */
const literal = (text: string): string => JSON.stringify(text).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

// Starts the game. The script around it brings `hear`.
const START = `var c=document.querySelector("canvas"),w=new Worker(URL.createObjectURL(new Blob([SOURCE],{type:"text/javascript"})));
w.onmessage=function(e){hear(e.data)};w.onerror=function(e){e.preventDefault();hear({error:e.message||"The game didn't start"})};
var o=c.transferControlToOffscreen();w.postMessage({canvas:o},[o]);`;

const page = (title: string, code: string, body: string, then: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><title>${title}</title><style>html,body{margin:0;height:100%;background:#000}canvas{display:block;width:100%;height:100%}</style></head><body>${body}<script>var SOURCE=${literal(script(code))};${then}</script></body></html>`;

/** The document of the frame that runs `code`. It passes on what the page and the game tell each other. */
export const boxed = (code: string): string =>
  page("Game", code, `<canvas width="1600" height="1000"></canvas>`, `function hear(m){parent.postMessage({game:m},"*")}${START}addEventListener("message",function(e){if(e.source===parent)w.postMessage(e.data)});`);

// The same box as a page of its own, with the few things Workstation does around it.
const ALONE = `var KEY={ArrowLeft:"left",KeyA:"left",ArrowRight:"right",KeyD:"right",ArrowUp:"up",KeyW:"up",ArrowDown:"down",KeyS:"down",Space:"action",KeyX:"second"};
var held={},pressed={},p={x:400,y:250,down:false,pressed:false},on=false,owes=0,last=0,owed=0,note=document.querySelector("p");
function say(t){note.textContent=t;note.hidden=!t}
function begin(){on=true;owes++;w.postMessage({round:Math.floor(Math.random()*2147483648)});say("")}
function hear(m){if(m.error){on=false;w.terminate();return say("The game stopped: "+m.error)}
if(m.ready){w.postMessage({settings:SETTINGS});owes++;w.postMessage({round:1});return say("Press Enter or click to play. "+CONTROLS)}
owes--;if(m.over&&on){on=false;say((m.over.won?"Won":"Lost")+" after "+Math.round(m.over.seconds)+" s. Press Enter or click to play again.")}}
${START}
function names(o){return Object.keys(o).filter(function(k){return o[k]})}
addEventListener("keydown",function(e){if(e.code==="Enter"&&!on&&!e.repeat)return begin();var k=KEY[e.code];if(!k)return;e.preventDefault();if(!held[k])pressed[k]=true;held[k]=true});
addEventListener("keyup",function(e){var k=KEY[e.code];if(k)held[k]=false});addEventListener("blur",function(){held={}});
function at(e){var r=c.getBoundingClientRect();p.x=(e.clientX-r.left)/r.width*800;p.y=(e.clientY-r.top)/r.height*500}
addEventListener("pointerdown",function(e){if(!on)return begin();at(e);p.down=p.pressed=true});addEventListener("pointermove",at);addEventListener("pointerup",function(e){at(e);p.down=false});
requestAnimationFrame(function tick(t){requestAnimationFrame(tick);owed=Math.min(owed+(t-last)*60/1000,6);last=t;var n=Math.floor(owed);if(!on||owes||!n)return;owed-=n;owes++;
w.postMessage({steps:n,input:{held:names(held),pressed:names(pressed),pointer:{x:p.x,y:p.y,down:p.down,pressed:p.pressed}}});pressed={};p.pressed=false});`;
const plain = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
/** The game as one file that plays in any browser, with its numbers written in. */
export const standalone = (title: string, code: string, controls: string, settings: readonly Setting[]): string =>
  page(
    plain(title),
    code,
    `<style>body{display:grid;place-items:center}canvas{width:min(100vw,160vh);height:auto}p{position:fixed;inset:auto 0 6vh;margin:0 auto;width:fit-content;max-width:90vw;padding:10px 16px;border-radius:8px;background:#000c;color:#fff;font:16px system-ui,sans-serif;text-align:center}</style><canvas width="1600" height="1000"></canvas><p role="status">Loading</p>`,
    `var SETTINGS=${literal(JSON.stringify(settings))};SETTINGS=JSON.parse(SETTINGS);var CONTROLS=${literal(controls)};${ALONE}`,
  );

/** What the game in `frame` said, or nothing when the message came from anywhere else or makes no sense. */
export function heard(event: MessageEvent, frame: HTMLIFrameElement | null): Said | undefined {
  if (!frame?.contentWindow || event.source !== frame.contentWindow) return undefined;
  const said = (event.data as { game?: unknown } | null)?.game as { ready?: unknown; done?: unknown; error?: unknown; over?: { won?: unknown; score?: unknown; seconds?: unknown } } | undefined;
  if (said?.error !== undefined) return { error: String(said.error).slice(0, 300).replace(/\s+/g, " ").slice(0, 200) };
  if (said?.ready === true) return { ready: true };
  if (said?.done !== true) return undefined;
  if (said.over === undefined) return { done: true };
  const { won, score, seconds } = said.over;
  return { done: true, over: { won: won === true, score: typeof score === "number" && Number.isFinite(score) ? score : undefined, seconds: typeof seconds === "number" && seconds >= 0 ? Math.min(seconds, 86_400) : 0 } };
}
