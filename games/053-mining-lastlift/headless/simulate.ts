/**
 * 053-mining-lastlift のヘッドレス検証。型（企画）ごとに N シード回し、指標を JSON で出す。
 *
 *   npm run simulate                                   # 既定: 全型×10シード
 *   npm run simulate -- --seeds 1-80 --strategies p01,hand --tune drillTicks=10
 *   npm run simulate -- --seeds 1-80 --runs            # 1ランずつの結果
 *
 * ブラウザでも同じボットを動かせるように、CLI 部分は typeof process で守る（docs/ai-interface.md）。
 */
import { Game, TUNE, VERSION, applyPreset } from '../src/core/game';
import { Planner, STRATEGIES, type PlanCfg } from '../src/core/plan';
import type { GameState } from '../src/core/types';

export const PERSONAS = STRATEGIES;
export { Planner as Bot };

export interface RunResult {
  strategy: string;
  seed: number;
  won: boolean;
  clearSec: number;
  delivered: number;
  quota: number;
  firstDrillSec: number;
  firstFlowSec: number;
  halfSec: number;
  handMined: number;
  drillMined: number;
  handIn: number;
  upPerMin: number[];
  liftLv: number;
  liftFullSec: number;
  beltJamTicks: number;
  drillsPlaced: number;
  beltsPlaced: number;
  maxDrills: number;
  spent: { drill: number; belt: number; lift: number; beltUp: number; blade: number };
  bottleneck: string[];
  walked: number;
  beltLv: number;
  bladeLv: number;
  maxEntries: number;
  moneyLeft: number;
  items: number;
}

export function runOne(seed: number, cfg: PlanCfg): RunResult {
  const g = new Game(seed);
  const bot = new Planner(cfg, seed);
  let s = g.peek() as GameState;
  while (!s.over) {
    g.step(bot.decide(s));
    s = g.peek();
  }
  const m = s.metrics;
  return {
    strategy: cfg.name,
    seed,
    won: s.won,
    clearSec: m.clearTick < 0 ? -1 : m.clearTick / 10,
    delivered: s.lift.delivered,
    quota: s.quota,
    firstDrillSec: m.firstDrillTick < 0 ? -1 : m.firstDrillTick / 10,
    firstFlowSec: m.firstFlowTick < 0 ? -1 : m.firstFlowTick / 10,
    halfSec: m.halfTick < 0 ? -1 : m.halfTick / 10,
    handMined: m.handMined,
    drillMined: m.drillMined,
    handIn: m.handIn,
    upPerMin: m.upPerMin.map((x) => x ?? 0),
    liftLv: s.lift.lv,
    liftFullSec: m.liftFullTicks / 10,
    beltJamTicks: m.beltJamTicks,
    drillsPlaced: m.drillsPlaced,
    beltsPlaced: m.beltsPlaced,
    maxDrills: m.maxDrills,
    spent: m.spent,
    bottleneck: m.bottleneck,
    walked: m.walked,
    beltLv: s.beltLv,
    bladeLv: s.bladeLv,
    maxEntries: m.maxEntries,
    moneyLeft: s.money,
    items: s.lift.items,
  };
}

function parseSeeds(t: string): number[] {
  const out: number[] = [];
  for (const part of t.split(',')) {
    const [a, b] = part.split('-').map(Number);
    for (let i = a; i <= (b ?? a); i++) out.push(i);
  }
  return out;
}

export function summarize(rs: RunResult[]) {
  const n = rs.length;
  const avg = (f: (r: RunResult) => number) => +(rs.reduce((a, r) => a + f(r), 0) / Math.max(1, n)).toFixed(2);
  const lim = TUNE.limit / 10;
  const bn: Record<string, number> = {};
  for (const r of rs) for (const b of r.bottleneck) bn[b] = (bn[b] ?? 0) + 1;
  return {
    n,
    clearRate: avg((r) => (r.won ? 1 : 0)),
    /** 帰れた時刻（帰れなかったランは締め切りで数える） */
    clearSec: avg((r) => (r.won ? r.clearSec : lim)),
    gold: avg((r) => (r.won && r.clearSec <= 240 ? 1 : 0)),
    silver: avg((r) => (r.won && r.clearSec <= 360 ? 1 : 0)),
    deliveredPct: avg((r) => r.delivered / r.quota),
    halfSec: avg((r) => (r.halfSec < 0 ? lim : r.halfSec)),
    firstDrillSec: avg((r) => (r.firstDrillSec < 0 ? lim : r.firstDrillSec)),
    firstFlowSec: avg((r) => (r.firstFlowSec < 0 ? lim : r.firstFlowSec)),
    drillIn5min: avg((r) => (r.firstDrillSec >= 0 && r.firstDrillSec <= 300 ? 1 : 0)),
    handShare: avg((r) => r.handMined / Math.max(1, r.handMined + r.drillMined)),
    liftLv: avg((r) => r.liftLv),
    liftFullSec: avg((r) => r.liftFullSec),
    maxDrills: avg((r) => r.maxDrills),
    beltsPlaced: avg((r) => r.beltsPlaced),
    upPerMin: Array.from({ length: 12 }, (_, i) => avg((r) => r.upPerMin[i] ?? 0)),
    bottleneck: bn,
    quota: avg((r) => r.quota),
  };
}

function main(argv: string[]) {
  const arg = (k: string) => {
    const i = argv.indexOf('--' + k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  applyPreset(arg('preset'));
  for (const kv of (arg('tune') ?? '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    if (k in TUNE) (TUNE as Record<string, number>)[k] = Number(v);
    else throw new Error('unknown tune ' + k);
  }
  const seeds = parseSeeds(arg('seeds') ?? '1-10');
  const names = (arg('strategies') ?? PERSONAS.map((p) => p.name).join(',')).split(',');
  const out: Record<string, unknown> = {};
  const all: RunResult[] = [];
  for (const nm of names) {
    const cfg = PERSONAS.find((p) => p.name === nm);
    if (!cfg) throw new Error('unknown strategy ' + nm);
    const rs = seeds.map((sd) => runOne(sd, cfg));
    all.push(...rs);
    out[nm] = summarize(rs);
  }
  if (argv.includes('--runs')) console.log(JSON.stringify(all));
  else console.log(JSON.stringify({ version: VERSION, seeds: `${seeds[0]}-${seeds[seeds.length - 1]}`, tune: TUNE, summary: out }, null, 1));
}

if (typeof process !== 'undefined' && process.argv?.[1]?.includes('simulate')) main(process.argv.slice(2));
