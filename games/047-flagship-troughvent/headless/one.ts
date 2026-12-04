// デバッグ用: 1ランを回して score と主な指標を1行の JSON で出す（ブラウザとの一致の確かめ用）。npx tsx headless/one.ts <戦略> <seed> [tune]
import { Game, TUNE } from '../src/core/game';
import { Bot } from './simulate';
const [name, seed, tune] = process.argv.slice(2);
for (const kv of (tune ?? '').split(',').filter(Boolean)) { const [k, v] = kv.split('='); (TUNE as Record<string, number>)[k] = Number(v); }
const g = new Game(Number(seed), 'tremor');
g.tickLimit = 20000;
const bot = new Bot(name);
while (!g.over && g.tick < 20000) g.step(bot.decide(g.getState()));
const m = g.getState().metrics;
console.log(JSON.stringify({ name, seed: Number(seed), score: m.score, unbeams: m.unbeams, razed: m.segmentsRazed, rescues: m.rescues, faced: `${m.facedNights}/${m.sideBaseNights}` }));
