// デバッグ用: 1ランの経過（夜の始まりごとの拠点・塔・梁・柵・レイダーのレーン）を出す。npx tsx headless/trace.ts <戦略> <seed> [tune]
import { Game, TUNE } from '../src/core/game';
import { Bot } from './simulate';
const [name, seed, tune] = process.argv.slice(2);
for (const kv of (tune ?? '').split(',').filter(Boolean)) { const [k, v] = kv.split('='); (TUNE as Record<string, number>)[k] = Number(v); }
const g = new Game(Number(seed), 'tremor');
g.tickLimit = 20000;
const bot = new Bot(name);
let prev = '';
while (!g.over && g.tick < 20000) {
  const s = g.getState();
  if (s.phase !== prev) {
    const lanes = s.enemies.filter((e) => e.isRaider).map((e) => e.y);
    console.log(`t${s.tick} ${s.phase} side${s.side} next${s.nextSide} x${s.player.x} money${Math.round(s.player.money)} bases[${s.bases.map((b) => b.x).join(',')}] towers[${s.turrets.map((t) => `${t.x}:${t.y}h${t.height}/${t.slenderLimit}`).join(' ')}] beams[${s.beams.map((b) => `${b.aId}-${b.bId}@${b.level}`).join(' ')}] walls[${(s.beamWalls ?? []).map((w) => `${w.baseX}:${w.lo}-${w.hi}`).join(' ')}] raiderLanes[${lanes.join('')}]`);
    prev = s.phase;
  }
  g.step(bot.decide(s));
}
const s = g.getState();
const m = s.metrics; console.log(JSON.stringify({ money: Math.round(s.player.money), rescues: m.rescues, plunder: m.raidPlunder, holds: m.beamHolds, shifts: m.sideShifts, faced: `${m.facedNights}/${m.sideBaseNights}`, unbeams: m.unbeams, refund: m.unbeamRefunded, hits: m.towerHitsTaken, razed: m.segmentsRazed, arrivals: `${m.bandArrivals}/${m.raidArrivals}`, fallbacks: m.sideFallbacks }));
