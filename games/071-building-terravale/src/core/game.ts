import { mulberry32, randInt } from './rng';
import {
  GENERATORS,
  KINDS,
  MACHINE_STAT,
  SLOTS,
  STATS,
  TIERED,
  TPS,
  type Action,
  type Building,
  type GameEvent,
  type GameState,
  type Ground,
  type Kind,
  type Metrics,
  type NetState,
  type Quote,
  type SlotState,
  type StageInfo,
  type Stat,
} from './types';

/** バランスの値（?tune=k=v で変えられる。simulate の --tune も同じ） */
export const TUNE = {
  /** 置けない岩・発熱器 ×2 の熱泉・氷掘り ×2 の氷脈・風車 ×2 の尾根 の数 */
  nRock: 3,
  nHot: 2,
  nIce: 2,
  nRidge: 2,
  /** 機械の型 t の毎秒の出力 = outBase × outMul^(t-1)、電気 = powMul^(t-1)、値段 = costBase × costMul^(t-1) */
  outBase: 1,
  outMul: 6,
  powMul: 3,
  costBase: 12,
  costMul: 5,
  /** 太陽板（届く ±2）・風車（届く ±3）の電気と値段（型で ×powMul・×costMul） */
  solarPow: 4,
  solarCost: 10,
  solarReach: 2,
  windPow: 10,
  windCost: 40,
  windReach: 3,
  /** 増幅塔: 隣（±1）の物を ×ampMult。電気 ampPow、値段 ampCost */
  ampMult: 2,
  ampPow: 12,
  ampCost: 500,
  /** 大樹: 電気なしで 3 つの値を毎秒 groveK × outMul^(t-1) ずつ（growSec かけて育つ） */
  groveK: 0.5,
  growSec: 90,
  groveCost: 40,
  /** 核融合炉: 電気 fusionPow × powMul^(t-1)・届く ±fusionReach */
  fusionPow: 60,
  fusionReach: 6,
  fusionCost: 400,
  /** 型の上限 = capBase + capStep × 段 */
  capBase: 3,
  capStep: 2,
  /** 部材の毎秒 = incomeBase + incomeK × 3 つの値の毎秒の指数（合計 × 釣り合い） */
  incomeBase: 1,
  incomeK: 0.15,
  startParts: 40,
  /** 入れ替え・外すで返る割合 */
  refund: 0.5,
  /** 建てる時間・1 マス歩く時間（tick） */
  buildTicks: 5,
  walkTicks: 2,
  /** 段 1〜5 に入る指数 */
  t1: 100,
  t2: 2000,
  t3: 80000,
  t4: 10000000,
  t5: 5000000000,
  /** 打ち切り（秒） */
  capSec: 900,
  /** 1 = 段ごとに新しい種類が開く（0 = 型が上がるだけ） */
  newKinds: 1,
  /** 1 = 指数 = 合計 × 釣り合い（0 = ただの合計） */
  balanceRule: 1,
  /** 1 = 段が上がると新しい種類を 1 つ無料で建てられる */
  gift: 1,
};
export type Tune = typeof TUNE;
const TUNE0: Tune = { ...TUNE };

/** ?preset= で比べる環境（nonew = 新しい種類なし、sum = 釣り合いなし、nogift = 無料券なし） */
export function applyPreset(p: string | null | undefined): void {
  Object.assign(TUNE, TUNE0);
  for (const name of (p ?? '').split('+').filter(Boolean)) {
    if (name === 'nonew') TUNE.newKinds = 0;
    else if (name === 'sum') TUNE.balanceRule = 0;
    else if (name === 'nogift') TUNE.gift = 0;
  }
}

const STAGE_NAMES = ['荒れ地', '苔', '草', '木', '水', '緑の谷'];
const STAGE_UNLOCK: (Kind | null)[] = [null, 'wind', 'amp', 'grove', 'fusion', null];

export function stageTable(): StageInfo[] {
  const at = [0, TUNE.t1, TUNE.t2, TUNE.t3, TUNE.t4, TUNE.t5];
  return STAGE_NAMES.map((name, i) => ({ name, at: at[i], unlock: TUNE.newKinds ? STAGE_UNLOCK[i] : null }));
}

export function isTiered(k: Kind): boolean {
  return TIERED.includes(k);
}

