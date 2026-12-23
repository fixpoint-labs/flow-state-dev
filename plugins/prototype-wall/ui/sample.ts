/** The wall the first screen shows: one idea, three rival versions of it and a mix. It lives in the page only, and every version really works. */
import type { Version, Wall } from "./rules";

const RUN = `var S=20,left,total,on=false,t0;function fmt(s){s=Math.max(0,Math.ceil(s));return Math.floor(s/60)+":"+String(s%60).padStart(2,"0")}
function now(){return on?Math.max(0,left-(performance.now()-t0)/1000*S):left}
function set(s){on=false;total=left=s;draw()}
function toggle(){if(now()<=0){set(total);return}if(on){left=now();on=false}else{t0=performance.now();on=true}draw()}
setInterval(function(){if(!on)return;if(now()<=0){left=0;on=false}draw()},50);`;

const PURIST = `<!doctype html><title>One tap</title><style>
html,body{margin:0;height:100%;overflow:hidden}button{all:unset;box-sizing:border-box;width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;cursor:pointer;background:#f6f1e7;color:#23201b;font-family:Georgia,serif;position:relative}
button:focus-visible{box-shadow:inset 0 0 0 4px #23201b}b{font-weight:400;font-size:104px;letter-spacing:-5px;line-height:1;font-variant-numeric:tabular-nums}span{font-size:20px;font-style:italic;color:#6d6352}
i{position:absolute;left:0;bottom:0;width:100%;height:100%;background:#d9a35b;transform-origin:bottom;transform:scaleY(0);opacity:.55}b,span{position:relative}</style>
<button id="b"><i id="i"></i><b id="n"></b><span id="s"></span></button><script>${RUN}
function draw(){var r=now();n.textContent=fmt(r);i.style.transform="scaleY("+(1-r/total)+")";s.textContent=r<=0?"Your tea is ready":on?"Steeping":r<total?"Paused":"Tap to steep"}
b.onclick=toggle;set(180)</script>`;

const cup = (y: string) => `<svg viewBox="0 0 300 ${y}" aria-hidden="true"><defs><clipPath id="c"><path d="M62 96h150v66a58 58 0 0 1-58 58h-34a58 58 0 0 1-58-58z"/></clipPath></defs>
<g id="steam" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" opacity=".7"><path d="M106 74c-12-14 12-22 0-40"/><path d="M138 74c-12-14 12-22 0-40"/><path d="M170 74c-12-14 12-22 0-40"/></g>
<path d="M208 112h16a27 27 0 0 1 0 54h-18" fill="none" stroke="#fffaf0" stroke-width="13"/><path d="M62 96h150v66a58 58 0 0 1-58 58h-34a58 58 0 0 1-58-58z" fill="#fffaf0"/>
<g clip-path="url(#c)"><rect id="tea" x="62" y="110" width="150" height="120"/><g id="bag"><path d="M137 60v74" stroke="#8b7458" stroke-width="2.500"/><path d="M121 134h32l6 40h-44z" fill="#f3e3c2" stroke="#c9ad7c" stroke-width="2"/></g><ellipse cx="137" cy="110" rx="76" ry="5" fill="#fff" opacity=".35"/></g>
<ellipse cx="137" cy="232" rx="96" ry="9" fill="#00000026"/></svg>`;
const MOVE = `@media (prefers-reduced-motion:no-preference){.on #steam path{animation:s 1.800s ease-in-out infinite alternate}.on #steam path:nth-child(2){animation-delay:-.6s}.on #steam path:nth-child(3){animation-delay:-1.2s}.on #bag{animation:d 1.600s ease-in-out infinite alternate}@keyframes s{to{transform:translate(5px,-9px);opacity:.25}}@keyframes d{to{transform:translateY(9px)}}}`;
const TEA = `function mix(p){var a=[243,232,196],b=[196,126,40],c=[92,38,14],q=p<.5?p*2:p*2-1,f=p<.5?a:b,g=p<.5?b:c;return "rgb("+f.map(function(v,k){return Math.round(v+(g[k]-v)*q)}).join()+")"}`;

