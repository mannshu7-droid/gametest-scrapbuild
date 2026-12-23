/**
 * ヘッドレスのボットと集計。
 * v0.3.0 の既定のボットは網を早瀬に置く（netPlace 3・netShadow 1）・空腹 82 で呼ぶ。`--preset v02`（v01）は規則もボットの既定も前の版に戻す
 * `npm run simulate -- --seeds 241-400 --strategies hint,grow [--tune k=v,...] [--bot k=v,...] [--vs k=v,...] [--preset v01]`（結果は標準出力の JSON）
 * --vs: 同じシード・同じボットで tune を変えた環境（例 provoke=0）と対にした差を出す。
 * ブラウザでも同じ Bot を使う（esbuild で __BOTLIB__ にまとめる）。CLI 部分は process がある時だけ動く。
 */
import { Game, PRESET_V01, PRESET_V02, TUNE, applyPreset, type Tune } from '../src/core/game';
import type { Action, Debris, GameState, Tile } from '../src/core/types';
import { mulberry32 } from '../src/core/rng';

export const STRATEGIES = [
  'hint', // おすすめ: 要る物を引く・縁の伸びを見て広げる・網は風上の内側に 3 つ・うろついたら縁で呼ぶ・静けさに直す
  'p01', // 効率: どんどん広げる（縁はあまり見ない）・網 4・すぐ呼ぶ・直すのは静けさだけ
  'p02', // 慎重: 縁を短く・木を 5 残す・網 2・横と下の縁を厚く・傷はすぐ直す
  'grow', // 広げる一択: 縁を見ず、木があれば必ず継ぎ足す
  'small', // 広げない一択: 6 マスで止める
  'nonet', // 網を置かない
  'nowall', // 厚い縁を作らない（縁の上限は hint と同じ）
  'netall', // 網を置けるだけ置く
  'anypick', // 要る物を見ない（一番近い物を引く）
  'noprovoke', // 呼ばない（サメが選ぶのを待つ）
  'nofight', // 突かない（サメを放っておく）
  'norepair', // 直さない
  'random',
] as const;
export type Strat = (typeof STRATEGIES)[number];

export interface BotOpts {
  /** これ以上は広げない */
  maxTiles: number;
  /** 継ぎ足した後の縁（水に面した辺）がこれを超えるなら継ぎ足さない（縁が伸びない継ぎ足しは別） */
  edgeMax: number;
  /** 継ぎ足す場所を選ぶ時の、縁が伸びる分の重み（0 で見ない） */
  perimW: number;
  /** 継ぎ足しても残す木 */
  woodReserve: number;
  netMax: number;
  wallMax: number;
  /** うろついたら縁に立って呼ぶ（1）・呼ばない（0） */
  provoke: number;
  /** 呼ぶ空腹（stalk の後、これ以上で呼ぶ） */
  provokeAt: number;
  fight: number;
  /** 0 直さない 1 いつでも 2 静けさだけ */
  repair: number;
  /** 要る物を見て引く（1）・一番近い物（0） */
  need: number;
  /** 網の置き場所: 1 風上の内側（両隣に足場）で帯の近く／0 一番近い風上の縁／2 翼（帯から遠い列、網どうしを離す）／3 早瀬（帯の真ん中の列、網どうしを離す） */
  netPlace: number;
  /** 赤い線の間に的を直して備える */
  prep: number;
  /** 呼ぶ前に傷んだ縁を直す（血の匂いで逸れないように）: 1 する・0 しない */
  bloodFix: number;
  /** 網の風上に足場を置かない（1）・気にしない（0） */
  netShadow: number;
  /** 早瀬の列へ筏を伸ばす重み（netPlace 3 の時） */
  rapidW: number;
  miss: number;
}

