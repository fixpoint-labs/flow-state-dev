/** The sample: a small finished game with three versions, so there is something to play and tune before anything is built. */
import { type Dial, type Game, NOTHING, type Section, type Version } from "../ui/rules";

const FEAR = `
      // A wolf that nears the light turns along its edge.
      const fromFire = Math.hypot(w.x - FIRE.x, w.y - FIRE.y);
      if (fromFire < glow() + 14) {
        const a = Math.atan2(w.y - FIRE.y, w.x - FIRE.x);
        dx = Math.cos(a) * 1.4 - Math.sin(a) * w.turn;
        dy = Math.sin(a) * 1.4 + Math.cos(a) * w.turn;
      }`;

const night = (wolvesFearLight: boolean) => `// Last Light: keep the fire burning until dawn.
const FIRE = { x: 400, y: 262 };
const TREES = [[70, 90], [215, 62], [585, 58], [735, 110], [60, 300], [745, 330], [190, 440], [420, 462], [640, 436]];
let me, wolves, trees, sparks, snow, fuel, time, wait, torch, swing, hurt, carried, length;

const glow = () => 46 + fuel * 1.5;
const hour = () => Math.min(4, Math.floor((time / length) * 5));

function reset() {
  me = { x: 400, y: 320, hearts: tune.hearts, face: 1, step: 0 };
  wolves = []; sparks = []; carried = 0; fuel = 70; time = 0; wait = 2.5; torch = 0; swing = 0; hurt = 0;
  length = tune.nightLength;
  trees = TREES.map(([x, y]) => ({ x, y, rest: 0 }));
  snow = Array.from({ length: 70 }, () => ({ x: random("snow") * 800, y: random("snow") * 500, v: 12 + random("snow") * 26 }));
}

function update(dt) {
  time += dt;
  fuel -= tune.fireBurn * dt;
  torch = Math.max(0, torch - dt); swing = Math.max(0, swing - dt); hurt = Math.max(0, hurt - dt);
  if (fuel <= 0) return game.over({ won: false, score: Math.floor(time) });
  if (time >= length) return game.over({ won: true, score: Math.floor(time) });

  // Walk.
  let x = (keys.right ? 1 : 0) - (keys.left ? 1 : 0), y = (keys.down ? 1 : 0) - (keys.up ? 1 : 0);
  const far = Math.hypot(x, y) || 1;
  me.x = Math.max(20, Math.min(780, me.x + (x / far) * tune.playerSpeed * dt));
  me.y = Math.max(50, Math.min(480, me.y + (y / far) * tune.playerSpeed * dt));
  if (x) me.face = x;
  me.step += (x || y) ? dt * 10 : 0;

  // Gather, and feed the fire.
  for (const t of trees) {
    t.rest = Math.max(0, t.rest - dt);
    if (t.rest === 0 && carried < tune.carry && Math.hypot(t.x - me.x, t.y - me.y) < 30) {
      carried++; t.rest = tune.treeRegrow; puff(t.x, t.y, "#cfe8d8", 8);
    }
  }
  if (carried > 0 && Math.hypot(FIRE.x - me.x, FIRE.y - me.y) < 44) {
    fuel = Math.min(100, fuel + carried * tune.logHeat);
    puff(FIRE.x, FIRE.y - 10, "#ffb347", 10 * carried); carried = 0;
  }

  // Swing the torch.
  if (keys.pressed.action && torch === 0) {
    torch = tune.torchRest; swing = 0.25;
    for (const w of wolves) if (Math.hypot(w.x - me.x, w.y - me.y) < tune.torchReach) w.flee = 1.6;
  }

  // Wolves come, hour by hour.
  wait -= dt;
  if (wolves.length < tune.wolves[hour()] && wait <= 0) {
    const side = Math.floor(random("wolves") * 4), at = random("wolves");
    wolves.push({ x: side === 0 ? -20 : side === 1 ? 820 : at * 800, y: side === 2 ? 20 : side === 3 ? 520 : 60 + at * 400, flee: 0, face: 1, turn: random("wolves") < 0.5 ? -1 : 1, step: 0 });
    wait = 1.6;
  }
  while (wolves.length > tune.wolves[hour()]) wolves.pop();
  for (const w of wolves) {
    w.flee = Math.max(0, w.flee - dt); w.step += dt * 12;
    let dx = me.x - w.x, dy = me.y - w.y;
    const d = Math.hypot(dx, dy) || 1;
    dx /= d; dy /= d;
    if (w.flee > 0) { dx = -dx; dy = -dy; }${wolvesFearLight ? `
    else {${FEAR}
    }` : ""}
    for (const o of wolves) if (o !== w && Math.hypot(o.x - w.x, o.y - w.y) < 30) { dx += (w.x - o.x) / 30; dy += (w.y - o.y) / 30; }
    const n = Math.hypot(dx, dy) || 1, v = tune.wolfSpeed * (w.flee > 0 ? 1.3 : 1);
    w.x = Math.max(-30, Math.min(830, w.x + (dx / n) * v * dt)); w.y = Math.max(-30, Math.min(530, w.y + (dy / n) * v * dt));
    if (Math.abs(dx) > 0.2) w.face = Math.sign(dx);
    if (d < 24 && hurt === 0 && w.flee === 0) {
      me.hearts--; hurt = 1.2; w.flee = 1; puff(me.x, me.y, "#ff6b6b", 14);
      if (me.hearts <= 0) return game.over({ won: false, score: Math.floor(time) });
    }
  }
  for (const s of sparks) { s.x += s.vx * dt; s.y += s.vy * dt; s.life -= dt; }
  sparks = sparks.filter((s) => s.life > 0);
  if (random("flicker") < 0.3) sparks.push({ x: FIRE.x + random("flicker") * 16 - 8, y: FIRE.y - 12, vx: random("flicker") * 20 - 10, vy: -40 - random("flicker") * 30, life: 0.8, c: "#ff9f43" });
  for (const f of snow) { f.y += f.v * dt; f.x -= f.v * 0.4 * dt; if (f.y > 500) { f.y = 0; } if (f.x < 0) f.x = 800; }
}

function puff(x, y, c, n) {
  for (let i = 0; i < n; i++) { const a = random("puff") * 6.28, v = 30 + random("puff") * 70; sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.5, c }); }
}

function draw(g) {
  const dawn = Math.max(0, time / length - 0.8) * 5;
  g.fillStyle = "#1d2740"; g.fillRect(0, 0, 800, 500);
  g.globalAlpha = dawn * 0.6; g.fillStyle = "#c98a72"; g.fillRect(0, 0, 800, 500); g.globalAlpha = 1;
  const r = glow() * (1 + Math.sin(time * 9) * 0.015);
  const light = g.createRadialGradient(FIRE.x, FIRE.y, 8, FIRE.x, FIRE.y, r * 1.25);
  light.addColorStop(0, "#ffd98a"); light.addColorStop(0.45, "#c9793f"); light.addColorStop(0.8, "rgba(120,70,60,0.55)"); light.addColorStop(1, "rgba(29,39,64,0)");
  g.fillStyle = light; g.beginPath(); g.arc(FIRE.x, FIRE.y, r * 1.25, 0, 7); g.fill();

  for (const t of trees) {
    const k = t.rest === 0 ? 1 : 0.45 + 0.4 * (1 - Math.min(1, t.rest / Math.max(0.1, tune.treeRegrow)));
    g.fillStyle = "rgba(0,0,0,0.25)"; g.beginPath(); g.ellipse(t.x, t.y + 14, 20 * k, 6, 0, 0, 7); g.fill();
    g.fillStyle = t.rest === 0 ? "#5fae8b" : "#3b5a5e";
    for (let i = 0; i < 3; i++) { g.beginPath(); g.moveTo(t.x, t.y + 6 - (28 + i * 14) * k); g.lineTo(t.x - (23 - i * 5) * k, t.y + 14 - i * 14 * k); g.lineTo(t.x + (23 - i * 5) * k, t.y + 14 - i * 14 * k); g.fill(); }
  }

  g.fillStyle = "#4a2f27"; g.fillRect(FIRE.x - 20, FIRE.y + 4, 40, 7); g.fillRect(FIRE.x - 14, FIRE.y - 1, 28, 6);
  const h = 12 + fuel * 0.32;
  [["#ff7b2e", 1], ["#ffc04d", 0.65], ["#fff1b8", 0.35]].forEach(([c, k]) => {
    g.fillStyle = c; g.beginPath(); g.moveTo(FIRE.x - 15 * k, FIRE.y + 3);
    g.quadraticCurveTo(FIRE.x - 17 * k, FIRE.y - h * 0.5 * k, FIRE.x + Math.sin(time * 11) * 4, FIRE.y - h * 1.3 * k);
    g.quadraticCurveTo(FIRE.x + 17 * k, FIRE.y - h * 0.5 * k, FIRE.x + 15 * k, FIRE.y + 3); g.fill();
  });

  for (const w of wolves) {
    const lit = Math.hypot(w.x - FIRE.x, w.y - FIRE.y) < glow() * 1.2;
    g.save(); g.translate(w.x, w.y + Math.sin(w.step) * 1.5); g.scale(w.face, 1);
    g.fillStyle = lit ? "#5b5f78" : "#0f1526";
    g.beginPath(); g.ellipse(-2, 0, 17, 8, 0, 0, 7); g.fill();
    g.beginPath(); g.moveTo(8, -5); g.lineTo(13, -15); g.lineTo(17, -8); g.lineTo(27, -3); g.lineTo(14, 5); g.fill();
    g.beginPath(); g.moveTo(-15, -3); g.lineTo(-29, -9); g.lineTo(-16, 4); g.fill();
    [-12, -6, 6, 11].forEach((lx, i) => g.fillRect(lx, 5, 3, 8 + Math.sin(w.step + i * 2) * 3));
    g.fillStyle = w.flee > 0 ? "#8fd3ff" : "#ffe45c"; g.beginPath(); g.arc(17, -6, 2, 0, 7); g.fill();
    g.restore();
  }

  if (hurt === 0 || Math.floor(time * 12) % 2) {
    g.save(); g.translate(me.x, me.y - Math.abs(Math.sin(me.step)) * 3); g.scale(me.face < 0 ? -1 : 1, 1);
    g.fillStyle = "#e8543f"; g.beginPath(); g.moveTo(-10, 14); g.lineTo(0, -12); g.lineTo(10, 14); g.fill();
    g.fillStyle = "#f6d7b8"; g.beginPath(); g.arc(1, -13, 7, 0, 7); g.fill();
    g.fillStyle = "#b53a2a"; g.beginPath(); g.arc(0, -15, 8, 3.1, 6.3); g.fill();
    for (let i = 0; i < carried; i++) { g.fillStyle = i % 2 ? "#a87146" : "#8a5a37"; g.fillRect(-17, 2 - i * 5, 15, 4); }
    g.restore();
  }
  if (swing > 0) { g.strokeStyle = "#ffd27a"; g.lineWidth = 5; g.globalAlpha = swing * 4; g.beginPath(); g.arc(me.x, me.y, tune.torchReach * (1 - swing), 0, 7); g.stroke(); g.globalAlpha = 1; }

  for (const s of sparks) { g.globalAlpha = Math.min(1, s.life * 2); g.fillStyle = s.c; g.fillRect(s.x - 2, s.y - 2, 4, 4); }
  g.globalAlpha = 0.6; g.fillStyle = "#e8eefc"; for (const f of snow) g.fillRect(f.x, f.y, 2, 2); g.globalAlpha = 1;

  // What the player needs to know.
  g.fillStyle = "rgba(10,14,28,0.72)"; g.fillRect(0, 0, 800, 38);
  g.font = "600 17px system-ui, sans-serif"; g.textBaseline = "middle";
  g.fillStyle = "#ff6b6b"; g.fillText("\\u2665".repeat(Math.max(0, me.hearts)), 16, 20);
  g.fillStyle = "#ffffff"; g.fillText("Fire", 200, 20);
  g.fillStyle = "#38435f"; g.fillRect(242, 13, 150, 13); g.fillStyle = fuel < 25 ? "#ff5a4d" : "#ffb347"; g.fillRect(242, 13, 150 * Math.max(0, fuel) / 100, 13);
  g.fillStyle = "#ffffff"; g.fillText("Logs " + carried + " of " + tune.carry, 420, 20);
  g.textAlign = "right"; g.fillText("Hour " + (hour() + 1) + " of 5", 700, 20);
  g.fillStyle = "#38435f"; g.fillRect(714, 13, 70, 13); g.fillStyle = "#f2c8a8"; g.fillRect(714, 13, 70 * time / length, 13);
}

game.start({ reset, update, draw });
`;

