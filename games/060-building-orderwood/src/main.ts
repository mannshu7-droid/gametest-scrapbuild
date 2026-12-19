import { Game, TUNE, applyPreset } from './core/game';
import { Renderer, TOOLS } from './render/renderer';
import { Input } from './render/input';
import { createAIP } from './aip';
import { startLoop } from './render/juice';
import { GS } from './core/types';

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
const input = new Input(renderer);
let game = new Game(Number(params.get('seed') ?? 1));
let aiControlled = false;

const afterStep = () => renderer.consume(game.peek());
input.canRoad = (x, y) => !game.canBuild('road', x, y);

window.__AIP__ = createAIP({
  getGame: () => game,
  setGame: (g) => {
    game = g;
    renderer.reset();
  },
  afterStep,
  setAiControlled: (on) => (aiControlled = on),
});

window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() === 'r' && game.over && !aiControlled) {
    game = new Game(game.seed + 1);
    renderer.reset();
  }
});

const toCanvas = (e: PointerEvent) => {
  const r = canvas.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * canvas.width, y: ((e.clientY - r.top) / r.height) * canvas.height };
};
canvas.addEventListener('pointermove', (e) => {
  const q = toCanvas(e);
  const t = renderer.toTile(q.x, q.y);
  if (t) renderer.cursor = t;
  renderer.cursorT = performance.now();
});
// クリック/タップ: パネルのボタン（道具・注文）、盤のマス（置く・開く・直す）
canvas.addEventListener('pointerdown', (e) => {
  const q = toCanvas(e);
  for (const b of renderer.buttons)
    if (q.x >= b.x && q.x <= b.x + b.w && q.y >= b.y && q.y <= b.y + b.h) {
      if (b.act.startsWith('tool')) {
        renderer.tool = TOOLS[Number(b.act.slice(4))];
        renderer.roadAnchor = null;
      }
      else if (b.act.startsWith('deliver')) input.push({ type: 'deliver', slot: Number(b.act.slice(7)) });
      return;
    }
  const t = renderer.toTile(q.x, q.y);
  if (!t) return;
  renderer.cursor = t;
  const s = game.peek();
  const tile = s.tiles[t.y * 15 + t.x];
  const b = s.buildings.find((q2) => q2.x === t.x && q2.y === t.y);
  if (e.button === 2) {
    if (b) input.push({ type: 'pause', x: t.x, y: t.y });
    return;
  }
  if (!tile.open) input.push({ type: 'open', gx: Math.floor(t.x / GS), gy: Math.floor(t.y / GS) });
  else if (b?.wither) input.push({ type: 'repair', x: t.x, y: t.y });
  else input.apply();
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

startLoop({
  tickMs: TICK_MS,
  paused: () => aiControlled || game.over,
  step: () => {
    game.step(input.poll());
    afterStep();
  },
  draw: (dt, now) => renderer.draw(game.peek(), game, now, dt),
});
