/**
 * ヘッドレスのボットと集計（065-mining-lampdelve）。
 * `npm run simulate -- --seeds 81-240 --strategies hint,p01 [--hz 3] [--tune k=v,...] [--bot k=v,...]`（結果は標準出力の JSON）
 * ブラウザでも同じ Bot を使う（esbuild で __BOTLIB__ にまとめる）。CLI 部分は process がある時だけ動く。
 */
import { Game, TUNE, applyPreset, leftOf, bagCount, bagValue, idx, DIRS, dijkstra, bugEnter, type Tune } from '../src/core/game';
import { T, type Action, type GameState } from '../src/core/types';
import { mulberry32, type Rng } from '../src/core/rng';

export const STRATEGIES = [
  'hint', // おすすめ: 危険度 3（v0.2.0〜、v0.1.0 は 4）・鉱脈で照らす・群れの予告で受け皿へ戻って塞ぐ・掘り機＋照明で結晶・うなり鉱は危険度 3 以下なら見つけ次第、4 以上は掘らない（v0.3.0）
  'p01', // 野望型: 危険度 5・うなり鉱は見つけ次第・掘り機 3・虫が近づくまで帰らない
  'p02', // あき型: 危険度 2・うなり鉱は掘らない・予告ですぐ帰る・こまめに預ける
  'nolamp', // 照明を置かない
  'nofill', // 塞がない
  'halffill', // 巣穴の側だけ塞ぐ（籠もらない）
  'nodrill', // 掘り機を置かない
  'noprovoke', // うなり鉱を掘らない（あとは hint）
  'anyhowl', // うなり鉱を見つけ次第掘る（あとは hint）
  'nearhowl', // うなり鉱は家の近くで静かな時だけ（v0.2.0 の hint の型）
  'noflare', // 照明弾を使わない
  'nohome', // 予告でも帰らない（その場で戦う）
  'random',
] as const;
export type Strat = (typeof STRATEGIES)[number];

export interface BotOpts {
  /** 選ぶ危険度 */
  hz: number;
  lamp: number;
  /** 塞ぐ: 0 しない・1 まわりを全部塞いで籠もる・2 巣穴の側だけ */
  fill: number;
  drill: number;
  flare: number;
  /** うなり鉱: 0 掘らない・1 受け皿の近く（家までの重み howlNear 以内）で静かな時だけ・2 見つけ次第 */
  howl: number;
  howlNear: number;
  /** うなり鉱を危険度で変える（v0.3.0）: 0 で使わない。n>0 なら危険度 n 以下は見つけ次第（2）・それより上は掘らない（0） */
  howlHz: number;
  /** 予告で受け皿へ帰る: 1 すぐ・0 帰らない・2 虫が近づくまで掘り続ける */
  home: number;
  /** 袋がこれだけ溜まったら預けに行く */
  depositAt: number;
  /** 暗い所でこの tick 作業したら照明を置く */
  darkLamp: number;
  /** 鉱脈で照らす（v0.2.0）: 暗い所で、半径 3 の中に掘れる鉱石がこれだけあれば照明を置く（0 で使わない） */
  lampOre: number;
  /** 照明を置く時、近くにこれより近い照明があれば置かない */
  lampGap: number;
  /** 掘り機の数 */
  drillMax: number;
  /** 掘り機の回収: これだけ溜まったら取りに行く */
  collectAt: number;
  /** 掘り機を置く時に残しておく額 */
  reserve: number;
  /** 照明弾を投げる、近くの虫の数 */
  flareAt: number;
  /** 暗いマスを通る重み */
  darkPen: number;
  /** 6:30 以降はポッドへ: ポッドの予告から何 tick 余裕を見て向かうか */
  podSlack: number;
  miss: number;
}

