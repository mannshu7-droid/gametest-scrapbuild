import { Game, setRules, RULES_046, RULES_048V1, RULES_048V2 } from './core/game';
import { Renderer, troughReason } from './render/renderer';
import { Input } from './render/input';
import { createAIP } from './aip';
import { startLoop } from './render/juice';

const TICK_MS = 100; // 10 tps

const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new Renderer(canvas);
const input = new Input();

const params = new URLSearchParams(location.search);
// 048: 既定は確率つきの予報。?weather=sure で確かな予報（046）、?weather=hidden で見えない（対照）、?weather=none で雨なし。?preset=046 で 046 v0.3.0
if (params.get('preset') === '046') setRules(RULES_046);
if (params.get('preset') === '048v1') setRules(RULES_048V1);
if (params.get('preset') === '048v2') setRules(RULES_048V2);
if (params.get('weather') === 'none') setRules({ weather: 0 });
else if (params.get('weather') === 'hidden') setRules({ weather: 2 });
else if (params.get('weather') === 'sure') setRules({ weather: 1 });
const wf = params.get('wetFrom');
if (wf === 'yesterday' || wf === 'before' || wf === 'today') setRules({ wetFrom: wf });
let game = new Game(Number(params.get('seed') ?? 1));
let aiControlled = false;

window.__AIP__ = createAIP({
  getGame: () => game,
  setGame: (g) => (game = g),
  render: () => renderer.draw(game.getState()),
  setAiControlled: (on) => (aiControlled = on),
});
(window as unknown as { __renderer__: Renderer }).__renderer__ = renderer;

// R キーでリスタート（同じシード）。046 v0.2.0: T で樋を据えられない時は理由を盤面に一瞬出す
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'r' && game.over) game = new Game(game.seed);
  if (k === 't' && !e.repeat && !aiControlled) {
    const s = game.getState();
    const why = troughReason(s);
    if (why) renderer.denied(s, why);
  }
});

// 2026-12-02: ロジックは 10tps のまま、描画は毎フレーム（補間・粒子・揺れ・明かり）。AIP が操っている間はロジックを進めない
let state = game.getState();
startLoop({
  tickMs: TICK_MS,
  paused: () => aiControlled || game.over,
  step: () => {
    game.step(input.poll());
    state = game.getState();
  },
  draw: (_dt, now) => {
    if (aiControlled || state.tick !== game.tick) state = game.getState();
    renderer.draw(state, now);
  },
});
