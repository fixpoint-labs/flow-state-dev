/** The wall the first screen shows: one brief, a version from each builder and a mix, checked and decided. It lives in the page only, and every version really works. */
import type { Version, Wall } from "./rules";

const LOOK = `*{box-sizing:border-box}html,body{margin:0;height:100%;overflow:hidden}body{background:#f7f8fa;color:#1c2430;font:14px/1.4 system-ui,sans-serif;display:flex;flex-direction:column;padding:24px 28px;gap:16px}
h1{margin:0;font-size:20px;font-weight:600}h2{margin:0;font-size:15px;font-weight:600}p{margin:0}button,input{font:inherit;color:inherit}button{height:34px;padding:0 14px;border:1px solid #cdd3dc;border-radius:6px;background:#fff;cursor:pointer}button:hover{background:#f0f2f5}button:disabled{opacity:.45;cursor:default}
button.go{background:#1f5fbf;border-color:#1f5fbf;color:#fff}button.go:hover{background:#194fa0}input[type=text]{height:34px;padding:0 10px;border:1px solid #cdd3dc;border-radius:6px;background:#fff}:focus-visible{outline:2px solid #1f5fbf;outline-offset:2px}
.top{display:flex;align-items:center;gap:12px}.top>:first-child{flex:1}.q{color:#5a6575}.over{color:#a4440b;font-weight:600}.box{background:#fff;border:1px solid #e0e4ea;border-radius:8px}.n{text-align:right;font-variant-numeric:tabular-nums}
.rc{border:1px dashed #b9c1cc;border-radius:6px;padding:14px;background:#fcfcfa;font:13px/1.7 ui-monospace,Menlo,monospace}.rc div{display:flex;justify-content:space-between}`;
// Who, what, category, amount, the category's limit, and whether there is a receipt. All made up.
const DATA = `var D=[["Ada M.","Team lunch","Meals",62.4,75,1],["Tomas R.","Train to the client","Travel",148,400,1],["Priya S.","Dinner with a client, six people","Meals",312.8,75,1],["Jonas K.","Design tool, yearly plan","Software",540,100,1],["Mei L.","Taxi from the airport","Travel",38.9,400,1],["Ada M.","Printer paper","Office",24.15,150,1],["Oluwaseun A.","Hotel, three nights","Travel",612,400,0],["Priya S.","Laptop stand","Office",45,150,1]];
var S=D.map(function(){return""}),W=D.map(function(){return""}),el=function(i){return document.getElementById(i)};
function eur(v){return "\\u20ac"+v.toFixed(2)}function over(i){return D[i][3]>D[i][4]}function sum(l){return eur(l.reduce(function(a,i){return a+D[i][3]},0))}function all(f){return D.map(function(_,i){return i}).filter(f)}
function left(){return all(function(i){return !S[i]})}function limit(i){return over(i)?'<span class="over">'+eur(D[i][3]-D[i][4])+" over the "+eur(D[i][4])+" limit</span>":'<span class="q">Within the '+eur(D[i][4])+" limit</span>"}
function receipt(i){return D[i][5]?'<div class="rc"><div><b>Receipt</b><span>'+D[i][2]+"</span></div><div><span>"+D[i][1]+"</span></div><div><b>Total</b><b>"+eur(D[i][3])+"</b></div></div>":'<div class="rc over">No receipt attached</div>'}
function done(){return all(function(i){return S[i]==="ok"}).length+" approved, "+all(function(i){return S[i]==="no"}).length+" declined"}`;
const page = (title: string, style: string, body: string, script: string) => `<!doctype html><title>${title}</title><style>${LOOK}${style}</style>${body}<script>${DATA}${script}</script>`;

const ESSENTIAL = page(
  "Exceptions first",
  `.in{display:flex;align-items:center;gap:16px;padding:16px 18px}.in>div{flex:1}ul{list-style:none;margin:0;padding:0}li{display:grid;grid-template-columns:1fr 90px auto;align-items:center;gap:6px 16px;padding:14px 18px;border-top:1px solid #e9ecf0;min-height:74px}li:first-child{border:0}.a{display:flex;gap:8px;justify-content:flex-end;min-width:330px}.a input{flex:1}`,
  `<div class="top"><h1>Expenses to approve</h1><span class="q" id="d" role="status"></span></div><div class="box in"><div><h2 id="w"></h2><p class="q" id="ws"></p></div><button class="go" id="ok"></button></div><h2>Over the limit</h2><ul class="box" id="l"></ul>`,
  `var ask=-1;function draw(){var w=left().filter(function(i){return !over(i)});el("w").textContent=w.length?w.length+" within the limit":"Everything within the limit is approved";el("ws").textContent=w.length?sum(w)+" in total":"";el("ok").textContent="Approve all "+w.length;el("ok").hidden=!w.length;el("d").textContent=done();
el("l").innerHTML=all(over).map(function(i){return "<li><div><b>"+D[i][0]+"</b> "+D[i][1]+"<br>"+limit(i)+'</div><b class="n">'+eur(D[i][3])+'</b><div class="a">'+(S[i]?'<span class="q">'+(S[i]==="ok"?"Approved":"Declined: "+W[i].replace(/</g,"&lt;"))+'</span><button data-u="'+i+'">Undo</button>':ask===i?'<input type="text" id="y" aria-label="Reason" placeholder="Reason for '+D[i][0]+'"><button data-n="'+i+'">Decline</button>':'<button data-q="'+i+'">Decline</button><button data-o="'+i+'">Approve</button>')+"</div></li>"}).join("")}
el("ok").onclick=function(){left().forEach(function(i){if(!over(i))S[i]="ok"});draw()};el("l").onclick=function(e){var s=e.target.dataset;if(s.o)S[s.o]="ok";if(s.u){S[s.u]="";W[s.u]=""}if(s.q)ask=+s.q;if(s.n){if(!el("y").value.trim())return el("y").focus();W[s.n]=el("y").value;S[s.n]="no";ask=-1}draw();if(s.q)el("y").focus()};draw()`,
);