const BASE: BotOpts = {
  hz: 3,
  lamp: 1,
  fill: 1,
  drill: 1,
  flare: 1,
  howl: 1,
  howlNear: 40,
  howlHz: 3,
  home: 1,
  depositAt: 10,
  darkLamp: 9999,
  lampOre: 7,
  lampGap: 4,
  drillMax: 2,
  collectAt: 5,
  reserve: 0,
  flareAt: 3,
  darkPen: 1,
  podSlack: 60,
  miss: 0.05,
};
const DEF: Record<Strat, Partial<BotOpts>> = {
  hint: {},
  p01: { hz: 5, howl: 2, howlHz: 0, drillMax: 3, home: 2, depositAt: 12, darkLamp: 120, lampOre: 0, flareAt: 4 },
  p02: { hz: 2, howl: 0, howlHz: 0, depositAt: 6, darkLamp: 30, lampOre: 0, lampGap: 3, drillMax: 1, flareAt: 2, podSlack: 150 },
  nolamp: { lamp: 0 },
  nofill: { fill: 0 },
  halffill: { fill: 2 },
  nodrill: { drill: 0 },
  noprovoke: { howl: 0, howlHz: 0 },
  anyhowl: { howl: 2, howlHz: 0 },
  /** v0.2.0 の hint の型（うなり鉱は家の近くで呼ぶ） */
  nearhowl: { howl: 1, howlHz: 0 },
  noflare: { flare: 0 },
  nohome: { home: 0 },
  random: {},
};

export function botOpts(st: Strat, over: Partial<BotOpts> = {}, preset: string | null = null): BotOpts {
  const o = { ...BASE, ...DEF[st] };
  if (preset === 'v01' || preset === 'v02') o.howlHz = 0;
  if (preset === 'v01') {
    // v0.1.0 のボットの既定: 危険度 4・暗い所で 6 秒作業したら照明（鉱脈で照らすは無し）
    if (DEF[st].hz === undefined) o.hz = 4;
    o.darkLamp = DEF[st].darkLamp ?? 60;
    o.lampOre = 0;
  }
  const r = { ...o, ...over };
  if (r.howlHz > 0) r.howl = r.hz <= r.howlHz ? 2 : 0;
  return r;
}

/** プレイヤーが入る重み（tick）。Infinity は通れない */
function pCost(s: GameState, i: number, o: BotOpts): number {
  const t = s.grid[i];
  let c: number;
  switch (t) {
    case T.AIR:
      c = TUNE.moveCd;
      break;
    case T.DIRT:
      c = TUNE.digCd * TUNE.hpDirt + TUNE.moveCd;
      break;
    case T.FILL:
      c = TUNE.digCd * TUNE.hpFill + TUNE.moveCd;
      break;
    case T.ROCK:
      c = TUNE.digCd * TUNE.hpRock + TUNE.moveCd;
      break;
    case T.GOLD:
      c = TUNE.digCd * TUNE.hpGold + TUNE.moveCd;
      break;
    case T.AMBER:
      c = TUNE.digCd * TUNE.hpAmber + TUNE.moveCd;
      break;
    case T.HOWL:
      c = o.howl ? TUNE.digCd * TUNE.hpHowl + TUNE.moveCd : 60;
      break;
    default:
      return Infinity;
  }
  if (!s.lit[i]) c += o.darkPen;
  // 暗い所で掘ると遅い（v0.2.0）: 掘るマスの数だけ待ちが延びる
  if (t !== T.AIR && !s.lit[i]) c += TUNE.darkDig * (t === T.DIRT ? TUNE.hpDirt : t === T.ROCK ? TUNE.hpRock : t === T.FILL ? TUNE.hpFill : 4);
  return c;
}