const SHOWOFF = `<!doctype html><title>Watch it steep</title><style>
html,body{margin:0;height:100%;overflow:hidden;font-family:ui-rounded,"Trebuchet MS",sans-serif}button{all:unset;box-sizing:border-box;width:100%;height:100%;position:relative;cursor:pointer;color:#fff;text-align:center;transition:background .4s}
button:focus-visible{box-shadow:inset 0 0 0 4px #fff}svg{position:absolute;left:12px;top:62px;width:276px}h1{position:absolute;left:0;right:0;top:26px;margin:0;font-size:28px;letter-spacing:-.5px}p{position:absolute;left:0;right:0;bottom:26px;margin:0;font-size:17px;opacity:.95}b{display:block;font-size:46px;line-height:1.1;font-variant-numeric:tabular-nums}${MOVE}</style>
<button id="b"><h1 id="h"></h1>${cup("250")}<p><b id="n"></b><span id="s"></span></p></button><script>${RUN}${TEA}
function draw(){var r=now(),p=1-r/total;b.className=on?"on":"";tea.setAttribute("fill",mix(p));b.style.background="linear-gradient(160deg,hsl("+(196+p*186)+" 48% 42%),hsl("+(230+p*140)+" 52% 26%))";
h.textContent=p>=1?"Lift the bag!":p>.72?"Strong":p>.4?"Just right":p>.1?"Still light":on?"In it goes":"Dip the bag";bag.style.display=p>=1?"none":"";n.textContent=fmt(r);s.textContent=p>=1?"Tap for another cup":on?"Tap to pause":"Tap the cup"}
b.onclick=toggle;set(180)</script>`;

const KINDS = `var K=[["Green",120,80],["Black",210,96],["Oolong",240,90],["Herbal",300,100]],k=1;`;
const TINKERER = `<!doctype html><title>Every knob</title><style>
*{box-sizing:border-box}html,body{margin:0;height:100%;overflow:hidden}body{background:#10201f;color:#dff3ee;font:15px/1.3 ui-sans-serif,system-ui,sans-serif;padding:14px;display:flex;flex-direction:column;gap:11px}
.k{display:grid;grid-template-columns:repeat(4,1fr);gap:5px}button{font:inherit;color:inherit;background:#1b3432;border:1px solid #2d524e;border-radius:9px;height:44px;padding:0;cursor:pointer}button[aria-pressed=true]{background:#7fe0c8;color:#0d1c1a;font-weight:700;border-color:#7fe0c8}
.t{display:flex;align-items:flex-end;justify-content:space-between}.t b{font:700 62px/1 ui-monospace,Menlo,monospace;letter-spacing:-4px}.t span{text-align:right;color:#8fbab2}label{display:grid;grid-template-columns:1fr auto;color:#8fbab2}label b{color:#dff3ee}input{grid-column:1/3;width:100%;height:26px;margin:0;accent-color:#7fe0c8}
svg{display:block;width:100%;height:58px;background:#152a28;border-radius:9px}#go{height:48px;background:#7fe0c8;color:#0d1c1a;font-weight:700;font-size:17px;border:0;margin-top:auto}:focus-visible{outline:3px solid #fff;outline-offset:1px}</style>
<div class="k" id="ks"></div><div class="t"><b id="n"></b><span id="s"></span></div>
<svg viewBox="0 0 272 58" preserveAspectRatio="none" aria-hidden="true"><path id="cv" fill="none" stroke="#3f6e67" stroke-width="3"/><path id="cd" fill="none" stroke="#7fe0c8" stroke-width="4"/></svg>
<label>Strength<b id="sv"></b><input id="st" type="range" min="50" max="150" step="10" value="100"></label><label>Cup<b id="cv2"></b><input id="cu" type="range" min="150" max="500" step="50" value="250"></label><button id="go"></button><script>${RUN}${KINDS}
function path(to){var d="";for(var x=0;x<=to;x+=4)d+=(d?"L":"M")+x+" "+(52-44*(1-Math.exp(-3*x/272))/(1-Math.exp(-3)));return d}
function draw(){var r=now(),p=1-r/total;n.textContent=fmt(r);s.innerHTML=K[k][2]+"°C<br>"+Math.round(cu.value/100*(st.value/100)*10)/10+" g leaf";cd.setAttribute("d",path(p*272));go.textContent=p>=1?"Reset":on?"Pause":p>0?"Go on":"Start"}
function again(){sv.textContent=st.value+"%";cv2.textContent=cu.value+" ml";[].forEach.call(ks.children,function(b,j){b.setAttribute("aria-pressed",j===k)});set(Math.round(K[k][1]*(st.value/100)/5)*5)}
K.forEach(function(q,j){var b=document.createElement("button");b.textContent=q[0];b.onclick=function(){k=j;again()};ks.append(b)});cv.setAttribute("d",path(272));st.oninput=cu.oninput=again;go.onclick=toggle;again()</script>`;

