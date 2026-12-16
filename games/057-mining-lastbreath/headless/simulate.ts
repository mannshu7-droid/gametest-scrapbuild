/**
 * 057-mining-lastbreath のヘッドレス検証。ボットの型ごとに N シード×6回の潜りを回し、指標を JSON で出す。
 *
 *   npm run simulate                                          # 既定: 全型×10シード
 *   npm run simulate -- --seeds 1-80 --strategies hint,fixed --tune blackoutKeep=1
 *   npm run simulate -- --seeds 1-80 --runs                   # 1ランずつの結果
 *   npm run simulate -- --strategies fixed --bot fixedFrac=0.3 # 型の設定を上書き
 *
 * ブラウザでも同じボットを動かせるように、CLI 部分は typeof process で守る（docs/ai-interface.md）。
 */
import { Game, TUNE, VERSION, UPGRADES, applyPreset, oreInfo, hardOf, drainAt, swimCdOf, priceOf, effW, estScale, digO2At } from '../src/core/game';
import { mulberry32, type Rng } from '../src/core/rng';
import { T, DX, DY, type Action, type Dir, type GameState, type UpgradeId, type DiveResult } from '../src/core/types';

export interface BotCfg {
  name: string;
  plan: string;
  /** 帰る時: 'est' 帰りの見積もり×margin＋buffer を切りそうなら帰る / 'fixed' 酸素が fixedFrac を切ったら帰る / 'full' 袋が満杯になるまで帰らない */
  ret: 'est' | 'fixed' | 'full';
  margin: number;
  buffer: number;
  fixedFrac: number;
  /** 袋が満杯の時、安い物を捨てて高い物を入れる */
  swap: boolean;
  /** 帰りに酸素が足りないと分かったら、重くて安い物から捨てる */
  emergencyDrop: boolean;
  /** 狙う鉱石の選び方: 値段÷(行きの酸素＋near) */
  near: number;
  /** この行より深くは狙わない */
  maxY: number;
  /** でたらめに狙う（対照） */
  random?: boolean;
  /** 強化の優先順（空なら買わない） */
  upgrades: UpgradeId[];
  /** 落石の前触れを読む: 帰り道に前触れが出ていたら、崩れた時の手間（returnRisk）も帰り分に足す */
  readFall?: boolean;
  /** 落石を避けて帰る（v3）: 帰り道に前触れが出ていたら、崩れる前に通れない所を岩とみなして別の道（もう1本の縦坑・柔らかい所）を選び、真下では待つ */
  dodge?: boolean;
}