const GUIDED = page(
  "One at a time",
  `.bar{height:6px;border-radius:3px;background:#e0e4ea}.bar i{display:block;height:100%;border-radius:3px;background:#1f5fbf}.m{flex:1;min-height:0;display:grid;grid-template-columns:1fr 340px;gap:32px;padding:28px}.m h1{font-size:26px}.m .v{font-size:34px;font-weight:600;margin:14px 0 2px}.f{display:flex;gap:8px}.f input{flex:1}table{width:100%;border-collapse:collapse}td{padding:7px 4px;border-top:1px solid #e9ecf0}`,
  `<div class="top"><p id="p" role="status"></p><button id="b">Back</button></div><div class="bar"><i id="i"></i></div><div class="box m" id="m"></div><div class="f" id="f"></div>`,
  `var at=0,ask=false;function go(){ask=false;at++;draw()}function draw(){var end=at>=D.length;el("b").disabled=at===0;el("i").style.width=at/D.length*100+"%";el("p").textContent=end?"Review and send":"Expense "+(at+1)+" of "+D.length;
if(end){el("m").innerHTML="<div><h1>"+done()+'</h1><p class="q">Nothing is final until you send it.</p></div><table>'+D.map(function(x,i){return "<tr><td>"+x[0]+"</td><td>"+(S[i]==="ok"?"Approved":"Declined")+'</td><td class="n">'+eur(x[3])+"</td></tr>"}).join("")+"</table>";el("f").innerHTML='<button class="go" data-s="1">Send the decisions</button>';return}
el("m").innerHTML="<div><h1>"+D[at][1]+'</h1><p class="q">'+D[at][0]+", "+D[at][2]+'</p><p class="v">'+eur(D[at][3])+"</p><p>"+limit(at)+"</p></div><div>"+receipt(at)+"</div>";
el("f").innerHTML=ask?'<input type="text" id="y" aria-label="Reason" placeholder="Why is it declined? '+D[at][0]+' will read this"><button data-c="1">Cancel</button><button data-n="1">Decline</button>':'<button data-q="1">Decline</button><button class="go" data-o="1">Approve and go on</button>'}
el("b").onclick=function(){ask=false;at--;draw()};el("f").onclick=function(e){var s=e.target.dataset;if(s.o){S[at]="ok";go()}else if(s.q){ask=true;draw();el("y").focus()}else if(s.c){ask=false;draw()}else if(s.n){if(!el("y").value.trim())return el("y").focus();W[at]=el("y").value;S[at]="no";go()}else if(s.s){e.target.textContent="Sent";e.target.disabled=true}};draw()`,
);