/** 型 t の値段 */
export function costOf(k: Kind, t: number): number {
  const m = Math.pow(TUNE.costMul, t - 1);
  switch (k) {
    case 'heater':
    case 'airgen':
    case 'icedrill':
      return Math.round(TUNE.costBase * m);
    case 'solar':
      return Math.round(TUNE.solarCost * m);
    case 'wind':
      return Math.round(TUNE.windCost * m);
    case 'amp':
      return TUNE.ampCost;
    case 'grove':
      return Math.round(TUNE.groveCost * m);
    case 'fusion':
      return Math.round(TUNE.fusionCost * m);
  }
}

export function tierCap(stage: number): number {
  return TUNE.capBase + TUNE.capStep * stage;
}

/** 盤面で一番高い型 */
export function bestTier(s: GameState): number {
  let t = 1;
  for (const q of s.slots) if (q.b && q.b.tier > t) t = q.b.tier;
  return t;
}

/**
 * その置き場に建てたらどの型でいくらか。空き = 型 1、同じ種類 = 型 +1、別の種類 = 同じ型で入れ替え（前の物が型の無い物なら盤面で一番高い型）。
 * 段が上がった時の無料の券は、その種類を盤面で一番高い型で 1 つ。
 */
export function quote(s: GameState, slot: number, k: Kind): Quote | null {
  const q = s.slots[slot];
  if (!q || q.ground === 'rock' || !s.unlocked.includes(k)) return null;
  const cap = s.maxTier;
  const free = !!TUNE.gift && s.gift === k;
  const tiered = isTiered(k);
  let tier = 1;
  let upgrade = false;
  if (free) tier = tiered ? Math.min(cap, bestTier(s)) : 1;
  else if (q.b && q.b.kind === k) {
    if (!tiered || q.b.tier >= cap) return null;
    tier = q.b.tier + 1;
    upgrade = true;
  } else if (q.b) tier = tiered ? Math.min(cap, isTiered(q.b.kind) ? q.b.tier : bestTier(s)) : 1;
  const back = q.b ? q.b.paid * TUNE.refund : 0;
  const cost = (free ? 0 : costOf(k, tier)) - back;
  return { tier, cost, replace: !!q.b, upgrade, free };
}

/** 電気を出す量（地面の分も） */
export function powerOf(b: Building, g: Ground): number {
  const m = Math.pow(TUNE.powMul, b.tier - 1);
  if (b.kind === 'solar') return TUNE.solarPow * m;
  if (b.kind === 'wind') return TUNE.windPow * m * (g === 'ridge' ? 2 : 1);
  if (b.kind === 'fusion') return TUNE.fusionPow * m;
  return 0;
}

export function reachOf(k: Kind): number {
  return k === 'solar' ? TUNE.solarReach : k === 'wind' ? TUNE.windReach : k === 'fusion' ? TUNE.fusionReach : 0;
}

/** 電気を使う量 */
export function drawOf(b: Building): number {
  if (MACHINE_STAT[b.kind]) return Math.pow(TUNE.powMul, b.tier - 1);
  if (b.kind === 'amp') return TUNE.ampPow;
  return 0;
}

/** 機械の毎秒の出力（電気・増幅の前） */
export function baseOut(b: Building, g: Ground): number {
  if (!MACHINE_STAT[b.kind]) return 0;
  let v = TUNE.outBase * Math.pow(TUNE.outMul, b.tier - 1);
  if (b.kind === 'heater' && g === 'hot') v *= 2;
  if (b.kind === 'icedrill' && g === 'ice') v *= 2;
  if (b.kind === 'airgen' && g === 'ridge') v *= 1.5;
  return v;
}

export function indexOf(s: Record<Stat, number>): { index: number; sum: number; balance: number } {
  const sum = s.heat + s.air + s.water;
  const gm = Math.cbrt(Math.max(0, s.heat) * Math.max(0, s.air) * Math.max(0, s.water));
  const balance = sum > 0 ? (3 * gm) / sum : 0;
  return { index: TUNE.balanceRule ? 3 * gm : sum, sum, balance };
}

function emptyMetrics(): Metrics {
  return {
    score: 0,
    stageSec: [-1, -1, -1, -1, -1],
    completeSec: -1,
    indexLog10: 0,
    builds: 0,
    replaces: 0,
    kindsByStage: [0, 0, 0, 0, 0],
    longestFlat: 0,
    runAvg: 0,
    balanceAvg: 0,
    idleSec: 0,
    partsEarned: 0,
    giftsUsed: 0,
    built: {},
  };
}

export class Game {
  readonly seed: number;
  private s: GameState;
  private seen = new Set<string>();
  private lastNew = 0;
  private kindsSeen: Set<Kind>[] = [new Set(), new Set(), new Set(), new Set(), new Set()];
  private runSum = 0;
  private runN = 0;
  private balSum = 0;
  private hist: number[] = [];