export const PERSONAS: BotCfg[] = [
  {
    name: 'hint',
    plan: 'おすすめ: 帰りの見積もり×1.1＋10 と「間に合わない落石」の分を残して「あと1つ」を決め、満杯なら安い物を捨てて高い物に替える。帰りに足りなければ重くて安い物から捨てる',
    ret: 'est',
    margin: 1.1,
    buffer: 10,
    fixedFrac: 0,
    swap: true,
    emergencyDrop: true,
    near: 20,
    maxY: 999,
    upgrades: ['pick', 'tank', 'bag', 'fins'],
    readFall: true,
    dodge: true,
  },
  {
    name: 'p01',
    plan: 'P01 野望型: 余裕を削って深く・高く（見積もり×1.0＋0）。袋の強化を先に',
    ret: 'est',
    margin: 1.0,
    buffer: 0,
    fixedFrac: 0,
    swap: true,
    emergencyDrop: true,
    near: 5,
    maxY: 999,
    upgrades: ['bag', 'pick', 'tank', 'fins'],
    readFall: true,
    dodge: true,
  },
  {
    name: 'p02',
    plan: 'P02 あき型: 慎重（見積もり×1.4＋30）、近くの物から。ボンベを先に',
    ret: 'est',
    margin: 1.4,
    buffer: 30,
    fixedFrac: 0,
    swap: true,
    emergencyDrop: true,
    near: 60,
    maxY: 999,
    upgrades: ['tank', 'fins', 'bag', 'pick'],
    readFall: true,
    dodge: true,
  },
  {
    name: 'noread',
    plan: '対照: hint と同じだが落石の前触れを読まない（帰り分は今の道の見積もりだけ）',
    ret: 'est',
    margin: 1.1,
    buffer: 10,
    fixedFrac: 0,
    swap: true,
    emergencyDrop: true,
    near: 20,
    maxY: 999,
    upgrades: ['pick', 'tank', 'bag', 'fins'],
  },
  {
    name: 'fixed',
    plan: '対照: 帰りの見積もりを見ず、酸素が 45% を切ったら帰る（帰る時を固定）',
    ret: 'fixed',
    margin: 0,
    buffer: 0,
    fixedFrac: 0.45,
    swap: true,
    emergencyDrop: false,
    near: 20,
    maxY: 999,
    upgrades: ['pick', 'tank', 'bag', 'fins'],
  },
  {
    name: 'full',
    plan: '対照: 袋が満杯になるまで帰らない（酸素を見ない）',
    ret: 'full',
    margin: 0,
    buffer: 0,
    fixedFrac: 0,
    swap: false,
    emergencyDrop: false,
    near: 20,
    maxY: 999,
    upgrades: ['pick', 'tank', 'bag', 'fins'],
  },
  {
    name: 'nochoose',
    plan: '対照: 何でも入れて捨てない（満杯なら帰る）。帰りは hint と同じ見積もり',
    ret: 'est',
    margin: 1.1,
    buffer: 10,
    fixedFrac: 0,
    swap: false,
    emergencyDrop: false,
    near: 20,
    maxY: 999,
    upgrades: ['pick', 'tank', 'bag', 'fins'],
    readFall: true,
    dodge: true,
  },
  {
    name: 'noup',
    plan: '対照: hint と同じだが強化を買わない',
    ret: 'est',
    margin: 1.1,
    buffer: 10,
    fixedFrac: 0,
    swap: true,
    emergencyDrop: true,
    near: 20,
    maxY: 999,
    upgrades: [],
    readFall: true,
    dodge: true,
  },
  {
    name: 'shallow',
    plan: '対照: hint と同じだが硬い岩（26行）より深くは狙わない',
    ret: 'est',
    margin: 1.1,
    buffer: 10,
    fixedFrac: 0,
    swap: true,
    emergencyDrop: true,
    near: 20,
    maxY: 25,
    upgrades: ['pick', 'tank', 'bag', 'fins'],
    readFall: true,
    dodge: true,
  },
  {
    name: 'random',
    plan: '対照: でたらめな鉱石を狙い、潜りごとにでたらめな酸素の割合で帰る',
    ret: 'fixed',
    margin: 0,
    buffer: 0,
    fixedFrac: 0.4,
    swap: false,
    emergencyDrop: false,
    near: 20,
    maxY: 999,
    random: true,
    upgrades: ['pick', 'tank', 'bag', 'fins'],
  },
];

// ─────────────── 小さなヒープ ───────────────

