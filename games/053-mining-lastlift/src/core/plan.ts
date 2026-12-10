/**
 * 計画役: ボット（headless/simulate.ts）と画面の「次の1つ」が同じ判断を使う。純TS・state だけを見る。
 * 決定論（乱数は rng.ts の mulberry32 のみ）。
 */
import { TUNE, beltTicksOf, drillTicksOf, isSolid, tierVal } from './game';
import { mulberry32 } from './rng';
import { DIR_NAMES, DX, DY, T, type Action, type Dir, type GameState, type Machine, type Pocket } from './types';

export interface PlanCfg {
  name: string;
  plan: string;
  useDrills: boolean;
  useBelts: boolean;
  /** 巻き上げ機を上げる時: 'bottleneck'（律速が巻き上げ機の時）／'early'（ドリルの能力が8割を超えたら）／'never' */
  lift: 'bottleneck' | 'early' | 'never';
  /** 鉱脈の選び方: near（近い順）／rich（残り÷距離の大きい順＝深くて多い所） */
  order: 'near' | 'rich';
  /** 大きい鉱脈（残り30個以上）にドリルを2台 */
  double: boolean;
  /** v2: 入口のベルトが上限なら、別の入口へ新しいベルトを引く（広げる判断） */
  spread?: boolean;
  /** v2: ベルトの強化 'bottleneck'（ベルトが律速の時）／'never' */
  beltUp?: 'bottleneck' | 'never';
  /** v2: 刃の強化 'idle'（置く所が無くてお金が余った時）／'early'（ドリル3台からすぐ）／'never'（既定） */
  blade?: 'idle' | 'early' | 'never';
  random?: boolean;
}

export const STRATEGIES: PlanCfg[] = [
  { name: 'p01', plan: '深くて多い鉱脈から・巻き上げ機を先に上げる・大きい鉱脈にドリル2台（工場長）。入口が上限なら別の入口へ', useDrills: true, useBelts: true, lift: 'early', order: 'rich', double: true, spread: true, beltUp: 'bottleneck', blade: 'early' },
  { name: 'p02', plan: '「次の1つ」に従う（近い鉱脈から1台ずつ、入口が上限なら別の入口へ、詰まったら巻き上げ機・ベルトを上げる）', useDrills: true, useBelts: true, lift: 'bottleneck', order: 'near', double: false, spread: true, beltUp: 'bottleneck', blade: 'idle' },
  { name: 'merge', plan: '次の1つに従うが、ベルトはいつも今ある1本に合流させ、ベルトも上げない（広げる判断の対照）', useDrills: true, useBelts: true, lift: 'bottleneck', order: 'near', double: false, spread: false, beltUp: 'never', blade: 'idle' },
  { name: 'mergeup', plan: '今ある1本に合流させるが、ベルトが詰まったらベルトを上げる（お金で解く対照）', useDrills: true, useBelts: true, lift: 'bottleneck', order: 'near', double: false, spread: false, beltUp: 'bottleneck', blade: 'idle' },
  { name: 'half', plan: 'ドリルは置くがベルトは敷かない（溜まった物を拾って運ぶ半自動）', useDrills: true, useBelts: false, lift: 'bottleneck', order: 'near', double: false },
  { name: 'nolift', plan: '次の1つに従うが巻き上げ機を上げない（律速の対照）', useDrills: true, useBelts: true, lift: 'never', order: 'near', double: false, spread: true, beltUp: 'bottleneck' },
  { name: 'hand', plan: '手で掘って背負って運ぶだけ（自動化しない対照）', useDrills: false, useBelts: false, lift: 'never', order: 'near', double: false },
  { name: 'random', plan: 'でたらめに歩き・置き・敷く（対照）', useDrills: true, useBelts: true, lift: 'bottleneck', order: 'near', double: false, random: true },
];

export interface Hint {
  text: string;
  x: number;
  y: number;
  /** ベルトを敷く道（マスの番号、置き場所→縦坑）。画面に点線で出す（v3） */
  route?: number[];
  /** 別の入口へ（今あるベルトを避けた新しい道） */
  fresh?: boolean;
}

const INF = 1e9;

