// デバッグ用: 1ランの経過（夜ごとの塔の高さ・梁・得点）を出す。npx tsx headless/trace.ts <戦略> <seed> <mode> <ground> <weather> [tune]
import { Game, setTune, type Tune } from '../src/core/game';
import { Bot, PERSONAS } from './simulate';
import type { GameState, Ground, ShiftMode, Weather } from '../src/core/types';
const [name, seed, mode, ground, weather, tune] = process.argv.slice(2);
if (tune) {
  const p: Partial<Tune> = {};
  for (const kv of tune.split(',')) { const [k, v] = kv.split('='); (p as Record<string, number>)[k] = Number(v); }
  setTune(p);
}
const g = new Game(Number(seed), { mode: mode as ShiftMode, ground: ground as Ground, weather: (weather ?? 'rain') as Weather });
const bot = new Bot(PERSONAS.find((p) => p.name === name)!);
while (!g.over) {
  const s = g.peek() as GameState;
  g.step(bot.decide(s));
  const t = g.peek();
  if (t.tick % 500 === 0) console.log(`t${t.tick} ${t.night ? '夜' : '昼'}${t.day} side${t.side} next${t.nextSide} rain${t.rainSide}/${t.nextRain} gold${t.gold.toFixed(0)} score${t.metrics.score} kills${t.metrics.kills} leaks${t.metrics.leaks} h[${t.towers.map((x) => x.h).join(',')}] beams[${t.beams.map((b) => b.h).join(',')}] un${t.metrics.unbeams} rainLost${t.metrics.rainLost}`);
}