/** 前向きの Dijkstra（start から各マスへ、入るマスの重み）＋ひとつ前 */
function pathFrom(s: GameState, o: BotOpts, bugPen: Set<number>): { dist: Float64Array; prev: Int32Array } {
  const { W, H } = s;
  const n = W * H;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const start = idx(s.player.x, s.player.y);
  dist[start] = 0;
  // 単純な二分ヒープ
  const hp: number[] = [start];
  const hd: number[] = [0];
  const swap = (a: number, b: number) => {
    [hp[a], hp[b]] = [hp[b], hp[a]];
    [hd[a], hd[b]] = [hd[b], hd[a]];
  };
  while (hp.length) {
    const u = hp[0];
    const d = hd[0];
    const lu = hp.pop()!;
    const ld = hd.pop()!;
    if (hp.length) {
      hp[0] = lu;
      hd[0] = ld;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < hp.length && hd[l] < hd[m]) m = l;
        if (r < hp.length && hd[r] < hd[m]) m = r;
        if (m === k) break;
        swap(m, k);
        k = m;
      }
    }
    if (d > dist[u]) continue;
    const ux = u % W;
    const uy = (u / W) | 0;
    for (const [dx, dy] of DIRS) {
      const vx = ux + dx;
      const vy = uy + dy;
      if (vx < 0 || vy < 0 || vx >= W || vy >= H) continue;
      const v = vy * W + vx;
      const c = pCost(s, v, o) + (bugPen.has(v) ? 30 : 0);
      if (!Number.isFinite(c)) continue;
      const nd = d + c;
      if (nd < dist[v]) {
        dist[v] = nd;
        prev[v] = u;
        hp.push(v);
        hd.push(nd);
        let k = hp.length - 1;
        while (k > 0) {
          const p = (k - 1) >> 1;
          if (hd[p] <= hd[k]) break;
          swap(p, k);
          k = p;
        }
      }
    }
  }
  return { dist, prev };
}

export class Bot {
  o: BotOpts;
  rng: Rng;
  /** 今向かっている所（説明用） */
  goal = '';
  constructor(public st: Strat, seed = 1, over: Partial<BotOpts> = {}, preset: string | null = null) {
    this.o = botOpts(st, over, preset);
    this.rng = mulberry32(seed * 31 + 7);
  }

  private stepTo(s: GameState, prev: Int32Array, target: number): Action {
    const start = idx(s.player.x, s.player.y);
    if (target === start) return { type: 'wait' };
    let v = target;
    let guard = 0;
    while (prev[v] !== start && prev[v] >= 0 && guard++ < 2000) v = prev[v];
    if (prev[v] !== start) return { type: 'wait' };
    const dx = (v % s.W) - s.player.x;
    const dy = ((v / s.W) | 0) - s.player.y;
    return { type: 'move', dx, dy };
  }

