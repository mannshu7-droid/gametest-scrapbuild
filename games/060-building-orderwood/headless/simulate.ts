/**
 * 060-building-orderwood のヘッドレス検証。ボットが GameState だけを見て遊ぶ（ブラウザの __AIP__ でも同じボットが動く）。
 * 使い方: npx tsx headless/simulate.ts --seeds 1-40 --strategies hint,rush,hoard [--tune k=v,...] [--json out.json]
 */
import { Game, TUNE, COST, PRODUCERS, RECIPE, CHAIN, applyPreset } from '../src/core/game';
import { mulberry32, type Rng } from '../src/core/rng';
import { GOODS, GS, GW, H, HEARTH, W, type Action, type GameState, type Good, type Kind } from '../src/core/types';

export interface Persona {
  name: string;
  /** 提出の決め方: smart（敵意の段を越えないように待つ）・rush（揃ったらすぐ）・hoard（苛立ちが迫るまでためる） */
  deliver: 'smart' | 'rush' | 'hoard' | 'nowait';
  /** 区画の中身を読んで開く */
  read: boolean;
  /** 焚き火の近く・資源の多い所に置く（false＝空き地のどこか） */
  near: boolean;
  /** 篝火を置く（置き始める Lv） */
  fireLv: number;
  /** 区画を開く勢い（同時に何区画まで余分に開くか） */
  expand: number;
  /** 危険な区画（遺跡）を開く */
  danger: boolean;
  /** 何 tick に1回動くか（人の手の速さ） */
  lag: number;
  /** 苛立ちがこの余りを切ったら待たずに出す */
  margin: number;
  random?: boolean;
  /** 置き場所の重み（道のり・新しく引く道・霧から離す・資源） */
  wDist?: number;
  wPlan?: number;
  wFog?: number;
  wRes?: number;
  /** v0.2.0 の置き方（作業＋運搬の速さで選ぶ）。0/undefined で v1 の点数 */
  rate?: number;
  topK?: number;
  avenue?: number;
  wChain?: number;
  legacy?: number;
  /** v0.3.0: 倉庫を置く（0 で置かない）。置く目安＝運搬の短くなるマスの合計 */
  depot?: number;
  depotGain?: number;
}

const base: Persona = { name: 'hint', deliver: 'smart', read: true, near: true, fireLv: 1, expand: 1, danger: false, lag: 4, margin: 2.5, avenue: 1 };
export const PERSONAS: Persona[] = [
  base,
  { ...base, name: 'rush', deliver: 'rush' },
  { ...base, name: 'hoard', deliver: 'hoard' },
  // 敵意を読まない（木の使い道だけ見て、揃ったら出す）＝「待つ」判断の値打ちの対照
  { ...base, name: 'nowait', deliver: 'nowait' },
  { ...base, name: 'noread', read: false },
  { ...base, name: 'far', near: false, avenue: 0 },
  { ...base, name: 'nofire', fireLv: 99 },
  // 待たない・篝火も置かない（待つと篝火のどちらも使わない対照）
  { ...base, name: 'bare', deliver: 'nowait', fireLv: 99 },
  // P01 野望型: 広げたがり・遺跡を開ける・揃ったらすぐ出す・篝火は遅め・手は速い
  { ...base, name: 'p01', deliver: 'rush', expand: 3, danger: true, fireLv: 2, lag: 3 },
  // P02 あき型: 待つ判断をする・苛立ちに早めに折れる・広げすぎない・手はゆっくり
  { ...base, name: 'p02', deliver: 'smart', margin: 4, expand: 0, lag: 6 },
  { ...base, name: 'random', random: true },
];

