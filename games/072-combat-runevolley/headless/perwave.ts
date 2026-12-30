import { Game, applyPreset } from '../src/core/game';
import { Bot, type Strat } from './simulate';
const st = (process.argv[2] ?? 'hint') as Strat;
applyPreset(process.argv[3]);
const W = 9; const left = Array.from({ length: W }, () => [] as number[]); const hit = Array.from({ length: W }, () => [] as number[]);
let acts = { cast: 0, disc: 0, shopActs: 0 };
for (let sd = 81; sd <= 240; sd++) {
  const g = new Game(sd); const b = new Bot(st, sd); let k = 0;
  while (!g.over && k++ < 5000) { const s = g.peek(); const a = b.act(s); if (s.phase === 'shop') acts.shopActs++; g.step(a); for (const e of g.peek().events) { if (e.t === 'cast') acts.cast++; if (e.t === 'discard') acts.disc++; } }
  const m = g.peek().metrics;
  m.castsLeftByWave.forEach((v, w) => { if (v >= 0) left[w].push(v); });
  m.maxHitByWave.forEach((v, w) => { if (v > 0) hit[w].push(v); });
}
const avg = (x: number[]) => x.reduce((a, b) => a + b, 0) / Math.max(1, x.length);
const med = (x: number[]) => { const y = [...x].sort((a, b) => a - b); return y[Math.floor(y.length / 2)] ?? 0; };
for (let w = 0; w < W; w++) console.log(`wave ${w + 1}: cleared ${left[w].length}  castsLeft avg ${avg(left[w]).toFixed(2)}  oneShot ${(left[w].filter((v) => v === 3).length / Math.max(1, left[w].length)).toFixed(2)}  maxHit median ${Math.round(med(hit[w]))}`);
console.log(JSON.stringify({ perRun: { cast: acts.cast / 160, disc: acts.disc / 160, shop: acts.shopActs / 160 } }));
