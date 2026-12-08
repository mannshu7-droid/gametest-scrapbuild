/**
 * 051-building-moatkeep のヘッドレス検証。ボットの型（企画）ごとに N シード回し、指標を JSON で出す。
 *
 *   npm run simulate                       # 既定: 全型×20シード
 *   npm run simulate -- --seeds 1-80 --strategies corridor,moat --tune moatStuck=40 --json
 *
 * ブラウザでも同じボットを動かせるように、CLI 部分は typeof process で守る（docs/ai-interface.md）。
 */
import { Game, TUNE, applyPreset, WAVES, VERSION } from '../src/core/game';
import { T_BASE, T_GRASS, T_MOAT, T_ROCK, T_WALL, type Action, type Dir, type GameState } from '../src/core/types';

type Op = 'dig' | 'build' | 'up' | 'repair' | 'bury' | 'spike' | 'barrel' | 'oil';
interface Task {
  op: Op;
  x: number;
  y: number;
}

export interface BotCfg {
  name: string;
  /** 説明（企画の一文） */
  plan: string;
}

export const PERSONAS: BotCfg[] = [
  { name: 'corridor', plan: '壁の輪に1か所だけ穴を開け、穴に堀とトゲ、横に樽（キルコリドー）' },
  { name: 'moat', plan: '堀だけで凌ぐ: 拠点の回りを堀で囲み、落ちた敵を埋め戻して生き埋めにする' },
  { name: 'wall', plan: '壁だけ: 拠点の回りを壁で囲み、叩かれた所を直す' },
  { name: 'keep', plan: '外に堀（土を取る）・内に壁、厚くして直す（P02 の慎重な城）' },
  { name: 'trap', plan: '罠だけ: 予想の道にトゲと樽を置く（土を使わない）' },
  { name: 'p01', plan: 'キルコリドー＋稼いだ分を全部トゲと樽に、穴の脇を厚壁に（P01 の効率）' },
  { name: 'p02', plan: '外堀＋内壁＋直す＋夜は堀の生き埋め（P02 の慎重さと手を動かす楽しさ）' },
  { name: 'hint', plan: '「次の1つ」の光る枠だけに従う' },
  { name: 'hintkeep', plan: '最初に外堀を5マス掘ってから「次の1つ」に従う（外堀・内壁の手順に切り替わるか、v0.3.0）' },
  { name: 'bare', plan: '何もしない（対照）' },
];

// ───────────── 盤面の道具 ─────────────

const DIRS: [Dir, number, number][] = [
  ['up', 0, -1],
  ['right', 1, 0],
  ['down', 0, 1],
  ['left', -1, 0],
];

function ringDist(s: GameState, x: number, y: number): number {
  const b = s.base;
  const dx = x < b.x ? b.x - x : x >= b.x + b.w ? x - (b.x + b.w - 1) : 0;
  const dy = y < b.y ? b.y - y : y >= b.y + b.h ? y - (b.y + b.h - 1) : 0;
  return Math.max(dx, dy);
}
function ringCells(s: GameState, r: number): [number, number][] {
  const out: [number, number][] = [];
  for (let y = 0; y < s.H; y++) for (let x = 0; x < s.W; x++) if (ringDist(s, x, y) === r) out.push([x, y]);
  return out;
}
const at = (s: GameState, x: number, y: number) => s.tiles[y * s.W + x];
const edge = (s: GameState, x: number, y: number) => x === 0 || y === 0 || x === s.W - 1 || y === s.H - 1;
const trapAt = (s: GameState, x: number, y: number) => s.traps.some((t) => t.x === x && t.y === y);
const enemiesAt = (s: GameState, x: number, y: number) => s.enemies.filter((e) => e.x === x && e.y === y).length;