const idx = (x: number, y: number) => y * W + x;
const inMap = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;
const D4 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** 盤の読み取り（GameState だけで計算する。core と同じ規則） */
function occupied(s: GameState): Int32Array {
  const o = new Int32Array(W * H).fill(-1);
  s.buildings.forEach((b, i) => (o[idx(b.x, b.y)] = i));
  return o;
}
function roadDist(s: GameState, occ: Int32Array): Int16Array {
  const d = new Int16Array(W * H).fill(-1);
  const q = [idx(HEARTH.x, HEARTH.y)];
  d[q[0]] = 0;
  roadBfs(s, occ, d, q);
  // 焚き火とつながった倉庫も運び先（core と同じ規則）
  const adj = (x: number, y: number) => D4.some(([dx, dy]) => inMap(x + dx, y + dy) && d[idx(x + dx, y + dy)] >= 0);
  const dep = s.buildings.filter((b) => b.kind === 'depot' && b.build === 0 && !b.wither && adj(b.x, b.y));
  if (dep.length) {
    d.fill(-1);
    const q2 = [q[0], ...dep.map((b) => idx(b.x, b.y))];
    for (const c of q2) d[c] = 0;
    roadBfs(s, occ, d, q2);
  }
  return d;
}
function roadBfs(s: GameState, occ: Int32Array, d: Int16Array, q: number[]): void {
  for (let i = 0; i < q.length; i++) {
    const c = q[i];
    const cx = c % W;
    const cy = (c / W) | 0;
    for (const [dx, dy] of D4) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!inMap(nx, ny)) continue;
      const n = idx(nx, ny);
      const bi = occ[n];
      if (bi < 0 || s.buildings[bi].kind !== 'road' || d[n] >= 0) continue;
      d[n] = d[c] + 1;
      q.push(n);
    }
  }
}
export function countNear(s: GameState, x: number, y: number, r: number, what: 'tree' | 'bush'): number {
  let n = 0;
  for (let yy = y - r; yy <= y + r; yy++)
    for (let xx = x - r; xx <= x + r; xx++) {
      if (!inMap(xx, yy) || (xx === x && yy === y)) continue;
      const t = s.tiles[idx(xx, yy)];
      if (what === 'tree') n += !t.open ? TUNE.fogTree : t.t === 'tree' ? 1 : 0;
      else if (t.open && t.t === 'bush') n++;
    }
  return n;
}
function fogDist(s: GameState, x: number, y: number): number {
  let bd = 99;
  for (let yy = Math.max(0, y - 4); yy <= Math.min(H - 1, y + 4); yy++)
    for (let xx = Math.max(0, x - 4); xx <= Math.min(W - 1, x + 4); xx++) if (!s.tiles[idx(xx, yy)].open) bd = Math.min(bd, Math.hypot(xx - x, yy - y));
  return bd;
}
function affordable(s: GameState, kind: Kind, extra: Partial<Record<Good, number>> = {}): boolean {
  const c = COST[kind];
  return GOODS.every((g) => (c[g] ?? 0) + (extra[g] ?? 0) <= s.stock[g]);
}
function siteOk(s: GameState, occ: Int32Array, kind: Kind, x: number, y: number): boolean {
  if (!inMap(x, y)) return false;
  const t = s.tiles[idx(x, y)];
  if (!t.open || occ[idx(x, y)] >= 0) return false;
  if (kind === 'pit') return t.t === 'clay';
  if (t.t !== 'ground' && !(t.t === 'tree' && kind !== 'cutter')) return false;
  if (kind === 'cutter') return countNear(s, x, y, 2, 'tree') >= 1;
  if (kind === 'gather') return countNear(s, x, y, 2, 'bush') > 0;
  return true;
}
/** 建物の場所から、つながった道か焚き火まで、道を置くマスの列（置けなければ null） */
function roadPlan(s: GameState, occ: Int32Array, rd: Int16Array, x: number, y: number, block: Set<number>): number[] | null {
  const start = idx(x, y);
  const prev = new Int32Array(W * H).fill(-2);
  prev[start] = -1;
  const q = [start];
  for (let i = 0; i < q.length; i++) {
    const c = q[i];
    const cx = c % W;
    const cy = (c / W) | 0;
    for (const [dx, dy] of D4) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!inMap(nx, ny)) continue;
      const n = idx(nx, ny);
      if (prev[n] !== -2) continue;
      if (rd[n] >= 0) {
        // 着いた: c から start まで戻る
        const out: number[] = [];
        let k = c;
        while (k !== start && k >= 0) {
          out.push(k);
          k = prev[k];
        }
        return out.reverse();
      }
      const t = s.tiles[n];
      if (!t.open || (t.t !== 'ground' && t.t !== 'tree') || occ[n] >= 0 || block.has(n)) continue;
      prev[n] = c;
      q.push(n);
    }
  }
  return null;
}