  constructor(seed: number) {
    this.seed = seed;
    const rng = mulberry32(seed * 2654435761 + 71);
    const ground: Ground[] = new Array(SLOTS).fill('soil');
    const free = () => {
      for (;;) {
        const i = randInt(rng, SLOTS);
        if (ground[i] === 'soil') return i;
      }
    };
    for (let k = 0; k < TUNE.nRock; k++) ground[free()] = 'rock';
    for (let k = 0; k < TUNE.nHot; k++) ground[free()] = 'hot';
    for (let k = 0; k < TUNE.nIce; k++) ground[free()] = 'ice';
    for (let k = 0; k < TUNE.nRidge; k++) ground[free()] = 'ridge';
    // 谷の形: 真ん中が低い（水の段で湖になる）＋ゆらぎ
    const ph = rng() * 6.28;
    const slots: SlotState[] = ground.map((g, i) => {
      const u = (i - (SLOTS - 1) / 2) / ((SLOTS - 1) / 2);
      let h = 1.6 * u * u + 0.35 * Math.sin(i * 0.9 + ph);
      if (g === 'ridge') h += 0.9;
      if (g === 'rock') h += 0.5;
      return { i, ground: g, h: Math.max(0, h), b: null, run: 0, linked: false, amp: 1, out: 0, net: -1 };
    });
    this.s = {
      seed,
      tick: 0,
      over: false,
      won: false,
      stage: 0,
      stages: stageTable(),
      maxTier: tierCap(0),
      stat: { heat: 0, air: 0, water: 0 },
      rate: { heat: 0, air: 0, water: 0 },
      index: 0,
      sum: 0,
      balance: 0,
      indexRate: 0,
      parts: TUNE.startParts,
      partsRate: TUNE.incomeBase,
      gift: null,
      unlocked: ['heater', 'airgen', 'icedrill', 'solar'],
      slots,
      nets: [],
      builder: { x: Math.floor(SLOTS / 2), busy: 0, face: 1, target: Math.floor(SLOTS / 2) },
      events: [],
      metrics: emptyMetrics(),
      est: { cost: {} as Record<Kind, number>, here: {} as Record<Kind, Quote | null>, nextSec: -1, low: 'heat' },
    };
    this.refreshEst();
  }

  get over(): boolean {
    return this.s.over;
  }