/** 埋め戻すマス i と、そこから堀をたどって buryChain マス以内の堀 */
function chainOf(s: GameState, i0: number): number[] {
  const out = [i0];
  const seen = new Map<number, number>([[i0, 0]]);
  for (let h = 0; h < out.length; h++) {
    const c = out[h];
    const d = seen.get(c)!;
    if (d >= TUNE.buryChain) continue;
    for (const [, dx, dy] of DIRS) {
      const nx = (c % s.W) + dx;
      const ny = ((c / s.W) | 0) + dy;
      if (nx < 0 || ny < 0 || nx >= s.W || ny >= s.H) continue;
      const m = ny * s.W + nx;
      if (seen.has(m) || s.tiles[m] !== T_MOAT) continue;
      seen.set(m, d + 1);
      out.push(m);
    }
  }
  return out;
}

/** 自分から目標の隣（4近傍）まで、通れるマスを BFS して最初の一歩 */
function approach(s: GameState, tx: number, ty: number): Action | null {
  const { W, H } = s;
  const p = s.player;
  const goal = (x: number, y: number) => Math.abs(x - tx) + Math.abs(y - ty) === 1;
  if (goal(p.x, p.y)) return null;
  const prev = new Int32Array(W * H).fill(-2);
  const q: number[] = [p.y * W + p.x];
  prev[q[0]] = -1;
  for (let h = 0; h < q.length; h++) {
    const c = q[h];
    const cx = c % W;
    const cy = (c / W) | 0;
    if (goal(cx, cy)) {
      let k = c;
      while (prev[k] !== q[0] && prev[k] !== -1) k = prev[k];
      const nx = k % W;
      const ny = (k / W) | 0;
      const d = DIRS.find((dd) => dd[1] === nx - p.x && dd[2] === ny - p.y);
      return d ? { type: 'move', dir: d[0] } : { type: 'wait' };
    }
    for (const [, dx, dy] of DIRS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const n = ny * W + nx;
      if (prev[n] !== -2) continue;
      const t = s.tiles[n];
      if (t === T_ROCK || t === T_BASE) continue;
      prev[n] = c;
      q.push(n);
    }
  }
  return { type: 'wait' };
}

function soilNeed(s: GameState, t: Task): number {
  const i = t.y * s.W + t.x;
  if (t.op === 'build') return 2;
  if (t.op === 'up') return 3;
  if (t.op === 'repair' || t.op === 'bury') return 1;
  if (t.op === 'dig') return s.tiles[i] === T_WALL ? 0 : 0;
  return 0;
}
function moneyNeed(t: Task): number {
  return t.op === 'spike' ? TUNE.spikeCost : t.op === 'barrel' ? TUNE.barrelCost : t.op === 'oil' ? TUNE.oilCost : 0;
}

/** 今もやる意味がある作業か */
function valid(s: GameState, t: Task): boolean {
  const tl = at(s, t.x, t.y);
  const i = t.y * s.W + t.x;
  if (edge(s, t.x, t.y)) return false;
  switch (t.op) {
    case 'dig':
      return tl === T_GRASS && !trapAt(s, t.x, t.y);
    case 'build':
      return tl === T_GRASS && !trapAt(s, t.x, t.y) && enemiesAt(s, t.x, t.y) === 0 && !(s.player.x === t.x && s.player.y === t.y);
    case 'up':
      return tl === T_WALL && s.wallLvl[i] === 1 && s.wallHp[i] >= TUNE.wall1Hp;
    case 'repair':
      return tl === T_WALL && s.wallHp[i] < (s.wallLvl[i] === 2 ? TUNE.wall2Hp : TUNE.wall1Hp);
    case 'bury':
      return tl === T_MOAT && enemiesAt(s, t.x, t.y) > 0 && !trapAt(s, t.x, t.y);
    case 'spike':
      return (tl === T_GRASS || tl === T_MOAT) && !trapAt(s, t.x, t.y);
    case 'barrel':
      return tl === T_GRASS && !trapAt(s, t.x, t.y);
    case 'oil':
      return TUNE.oil > 0 && tl === T_MOAT && !trapAt(s, t.x, t.y);
  }
}

function toAction(t: Task): Action {
  if (t.op === 'dig') return { type: 'dig', x: t.x, y: t.y };
  if (t.op === 'spike' || t.op === 'barrel' || t.op === 'oil') return { type: 'trap', kind: t.op, x: t.x, y: t.y };
  return { type: 'build', x: t.x, y: t.y };
}