const BASE: BotOpts = { maxTiles: 999, edgeMax: 40, perimW: 1, woodReserve: 3, netMax: 3, wallMax: 99, provoke: 1, provokeAt: 82, fight: 1, repair: 1, need: 1, prep: 1, bloodFix: 1, netPlace: 3, netShadow: 1, rapidW: 1, miss: 0.08 };
const DEF: Record<Strat, Partial<BotOpts>> = {
  hint: {},
  p01: { edgeMax: 60, wallMax: 0, perimW: 0.3, woodReserve: 1, netMax: 4, provokeAt: 72, repair: 2 },
  p02: { edgeMax: 26, perimW: 1.6, woodReserve: 5, netMax: 2, provokeAt: 75 },
  grow: { perimW: 0, woodReserve: 0, edgeMax: 999, wallMax: 0 },
  small: { maxTiles: 6, wallMax: 0 },
  nonet: { netMax: 0 },
  nowall: { wallMax: 0 },
  netall: { netMax: 99 },
  anypick: { need: 0 },
  noprovoke: { provoke: 0 },
  nofight: { fight: 0, provoke: 0 },
  norepair: { repair: 0 },
  random: {},
};
/** 前の版のボットの既定（`--preset v02`・`v01` の時、型ごとの既定より前に入れる） */
export const BOT_PRESET: Record<string, Partial<BotOpts>> = {
  v02: { netPlace: 2, netShadow: 0, provokeAt: 90 },
  v01: { netPlace: 1, netShadow: 0, provokeAt: 82 },
};
export function botOpts(st: Strat, over: Partial<BotOpts> = {}, preset?: string): BotOpts {
  return { ...BASE, ...(preset ? BOT_PRESET[preset] ?? {} : {}), ...DEF[st], ...over };
}

const DIRS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

export class Bot {
  o: BotOpts;
  private rng: () => number;
  constructor(public strat: Strat, seed: number, over: Partial<BotOpts> = {}, preset?: string) {
    this.o = botOpts(strat, over, preset);
    this.rng = mulberry32(seed * 31 + 7);
  }

  private grid(s: GameState): (Tile | null)[] {
    const g: (Tile | null)[] = new Array(s.w * s.h).fill(null);
    for (const t of s.tiles) g[t.y * s.w + t.x] = t;
    return g;
  }

