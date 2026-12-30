import { Game, TUNE, applyPreset } from './core/game';
import { Renderer } from './render/renderer';
import { Input } from './render/input';
import { createAIP } from './aip';
import { startLoop } from './render/juice';

const TICK_MS = 100; // 10 tps

const params = new URLSearchParams(location.search);
// ?seed=N、?preset=nonew|sum|nogift、?tune=k=v,...、?speed=N（早送り）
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
const speed = Math.max(1, Number(params.get('speed') ?? 1));

const afterStep = () => renderer.consume(game.peek());

window.__AIP__ = createAIP({
  getGame: () => game,
  setGame: (g) => {
    game = g;
    renderer.reset();
  },
  afterStep,
  setAiControlled: (on) => {
    aiControlled = on;
    renderer.ui.human = !on;
  },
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
  const p = toCanvas(e);
  const h = renderer.hit(p.x, p.y);
  renderer.ui.hover = h.slot ?? -1;
  renderer.ui.hoverKind = h.kind ?? null;
  renderer.ui.hoverBulk = !!h.bulk;
});
canvas.addEventListener('pointerleave', () => {
  renderer.ui.hover = -1;
  renderer.ui.hoverKind = null;
  renderer.ui.hoverBulk = false;
});
canvas.addEventListener('pointerdown', (e) => {
  if (aiControlled) return;
  const p = toCanvas(e);
  const h = renderer.hit(p.x, p.y);
  input.setState(game.peek());
  if (h.slot !== undefined) input.goto(h.slot);
  else if (h.kind) input.build(h.kind);
  else if (h.bulk) input.bulk();
  // タッチ（ホバーが無い）は、空き地に立つと開いている発電の物の範囲が全部薄く出て、建てた後はその範囲がはっきり出る
});

startLoop({
  tickMs: TICK_MS / speed,
  maxCatchUp: 5 * speed,
  paused: () => aiControlled || game.over,
  step: () => {
    input.setState(game.peek());
    game.step(input.poll());
    afterStep();
  },
  draw: (dt, now) => renderer.draw(game.peek(), now, dt),
});