  decide(s: GameState): Action {
    if (s.over) return { type: 'wait' };
    const o = this.o;
    const p = s.player;
    const W = s.W;
    if (this.st === 'random') {
      const r = this.rng();
      if (r < 0.02) return { type: 'lamp' };
      if (r < 0.03) return { type: 'flare' };
      if (r < 0.04) return { type: 'drill' };
      const [dx, dy] = DIRS[Math.floor(this.rng() * 4)];
      return r < 0.06 ? { type: 'fill', dx, dy } : { type: 'move', dx, dy };
    }
    if (p.cd > 0) return { type: 'wait' };
    const here = idx(p.x, p.y);
    const lit = s.lit;
    const sw = s.swarm;
    const bugs = s.bugs.filter((b) => b.hp > 0);
    const near = (r: number) => bugs.filter((b) => Math.abs(b.x - p.x) + Math.abs(b.y - p.y) <= r);
    // 1) 隣の虫は叩く
    const adj = near(1);
    if (adj.length && p.cd <= 0) {
      if (o.flare && p.flares > 0 && near(3).length >= o.flareAt && !s.flares.some((f) => Math.hypot(f.x - p.x, f.y - p.y) < 3)) return { type: 'flare' };
      if (this.rng() >= o.miss) {
        const b = adj.sort((a, c) => a.hp - c.hp)[0];
        if (b.x !== p.x || b.y !== p.y) return { type: 'move', dx: b.x - p.x, dy: b.x !== p.x ? 0 : b.y - p.y };
      }
    }
    if (o.flare && p.flares > 0 && near(3).length >= o.flareAt + 1) return { type: 'flare' };
    const bugPen = new Set<number>(bugs.map((b) => idx(b.x, b.y)));
    const { dist, prev } = pathFrom(s, o, bugPen);
    const depotI = idx(s.depot.x, s.depot.y);
    const atDepot = Math.max(Math.abs(p.x - s.depot.x), Math.abs(p.y - s.depot.y)) <= 1;
    const afford = (yen: number) => p.bag.gold * TUNE.valGold + s.metrics.banked >= yen + o.reserve;

    // 2) 帰りのポッド
    if (s.pod.state === 'landed') {
      this.goal = 'ポッドへ';
      const pi = idx(s.pod.x, s.pod.y);
      return this.stepTo(s, prev, pi);
    }
    if (s.pod.state === 'coming') {
      // 着く場所は分からない: 袋を預けて受け皿で待つ
      if (!atDepot) {
        this.goal = '預けて待つ';
        return this.stepTo(s, prev, depotI);
      }
      return this.defend(s, dist, prev, here);
    }

    // 3) 群れ
    const danger = sw.phase === 'spawn' || sw.phase === 'fight' || (sw.phase === 'warn' && o.home === 1);
    const bugsClose = near(6).filter((b) => b.swarm || b.kind === 'lurk').length;
    if ((danger && o.home === 1) || (o.home === 2 && bugsClose >= 2) || (o.home === 0 && bugsClose >= 1 && (sw.phase === 'spawn' || sw.phase === 'fight'))) {
      if (o.home === 0) return this.defend(s, dist, prev, here);
      // 受け皿へ
      if (!atDepot) {
        this.goal = '受け皿へ戻る';
        return this.stepTo(s, prev, depotI);
      }
      return this.defend(s, dist, prev, here);
    }

    // 4) 預ける
    if (bagCount(p.bag) >= Math.min(o.depositAt, TUNE.bagCap)) {
      this.goal = '預けに行く';
      return this.stepTo(s, prev, depotI);
    }

    // 5) 照明: 暗い所で作業が長い／鉱脈の前
    if (o.lamp && !lit[here] && afford(TUNE.lampCost) && !s.lamps.some((l) => Math.hypot(l.x - p.x, l.y - p.y) < o.lampGap)) {
      if (p.dark >= o.darkLamp) return { type: 'lamp' };
      if (o.lampOre > 0) {
        let c = 0;
        for (let y = Math.max(1, p.y - 3); y <= Math.min(s.H - 2, p.y + 3); y++)
          for (let x = Math.max(1, p.x - 3); x <= Math.min(W - 2, p.x + 3); x++) {
            if ((x - p.x) ** 2 + (y - p.y) ** 2 > TUNE.lampR * TUNE.lampR) continue;
            const t = s.grid[idx(x, y)];
            if (t === T.GOLD || t === T.AMBER || (t === T.HOWL && o.howl)) c++;
          }
        if (c >= o.lampOre) return { type: 'lamp' };
      }
    }

    // 6) 掘り機
    if (o.drill) {
      for (const d of s.drills) {
        if (d.buf >= o.collectAt && bagCount(p.bag) + d.buf <= TUNE.bagCap) {
          const nb = this.bestNeighbor(s, dist, d.x, d.y, true);
          if (nb >= 0) {
            this.goal = '掘り機の結晶を回収';
            return this.stepTo(s, prev, nb);
          }
        }
        // 掘り機が暗い（照明が消えた）なら照明を足す
        if (!d.on && d.tx >= 0 && !lit[idx(d.x, d.y)] && afford(TUNE.lampCost) && o.lamp) {
          if (d.x === p.x && d.y === p.y) return { type: 'lamp' };
          if (dist[idx(d.x, d.y)] < 80) {
            this.goal = '掘り機を照らしに';
            return this.stepTo(s, prev, idx(d.x, d.y));
          }
        }
      }
      if (s.drills.length < Math.min(o.drillMax, TUNE.drillMax) && afford(TUNE.drillCost + (o.lamp ? TUNE.lampCost : 0)) && s.tick < TUNE.podWarnTick - 600) {
        // 結晶の隣の空洞か掘れるマスで、まわりに結晶が多い所
        let best = -1;
        let bv = -Infinity;
        for (let i = 0; i < s.grid.length; i++) {
          if (!Number.isFinite(dist[i]) || dist[i] > 160) continue;
          if (s.drills.some((d) => Math.abs(d.x - (i % W)) <= 2 && Math.abs(d.y - ((i / W) | 0)) <= 2)) continue;
          const x = i % W;
          const y = (i / W) | 0;
          let c = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (s.grid[idx(x + dx, y + dy)] === T.CRYS) c++;
          if (c < 2) continue;
          const v = c * 10 - dist[i] * 0.15;
          if (v > bv) {
            bv = v;
            best = i;
          }
        }
        if (best >= 0) {
          if (best === here) {
            if (!lit[here] && o.lamp && !s.lamps.some((l) => l.x === p.x && l.y === p.y)) return { type: 'lamp' };
            return { type: 'drill' };
          }
          this.goal = '掘り機を置きに';
          return this.stepTo(s, prev, best);
        }
      }
    }

    // 7) 掘る: 一番近い値打ち
    let best = -1;
    let bv = -Infinity;
    for (let i = 0; i < s.grid.length; i++) {
      const t = s.grid[i];
      if (!Number.isFinite(dist[i])) continue;
      let val = 0;
      if (t === T.GOLD) val = TUNE.valGold;
      else if (t === T.AMBER) val = TUNE.valAmber;
      else if (t === T.HOWL) {
        if (o.howl === 0) continue;
        if (o.howl === 1) {
          // 静かな時に、家の近くで（呼んでから帰って構える）
          if (sw.phase !== 'quiet' || s.tick > TUNE.podWarnTick - 400) continue;
          const back = dist[i];
          if (back > o.howlNear + 40) continue;
          const dx = (i % W) - s.depot.x;
          const dy = ((i / W) | 0) - s.depot.y;
          if (Math.abs(dx) + Math.abs(dy) > o.howlNear / 3) continue;
        }
        val = TUNE.valHowl;
      } else continue;
      const v = val * 8 - dist[i];
      if (v > bv) {
        bv = v;
        best = i;
      }
    }
    if (best >= 0) {
      this.goal = '掘る';
      // 隣まで行ったら掘る（stepTo は最後の一歩で掘る）
      return this.stepTo(s, prev, best);
    }
    // 何も無ければ受け皿へ
    this.goal = '受け皿で待つ';
    if (!atDepot) return this.stepTo(s, prev, depotI);
    return this.defend(s, dist, prev, here);
  }