  /** 筏の上の BFS。goal を満たす一番近いマスへの最初の 1 歩（着いていれば null・行けなければ undefined） */
  private path(s: GameState, g: (Tile | null)[], goal: (x: number, y: number) => boolean): { dx: number; dy: number } | null | undefined {
    const p = s.player;
    if (goal(p.x, p.y)) return null;
    const W = s.w;
    const prev = new Int32Array(s.w * s.h).fill(-2);
    const q = [p.y * W + p.x];
    prev[q[0]] = -1;
    for (let i = 0; i < q.length; i++) {
      const c = q[i];
      const x = c % W;
      const y = (c - x) / W;
      if (goal(x, y)) {
        let k = c;
        while (prev[k] !== q[0] && prev[k] >= 0) k = prev[k];
        const kx = k % W;
        return { dx: kx - p.x, dy: (k - kx) / W - p.y };
      }
      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= s.h) continue;
        const n = ny * W + nx;
        if (prev[n] !== -2 || !g[n]) continue;
        prev[n] = c;
        q.push(n);
      }
    }
    return undefined;
  }

  private water(s: GameState, g: (Tile | null)[], x: number, y: number): boolean {
    return x < 0 || y < 0 || x >= s.w || y >= s.h || !g[y * s.w + x];
  }
  private sides(s: GameState, g: (Tile | null)[], t: { x: number; y: number }): number {
    let n = 0;
    for (const [dx, dy] of DIRS) if (this.water(s, g, t.x + dx, t.y + dy)) n++;
    return n;
  }

  /** 列ごとの一番上の足場（漂流物が当たる所） */
  private tops(s: GameState): Map<number, Tile> {
    const m = new Map<number, Tile>();
    for (const t of s.tiles) {
      const c = m.get(t.x);
      if (!c || t.y < c.y) m.set(t.x, t);
    }
    return m;
  }

  private goTo(s: GameState, g: (Tile | null)[], goal: (x: number, y: number) => boolean, then: Action): Action | null {
    const st = this.path(s, g, goal);
    if (st === undefined) return null;
    if (st === null) return then;
    return { type: 'move', dx: st.dx, dy: st.dy };
  }

  /** スマホ確認ページ（tools/mobile-html.mjs）は decide を呼ぶ。中身は act と同じ */
  decide(s: GameState): Action {
    return this.act(s);
  }

  act(s: GameState): Action {
    const o = this.o;
    const p = s.player;
    if (p.swim > 0 || p.busy > 0) return { type: 'wait' };
    if (this.rng() < o.miss) return { type: 'wait' };
    if (this.strat === 'random') return this.randomAct(s);
    const g = this.grid(s);
    const sh = s.shark;
    const T = TUNE;

    // 1. 噛みに来る・噛んでいる
    if ((sh.phase === 'warn' || sh.phase === 'bite') && sh.tx >= 0 && o.fight) {
      const tgt = g[sh.ty * s.w + sh.tx];
      const onIt = p.x === sh.tx && p.y === sh.ty;
      const ok = (x: number, y: number) => Math.max(Math.abs(x - sh.tx), Math.abs(y - sh.ty)) <= 1 && !(x === sh.tx && y === sh.ty && (tgt?.hp ?? 0) <= 1);
      if (ok(p.x, p.y) && !(onIt && tgt && tgt.hp <= 1)) {
        if (sh.phase === 'bite') return { type: 'strike' };
        if (o.prep && tgt && tgt.hp < tgt.maxHp && s.wood >= 1) return { type: 'repair', x: tgt.x, y: tgt.y };
        return { type: 'wait' };
      }
      const a = this.goTo(s, g, ok, { type: 'wait' });
      if (a) return a;
    }
    // 2. うろついている: 縁で呼ぶ
    if (sh.phase === 'stalk' && o.provoke && o.fight && T.provoke && sh.hunger >= o.provokeAt) {
      if (o.bloodFix && T.bloodP > 0 && s.wood >= 1) {
        const hurt = s.tiles.filter((t) => t.hp < t.maxHp && this.sides(s, g, t) > 0);
        if (hurt.length) {
          hurt.sort((a, b) => Math.abs(a.x - p.x) + Math.abs(a.y - p.y) - (Math.abs(b.x - p.x) + Math.abs(b.y - p.y)));
          const t = hurt[0];
          const a = this.goTo(s, g, (x, y) => Math.max(Math.abs(x - t.x), Math.abs(y - t.y)) <= 1, { type: 'repair', x: t.x, y: t.y });
          if (a) return a;
        }
      }
      const good = (x: number, y: number) => {
        const t = g[y * s.w + x];
        return !!t && t.kind === 'floor' && t.hp >= 2 && this.sides(s, g, t) > 0;
      };
      const a = this.goTo(s, g, good, { type: 'strike' });
      if (a) return a;
      const any = this.goTo(s, g, (x, y) => this.sides(s, g, { x, y }) > 0, { type: 'strike' });
      if (any) return any;
    }
    // 引いている間は待つ
    if (p.hook >= 0 && s.debris.some((d) => d.id === p.hook)) return { type: 'wait' };

    const calm = sh.phase === 'calm';
    const threatSoon = sh.phase === 'stalk' || sh.hunger > 55;
    const nets = s.tiles.filter((t) => t.kind === 'net').length;
    const walls = s.tiles.filter((t) => t.kind === 'wall').length;
    const tops = this.tops(s);

    // 3. 直す
    if (o.repair === 1 || (o.repair === 2 && calm)) {
      const hurt = s.tiles.filter((t) => t.hp < t.maxHp);
      if (hurt.length && s.wood >= 1) {
        hurt.sort((a, b) => Math.abs(a.x - p.x) + Math.abs(a.y - p.y) - (Math.abs(b.x - p.x) + Math.abs(b.y - p.y)));
        const t = hurt[0];
        const a = this.goTo(s, g, (x, y) => Math.max(Math.abs(x - t.x), Math.abs(y - t.y)) <= 1, { type: 'repair', x: t.x, y: t.y });
        if (a) return a;
      }
    }
    // 早瀬: まだ網で覆っていない早瀬の列と、そこまでの距離
    const rapids = s.rapids ?? [];
    const covered = (rx: number) => tops.get(rx)?.kind === 'net';
    const rapidDist = (x: number) => Math.min(99, ...rapids.filter((rx) => !covered(rx)).map((rx) => Math.abs(rx - x)));
    const rapidFree = (x: number) => rapids.some((rx) => !covered(rx) && rx === x);
    // 4. 網
    // 早瀬を狙う型は、まだ届いていない早瀬の分の網を取っておく
    const rapidsOpen = o.netPlace === 3 ? rapids.filter((rx) => !covered(rx)) : [];
    const reachable = rapidsOpen.filter((rx) => tops.get(rx)?.kind === 'floor').length;
    const netRoom = o.netMax - nets - (rapidsOpen.length - reachable);
    if (netRoom > 0 && s.cloth >= T.costNetCloth && s.wood >= T.costNetWood) {
      let best: Tile | null = null;
      let bv = -1e9;
      for (const t of tops.values()) {
        if (t.kind !== 'floor') continue;
        const inner = (g[t.y * s.w + t.x - 1] ? 1 : 0) + (g[t.y * s.w + t.x + 1] ? 1 : 0);
        let nearNet = 0;
        for (const q of s.tiles) if (q.kind === 'net' && Math.abs(q.x - t.x) <= 2 && Math.abs(q.y - t.y) <= 1) nearNet++;
        const v =
          o.netPlace === 3
            ? // 早瀬: 早瀬の列（網だけが拾う所）の一番上に。早瀬が無い・覆った後は翼
              (rapidFree(t.x) ? 20 - rapidDist(t.x) * 6 : Math.abs(t.x - s.band) * 0.5) - nearNet * 2.5 + inner * 0.5 - (Math.abs(t.x - p.x) + Math.abs(t.y - p.y)) * 0.05
            : o.netPlace === 2
            ? // 翼: 帯（自分がフックで拾う所）から遠い列に、網どうしを離して置く
              Math.abs(t.x - s.band) * 0.5 - nearNet * 2.5 + inner * 0.5 - (Math.abs(t.x - p.x) + Math.abs(t.y - p.y)) * 0.05
            : o.netPlace
              ? inner * 1.5 - (T.netShare ? nearNet * 2.5 : 0) - Math.abs(t.x - s.band) * 0.35 - (Math.abs(t.x - p.x) + Math.abs(t.y - p.y)) * 0.1
              : -(Math.abs(t.x - p.x) + Math.abs(t.y - p.y)) + this.rng() * 0.5;
        if (v > bv) {
          bv = v;
          best = t;
        }
      }
      if (best) {
        const b = best;
        const a = this.goTo(s, g, (x, y) => Math.max(Math.abs(x - b.x), Math.abs(y - b.y)) <= 1, { type: 'build', kind: 'net', x: b.x, y: b.y });
        if (a) return a;
      }
    }
    // 5. 継ぎ足す
    if (s.tiles.length < o.maxTiles && s.wood >= T.costFloor + o.woodReserve && !(threatSoon && o.perimW >= 1 && !calm && s.wood < T.costFloor + o.woodReserve + 2)) {
      let best: { x: number; y: number } | null = null;
      let bv = -1e9;
      const cols = new Set(s.tiles.map((t) => t.x));
      let edgeNow = 0;
      for (const t of s.tiles) edgeNow += this.sides(s, g, t) * (t.kind === 'wall' ? T.wallSide : 1);
      for (const t of s.tiles) {
        for (const [dx, dy] of DIRS) {
          const x = t.x + dx;
          const y = t.y + dy;
          if (!this.water(s, g, x, y) || x < 1 || x > s.w - 2 || y < 2 || y > s.h - 2) continue;
          let nb = 0;
          for (const [ex, ey] of DIRS) if (!this.water(s, g, x + ex, y + ey)) nb++;
          const dEdge = 4 - 2 * nb;
          if (dEdge > 0 && edgeNow + dEdge > o.edgeMax) continue;
          // 網の風上（同じ列で網より上）に足場を置くと網に何も届かなくなる
          if (o.netShadow && s.tiles.some((q) => q.kind === 'net' && q.x === x && q.y > y)) continue;
          const newCol = cols.has(x) ? 0 : 3;
          const band = Math.max(0, 1 - Math.abs(x - s.band) / 8) * 2;
          // 早瀬へ筏を伸ばす（網を置く足場を作る）
          const toRapid = o.netPlace === 3 && rapids.length && o.netMax > 0 ? Math.max(0, 3 - rapidDist(x)) * o.rapidW : 0;
          const v = newCol + band + toRapid - o.perimW * dEdge * 0.9 - (Math.abs(x - p.x) + Math.abs(y - p.y)) * 0.15 + this.rng() * 0.2;
          if (v > bv) {
            bv = v;
            best = { x, y };
          }
        }
      }
      if (best) {
        const b = best;
        const a = this.goTo(s, g, (x, y) => Math.abs(x - b.x) + Math.abs(y - b.y) === 1, { type: 'build', kind: 'floor', x: b.x, y: b.y });
        if (a) return a;
      }
    }
    // 6. 厚い縁（p02）
    if (walls < o.wallMax && s.wood >= T.costWall + o.woodReserve && s.cloth >= T.costWallCloth + (nets < o.netMax ? T.costNetCloth : 0)) {
      let best: Tile | null = null;
      let bv = -1e9;
      for (const t of s.tiles) {
        if (t.kind !== 'floor' || tops.get(t.x) === t) continue;
        const v = this.sides(s, g, t) - (Math.abs(t.x - p.x) + Math.abs(t.y - p.y)) * 0.1;
        if (this.sides(s, g, t) > 0 && v > bv) {
          bv = v;
          best = t;
        }
      }
      if (best) {
        const b = best;
        const a = this.goTo(s, g, (x, y) => Math.max(Math.abs(x - b.x), Math.abs(y - b.y)) <= 1, { type: 'build', kind: 'wall', x: b.x, y: b.y });
        if (a) return a;
      }
    }
    // 7. 引く
    const val = (d: Debris) => {
      if (!o.need) return 1;
      const wantCloth = nets < o.netMax || walls < o.wallMax || s.cloth < 2;
      const w = s.wood < s.woodCap ? 1 : 0;
      const c = s.cloth < s.clothCap ? (wantCloth ? 1.6 : 0.3) : 0;
      if (d.kind === 'wood') return w;
      if (d.kind === 'cloth') return c;
      return Math.min(3, s.woodCap - s.wood) * 0.5 + Math.min(2, s.clothCap - s.cloth) * (wantCloth ? 0.8 : 0.15);
    };
    const netBelow = (d: Debris) => {
      if (d.state !== 'drift') return false;
      const own = tops.get(d.x);
      for (const dx of [-1, 0, 1]) {
        const t = tops.get(d.x + dx);
        if (t && t.kind === 'net' && t.y > d.y && (!own || own === t || own.y >= t.y)) return true;
      }
      return false;
    };
    let pick: Debris | null = null;
    let pv = 0;
    for (const d of s.debris) {
      if (d.state === 'hooked' || d.fast) continue;
      const dist = Math.hypot(d.x - p.x, d.y - p.y);
      if (dist > T.hookR) continue;
      if (netBelow(d)) continue;
      const v = val(d);
      if (v <= 0) continue;
      const tm = dist / (d.kind === 'barrel' ? T.pullBarrel : T.pullV) + 3;
      const sc = o.need ? v / tm : 1 / (dist + 0.1);
      if (sc > pv) {
        pv = sc;
        pick = d;
      }
    }
    if (pick) return { type: 'hook', id: pick.id };
    // 8. 次に来る物の近くの縁へ
    let tgtX = Math.round(s.band);
    let bestD = 1e9;
    for (const d of s.debris) {
      if (d.state !== 'drift' || d.fast || netBelow(d) || val(d) <= 0) continue;
      const k = Math.abs(d.x - p.x) + Math.max(0, p.y - 4 - d.y) * 0.3;
      if (k < bestD) {
        bestD = k;
        tgtX = d.x;
      }
    }
    let spot: Tile | null = null;
    let sd = 1e9;
    for (const t of tops.values()) {
      const k = Math.abs(t.x - tgtX) * 2 + Math.abs(t.y - p.y) + Math.abs(t.x - p.x) * 0.2;
      if (k < sd) {
        sd = k;
        spot = t;
      }
    }
    if (spot) {
      const b = spot;
      const a = this.goTo(s, g, (x, y) => x === b.x && y === b.y, { type: 'wait' });
      if (a) return a;
    }
    return { type: 'wait' };
  }

  private randomAct(s: GameState): Action {
    const r = this.rng();
    const p = s.player;
    if (r < 0.4) {
      const [dx, dy] = DIRS[Math.floor(this.rng() * 4)];
      return { type: 'move', dx, dy };
    }
    if (r < 0.7) return { type: 'hook' };
    if (r < 0.8) return { type: 'strike' };
    if (r < 0.95) {
      const [dx, dy] = DIRS[Math.floor(this.rng() * 4)];
      return { type: 'build', kind: 'floor', x: p.x + dx, y: p.y + dy };
    }
    return { type: 'repair', x: p.x, y: p.y };
  }
}

