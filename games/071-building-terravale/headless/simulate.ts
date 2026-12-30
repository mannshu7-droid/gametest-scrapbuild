/**
 * ヘッドレスのボットと集計。
 * `npm run simulate -- --seeds 81-240 --strategies hint,p01 [--preset nonew] [--tune k=v,...] [--bot k=v,...]`（結果は標準出力の JSON）
 * 条件は `bot@preset` とも書ける（例: hint@nonew）。最初の条件と同じシードの対の差（diff ± se・勝ち負け）も出す。
 * ブラウザでも同じ Bot を使う（esbuild で __BOTLIB__ にまとめる）。CLI 部分は process がある時だけ動く。
 */
import { Game, TUNE, applyPreset, bulkPlan, flow, indexOf, isTiered, quote, type Tune } from '../src/core/game';
import { GENERATORS, KINDS, MACHINE_STAT, SLOTS, STATS, TPS, type Action, type GameState, type Kind, type SlotState } from '../src/core/types';

export const STRATEGIES = [
  'hint', // おすすめ: 60 秒先の指数の伸び ÷ 値段 が一番よい手（建てる・入れ替える・電気と機械の組）を選ぶ
  'p01', // 野望型: 大きい物ほど好き（値段の重みを軽く、40 秒まで貯める）、新しい種類は開いたらすぐ
  'p02', // あき型: 遠くを見る（120 秒先）、貯めない（10 秒まで）、新しい種類は開いて 30 秒後から、大樹は外さない
  'nobal', // hint から釣り合いを見ない（合計だけを見る）
  'norepl', // hint から入れ替えない（空いた所にだけ建てる）
  'nonewk', // hint から新しい種類（風車・増幅塔・大樹・核融合炉）を使わない
  'noahead', // hint から次の段の割合に先に備えない（今の段の割合だけ見る）
  'flatw', // hint から段ごとの割合を見ない（いつも 1:1:1 で「一番少ない物」を足す＝v1 のおすすめ）
  'nobulkb', // hint からまとめて型上げを使わない
  'random',
] as const;
export type Strat = (typeof STRATEGIES)[number];

export interface BotOpts {
  /** 見積もりの先の秒 */
  horizon: number;
  /** 何秒分の稼ぎまで貯めて待つか */
  wait: number;
  /** 値の重み: 伸び ÷ 値段^costExp */
  costExp: number;
  /** 1 = 釣り合いを見る（指数）、0 = 合計を見る */
  bal: number;
  /** 1 = 入れ替える */
  repl: number;
  /** 1 = 新しい種類を使う */
  newk: number;
  /** 新しい種類が開いてから使うまでの秒 */
  newDelay: number;
  /** 大樹を外さない */
  keepGrove: number;
  /** 何 tick ごとに考えるか */
  react: number;
  /** 1 マス歩く分の重み（伸びを割り引く割合） */
  walkPen: number;
  /** 次の段まで aheadSec 秒を切ったら、次の次の段の割合をこの重みで混ぜて見る（先に備える） */
  ahead: number;
  aheadSec: number;
  /** 1 = 段ごとの割合を見る、0 = いつも 1:1:1 と思う */
  want: number;
  /** 1 = まとめて型上げを使う */
  bulk: number;
}

const BASE: BotOpts = { horizon: 60, wait: 20, costExp: 1, bal: 1, repl: 1, newk: 1, newDelay: 0, keepGrove: 0, react: 5, walkPen: 0.004, ahead: 0.5, aheadSec: 60, want: 1, bulk: 1 };

export function botOpts(st: Strat): BotOpts {
  switch (st) {
    case 'p01':
      return { ...BASE, costExp: 0.75, wait: 40 };
    case 'p02':
      return { ...BASE, horizon: 120, wait: 10, newDelay: 30, keepGrove: 1, react: 15 };
    case 'nobal':
      return { ...BASE, bal: 0 };
    case 'norepl':
      return { ...BASE, repl: 0 };
    case 'nonewk':
      return { ...BASE, newk: 0 };
    case 'noahead':
      return { ...BASE, ahead: 0 };
    case 'flatw':
      return { ...BASE, want: 0, ahead: 0 };
    case 'nobulkb':
      return { ...BASE, bulk: 0 };
    default:
      return { ...BASE };
  }
}

