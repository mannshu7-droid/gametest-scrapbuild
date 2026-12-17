/**
 * ヘッドレスのボットと集計。`npm run simulate -- --seeds 1-40 --strategies hint,p01 [--tune k=v,...] [--bot k=v,...] [--json out.json]`
 * ブラウザでも同じ Bot を使う（esbuild で __BOTLIB__ にまとめる）。CLI 部分は process がある時だけ動く。
 */
import { Game, TUNE, applyPreset, inHazard, PLAYER } from '../src/core/game';
import { activeDuos, elemLevels, ELEMS, H, SLOTS, W, type Action, type Door, type Elem, type GameState, type Meta, type Offer, type Slot } from '../src/core/types';

export const STRATEGIES = [
  'hint', // おすすめ: 扉を読む（HP で泉・組み合わせを狙う・余裕があれば強い部屋）、予告を見て避ける・ダッシュ
  'p01', // 組み合わせ狙い・強い部屋に入る・泉は瀕死の時だけ
  'p02', // 慎重: 泉を早めに・強い部屋を避ける・早めに避ける
  'nolook', // 扉を見ない（いつも左の扉。3択の読みは hint と同じ）
  'skullonly', // 扉の髑髏（強い部屋）だけ読む。報酬の絵は見ない
  'random', // 扉も3択もでたらめ
  'nodash', // hint からダッシュを抜く（歩いて避ける）
  'noread', // 予告を見ない（避けない）
  'noboon', // 強化の扉を選ばない（泉・鍛錬・欠片だけ）
  'only-thunder',
  'only-fire',
  'only-ice',
  'only-wind',
] as const;
export type Strat = (typeof STRATEGIES)[number];

export interface BotOpts {
  /** 何 tick 前から避け始めるか */
  react: number;
  /** 泉を選ぶ HP の割合 */
  healAt: number;
  /** 強い部屋に入る HP の割合 */
  eliteAt: number;
  /** 投げを使う */
  useCast: number;
  /** 予告に気づくまでの tick（人の反応の遅れ） */
  lag: number;
  /** 予告を見落とす割合（人の見落とし） */
  miss: number;
}

const DEF: Record<string, Partial<BotOpts>> = {
  hint: {},
  p01: { healAt: 0.3, eliteAt: 0.4 },
  p02: { healAt: 0.65, eliteAt: 0.92, react: 6 },
};

const hyp = Math.hypot;
const DIRS: [number, number][] = [];
for (let i = 0; i < 16; i++) DIRS.push([Math.cos((i * Math.PI) / 8), Math.sin((i * Math.PI) / 8)]);

