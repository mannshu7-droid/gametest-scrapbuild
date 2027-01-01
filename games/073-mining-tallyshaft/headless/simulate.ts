/**
 * ヘッドレスのボット（npm run simulate）。ブラウザの単一HTMLにも esbuild で埋め込んで __AIP__ 越しに同じ判断をする。
 * 使い方: tsx headless/simulate.ts [--bots hint,p01,…] [--seeds 81-240] [--tune k=v,…] [--rows]
 *   --rows で 1 シード 1 行（JSON）を出す（同じシードの対の差を外で数える）
 */
import { Game, TUNE, DEPOT_X, STORE_X, SHAFT_X, applyPreset, oreYen, oreW, rateOf } from '../src/core/game';
import type { Action, GameState, Upgrades } from '../src/core/types';

export interface BotOpts {
  /** 帰る時: 残り時間 ≤ 帰りの tick × backK ＋ backAdd */
  backK: number;
  backAdd: number;
  /** 掘りに行ってよい坑（1 浅い・2 中・3 深い） */
  shafts: number[];
  /** 売り方: just（売る日にノルマぎりぎり、残りは持ち越す）・all（売る日に全部）・early（毎回全部、その日の率で）・safe（3 日目に 77% で届くなら売り切って安心） */
  sell: 'just' | 'all' | 'early' | 'safe';
  /** just: ノルマに届いた後、在庫の重さがこれを越える分は（重さあたり安い物から）売る＝持ち越す上限 */
  carryMax: number;
  /** 倉庫が満ちて袋が残ったら、在庫の安い物から売って空ける */
  makeRoom: boolean;
  /** 買う順 */
  buy: (keyof Upgrades)[];
  /** 深い鉱石の好み（値段 ^ bias） */
  bias: number;
  /** 朝に坑を 1 本に決める（坑×★ の 1 日の見込み ¥ の表で一番高い坑、掘り尽くしたら他も）。null なら鉱石ごとに選ぶ */
  zoneTable: number[][] | null;
  random: boolean;
  /** 3 日目に売り場の前で: 売る日にノルマに届かない見込み（予報の幅で一様）がこれを越えたら、77% でノルマまで売って確定させる（1 なら見ない） */
  riskK: number;
  /** 予報の中心が 3 日目の率（77%）より低ければ、ノルマに要る分を 3 日目に売る */
  evSell: boolean;
}

/** 坑×★ の 1 日の見込み（固定の坑のボット、調整の組 1〜30 の平均。人が数日で覚える「浅い ★3 は深い坑より稼げる」） */
export const DAY_TABLE = [
  [0, 0, 0, 0],
  [0, 105, 215, 345],
  [0, 200, 315, 355],
  [0, 240, 280, 310],
];

const DEF: BotOpts = {
  backK: 1.12,
  backAdd: 16,
  shafts: [1, 2, 3],
  sell: 'just',
  carryMax: 40,
  makeRoom: true,
  buy: ['pick', 'bag', 'frame', 'shelf', 'early'],
  bias: 1,
  zoneTable: DAY_TABLE,
  random: false,
  riskK: 0.25,
  evSell: true,
};