class Heap {
  k: number[] = [];
  v: number[] = [];
  push(key: number, val: number): void {
    const k = this.k;
    const v = this.v;
    let i = k.length;
    k.push(key);
    v.push(val);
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
    const lk = k.pop() as number;
    const lv = v.pop() as number;
    if (k.length) {
      k[0] = lk;
      v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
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

// ─────────────── ボット ───────────────

export class Bot {
  private rng: Rng;
  private returning = false;
  private dive = -1;
  private fixedFrac: number;
  private randTarget = -1;
  private dist: Float64Array = new Float64Array(0);
  private steps: Int32Array = new Int32Array(0);
  /** 狙う所から今の所まで、掘った道を泳いで戻る酸素（重さは今のまま） */
  private back: Float64Array = new Float64Array(0);
  private prev: Int32Array = new Int32Array(0);
  /** 決めたこと（レビュー用の数え上げ） */
  log = { emergencyDrops: 0, swaps: 0 };

  constructor(public cfg: BotCfg, seed = 1) {
    this.rng = mulberry32(seed * 31 + 7);
    this.fixedFrac = cfg.fixedFrac;
  }

  decide(s: GameState): Action {
    if (s.phase === 'boat') return this.shop(s);
    const p = s.player;
    if (s.dive !== this.dive) {
      this.dive = s.dive;
      this.returning = false;
      if (this.cfg.random) this.fixedFrac = 0.15 + this.rng() * 0.55;
    }
    if (p.cd > 0) return { type: 'wait' };
    const W = s.W;
    const fins = s.upgrades.fins;
    // 帰りの判断（固定・満杯）
    if (this.cfg.ret === 'fixed' && p.left && p.o2 < this.fixedFrac * p.o2Max) this.returning = true;
    if (this.returning) return this.goHome(s);
    this.dijkstra(s);
    // 狙う物を選ぶ
    let best = -1;
    let bestScore = 0;
    let bestDrop: number[] = [];
    const curRet = p.returnEst;
    // 落石の読み（v3）: 避けて帰る型は、前触れを読んだ帰り道の手間と今の見積もりの差だけを足す（間に合わない落石を全部足すと二重になる）
    let risk = this.cfg.readFall ? p.returnRisk : 0;
    if (this.cfg.dodge && s.falls.length) {
      this.awareHome(s);
      risk = Math.min(risk, Math.max(0, this.awareCost - p.returnEst));
    }
    const nRand: number[] = [];
    for (let j = 0; j < s.tiles.length; j++) {
      const o = s.ore[j] || s.loose[j];
      if (!o) continue;
      if (s.tiles[j] === T.WATER && !s.loose[j]) continue;
      const c = this.dist[j];
      if (!isFinite(c)) continue;
      const y = (j / W) | 0;
      if (y > this.cfg.maxY) continue;
      const inf = oreInfo(o);
      let gain = inf.v;
      let drop: number[] = [];
      let w2 = p.bagW + inf.w;
      if (w2 > p.bagCap) {
        if (!this.cfg.swap) continue;
        // 値段/重さの安い物から捨てて入るか
        const order = p.bag.map((b, i) => ({ i, d: b.v / b.w, b })).sort((a, b) => a.d - b.d);
        let lost = 0;
        let w = p.bagW;
        for (const q of order) {
          if (w + inf.w <= p.bagCap) break;
          if (q.d >= inf.v / inf.w) break;
          w -= q.b.w;
          lost += q.b.v;
          drop.push(q.i);
        }
        if (w + inf.w > p.bagCap) continue;
        gain = inf.v - lost;
        w2 = w + inf.w;
        if (gain <= 0) continue;
        drop = drop.sort((a, b) => b - a);
      }
      // 帰りの見積もり（狙う所から水面までの一番安い道を、入れた後の重さに直す）＋読むなら前触れの分
      const ret = Math.min(s.surfCost[j], this.back[j] + p.returnEst) * estScale(effW(p.bagW, s.upgrades.bag), effW(w2, s.upgrades.bag), fins) + risk;
      if (this.cfg.ret === 'est') {
        if (p.o2 - c - ret * this.cfg.margin - this.cfg.buffer < 0) continue;
      } else {
        // 固定・満杯の型は、行きに足りるかだけを見る
        if (p.o2 - c < 0) continue;
      }
      if (this.cfg.random) {
        nRand.push(j);
        continue;
      }
      const extra = Math.max(0, ret - curRet - risk);
      const score = gain / (c + extra + this.cfg.near);
      if (score > bestScore) {
        bestScore = score;
        best = j;
        bestDrop = drop;
      }
    }
    if (this.cfg.random && nRand.length) {
      // 近い 6 つからでたらめに
      if (this.randTarget >= 0 && nRand.includes(this.randTarget)) best = this.randTarget;
      else {
        nRand.sort((x, y) => this.dist[x] - this.dist[y]);
        best = nRand[Math.floor(this.rng() * Math.min(6, nRand.length))];
        this.randTarget = best;
      }
      bestDrop = [];
      const o = s.ore[best] || s.loose[best];
      if (p.bagW + oreInfo(o).w > p.bagCap) best = -1;
    }
    if (best < 0) {
      if (!p.left) return { type: 'move', dir: 2 };
      this.returning = true;
      return this.goHome(s);
    }
    // 道の最初の一歩
    let j = best;
    let first = j;
    const here = p.y * W + p.x;
    while (this.prev[j] !== here && this.prev[j] >= 0) {
      j = this.prev[j];
      first = j;
    }
    if (this.prev[best] === here) first = best;
    const fx = first % W;
    const fy = (first / W) | 0;
    const dir = (fx > p.x ? 1 : fx < p.x ? 3 : fy > p.y ? 2 : 0) as Dir;
    if (s.tiles[first] !== T.WATER) {
      // 最後の一撃の前に、入らない物を捨てる
      if (first === best && bestDrop.length && s.ore[first]) {
        const hitsLeft = Math.ceil(hardOf(s.tiles[first]) / p.pick) - s.dmg[first];
        if (hitsLeft <= 1) {
          this.log.swaps++;
          return { type: 'drop', slot: bestDrop[0] };
        }
      }
      return { type: 'dig', dir };
    }
    if (first === best && s.loose[first] && bestDrop.length) {
      this.log.swaps++;
      return { type: 'drop', slot: bestDrop[0] };
    }
    return { type: 'move', dir };
  }

  private goHome(s: GameState): Action {
    const p = s.player;
    const W = s.W;
    // 帰りに足りない: 重くて安い物から捨てる
    let need = p.returnEst + (this.cfg.readFall ? p.returnRisk : 0);
    if (this.cfg.dodge && s.falls.length && this.awareHome(s)) need = Math.min(need, this.awareCost);
    if (this.cfg.emergencyDrop && p.bag.length && p.o2 < need * 1.02) {
      const order = p.bag.map((b, i) => ({ i, d: b.v / b.w })).sort((a, b) => a.d - b.d);
      this.log.emergencyDrops++;
      return { type: 'drop', slot: order[0].i };
    }
    // 落石を避ける: 前触れを読んで、崩れる前に通れない所を岩とみなした道を選ぶ
    if (this.cfg.dodge && s.falls.length) {
      const a = this.awareHome(s);
      if (a) return a;
    }
    // 一番安い帰り道の次のマスへ（岩なら掘る）
    const nx = s.surfNext[p.y * W + p.x];
    if (nx < 0) return { type: 'move', dir: 0 };
    const fx = nx % W;
    const fy = (nx / W) | 0;
    const dir = (fx > p.x ? 1 : fx < p.x ? 3 : fy > p.y ? 2 : 0) as Dir;
    return s.tiles[nx] === T.WATER ? { type: 'move', dir } : { type: 'dig', dir };
  }

  /** 前触れの時刻を読んだ帰り道（v3）。今の所から水面まで、崩れる前に通れないマスは崩れ岩とみなす */
  awareCost = 0;
  private awareHome(s: GameState): Action | null {
    const p = s.player;
    const W = s.W;
    const N = s.tiles.length;
    const fins = s.upgrades.fins;
    const w = effW(p.bagW, s.upgrades.bag);
    const cds = [swimCdOf(w, fins, 0), swimCdOf(w, fins, 1), swimCdOf(w, fins, 2), swimCdOf(w, fins, 3)];
    const fallAt = new Map<number, { t: number; tile: number }>();
    for (const f of s.falls) fallAt.set(f.y * W + f.x, f);
    const cost = new Float64Array(N).fill(Infinity);
    const tim = new Float64Array(N);
    const prev = new Int32Array(N).fill(-1);
    const src = p.y * W + p.x;
    cost[src] = 0;
    tim[src] = p.cd;
    const h = new Heap();
    h.push(0, src);
    let goal = -1;
    while (h.size) {
      const i = h.pop();
      const x = i % W;
      const y = (i / W) | 0;
      if (y === 0) {
        goal = i;
        break;
      }
      for (let k = 0; k < 4; k++) {
        const nx = x + DX[k];
        const ny = y + DY[k];
        if (nx < 0 || ny < 0 || nx >= W || ny >= s.H) continue;
        const j = ny * W + nx;
        let t = s.tiles[j];
        if (t === T.BEDROCK) continue;
        const f = fallAt.get(j);
        let ticks = cds[k];
        if (t === T.WATER && f && f.t <= tim[i] + cds[k] + 2) t = f.tile;
        let c = cds[k] * drainAt(ny, w);
        if (t !== T.WATER) {
          const hits = Math.max(1, Math.ceil(hardOf(t) / p.pick) - (s.tiles[j] === t ? s.dmg[j] : 0));
          c += hits * digO2At(y, w);
          ticks += hits * TUNE.digCd;
          // 崩れるのを待ってから掘る
          if (f && s.tiles[j] === T.WATER) ticks = Math.max(ticks, f.t + hits * TUNE.digCd);
        }
        const nd = cost[i] + c;
        if (nd < cost[j]) {
          cost[j] = nd;
          tim[j] = tim[i] + ticks;
          prev[j] = i;
          h.push(nd, j);
        }
      }
    }
    if (goal < 0) return null;
    this.awareCost = cost[goal];
    let j = goal;
    while (prev[j] !== src && prev[j] >= 0) j = prev[j];
    const fx = j % W;
    const fy = (j / W) | 0;
    const dir = (fx > p.x ? 1 : fx < p.x ? 3 : fy > p.y ? 2 : 0) as Dir;
    if (s.tiles[j] !== T.WATER) return { type: 'dig', dir };
    // 次のマスがすぐ崩れる: 真下に入らず待つ（崩れてから掘る）
    const f = fallAt.get(j);
    if (f && f.t <= cds[dir] + 2) return { type: 'wait' };
    return { type: 'move', dir };
  }

  /** 今の位置から各マスへ入る酸素（岩は崩す手間込み） */
  private dijkstra(s: GameState): void {
    const N = s.tiles.length;
    if (this.dist.length !== N) {
      this.dist = new Float64Array(N);
      this.steps = new Int32Array(N);
      this.back = new Float64Array(N);
      this.prev = new Int32Array(N);
    }
    const p = s.player;
    const W = s.W;
    const fins = s.upgrades.fins;
    this.dist.fill(Infinity);
    this.prev.fill(-1);
    const src = p.y * W + p.x;
    this.dist[src] = 0;
    this.steps[src] = 0;
    this.back[src] = 0;
    const h = new Heap();
    h.push(0, src);
    const w = effW(p.bagW, s.upgrades.bag);
    const cds = [swimCdOf(w, fins, 0), swimCdOf(w, fins, 1), swimCdOf(w, fins, 2), swimCdOf(w, fins, 3)];
    while (h.size) {
      const i = h.pop();
      const di = this.dist[i];
      const x = i % W;
      const y = (i / W) | 0;
      // 岩（掘って入る）の先へは、崩した後に進む
      for (let k = 0; k < 4; k++) {
        const nx = x + DX[k];
        const ny = y + DY[k];
        if (nx < 0 || ny < 0 || nx >= W || ny >= s.H) continue;
        const j = ny * W + nx;
        const t = s.tiles[j];
        if (t === T.BEDROCK) continue;
        let c = cds[k] * drainAt(ny, w);
        if (t !== T.WATER) {
          const hits = Math.max(1, Math.ceil(hardOf(t) / p.pick) - s.dmg[j]);
          c += hits * digO2At(y, w);
        }
        const nd = di + c;
        if (nd < this.dist[j]) {
          this.dist[j] = nd;
          this.steps[j] = this.steps[i] + 1;
          this.back[j] = this.back[i] + cds[(k + 2) % 4] * drainAt(y, w);
          this.prev[j] = i;
          h.push(nd, j);
        }
      }
    }
  }

  private shop(s: GameState): Action {
    for (const id of this.cfg.upgrades) {
      if (!s.offers.includes(id)) continue;
      if (s.money >= priceOf(s.upgrades[id]) && s.upgrades[id] < UPGRADES[id].max) return { type: 'buy', id };
    }
    return { type: 'skip' };
  }
}

// ─────────────── 1ラン ───────────────

export interface RunResult {
  name: string;
  seed: number;
  earned: number;
  blackouts: number;
  deepest: number;
  upgrades: Record<string, number>;
  dives: DiveResult[];
  ticks: number;
  emergencyDrops: number;
  swaps: number;
  dug: number;
  shafts: number;
}

export function runOne(cfg: BotCfg, seed: number, maxTicks = 40000): RunResult {
  const g = new Game(seed);
  const bot = new Bot(cfg, seed);
  let n = 0;
  while (!g.over && n < maxTicks) {
    g.step(bot.decide(g.peek()));
    n++;
  }
  const s = g.peek();
  return {
    name: cfg.name,
    seed,
    earned: s.metrics.earned,
    blackouts: s.metrics.blackouts,
    deepest: s.metrics.deepest,
    upgrades: { ...s.upgrades },
    dives: s.results,
    ticks: s.tick,
    emergencyDrops: bot.log.emergencyDrops,
    swaps: bot.log.swaps,
    dug: s.metrics.dug,
    shafts: s.metrics.shafts,
  };
}

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const se = (a: number[]) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1) / a.length);
};
const r2 = (v: number) => Math.round(v * 100) / 100;