/** 小さな決定論の乱数（ボット用） */
function brng(seed: number) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Bot {
  readonly strat: Strat;
  o: BotOpts;
  private r: () => number;
  private door = -1;
  private room = -1;
  constructor(strat: Strat, seed = 1, over: Partial<BotOpts> = {}) {
    this.strat = strat;
    this.o = { react: 4, healAt: 0.45, eliteAt: 0.7, useCast: 1, lag: 3, miss: 0.15, ...(DEF[strat] ?? {}), ...over };
    this.r = brng(seed + 99);
  }

  private onlyElem(): Elem | null {
    return this.strat.startsWith('only-') ? (this.strat.slice(5) as Elem) : null;
  }

  decide(s: GameState): Action {
    if (s.phase === 'pick') return { type: 'pick', i: this.pick(s) };
    if (s.phase === 'doors') return this.goDoor(s);
    return this.fight(s);
  }

  // ───────── 3択 ─────────
  private pick(s: GameState): number {
    if (this.strat === 'random') return Math.floor(this.r() * s.offers.length);
    const only = this.onlyElem();
    let best = 0;
    let bv = -1e9;
    s.offers.forEach((o, i) => {
      const v = this.offerValue(s, o, only);
      if (v > bv) {
        bv = v;
        best = i;
      }
    });
    return best;
  }
  offerValue(_s: GameState, o: Offer, only: Elem | null): number {
    const w: Record<Slot, number> = { attack: 1.0, cast: 0.55, dash: 0.7, body: 0.8 };
    let v = w[o.slot] * o.lv;
    if (!o.prev) v += 0.3;
    else if (o.prev.elem === o.elem) v += 0.6;
    else v -= o.prev.lv * 0.6;
    if (o.newDuo) v += this.strat === 'p01' ? 1.6 : 1.0;
    if (only && o.prev?.elem === only) v -= 5;
    return v;
  }

  // ───────── 扉 ─────────
  doorValue(s: GameState, d: Door): number {
    const p = s.player;
    const hp = p.hp / p.maxHp;
    const only = this.onlyElem();
    let v = 0;
    if (d.boss) return 0;
    if (d.reward === 'heal') v = (1 - hp) * 100 - (hp > this.o.healAt ? 40 : -20);
    else if (d.reward === 'forge') v = 32;
    else if (d.reward === 'shards') v = 12;
    else if (d.reward === 'boon' && d.elem) {
      if (this.strat === 'noboon') v = -100;
      else if (only) v = d.elem === only ? 90 : -50;
      else {
        v = 40;
        const lv = elemLevels(s.slots);
        const empty = SLOTS.filter((k) => !s.slots[k]).length;
        if (lv[d.elem] > 0) v += 12;
        // この属性を1段足すと新しくそろう組み合わせ
        const plus = { ...s.slots, body: s.slots.body };
        const best = SLOTS.map((k) => {
          const b = plus[k];
          return { ...plus, [k]: { elem: d.elem, lv: b?.elem === d.elem ? b.lv + 1 : 1 } };
        });
        if (best.some((sl) => activeDuos(sl, TUNE.duoNeed).some((q) => !s.duos.includes(q)))) v += this.strat === 'p01' ? 35 : 22;
        // 組み合わせの片方（段が足りない）に近づく
        else if (lv[d.elem] === 1) v += 10;
        v += empty * 4;
      }
    }
    if (d.elite) v += hp >= this.o.eliteAt ? 18 : -45;
    return v;
  }
  private chooseDoor(s: GameState): number {
    if (s.doors.length === 1) return 0;
    if (this.strat === 'nolook') return 0;
    if (this.strat === 'skullonly') {
      // 報酬は見ず、髑髏だけで決める（hint と同じ線）。同じなら左
      const hp = s.player.hp / s.player.maxHp;
      const ok: number[] = s.doors.map((d) => (d.elite ? (hp >= this.o.eliteAt ? 1 : -1) : 0));
      const best = Math.max(...ok);
      return ok.indexOf(best);
    }
    if (this.strat === 'random') return Math.floor(this.r() * s.doors.length);
    let best = 0;
    let bv = -1e9;
    s.doors.forEach((d, i) => {
      const v = this.doorValue(s, d);
      if (v > bv) {
        bv = v;
        best = i;
      }
    });
    return best;
  }
  private goDoor(s: GameState): Action {
    if (this.room !== s.room || this.door < 0 || this.door >= s.doors.length) {
      this.room = s.room;
      this.door = this.chooseDoor(s);
    }
    const d = s.doors[this.door];
    return this.walkTo(s, d.x + 0.5, 0.9, false);
  }

  // ───────── 歩く（BFS） ─────────
  private walkTo(s: GameState, tx: number, ty: number, avoidSpikes: boolean): Action {
    const p = s.player;
    const solid = (x: number, y: number) => (y === 0 && s.doors.some((d) => d.x === x) ? false : x < 1 || y < 1 || x > W - 2 || y > H - 2 || s.tiles[y][x] === 1);
    const bad = (x: number, y: number) => solid(x, y) || (avoidSpikes && s.tiles[y][x] === 2 && spikeDanger(s));
    const gx = Math.floor(tx);
    const gy = Math.floor(ty);
    const sx = Math.floor(p.x);
    const sy = Math.floor(p.y);
    if ((gx === sx && gy === sy) || this.losFree(s, p.x, p.y, tx, ty, avoidSpikes)) {
      const dx = tx - p.x;
      const dy = ty - p.y;
      return hyp(dx, dy) < 0.05 ? { type: 'wait' } : { type: 'move', dx, dy };
    }
    // ゴールからの BFS
    const dist = new Array(W * H).fill(1e9);
    const q = [gy * W + gx];
    dist[gy * W + gx] = 0;
    for (let qi = 0; qi < q.length; qi++) {
      const c = q[qi];
      const cx = c % W;
      const cy = (c - cx) / W;
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          if (!ox && !oy) continue;
          const nx = cx + ox;
          const ny = cy + oy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H || bad(nx, ny)) continue;
          if (ox && oy && (bad(cx + ox, cy) || bad(cx, cy + oy))) continue;
          const v = dist[c] + (ox && oy ? 1.41 : 1);
          if (v < dist[ny * W + nx] - 1e-6) {
            dist[ny * W + nx] = v;
            q.push(ny * W + nx);
          }
        }
    }
    let best = dist[sy * W + sx];
    let bx = gx + 0.5;
    let by = gy + 0.5;
    for (let oy = -1; oy <= 1; oy++)
      for (let ox = -1; ox <= 1; ox++) {
        const nx = sx + ox;
        const ny = sy + oy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        if (ox && oy && (bad(sx + ox, sy) || bad(sx, sy + oy))) continue;
        const v = dist[ny * W + nx];
        if (v < best) {
          best = v;
          bx = nx + 0.5;
          by = ny + 0.5;
        }
      }
    return { type: 'move', dx: bx - p.x, dy: by - p.y };
  }
  private losFree(s: GameState, x0: number, y0: number, x1: number, y1: number, avoidSpikes: boolean): boolean {
    const d = hyp(x1 - x0, y1 - y0);
    const n = Math.ceil(d / 0.2);
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      for (const [ox, oy] of [
        [0.3, 0.3],
        [-0.3, 0.3],
        [0.3, -0.3],
        [-0.3, -0.3],
      ]) {
        const x = Math.floor(x0 + (x1 - x0) * t + ox);
        const y = Math.floor(y0 + (y1 - y0) * t + oy);
        if (y === 0 && s.doors.some((q) => q.x === x)) continue;
        if (x < 1 || y < 1 || x > W - 2 || y > H - 2 || s.tiles[y][x] === 1) return false;
        if (avoidSpikes && s.tiles[y][x] === 2 && spikeDanger(s)) return false;
      }
    }
    return true;
  }

  // ───────── 戦う ─────────
  /** (x,y) に居ると何 tick 後に当たるか（当たらないなら 99） */
  private threat(s: GameState, x: number, y: number, within: number, slack = 0.15): number {
    let t = 99;
    for (const h of s.hazards) {
      if (h.total - h.t < this.o.lag) continue;
      if (hash01(h.id, s.seed) < this.o.miss) continue;
      if (h.fire === 'arrow') {
        if (h.t <= within && inHazard(h, x, y, slack + 0.1)) {
          const along = (x - h.x) * h.ax + (y - h.y) * h.ay;
          t = Math.min(t, h.t + Math.max(0, Math.floor(along / 0.75)));
        }
        continue;
      }
      if (h.fire === 'charge') {
        if (h.t <= within + 2 && inHazard(h, x, y, slack + 0.3)) t = Math.min(t, h.t);
        continue;
      }
      if (h.t <= within && inHazard(h, x, y, slack)) t = Math.min(t, h.t);
    }
    for (const sh of s.shots) {
      if (sh.owner !== 'enemy') continue;
      if (hash01(sh.id, s.seed + 7) < this.o.miss) continue;
      for (let k = 0; k <= within; k++) {
        if (hyp(sh.x + sh.vx * k - x, sh.y + sh.vy * k - y) < 0.6 + slack) {
          t = Math.min(t, k);
          break;
        }
      }
    }
    for (const e of s.enemies) if (e.state === 'charge' && hyp(e.x - x, e.y - y) < 1.8) t = Math.min(t, 0);
    if (s.tiles[Math.floor(y)]?.[Math.floor(x)] === 2 && spikeDanger(s)) t = Math.min(t, 2);
    return t;
  }

  private fight(s: GameState): Action {
    const p = s.player;
    const dodge = this.strat !== 'noread';
    const canDash = this.strat !== 'nodash' && p.charges > 0 && p.dashT <= 0;
    const react = this.o.react;
    if (dodge && p.dashT <= 0) {
      const t = this.threat(s, p.x, p.y, react);
      if (t < 99) {
        // 歩いて t tick で出られる所
        const walk = this.escape(s, PLAYER.speed * Math.max(1, t), react);
        if (walk && (t >= 2 || !canDash)) return { type: 'move', dx: walk[0], dy: walk[1] };
        if (canDash) {
          const dd = this.escape(s, PLAYER.dashDist, react + 2, true);
          if (dd) return { type: 'dash', dx: dd[0], dy: dd[1] };
        }
        if (walk) return { type: 'move', dx: walk[0], dy: walk[1] };
      }
    }
    // 狙う敵（近い・倒しやすい）
    const live = s.enemies.filter((e) => e.state !== 'spawn');
    if (!live.length) {
      // 波の間: 真ん中寄りへ
      if (s.spawnMarks.length) {
        const m = s.spawnMarks[0];
        const d = hyp(m.x - p.x, m.y - p.y);
        if (d > 3) return this.walkTo(s, m.x, m.y, true);
      }
      return { type: 'wait' };
    }
    let tgt = live[0];
    let tv = 1e9;
    for (const e of live) {
      let v = hyp(e.x - p.x, e.y - p.y);
      if (e.kind === 'archer' || e.kind === 'caster') v -= 1.5;
      if (e.frozen > 0) v -= 1;
      if (e.kind === 'boss' && live.length > 1) v += 2;
      if (v < tv) {
        tv = v;
        tgt = e;
      }
    }
    const dx = tgt.x - p.x;
    const dy = tgt.y - p.y;
    const d = hyp(dx, dy);
    const er = tgt.kind === 'boss' ? 0.9 : tgt.kind === 'brute' ? 0.5 : 0.35;
    // 投げ（遠い敵・まとまりへ）
    if (this.o.useCast && p.castCd <= 0 && d < 7 && d > 1.2 && this.losFree(s, p.x, p.y, tgt.x, tgt.y, false) && this.strat !== 'random') {
      return { type: 'cast', dx, dy };
    }
    if (this.strat === 'random' && p.castCd <= 0 && this.r() < 0.05) return { type: 'cast', dx, dy };
    if (d <= PLAYER.reach + er - 0.15) {
      // 振りかぶりの前に入る所が危ないなら少し待つ（p02 は重兵の輪の前で一歩引く）
      return { type: 'attack', dx, dy };
    }
    // 近づく（移動先が危なければ待つ）
    const a = this.walkTo(s, tgt.x, tgt.y, true);
    if (dodge && a.type === 'move') {
      const m = hyp(a.dx, a.dy) || 1;
      const nx = p.x + (a.dx / m) * PLAYER.speed;
      const ny = p.y + (a.dy / m) * PLAYER.speed;
      if (this.threat(s, nx, ny, react + 2) < 99) return { type: 'wait' };
    }
    return a;
  }

  /** 距離 dist 動いた先が安全な向き（敵から離れすぎない・壁にぶつからない） */
  private escape(s: GameState, dist: number, within: number, dash = false): [number, number] | null {
    const p = s.player;
    let best: [number, number] | null = null;
    let bv = -1e9;
    for (const [dx, dy] of DIRS) {
      // 壁で止まる所まで
      let x = p.x;
      let y = p.y;
      const n = Math.ceil(dist / 0.2);
      for (let i = 0; i < n; i++) {
        const nx = x + (dx * dist) / n;
        const ny = y + (dy * dist) / n;
        if (!freeAt(s, nx, y)) break;
        x = nx;
        if (!freeAt(s, x, ny)) break;
        y = ny;
      }
      const moved = hyp(x - p.x, y - p.y);
      if (moved < dist * 0.5) continue;
      const t = this.threat(s, x, y, within + 2, 0.3);
      let v = t < 99 ? -100 + t : 0;
      // 敵の群れから離れる方が良い・近すぎる敵は避ける
      for (const e of s.enemies) {
        const de = hyp(e.x - x, e.y - y);
        if (de < 1.2) v -= 6;
      }
      v += moved * 0.5;
      // 次の敵との距離も少しは大事
      if (!dash) v -= Math.abs(hyp(8 - x, 6 - y) - 2) * 0.2;
      if (v > bv) {
        bv = v;
        best = [dx, dy];
      }
    }
    return bv > -50 ? best : null;
  }
}