export interface RunResult {
  seed: number;
  score: number;
  died: boolean;
  tiles: number;
  peakTiles: number;
  nets: number;
  walls: number;
  edge: number;
  cols: number;
  got: number;
  byHook: number;
  byHand: number;
  byNet: number;
  wasted: number;
  lost: number;
  attacks: number;
  provoked: number;
  drivenOff: number;
  tilesLost: number;
  netsLost: number;
  lostProvoked: number;
  lostChosen: number;
  falls: number;
  firstAttack: number;
  calmBuilds: number;
  calmRepairs: number;
  calmGot: number;
  built: number;
  repaired: number;
  rotted: number;
  blooded: number;
  fastGot: number;
  fastLost: number;
  /** 30 秒ごとのマス数（伸び方） */
  curve: number[];
}

export function runOne(seed: number, st: Strat, tune: Partial<Tune> = {}, bot: Partial<BotOpts> = {}, preset?: string): RunResult {
  applyPreset(null);
  Object.assign(TUNE, tune);
  const g = new Game(seed);
  const b = new Bot(st, seed, bot, preset);
  const curve: number[] = [];
  while (!g.over) {
    g.step(b.act(g.peek()));
    if (g.tick % 300 === 0) curve.push(g.tiles.length);
  }
  const m = g.m;
  applyPreset(null);
  return {
    seed,
    score: m.score,
    died: g.died,
    tiles: m.tiles,
    peakTiles: m.peakTiles,
    nets: m.nets,
    walls: m.walls,
    edge: m.edge,
    cols: m.cols,
    got: m.byHook + m.byHand + m.byNet,
    byHook: m.byHook,
    byHand: m.byHand,
    byNet: m.byNet,
    wasted: m.wasted,
    lost: m.lost,
    attacks: m.attacks,
    provoked: m.provoked,
    drivenOff: m.drivenOff,
    tilesLost: m.tilesLost,
    netsLost: m.netsLost,
    lostProvoked: m.lostProvoked,
    lostChosen: m.lostChosen,
    falls: m.falls,
    firstAttack: m.firstAttack,
    calmBuilds: m.calmBuilds,
    calmRepairs: m.calmRepairs,
    calmGot: m.calmGot,
    built: m.built,
    repaired: m.repaired,
    rotted: m.rotted,
    blooded: m.blooded,
    fastGot: m.fastGot,
    fastLost: m.fastLost,
    curve,
  };
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const se = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = avg(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1) / xs.length);
};
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function summarize(rs: RunResult[]) {
  const f = (k: keyof RunResult) => r2(avg(rs.map((r) => Number(r[k]))));
  const fa = rs.map((r) => r.firstAttack).filter((v) => v >= 0);
  const curve = rs[0]?.curve.map((_, i) => r2(avg(rs.map((r) => r.curve[i] ?? r.tiles)))) ?? [];
  return {
    n: rs.length,
    score: f('score'),
    scoreSe: r2(se(rs.map((r) => r.score))),
    died: r3(avg(rs.map((r) => (r.died ? 1 : 0)))),
    tiles: f('tiles'),
    peakTiles: f('peakTiles'),
    nets: f('nets'),
    walls: f('walls'),
    edge: f('edge'),
    cols: f('cols'),
    got: f('got'),
    byHook: f('byHook'),
    byHand: f('byHand'),
    byNet: f('byNet'),
    wasted: f('wasted'),
    lost: f('lost'),
    attacks: f('attacks'),
    provoked: f('provoked'),
    drivenOff: f('drivenOff'),
    tilesLost: f('tilesLost'),
    netsLost: f('netsLost'),
    lostProvoked: f('lostProvoked'),
    lostChosen: f('lostChosen'),
    falls: f('falls'),
    firstAttackSec: fa.length ? Math.round(avg(fa) / 10) : -1,
    attackIn5min: r3(avg(rs.map((r) => (r.firstAttack >= 0 && r.firstAttack <= 3000 ? 1 : 0)))),
    calmBuilds: f('calmBuilds'),
    calmRepairs: f('calmRepairs'),
    calmGot: f('calmGot'),
    built: f('built'),
    repaired: f('repaired'),
    rotted: f('rotted'),
    blooded: f('blooded'),
    fastGot: f('fastGot'),
    fastLost: f('fastLost'),
    curve,
  };
}