/** 歩いて（掘って）行く費用の表。鉱石のマスは通れない */
export function dijkstra(s: GameState, from: number, opts: { belt?: boolean; avoid?: Set<number> } = {}): { dist: Float64Array; prev: Int32Array } {
  const n = s.W * s.H;
  const dist = new Float64Array(n).fill(INF);
  const prev = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  dist[from] = 0;
  // 小さな盤面なので単純な配列のヒープ
  const heap: number[] = [from];
  const push = (i: number) => {
    heap.push(i);
    let k = heap.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (dist[heap[p]] <= dist[heap[k]]) break;
      [heap[p], heap[k]] = [heap[k], heap[p]];
      k = p;
    }
  };
  const pop = (): number => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = k * 2 + 1;
        const r = l + 1;
        let m = k;
        if (l < heap.length && dist[heap[l]] < dist[heap[m]]) m = l;
        if (r < heap.length && dist[heap[r]] < dist[heap[m]]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top;
  };
  while (heap.length) {
    const c = pop();
    if (done[c]) continue;
    done[c] = 1;
    const cx = c % s.W;
    const cy = (c - cx) / s.W;
    // ベルトの道は縦坑で止まる（縦坑の先へは延ばさない）
    if (opts.belt && c !== from && s.tiles[c] === T.SHAFT) continue;
    for (let d = 0; d < 4; d++) {
      const x = cx + DX[d];
      const y = cy + DY[d];
      if (x < 0 || y < 0 || x >= s.W || y >= s.H) continue;
      const i = y * s.W + x;
      const t = s.tiles[i];
      if (t === T.ORE) continue;
      if (opts.avoid?.has(i)) continue;
      if (opts.belt && (t === T.AIR || y === 0)) continue;
      const step = TUNE.walkTicks + (isSolid(t) ? s.hp[i] : 0);
      const nd = dist[c] + step;
      if (nd < dist[i]) {
        dist[i] = nd;
        prev[i] = c;
        push(i);
      }
    }
  }
  return { dist, prev };
}

function pathTo(prev: Int32Array, from: number, to: number): number[] {
  const out: number[] = [];
  for (let c = to; c !== -1; c = prev[c]) {
    out.push(c);
    if (c === from) break;
  }
  out.reverse();
  return out[0] === from ? out : [];
}

function dirBetween(s: GameState, a: number, b: number): Dir {
  const ax = a % s.W;
  const ay = (a - ax) / s.W;
  const bx = b % s.W;
  const by = (b - bx) / s.W;
  if (bx > ax) return 1;
  if (bx < ax) return 3;
  if (by > ay) return 2;
  return 0;
}

export function pocketLeft(s: GameState, p: Pocket): number {
  let n = 0;
  for (const c of p.cells) n += s.ore[c];
  return n;
}

function cheb(s: GameState, a: number, b: number): number {
  const ax = a % s.W;
  const ay = (a - ax) / s.W;
  const bx = b % s.W;
  const by = (b - bx) / s.W;
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}

/** そのドリルの範囲に鉱石が残っているか */
export function drillAlive(s: GameState, m: Machine): boolean {
  const R = TUNE.drillR;
  for (let dy = -R; dy <= R; dy++)
    for (let dx = -R; dx <= R; dx++) {
      const x = m.x + dx;
      const y = m.y + dy;
      if (x < 0 || y < 0 || x >= s.W || y >= s.H) continue;
      if (s.tiles[y * s.W + x] === T.ORE) return true;
    }
  return false;
}

/** ベルトのマスから向きをたどって縦坑に着くか */
function beltReachesShaft(s: GameState, belt: Map<number, Machine>, start: number): boolean {
  let c = start;
  for (let k = 0; k < 200; k++) {
    const b = belt.get(c);
    if (!b) return false;
    const x = b.x + DX[b.dir];
    const y = b.y + DY[b.dir];
    if (x < 0 || y < 0 || x >= s.W || y >= s.H) return false;
    c = y * s.W + x;
    if (s.tiles[c] === T.SHAFT) return true;
  }
  return false;
}