export const BOTS: Record<string, Partial<BotOpts>> = {
  /** おすすめ: 朝に ★ と坑の見込みの表で坑を決め、帰りは 1.12 倍の余裕、売る日にノルマを越えるまで売り、持ち越すのは倉庫の半分（重さ 40）まで */
  hint: {},
  /** 野望型: 深い鉱石が好き・帰りの余裕が薄い・つるはしから */
  p01: { bias: 1.4, backK: 1.0, backAdd: 6, carryMax: 60, riskK: 0.5, buy: ['pick', 'frame', 'bag', 'early', 'shelf'] },
  /** あき型: 余裕を厚く・3 日目に 77% で届くなら売って安心・倉庫と袋から */
  p02: { backK: 1.45, backAdd: 60, sell: 'safe', carryMax: 20, riskK: 0, buy: ['shelf', 'bag', 'pick', 'frame', 'early'] },
  /** hint の売り方を p02 と同じ「3 日目に 77% で届くなら売って安心」に */
  safe: { sell: 'safe' },
  /** 予報を見ない（売る日まで待つ、v1 の hint と同じ売り方） */
  nofc: { riskK: 1, evSell: false },
  /** 予報の中心だけ見る（危険は見ない） */
  evonly: { riskK: 1 },
  /** 危険だけ見る（中心で得かは見ない） */
  riskonly: { evSell: false },
  /** 慎重: 少しでも届かない見込みがあれば 3 日目に確定 */
  risk10: { riskK: 0.1 },
  risk50: { riskK: 0.5 },
  /** 売る日に全部売る（持ち越さない） */
  sellall: { sell: 'all' },
  /** 帰るたびにその日の率で全部売る */
  early: { sell: 'early' },
  /** 倉庫が満ちても売って空けない */
  noroom: { makeRoom: false },
  shallow: { shafts: [1] },
  mid: { shafts: [2] },
  deep: { shafts: [3] },
  /** 帰りの余裕を削る（置いていかれやすい） */
  tight: { backK: 0.95, backAdd: 0 },
  /** 帰りの余裕を厚く */
  wide: { backK: 1.5, backAdd: 60 },
  deepish: { bias: 1.4 },
  flatpref: { bias: 0.7 },
  /** 朝に坑を決めず、鉱石ごとに時間あたりで選ぶ */
  greedy: { zoneTable: null },
  /** ★ を見ない（いつも深い坑から） */
  nostar: { zoneTable: [[0, 0, 0, 0], [0, 1, 1, 1], [0, 2, 2, 2], [0, 3, 3, 3]] },
  c0: { carryMax: 0 },
  c20: { carryMax: 20 },
  c40: { carryMax: 40 },
  c60: { carryMax: 60 },
  /** 持ち越しの上限なし（売る日にノルマぎりぎりだけ売る） */
  cmax: { carryMax: 9999 },
  random: { random: true },
  /** 店で何も買わない（店の値打ちの対照） */
  noshop: { buy: [] },
};

export const PERSONAS = Object.keys(BOTS);

class Heap {
  k: number[] = [];
  v: number[] = [];
  push(key: number, val: number): void {
    const k = this.k;
    const v = this.v;
    k.push(key);
    v.push(val);
    let i = k.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= k[i]) break;
      [k[p], k[i]] = [k[i], k[p]];
      [v[p], v[i]] = [v[i], v[p]];
      i = p;
    }
  }
  pop(): number {
    const k = this.k;
    const v = this.v;
    const top = v[0];
    const lk = k.pop()!;
    const lv = v.pop()!;
    if (k.length) {
      k[0] = lk;
      v[0] = lv;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < k.length && k[l] < k[m]) m = l;
        if (r < k.length && k[r] < k[m]) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i], k[m]];
        [v[m], v[i]] = [v[i], v[m]];
        i = m;
      }
    }
    return top;
  }
  get size(): number {
    return this.k.length;
  }
}

export class Bot {
  o: BotOpts;
  private rnd: () => number;
  private dist: Float64Array | null = null;
  private prev: Int32Array | null = null;
  private lastPhaseKey = '';
  /** 今日の坑（0 なら決めない） */
  private today = 0;