const MIX = `<!doctype html><title>Pick and pour</title><style>
*{box-sizing:border-box}html,body{margin:0;height:100%;overflow:hidden;font-family:ui-rounded,"Trebuchet MS",sans-serif}#w{height:100%;position:relative;color:#fff;transition:background .4s}#b{all:unset;position:absolute;inset:0 0 74px;cursor:pointer;text-align:center}
svg{position:absolute;left:38px;top:74px;width:224px}#n{position:absolute;left:0;right:0;top:20px;font-size:54px;line-height:1;font-weight:700;font-variant-numeric:tabular-nums}#s{position:absolute;left:0;right:0;bottom:8px;font-size:18px}#ks{position:absolute;left:12px;right:12px;bottom:16px;display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
#ks button{font:inherit;font-size:15px;color:#fff;height:48px;padding:0;border:0;border-radius:14px;background:#ffffff2b;cursor:pointer}#ks button[aria-pressed=true]{background:#fffaf0;color:#3a1c0c;font-weight:700}:focus-visible{outline:3px solid #fff!important;outline-offset:-4px!important}${MOVE}</style>
<div id="w"><button id="b"><span id="n"></span>${cup("250")}<span id="s"></span></button><div id="ks"></div></div><script>${RUN}${TEA}${KINDS}
function draw(){var r=now(),p=1-r/total;w.className=on?"on":"";tea.setAttribute("fill",mix(p));w.style.background="linear-gradient(160deg,hsl("+(196+p*186)+" 48% 42%),hsl("+(230+p*140)+" 52% 26%))";bag.style.display=p>=1?"none":"";n.textContent=fmt(r);s.textContent=p>=1?"Lift the bag!":on?"Tap to pause":K[k][0]+" at "+K[k][2]+"°C"}
function again(){[].forEach.call(ks.children,function(b,j){b.setAttribute("aria-pressed",j===k)});set(K[k][1])}
K.forEach(function(q,j){var e=document.createElement("button");e.textContent=q[0];e.onclick=function(){k=j;again()};ks.append(e)});b.onclick=toggle;again()</script>`;

const version = (number: number, by: Version["by"], title: string, note: string, more: Partial<Version> = {}): Version => ({ id: `sample-${number}`, idea: "sample", number, by, ask: "", from: [], conversation: "", state: "ready", title, note, why: "", since: 0, picked: false, down: false, ...more });

export const SAMPLE: Wall = {
  ideas: [{ id: "sample", text: "A timer for making tea" }],
  versions: [
    version(1, "purist", "One tap", "The whole screen is the button, and the tea rises behind the time."),
    version(2, "showoff", "Watch it steep", "You read the strength from the colour in the cup."),
    version(3, "tinkerer", "Every knob", "Tea, strength and cup size set the time and the grams of leaf."),
    version(4, "showoff", "Pick and pour", "The cup from 2 with the teas from 3.", { ask: "Keep the cup from 2, add the kinds of tea from 3", from: ["sample-2", "sample-3"] }),
  ],
  rev: 1,
};
export const SAMPLE_CODE: Readonly<Record<string, string>> = { "sample-1": PURIST, "sample-2": SHOWOFF, "sample-3": TINKERER, "sample-4": MIX };