/** ドリルの場所から縦坑（またはつながったベルト）までのベルトの道。[ドリル, ベルト…, 行き先] */
export function beltRoute(s: GameState, spot: number, avoidBelts = false): number[] {
  const belts = new Map<number, Machine>();
  const drills = new Set<number>();
  for (const m of s.machines) {
    if (m.kind === 'belt') belts.set(m.y * s.W + m.x, m);
    else drills.add(m.y * s.W + m.x);
  }
  drills.delete(spot);
  const avoid = new Set(drills);
  if (avoidBelts) for (const k of belts.keys()) avoid.add(k);
  const { dist, prev } = dijkstra(s, spot, { belt: true, avoid });
  let best = -1;
  let bd = INF;
  for (let i = 0; i < dist.length; i++) {
    if (dist[i] >= bd || i === spot) continue;
    if (s.tiles[i] === T.SHAFT || (belts.has(i) && beltReachesShaft(s, belts, i))) {
      bd = dist[i];
      best = i;
    }
  }
  if (best < 0) return [];
  // 途中に既にあるベルトがあれば、そこで止める（合流）
  const path = pathTo(prev, spot, best);
  for (let k = 1; k < path.length; k++) if (belts.has(path[k]) && beltReachesShaft(s, belts, path[k])) return path.slice(0, k + 1);
  return path;
}

/** ベルトのマスから向きをたどって着く縦坑のマス（着かなければ -1） */
export function beltEntry(s: GameState, belt: Map<number, Machine>, start: number): number {
  let c = start;
  for (let k = 0; k < 200; k++) {
    const b = belt.get(c);
    if (!b) return -1;
    const x = b.x + DX[b.dir];
    const y = b.y + DY[b.dir];
    if (x < 0 || y < 0 || x >= s.W || y >= s.H) return -1;
    c = y * s.W + x;
    if (s.tiles[c] === T.SHAFT) return c;
  }
  return -1;
}

/** 入口（縦坑のマス）ごとに、そこへ流れ込む生きたドリルの台数 */
export function entryLoad(s: GameState): Map<number, number> {
  const belts = new Map<number, Machine>();
  for (const m of s.machines) if (m.kind === 'belt') belts.set(m.y * s.W + m.x, m);
  const out = new Map<number, number>();
  for (const m of s.machines) {
    if (m.kind !== 'drill' || !drillAlive(s, m)) continue;
    for (let d = 0; d < 4; d++) {
      const x = m.x + DX[d];
      const y = m.y + DY[d];
      if (x < 0 || y < 0 || x >= s.W || y >= s.H) continue;
      const i = y * s.W + x;
      if (s.tiles[i] === T.SHAFT) break;
      const b = belts.get(i);
      if (b && (b.dir + 2) % 4 !== d) {
        const e = beltEntry(s, belts, i);
        if (e >= 0) out.set(e, (out.get(e) ?? 0) + 1);
        break;
      }
    }
  }
  return out;
}

/** 1本のベルトに何台のドリルまで乗せられるか */
export const laneDrills = (s: GameState) => Math.max(1, Math.floor(drillTicksOf(s.bladeLv) / beltTicksOf(s.beltLv)));

interface Build {
  pocket: Pocket;
  spot: number;
  route: number[];
  cost: number;
  walk: number;
  /** 新しい入口へ引く（今の入口が上限） */
  fresh?: boolean;
}

export class Planner {
  private route: number[] | null = null;
  private placedAt = -1;
  private rng: () => number;
  private randDir: Dir = 1;
  lastHint: Hint = { text: '', x: -1, y: -1 };

  constructor(
    public cfg: PlanCfg,
    seed = 1,
  ) {
    this.rng = mulberry32(seed * 7919 + 5);
  }