const one = (key: string, name: string, unit: string, min: number, max: number, step: number, value: number, round = false): Dial => ({ key, name, unit, min, max, step, values: [value], labels: [], round });
const DIALS: readonly Dial[] = [
  one("playerSpeed", "Walking speed", "px/s", 60, 300, 5, 160),
  one("carry", "Logs you can carry", "", 1, 6, 1, 3),
  one("hearts", "Hearts", "", 1, 8, 1, 3, true),
  one("fireBurn", "Fire burns down", "%/s", 0, 15, 0.5, 4),
  one("logHeat", "Heat of one log", "%", 2, 40, 1, 14),
  one("treeRegrow", "Tree grows back in", "s", 1, 20, 0.5, 7),
  one("torchReach", "Torch reach", "px", 30, 220, 5, 90),
  one("torchRest", "Torch rest", "s", 0.2, 5, 0.1, 1.5),
  one("wolfSpeed", "Wolf speed", "px/s", 30, 260, 5, 100),
  { key: "wolves", name: "Wolves each hour", unit: "", min: 0, max: 12, step: 1, values: [1, 2, 3, 4, 5], labels: ["Hour 1", "Hour 2", "Hour 3", "Hour 4", "Hour 5"], round: false },
  one("nightLength", "Length of the night", "s", 20, 180, 5, 60, true),
];
const part = (id: string, title: string, text: string): Section => ({ id, title, text, ahead: false, gone: false });
const WOLVES = "They come out of the dark, {wolves} at a time as the night goes on, and run at {wolfSpeed}. One bite costs a heart, and you have {hearts}.";
const sections = (wolves: string): readonly Section[] => [
  part("s1", "Goal", "Keep the fire burning until dawn. The night lasts {nightLength}. If the fire goes out, or you run out of hearts, the night is lost."),
  part("s2", "The fire", "It burns down by {fireBurn}. Each log you bring adds {logHeat}. The light it throws shrinks as it dies."),
  part("s3", "Gathering wood", "Walk at {playerSpeed} and touch a tree to take a log. You can carry {carry}. A tree grows back in {treeRegrow}."),
  part("s4", "Wolves", wolves),
  part("s5", "The torch", "Swing it to scare off every wolf within {torchReach}. Then it rests for {torchRest}."),
];