export class Bot {
  private rng: Rng;
  private roads: number[] = [];
  private reserve = new Set<number>();
  private cool = 0;
  constructor(public p: Persona, seed = 1) {
    this.rng = mulberry32(seed * 31 + 5);
  }

  decide(s: GameState): Action {
    if (this.cool > 0) {
      this.cool--;
      return { type: 'wait' };
    }
    const a = this.p.random ? this.randomAct(s) : this.think(s);
    if (a.type !== 'wait') this.cool = this.p.lag - 1;
    return a;
  }

  private randomAct(s: GameState): Action {
    const r = this.rng;
    const k = r();
    if (k < 0.3) {
      for (const slot of [0, 1]) {
        const o = s.orders[slot];
        if (o && o.need.every((n) => s.stock[n.g] >= n.n)) return { type: 'deliver', slot };
      }
    }
    if (k < 0.45) {
      const seen = s.glades.filter((g) => g.seen && !g.open);
      if (seen.length && s.stock.wood >= s.openCost + 4) {
        const g = seen[Math.floor(r() * seen.length)];
        return { type: 'open', gx: g.gx, gy: g.gy };
      }
    }
    const kinds: Kind[] = ['road', 'road', 'road', 'cutter', 'pit', 'gather', 'saw', 'kiln', 'bake', 'fire'];
    const kind = kinds[Math.floor(r() * kinds.length)];
    const occ = occupied(s);
    for (let t = 0; t < 20; t++) {
      const x = Math.floor(r() * W);
      const y = Math.floor(r() * H);
      if (siteOk(s, occ, kind, x, y) && affordable(s, kind)) return { type: 'build', kind, x, y };
    }
    for (const b of s.buildings) if (b.wither && s.stock.wood >= 3 && s.stock.plank >= 1) return { type: 'repair', x: b.x, y: b.y };
    return { type: 'wait' };
  }

  private shouldDeliver(s: GameState, slot: number): boolean {
    const o = s.orders[slot];
    if (!o || !o.need.every((n) => s.stock[n.g] >= n.n)) return false;
    const p = this.p;
    if (s.rep + o.rep >= s.repWin) return true;
    if (p.deliver === 'rush') return true;
    if (p.deliver === 'hoard') {
      let sum = 0;
      for (const q of s.orders) if (q && q.need.every((n) => s.stock[n.g] >= n.n)) sum += q.rep;
      return s.imp >= s.impMax - p.margin || s.rep + sum >= s.repWin;
    }
    // smart: 苛立ちが迫ったら出す。木を出すと次の建物が建たない時は、建物を先にする
    if (s.imp < s.impMax - p.margin - 2) {
      const w = o.need.find((n) => n.g === 'wood');
      if (w && s.stock.wood - w.n < 8 && this.wanted(s).length) return false;
    }
    if (p.deliver === 'nowait') return true;
    // そうでなければ「出すと影の出る段を越える」時だけ、熱が冷めて越えなくなるまで待つ
    if (s.imp >= s.impMax - p.margin) return true;
    const after = s.host + s.repHeat * o.rep * (s.heatMul ?? 1);
    const lvAfter = Math.floor(after / 100);
    const lvNow = Math.floor(s.host / 100);
    if (lvAfter < s.shadowLv) return true;
    if (lvAfter <= lvNow) return true;
    // 越えるなら、先に篝火で霧の縁を守ってから出す（守れていれば出す）
    // 森の記憶（scar）がある時は、守れていても越えると土台が残るので待つ
    const exposed = this.exposed(s);
    if (!exposed.length && !(TUNE.scar > 0 && !this.p.legacy)) return true;
    // 待って越えずに済むか: 熱が冷めて after が段の下に入るか（土台は上がり続ける）
    const over = after - lvAfter * 100 + 1;
    if (s.heat < over + 8) return true;
    return false;
  }