  decide(s: GameState): Action {
    if (this.cfg.random) return this.randomAct(s);
    const p = s.player;
    const here = p.y * s.W + p.x;
    // ベルトを敷いている途中
    if (this.route && !s.machines.some((m) => m.kind === 'drill' && m.y * s.W + m.x === this.route![0])) this.route = null;
    if (this.route) {
      const k = this.route.indexOf(here);
      if (k < 0 || k >= this.route.length - 1) {
        this.route = null;
        if (p.lay) return { type: 'lay', on: false };
      } else {
        if (k === 0 && p.lay) return { type: 'lay', on: false };
        if (k >= 1 && !p.lay) return { type: 'lay', on: true };
        return { type: 'move', dir: DIR_NAMES[dirBetween(s, here, this.route[k + 1])] };
      }
    }
    if (p.lay) return { type: 'lay', on: false };
    const { dist, prev } = dijkstra(s, here);
    const go = (to: number): Action => {
      const path = pathTo(prev, here, to);
      if (path.length < 2) return { type: 'wait' };
      return { type: 'move', dir: DIR_NAMES[dirBetween(s, here, path[1])] };
    };
    const drills = s.machines.filter((m) => m.kind === 'drill');

    // 1. 巻き上げ機
    if (this.cfg.useDrills && this.cfg.lift !== 'never' && s.liftCost > 0 && s.money >= s.liftCost) {
      const want = this.cfg.lift === 'early' ? s.rates.drill >= s.rates.lift * 0.8 : s.bottleneck === 'lift' || s.rates.drill > s.rates.lift;
      if (want) {
        this.lastHint = { text: `巻き上げ機を上げる（¥${s.liftCost}）—詰まりは縦坑`, x: s.shaftX, y: 0 };
        return { type: 'upgrade' };
      }
    }
    // 1b. ベルトの強化（1本の流れの上限が律速の時）
    if (!TUNE.v1 && this.cfg.useBelts && this.cfg.beltUp === 'bottleneck' && s.beltCost > 0 && s.bottleneck === 'belt') {
      if (s.money >= s.beltCost) {
        this.lastHint = { text: `ベルトを上げる（¥${s.beltCost}）—1本 毎分 ${s.rates.lane} が上限`, x: s.shaftX + 1, y: 0 };
        return { type: 'upgrade', what: 'belt' };
      }
    }
    // 1c. 刃の強化（早め: ドリル3台から）
    if (!TUNE.v1 && this.cfg.blade === 'early' && s.bladeCost > 0 && s.money >= s.bladeCost && drills.length >= 3) {
      this.lastHint = { text: `ドリルの刃を上げる（¥${s.bladeCost}）—全部のドリルが速くなる`, x: drills[0].x, y: drills[0].y };
      return { type: 'upgrade', what: 'drill' };
    }
    // 2. 掘り尽くしたドリルを片付ける（全額返る）
    if (this.cfg.useDrills) {
      const dead = drills.filter((m) => !drillAlive(s, m) && m.buf === 0);
      if (dead.length) {
        let bestD = dead[0];
        for (const m of dead) if (dist[m.y * s.W + m.x] < dist[bestD.y * s.W + bestD.x]) bestD = m;
        const at = bestD.y * s.W + bestD.x;
        this.lastHint = { text: `掘り尽くしたドリルを片付ける（¥${bestD.paid} 返る）`, x: bestD.x, y: bestD.y };
        if (at === here) return { type: 'remove' };
        if (dist[at] < INF) return go(at);
      }
    }
    // 3. 背負い袋が満杯なら縦坑へ
    if (p.bag >= p.bagCap) return this.toShaft(s, here, dist, go);
    // 4. 半自動: 溜まった物を拾う
    if (this.cfg.useDrills && !this.cfg.useBelts) {
      let tgt: Machine | null = null;
      let tv = -INF;
      for (const m of drills) {
        const v = m.buf * 30 - dist[m.y * s.W + m.x];
        if (m.buf >= 5 && v > tv) {
          tv = v;
          tgt = m;
        }
      }
      if (tgt && (p.bag === 0 || p.bag + tgt.buf <= p.bagCap + 3)) {
        this.lastHint = { text: `ドリルに溜まった ${tgt.buf} 個を拾う`, x: tgt.x, y: tgt.y };
        const at = tgt.y * s.W + tgt.x;
        if (at !== here) return go(at);
      }
    }
    // 5. 鉱脈に機械を置く
    if (this.cfg.useDrills) {
      const b = this.bestBuild(s, here, dist);
      if (b) {
        const sx = b.spot % s.W;
        const sy = (b.spot - sx) / s.W;
        const need = s.drillCost + (this.cfg.useBelts ? Math.max(0, b.route.length - 2) : 0);
        if (s.money >= need) {
          this.lastHint = { text: `ここにドリル（¥${s.drillCost}）${this.cfg.useBelts && b.route.length > 2 ? `→${b.fresh ? '別の入口へ' : '縦坑まで'}ベルト ${b.route.length - 2} マス` : ''}`, x: sx, y: sy, route: this.cfg.useBelts && b.route.length > 2 ? b.route : undefined, fresh: !!b.fresh };
          if (b.spot === here) {
            if (s.tiles[here] !== T.TUN) return { type: 'wait' };
            if (this.cfg.useBelts && b.route.length > 2) {
              this.route = b.route;
              this.placedAt = here;
            }
            return { type: 'place', kind: 'drill' };
          }
          return go(b.spot);
        }
        // お金が足りない: 手で掘って貯める
        this.lastHint = { text: `手で掘って ¥${need} 貯める→鉱脈の横にドリル（あと ¥${need - s.money}）`, x: sx, y: sy };
      }
    }
    // 5b. 置く所が無くお金が余る: 刃を上げる（全部のドリルが速くなる）
    if (!TUNE.v1 && this.cfg.blade === 'idle' && s.bladeCost > 0 && s.money >= s.bladeCost && drills.some((d) => drillAlive(s, d)) && !this.bestBuild(s, here, dist)) {
      this.lastHint = { text: `ドリルの刃を上げる（¥${s.bladeCost}）—置く所が無い時のお金の使い道`, x: drills[0].x, y: drills[0].y };
      return { type: 'upgrade', what: 'drill' };
    }
    // 6. 手で掘る
    const m = this.handTarget(s, dist, drills);
    if (m) {
      if (!this.cfg.useDrills || !this.lastHint.text.startsWith('手で掘って')) this.lastHint = { text: '手で掘って背負い袋に詰める', x: m.ore % s.W, y: Math.floor(m.ore / s.W) };
      if (m.stand === here) return { type: 'move', dir: DIR_NAMES[dirBetween(s, here, m.ore)] };
      return go(m.stand);
    }
    // 手で掘る物が無い: ドリルに残った物を拾う
    const left = drills.filter((d) => d.buf > 0 && dist[d.y * s.W + d.x] < INF);
    if (left.length && p.bag < p.bagCap) {
      let t = left[0];
      for (const d of left) if (dist[d.y * s.W + d.x] < dist[t.y * s.W + t.x]) t = d;
      this.lastHint = { text: `ドリルに残った ${t.buf} 個を拾う`, x: t.x, y: t.y };
      const at = t.y * s.W + t.x;
      if (at !== here) return go(at);
    }
    if (p.bag > 0) return this.toShaft(s, here, dist, go);
    this.lastHint = { text: '流れを見守る（最後の1個が上がるまで）', x: s.shaftX, y: 0 };
    return { type: 'wait' };
  }

