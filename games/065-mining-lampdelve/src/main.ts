import { Game, TUNE, applyPreset } from './core/game';
import { Renderer } from './render/renderer';
import { Input } from './render/input';
import { createAIP } from './aip';
import { startLoop } from './render/juice';

const TICK_MS = 100; // 10 tps

const params = new URLSearchParams(location.search);
// ?seed=N、?hz=1〜5（危険度）、?tune=k=v,...
applyPreset(params.get('preset'));
for (const kv of (params.get('tune') ?? '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('=');
  if (k in TUNE) (TUNE as Record<string, number>)[k] = Number(v);
}
let hazard = Number(params.get('hz') ?? TUNE.hazard);

const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new Renderer(canvas);
const input = new Input();
let game = new Game(Number(params.get('seed') ?? 1), hazard);
let aiControlled = false;
/** 人が遊ぶ時は危険度のカードで止めて待つ（1〜5 で選び、Enter か動くキーで出発、v0.3.0） */
let started = false;
const hzSel = document.getElementById('hz') as HTMLSelectElement | null;
if (hzSel) {
  hzSel.value = String(hazard);
  hzSel.addEventListener('change', () => {
    hazard = Number(hzSel.value);
    game = new Game(game.seed, hazard);
    renderer.reset();
    hzSel.blur();
    started = false;
  });
}

const afterStep = () => renderer.consume(game.peek(), game.ev);

window.__AIP__ = createAIP({
  getGame: () => game,
  setGame: (g) => {
    game = g;
    renderer.reset();
  },
  afterStep,
  setAiControlled: (on) => (aiControlled = on),
  hazard: () => hazard,
});

/** 外から次のリセットの危険度を決める（スマホ確認ページの観戦で、ボットの型の危険度に合わせる。規則は変えない） */
(window as unknown as { __setHazard__: (h: number) => void }).__setHazard__ = (h: number) => {
  if (h >= 1 && h <= 5) {
    hazard = h;
    if (hzSel) hzSel.value = String(h);
  }
};

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'enter' && game.over && !aiControlled) {
    game = new Game(game.seed + 1, hazard);
    renderer.reset();
    started = false;
    return;
  }
  if (!started && !aiControlled && /^(enter| |arrow\w+|[wasd])$/.test(k)) {
    started = true;
    return;
  }
  // ラン前（危険度のカードで止まっている間）に 1〜5 で危険度を選び直せる
  if (/^[1-5]$/.test(k) && (!started || game.peek().tick < 30) && !aiControlled) {
    hazard = Number(k);
    if (hzSel) hzSel.value = k;
    game = new Game(game.seed, hazard);
    renderer.reset();
  }
});

// クリック: 隣のマス＝その向きへ歩く・掘る
canvas.addEventListener('pointerdown', (e) => {
  started = true;
  const r = canvas.getBoundingClientRect();
  const px = ((e.clientX - r.left) / r.width) * canvas.width;
  const py = ((e.clientY - r.top) / r.height) * canvas.height;
  const w = renderer.toWorld(px, py);
  const p = game.peek().player;
  const dx = Math.sign(w.x - p.x);
  const dy = Math.sign(w.y - p.y);
  if (Math.abs(w.x - p.x) >= Math.abs(w.y - p.y) && dx) input.push({ type: 'move', dx, dy: 0 });
  else if (dy) input.push({ type: 'move', dx: 0, dy });
});

startLoop({
  tickMs: TICK_MS,
  paused: () => aiControlled || game.over || !started,
  step: () => {
    game.step(input.poll(game.peek()));
    afterStep();
  },
  draw: (dt, now) => renderer.draw(game.peek(), now, dt),
});
