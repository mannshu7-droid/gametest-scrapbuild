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
  const s = game.peek();
  if (s.phase === 'camp' && !aiControlled) {
    const d = e.code.startsWith('Digit') ? Number(e.code.slice(5)) : NaN;
    if (d >= 1 && d <= 3 && s.offers[d - 1]) input.push({ type: 'upgrade', id: s.offers[d - 1] });
    if (e.key === 'Enter') input.push({ type: 'skip' });
    e.preventDefault();
    return;
  }
  if (e.key.toLowerCase() === 'r' && game.over) {
    game = new Game(game.seed + 1);
    renderer.reset();
  }
});

canvas.addEventListener('pointerdown', (e) => {
  const r = canvas.getBoundingClientRect();
  const x = ((e.clientX - r.left) / r.width) * canvas.width;
  const y = ((e.clientY - r.top) / r.height) * canvas.height;
  const inR = (q: { x: number; y: number; w: number; h: number }) => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h;
  const s = game.peek();
  if (s.phase !== 'camp') return;
  for (const c of renderer.cards) if (inR(c) && s.offers[c.index]) input.push({ type: 'upgrade', id: s.offers[c.index] });
  if (renderer.skipRect && inR(renderer.skipRect)) input.push({ type: 'skip' });
});

startLoop({
  tickMs: TICK_MS,
  paused: () => aiControlled || game.over,
  step: () => {
    const s = game.peek();
    const a = input.poll(s);
    // 野営は選ぶまで進めない
    if (s.phase === 'camp' && a.type !== 'upgrade' && a.type !== 'skip') return;
    game.step(a);
    afterStep();
  },
  draw: (dt, now) => renderer.draw(game.peek(), now, dt),
});
