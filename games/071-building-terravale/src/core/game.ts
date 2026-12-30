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
  t3: 40000,
  t4: 4000000,
  t5: 500000000,
  /** 打ち切り（秒） */
  capSec: 900,
  /** 1 = 段ごとに新しい種類が開く（0 = 型が上がるだけ） */
  newKinds: 1,
  /** 1 = 指数 = 合計 × 釣り合い（0 = ただの合計） */
  balanceRule: 1,
  /** 1 = 段が上がると新しい種類を 1 つ無料で建てられる */
  gift: 1,
  /** 無料券の型 = 盤面で一番高い型 − giftDrop（1 より下にはしない） */
  giftDrop: 2,
  /** 1 = 段ごとに求める割合が違う（0 = いつも 1:1:1、v1 と同じ） */
  stageWant: 1,
  /** 段が求める値の重み（他は 1） */
  wantHi: 3,
  /** 1 = まとめて型上げが使える */
  bulk: 1,
  /** まとめて型上げの 1 台の時間（tick） */
  bulkTicks: 3,
  /** 1 = 「あと n 秒」に伸びの伸びを入れる（0 = 今の毎秒のまま、v1） */
  etaGrow: 1,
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
    else if (name === 'flat') TUNE.stageWant = 0;
    else if (name === 'nobulk') TUNE.bulk = 0;
    else if (name === 'v1') {
      TUNE.stageWant = 0;
      TUNE.giftDrop = 0;
      TUNE.bulk = 0;
      TUNE.etaGrow = 0;
      TUNE.t3 = 80000;
      TUNE.t4 = 10000000;
      TUNE.t5 = 5000000000;
    }
  }
}

const STAGE_NAMES = ['荒れ地', '苔', '草', '木', '水', '緑の谷'];
/** 段 i に入るために求める 熱:空気:水（苔は暖かさ・草は空気・木は水・湖は熱と水・緑の谷は全部） */
const STAGE_WANT: [number, number, number][] = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [0, 0, 0],
];
/** 段 i に入るために求める割合（合計 1） */
export function wantOf(i: number): Record<Stat, number> {
  const w = (TUNE.stageWant ? STAGE_WANT[Math.max(0, Math.min(5, i))] : [0, 0, 0]).map((x) => (x ? TUNE.wantHi : 1));
  const t = w[0] + w[1] + w[2];
  return { heat: w[0] / t, air: w[1] / t, water: w[2] / t };
}
const FLAT: Record<Stat, number> = { heat: 1 / 3, air: 1 / 3, water: 1 / 3 };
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
  if (free) tier = tiered ? Math.max(1, Math.min(cap, bestTier(s) - TUNE.giftDrop)) : 1;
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

/**
 * 指数 = 合計 × 釣り合い。釣り合い = Π (今の割合 p ÷ 求める割合 q)^q（p = q の時 1、偏るほど 0 へ）。
 * q が 1:1:1 の時は v1 と同じ「3 × 幾何平均 ÷ 合計」。
 */
