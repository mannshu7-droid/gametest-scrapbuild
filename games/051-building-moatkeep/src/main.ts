import { Game, TUNE, WAVES, applyPreset } from './core/game';
import { Renderer } from './render/renderer';
import { Input } from './render/input';
import { createAIP } from './aip';
import { startLoop } from './render/juice';

const TICK_MS = 100; // 10 tps

const params = new URLSearchParams(location.search);
// ?seed=N、?tune=k=v,...（wave.grunt=10/16/24/36 のように波の数も）、?preset=（前の版）
applyPreset(params.get('preset'));
for (const kv of (params.get('tune') ?? '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('=');
  if (k in TUNE) (TUNE as Record<string, number>)[k] = Number(v);
  else if (k.startsWith('wave.')) (WAVES as Record<string, number[]>)[k.slice(5)] = v.split('/').map(Number);
}

const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new Renderer(canvas);
const input = new Input();
input.onPress = () => renderer.swing();
let game = new Game(Number(params.get('seed') ?? 1));
let aiControlled = false;

const afterStep = () => {
  const s = game.getState();
  renderer.consume(s, s.events);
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
  if (e.key.toLowerCase() === 'r' && game.over) {
    game = new Game(game.seed);
    renderer.reset();
  }
});

startLoop({
  tickMs: TICK_MS,
  paused: () => aiControlled || game.over,
  step: () => {
    game.step(input.poll());
    afterStep();
  },
  draw: (dt, now) => {
    renderer.trailWork = aiControlled ? null : input.heldWork();
    renderer.draw(game.getState(), now, dt);
  },
});