  /** (x,y) の隣で一番近いマス（空洞にできる所） */
  private bestNeighbor(s: GameState, dist: Float64Array, x: number, y: number, diag = false): number {
    let best = -1;
    let bd = Infinity;
    const ds = diag
      ? [
          [0, -1],
          [1, 0],
          [0, 1],
          [-1, 0],
          [1, 1],
          [-1, 1],
          [1, -1],
          [-1, -1],
        ]
      : DIRS;
    for (const [dx, dy] of ds) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 1 || ny < 1 || nx >= s.W - 1 || ny >= s.H - 1) continue;
      const i = idx(nx, ny);
      if (dist[i] < bd) {
        bd = dist[i];
        best = i;
      }
    }
    return best;
  }

  /** 構える: 照らされた所に立ち、虫の来る側の隣を塞ぎ、照明が無ければ置く */
  private defend(s: GameState, _dist: Float64Array, prev: Int32Array, here: number): Action {
    const o = this.o;
    const p = s.player;
    this.goal = '構える';
    if (!s.lit[here]) {
      if (o.lamp && p.bag.gold * TUNE.valGold + s.metrics.banked >= TUNE.lampCost && !s.lamps.some((l) => l.x === p.x && l.y === p.y)) return { type: 'lamp' };
      // 近くの照らされた所へ
      let best = -1;
      let bd = Infinity;
      for (let i = 0; i < s.grid.length; i++) if (s.lit[i] && s.grid[i] === T.AIR && Number.isFinite(_dist[i]) && _dist[i] < bd) ((bd = _dist[i]), (best = i));
      if (best >= 0 && bd < 40) return this.stepTo(s, prev, best);
    }
    if (o.fill && p.soil > 0 && s.swarm.phase !== 'quiet') {
      // 照らされた所で、まわりの空洞を塞いで籠もる（fill 2 は巣穴の側だけ）
      const n = s.nests[s.swarm.nest];
      const nd = o.fill === 2 ? dijkstra(s.W, s.H, idx(n.x, n.y), (i) => bugEnter(s.grid[i], !!s.lit[i])) : null;
      let bi = -1;
      let bv = Infinity;
      for (const [dx, dy] of DIRS) {
        const x = p.x + dx;
        const y = p.y + dy;
        const i = idx(x, y);
        if (s.grid[i] !== T.AIR) continue;
        if (x === s.depot.x && y === s.depot.y) continue;
        if (s.bugs.some((b) => b.x === x && b.y === y)) continue;
        if (s.lamps.some((l) => l.x === x && l.y === y) || s.drills.some((d) => d.x === x && d.y === y)) continue;
        const v = nd ? nd[i] : 0;
        if (nd && v >= nd[here]) continue;
        if (v < bv) ((bv = v), (bi = i));
      }
      if (bi >= 0) return { type: 'fill', dx: (bi % s.W) - p.x, dy: ((bi / s.W) | 0) - p.y };
    }
    return { type: 'wait' };
  }
}