  constructor(name: string | Partial<BotOpts> = 'hint', seed = 1) {
    const o = typeof name === 'string' ? BOTS[name] ?? {} : name;
    this.o = { ...DEF, ...o };
    let a = (seed * 7919 + 17) >>> 0;
    this.rnd = () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** mobile-html.mjs は decide を呼ぶ */
  decide(s: GameState): Action {
    return this.act(s);
  }

  act(s: GameState): Action {
    const o = this.o;
    if (s.over) return { type: 'wait' };
    if (s.phase === 'sell') {
      if (o.random) return this.rnd() < 0.5 ? { type: 'sellAll' } : { type: 'done' };
      if (o.sell === 'all' || o.sell === 'early') {
        if (s.stock.some((n, k) => k > 0 && n > 0)) return { type: 'sellAll' };
        return { type: 'done' };
      }
      if (s.sold < s.quota && s.stock.some((n, k) => k > 0 && n > 0)) {
        const v = s.stock.reduce((a, n, k) => a + n * oreYen(k), 0) * s.rate;
        if (s.sold + v < s.quota) return { type: 'sellAll' };
        return { type: 'sellTo' };
      }
      if (s.sold >= s.quota && s.stockW > o.carryMax) for (let k = 1; k <= 4; k++) if (s.stock[k] > 0) return { type: 'sell', kind: k };
      return { type: 'done' };
    }
    if (s.phase === 'shop') {
      if (o.random) {
        if (s.shop.length && this.rnd() < 0.5) return { type: 'buy', i: Math.floor(this.rnd() * s.shop.length) };
        return { type: 'done' };
      }
      for (const id of o.buy) {
        const i = s.shop.findIndex((it) => it.id === id);
        if (i >= 0 && s.shop[i].cost <= s.credits) return { type: 'buy', i };
      }
      return { type: 'done' };
    }
    // 掘る日
    const p = s.player;
    if (o.random) {
      if (p.cd > 0) return { type: 'wait' };
      const d = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ][Math.floor(this.rnd() * 4)];
      return { type: 'move', dx: d[0], dy: d[1] };
    }
    const atDepot = p.y === s.surfY && p.x <= DEPOT_X;
    const key = `${s.cycle}.${s.day}`;
    if (key !== this.lastPhaseKey) {
      this.lastPhaseKey = key;
      this.today = 0;
      const tb = this.o.zoneTable;
      if (tb) {
        let bv = -1;
        for (const k of this.o.shafts) {
          const v = tb[k][s.shafts[k - 1].rich];
          if (v > bv) {
            bv = v;
            this.today = k;
          }
        }
      }
    }
    if (atDepot) {
      const a = this.depotSell(s);
      if (a) return a;
    }
    if (p.cd > 0) return { type: 'wait' };
    const timeLeft = s.dayLen - s.dayTick;
    const backNow = s.homeTicks * o.backK + o.backAdd;
    // 帰りの時間
    if (p.y > s.surfY && timeLeft <= backNow + s.stepTicks * 2) return this.goSurface(s);
    let t = this.pick(s, timeLeft, this.today);
    if (t < 0 && this.today) t = this.pick(s, timeLeft, 0);
    if (t < 0) {
      // 掘れる物が無い: 袋があれば倉庫へ、地上なら今日を終える
      if (p.bag.length && !atDepot) return this.goDepot(s);
      if (p.y === s.surfY) return { type: 'done' };
      return this.goSurface(s);
    }
    return this.stepToward(s, t);
  }

  /** 売り場の前での売り方 */
  private depotSell(s: GameState): Action | null {
    const o = this.o;
    const p = s.player;
    if (o.sell === 'early') {
      for (let k = 1; k <= 4; k++) if (s.stock[k] > 0) return { type: 'sell', kind: k };
      return null;
    }
    if (s.day === 3 && s.sold < s.quota) {
      const y = s.stock.reduce((a, n, k) => a + n * oreYen(k), 0);
      const need = s.quota - s.sold;
      if (y * rateOf(3) >= need) {
        if (o.sell === 'safe') return { type: 'sellTo' };
        if (o.sell === 'just' || o.sell === 'all') {
          const lo = s.fcLo;
          const hi = s.fcHi;
          const mNeed = need / Math.max(1, y);
          const pFail = hi - lo < 1e-6 ? (mNeed > lo ? 1 : 0) : Math.max(0, Math.min(1, (mNeed - lo) / (hi - lo)));
          if (o.riskK < 1 && pFail > o.riskK) return { type: 'sellTo' };
          if (o.evSell && (lo + hi) / 2 < rateOf(3)) return { type: 'sellTo' };
        }
      }
    }
    if (o.makeRoom && p.bag.length) {
      // 棚が満ちて袋に残った: 在庫の重さあたり安い物（袋の物より安い物だけ）を売って空ける（1 操作）
      const best = Math.max(...p.bag.map((k) => oreYen(k) / oreW(k)));
      for (let k = 1; k <= 4; k++) if (s.stock[k] > 0 && oreYen(k) / oreW(k) <= best) return { type: 'sellRoom' };
    }
    return null;
  }