  private think(s: GameState): Action {
    const p = this.p;
    const occ = occupied(s);
    const rd = roadDist(s, occ);
    // 1. 注文を出す
    for (const slot of [0, 1]) if (this.shouldDeliver(s, slot)) return { type: 'deliver', slot };
    // 2. 予定の道
    while (this.roads.length) {
      const c = this.roads[0];
      if (occ[c] >= 0 || !s.tiles[c].open || (s.tiles[c].t !== 'ground' && s.tiles[c].t !== 'tree')) {
        this.roads.shift();
        this.reserve.delete(c);
        continue;
      }
      if (s.stock.wood < 1) return { type: 'wait' };
      this.roads.shift();
      this.reserve.delete(c);
      return { type: 'build', kind: 'road', x: c % W, y: (c / W) | 0 };
    }
    // 3. 直す
    for (const b of s.buildings) if (b.wither && s.stock.wood >= 2 && b.kind !== 'fire') return { type: 'repair', x: b.x, y: b.y };
    // 3b. 余っている物を作る建物を止め、足りない物の建物を動かす（作業者を回す）
    const pz = this.pauses(s);
    if (pz) return pz;
    // 4. 篝火
    const fireAct = this.fire(s, occ, rd);
    if (fireAct) return fireAct;
    // 4b. 倉庫（遠くの小屋の運搬を短くする）
    const dep = this.depotAct(s, occ, rd);
    if (dep) return dep;
    // 5. 建てる
    const producers = s.buildings.filter((b) => PRODUCERS.includes(b.kind) && !b.paused).length;
    let blocked = false;
    const wants = this.wanted(s);
    if (producers < s.folk) {
      for (const want of wants) {
        if (!affordable(s, want, { wood: 2 })) break;
        const site = this.site(s, occ, rd, want);
        if (site === 'poor') break;
        if (site) return site;
        // 置き場所がない → その資源のある区画を開く（見えていなければ次の物へ）
        const op = this.openFor(s, want);
        if (op) return op;
        blocked = true;
      }
    }
    // 6. 広げる
    const opened = s.glades.filter((g) => g.open).length;
    const goal = 2 + p.expand + Math.floor(s.tick / 1800);
    if (((opened < goal && (!wants.length || producers >= s.folk)) || blocked) && s.stock.wood >= s.openCost + 6) {
      const op = this.openFor(s, null);
      if (op) return op;
    }
    return { type: 'wait' };
  }

  /** 注文（今の2つと次）に要る量。中間の材料も足す */
  demand(s: GameState): Record<Good, number> {
    const d: Record<Good, number> = { wood: 0, clay: 0, berry: 0, plank: 0, brick: 0, pie: 0 };
    for (const o of [...s.orders, s.next]) if (o) for (const n of o.need) d[n.g] += n.n;
    d.plank += 4;
    const lack = (g: Good) => Math.max(0, d[g] - s.stock[g]);
    d.clay += lack('brick');
    d.wood += lack('brick') + 2 * lack('plank') + 8;
    d.berry += 2 * lack('pie');
    return d;
  }

  private pauses(s: GameState): Action | null {
    const d = this.demand(s);
    for (const b of s.buildings) {
      const rc = RECIPE[b.kind];
      if (!rc || b.build > 0 || b.wither) continue;
      const sur = s.stock[rc.out] - d[rc.out];
      const buf = b.kind === 'cutter' ? 30 : 3;
      if (!b.paused && sur >= buf + 2) return { type: 'pause', x: b.x, y: b.y };
      if (b.paused && sur < buf) return { type: 'pause', x: b.x, y: b.y };
    }
    return null;
  }

  /** 次に建てたい物（今の注文と次の注文から） */
  private wanted(s: GameState): Kind[] {
    const have: Record<string, number> = {};
    for (const b of s.buildings) have[b.kind] = (have[b.kind] ?? 0) + 1;
    const goods = new Set<Good>();
    for (const o of [...s.orders, s.next]) if (o) for (const n of o.need) goods.add(n.g);
    const list: Kind[] = ['cutter', 'cutter'];
    if (goods.has('berry') || goods.has('pie')) list.push('gather');
    list.push('saw', 'cutter');
    if (goods.has('clay') || goods.has('brick')) list.push('pit');
    if (goods.has('brick')) list.push('kiln');
    if (goods.has('pie')) list.push('gather', 'bake');
    list.push('cutter');
    if (goods.has('plank') || goods.has('brick')) list.push('saw', 'cutter');
    if (goods.has('brick')) list.push('pit');
    list.push('cutter');
    const cnt: Record<string, number> = {};
    const out: Kind[] = [];
    for (const k of list) {
      cnt[k] = (cnt[k] ?? 0) + 1;
      if ((have[k] ?? 0) < cnt[k]) out.push(k);
    }
    return out;
  }