  /** 描画・ボット用（コピーしない。書き換えないこと） */
  peek(): GameState {
    return this.s;
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.s));
  }

  private ev(e: Omit<GameEvent, 't'>): void {
    this.s.events.push({ t: this.s.tick, ...e });
  }

  step(a: Action = { type: 'wait' }): void {
    const s = this.s;
    if (s.over) return;
    s.events = [];
    this.act(a);
    this.walk();
    this.simulate();
    s.tick++;
    this.checkStage();
    this.refreshEst();
    if (!s.over && s.tick >= TUNE.capSec * TPS) this.finish(false);
  }

  private act(a: Action): void {
    const s = this.s;
    const bd = s.builder;
    if (a.type === 'move') {
      bd.target = Math.max(0, Math.min(SLOTS - 1, bd.x + (a.dir === 'left' ? -1 : 1)));
      return;
    }
    if (a.type === 'goto') {
      bd.target = Math.max(0, Math.min(SLOTS - 1, Math.floor(a.slot)));
      return;
    }
    if (bd.busy > 0 || bd.target !== bd.x) {
      if (a.type === 'build' || a.type === 'scrap') this.ev({ kind: 'deny', slot: bd.x, text: '作業中' });
      return;
    }
    const sl = s.slots[bd.x];
    if (a.type === 'scrap') {
      if (!sl.b) return;
      s.parts += sl.b.paid * TUNE.refund;
      this.ev({ kind: 'replace', slot: sl.i, what: sl.b.kind, text: '外した' });
      sl.b = null;
      bd.busy = TUNE.buildTicks;
      return;
    }
    if (a.type !== 'build') return;
    const k = a.kind;
    if (!KINDS.includes(k) || !s.unlocked.includes(k)) return this.ev({ kind: 'deny', slot: sl.i, text: 'まだ開いていない' });
    if (sl.ground === 'rock') return this.ev({ kind: 'deny', slot: sl.i, text: '岩には置けない' });
    const qt = quote(s, sl.i, k);
    if (!qt) return this.ev({ kind: 'deny', slot: sl.i, text: '型の上限（段が上がると +2）' });
    if (s.parts < qt.cost) return this.ev({ kind: 'deny', slot: sl.i, text: '部材が足りない' });
    const m = s.metrics;
    const tier = qt.tier;
    const cost = qt.free ? 0 : costOf(k, tier);
    if (sl.b) {
      m.replaces += qt.upgrade ? 0 : 1;
      this.ev({ kind: 'replace', slot: sl.i, what: sl.b.kind, tier: sl.b.tier, text: qt.upgrade ? 'up' : 'swap' });
    }
    s.parts -= qt.cost;
    if (qt.free) {
      s.gift = null;
      m.giftsUsed++;
      this.ev({ kind: 'gift', slot: sl.i, what: k });
    }
    // 大樹を同じ所に建て直すと育ちはやり直し
    sl.b = { kind: k, tier, built: s.tick, paid: cost };
    bd.busy = TUNE.buildTicks;
    m.builds++;
    m.built[k] = (m.built[k] ?? 0) + 1;
    this.kindsSeen[Math.min(4, s.stage)].add(k);
    const key = k + tier;
    if (!this.seen.has(key)) {
      this.seen.add(key);
      this.markNew();
    }
    this.ev({ kind: 'build', slot: sl.i, what: k, tier });
  }

  private markNew(): void {
    const sec = (this.s.tick - this.lastNew) / TPS;
    if (sec > this.s.metrics.longestFlat) this.s.metrics.longestFlat = sec;
    this.lastNew = this.s.tick;
  }

  private walkCd = 0;
  private walk(): void {
    const bd = this.s.builder;
    if (bd.busy > 0) bd.busy--;
    if (this.walkCd > 0) this.walkCd--;
    if (bd.target !== bd.x && this.walkCd === 0 && bd.busy === 0) {
      const d = bd.target > bd.x ? 1 : -1;
      bd.x += d;
      bd.face = d;
      this.walkCd = TUNE.walkTicks;
    }
  }

  /** 電気の網・増幅・出力を計算して値を貯める */
  private simulate(): void {
    const s = this.s;
    const f = flow(s.slots, s.tick);
    const rate = f.rate;
    if (f.machines > 0) {
      this.runSum += f.runAvg;
      this.runN++;
    }
    s.rate = rate;
    s.nets = f.nets;
    for (const k of STATS) s.stat[k] += rate[k] / TPS;
    // 部材は「指数の毎秒の伸び」と同じ形（合計 × 釣り合い）から来る＝偏ると部材も減る
    s.partsRate = TUNE.incomeBase + TUNE.incomeK * indexOf(rate).index;
    s.parts += s.partsRate / TPS;
    s.metrics.partsEarned += s.partsRate / TPS;
    const ix = indexOf(s.stat);
    s.index = ix.index;
    s.sum = ix.sum;
    s.balance = ix.balance;
    this.balSum += ix.balance;
    this.hist.push(ix.index);
    if (this.hist.length > TPS) this.hist.shift();
    s.indexRate = this.hist.length > 1 ? ((this.hist[this.hist.length - 1] - this.hist[0]) * TPS) / (this.hist.length - 1) : 0;
    // 部材が溢れている（最新の型の機械 3 台分を越えて貯まっている）
    // 部材が溢れている（型を上げきって、使い道が無いまま貯まっている）
    if (!s.gift && s.parts > 3 * costOf('heater', s.maxTier)) s.metrics.idleSec += 1 / TPS;
  }

  private checkStage(): void {
    const s = this.s;
    while (s.stage < 5 && s.index >= s.stages[s.stage + 1].at) {
      s.stage++;
      const st = s.stages[s.stage];
      s.metrics.stageSec[s.stage - 1] = s.tick / TPS;
      s.maxTier = tierCap(s.stage);
      if (st.unlock) {
        s.unlocked.push(st.unlock);
        if (TUNE.gift) s.gift = st.unlock;
      }
      this.markNew();
      this.ev({ kind: 'stage', stage: s.stage, what: st.unlock ?? undefined, text: st.name });
      if (s.stage === 5) this.finish(true);
    }
  }

  private finish(won: boolean): void {
    const s = this.s;
    s.over = true;
    s.won = won;
    const m = s.metrics;
    if (won) m.completeSec = s.tick / TPS;
    this.markNew();
    m.indexLog10 = s.index > 0 ? Math.log10(s.index) : 0;
    m.runAvg = this.runN ? this.runSum / this.runN : 0;
    m.balanceAvg = s.tick ? this.balSum / s.tick : 0;
    m.kindsByStage = this.kindsSeen.map((x) => x.size);
    // 点 = 段 1〜5 に入った時の残り秒の合計 ÷ 10（早いほど高い）
    let sc = 0;
    for (const t of m.stageSec) if (t >= 0) sc += Math.max(0, TUNE.capSec - t);
    m.score = sc / 10;
    this.ev({ kind: 'done', text: won ? '緑の谷になった' : '時間切れ' });
  }

  private refreshEst(): void {
    const s = this.s;
    const c = {} as Record<Kind, number>;
    const here = {} as Record<Kind, Quote | null>;
    for (const k of KINDS) {
      c[k] = costOf(k, 1);
      here[k] = quote(s, s.builder.x, k);
    }
    s.est.cost = c;
    s.est.here = here;
    let low: Stat = 'heat';
    for (const k of STATS) if (s.stat[k] + s.rate[k] * 30 < s.stat[low] + s.rate[low] * 30) low = k;
    s.est.low = low;
    s.est.nextSec = -1;
    if (s.stage < 5) {
      const T = s.stages[s.stage + 1].at;
      const at = (t: number) =>
        indexOf({ heat: s.stat.heat + s.rate.heat * t, air: s.stat.air + s.rate.air * t, water: s.stat.water + s.rate.water * t }).index;
      if (at(3600) >= T) {
        let lo = 0;
        let hi = 3600;
        for (let k = 0; k < 30; k++) {
          const mid = (lo + hi) / 2;
          if (at(mid) >= T) hi = mid;
          else lo = mid;
        }
        s.est.nextSec = hi;
      }
    }
  }
}

