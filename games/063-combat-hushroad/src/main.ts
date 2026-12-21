import { Game, TUNE, applyPreset } from './core/game';
import { Renderer } from './render/renderer';
import { Input } from './render/input';
import { createAIP } from './aip';
import { startLoop } from './render/juice';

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

window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() === 'r' && game.over && !aiControlled) {
    game = new Game(game.seed + 1);
    renderer.reset();
  }
});

// クリック: 自分より右なら右へ撃つ、左なら左へ撃つ（タッチの「振り向いて撃つ」の代わり）
canvas.addEventListener('pointerdown', (e) => {
  const r = canvas.getBoundingClientRect();
  const x = ((e.clientX - r.left) / r.width) * canvas.width;
  const y = ((e.clientY - r.top) / r.height) * canvas.height;
  const w = renderer.toWorld(x, y);
  const p = game.peek().player;
  if (e.button === 2) input.push('shove');
  else game.step({ type: 'fire', face: w.x >= p.x ? 1 : -1 }), afterStep();
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

startLoop({
  tickMs: TICK_MS,
  paused: () => aiControlled || game.over,
  step: () => {
    game.step(input.poll(game.peek()));
    afterStep();
  },
  draw: (dt, now) => renderer.draw(game.peek(), now, dt),
});