function hash01(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h ^= h >>> 13;
  h = Math.imul(h, 0x27d4eb2f);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function spikeDanger(s: GameState): boolean {
  const sp = s.spike;
  return sp.phase >= sp.period - sp.up - sp.warn + 2 || sp.phase < 1;
}
function freeAt(s: GameState, x: number, y: number): boolean {
  const r = 0.32;
  for (const [ox, oy] of [
    [r, r],
    [-r, r],
    [r, -r],
    [-r, -r],
  ]) {
    const tx = Math.floor(x + ox);
    const ty = Math.floor(y + oy);
    if (tx < 1 || ty < 1 || tx > W - 2 || ty > H - 2 || s.tiles[ty][tx] === 1) return false;
  }
  return true;
}

// ───────── 1ラン ─────────

export interface RunResult {
  seed: number;
  strat: string;
  win: boolean;
  cleared: number;
  ticks: number;
  roomTicks: number[];
  roomDmg: number[];
  kills: number;
  dmgTaken: number;
  dmgDealt: number;
  elemDmg: number;
  hitsTaken: number;
  dodges: number;
  dashes: number;
  casts: number;
  boons: number;
  overwrites: number;
  duos: string[];
  firstDuo: number;
  duoProcs: number;
  multiKills: number;
  firstMulti: number;
  elites: number;
  heals: number;
  forges: number;
  shards: number;
  build: string;
  elems: string;
  diedRoom: number;
  hurtBy: Record<string, number>;
  interrupts: number;
  bossHpLeft: number;
  doorLog: string[];
}

export function runOne(seed: number, strat: Strat, over: Partial<BotOpts> = {}, meta?: Meta, maxTicks = 30000): RunResult {
  const g = new Game(seed, meta);
  const bot = new Bot(strat, seed, over);
  let n = 0;
  while (!g.over && n < maxTicks) {
    g.step(bot.decide(g.peek()));
    n++;
  }
  const s = g.peek();
  const m = s.metrics;
  const elems = [...new Set(SLOTS.map((k) => s.slots[k]?.elem).filter(Boolean) as string[])].sort().join('+');
  return {
    seed,
    strat,
    win: m.win,
    cleared: m.cleared,
    ticks: m.ticks,
    roomTicks: m.roomTicks,
    roomDmg: m.roomDmg,
    kills: m.kills,
    dmgTaken: m.dmgTaken,
    dmgDealt: m.dmgDealt,
    elemDmg: m.elemDmg,
    hitsTaken: m.hitsTaken,
    dodges: m.dodges,
    dashes: m.dashes,
    casts: m.casts,
    boons: m.boons,
    overwrites: m.overwrites,
    duos: m.duos,
    firstDuo: m.firstDuo,
    duoProcs: m.duoProcs,
    multiKills: m.multiKills,
    firstMulti: m.firstMulti,
    elites: m.elites,
    heals: m.heals,
    forges: m.forges,
    shards: m.shards || s.shardsRun,
    build: m.build || SLOTS.map((k) => (s.slots[k] ? `${k}:${s.slots[k]!.elem}${s.slots[k]!.lv}` : `${k}:-`)).join(' '),
    elems,
    diedRoom: m.diedRoom,
    hurtBy: m.hurtBy,
    interrupts: m.interrupts,
    bossHpLeft: m.bossHpLeft,
    doorLog: m.doorLog,
  };
}

/** 持ち越し（欠片）でつなぐ連続ラン: 欠片で安い順に 体力→鋭さ→再起 を買う */
export function runSeries(seed: number, strat: Strat, n: number, over: Partial<BotOpts> = {}): RunResult[] {
  const meta: Meta = { vigor: 0, edge: 0, revive: 0 };
  let bank = 0;
  const out: RunResult[] = [];
  for (let i = 0; i < n; i++) {
    const r = runOne(seed * 1000 + i, strat, over, { ...meta });
    out.push(r);
    bank += r.shards;
    for (;;) {
      const costV = 6 + meta.vigor * 4;
      const costE = 8 + meta.edge * 5;
      const costR = meta.revive ? 1e9 : 20;
      const c = Math.min(costV, costE, costR);
      if (bank < c) break;
      bank -= c;
      if (c === costR) meta.revive = 1;
      else if (c === costV) meta.vigor++;
      else meta.edge++;
    }
  }
  return out;
}

// ───────── 集計 ─────────

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const se = (a: number[]) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1) / a.length);
};