/** 一番近い（自分からのマンハッタン） */
function nearest<T extends { x: number; y: number }>(s: GameState, list: T[]): T | null {
  let best: T | null = null;
  let bd = Infinity;
  for (const c of list) {
    const d = Math.abs(c.x - s.player.x) + Math.abs(c.y - s.player.y);
    if (d < bd) {
      bd = d;
      best = c;
    }
  }
  return best;
}

// ───────────── ボット ─────────────

export class Bot {
  cfg: BotCfg;
  private gap: [number, number] | null = null;
  private keepStarted = false;
  constructor(cfg: BotCfg) {
    this.cfg = cfg;
  }

  decide(s: GameState): Action {
    if (s.over || this.cfg.name === 'bare') return { type: 'wait' };
    const t = this.pick(s);
    if (!t) return this.idle(s);
    const mv = approach(s, t.x, t.y);
    if (mv) return this.withTrail(s, mv);
    if (s.player.cd > 0) return { type: 'wait' };
    return toAction(t);
  }

  /** v0.2.0: 歩く時に、離れるマスが「やりたい作業」なら押しっぱなしで一緒にやる（範囲の作業） */
  private trailOn = true;
  private withTrail(s: GameState, mv: Action): Action {
    if (!this.trailOn || !TUNE.trail || mv.type !== 'move' || s.player.cd > 1) return mv;
    const { x, y } = s.player;
    if (at(s, x, y) !== T_GRASS || edge(s, x, y) || trapAt(s, x, y) || enemiesAt(s, x, y) > 0) return mv;
    const key = y * s.W + x;
    const w = this.lastWants.get(key);
    if (w === 'build' && s.soil >= TUNE.wall1Soil) return { ...mv, work: 'build' };
    if (w === 'dig') return { ...mv, work: 'dig' };
    if (s.soil < 6 && this.quarryRings().includes(ringDist(s, x, y)) && !this.lastWants.has(key)) return { ...mv, work: 'dig' };
    return mv;
  }
  private lastWants = new Map<number, Op>();
  private quarryRings(): number[] {
    const n = this.cfg.name;
    return n === 'keep' || n === 'p02' || n === 'moat' || n === 'hintkeep' ? [5, 6, 7] : [7, 8, 6];
  }

  private idle(s: GameState): Action {
    // 拠点の下で待つ
    const hx = s.base.x + 1;
    const hy = s.base.y + 3;
    if (s.player.x === hx && s.player.y === hy) return { type: 'wait' };
    return approach(s, hx, hy - 1) ?? { type: 'wait' };
  }

  /** 次にやる作業（土・お金が足りなければ土を掘る作業に差し替え） */
  private pick(s: GameState): Task | null {
    const all = this.wants(s);
    this.lastWants.clear();
    for (const t of all) if ((t.op === 'dig' || t.op === 'build') && !this.lastWants.has(t.y * s.W + t.x)) this.lastWants.set(t.y * s.W + t.x, t.op);
    const wants = all.filter((t) => valid(s, t));
    for (const t of wants) {
      if (s.money < moneyNeed(t)) continue;
      if (s.soil < soilNeed(s, t)) {
        const q = this.quarry(s);
        if (q) return q;
        continue;
      }
      return t;
    }
    return null;
  }

  /** 土を取る所（型ごと）。無ければ null */
  private quarry(s: GameState): Task | null {
    const n = this.cfg.name;
    const rings = this.quarryRings();
    void n;
    for (const r of rings) {
      const cells = ringCells(s, r)
        .filter(([x, y]) => at(s, x, y) === T_GRASS && !edge(s, x, y) && !trapAt(s, x, y))
        .map(([x, y]) => ({ x, y }));
      const c = nearest(s, cells);
      if (c) return { op: 'dig', x: c.x, y: c.y };
    }
    return null;
  }

  /** 拠点の輪の穴（最初の波の真ん中の道が輪 r=3 を横切る所） */
  private gapCell(s: GameState): [number, number] {
    if (this.gap) return this.gap;
    const mid = s.paths.find((_, j) => j % 3 === 1);
    const c = mid?.cells.find(([x, y]) => ringDist(s, x, y) === 3);
    this.gap = c ? [c[0], c[1]] : [s.base.x, s.base.y - 3];
    return this.gap;
  }