const NEW_KINDS: Kind[] = ['wind', 'amp', 'grove', 'fusion'];

interface Plan {
  steps: { slot: number; kind: Kind; bulk?: boolean }[];
  gain: number;
  cost: number;
}

function cloneSlots(sl: SlotState[]): SlotState[] {
  return sl.map((q) => ({ ...q, b: q.b ? { ...q.b } : null }));
}

export class Bot {
  readonly o: BotOpts;
  private plan: Plan | null = null;
  private wait = 0;
  private unlockedAt: Record<string, number> = {};
  private rngState: number;
  constructor(
    readonly strat: Strat,
    seed: number,
    over: Partial<BotOpts> = {},
  ) {
    this.o = { ...botOpts(strat), ...over };
    this.rngState = (seed * 9301 + 49297) % 233280;
  }

  private rand(): number {
    this.rngState = (this.rngState * 9301 + 49297) % 233280;
    return this.rngState / 233280;
  }

  /** 見積もりの価値（先の指数か合計） */
  private value(s: GameState, rate: Record<string, number>): number {
    const h = this.o.horizon;
    const p = { heat: s.stat.heat + rate.heat * h, air: s.stat.air + rate.air * h, water: s.stat.water + rate.water * h };
    // 0 があると指数は 0 のままなので、見積もりだけ小さな下駄をはかせる
    if (!this.o.bal) return p.heat + p.air + p.water;
    const q = { heat: p.heat + 5, air: p.air + 5, water: p.water + 5 };
    if (!this.o.want) return indexOf(q).index;
    const cur = indexOf(q, s.want);
    const a = this.o.ahead && s.wantNext && s.est.nextSec >= 0 && s.est.nextSec < this.o.aheadSec ? this.o.ahead : 0;
    if (!a) return cur.index;
    const nx = indexOf(q, s.wantNext!);
    return cur.sum * Math.pow(cur.balance, 1 - a) * Math.pow(nx.balance, a);
  }

  private evalSteps(s: GameState, base: number, steps: { slot: number; kind: Kind }[]): number {
    const sl = cloneSlots(s.slots);
    for (const st of steps) {
      const qt = quote(s, st.slot, st.kind);
      if (!qt) return 0;
      sl[st.slot].b = { kind: st.kind, tier: qt.tier, built: s.tick, paid: 0 };
    }
    const f = flow(sl, s.tick, this.o.horizon / 2);
    // 毎秒が 0 になる値を作る手は選ばない（部材の毎秒も同じ形なので、0 になると稼ぎが止まる）
    if (this.o.bal) for (const k of STATS) if (s.rate[k] > 0 && f.rate[k] <= 0) return 0;
    return this.value(s, f.rate) - base;
  }

  private allowed(s: GameState, k: Kind): boolean {
    if (!s.unlocked.includes(k)) return false;
    if (NEW_KINDS.includes(k)) {
      if (!this.o.newk) return false;
      if (this.unlockedAt[k] === undefined) this.unlockedAt[k] = s.tick;
      if (s.tick - this.unlockedAt[k] < this.o.newDelay * TPS && s.gift !== k) return false;
    }
    return true;
  }

  private canPlace(s: GameState, i: number, k: Kind): boolean {
    const q = s.slots[i];
    if (q.ground === 'rock') return false;
    if (q.b) {
      // 型上げはいつでも、別の種類への入れ替えは repl の時だけ・建てて 20 秒は動かさない
      if (q.b.kind !== k) {
        if (!this.o.repl) return false;
        if (this.o.keepGrove && q.b.kind === 'grove') return false;
        if (s.tick - q.b.built < 200) return false;
      }
    }
    return !!quote(s, i, k);
  }