export function indexOf(s: Record<Stat, number>, want: Record<Stat, number> = FLAT): { index: number; sum: number; balance: number } {
  const sum = s.heat + s.air + s.water;
  let balance = 0;
  if (sum > 0) {
    let lg = 0;
    for (const k of STATS) {
      const p = Math.max(0, s[k]) / sum;
      if (p <= 0) {
        lg = -Infinity;
        break;
      }
      lg += want[k] * Math.log(p / want[k]);
    }
    balance = Math.exp(lg);
  }
  return { index: TUNE.balanceRule ? sum * balance : sum, sum, balance };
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
    presses: 0,
    bulkUps: 0,
    etaErr: 0,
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
  /** 指数の毎秒の伸び（部材の毎秒と同じ形）の 1 秒ごとの記録（伸びの伸びを測る） */
  private rateHist: number[] = [];
  /** 見積もりの記録（段に入った時に答え合わせ）: [出した tick, 見積もりの秒] */
  private etaLog: [number, number][] = [];
  private etaSum = 0;
  private etaN = 0;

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
      want: wantOf(1),
      wantNext: wantOf(2),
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
      est: { cost: {} as Record<Kind, number>, here: {} as Record<Kind, Quote | null>, nextSec: -1, low: 'heat', bulk: {} as Record<Kind, { n: number; cost: number }> },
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
    if (a.type === 'bulk') return this.bulk(a.kind);
    const sl = s.slots[bd.x];
    if (a.type === 'scrap') {
      if (!sl.b) return;
      s.metrics.presses++;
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
    m.presses++;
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

  /** まとめて型上げ（型の低い物から、払える分だけ。歩かない） */
  private bulk(k: Kind): void {
    const s = this.s;
    if (!TUNE.bulk) return this.ev({ kind: 'deny', slot: s.builder.x, text: 'まとめて型上げは無い' });
    const plan = bulkPlan(s, k);
    if (!plan.slots.length) return this.ev({ kind: 'deny', slot: s.builder.x, text: plan.why });
    const m = s.metrics;
    m.presses++;
    for (const i of plan.slots) {
      const sl = s.slots[i];
      const b = sl.b!;
      const tier = b.tier + 1;
      const cost = costOf(k, tier) - b.paid * TUNE.refund;
      s.parts -= cost;
      this.ev({ kind: 'replace', slot: i, what: k, tier: b.tier, text: 'up' });
      sl.b = { kind: k, tier, built: k === 'grove' ? b.built : s.tick, paid: costOf(k, tier) };
      m.builds++;
      m.bulkUps++;
      m.built[k] = (m.built[k] ?? 0) + 1;
      this.kindsSeen[Math.min(4, s.stage)].add(k);
      const key = k + tier;
      if (!this.seen.has(key)) {
        this.seen.add(key);
        this.markNew();
      }
      this.ev({ kind: 'build', slot: i, what: k, tier, text: 'bulk' });
    }
    s.builder.busy = TUNE.bulkTicks * plan.slots.length;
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
    s.partsRate = TUNE.incomeBase + TUNE.incomeK * indexOf(rate, s.want).index;
    s.parts += s.partsRate / TPS;
    s.metrics.partsEarned += s.partsRate / TPS;
    const ix = indexOf(s.stat, s.want);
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
      this.scoreEta();
      s.want = wantOf(s.stage + 1);
      s.wantNext = s.stage + 2 <= 5 ? wantOf(s.stage + 2) : null;
      const ix = indexOf(s.stat, s.want);
      s.index = ix.index;
      s.balance = ix.balance;
      this.hist = [];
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

  /** 段に入った時、この段の間に 10 秒ごとに出した「あと n 秒」を答え合わせする */
  private scoreEta(): void {
    const now = this.s.tick;
    for (const [t, est] of this.etaLog) {
      const real = (now - t) / TPS;
      if (real < 5) continue;
      const e = est > 0 ? est : 3600;
      this.etaSum += Math.abs(Math.log10(e / real));
      this.etaN++;
    }
    this.etaLog = [];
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
    m.etaErr = this.etaN ? this.etaSum / this.etaN : 0;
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
    const lv = (k: Stat) => (s.stat[k] + s.rate[k] * 30) / s.want[k];
    for (const k of STATS) if (lv(k) < lv(low)) low = k;
    s.est.low = low;
    s.est.nextSec = -1;
    const bk = {} as Record<Kind, { n: number; cost: number }>;
    for (const k of KINDS) {
      const p = bulkPlan(s, k);
      bk[k] = { n: p.slots.length, cost: p.cost };
    }
    s.est.bulk = bk;
    // 伸びの伸び: 指数の毎秒（部材と同じ形）が直近 30 秒で何倍になったか → 指数の速さで伸び続けると見る（v1 は今の毎秒のまま）
    if (s.tick % TPS === 0) {
      this.rateHist.push(Math.max(1e-9, indexOf(s.rate, s.want).index));
      if (this.rateHist.length > 31) this.rateHist.shift();
    }
    let g = 0;
    if (TUNE.etaGrow && this.rateHist.length >= 11) {
      const a = this.rateHist[0];
      const b = this.rateHist[this.rateHist.length - 1];
      g = Math.max(0, Math.min(0.08, Math.log(b / a) / (this.rateHist.length - 1)));
    }
    if (s.stage < 5) {
      const T = s.stages[s.stage + 1].at;
      const grow = (t: number) => (g > 1e-6 ? (Math.exp(g * t) - 1) / g : t);
      const at = (t: number) => {
        const u = grow(t);
        return indexOf({ heat: s.stat.heat + s.rate.heat * u, air: s.stat.air + s.rate.air * u, water: s.stat.water + s.rate.water * u }, s.want).index;
      };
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
      if (s.tick % (10 * TPS) === 0 && s.tick > 0) this.etaLog.push([s.tick, s.est.nextSec]);
    }
  }
}

/** まとめて型上げで上げる置き場（型の低い物から、払える分だけ）と合計の値段 */
export function bulkPlan(s: GameState, k: Kind): { slots: number[]; cost: number; why: string } {
  if (!TUNE.bulk) return { slots: [], cost: 0, why: 'まとめて型上げは無い' };
  if (!isTiered(k)) return { slots: [], cost: 0, why: '型の無い物' };
  const list = s.slots.filter((q) => q.b && q.b.kind === k && q.b.tier < s.maxTier).sort((a, b) => a.b!.tier - b.b!.tier || a.i - b.i);
  if (!list.length) return { slots: [], cost: 0, why: s.slots.some((q) => q.b?.kind === k) ? '型の上限（段が上がると +2）' : 'まだ建てていない' };
  let left = s.parts;
  let cost = 0;
  const out: number[] = [];
  for (const q of list) {
    const c = costOf(k, q.b!.tier + 1) - q.b!.paid * TUNE.refund;
    if (c > left) break;
    left -= c;
    cost += c;
    out.push(q.i);
  }
  return { slots: out, cost, why: out.length ? '' : '部材が足りない' };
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