  private toShaft(s: GameState, here: number, dist: Float64Array, go: (to: number) => Action): Action {
    let best = -1;
    for (let y = 1; y < s.H; y++) {
      const i = y * s.W + s.shaftX;
      if (best < 0 || dist[i] < dist[best]) best = i;
    }
    this.lastHint = { text: '背負い袋を縦坑へ入れる', x: s.shaftX, y: Math.floor(best / s.W) };
    if (best === here) return { type: 'wait' };
    return go(best);
  }

  /** 手で掘る鉱石と立つ場所（ドリルの届かない鉱石を優先） */
  private handTarget(s: GameState, dist: Float64Array, drills: Machine[]): { ore: number; stand: number } | null {
    let best: { ore: number; stand: number } | null = null;
    let bv = INF;
    const R = TUNE.drillR;
    for (const pk of s.pockets)
      for (const c of pk.cells) {
        if (s.ore[c] <= 0) continue;
        const served = drills.some((m) => cheb(s, m.y * s.W + m.x, c) <= R);
        const cx = c % s.W;
        const cy = (c - cx) / s.W;
        for (let d = 0; d < 4; d++) {
          const x = cx + DX[d];
          const y = cy + DY[d];
          if (x < 0 || y < 0 || x >= s.W || y >= s.H) continue;
          const i = y * s.W + x;
          if (s.tiles[i] === T.ORE || dist[i] >= INF) continue;
          // 縦坑までの戻りも足す（深い所ほど遠い）
          const v = dist[i] * 2 + (served ? 400 : 0);
          if (v < bv) {
            bv = v;
            best = { ore: c, stand: i };
          }
        }
      }
    return best;
  }