  private dijkstra(s: GameState): void {
    const { w, h } = s;
    const n = w * h;
    if (!this.dist || this.dist.length !== n) {
      this.dist = new Float64Array(n);
      this.prev = new Int32Array(n);
    }
    const dist = this.dist;
    const prev = this.prev!;
    dist.fill(Infinity);
    prev.fill(-1);
    const p = s.player;
    const st = p.y * w + p.x;
    dist[st] = 0;
    const hp = new Heap();
    hp.push(0, st);
    const allowed = this.o.shafts;
    while (hp.size) {
      const i = hp.pop();
      const di = dist[i];
      const x = i % w;
      const y = (i - x) / w;
      // 岩・鉱石のマスからは先へ進まない（鉱石は行き止まり、岩は掘って通る）
      if (i !== st && s.cell[i] === 2) continue;
      for (let d = 0; d < 4; d++) {
        const nx = x + (d === 0 ? 1 : d === 1 ? -1 : 0);
        const ny = y + (d === 2 ? 1 : d === 3 ? -1 : 0);
        if (nx < 0 || ny < s.surfY || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        const c = s.cell[j];
        if (c === 3) continue;
        if (s.zone[j] && !allowed.includes(s.zone[j])) continue;
        let cost = s.stepTicks;
        if (c === 1 || c === 2) cost += Math.ceil(s.hp[j] / s.power - 1e-9) * TUNE.hitTicks;
        const nd = di + cost;
        if (nd < dist[j]) {
          dist[j] = nd;
          prev[j] = i;
          hp.push(nd, j);
        }
      }
    }
  }

  private pick(s: GameState, timeLeft: number, zone: number): number {
    this.dijkstra(s);
    const dist = this.dist!;
    const o = this.o;
    const { w } = s;
    const room = s.bagCap - s.bagW;
    const perW = (s.stepTicks / TUNE.step - 1) / Math.max(1e-9, s.bagW || 1);
    let best = -1;
    let bestV = 0;
    const depotSteps = (x: number, y: number) => {
      const sx = SHAFT_X[s.zone[y * w + x]] ?? x;
      return Math.abs(x - sx) + (y - s.surfY) + Math.abs(sx - STORE_X);
    };
    for (let i = 0; i < s.cell.length; i++) {
      if (s.cell[i] !== 2) continue;
      if (zone && s.zone[i] !== zone) continue;
      const d = dist[i];
      if (d === Infinity) continue;
      const k = s.ore[i];
      if (oreW(k) > room) continue;
      const x = i % w;
      const y = (i - x) / w;
      const sx = SHAFT_X[s.zone[i]];
      const upSteps = Math.abs(x - sx) + (y - s.surfY);
      const wAfter = s.bagW + oreW(k);
      const stepAfter = TUNE.step * (1 + (s.bagW ? perW : TUNE.carry) * wAfter);
      const back = upSteps * stepAfter * o.backK + o.backAdd;
      if (d + back > timeLeft) continue;
      // 1 往復の分を袋の重さで割り振る（重い物ほど 1 回の往復の多くを使う）
      const trip = depotSteps(x, y) * stepAfter * 2;
      const share = trip * (oreW(k) / s.bagCap);
      const v = Math.pow(oreYen(k), o.bias) / (d + share + 1);
      if (v > bestV) {
        bestV = v;
        best = i;
      }
    }
    return best;
  }

  private stepToward(s: GameState, t: number): Action {
    const prev = this.prev!;
    const p = s.player;
    const start = p.y * s.w + p.x;
    let c = t;
    let guard = 0;
    while (prev[c] !== start && prev[c] >= 0 && guard++ < 5000) c = prev[c];
    if (prev[c] !== start) return { type: 'wait' };
    const x = c % s.w;
    const y = (c - x) / s.w;
    return { type: 'move', dx: x - p.x, dy: y - p.y };
  }

  /** 掘った道を通って地上へ（BFS） */
  private goSurface(s: GameState): Action {
    const p = s.player;
    if (p.y === s.surfY) return { type: 'wait' };
    const { w, h } = s;
    const prev = new Int32Array(w * h).fill(-2);
    const st = p.y * w + p.x;
    prev[st] = -1;
    const q = [st];
    let goal = -1;
    for (let qi = 0; qi < q.length && goal < 0; qi++) {
      const i = q[qi];
      const x = i % w;
      const y = (i - x) / w;
      for (const [dx, dy] of [
        [0, -1],
        [1, 0],
        [-1, 0],
        [0, 1],
      ]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < s.surfY || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (prev[j] !== -2) continue;
        const c = s.cell[j];
        if (c !== 0 && c !== 4) continue;
        prev[j] = i;
        if (ny === s.surfY) {
          goal = j;
          break;
        }
        q.push(j);
      }
    }
    if (goal < 0) return { type: 'wait' };
    let c = goal;
    while (prev[c] !== st && prev[c] >= 0) c = prev[c];
    const x = c % w;
    const y = (c - x) / w;
    return { type: 'move', dx: x - p.x, dy: y - p.y };
  }

  private goDepot(s: GameState): Action {
    const p = s.player;
    if (p.y > s.surfY) return this.goSurface(s);
    return { type: 'move', dx: p.x > STORE_X ? -1 : 1, dy: 0 };
  }
}

export function runOne(seed: number, bot: string | Partial<BotOpts>): GameState {
  const g = new Game(seed);
  const b = new Bot(bot, seed);
  let guard = 0;
  while (!g.over && guard++ < 400000) g.step(b.act(g.peek()));
  return g.getState();
}

function parseSeeds(s: string): number[] {
  const out: number[] = [];
  for (const part of s.split(',')) {
    const [a, b] = part.split('-').map(Number);
    if (b === undefined) out.push(a);
    else for (let i = a; i <= b; i++) out.push(i);
  }
  return out;
}

export function summary(st: GameState): Record<string, number> {
  const m = st.metrics;
  const cy = m.cycles;
  const shaftDays = [0, 0, 0, 0];
  for (const c of cy) for (const k of c.shafts) shaftDays[k]++;
  const nd = Math.max(1, shaftDays.reduce((a, b) => a + b, 0));
  return {
    score: +m.score.toFixed(3),
    quotas: m.quotas,
    dug: Math.round(m.dug),
    sold: Math.round(m.sold),
    soldEarly: Math.round(m.soldEarly),
    earlyLoss: Math.round(m.earlyLoss),
    hedge: Math.round(m.hedgeGain),
    left: m.leftBehind,
    lost: Math.round(m.lostBag),
    shelfFull: m.shelfFull,
    stockEnd: Math.round(m.stockEnd),
    spent: m.spent,
    s1: +(m.yenByShaft[1] / Math.max(1, m.dug)).toFixed(3),
    s2: +(m.yenByShaft[2] / Math.max(1, m.dug)).toFixed(3),
    s3: +(m.yenByShaft[3] / Math.max(1, m.dug)).toFixed(3),
    d3: +(shaftDays[3] / nd).toFixed(3),
    carry1: Math.round(cy[0]?.carry ?? 0),
    carryMean: Math.round(cy.filter((c) => c.passed).reduce((a, c) => a + c.carry, 0) / Math.max(1, cy.filter((c) => c.passed).length)),
    q1: cy[0]?.passed ? 1 : 0,
    q2: cy[1]?.passed ? 1 : 0,
    q3: cy[2]?.passed ? 1 : 0,
    r1: +(((cy[0]?.sold ?? 0) + (cy[0]?.carry ?? 0)) / Math.max(1, cy[0]?.quota ?? 1)).toFixed(3),
    r2: +(((cy[1]?.sold ?? 0) + (cy[1]?.carry ?? 0)) / Math.max(1, cy[1]?.quota ?? 1)).toFixed(3),
    lastQuota: cy.length ? cy[cy.length - 1].quota : 0,
    lastSold: Math.round(cy.length ? cy[cy.length - 1].sold : 0),
    endTick: m.endTick,
  };
}

if (typeof process !== 'undefined' && process.argv[1] && /simulate\.ts$/.test(process.argv[1])) {
  const args = process.argv.slice(2);
  const get = (k: string, d: string) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : d;
  };
  applyPreset(get('--preset', ''));
  for (const kv of get('--tune', '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    if (!(k in TUNE)) throw new Error('unknown tune ' + k);
    (TUNE as Record<string, number>)[k] = Number(v);
  }
  const bots = get('--bots', 'hint,p01,p02,sellall,early,random').split(',');
  const seeds = parseSeeds(get('--seeds', '1-6'));
  const rows = args.includes('--rows');
  const out: Record<string, unknown> = { seeds: `${seeds[0]}-${seeds[seeds.length - 1]}`, n: seeds.length, tune: get('--tune', '') };
  for (const b of bots) {
    const acc: Record<string, number[]> = {};
    for (const sd of seeds) {
      const sm = summary(runOne(sd, b));
      if (rows) console.log(JSON.stringify({ bot: b, seed: sd, ...sm }));
      for (const [k, v] of Object.entries(sm)) (acc[k] ??= []).push(v);
    }
    const res: Record<string, string> = {};
    for (const [k, vs] of Object.entries(acc)) {
      const mean = vs.reduce((a, c) => a + c, 0) / vs.length;
      const sd = Math.sqrt(vs.reduce((a, c) => a + (c - mean) ** 2, 0) / Math.max(1, vs.length - 1));
      res[k] = k === 'score' ? `${mean.toFixed(2)}±${(sd / Math.sqrt(vs.length)).toFixed(2)}` : mean.toFixed(1);
    }
    out[b] = res;
  }
  if (!rows) console.log(JSON.stringify(out, null, 1));
}
