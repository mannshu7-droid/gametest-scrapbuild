import { Game, TUNE, applyPreset } from './core/game';
import { Renderer } from './render/renderer';
import { Input } from './render/input';
import { createAIP } from './aip';
import { startLoop } from './render/juice';

const TICK_MS = 100; // 10 tps

const params = new URLSearchParams(location.search);
// ?seed=N、?tune=k=v,...、?speed=N（早送り）
applyPreset(params.get('preset'));
for (const kv of (params.get('tune') ?? '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('=');
  if (k in TUNE) (TUNE as Record<string, number>)[k] = Number(v);
}

const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new Renderer(canvas);
const input = new Input(renderer.ui);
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

// マウス: 乗せたマスがカーソル、クリックで置く（管はドラッグで続けて引ける）、右クリックで外す
const cellOf = (e: PointerEvent) => {
  const r = canvas.getBoundingClientRect();
  return renderer.toCell(((e.clientX - r.left) / r.width) * canvas.width, ((e.clientY - r.top) / r.height) * canvas.height);
};
let drag = false;
canvas.addEventListener('pointermove', (e) => {
  const c = cellOf(e);
  if (c.x < 0 || c.y < 0 || c.x >= 24 || c.y >= 17) return;
  const moved = c.x !== renderer.ui.cx || c.y !== renderer.ui.cy;
  renderer.ui.cx = c.x;
  renderer.ui.cy = c.y;
  if (drag && moved && renderer.ui.tool === 'pipe') input.place();
});
canvas.addEventListener('pointerdown', (e) => {
  const c = cellOf(e);
  if (c.x < 0 || c.y < 0 || c.x >= 24 || c.y >= 17) return;
  renderer.ui.cx = c.x;
  renderer.ui.cy = c.y;
  if (e.button === 2) {
    const t = renderer.ui.tool;
    renderer.ui.tool = 'remove';
    input.place();
    renderer.ui.tool = t;
    return;
  }
  drag = true;
  input.place();
});
window.addEventListener('pointerup', () => (drag = false));
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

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
