import { Game, TUNE, applyPreset } from './core/game';
import { Renderer } from './render/renderer';
import { Input } from './render/input';
import { createAIP } from './aip';
import { startLoop } from './render/juice';

const TICK_MS = 100; // 10 tps

const params = new URLSearchParams(location.search);
// ?seed=N、?tune=k=v,...（例 provoke=0・hungerEdge=0）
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

const afterStep = () => renderer.consume(game.peek(), game.ev);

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
  if (e.key.toLowerCase() === 'enter' && game.over && !aiControlled) {
    game = new Game(game.seed + 1);
    renderer.reset();
  }
});

// クリック: 漂流物＝フック、隣の海＝足場、隣か足元の傷んだ足場＝直す
canvas.addEventListener('pointerdown', (e) => {
  const r = canvas.getBoundingClientRect();
  const px = ((e.clientX - r.left) / r.width) * canvas.width;
  const py = ((e.clientY - r.top) / r.height) * canvas.height;
  const w = renderer.toWorld(px, py);
  const s = game.peek();
  const p = s.player;
  const d = s.debris.find((q) => Math.abs(q.x - w.x) <= 0.6 && Math.abs(q.y - w.y) <= 0.8);
  if (d) return input.push({ type: 'hook', id: d.id });
  const t = s.tiles.find((q) => q.x === w.x && q.y === w.y);
  if (!t && Math.abs(w.x - p.x) + Math.abs(w.y - p.y) === 1) return input.push({ type: 'build', kind: 'floor', x: w.x, y: w.y });
  if (t && t.hp < t.maxHp) return input.push({ type: 'repair', x: t.x, y: t.y });
});

startLoop({
  tickMs: TICK_MS,
  paused: () => aiControlled || game.over,
  step: () => {
    game.step(input.poll(game.peek()));
    afterStep();
  },
  draw: (dt, now) => renderer.draw(game.peek(), now, dt),
});
