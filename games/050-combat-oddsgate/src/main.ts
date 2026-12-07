import { Game, TUNE, applyPreset } from './core/game';
import { Renderer } from './render/renderer';
import { Input } from './render/input';
import { createAIP } from './aip';
import { startLoop } from './render/juice';

const TICK_MS = 100; // 10 tps

const params = new URLSearchParams(location.search);
// ?forecast=odds（既定・確率つき）| hidden（予報なし）| sure（確かな予報）、?fence=0 で柵なしの対照、?tune=k=v,...
// ?preset=050v1 で v0.1.0 の規則（分隊なし・大きさの予報なし・2本目¥20）
applyPreset(params.get('preset'));
const fm = params.get('forecast');
if (fm === 'sure') TUNE.forecastMode = 1;
else if (fm === 'hidden') TUNE.forecastMode = 2;
else if (fm === 'odds') TUNE.forecastMode = 3;
if (params.get('fence') === '0') TUNE.fenceOn = 0;
for (const kv of (params.get('tune') ?? '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('=');
  if (k in TUNE) (TUNE as Record<string, number>)[k] = Number(v);
}

const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new Renderer(canvas);
const input = new Input();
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
  if (e.key.toLowerCase() === 'r' && game.over) game = new Game(game.seed);
});

startLoop({
  tickMs: TICK_MS,
  paused: () => aiControlled || game.over,
  step: () => {
    const a = input.poll();
    if (a.type === 'build') {
      const s = game.getState();
      const near = s.gates.findIndex((g) => Math.abs(g.x - s.player.x) <= 1 && Math.abs(g.y - s.player.y) <= 1);
      if (near < 0) renderer.refuse('門のそばで F');
      else if (s.fenceNext[near].why) renderer.refuse(s.fenceNext[near].why!);
    }
    game.step(a);
    afterStep();
  },
  draw: (dt, now) => renderer.draw(game.getState(), now, dt),
});