export function pairDiff(a: RunResult[], b: RunResult[]) {
  const ds = a.map((r, i) => r.score - b[i].score);
  return { diff: r2(avg(ds)), se: r2(se(ds)), win: ds.filter((d) => d > 0.001).length, lose: ds.filter((d) => d < -0.001).length };
}

function parseKV(s: string | undefined): Record<string, number> {
  const o: Record<string, number> = {};
  for (const kv of (s ?? '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    o[k] = Number(v);
  }
  return o;
}

function main(argv: string[]) {
  const arg = (k: string, d?: string) => {
    const i = argv.indexOf('--' + k);
    return i >= 0 ? argv[i + 1] : d;
  };
  const [a, b] = (arg('seeds', '1-40') as string).split('-').map(Number);
  const seeds: number[] = [];
  for (let i = a; i <= (b ?? a); i++) seeds.push(i);
  const strats = (arg('strategies', STRATEGIES.join(',')) as string).split(',') as Strat[];
  // --preset v02 / v01: 規則とボットの既定を v0.2.0 / v0.1.0 に戻す
  const tune = { ...(arg('preset') === 'v01' ? { ...PRESET_V02, ...PRESET_V01 } : arg('preset') === 'v02' ? PRESET_V02 : {}), ...parseKV(arg('tune')) } as Partial<Tune>;
  const bot = parseKV(arg('bot')) as Partial<BotOpts>;
  const preset = arg('preset');
  const vs = arg('vs');
  const out: Record<string, unknown> = { seeds: `${a}-${b ?? a}`, tune, bot };
  const res: Record<string, RunResult[]> = {};
  for (const st of strats) res[st] = seeds.map((sd) => runOne(sd, st, tune, bot, preset));
  out.results = Object.fromEntries(strats.map((st) => [st, summarize(res[st])]));
  const base = strats[0];
  out.pairs = Object.fromEntries(strats.slice(1).map((st) => [`${base}-${st}`, pairDiff(res[base], res[st])]));
  if (vs) {
    const t2 = { ...tune, ...parseKV(vs) } as Partial<Tune>;
    const r2s: Record<string, unknown> = {};
    for (const st of strats) {
      const alt = seeds.map((sd) => runOne(sd, st, t2, bot, preset));
      r2s[st] = { alt: summarize(alt), diff: pairDiff(res[st], alt) };
    }
    out.vs = { tune: t2, byStrat: r2s };
  }
  console.log(JSON.stringify(out, null, 1));
}

declare const process: { argv: string[] } | undefined;
if (typeof process !== 'undefined' && process?.argv && /simulate/.test(process.argv[1] ?? '')) main(process.argv.slice(2));