  /** 優先度順の作業の候補 */
  private wants(s: GameState): Task[] {
    const n = this.cfg.name;
    const out: Task[] = [];
    const wave = s.phase === 'wave';
    const ring = (r: number) => ringCells(s, r).filter(([x, y]) => at(s, x, y) !== T_ROCK);
    const byNear = (cells: [number, number][]) =>
      cells.map(([x, y]) => ({ x, y })).sort((a, b) => Math.abs(a.x - s.player.x) + Math.abs(a.y - s.player.y) - (Math.abs(b.x - s.player.x) + Math.abs(b.y - s.player.y)));
    // 道の上のマス（予想の線）
    const onPath = new Set<number>();
    for (const p of s.paths) for (const [x, y] of p.cells) onPath.add(y * s.W + x);
    const buryTasksV1 = (minN: number) =>
      s.enemies
        .filter((e) => at(s, e.x, e.y) === T_MOAT && e.stuck > 4)
        .map((e) => ({ x: e.x, y: e.y, n: enemiesAt(s, e.x, e.y) }))
        .filter((c) => c.n >= minN && Math.abs(c.x - s.player.x) + Math.abs(c.y - s.player.y) <= 10)
        .sort((a, b) => b.n - a.n)
        .map((c) => ({ op: 'bury' as Op, x: c.x, y: c.y }));
    const buryTasks = (minN: number) => {
      if (TUNE.buryChain <= 0) return buryTasksV1(minN);
      const stuckAt = new Map<number, number>();
      for (const e of s.enemies) if (at(s, e.x, e.y) === T_MOAT && e.stuck > 4) stuckAt.set(e.y * s.W + e.x, (stuckAt.get(e.y * s.W + e.x) ?? 0) + 1);
      const cand: { x: number; y: number; n: number }[] = [];
      for (const [i] of stuckAt) {
        const x = i % s.W;
        const y = (i / s.W) | 0;
        if (trapAt(s, x, y) || Math.abs(x - s.player.x) + Math.abs(y - s.player.y) > 10) continue;
        // つながった堀（buryChain マス以内）の中の敵も数える
        let n = 0;
        for (const c of chainOf(s, i)) n += stuckAt.get(c) ?? 0;
        if (n >= minN) cand.push({ x, y, n });
      }
      return cand.sort((a, b) => b.n - a.n).map((c) => ({ op: 'bury' as Op, x: c.x, y: c.y }));
    };
    const repairTasks = (frac: number) =>
      s.enemies
        .filter((e) => e.bashing >= 0)
        .map((e) => e.bashing)
        .filter((i) => s.tiles[i] === T_WALL && s.wallHp[i] < (s.wallLvl[i] === 2 ? TUNE.wall2Hp : TUNE.wall1Hp) * frac)
        .map((i) => ({ op: 'repair' as Op, x: i % s.W, y: (i / s.W) | 0 }));

    if (n === 'hintkeep' && s.wave === 0 && s.phase === 'prep' && !this.keepStarted) {
      // 最初の準備で外堀（r=5）を5マス掘ってから枠に従う
      const dug = ringCells(s, 5).filter(([x, y]) => at(s, x, y) === T_MOAT).length;
      if (dug >= 5) this.keepStarted = true;
      else {
        const mid = s.paths.find((_, j) => j % 3 === 1);
        const c0 = mid?.cells.find(([x, y]) => ringDist(s, x, y) === 5) ?? [s.base.x, s.base.y - 5];
        const cs = ringCells(s, 5)
          .filter(([x, y]) => at(s, x, y) === T_GRASS && !edge(s, x, y))
          .sort((a, b) => Math.abs(a[0] - c0[0]) + Math.abs(a[1] - c0[1]) - (Math.abs(b[0] - c0[0]) + Math.abs(b[1] - c0[1])));
        return cs.slice(0, 1).map(([x, y]) => ({ op: 'dig' as Op, x, y }));
      }
    }
    if (n === 'hint' || n === 'hintkeep') {
      const h = s.hint;
      if (!h) return [];
      const op: Op = h.op === 'up' ? 'up' : h.op === 'repair' ? 'repair' : h.op === 'dig' ? 'dig' : h.op === 'spike' ? 'spike' : h.op === 'barrel' ? 'barrel' : h.op === 'oil' ? 'oil' : 'build';
      // v0.2.0: 枠が土の取り場まで勧めるので、そのまま従う（埋め戻しは build の枠が堀の上に出る）
      if (TUNE.hintPlan) return [{ op: op === 'build' && at(s, h.x, h.y) === T_MOAT ? 'bury' : op, x: h.x, y: h.y }];
      // v0.1.0: 光る枠の作業。手が空いたら土を貯める（光る枠は土が2あれば壁を勧める）
      if (s.soil < 6 && s.phase === 'prep' && op === 'dig') return [{ op, x: h.x, y: h.y }, ...(this.quarry(s) ? [this.quarry(s)!] : [])];
      return s.soil < 2 && op !== 'dig' && op !== 'spike' ? [this.quarry(s)!].filter(Boolean) : [{ op, x: h.x, y: h.y }];
    }

    if (n === 'moat' || n === 'p02') {
      if (wave) out.push(...buryTasks(n === 'moat' ? 1 : 2));
      // 埋め戻した所を掘り直す
    }
    if (n === 'wall' || n === 'keep' || n === 'p02') {
      out.push(...repairTasks(n === 'wall' ? 0.6 : 0.5));
    }
    // v0.3.0: 油壺を、次の（今の）波の赤い道が堀を渡る所に（方角ごとに1つ、近くに油が無ければ）
    const oilTasks = (rings: number[]) => {
      if (!TUNE.oil) return [] as Task[];
      const oils = s.traps.filter((t) => t.kind === 'oil');
      const res: Task[] = [];
      for (const p of s.paths.filter((_, j) => j % 3 === 1)) {
        const c = p.cells.find(([x, y]) => rings.includes(ringDist(s, x, y)) && at(s, x, y) === T_MOAT && !trapAt(s, x, y));
        if (c && !oils.some((o) => Math.abs(o.x - c[0]) + Math.abs(o.y - c[1]) <= TUNE.oilReach)) res.push({ op: 'oil', x: c[0], y: c[1] });
      }
      return res;
    };
    if (n === 'moat') {
      for (const c of byNear(ring(3))) out.push({ op: 'dig', ...c });
      out.push(...oilTasks([3, 4]));
      for (const c of byNear(ring(4))) out.push({ op: 'dig', ...c });
      return out;
    }
    if (n === 'wall') {
      for (const c of byNear(ring(3))) out.push({ op: 'build', ...c });
      for (const c of byNear(ring(3).filter(([x, y]) => onPath.has(y * s.W + x)))) out.push({ op: 'up', ...c });
      return out;
    }
    if (n === 'keep' || n === 'p02') {
      // 外堀 r=5 が土の取り場。内壁 r=3、道の上から厚く
      for (const c of byNear(ring(3))) out.push({ op: 'build', ...c });
      for (const c of byNear(ring(3).filter(([x, y]) => onPath.has(y * s.W + x)))) out.push({ op: 'up', ...c });
      if (n === 'p02' && s.money >= TUNE.barrelCost) {
        const mid = s.paths.filter((_, j) => j % 3 === 1);
        for (const p of mid) {
          const c = p.cells.find(([x, y]) => ringDist(s, x, y) === 4 && at(s, x, y) === T_GRASS);
          if (c) out.push({ op: 'barrel', x: c[0], y: c[1] });
        }
      }
      if (n === 'p02') out.push(...oilTasks([5]));
      for (const c of byNear(ring(3))) out.push({ op: 'up', ...c });
      for (const c of byNear(ring(5))) out.push({ op: 'dig', ...c });
      return out;
    }
    if (n === 'trap') {
      const cand: { x: number; y: number; k: number }[] = [];
      const cnt = new Map<number, number>();
      for (const p of s.paths) for (const [x, y] of p.cells) if (ringDist(s, x, y) >= 2 && ringDist(s, x, y) <= 4) cnt.set(y * s.W + x, (cnt.get(y * s.W + x) ?? 0) + 1);
      for (const [i, k] of cnt) cand.push({ x: i % s.W, y: (i / s.W) | 0, k });
      cand.sort((a, b) => b.k - a.k || ringDist(s, a.x, a.y) - ringDist(s, b.x, b.y));
      const top = cand[0];
      if (top && s.money >= TUNE.barrelCost + 4) {
        // 合流点の隣に樽
        for (const [, dx, dy] of DIRS) out.push({ op: 'barrel', x: top.x + dx, y: top.y + dy });
      }
      for (const c of cand) out.push({ op: 'spike', x: c.x, y: c.y });
      return out;
    }
    if (n === 'corridor' || n === 'p01') {
      const [gx, gy] = this.gapCell(s);
      // 穴の外側（r=4）の1マス
      const out4 = DIRS.map(([, dx, dy]) => [gx + dx, gy + dy] as [number, number]).find(([x, y]) => ringDist(s, x, y) === 4) ?? [gx, gy - 1];
      if (wave) out.push(...buryTasks(3).filter((t) => (t.x === gx && t.y === gy) || (t.x === out4[0] && t.y === out4[1])));
      out.push(...repairTasks(0.5));
      // 穴に堀
      out.push({ op: 'dig', x: gx, y: gy });
      out.push({ op: 'dig', x: out4[0], y: out4[1] });
      // 樽: 穴の外の横（v0.2.0: 輪より先。1波の群れが穴の前に溜まった所で一掃する）
      const side4 = ring(4)
        .filter(([x, y]) => Math.abs(x - out4[0]) + Math.abs(y - out4[1]) === 1)
        .map(([x, y]) => ({ x, y }));
      if (TUNE.trail && !s.traps.some((t) => t.kind === 'barrel')) {
        // 1波の前: 予想の道の上（r=5）に樽＝固まって来る群れを一掃。2波から: 穴の外の横
        const mid = s.paths.find((_, j) => j % 3 === 1);
        const c5 = s.wave === 0 ? mid?.cells.find(([x, y]) => ringDist(s, x, y) === 5 && at(s, x, y) === T_GRASS) : undefined;
        if (c5) out.push({ op: 'barrel', x: c5[0], y: c5[1] });
        else for (const c of side4.slice(0, 1)) out.push({ op: 'barrel', ...c });
      }
      // 輪（穴以外）を壁に
      for (const c of byNear(ring(3).filter(([x, y]) => !(x === gx && y === gy)))) out.push({ op: 'build', ...c });
      // トゲ（穴の堀）
      out.push({ op: 'spike', x: gx, y: gy });
      out.push({ op: 'spike', x: out4[0], y: out4[1] });
      if (n === 'p01') for (const c of side4) out.push({ op: 'barrel', ...c });
      // 穴の両脇を厚く
      const beside = ring(3).filter(([x, y]) => Math.abs(x - gx) + Math.abs(y - gy) <= 2 && !(x === gx && y === gy));
      if (n === 'p01') for (const c of byNear(beside)) out.push({ op: 'up', ...c });
      if (n === 'corridor') for (const c of side4.slice(0, 1)) out.push({ op: 'barrel', ...c });
      return out;
    }
    return out;
  }
}

