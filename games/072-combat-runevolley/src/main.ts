import { Game, TUNE, applyPreset } from './core/game';
import { Renderer } from './render/renderer';
import { Input } from './render/input';
import { createAIP } from './aip';
import { startLoop } from './render/juice';

const TICK_MS = 100; // 10 tps

const params = new URLSearchParams(location.search);
// ?seed=N、?preset=nox|noint|noweak|nosleep、?tune=k=v,...、?speed=N（早送り）
applyPreset(params.get('preset'));
for (const kv of (params.get('tune') ?? '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('=');
  if (k in TUNE) (TUNE as Record<string, number>)[k] = Number(v);
}

const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new Renderer(canvas);
const input = new Input();
// v0.3.0: キーの , . とクリックで同じ「選んでいる部品」を使う
Object.defineProperty(input, 'selPart', { get: () => renderer.ui.selPart, set: (v: number) => (renderer.ui.selPart = v) });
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
  if (e.key.toLowerCase() === 'n' && game.over && !aiControlled) {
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
  renderer.ui.hover = renderer.hit(p.x, p.y, game.peek());
});
canvas.addEventListener('pointerleave', () => {
  renderer.ui.hover = {};
});
canvas.addEventListener('pointerdown', (e) => {
  if (aiControlled) return;
  const p = toCanvas(e);
  const s = game.peek();
  const h = renderer.hit(p.x, p.y, s);
  input.setState(s);
  if (h.card !== undefined) input.push({ type: 'toggle', i: h.card });
  else if (h.enemy !== undefined) input.push({ type: 'aim', i: h.enemy });
  else if (h.part !== undefined) renderer.ui.selPart = renderer.ui.selPart === h.part ? -1 : h.part;
  else if (h.offer !== undefined) input.push({ type: 'buy', i: h.offer });
  else if (h.boost) input.push({ type: 'boost' });
  else if (h.btn === 'cast') input.push({ type: 'cast' });
  else if (h.btn === 'discard') input.push({ type: 'discard' });
  else if (h.btn === 'reroll') input.push({ type: 'reroll' });
  else if (h.btn === 'leave') input.push({ type: 'leave' });
  else if (h.btn === 'left' && renderer.ui.selPart >= 1) {
    input.push({ type: 'moveLeft', i: renderer.ui.selPart });
    renderer.ui.selPart--;
  } else if (h.btn === 'right' && renderer.ui.selPart >= 0 && renderer.ui.selPart < s.parts.length - 1) {
    input.push({ type: 'moveRight', i: renderer.ui.selPart });
    renderer.ui.selPart++;
  } else if (h.btn === 'sell' && renderer.ui.selPart >= 0) {
    input.push({ type: 'sell', i: renderer.ui.selPart });
    renderer.ui.selPart = -1;
  }
});

startLoop({
  tickMs: TICK_MS / speed,
  maxCatchUp: 5 * speed,
  paused: () => aiControlled || game.over,
  step: () => {
    input.setState(game.peek());
    const a = input.poll();
    if (a.type === 'moveLeft') renderer.ui.selPart = Math.max(0, a.i - 1);
    if (a.type === 'moveRight') renderer.ui.selPart = a.i + 1;
    game.step(a);
    afterStep();
  },
  draw: (_dt, now) => renderer.draw(game.peek(), now, _dt),
});