export function summarize(name: string, rs: RunResult[]) {
  const per = Array.from({ length: TUNE.dives }, (_, e) => {
    const xs = rs.map((r) => r.dives[e]).filter(Boolean);
    const tt = (k: keyof DiveResult['t']) => mean(xs.map((x) => x.t[k]));
    const tot = tt('dig') + tt('down') + tt('up') + tt('side') + tt('idle');
    return {
      dive: e + 1,
      earned: r2(mean(xs.map((x) => x.earned))),
      blackout: r2(mean(xs.map((x) => (x.blackout ? 1 : 0)))),
      maxDepth: r2(mean(xs.map((x) => x.maxDepth))),
      o2Left: r2(mean(xs.filter((x) => !x.blackout).map((x) => x.o2Left))),
      bagW: r2(mean(xs.map((x) => x.bagW / Math.min(x.bagCap, 999)))),
      drops: r2(mean(xs.map((x) => x.drops))),
      leftFull: r2(mean(xs.map((x) => x.leftFull))),
      digShare: r2(tot ? tt('dig') / tot : 0),
    };
  });
  const up: Record<string, number> = {};
  for (const r of rs) for (const [k, v] of Object.entries(r.upgrades)) up[k] = (up[k] ?? 0) + v;
  return {
    name,
    runs: rs.length,
    earned: r2(mean(rs.map((r) => r.earned))),
    earnedSe: r2(se(rs.map((r) => r.earned))),
    blackouts: r2(mean(rs.map((r) => r.blackouts))),
    deepest: r2(mean(rs.map((r) => r.deepest))),
    upgrades: up,
    per,
  };
}

