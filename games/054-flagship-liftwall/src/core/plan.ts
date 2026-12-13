/**
 * 計画役: ボット（headless/simulate.ts）と画面の「次の1つ」が同じ判断を使う。純TS・state だけを見る。
 * 決定論（乱数は rng.ts の mulberry32 のみ）。
 */
import { TUNE, beltTicksOf, drillTicksOf, isSolid, tierVal } from './game';
import { mulberry32 } from './rng';
import { DIR_NAMES, DX, DY, EVO_PAIR, T, type Action, type Card, type Dir, type GameState, type Machine, type Pocket } from './types';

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
  /** 地上の守りの企画: corridor（西に堀＋油壺のキルゾーン、東に壁）／walls（壁だけ）／moat（両側に堀＋油壺）／none */
  defense: 'corridor' | 'walls' | 'moat' | 'none';
  /** 波の何 tick 前から地上の守りに切り替えるか */
  prep: number;
  /** 次の波の守りの分のお金を地下で使わずに取っておく */
  reserve: boolean;
  /** v2: 取り置きを始めるのは波の何 tick 前から（省略で常に＝v1） */
  reserveFrom?: number;
  /** 3択の好み（武器・受け身の順） */
  wpri: string[];
  ppri: string[];
}

const W1 = ['whip', 'wand', 'pot', 'aura'];
const P1 = ['might', 'mason', 'oil', 'miner'];
export const STRATEGIES: PlanCfg[] = [
  { name: 'p01', plan: '工場長: 深くて多い鉱脈から・巻き上げ機を先に・大きい鉱脈にドリル2台。守りは西の堀＋油壺と東の壁だが波の15秒前まで掘る。3択は壺と油職人（火炎壺）狙い', useDrills: true, useBelts: true, lift: 'early', order: 'rich', double: true, spread: true, beltUp: 'bottleneck', blade: 'early', defense: 'corridor', prep: 150, reserve: false, wpri: ['pot', 'whip', 'aura', 'wand'], ppri: ['oil', 'might', 'miner', 'mason'] },
  { name: 'p02', plan: '「次の1つ」に従う（v2）: 値打ち÷距離の大きい鉱脈から1台ずつ・波の30秒前に地上へ戻って西に堀＋油壺、東に壁（敵が西へ来るまで）。次の波の守りの分は取っておく', useDrills: true, useBelts: true, lift: 'bottleneck', double: false, spread: true, beltUp: 'bottleneck', blade: 'idle', order: 'rich', defense: 'corridor', prep: 300, reserve: true, wpri: W1, ppri: P1 },
  { name: 'p02win', plan: 'p02 で、守りの分の取り置きを波の60秒前からに縮める（取り置きの窓の対照）', useDrills: true, useBelts: true, lift: 'bottleneck', double: false, spread: true, beltUp: 'bottleneck', blade: 'idle', order: 'rich', defense: 'corridor', prep: 300, reserve: true, reserveFrom: 600, wpri: W1, ppri: P1 },
  { name: 'near', plan: 'v1 の p02（近い鉱脈から・守りの分はいつも取っておく）＝掘る順番の対照', useDrills: true, useBelts: true, lift: 'bottleneck', double: false, spread: true, beltUp: 'bottleneck', blade: 'idle', order: 'near', defense: 'corridor', prep: 300, reserve: true, wpri: W1, ppri: P1 },
  { name: 'walls', plan: '壁だけ説: p02 の採掘＋両側に壁を積むだけ（堀・油壺なし）', useDrills: true, useBelts: true, lift: 'bottleneck', double: false, spread: true, beltUp: 'bottleneck', blade: 'idle', order: 'rich', defense: 'walls', prep: 300, reserve: true, wpri: W1, ppri: P1 },
  { name: 'moat', plan: '堀だけ説: p02 の採掘＋両側に堀と油壺（壁なし）', useDrills: true, useBelts: true, lift: 'bottleneck', double: false, spread: true, beltUp: 'bottleneck', blade: 'idle', order: 'rich', defense: 'moat', prep: 300, reserve: true, wpri: W1, ppri: P1 },
  { name: 'nodef', plan: '守らない: p02 の採掘＋自分の武器だけで戦う（守りの値打ちの対照）', useDrills: true, useBelts: true, lift: 'bottleneck', double: false, spread: true, beltUp: 'bottleneck', blade: 'idle', order: 'rich', defense: 'none', prep: 300, reserve: false, wpri: W1, ppri: P1 },
  { name: 'hand', plan: '手だけ: 機械を置かず手で掘って運ぶ。守りは p02 と同じ（自動化の値打ちの対照）', useDrills: false, useBelts: false, lift: 'never', order: 'near', double: false, defense: 'corridor', prep: 300, reserve: true, wpri: W1, ppri: P1 },
  { name: 'random', plan: 'でたらめに歩き・置き・敷く（対照）', useDrills: true, useBelts: true, lift: 'bottleneck', order: 'near', double: false, random: true, defense: 'none', prep: 300, reserve: false, wpri: W1, ppri: P1 },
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
      // 地表の皮（y=1・2）を掘ると堀になって敵の道が変わるので、計画の外では避ける（縦坑から入る）
      const step = TUNE.walkTicks + (isSolid(t) ? s.hp[i] + (y <= 2 ? 120 : 0) : 0);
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

export type DefItem = { k: 'moat'; x: number; depth: number } | { k: 'jar'; x: number } | { k: 'wall'; x: number } | { k: 'up'; what: 'wall' | 'oil'; lv: number; opt?: boolean };

export function nextWaveIn(s: GameState): number {
  if (s.waveIdx >= s.waves.length) return -1;
  return s.waves[s.waveIdx].at - s.tick;
}

/** 列 x の堀の深さ（game.ts の fd と同じ式） */
export function fdOf(s: GameState, x: number): number {
  if (Math.abs(x - s.shaftX) <= 1) return 0;
  let d = 0;
  for (let y = 1; y < Math.min(s.H, 7); y++) {
    const t = s.tiles[y * s.W + x];
    if (t === T.AIR || t === T.TUN || t === T.SHAFT) d++;
    else break;
  }
  return d;
}

/** 片側の道の見積り（game.ts の sideCost と同じ式）。addWalls は足す予定の壁、addMoat は掘る予定の堀（深さ2） */
export function sideCostS(s: GameState, west: boolean, addWalls: number[] = [], addMoat: number[] = []): number {
  const cx = s.shaftX;
  const fd = (x: number) => Math.max(fdOf(s, x), addMoat.includes(x) ? 2 : 0);
  let cost = 0;
  let prev = west ? fd(0) : fd(s.W - 1);
  const xs: number[] = [];
  if (west) for (let x = 1; x <= cx - 2; x++) xs.push(x);
  else for (let x = s.W - 2; x >= cx + 2; x--) xs.push(x);
  for (const x of xs) {
    const f = fd(x);
    cost += TUNE.speedW;
    const w = s.wall[x] > 0 ? s.wall[x] : addWalls.includes(x) ? s.wallMax : 0;
    if (w > 0) cost += w / (TUNE.bashMax * TUNE.bashW);
    if (prev > f) cost += (prev - f) * TUNE.climbW;
    prev = f;
  }
  return cost;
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

  private decideMine(s: GameState): Action {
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
    if (this.cfg.useBelts && this.cfg.beltUp === 'bottleneck' && s.beltCost > 0 && s.bottleneck === 'belt') {
      if (s.money >= s.beltCost) {
        this.lastHint = { text: `ベルトを上げる（¥${s.beltCost}）—1本 毎分 ${s.rates.lane} が上限`, x: s.shaftX + 1, y: 0 };
        return { type: 'upgrade', what: 'belt' };
      }
    }
    // 1c. 刃の強化（早め: ドリル3台から）
    if (this.cfg.blade === 'early' && s.bladeCost > 0 && s.money >= s.bladeCost && drills.length >= 3) {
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
    if (this.cfg.blade === 'idle' && s.bladeCost > 0 && s.money >= s.bladeCost && drills.some((d) => drillAlive(s, d)) && !this.bestBuild(s, here, dist)) {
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

  /** 1tick の判断: 3択 → 守り（波の前と波の間）→ 地下の採掘 */
  decide(s: GameState): Action {
    if (this.cfg.random) return this.randomAct(s);
    if (s.choices.length) return { type: 'pick', i: this.pickCard(s.choices, s) };
    const p = s.player;
    const nw = nextWaveIn(s);
    const defMode = s.active >= 0 || (nw >= 0 && nw <= this.cfg.prep);
    if (defMode) {
      if (this.route) this.route = null;
      if (p.lay) return { type: 'lay', on: false };
      const a = this.defend(s);
      if (a) return a;
      return this.fight(s);
    }
    // 守りの分のお金を取っておく（地下で使わない）
    // 最初のドリルまでは取っておかない（最初の機械を早く）
    const inWindow = this.cfg.reserveFrom === undefined || (nw >= 0 && nw <= this.cfg.reserveFrom);
    const keep = this.cfg.reserve && inWindow && s.metrics.drillsPlaced > 0 ? this.reserveFor(s) : 0;
    if (keep > 0) {
      const view = { ...s, money: Math.max(0, s.money - keep) } as GameState;
      const a = this.decideMine(view);
      if (this.lastHint.text) this.lastHint = { ...this.lastHint, text: `${this.lastHint.text}（守りに ¥${keep} 取っておく）` };
      return a;
    }
    return this.decideMine(s);
  }

  /** 3択の点: 進化 ＞ 持っている武器 ＞ 組の受け身 ＞ 新しい武器 ＞ その他 */
  pickCard(cs: Card[], s: GameState): number {
    const p = s.player;
    let best = 0;
    let bv = -1e9;
    cs.forEach((c, i) => {
      let v = 0;
      const wr = this.cfg.wpri.indexOf(c.id);
      const pr = this.cfg.ppri.indexOf(c.id);
      if (c.kind === 'evo') v = 1000;
      else if (c.kind === 'weapon' && c.lv > 1) v = 200 - wr * 10 + c.lv;
      else if (c.kind === 'weapon') v = p.weapons.length === 0 ? 300 - wr * 10 : p.weapons.length === 1 ? 120 - wr * 10 : 50 - wr * 5;
      else if (c.kind === 'passive') {
        const paired = p.weapons.some((w) => EVO_PAIR[w.id] === c.id);
        v = (paired ? 150 : 60) - pr * 8;
      } else v = s.core < s.coreMax * 0.5 ? 250 : 0;
      if (v > bv) {
        bv = v;
        best = i;
      }
    });
    return best;
  }

  /** 次の波（または今の波）までに作る守りの一覧（作る順） */
  defenseItems(s: GameState): DefItem[] {
    const cx = s.shaftX;
    const wi = Math.min(3, s.active >= 0 ? s.active : s.waveIdx);
    const out: DefItem[] = [];
    const d = this.cfg.defense;
    if (d === 'corridor') {
      const cols = wi >= 2 ? [cx - 7, cx - 6, cx - 8, cx - 9] : [cx - 7, cx - 6, cx - 8];
      for (const x of cols) out.push({ k: 'moat', x, depth: 2 });
      const jars = Math.min(cols.length, wi + 1);
      const east: number[] = [];
      const minEast = [2, 3, 4, 5][wi];
      // 東の見積りが西の 1.45 倍を超えるまで壁を足す（敵を西の堀へ寄せる）
      for (let k = 0; k < 10; k++) {
        if (k >= minEast && sideCostS(s, false, east) >= sideCostS(s, true, [], cols) * 1.45) break;
        east.push(cx + 3 + k);
      }
      out.push({ k: 'jar', x: cols[0] });
      for (const x of east.slice(0, 2)) out.push({ k: 'wall', x });
      for (let j = 1; j < jars; j++) out.push({ k: 'jar', x: cols[j] });
      if (wi >= 1) out.push({ k: 'up', what: 'oil', lv: 2 });
      for (const x of east.slice(2)) out.push({ k: 'wall', x });
      if (wi >= 2) out.push({ k: 'up', what: 'wall', lv: 2 });
      if (wi >= 3) out.push({ k: 'up', what: 'oil', lv: 3 });
      // 堀からあふれた敵を自分の手の届く所で止める（西の堀の内側に壁。東の壁が足りていれば）
      if (wi >= 2) {
        const inner = wi >= 3 ? [cx - 4, cx - 3] : [cx - 4];
        if (sideCostS(s, false, east) >= sideCostS(s, true, inner, cols) * 1.3) for (const x of inner) out.push({ k: 'wall', x });
      }
      if (wi >= 3) out.push({ k: 'up', what: 'wall', lv: 3 });
      // v0.3.0: 後半のお金の使い道（取り置きはしない＝余った分だけ）
      if (wi >= 3) out.push({ k: 'up', what: 'oil', lv: 4, opt: true }, { k: 'up', what: 'wall', lv: 4, opt: true });
    } else if (d === 'walls') {
      const n = [2, 4, 5, 7][wi];
      for (let k = 0; k < n; k++) {
        out.push({ k: 'wall', x: cx - 3 - k });
        out.push({ k: 'wall', x: cx + 3 + k });
      }
      if (wi >= 1) out.push({ k: 'up', what: 'wall', lv: 2 });
      if (wi >= 3) out.push({ k: 'up', what: 'wall', lv: 3 }, { k: 'up', what: 'wall', lv: 4, opt: true });
    } else if (d === 'moat') {
      const wc = [cx - 7, cx - 6, cx - 8];
      const ec = [cx + 7, cx + 6, cx + 8];
      for (let k = 0; k < 3; k++) {
        out.push({ k: 'moat', x: wc[k], depth: 2 });
        out.push({ k: 'moat', x: ec[k], depth: 2 });
      }
      const jars = [1, 1, 2, 3][wi];
      for (let j = 0; j < jars; j++) {
        out.push({ k: 'jar', x: wc[j] });
        out.push({ k: 'jar', x: ec[j] });
      }
      if (wi >= 1) out.push({ k: 'up', what: 'oil', lv: 2 });
      if (wi >= 3) out.push({ k: 'up', what: 'oil', lv: 3 }, { k: 'up', what: 'oil', lv: 4, opt: true });
    }
    return out;
  }

  private itemDone(s: GameState, it: DefItem): boolean {
    if (it.k === 'moat') return fdOf(s, it.x) >= it.depth;
    if (it.k === 'jar') return s.jars.some((j) => j.x === it.x);
    if (it.k === 'up') return (it.what === 'wall' ? s.wallLv : s.oilLv) >= it.lv;
    return s.wall[it.x] > 0;
  }

  private reserveFor(s: GameState): number {
    let n = 0;
    for (const it of this.defenseItems(s)) {
      if (this.itemDone(s, it)) continue;
      if (it.k === 'wall') n += TUNE.wallCost;
      if (it.k === 'jar') n += TUNE.jarCost;
      if (it.k === 'up' && !it.opt) n += Math.max(0, it.what === 'wall' ? s.wallUpCost : s.oilUpCost);
    }
    return n;
  }

  /** 守りを1つ作る（できる物が無ければ null） */
  private defend(s: GameState): Action | null {
    const p = s.player;
    const here = p.y * s.W + p.x;
    for (const it of this.defenseItems(s)) {
      if (this.itemDone(s, it)) continue;
      const cost = it.k === 'wall' ? TUNE.wallCost : it.k === 'jar' ? TUNE.jarCost : it.k === 'up' ? (it.what === 'wall' ? s.wallUpCost : s.oilUpCost) : 0;
      if (cost < 0 || s.money < cost) continue;
      if (it.k === 'up') {
        this.lastHint = { text: it.what === 'wall' ? `壁を強化（¥${cost}、全部の壁の HP が上がる）` : `油を強化（¥${cost}、全部の油壺が強く燃える）`, x: p.x, y: p.y };
        return { type: 'upgrade', what: it.what };
      }
      // 波の最中は近くの物だけ（戦いの場を離れない）
      if (s.active >= 0 && Math.abs(it.x - p.x) > 6) continue;
      if (it.k === 'wall' && (fdOf(s, it.x) > 0 || Math.abs(it.x - s.shaftX) <= 1)) continue;
      const name = it.k === 'moat' ? '堀を掘る（地上から下へ2マス）' : it.k === 'jar' ? `堀の底に油壺（¥${TUNE.jarCost}）` : `壁を置く（¥${TUNE.wallCost}）`;
      if (it.k === 'moat') {
        this.lastHint = { text: `${name}—${it.x < s.shaftX ? '西' : '東'}`, x: it.x, y: 1 };
        if (p.x === it.x && p.y < it.depth) return { type: 'move', dir: 'down' };
        return this.goTo(s, here, it.x);
      }
      if (it.k === 'jar') {
        const bottom = fdOf(s, it.x);
        this.lastHint = { text: name, x: it.x, y: bottom };
        if (p.x === it.x && p.y === bottom) return { type: 'place', kind: 'jar' };
        return this.goTo(s, here, bottom * s.W + it.x);
      }
      this.lastHint = { text: `${name}—${it.x < s.shaftX ? '西' : '東'}`, x: it.x, y: 0 };
      if (p.x === it.x && p.y === 0) return { type: 'place', kind: 'wall' };
      return this.goTo(s, here, it.x);
    }
    return null;
  }

  private goTo(s: GameState, here: number, to: number): Action {
    if (here === to) return { type: 'wait' };
    const { prev } = dijkstra(s, here);
    const path = pathTo(prev, here, to);
    if (path.length < 2) return { type: 'wait' };
    return { type: 'move', dir: DIR_NAMES[dirBetween(s, here, path[1])] };
  }

  /** 地上で戦う場所へ（拠点に一番近い敵の手前、いなければ来る側の守りの前） */
  private fight(s: GameState): Action {
    const p = s.player;
    const here = p.y * s.W + p.x;
    const cx = s.shaftX;
    let tx: number;
    let near: { x: number; d: number } | null = null;
    for (const e of s.enemies) if (!near || Math.abs(e.x - cx) < Math.abs(near.x - cx)) near = e;
    if (near) {
      const side = near.x < cx ? -1 : 1;
      tx = Math.max(0, Math.min(s.W - 1, near.x - side));
      if (Math.abs(tx - cx) <= 1) tx = cx + side * 2;
      this.lastHint = { text: `地上で戦う（${side < 0 ? '西' : '東'}の${s.enemies.length}体）`, x: tx, y: 0 };
    } else {
      const west = s.westShare >= 0.5;
      tx = this.cfg.defense === 'corridor' ? cx - 5 : cx + (west ? -3 : 3);
      this.lastHint = { text: `地上で待つ—${west ? '西' : '東'}から ${Math.round((west ? s.westShare : 1 - s.westShare) * 100)}%`, x: tx, y: 0 };
    }
    return this.goTo(s, here, tx);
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
      const v = this.cfg.order === 'near' ? -reach : (left * tierVal(pk.tier) * 10) / (reach + 60);
      if (v > bv) {
        bv = v;
        best = pb;
      }
    }
    if (best && this.cfg.useBelts) {
      best.route = beltRoute(s, best.spot);
      // v2: 合流先の入口が上限（1本に乗せられる台数）なら、今あるベルトを避けて別の入口へ
      if (this.cfg.spread && best.route.length > 1) {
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
    if (s.choices.length) return { type: 'pick', i: Math.floor(this.rng() * s.choices.length) };
    if (r < 0.02) return { type: 'place', kind: this.rng() < 0.5 ? 'drill' : 'wall' };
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
