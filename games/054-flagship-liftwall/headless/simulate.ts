/**
 * 054-flagship-liftwall のヘッドレス検証。型（企画）ごとに N シード回し、指標を JSON で出す。
 *
 *   npm run simulate                                   # 既定: 全型×10シード
 *   npm run simulate -- --seeds 1-80 --strategies p02,hand --tune oilDmg=80
 *   npm run simulate -- --seeds 1-80 --runs            # 1ランずつの結果
 *
 * ブラウザでも同じボットを動かせるように、CLI 部分は typeof process で守る（docs/ai-interface.md）。
 */
import { Game, TUNE, VERSION, applyPreset } from '../src/core/game';
import { Planner, STRATEGIES, type PlanCfg } from '../src/core/plan';
import type { GameState, WaveStat } from '../src/core/types';

export const PERSONAS = STRATEGIES;
export { Planner as Bot };

export interface RunResult {
  strategy: string;
  seed: number;
  won: boolean;
  /** 落ちた波（0〜3、勝ちは 4） */
  reached: number;
  endSec: number;
  corePct: number;
  delivered: number;
  firstDrillSec: number;
  firstFlowSec: number;
  firstKillSec: number;
  handMined: number;
  drillMined: number;
  upPerMin: number[];
  upByTier: number[];
  liftLv: number;
  beltLv: number;
  bladeLv: number;
  maxDrills: number;
  maxEntries: number;
  spent: Record<string, number>;
  bottleneck: string[];
  waves: WaveStat[];
  atWave: GameState['metrics']['atWave'];
  lv: number;
  weapons: string[];
  evo: number;
  evoSec: number;
  picks: string[];
  heal: number;
  wallsPlaced: number;
  jarsPlaced: number;
  jarKills: number;
  waveSurface: number;
  moneyLeft: number;
}

export function runOne(seed: number, cfg: PlanCfg): RunResult {
  const g = new Game(seed);
  const bot = new Planner(cfg, seed);
  let s = g.peek() as GameState;
  let guard = 0;
  while (!s.over && guard++ < 200000) {
    g.step(bot.decide(s));
    s = g.peek();
  }
  const m = s.metrics;
  const evoT = Object.values(m.evoTick);
  return {
    strategy: cfg.name,
    seed,
    won: s.won,
    reached: s.won ? 4 : Math.max(0, m.waves.length - 1),
    endSec: s.tick / 10,
    corePct: +(s.core / s.coreMax).toFixed(3),
    delivered: s.lift.delivered,
    firstDrillSec: m.firstDrillTick < 0 ? -1 : m.firstDrillTick / 10,
    firstFlowSec: m.firstFlowTick < 0 ? -1 : m.firstFlowTick / 10,
    firstKillSec: m.firstKillTick < 0 ? -1 : m.firstKillTick / 10,
    handMined: m.handMined,
    drillMined: m.drillMined,
    upPerMin: m.upPerMin.map((x) => x ?? 0),
    upByTier: m.upByTier,
    liftLv: s.lift.lv,
    beltLv: s.beltLv,
    bladeLv: s.bladeLv,
    maxDrills: m.maxDrills,
    maxEntries: m.maxEntries,
    spent: m.spent,
    bottleneck: m.bottleneck,
    waves: m.waves,
    atWave: m.atWave,
    lv: s.player.lv,
    weapons: s.player.weapons.map((w) => `${w.id}${w.lv}${w.evo ? 'E' : ''}`),
    evo: s.player.weapons.filter((w) => w.evo).length,
    evoSec: evoT.length ? Math.min(...evoT) / 10 : -1,
    picks: m.picks,
    heal: m.picks.filter((p) => p === 'heal').length,
    wallsPlaced: m.wallsPlaced,
    jarsPlaced: m.jarsPlaced,
    jarKills: s.jars.reduce((a, j) => a + j.kills, 0),
    waveSurface: m.waveTicks ? m.waveSurface / m.waveTicks : 0,
    moneyLeft: s.money,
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
  const by: Record<string, number> = {};
  for (const r of rs) for (const w of r.waves) for (const [k, v] of Object.entries(w.by)) by[k] = (by[k] ?? 0) + v;
  return {
    n,
    winRate: avg((r) => (r.won ? 1 : 0)),
    /** 波ごとに凌いだ割合 */
    survived: [0, 1, 2, 3].map((i) => avg((r) => (r.reached > i ? 1 : 0))),
    corePct: avg((r) => r.corePct),
    delivered: avg((r) => r.delivered),
    firstDrillSec: avg((r) => (r.firstDrillSec < 0 ? 600 : r.firstDrillSec)),
    firstFlowSec: avg((r) => (r.firstFlowSec < 0 ? 600 : r.firstFlowSec)),
    firstKillSec: avg((r) => r.firstKillSec),
    handShare: avg((r) => r.handMined / Math.max(1, r.handMined + r.drillMined)),
    upPerMin: Array.from({ length: 10 }, (_, i) => avg((r) => r.upPerMin[i] ?? 0)),
    upByTier: [0, 1, 2].map((i) => avg((r) => r.upByTier[i] ?? 0)),
    maxDrills: avg((r) => r.maxDrills),
    lv: avg((r) => r.lv),
    evo: avg((r) => r.evo),
    walls: avg((r) => r.wallsPlaced),
    jars: avg((r) => r.jarsPlaced),
    west: [0, 1, 2, 3].map((i) => avg((r) => (r.waves[i] ? r.waves[i].west / Math.max(1, r.waves[i].spawned) : 0))),
    coreLost: [0, 1, 2, 3].map((i) => avg((r) => r.waves[i]?.coreLost ?? 0)),
    moneyAtWave: [0, 1, 2, 3].map((i) => avg((r) => r.atWave[i]?.money ?? 0)),
    killsBy: by,
    waveSurface: avg((r) => r.waveSurface),
    moneyLeft: avg((r) => r.moneyLeft),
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
  else console.log(JSON.stringify({ version: VERSION, seeds: `${seeds[0]}-${seeds[seeds.length - 1]}`, summary: out }, null, 1));
}

if (typeof process !== 'undefined' && process.argv?.[1]?.includes('simulate')) main(process.argv.slice(2));
