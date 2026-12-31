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

const afterStep = () => renderer.consume(game.peek(), game.ev);
// 最初の朝の帯
renderer.consume(game.peek(), game.ev);

window.__AIP__ = createAIP({
  getGame: () => game,
  setGame: (g) => {
    game = g;
    renderer.reset();
    renderer.consume(game.peek(), game.ev);
  },
  afterStep,
  setAiControlled: (on) => (aiControlled = on),
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && game.over && !aiControlled) {
    game = new Game(game.seed + 1);
    renderer.reset();
    renderer.consume(game.peek(), game.ev);
  }
});

// クリック・タップ: 掘る日は押したマスの向きへ 1 歩か 1 打。店ではカードの位置で買う
canvas.addEventListener('pointerdown', (e) => {
  const r = canvas.getBoundingClientRect();
  const px = ((e.clientX - r.left) / r.width) * canvas.width;
  const py = ((e.clientY - r.top) / r.height) * canvas.height;
  const s = game.peek();
  if (s.phase === 'shop') {
    const n = Math.max(1, s.shop.length);
    const w = canvas.width - 120;
    const cw = Math.min(170, (w - 40) / n - 10);
    for (let i = 0; i < s.shop.length; i++) {
      const cx = 60 + w / 2 + (i - (n - 1) / 2) * (cw + 10);
      if (Math.abs(px - cx) < cw / 2) input.push({ type: 'buy', i });
    }
    return;
  }
  if (s.phase !== 'mine') return;
  const wpos = renderer.toWorld(px, py);
  const p = s.player;
  const dx = Math.round(wpos.x) - p.x;
  const dy = Math.round(wpos.y) - p.y;
  if (!dx && !dy) return;
  if (Math.abs(dx) >= Math.abs(dy)) input.push({ type: 'move', dx: Math.sign(dx), dy: 0 });
  else input.push({ type: 'move', dx: 0, dy: Math.sign(dy) });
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