  private bestBuild(s: GameState, _here: number, dist: Float64Array): Build | null {
    const R = TUNE.drillR;
    const drills = s.machines.filter((m) => m.kind === 'drill');
    let best: Build | null = null;
    let bv = -INF;
    for (const pk of s.pockets) {
      const left = pocketLeft(s, pk);
      if (left <= 0) continue;
      const live = pk.cells.filter((c) => s.ore[c] > 0);
      const cover = drills.filter((m) => live.some((c) => cheb(s, m.y * s.W + m.x, c) <= R)).length;
      const want = this.cfg.double && left >= 30 ? 2 : 1;
      if (cover >= want) continue;
      // 候補の場所: 鉱石を一番多く覆い、行きやすい所
      const cand = new Set<number>();
      for (const c of live) {
        const cx = c % s.W;
        const cy = (c - cx) / s.W;
        for (let dy = -R; dy <= R; dy++)
          for (let dx = -R; dx <= R; dx++) {
            const x = cx + dx;
            const y = cy + dy;
            if (x < 0 || y < 1 || x >= s.W || y >= s.H) continue;
            const i = y * s.W + x;
            const t = s.tiles[i];
            if (t === T.ORE || t === T.SHAFT || t === T.AIR) continue;
            if (s.machines.some((m) => m.y * s.W + m.x === i)) continue;
            if (dist[i] >= INF) continue;
            cand.add(i);
          }
      }
      let pb: Build | null = null;
      let pv = -INF;
      for (const i of cand) {
        let covered = 0;
        for (const c of live) if (cheb(s, i, c) <= R) covered += s.ore[c];
        // 粗い見積り: 縦坑までの横の距離と深さ
        const ix = i % s.W;
        const iy = (i - ix) / s.W;
        const v = covered * 4 - Math.abs(ix - s.shaftX) * 2 - iy * 0.6;
        if (v > pv) {
          pv = v;
          pb = { pocket: pk, spot: i, route: [], cost: 0, walk: dist[i] };
        }
      }
      if (!pb) continue;
      // 自分の居場所に依らない見積り（居場所で選び直して行ったり来たりしない）: 縦坑からの横の距離と深さ
      const pbx = pb.spot % s.W;
      const pby = (pb.spot - pbx) / s.W;
      const reach = Math.abs(pbx - s.shaftX) * 6 + pby * 4;
      const v = this.cfg.order === 'near' ? -reach : (left * (TUNE.v1 ? 1 : tierVal(pk.tier)) * 10) / (reach + 60);
      if (v > bv) {
        bv = v;
        best = pb;
      }
    }
    if (best && this.cfg.useBelts) {
      best.route = beltRoute(s, best.spot);
      // v2: 合流先の入口が上限（1本に乗せられる台数）なら、今あるベルトを避けて別の入口へ
      if (!TUNE.v1 && this.cfg.spread && best.route.length > 1) {
        const belts = new Map<number, Machine>();
        for (const m of s.machines) if (m.kind === 'belt') belts.set(m.y * s.W + m.x, m);
        const last = best.route[best.route.length - 1];
        const e = s.tiles[last] === T.SHAFT ? last : beltEntry(s, belts, last);
        const load = entryLoad(s).get(e) ?? 0;
        if (load + 1 > laneDrills(s)) {
          const alt = beltRoute(s, best.spot, true);
          if (alt.length > 1) {
            best.route = alt;
            best.fresh = true;
          }
        }
      }
    }
    if (best && this.cfg.useBelts && best.route.length === 0) return null;
    return best;
  }

  private randomAct(s: GameState): Action {
    const r = this.rng();
    if (r < 0.02) return { type: 'place', kind: 'drill' };
    if (r < 0.03) return { type: 'lay', on: !s.player.lay };
    if (r < 0.035) return { type: 'upgrade' };
    if (r < 0.1) this.randDir = Math.floor(this.rng() * 4) as Dir;
    // 下と右に寄る（鉱脈は右下に多い）
    return { type: 'move', dir: DIR_NAMES[this.randDir] };
  }

  /** 画面の「次の1つ」用: 今の state から計画役の判断を1回だけ回して文を返す（route は持たない） */
  static hintFor(s: GameState, cfg: PlanCfg = STRATEGIES[1]): Hint {
    const pl = new Planner(cfg);
    pl.decide(s);
    return pl.lastHint;
  }

  get placed(): number {
    return this.placedAt;
  }
}