export interface RunResult {
  seed: number;
  hz: number;
  score: number;
  banked: number;
  boarded: boolean;
  died: boolean;
  swarms: number;
  firstSwarm: number;
  kills: number;
  burned: number;
  lamps: number;
  fills: number;
  fillsChewed: number;
  flares: number;
  drills: number;
  drillYen: number;
  handYen: number;
  howl: number;
  dmg: number;
  lurkers: number;
  darkSec: number;
  bitesLit: number;
  bitesDark: number;
  /** 倒れた tick（-1 は倒れていない） */
  deathTick: number;
  stolen: number;
  amberYen: number;
  amberShown: number;
  gnawed: number;
  /** 置いていかれた（乗れず、倒れてもいない） */
  leftBehind: boolean;
  /** 1 分ごとの受け皿の額 */
  curve: number[];
}

export function runOne(seed: number, st: Strat, tune: Partial<Tune> = {}, bot: Partial<BotOpts> = {}, preset: string | null = null): RunResult {
  applyPreset(preset);
  Object.assign(TUNE, tune);
  const b = new Bot(st, seed, bot, preset);
  const g = new Game(seed, b.o.hz);
  const curve: number[] = [];
  while (!g.over) {
    g.step(b.decide(g.peek()));
    if (g.peek().tick % 600 === 0) curve.push(g.peek().metrics.banked);
  }
  const s = g.peek();
  const m = s.metrics;
  applyPreset(null);
  return {
    seed,
    hz: s.hazard,
    score: m.score,
    banked: m.banked,
    boarded: m.boarded,
    died: m.died,
    swarms: m.swarms,
    firstSwarm: m.firstSwarmTick,
    kills: m.bugsKilled,
    burned: m.burned,
    lamps: m.lamps,
    fills: m.fills,
    fillsChewed: m.fillsChewed,
    flares: m.flaresUsed,
    drills: m.drills,
    drillYen: m.drillYen,
    handYen: m.handYen,
    howl: m.howlMined,
    dmg: m.dmgTaken,
    lurkers: m.lurkers,
    darkSec: m.darkSec,
    bitesLit: m.bitesLit,
    bitesDark: m.bitesDark,
    deathTick: m.died ? s.tick : -1,
    stolen: m.stolen,
    amberYen: m.amberYen,
    amberShown: m.amberShown,
    gnawed: m.gnawed,
    leftBehind: !m.boarded && !m.died,
    curve,
  };
}