export function summarize(rs: RunResult[]) {
  const by = (f: (r: RunResult) => number) => rs.map(f);
  const builds = new Map<string, number>();
  for (const r of rs) builds.set(r.elems, (builds.get(r.elems) ?? 0) + 1);
  const top = [...builds.entries()].sort((a, b) => b[1] - a[1]);
  const roomT = rs.flatMap((r) => r.roomTicks.slice(0, 9)).map((t) => t / 10);
  return {
    n: rs.length,
    win: mean(by((r) => (r.win ? 1 : 0))),
    winSe: se(by((r) => (r.win ? 1 : 0))),
    cleared: mean(by((r) => r.cleared)),
    clearedSe: se(by((r) => r.cleared)),
    minutes: mean(by((r) => r.ticks / 600)),
    roomSec: mean(roomT),
    dmgTaken: mean(by((r) => r.dmgTaken)),
    hits: mean(by((r) => r.hitsTaken)),
    dodges: mean(by((r) => r.dodges)),
    dashes: mean(by((r) => r.dashes)),
    elemShare: mean(by((r) => r.elemDmg / Math.max(1, r.dmgDealt))),
    duoRuns: mean(by((r) => (r.duos.length ? 1 : 0))),
    duoProcs: mean(by((r) => r.duoProcs)),
    firstDuoSec: mean(rs.filter((r) => r.firstDuo >= 0).map((r) => r.firstDuo / 10)),
    multi: mean(by((r) => r.multiKills)),
    firstMultiSec: mean(rs.filter((r) => r.firstMulti >= 0).map((r) => r.firstMulti / 10)),
    overwrites: mean(by((r) => r.overwrites)),
    elites: mean(by((r) => r.elites)),
    heals: mean(by((r) => r.heals)),
    interrupts: mean(by((r) => r.interrupts)),
    builds: builds.size,
    topBuild: top[0] ? `${top[0][0]} ${(top[0][1] / rs.length).toFixed(2)}` : '',
    died: Object.fromEntries([...Array(11).keys()].slice(1).map((k) => [k, rs.filter((r) => r.diedRoom === k).length]).filter((x) => (x[1] as number) > 0)),
    hurtBy: Object.fromEntries(
      [...new Set(rs.flatMap((r) => Object.keys(r.hurtBy)))].map((k) => [k, +mean(rs.map((r) => r.hurtBy[k] ?? 0)).toFixed(1)]),
    ),
  };
}

