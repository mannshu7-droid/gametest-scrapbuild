import { Game, TUNE, applyPreset } from './core/game';
import { Renderer } from './render/renderer';
import { Input } from './render/input';
import { createAIP } from './aip';
import { startLoop } from './render/juice';
import { STRAT_IDS, type StratId } from './core/types';

const TICK_MS = 100; // 10 tps

const params = new URLSearchParams(location.search);
// ?seed=N、?tune=k=v,...
applyPreset(params.get('preset'));
for (const kv of (params.get('tune') ?? '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('=');
  if (k in TUNE) (TUNE as Record<string, number>)[k] = Number(v);
}

const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new Renderer(canvas);
const input = new Input();
let game = new Game(Number(params.get('seed') ?? 1));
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

const toggle = (id: StratId) => {
  const i = renderer.sel.indexOf(id);
  if (i >= 0) renderer.sel.splice(i, 1);
  else if (renderer.sel.length < 4) renderer.sel.push(id);
};
const launch = () => {
  const ids = renderer.sel.length === 4 ? [...renderer.sel] : [...game.peek().recommend];
  input.push({ type: 'loadout', ids });
};

window.addEventListener('keydown', (e) => {
  const s = game.peek();
  if (s.phase === 'loadout' && !aiControlled) {
    const d = e.code.startsWith('Digit') ? Number(e.code.slice(5)) : NaN;
    if (d >= 1 && d <= 6) toggle(STRAT_IDS[d - 1]);
    if (e.key === 'Enter' || e.key === ' ') launch();
    e.preventDefault();
    return;
  }
  if (e.key.toLowerCase() === 'r' && game.over) {
    game = new Game(game.seed + 1);
    renderer.reset();
  }
});

// マウスの所（投げる先の輪の予告）
canvas.addEventListener('pointermove', (e) => {
  const r = canvas.getBoundingClientRect();
  renderer.hover = { x: ((e.clientX - r.left) / r.width) * canvas.width, y: ((e.clientY - r.top) / r.height) * canvas.height };
});
canvas.addEventListener('pointerleave', () => (renderer.hover = null));

// クリック・タップ: 持ち込みのカード／降下、枠を選んで地面へ投げる
canvas.addEventListener('pointerdown', (e) => {
  const r = canvas.getBoundingClientRect();
  const x = ((e.clientX - r.left) / r.width) * canvas.width;
  const y = ((e.clientY - r.top) / r.height) * canvas.height;
  const inR = (q: { x: number; y: number; w: number; h: number }) => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h;
  const s = game.peek();
  if (s.phase === 'loadout') {
    for (const c of renderer.cards) if (inR(c)) toggle(STRAT_IDS[c.index]);
    if (renderer.launchRect && inR(renderer.launchRect)) launch();
    return;
  }
  for (const sr of renderer.slotRects) {
    if (inR(sr)) {
      renderer.armed = renderer.armed === sr.index ? -1 : sr.index;
      return;
    }
  }
  if (renderer.armed >= 0) {
    const w = renderer.toWorld(x, y);
    input.push({ type: 'call', slot: renderer.armed, x: w.x, y: w.y });
    renderer.armed = -1;
  }
});

startLoop({
  tickMs: TICK_MS,
  paused: () => aiControlled || game.over,
  step: () => {
    const s = game.peek();
    const a = input.poll(s);
    // 持ち込みの画面は選び終えるまで進めない
    if (s.phase === 'loadout' && a.type !== 'loadout') return;
    game.step(a);
    afterStep();
  },
  draw: (dt, now) => renderer.draw(game.peek(), now, dt),
});
