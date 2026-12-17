import { Game, TUNE, applyPreset } from './core/game';
import { Renderer } from './render/renderer';
import { Input } from './render/input';
import { createAIP } from './aip';
import { startLoop } from './render/juice';
import type { Meta } from './core/types';

const TICK_MS = 100; // 10 tps

const params = new URLSearchParams(location.search);
// ?seed=N、?tune=k=v,...、?preset=...
applyPreset(params.get('preset'));
for (const kv of (params.get('tune') ?? '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('=');
  if (k in TUNE) (TUNE as Record<string, number>)[k] = Number(v);
}

const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new Renderer(canvas);
const input = new Input();
// 持ち越し（欠片）はページの中だけ（localStorage は使わない）
const meta: Meta = { vigor: 0, edge: 0, revive: 0 };
let bank = 0;
let game = new Game(Number(params.get('seed') ?? 1), { ...meta });
let aiControlled = false;

const afterStep = () => renderer.consume(game.peek());

window.__AIP__ = createAIP({
  getGame: () => game,
  setGame: (g) => {
    game = g;
    renderer.reset();
  },
  afterStep,
  setAiControlled: (on) => (aiControlled = on),
});

/** ランが終わったら欠片で安い順に 体力→鋭さ→再起 を買う（simulate の runSeries と同じ） */
function spend(): void {
  bank += game.peek().shardsRun;
  for (;;) {
    const costV = 6 + meta.vigor * 4;
    const costE = 8 + meta.edge * 5;
    const costR = meta.revive ? 1e9 : 20;
    const c = Math.min(costV, costE, costR);
    if (bank < c) break;
    bank -= c;
    if (c === costR) meta.revive = 1;
    else if (c === costV) meta.vigor++;
    else meta.edge++;
  }
}

window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() === 'r' && game.over && !aiControlled) {
    spend();
    game = new Game(game.seed + 1, { ...meta });
    renderer.reset();
  }
});

const toWorld = (e: PointerEvent) => {
  const r = canvas.getBoundingClientRect();
  const x = ((e.clientX - r.left) / r.width) * canvas.width;
  const y = ((e.clientY - r.top) / r.height) * canvas.height;
  return { px: x, py: y, w: renderer.toWorld(x, y) };
};
canvas.addEventListener('pointermove', (e) => {
  const q = toWorld(e);
  renderer.hover = { x: q.px, y: q.py };
  input.aim = q.w;
});
canvas.addEventListener('pointerleave', () => {
  renderer.hover = null;
  input.aim = null;
});
// クリック: 3択のカード、それ以外は斬る（右クリックでダッシュ）
canvas.addEventListener('pointerdown', (e) => {
  const q = toWorld(e);
  const s = game.peek();
  if (s.phase === 'pick') {
    for (const c of renderer.cards) if (q.px >= c.x && q.px <= c.x + c.w && q.py >= c.y && q.py <= c.y + c.h) input.push({ type: 'pick', i: c.index });
    return;
  }
  const p = s.player;
  if (e.button === 2) input.push({ type: 'dash', dx: q.w.x - p.x, dy: q.w.y - p.y });
  else input.push({ type: 'attack', dx: q.w.x - p.x, dy: q.w.y - p.y });
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

startLoop({
  tickMs: TICK_MS,
  paused: () => aiControlled || game.over,
  step: () => {
    const s = game.peek();
    const a = input.poll(s);
    // 3択の間は選ぶまで進めない
    if (s.phase === 'pick' && a.type !== 'pick') return;
    game.step(a);
    afterStep();
  },
  draw: (dt, now) => renderer.draw(game.peek(), now, dt),
});