  private priceOf(s: GameState, i: number, k: Kind): number {
    const qt = quote(s, i, k);
    return qt ? Math.max(0, qt.cost) : Infinity;
  }

  private think(s: GameState): Plan | null {
    const kinds = KINDS.filter((k) => this.allowed(s, k));
    const cur = flow(cloneSlots(s.slots), s.tick, this.o.horizon / 2);
    const base = this.value(s, cur.rate);
    const budget = s.parts + s.partsRate * this.o.wait;
    const x = s.builder.x;
    let best: Plan | null = null;
    let bestScore = 0;
    const consider = (steps: { slot: number; kind: Kind }[]) => {
      let cost = 0;
      for (const st of steps) cost += this.priceOf(s, st.slot, st.kind);
      if (cost > budget) return;
      const gain = this.evalSteps(s, base, steps);
      if (gain <= 0) return;
      const dist = Math.abs(steps[0].slot - x);
      const sc = (gain * (1 - this.o.walkPen * dist)) / Math.pow(Math.max(1, cost), this.o.costExp);
      if (sc > bestScore) {
        bestScore = sc;
        best = { steps, gain, cost };
      }
    };
    // 無料の券は必ず使う（一番伸びる所に）
    if (s.gift && kinds.includes(s.gift)) {
      let gb: Plan | null = null;
      let gs = -Infinity;
      for (let i = 0; i < SLOTS; i++) {
        if (!this.canPlace(s, i, s.gift)) continue;
        if (s.slots[i].b && (s.slots[i].b!.kind === 'fusion' || s.slots[i].b!.kind === 'grove')) continue;
        const g = this.evalSteps(s, base, [{ slot: i, kind: s.gift }]);
        if (g > gs) {
          gs = g;
          gb = { steps: [{ slot: i, kind: s.gift }], gain: g, cost: 0 };
        }
      }
      if (gb) return gb;
    }
    for (let i = 0; i < SLOTS; i++) for (const k of kinds) if (this.canPlace(s, i, k)) consider([{ slot: i, kind: k }]);
    // まとめて型上げ（歩かない。2 台以上上がる時だけ）
    if (this.o.bulk && TUNE.bulk) {
      for (const k of kinds) {
        if (!isTiered(k)) continue;
        const bp = bulkPlan(s, k);
        if (bp.slots.length < 2) continue;
        const sl = cloneSlots(s.slots);
        for (const i of bp.slots) sl[i].b = { ...sl[i].b!, tier: sl[i].b!.tier + 1 };
        const gain = this.value(s, flow(sl, s.tick, this.o.horizon / 2).rate) - base;
        if (gain <= 0) continue;
        const sc = gain / Math.pow(Math.max(1, bp.cost), this.o.costExp);
        if (sc > bestScore) {
          bestScore = sc;
          best = { steps: [{ slot: -1, kind: k, bulk: true }], gain, cost: bp.cost };
        }
      }
    }
    // 電気と機械の組（電気が足りない所に機械を足す時）
    const gens = kinds.filter((k) => GENERATORS.includes(k));
    const mach = STATS.map((st) => KINDS.find((k) => MACHINE_STAT[k] === st)!);
    for (const g of gens) {
      const r = g === 'solar' ? TUNE.solarReach : g === 'wind' ? TUNE.windReach : TUNE.fusionReach;
      for (let i = 0; i < SLOTS; i++) {
        if (s.slots[i].b || !this.canPlace(s, i, g)) continue;
        for (let j = Math.max(0, i - r); j <= Math.min(SLOTS - 1, i + r); j++) {
          if (j === i || s.slots[j].b) continue;
          for (const m of mach) if (this.canPlace(s, j, m)) consider([{ slot: i, kind: g }, { slot: j, kind: m }]);
        }
      }
    }
    return best;
  }