  private site(s: GameState, occ: Int32Array, rd: Int16Array, kind: Kind): Action | null | 'poor' {
    const cands: { x: number; y: number; score: number; plan: number[] }[] = [];
    let poor = false;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (!siteOk(s, occ, kind, x, y) || this.reserve.has(idx(x, y))) continue;
        // 焚き火の四方は道のために空けておく
        if (Math.abs(x - HEARTH.x) + Math.abs(y - HEARTH.y) === 1) continue;
        // v0.2.0: 焚き火から十字の大通り（同じ列・行）は道のために空けておく（近くに詰めて自分で道をふさがない）
        if (this.p.avenue && (x === HEARTH.x || y === HEARTH.y)) continue;
        const plan = roadPlan(s, occ, rd, x, y, this.reserve);
        if (!plan) continue;
        if (plan.length + (COST[kind].wood ?? 0) > s.stock.wood) {
          poor = true;
          continue;
        }
        // 道のり（焚き火までの道のマス）
        let link = 99;
        const last = plan.length ? plan[plan.length - 1] : idx(x, y);
        const lx = last % W;
        const ly = (last / W) | 0;
        for (const [dx, dy] of D4) if (inMap(lx + dx, ly + dy) && rd[idx(lx + dx, ly + dy)] >= 0) link = Math.min(link, rd[idx(lx + dx, ly + dy)]);
        const dist = plan.length + link + 1;
        const p = this.p;
        // 鎖の相手が隣にある（または相手の置き場所を隣に残せる）
        let chainSc = 0;
        if (TUNE.chain > 0 && CHAIN[kind]) {
          const want = CHAIN[kind]!;
          if (s.buildings.some((q) => want.includes(q.kind) && Math.abs(q.x - x) <= 1 && Math.abs(q.y - y) <= 1)) chainSc = 1;
        }
        if (p.rate) {
          // v0.2.0 の置き方: 1回の作業＋往復の運搬の秒から「1分あたりの数」を見積もり、道の値段と霧の近さを引く
          let per = RECIPE[kind]?.t ?? 60;
          if (kind === 'cutter') per = 480 / (3 + Math.min(12, countNear(s, x, y, 2, 'tree')));
          if (kind === 'gather') per = 320 / (1 + 2 * Math.min(5, countNear(s, x, y, 2, 'bush')));
          const cyc = per + 2 * Math.max(1, dist - 1) * TUNE.carry;
          let score = (600 / cyc) * (p.rate ?? 1) * (1 + (p.wChain ?? 1) * TUNE.chain * chainSc) - plan.length * 0.6;
          score -= Math.max(0, 2.5 - fogDist(s, x, y)) * (p.wFog ?? 1);
          cands.push({ x, y, score, plan });
          continue;
        }
        let score = -dist * (p.wDist ?? 1) - plan.length * (p.wPlan ?? 1.5) - (s.tiles[idx(x, y)].t === 'tree' ? 1.5 : 0);
        if (kind === 'cutter') score += Math.min(12, countNear(s, x, y, 2, 'tree')) * 1.2 * (p.wRes ?? 1);
        if (kind === 'gather') score += Math.min(5, countNear(s, x, y, 2, 'bush')) * 3 * (p.wRes ?? 1);
        // 霧から離す（影の的になりにくい）。木こりは霧の縁が得なので弱く
        score += Math.min(3, fogDist(s, x, y)) * (kind === 'cutter' ? 0.3 : 0.8) * (p.wFog ?? 1);
        score += chainSc * TUNE.chain * 8 * (p.wChain ?? 1);
        cands.push({ x, y, score, plan });
      }
    if (!cands.length) return poor ? 'poor' : null;
    let pick = cands[0];
    // v0.2.0: v1 はここの else が for の中の if に付いていて、近くに置く型が「良い所 or 乱数」になっていた（far は盤の左上から順）
    if (this.p.legacy) {
      // v1 のボットの選び方をそのまま（--preset v1 で v1 の数字を再現する用）
      if (this.p.near) for (const c of cands) if (c.score > pick.score) pick = c;
      else pick = cands[Math.floor(this.rng() * cands.length)];
    } else if (this.p.near && this.p.topK) {
      const top = cands.slice().sort((a, b) => b.score - a.score).slice(0, this.p.topK);
      pick = top[Math.floor(this.rng() * top.length)];
    } else if (this.p.near) {
      for (const c of cands) if (c.score > pick.score) pick = c;
    } else pick = cands[Math.floor(this.rng() * cands.length)];
    this.roads = pick.plan.slice();
    for (const c of this.roads) this.reserve.add(c);
    return { type: 'build', kind, x: pick.x, y: pick.y };
  }

  /** 倉庫: 置くと小屋の運搬が合わせて depotGain マス以上短くなる所に置く（近くに置く型だけ） */
  private depotAct(s: GameState, occ: Int32Array, rd: Int16Array): Action | null {
    const p = this.p;
    if (!TUNE.depot || p.depot === 0 || !p.near || p.random) return null;
    if (s.buildings.filter((b) => b.kind === 'depot').length >= 3 || !affordable(s, 'depot', { wood: 4 })) return null;
    const prods = s.buildings.filter((b) => PRODUCERS.includes(b.kind) && !b.paused);
    if (prods.length < 3) return null;
    const linkOf = (dd: Int16Array, x: number, y: number) => {
      let best = 999;
      for (const [dx, dy] of D4) if (inMap(x + dx, y + dy) && dd[idx(x + dx, y + dy)] >= 0) best = Math.min(best, dd[idx(x + dx, y + dy)] + 1);
      return best;
    };
    const cur = prods.map((b) => linkOf(rd, b.x, b.y));
    let best: { x: number; y: number; plan: number[]; g: number } | null = null;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (!siteOk(s, occ, 'depot', x, y) || this.reserve.has(idx(x, y)) || Math.abs(x - HEARTH.x) + Math.abs(y - HEARTH.y) <= 2) continue;
        const plan = roadPlan(s, occ, rd, x, y, this.reserve);
        if (!plan || plan.length > 2) continue;
        // 倉庫を置いた後の距離（道と予定の道の上を、焚き火と倉庫から測る）
        const d = new Int16Array(W * H).fill(-1);
        const o2 = occ.slice();
        const st = { ...s, buildings: [...s.buildings, ...plan.map((c) => ({ kind: 'road', x: c % W, y: (c / W) | 0 }) as GameState['buildings'][number])] };
        plan.forEach((c, i) => (o2[c] = s.buildings.length + i));
        const q = [idx(HEARTH.x, HEARTH.y), idx(x, y)];
        for (const b of s.buildings) if (b.kind === 'depot' && rd[idx(b.x, b.y)] === 0) q.push(idx(b.x, b.y));
        for (const c of q) d[c] = 0;
        roadBfs(st, o2, d, q);
        let g = 0;
        prods.forEach((b, i) => (g += Math.max(0, cur[i] - linkOf(d, b.x, b.y))));
        g -= plan.length;
        if (!best || g > best.g) best = { x, y, plan, g };
      }
    if (!best || best.g < (p.depotGain ?? 4)) return null;
    this.roads = best.plan.slice();
    for (const c of this.roads) this.reserve.add(c);
    return { type: 'build', kind: 'depot', x: best.x, y: best.y };
  }

  /** 区画を開く。need: その建物の置き場所（粘土・藪・空き地）が欲しい */
  private lastOpen = -9999;
  private openFor(s: GameState, need: Kind | null): Action | null {
    if (s.stock.wood < s.openCost || s.tick - this.lastOpen < 300) return null;
    const seen = s.glades.filter((g) => g.seen && !g.open);
    if (!seen.length) return null;
    if (!this.p.read) {
      const g = seen[Math.floor(this.rng() * seen.length)];
      this.lastOpen = s.tick;
      return { type: 'open', gx: g.gx, gy: g.gy };
    }
    let best = null;
    let bs = -1e9;
    for (const g of seen) {
      let sc = 0;
      if (need === 'pit') sc += g.clay * 4;
      else if (need === 'gather') sc += g.bush * 3;
      else if (need === 'cutter') sc += g.trees;
      else sc += g.clay * 1.5 + g.bush * 1.2 + (9 - g.trees - g.clay - g.bush) * 0.5;
      if (g.danger) sc += this.p.danger && s.level < 2 ? 3 : -20;
      // 焚き火に近い区画
      sc -= Math.abs(g.gx - 2) + Math.abs(g.gy - 2);
      if (sc > bs) {
        bs = sc;
        best = g;
      }
    }
    if (!best) return null;
    if (need && bs < 1) {
      void 0;
      // 欲しい資源が見えている区画にない: 2つ以上足りない時だけ、まだ見えていない先へ広げる（一番広く見える区画）
      return null;
    }
    this.lastOpen = s.tick;
    return { type: 'open', gx: best.gx, gy: best.gy };
  }

  /** 篝火に守られていない、霧の近くの建物 */
  exposed(s: GameState): GameState['buildings'] {
    const fires = s.buildings.filter((b) => b.kind === 'fire');
    return s.buildings.filter(
      (b) => b.kind !== 'road' && b.kind !== 'hearth' && b.kind !== 'fire' && !fires.some((f) => Math.hypot(f.x - b.x, f.y - b.y) <= s.fireR - 0.5) && fogDist(s, b.x, b.y) <= 3,
    );
  }

  private fire(s: GameState, occ: Int32Array, rd: Int16Array): Action | null {
    const p = this.p;
    const lvHere = Math.floor(s.host / 100);
    // 出すと段を越える注文が揃っている時（smart）も先に置く
    const soon = p.deliver === 'smart' && p.fireLv < 9 && s.orders.some((o) => o && o.need.every((n) => s.stock[n.g] >= n.n) && Math.floor((s.host + s.repHeat * o.rep * (s.heatMul ?? 1)) / 100) >= s.shadowLv);
    if ((!soon && (lvHere < p.fireLv || s.host < (s.shadowLv - 0.5) * 100)) || !affordable(s, 'fire', { wood: 2 })) return null;
    const fires = s.buildings.filter((b) => b.kind === 'fire');
    if (fires.length >= 4) return null;
    const exposed = this.exposed(s);
    if (!exposed.length) return null;
    let best: { x: number; y: number; plan: number[]; sc: number } | null = null;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (!siteOk(s, occ, 'fire', x, y) || this.reserve.has(idx(x, y)) || Math.abs(x - HEARTH.x) + Math.abs(y - HEARTH.y) === 1) continue;
        const cov = exposed.filter((b) => Math.hypot(b.x - x, b.y - y) <= s.fireR - 0.5).length;
        if (!cov) continue;
        const plan = roadPlan(s, occ, rd, x, y, this.reserve);
        if (!plan || plan.length > 4) continue;
        const sc = cov * 3 - plan.length - Math.max(0, 3 - fogDist(s, x, y)) * 0.5;
        if (!best || sc > best.sc) best = { x, y, plan, sc };
      }
    if (!best) return null;
    this.roads = best.plan.slice();
    for (const c of this.roads) this.reserve.add(c);
    return { type: 'build', kind: 'fire', x: best.x, y: best.y };
  }
}