/** The table of 3, and of 4: which puts what is over the limit first, ticks the rest, and asks for a reason. */
const table = (title: string, mix: boolean) =>
  page(
    title,
    `.g{flex:1;min-height:0;display:grid;grid-template-columns:1fr 270px;gap:16px}.g>.box{overflow:auto}table{width:100%;border-collapse:collapse}th{position:sticky;top:0;background:#fff;text-align:left;font-weight:500;color:#5a6575}th button{height:auto;padding:0;border:0;background:none;color:inherit}th,td{padding:9px 8px;border-bottom:1px solid #e9ecf0}th.n{text-align:right}tr[data-on] td{background:#eef4fc}td:first-child,th:first-child{padding-left:14px;width:36px}input[type=checkbox]{width:16px;height:16px;margin:0;vertical-align:middle}.s{padding:16px;display:flex;flex-direction:column;gap:12px}td button{height:auto;padding:0;border:0;background:none;text-align:left}td button:hover{text-decoration:underline;background:none}.f{display:flex;align-items:center;gap:8px;min-height:34px}.f span{flex:1}.f input{flex:1}`,
    `<div class="top"><h1>Expenses</h1><span class="q" id="d" role="status"></span><label><input type="checkbox" id="oo"> Only over the limit</label></div><div class="g"><div class="box"><table><thead><tr><th><span hidden>Select</span></th><th><button data-k="0">Person</button></th><th><button data-k="1">Expense</button></th><th class="n"><button data-k="3">Amount</button></th><th>Status</th></tr></thead><tbody id="l"></tbody></table></div><div class="box s" id="s"></div></div><div class="f" id="f"></div>`,
    `var MIX=${mix},T={},on=2,by=${mix ? -1 : 0},ask=false;if(MIX)all(function(i){return !over(i)}).forEach(function(i){T[i]=1});function sel(){return left().filter(function(i){return T[i]})}
function draw(){var r=all(function(i){return !el("oo").checked||over(i)}).sort(function(a,b){return by<0?over(b)-over(a)||a-b:D[a][by]>D[b][by]?1:D[a][by]<D[b][by]?-1:a-b}),t=sel();el("d").textContent=done();
el("l").innerHTML=r.map(function(i){return "<tr"+(i===on?" data-on":"")+'><td><input type="checkbox" data-t="'+i+'" aria-label="Select '+D[i][1]+'"'+(T[i]&&!S[i]?" checked":"")+(S[i]?" disabled":"")+"></td><td>"+D[i][0]+'</td><td><button data-v="'+i+'">'+D[i][1]+'</button></td><td class="n'+(over(i)?" over":"")+'">'+eur(D[i][3])+"</td><td>"+(S[i]?(S[i]==="ok"?"Approved":"Declined"):over(i)?'<span class="over">Over limit</span>':'<span class="q">To do</span>')+"</td></tr>"}).join("");
el("s").innerHTML="<div><h2>"+D[on][1]+'</h2><p class="q">'+D[on][0]+", "+D[on][2]+"</p></div><p>"+limit(on)+"</p>"+receipt(on)+(W[on]?"<p>Declined: "+W[on].replace(/</g,"&lt;")+"</p>":"");
el("f").innerHTML=ask&&t.length?'<input type="text" id="y" aria-label="Reason" placeholder="Reason, sent to '+t.length+(t.length>1?" people":" person")+'"><button data-c="1">Cancel</button><button data-n="1">Decline '+t.length+"</button>":"<span>"+t.length+" selected, "+sum(t)+'</span><button data-n="1"'+(t.length?"":" disabled")+'>Decline</button><button class="go" data-o="1"'+(t.length?"":" disabled")+">Approve "+(t.length||"")+"</button>"}
document.onclick=function(e){var s=e.target.dataset;if(s.k)by=+s.k;else if(s.v)on=+s.v;else if(s.t){T[s.t]=!T[s.t];on=+s.t}else if(s.o)sel().forEach(function(i){S[i]="ok"});else if(s.c)ask=false;else if(s.n){if(MIX&&!ask){ask=true;draw();return el("y").focus()}if(MIX&&!el("y").value.trim())return el("y").focus();var w=MIX?el("y").value:"";sel().forEach(function(i){S[i]="no";W[i]=w});ask=false}else if(e.target.id!=="oo")return;draw();var again=s.t?'[data-t="'+s.t+'"]':s.v?'[data-v="'+s.v+'"]':"";if(again&&document.querySelector(again))document.querySelector(again).focus()};draw()`,
  );

const version = (number: number, by: Version["by"], title: string, note: string, marks: Version["marks"], more: Partial<Version> = {}): Version => ({ id: `sample-${number}`, idea: "sample", number, by, ask: "", writer: "", error: "", from: [], conversation: "", state: "ready", take: 1, broke: "", title, note, why: "", since: 0, marks, picked: false, reason: "", handed: "", down: false, ...more });

export const SAMPLE: Wall = {
  ideas: [{ id: "sample", text: "A page where a manager approves expenses", needs: ["Show what is over the limit at a glance", "Approve several at once", "Give a reason when declining", "See the receipt before deciding"], details: "", size: "desktop", writer: "" }],
  versions: [
    version(1, "essential", "Exceptions first", "Approves everything within the limit in one press and lists only the rest.", ["yes", "yes", "yes", "no"]),
    version(2, "guided", "One at a time", "Shows each expense beside its receipt, with a review before sending.", ["yes", "no", "yes", "yes"]),
    version(3, "detailed", "Table with details", "Sorts, filters and selects in a table, with the receipt beside it.", ["yes", "yes", "no", "yes"]),
    version(4, "detailed", "Table, exceptions on top", "Starts with the rest selected, and asks for a reason when declining.", ["yes", "yes", "yes", "yes"], { ask: "Keep the table and receipt of 3. Put exceptions on top and select the rest, like 1. Ask for a reason when declining.", from: ["sample-1", "sample-3"], picked: true, reason: "It does all four, and most weeks take one press." }),
  ],
  rev: 1,
};
export const SAMPLE_CODE: Readonly<Record<string, string>> = { "sample-1": ESSENTIAL, "sample-2": GUIDED, "sample-3": table("Table with details", false), "sample-4": table("Table, exceptions on top", true) };