/**
 * 電気の網・増幅・出力（置き場を書き換える: run・linked・amp・out・net）。ボットの見積もりも同じ関数を使う。
 * groveAhead: 大樹の育ちを何秒先として数えるか（見積もり用、普段は 0）
 */
export function flow(sl: SlotState[], tick: number, groveAhead = 0): { rate: Record<Stat, number>; nets: NetState[]; runAvg: number; machines: number } {
  const spans: { from: number; to: number; pow: number }[] = [];
  for (const q of sl) {
    if (q.b && GENERATORS.includes(q.b.kind)) {
      const r = reachOf(q.b.kind);
      spans.push({ from: Math.max(0, q.i - r), to: Math.min(SLOTS - 1, q.i + r), pow: powerOf(q.b, q.ground) });
    }
  }
  spans.sort((a, b) => a.from - b.from);
  const nets: NetState[] = [];
  for (const sp of spans) {
    const last = nets[nets.length - 1];
    if (last && sp.from <= last.to) {
      last.to = Math.max(last.to, sp.to);
      last.supply += sp.pow;
    } else nets.push({ id: nets.length, from: sp.from, to: sp.to, supply: sp.pow, demand: 0 });
  }
  let ni = 0;
  for (const q of sl) {
    while (ni < nets.length && nets[ni].to < q.i) ni++;
    q.net = ni < nets.length && q.i >= nets[ni].from ? ni : -1;
    q.linked = q.net >= 0;
    if (q.b && q.net >= 0) nets[q.net].demand += drawOf(q.b);
  }
  for (const q of sl) {
    if (!q.b) {
      q.run = 0;
      continue;
    }
    const d = drawOf(q.b);
    if (d === 0) q.run = 1;
    else if (q.net < 0) q.run = 0;
    else {
      const n = nets[q.net];
      q.run = Math.min(1, n.supply / Math.max(1e-9, n.demand));
    }
  }
  for (const q of sl) {
    q.amp = 1;
    const l = sl[q.i - 1];
    const r = sl[q.i + 1];
    if (l && l.b && l.b.kind === 'amp' && l.run > 0) q.amp *= 1 + (TUNE.ampMult - 1) * l.run;
    if (r && r.b && r.b.kind === 'amp' && r.run > 0) q.amp *= 1 + (TUNE.ampMult - 1) * r.run;
  }
  const rate: Record<Stat, number> = { heat: 0, air: 0, water: 0 };
  let mRun = 0;
  let mN = 0;
  for (const q of sl) {
    q.out = 0;
    if (!q.b) continue;
    const st = MACHINE_STAT[q.b.kind];
    if (st) {
      q.out = baseOut(q.b, q.ground) * q.run * q.amp;
      rate[st] += q.out;
      mRun += q.run;
      mN++;
    } else if (q.b.kind === 'grove') {
      const age = (tick - q.b.built) / TPS + groveAhead;
      q.out = TUNE.groveK * Math.pow(TUNE.outMul, q.b.tier - 1) * Math.min(1, age / TUNE.growSec) * q.amp;
      for (const k of STATS) rate[k] += q.out;
    }
  }
  return { rate, nets, runAvg: mN ? mRun / mN : 0, machines: mN };
}
