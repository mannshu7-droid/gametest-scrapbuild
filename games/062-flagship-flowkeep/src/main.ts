import { Game, TUNE, applyPreset } from './core/game';
import { W } from './core/types';
import { Renderer, TOOLS } from './render/renderer';
import { Input } from './render/input';
import { createAIP } from './aip';
import { startLoop } from './render/juice';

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
input.isRock = (x, y) => game.peek().tiles[y * W + x].t === 'rock';

const afterStep = () => {
  renderer.tickAt = performance.now();
  renderer.consume(game.peek());
};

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
  if (e.key.toLowerCase() === 'n' && game.over && !aiControlled) {
    game = new Game(game.seed + 1);
    renderer.reset();
  }
});

const toCanvas = (e: PointerEvent) => {
  const r = canvas.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * canvas.width, y: ((e.clientY - r.top) / r.height) * canvas.height };
};
/** ベルトのドラッグ: なぞった1マス前のベルトを、次のマスの向きに置く */
let drag: { x: number; y: number } | null = null;
canvas.addEventListener('pointermove', (e) => {
  const q = toCanvas(e);
  const t = renderer.toTile(q.x, q.y);
  if (!t) return;
  if (drag && (t.x !== drag.x || t.y !== drag.y) && Math.abs(t.x - drag.x) + Math.abs(t.y - drag.y) === 1) {
    const dir = t.x > drag.x ? 1 : t.x < drag.x ? 3 : t.y > drag.y ? 2 : 0;
    renderer.dir = dir;
    input.push({ type: 'build', kind: 'belt', x: drag.x, y: drag.y, dir });
    drag = { x: t.x, y: t.y };
  }
  renderer.cursor = t;
  renderer.cursorT = performance.now();
});
canvas.addEventListener('pointerup', () => {
  if (drag) input.push({ type: 'build', kind: 'belt', x: drag.x, y: drag.y, dir: renderer.dir });
  drag = null;
});
canvas.addEventListener('pointerdown', (e) => {
  const q = toCanvas(e);
  for (const b of renderer.buttons)
    if (q.x >= b.x && q.x <= b.x + b.w && q.y >= b.y && q.y <= b.y + b.h) {
      if (b.act.startsWith('tool')) renderer.tool = TOOLS[Number(b.act.slice(4))];
      else if (b.act === 'loadcu') input.push({ type: 'load', ore: 'cu' });
      else if (b.act === 'loadfe') input.push({ type: 'load', ore: 'fe' });
      else if (b.act === 'upgrade') input.push({ type: 'upgrade' });
      else if (b.act === 'delay') input.push({ type: 'delay' });
      else if (b.act === 'fix') input.push({ type: 'fix' });
      return;
    }
  const t = renderer.toTile(q.x, q.y);
  if (!t) return;
  renderer.cursor = t;
  // v0.2.0: 壊された跡をタップ（クリック）すると、跡をまとめて直す
  if (e.button !== 2 && game.peek().ghosts.some((g) => g.x === t.x && g.y === t.y)) {
    input.push({ type: 'fix' });
    return;
  }
  if (e.button === 2) {
    input.push({ type: 'remove', x: t.x, y: t.y });
    return;
  }
  if (renderer.tool === 'belt') {
    drag = { x: t.x, y: t.y };
    return;
  }
  input.apply();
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