  act(s: GameState): Action {
    if (s.over) return { type: 'wait' };
    if (this.strat === 'random') return this.actRandom(s);
    const bd = s.builder;
    if (bd.busy > 0) return { type: 'wait' };
    if (this.wait > 0 && !this.plan) {
      this.wait--;
      return { type: 'wait' };
    }
    if (!this.plan) {
      this.plan = this.think(s);
      if (!this.plan) {
        this.wait = this.o.react;
        return { type: 'wait' };
      }
    }
    const step = this.plan.steps[0];
    if (step.bulk) {
      this.plan = null;
      this.wait = 0;
      return { type: 'bulk', kind: step.kind };
    }
    if (bd.target !== step.slot) return { type: 'goto', slot: step.slot };
    if (bd.x !== step.slot) return { type: 'wait' };
    const price = this.priceOf(s, step.slot, step.kind);
    if (s.parts < price) {
      // 待っている間に考え直す（段が上がって前の型になった時など）
      this.wait++;
      if (this.wait >= this.o.react * 4) {
        this.wait = 0;
        this.plan = null;
      }
      return { type: 'wait' };
    }
    this.wait = 0;
    this.plan.steps.shift();
    if (!this.plan.steps.length) {
      this.plan = null;
      this.wait = 0;
    }
    if (!this.canPlace(s, step.slot, step.kind) || !s.unlocked.includes(step.kind)) {
      this.plan = null;
      return { type: 'wait' };
    }
    return { type: 'build', kind: step.kind };
  }

  private rTarget = -1;
  private rKind: Kind = 'heater';
  private actRandom(s: GameState): Action {
    const bd = s.builder;
    if (bd.busy > 0) return { type: 'wait' };
    if (this.rTarget < 0 || this.rand() < 0.02) {
      this.rTarget = Math.floor(this.rand() * SLOTS);
      this.rKind = s.unlocked[Math.floor(this.rand() * s.unlocked.length)];
    }
    if (bd.target !== this.rTarget) return { type: 'goto', slot: this.rTarget };
    if (bd.x !== this.rTarget) return { type: 'wait' };
    const qt = quote(s, bd.x, this.rKind);
    if (qt && s.parts >= qt.cost) {
      this.rTarget = -1;
      return { type: 'build', kind: this.rKind };
    }
    return { type: 'wait' };
  }
}

export interface RunResult {
  seed: number;
  score: number;
  won: boolean;
  completeSec: number;
  stageSec: number[];
  extra: Record<string, number>;
}