// ─────────── 実行 ───────────

/** 揃っているのに届けずに待った tick（ボットの「待つ」の量） */
export let lastReadyWait = 0;
export function runOne(p: Persona, seed: number, maxTicks = 20000): GameState {
  const g = new Game(seed);
  const bot = new Bot(p, seed);
  lastReadyWait = 0;
  while (!g.over && g.peek().tick < maxTicks) {
    const s = g.peek();
    const a = bot.decide(s);
    if (a.type !== 'deliver' && s.orders.some((o) => o && o.need.every((n) => s.stock[n.g] >= n.n))) lastReadyWait++;
    g.step(a);
  }
  return g.getState();
}

function parseRange(v: string): number[] {
  const out: number[] = [];
  for (const part of v.split(',')) {
    const [a, b] = part.split('-').map(Number);
    for (let i = a; i <= (b ?? a); i++) out.push(i);
  }
  return out;
}

function main(): void {
  const args = process.argv.slice(2);
  const get = (k: string, d: string) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : d;
  };
  const seeds = parseRange(get('--seeds', '1-40'));
  const names = get('--strategies', PERSONAS.map((p) => p.name).join(',')).split(',');
  applyPreset(get('--preset', '') || null);
  for (const kv of get('--tune', '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    if (!(k in TUNE)) throw new Error(`unknown tune ${k}`);
    (TUNE as Record<string, number>)[k] = Number(v);
  }
  const botKv = get('--bot', '')
    .split(',')
    .filter(Boolean)
    .map((kv) => kv.split('='));
  const jsonOut = get('--json', '');
  const result: Record<string, unknown> = {};
  const raw: Record<string, unknown[]> = {};
  for (const name of names) {
    const p0 = PERSONAS.find((q) => q.name === name);
    if (!p0) throw new Error(`unknown strategy ${name}`);
    const p: Persona = { ...p0 };
    for (const [k, v] of botKv) (p as unknown as Record<string, unknown>)[k] = isNaN(Number(v)) ? (v === 'true' ? true : v === 'false' ? false : v) : Number(v);
    const rows = seeds.map((sd) => {
      const s = runOne(p, sd);
      const m = s.metrics;
      return {
        seed: sd,
        score: m.score,
        win: m.win ? 1 : 0,
        rep: m.rep,
        winSec: m.winTick / 10,
        sec: s.tick / 10,
        delivered: m.delivered,
        holdSec: m.delivered ? m.holdTicks / m.delivered / 10 : 0,
        maxLevel: m.maxLevel,
        lv2Sec: m.lv2Ticks / 10,
        firstLv2: m.firstLv2 / 10,
        shadows: m.shadows,
        withered: m.withered,
        dispelled: m.dispelled,
        glades: m.glades,
        danger: m.dangerGlades,
        buildings: m.buildings,
        roads: m.roads,
        meanDist: m.meanDist,
        pushUps: m.pushUps,
        maxImp: m.maxImp,
        waitSec: lastReadyWait / 10,
        depots: s.buildings.filter((b) => b.kind === 'depot').length,
      };
    });
    raw[name] = rows;
    const mean = (k: string) => rows.reduce((a, r) => a + (r as Record<string, number>)[k], 0) / rows.length;
    const se = (k: string) => {
      const m = mean(k);
      return Math.sqrt(rows.reduce((a, r) => a + ((r as Record<string, number>)[k] - m) ** 2, 0) / Math.max(1, rows.length - 1) / rows.length);
    };
    const wins = rows.filter((r) => r.win);
    const agg = {
      n: rows.length,
      score: +mean('score').toFixed(2),
      scoreSe: +se('score').toFixed(2),
      win: +mean('win').toFixed(3),
      rep: +mean('rep').toFixed(2),
      winSec: wins.length ? +(wins.reduce((a, r) => a + r.winSec, 0) / wins.length).toFixed(0) : -1,
      sec: +mean('sec').toFixed(0),
      delivered: +mean('delivered').toFixed(2),
      holdSec: +mean('holdSec').toFixed(1),
      maxLevel: +mean('maxLevel').toFixed(2),
      lv2Sec: +mean('lv2Sec').toFixed(0),
      firstLv2: +(rows.filter((r) => r.firstLv2 > 0).reduce((a, r) => a + r.firstLv2, 0) / Math.max(1, rows.filter((r) => r.firstLv2 > 0).length)).toFixed(0),
      shadows: +mean('shadows').toFixed(2),
      withered: +mean('withered').toFixed(2),
      dispelled: +mean('dispelled').toFixed(2),
      glades: +mean('glades').toFixed(2),
      danger: +mean('danger').toFixed(2),
      buildings: +mean('buildings').toFixed(1),
      roads: +mean('roads').toFixed(1),
      meanDist: +mean('meanDist').toFixed(2),
      pushUps: +mean('pushUps').toFixed(2),
      waitSec: +mean('waitSec').toFixed(1),
      maxImp: +mean('maxImp').toFixed(2),
    };
    result[name] = agg;
    console.log(JSON.stringify({ strategy: name, ...agg }));
  }
  if (jsonOut) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    import('node:fs').then((fs) => fs.writeFileSync(jsonOut, JSON.stringify({ tune: TUNE, result, raw }, null, 1)));
  }
}

if (typeof process !== 'undefined' && process.argv?.[1]?.includes('simulate')) main();

export { GS, GW };