// ─────────────── CLI ───────────────

if (typeof process !== 'undefined' && process.argv && /simulate/.test(process.argv[1] ?? '')) {
  const args = process.argv.slice(2);
  const get = (k: string) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : undefined;
  };
  applyPreset(get('--preset') ?? null);
  for (const kv of (get('--tune') ?? '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    if (!(k in TUNE)) throw new Error(`unknown tune ${k}`);
    (TUNE as Record<string, number>)[k] = Number(v);
  }
  const over: Record<string, unknown> = {};
  for (const kv of (get('--bot') ?? '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    over[k] = k === 'upgrades' ? v.split('+').filter(Boolean) : v === 'true' ? true : v === 'false' ? false : isNaN(Number(v)) ? v : Number(v);
  }
  const [a, b] = (get('--seeds') ?? '1-10').split('-').map(Number);
  const names = (get('--strategies') ?? PERSONAS.map((p) => p.name).join(',')).split(',');
  const runs = args.includes('--runs');
  const out: unknown[] = [];
  const t0 = Date.now();
  for (const n of names) {
    const base = PERSONAS.find((p) => p.name === n);
    if (!base) throw new Error(`unknown strategy ${n}`);
    const cfg = { ...base, ...over } as BotCfg;
    const rs: RunResult[] = [];
    for (let sd = a; sd <= (b ?? a); sd++) rs.push(runOne(cfg, sd));
    out.push(runs ? { name: n, runs: rs } : summarize(n, rs));
  }
  console.log(JSON.stringify({ version: VERSION, tune: TUNE, ms: Date.now() - t0, results: out }, null, runs ? 0 : 1));
}