export function runOne(seed: number, strat: Strat, tune: Partial<Tune> = {}, bot: Partial<BotOpts> = {}, preset?: string): RunResult {
  applyPreset(preset);
  Object.assign(TUNE, tune);
  const g = new Game(seed);
  const b = new Bot(strat, seed, bot);
  const cap = TUNE.capSec * TPS + 5;
  let fiveMinStage = 0;
  let fiveMinIndex = 0;
  while (!g.over && g.peek().tick < cap) {
    g.step(b.act(g.peek()));
    if (g.peek().tick === 3000) {
      fiveMinStage = g.peek().stage;
      fiveMinIndex = g.peek().index;
    }
  }
  const s = g.peek();
  const m = s.metrics;
  const done = (k: number) => (m.stageSec[k] >= 0 ? m.stageSec[k] : TUNE.capSec);
  const res: RunResult = {
    seed,
    score: m.score,
    won: s.won,
    completeSec: s.won ? m.completeSec : TUNE.capSec,
    stageSec: m.stageSec,
    extra: {
      s1: done(0),
      s2: done(1),
      s3: done(2),
      s4: done(3),
      s5: done(4),
      stageEnd: s.stage,
      fiveMinStage,
      fiveMinLog: fiveMinIndex > 0 ? Math.log10(fiveMinIndex) : 0,
      indexLog: m.indexLog10,
      builds: m.builds,
      replaces: m.replaces,
      lateKinds: m.kindsByStage[3] + m.kindsByStage[4],
      kinds3: m.kindsByStage[3],
      kinds4: m.kindsByStage[4],
      longestFlat: m.longestFlat,
      runAvg: m.runAvg,
      balanceAvg: m.balanceAvg,
      idleSec: m.idleSec,
      giftsUsed: m.giftsUsed,
      presses: m.presses,
      bulkUps: m.bulkUps,
      etaErr: m.etaErr,
      gap12: done(1) - done(0),
      gap23: done(2) - done(1),
      gap34: done(3) - done(2),
      gap45: done(4) - done(3),
      nWind: m.built.wind ?? 0,
      nAmp: m.built.amp ?? 0,
      nGrove: m.built.grove ?? 0,
      nFusion: m.built.fusion ?? 0,
      endAmp: s.slots.filter((q) => q.b?.kind === 'amp').length,
      endGen: s.slots.filter((q) => q.b && GENERATORS.includes(q.b.kind)).length,
    },
  };
  applyPreset(undefined);
  return res;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const se = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = avg(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1) / xs.length);
};
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function summarize(rs: RunResult[]) {
  const ex: Record<string, number> = {};
  for (const k of Object.keys(rs[0]?.extra ?? {})) ex[k] = r2(avg(rs.map((r) => r.extra[k])));
  return {
    n: rs.length,
    score: r2(avg(rs.map((r) => r.score))),
    scoreSe: r2(se(rs.map((r) => r.score))),
    won: r3(avg(rs.map((r) => (r.won ? 1 : 0)))),
    completeSec: r2(avg(rs.map((r) => r.completeSec))),
    ...ex,
  };
}

export function pairDiff(a: RunResult[], b: RunResult[]) {
  const ds = a.map((r, i) => r.score - b[i].score);
  const ts = a.map((r, i) => r.completeSec - b[i].completeSec);
  return { diff: r2(avg(ds)), se: r2(se(ds)), win: ds.filter((d) => d > 0.001).length, lose: ds.filter((d) => d < -0.001).length, secDiff: r2(avg(ts)), secSe: r2(se(ts)) };
}

function parseKV(s: string | undefined): Record<string, number> {
  const o: Record<string, number> = {};
  for (const kv of (s ?? '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    o[k] = Number(v);
  }
  return o;
}

function main(argv: string[]) {
  const arg = (k: string, d?: string) => {
    const i = argv.indexOf('--' + k);
    return i >= 0 ? argv[i + 1] : d;
  };
  const preset = arg('preset');
  const [a, b] = (arg('seeds', '1-20') as string).split('-').map(Number);
  const seeds: number[] = [];
  for (let i = a; i <= (b ?? a); i++) seeds.push(i);
  const conds = (arg('strategies', STRATEGIES.join(',')) as string).split(',');
  const tune = parseKV(arg('tune')) as Partial<Tune>;
  const bot = parseKV(arg('bot')) as Partial<BotOpts>;
  const res: Record<string, RunResult[]> = {};
  for (const c of conds) {
    const [st, pr] = c.split('@');
    res[c] = seeds.map((sd) => runOne(sd, st as Strat, tune, bot, pr ?? preset));
  }
  const out: Record<string, unknown> = { seeds: `${a}-${b ?? a}`, preset, tune, bot };
  out.results = Object.fromEntries(conds.map((c) => [c, summarize(res[c])]));
  const base = conds[0];
  out.pairs = Object.fromEntries(conds.slice(1).map((c) => [`${base}-${c}`, pairDiff(res[base], res[c])]));
  if (argv.includes('--rows')) out.rows = Object.fromEntries(conds.map((c) => [c, res[c].map((r) => ({ seed: r.seed, score: r.score, completeSec: r.completeSec, ...r.extra }))]));
  console.log(JSON.stringify(out, null, 1));
}

declare const process: { argv: string[] } | undefined;
if (typeof process !== 'undefined' && process?.argv && /simulate/.test(process.argv[1] ?? '')) main(process.argv.slice(2));