// ───────────── 実行 ─────────────

export interface RunResult {
  seed: number;
  strategy: string;
  won: boolean;
  score: number;
  baseHp: number;
  wavesCleared: number;
  kills: number;
  killsBy: { spike: number; barrel: number; bury: number; base: number; oil: number };
  oils: number;
  oilBurns: number;
  climbs: number;
  /** 最後に「次の1つ」が外堀の手順だったか */
  keepMode: boolean;
  breaches: number;
  wallsBuilt: number;
  wallsUp: number;
  repairs: number;
  moatsDug: number;
  buries: number;
  trailWorks: number;
  spikes: number;
  barrels: number;
  falls: number;
  wallsBroken: number;
  wallHits: [number, number];
  detour: number;
  pathChanged: number;
  firstBigKillSec: number;
  bigKills: number;
  ticks: number;
  /** 波ごとの拠点の傷・抜かれた数 */
  waveDmg: number[];
}

export function runOne(seed: number, cfg: BotCfg): RunResult {
  const g = new Game(seed);
  const bot = new Bot(cfg);
  let s = g.getState();
  let guard = 0;
  while (!s.over && guard++ < 20000) {
    g.step(bot.decide(s));
    s = g.getState();
  }
  const m = s.metrics;
  return {
    seed,
    strategy: cfg.name,
    won: s.won,
    score: m.score,
    baseHp: m.baseHp,
    wavesCleared: m.wavesCleared,
    kills: m.kills,
    killsBy: m.killsBy,
    breaches: m.breaches,
    wallsBuilt: m.wallsBuilt,
    wallsUp: m.wallsUp,
    repairs: m.repairs,
    moatsDug: m.moatsDug,
    buries: m.buries,
    trailWorks: m.trailWorks,
    oils: m.oils,
    oilBurns: m.oilBurns,
    climbs: m.climbs,
    keepMode: g.keepMode,
    spikes: m.spikes,
    barrels: m.barrels,
    falls: m.falls,
    wallsBroken: m.wallsBroken,
    wallHits: m.wallHits,
    detour: m.detour,
    pathChanged: m.pathChanged,
    firstBigKillSec: m.firstBigKillTick < 0 ? -1 : m.firstBigKillTick / 10,
    bigKills: m.bigKills,
    ticks: m.ticks,
    waveDmg: s.reports.map((r) => r.baseDmg),
  };
}