export function sample(now: number): { readonly game: Game; readonly codes: Readonly<Record<string, string>> } {
  const version = (number: number, title: string, rest: Partial<Version>): Version => ({
    id: `sample-v${number}`,
    number,
    from: number === 1 ? null : `sample-v${number - 1}`,
    ask: "",
    state: "ready",
    title,
    code: "sample-code-1",
    controls: "Arrow keys to walk, Space to swing the torch. Touch trees for logs and carry them to the fire.",
    sections: sections(WOLVES),
    dials: DIALS,
    changes: NOTHING,
    brief: NOTHING,
    byHand: [],
    trouble: "",
    why: "",
    conversation: "",
    since: now,
    ...rest,
  });
  const fear = { code: "sample-code-2", sections: sections(`${WOLVES} They won't step into the firelight, and circle at its edge instead.`) };
  const set = (values: Readonly<Record<string, readonly number[]>>) => DIALS.map((dial) => ({ ...dial, values: values[dial.key] ?? dial.values }));
  return {
    codes: { "sample-code-1": night(false), "sample-code-2": night(true) },
    game: {
      id: "sample",
      title: "Last Light",
      idea: "A small survival game in the snow. You keep a fire going through one night while wolves circle in the dark.",
      sample: true,
      versions: [
        version(1, "First version", {}),
        version(2, "Wolves fear the light", { ...fear, ask: "The fire should be a safe place. Wolves stop at the edge of its light." }),
        version(3, "A hungrier fire", { ...fear, dials: set({ fireBurn: [6], logHeat: [17], wolves: [1, 3, 4, 6, 8] }) }),
      ],
      notes: [
        { id: "sample-n1", version: "sample-v1", at: now, text: "The wolves follow me right up to the fire, so coming back never feels safe.", values: {}, seconds: 24 },
        { id: "sample-n2", version: "sample-v2", at: now, text: "Much better, the light matters now. But I can stand by the fire and wait out the last hour.", values: {}, seconds: 48 },
      ],
      plays: [],
      at: now,
      rev: 0,
    },
  };
}