// ───────── CLI ─────────

function parseRange(v: string): number[] {
  const out: number[] = [];
  for (const part of v.split(',')) {
    const [a, b] = part.split('-').map(Number);
    if (b === undefined || isNaN(b)) out.push(a);
    else for (let i = a; i <= b; i++) out.push(i);
  }
  return out;
}

function main(argv: string[]) {
  const arg = (k: string, d = '') => {
    const i = argv.indexOf('--' + k);
    return i >= 0 ? argv[i + 1] : d;
  };
  applyPreset(arg('preset') || null);
  for (const kv of arg('tune').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    if (!(k in TUNE)) throw new Error('unknown tune ' + k);
    (TUNE as Record<string, number>)[k] = Number(v);
  }
  const bo: Partial<BotOpts> = {};
  for (const kv of arg('bot').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    (bo as Record<string, number>)[k] = Number(v);
  }
  const seeds = parseRange(arg('seeds', '1-20'));
  const strats = (arg('strategies', 'hint,p01,p02,nolook,random,nodash,noread') as string).split(',') as Strat[];
  const series = Number(arg('series', '0'));
  const out: Record<string, unknown> = {};
  const raw: Record<string, RunResult[]> = {};
  const t0 = Date.now();
  for (const st of strats) {
    if (series > 0) {
      const all = seeds.map((sd) => runSeries(sd, st, series, bo));
      const perRun = [...Array(series).keys()].map((i) => summarize(all.map((a) => a[i])));
      out[st] = perRun.map((q, i) => ({ run: i + 1, win: +q.win.toFixed(3), cleared: +q.cleared.toFixed(2) }));
      raw[st] = all.flat();
      continue;
    }
    const rs = seeds.map((sd) => runOne(sd, st, bo));
    raw[st] = rs;
    out[st] = summarize(rs);
  }
  const res = { seeds: `${seeds[0]}-${seeds[seeds.length - 1]}`, tune: arg('tune'), bot: arg('bot'), ms: Date.now() - t0, results: out };
  const j = arg('json');
  if (j) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    import('node:fs').then((fs) => fs.writeFileSync(j, JSON.stringify({ ...res, raw }, null, 0)));
  }
  console.log(JSON.stringify(res, null, 1));
}

declare const process: { argv: string[] } | undefined;
if (typeof process !== 'undefined' && process?.argv && /simulate/.test(process.argv[1] ?? '')) main(process.argv.slice(2));

export { Game, TUNE, applyPreset, ELEMS };