export function summarize(rs: RunResult[]): Record<string, number> {
  const n = rs.length || 1;
  const avg = (f: (r: RunResult) => number) => rs.reduce((a, r) => a + f(r), 0) / n;
  const sd = (f: (r: RunResult) => number) => {
    const m = avg(f);
    return Math.sqrt(rs.reduce((a, r) => a + (f(r) - m) ** 2, 0) / Math.max(1, n - 1));
  };
  const fs = rs.filter((r) => r.firstSwarm >= 0);
  return {
    runs: rs.length,
    score: +avg((r) => r.score).toFixed(2),
    scoreSE: +(sd((r) => r.score) / Math.sqrt(n)).toFixed(2),
    banked: +avg((r) => r.banked).toFixed(1),
    boarded: +avg((r) => +r.boarded).toFixed(3),
    died: +avg((r) => +r.died).toFixed(3),
    swarms: +avg((r) => r.swarms).toFixed(2),
    firstSwarmSec: fs.length ? +(fs.reduce((a, r) => a + r.firstSwarm, 0) / fs.length / 10).toFixed(1) : -1,
    firstIn5min: +(rs.filter((r) => r.firstSwarm >= 0 && r.firstSwarm <= 3000).length / n).toFixed(3),
    kills: +avg((r) => r.kills).toFixed(1),
    burned: +avg((r) => r.burned).toFixed(1),
    lamps: +avg((r) => r.lamps).toFixed(2),
    fills: +avg((r) => r.fills).toFixed(1),
    fillsChewed: +avg((r) => r.fillsChewed).toFixed(1),
    flares: +avg((r) => r.flares).toFixed(2),
    drills: +avg((r) => r.drills).toFixed(2),
    drillYen: +avg((r) => r.drillYen).toFixed(1),
    handYen: +avg((r) => r.handYen).toFixed(1),
    howl: +avg((r) => r.howl).toFixed(2),
    dmg: +avg((r) => r.dmg).toFixed(2),
    lurkers: +avg((r) => r.lurkers).toFixed(2),
    darkSec: +avg((r) => r.darkSec).toFixed(1),
    bitesLit: +avg((r) => r.bitesLit).toFixed(2),
    bitesDark: +avg((r) => r.bitesDark).toFixed(2),
    stolen: +avg((r) => r.stolen).toFixed(1),
    amberYen: +avg((r) => r.amberYen).toFixed(1),
    gnawed: +avg((r) => r.gnawed).toFixed(1),
    leftBehind: +avg((r) => +r.leftBehind).toFixed(3),
  };
}

function parseKV(v: string | undefined): Record<string, number> {
  const o: Record<string, number> = {};
  for (const kv of (v ?? '').split(',').filter(Boolean)) {
    const [k, x] = kv.split('=');
    o[k] = Number(x);
  }
  return o;
}

function main(argv: string[]) {
  const arg = (k: string, d?: string) => {
    const i = argv.indexOf('--' + k);
    return i >= 0 ? argv[i + 1] : d;
  };
  const [a, b] = (arg('seeds', '1-40') as string).split('-').map(Number);
  const strats = (arg('strategies', 'hint,p01,p02,nolamp,nofill,nodrill,noprovoke,random') as string).split(',') as Strat[];
  const tune = parseKV(arg('tune')) as Partial<Tune>;
  const bot = parseKV(arg('bot')) as Partial<BotOpts>;
  if (arg('hz')) bot.hz = Number(arg('hz'));
  const preset = arg('preset') ?? null;
  const out: Record<string, Record<string, number>> = {};
  for (const st of strats) {
    const rs: RunResult[] = [];
    for (let s = a; s <= (b ?? a); s++) rs.push(runOne(s, st, tune, bot, preset));
    out[st] = summarize(rs);
  }
  console.log(JSON.stringify({ seeds: `${a}-${b ?? a}`, preset, tune, bot, results: out }, null, 1));
}

if (typeof process !== 'undefined' && process?.argv && /simulate/.test(process.argv[1] ?? '')) main(process.argv.slice(2));

export { bagValue, leftOf };