function parseSeeds(v: string): number[] {
  const out: number[] = [];
  for (const part of v.split(',')) {
    const [a, b] = part.split('-').map(Number);
    if (b === undefined || Number.isNaN(b)) out.push(a);
    else for (let i = a; i <= b; i++) out.push(i);
  }
  return out;
}

export function summarize(rs: RunResult[]) {
  const n = rs.length;
  const avg = (f: (r: RunResult) => number) => Math.round((rs.reduce((a, r) => a + f(r), 0) / n) * 100) / 100;
  return {
    n,
    winRate: avg((r) => (r.won ? 1 : 0)),
    score: avg((r) => r.score),
    baseHp: avg((r) => r.baseHp),
    wavesCleared: avg((r) => r.wavesCleared),
    kills: avg((r) => r.kills),
    spikeKills: avg((r) => r.killsBy.spike),
    barrelKills: avg((r) => r.killsBy.barrel),
    buryKills: avg((r) => r.killsBy.bury),
    oilKills: avg((r) => r.killsBy.oil),
    oils: avg((r) => r.oils),
    oilBurns: avg((r) => r.oilBurns),
    climbs: avg((r) => r.climbs),
    keepMode: avg((r) => +r.keepMode),
    baseKills: avg((r) => r.killsBy.base),
    breaches: avg((r) => r.breaches),
    wallsBuilt: avg((r) => r.wallsBuilt),
    wallsUp: avg((r) => r.wallsUp),
    repairs: avg((r) => r.repairs),
    moatsDug: avg((r) => r.moatsDug),
    buries: avg((r) => r.buries),
    falls: avg((r) => r.falls),
    wallsBroken: avg((r) => r.wallsBroken),
    detour: avg((r) => r.detour),
    pathChanged: avg((r) => r.pathChanged),
    bigKills: avg((r) => r.bigKills),
    firstBigKillSec: avg((r) => r.firstBigKillSec),
    bigKillIn5min: avg((r) => (r.firstBigKillSec >= 0 && r.firstBigKillSec <= 300 ? 1 : 0)),
    waveDmg: [0, 1, 2, 3].map((w) => avg((r) => r.waveDmg[w] ?? 0)),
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
    else if (k.startsWith('wave.')) {
      const key = k.slice(5) as keyof typeof WAVES;
      (WAVES as Record<string, number[]>)[key] = v.split('/').map(Number);
    } else throw new Error('unknown tune ' + k);
  }
  const seeds = parseSeeds(arg('seeds') ?? '1-20');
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
