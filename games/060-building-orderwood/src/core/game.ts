import { mulberry32, randInt, type Rng } from './rng';
import {
  GH,
  GOODS,
  GS,
  GW,
  H,
  HEARTH,
  W,
  type Action,
  type Building,
  type Carrier,
  type GameEvent,
  type GameState,
  type Glade,
  type GladeKind,
  type Good,
  type Kind,
  type Order,
  type Reward,
  type Stock,
  type Terrain,
} from './types';

/**
 * 調整つまみ（simulate の --tune k=v と URL の ?tune= で変えられる）。
 * 単位は tick（10tps）。対照に使うつまみ: hostRep=0（提出で敵意が上がらない）・hostOn=0（敵意の効き目なし）・reveal=0（区画の中身を見せない）
 */
export const TUNE = {
  /** 勝ち: 評判がこの数に届く（v0.3.0 で 18→20、苛立ち 6.5→5.5 分・運搬 8→10） */
  repWin: 20,
  /** 負け: 苛立ちがこの数に届く */
  impMax: 14,
  /** 苛立ちが 0 から上限まで（評判なしで）何分か */
  impMin: 5.5,
  /** 評判1点あたり苛立ちが下がる量 */
  repImp: 1,
  /** 提出で上がる敵意の熱（評判1点あたり） */
  hostRep: 45,
  /** 敵意の効き目（森の影・作業の遅れ）0/1 */
  hostOn: 1,
  /** 時間で上がる敵意の土台（1 tick あたり） */
  baseRate: 0.01,
  /** 熱が冷める時定数（tick） */
  heatTau: 200,
  /** 区画を開いた時の熱 */
  openHeat: 15,
  /** 危険な区画を開いた時の熱 */
  dangerHeat: 50,
  /** 木1本切るごとの熱 */
  cutHeat: 0.4,
  /** 敵意 Lv ごとの作業の遅れ */
  lvSlow: 0.15,
  /** 森の影が出始める Lv */
  shadowLv: 2,
  /** 影が出る間（Lv2・Lv3・Lv4 以上） */
  gap2: 300,
  gap3: 200,
  gap4: 130,
  /** 影が1マス進む tick */
  shadowStep: 6,
  /** 影が建物を枯らすまでの tick */
  gnawT: 25,
  /** 影が森へ帰るまでの tick */
  shadowLife: 600,
  /** 直す値段 */
  fixWood: 3,
  fixPlank: 1,
  /** 篝火が影を消す半径（マス） */
  fireR: 3,
  /** 運搬: 1マス進む tick */
  carry: 10,
  /** 建設の tick */
  buildT: 30,
  /** 最初の入植者 */
  folk0: 5,
  /** 最初の木 */
  wood0: 10,
  /** 区画の中身を先に見せる 0/1 */
  reveal: 1,
  /** 区画を開く値段（木）= openBase + openStep×(開いた数−1) */
  openBase: 4,
  openStep: 2,
  /** 遺跡の褒美の評判 */
  ruinRep: 1,
  /** 影の出る段へ上がった瞬間に出る影の数（段あたり） */
  rage: 6,
  /** 褒美「森を鎮める」の熱 */
  calm: 60,
  // ── v0.2.0 で足したつまみ（v1 の値は applyPreset('v1')） ──
  /** 木こりが霧の森（開いていないマス）の木を数える重み（v1 は 1＝開いた木と同じ） */
  fogTree: 0.5,
  /** 材料待ちの小屋は作業者を手放す 0/1 */
  autoFolk: 1,
  /** 地図の版: 1＝v1（内側に粘土と藪を両方保証・林 5〜6 本）、2＝v2（内側の保証は片方・林 7〜8 本・草地は空き地だけ） */
  mapV: 2,
  /** 段を越えた後、その段にいる間に影が出る間を詰める倍率（1＝v1） */
  gapMul: 1,
  /** 同じ鎖の小屋（木こり↔製材所・粘土掘り↔レンガ窯・摘み↔パン窯）が隣り合う（8近傍）と作業が速くなる割合（0＝なし） */
  chain: 1,
  /** 森の記憶: 影の出る段へ上がるたびに、敵意の土台がこの分だけ上がったまま残る（0＝なし） */
  scar: 0,
  // ── v0.3.0 で足したつまみ（v2 の値は applyPreset('v2')） ──
  /** 序盤（earlyT tick まで）に届けた時の熱の倍率＝最初の5分の山場 */
  earlyMul: 1.2,
  earlyT: 3600,
  /** 直前の届けから burstT tick 以内に届けると熱 ×burstMul（ためて一気に出す罰） */
  burstMul: 1.6,
  burstT: 300,
  /** 焚き火の十字の道を最初から敷く（十字の上の区画は開くと道が延びる）0/1 */
  avenueRoad: 1,
  /** 倉庫（運び先）を置ける 0/1 */
  depot: 1,
};
export type Tune = typeof TUNE;
const DEFAULT_TUNE: Tune = { ...TUNE };

/** 名前つきの版（2回目以降に前の版へ戻す用） */
export const PRESETS: Record<string, Partial<Tune>> = {
  v1: { repWin: 16, impMin: 7, baseRate: 0.03, heatTau: 300, rage: 2, carry: 5, fogTree: 1, autoFolk: 0, mapV: 1, gapMul: 1, lvSlow: 0.15, chain: 0, earlyMul: 1, burstMul: 1, avenueRoad: 0, depot: 0 },
  v2: { repWin: 18, impMin: 6.5, carry: 8, earlyMul: 1, burstMul: 1, avenueRoad: 0, depot: 0 },
};
export function applyPreset(name: string | null | undefined): void {
  Object.assign(TUNE, DEFAULT_TUNE);
  if (!name) return;
  const p = PRESETS[name];
  if (!p) throw new Error(`unknown preset ${name}`);
  Object.assign(TUNE, p);
}

export const COST: Record<Kind, Partial<Stock>> = {
  hearth: {},
  road: { wood: 1 },
  cutter: { wood: 3 },
  pit: { wood: 4 },
  gather: { wood: 3 },
  saw: { wood: 6 },
  kiln: { wood: 5, plank: 1 },
  bake: { wood: 5, plank: 2 },
  fire: { wood: 2, plank: 2 },
  depot: { wood: 6 },
};

/** 鎖の相手（隣り合うと速い） */
export const CHAIN: Partial<Record<Kind, Kind[]>> = {
  cutter: ['saw', 'kiln'],
  saw: ['cutter'],
  pit: ['kiln'],
  kiln: ['pit', 'cutter'],
  gather: ['bake'],
  bake: ['gather'],
};

/** 作る物: 入力 → 出力、基本の tick */
export const RECIPE: Partial<Record<Kind, { in: Partial<Stock>; out: Good; n: number; t: number }>> = {
  cutter: { in: {}, out: 'wood', n: 1, t: 0 },
  gather: { in: {}, out: 'berry', n: 1, t: 0 },
  pit: { in: {}, out: 'clay', n: 1, t: 70 },
  saw: { in: { wood: 2 }, out: 'plank', n: 1, t: 60 },
  kiln: { in: { clay: 1, wood: 1 }, out: 'brick', n: 1, t: 70 },
  bake: { in: { berry: 2 }, out: 'pie', n: 1, t: 60 },
};
export const PRODUCERS: Kind[] = ['cutter', 'pit', 'gather', 'saw', 'kiln', 'bake'];

const idx = (x: number, y: number) => y * W + x;
const inMap = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;
const D4 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export function emptyStock(): Stock {
  return { wood: 0, clay: 0, berry: 0, plank: 0, brick: 0, pie: 0 };
}

export class Game {
  readonly seed: number;
  private s: GameState;
  /** 本当の地面（霧の中も） */
  private truth: Terrain[];
  private trueGlades: Glade[];
  private orderRng: Rng;
  private shadowRng: Rng;
  private orderSeq = 0;
  private nextId = 1;
  private shadowT = 0;
  private dist: Int16Array = new Int16Array(W * H);
  private parent: Int16Array = new Int16Array(W * H);
  private distDirty = true;
  private sumDist = 0;
  private nDist = 0;

  constructor(seed: number) {
    this.seed = seed;
    const rng = mulberry32(seed * 2654435761 + 17);
    this.orderRng = mulberry32(seed * 7919 + 13);
    this.shadowRng = mulberry32(seed * 104729 + 7);
    const { truth, glades } = genMap(rng);
    this.truth = truth;
    this.trueGlades = glades;
    const stock = emptyStock();
    stock.wood = TUNE.wood0;
    const s: GameState = {
      seed,
      tick: 0,
      over: false,
      win: false,
      tiles: [],
      glades: [],
      buildings: [],
      carriers: [],
      shadows: [],
      stock,
      folk: TUNE.folk0,
      busy: 0,
      orders: [null, null],
      next: null as unknown as Order,
      imp: 0,
      impMax: TUNE.impMax,
      rep: 0,
      repWin: TUNE.repWin,
      hostBase: 0,
      heat: 0,
      host: 0,
      level: 0,
      openCost: TUNE.openBase,
      repHeat: TUNE.hostRep,
      shadowLv: TUNE.hostOn ? TUNE.shadowLv : 99,
      fireR: TUNE.fireR,
      lastDeliver: -99999,
      heatMul: TUNE.earlyMul,
      events: [],
      metrics: {
        score: 0,
        rep: 0,
        win: false,
        winTick: -1,
        delivered: 0,
        holdTicks: 0,
        maxLevel: 0,
        lv2Ticks: 0,
        shadows: 0,
        withered: 0,
        dispelled: 0,
        glades: 1,
        dangerGlades: 0,
        buildings: 0,
        roads: 0,
        made: emptyStock(),
        maxImp: 0,
        pushUps: 0,
        meanDist: 0,
        firstLv2: -1,
      },
    };
    this.s = s;
    for (let i = 0; i < W * H; i++) s.tiles.push({ t: 'tree', open: false });
    for (const g of glades) s.glades.push({ ...g });
    s.buildings.push(this.mkBuilding('hearth', HEARTH.x, HEARTH.y, 0));
    this.openGlade(2, 2, true);
    s.orders[0] = this.genOrder();
    s.orders[1] = this.genOrder();
    s.next = this.genOrder();
    this.syncGlades();
  }

  /** 内部の状態をそのまま返す（読むだけ。ボットと描画用、コピーしない） */
  peek(): GameState {
    return this.s;
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.s));
  }

  get over(): boolean {
    return this.s.over;
  }

  // ─────────── 地図 ───────────

  private mkBuilding(kind: Kind, x: number, y: number, build: number): Building {
    return { id: kind === 'hearth' ? 0 : this.nextId++, kind, x, y, build, work: 0, phase: 'idle', why: '', wither: false, made: 0, staffed: false, paused: false };
  }

  private openGlade(gx: number, gy: number, free = false): void {
    const s = this.s;
    const g = this.trueGlades[gy * GW + gx];
    g.open = true;
    for (let y = gy * GS; y < gy * GS + GS; y++)
      for (let x = gx * GS; x < gx * GS + GS; x++) {
        const t = s.tiles[idx(x, y)];
        t.open = true;
        t.t = this.truth[idx(x, y)];
      }
    for (const [dx, dy] of D4) {
      const nx = gx + dx;
      const ny = gy + dy;
      if (nx >= 0 && ny >= 0 && nx < GW && ny < GH) this.trueGlades[ny * GW + nx].seen = true;
    }
    // v0.3.0: 焚き火の十字の大通りは最初から敷いてある（十字の上の区画を開くと道が延びる）
    if (TUNE.avenueRoad > 0 && (gx === 2 || gy === 2)) {
      for (let y = gy * GS; y < gy * GS + GS; y++)
        for (let x = gx * GS; x < gx * GS + GS; x++) {
          if (x !== HEARTH.x && y !== HEARTH.y) continue;
          if (s.tiles[idx(x, y)].t !== 'ground' || this.buildingAt(x, y)) continue;
          s.buildings.push(this.mkBuilding('road', x, y, 0));
        }
    }
    if (!free) {
      s.metrics.glades++;
      s.heat += g.danger ? TUNE.dangerHeat : TUNE.openHeat;
      if (g.danger) s.metrics.dangerGlades++;
      this.ev({ type: 'open', x: gx * GS + 1, y: gy * GS + 1, text: g.danger ? '危険な区画' : '', v: g.danger ? 1 : 0 });
      if (g.kind === 'ruin') {
        s.rep += TUNE.ruinRep;
        s.imp = Math.max(0, s.imp - TUNE.ruinRep * TUNE.repImp);
        s.stock.plank += 6;
        this.ev({ type: 'ruin', x: gx * GS + 1, y: gy * GS + 1, n: TUNE.ruinRep });
      }
    }
    this.distDirty = true;
  }

  /** 状態の区画（見せる物だけ）を本当の区画から作る */
  private syncGlades(): void {
    const s = this.s;
    for (let i = 0; i < this.trueGlades.length; i++) {
      const g = this.trueGlades[i];
      const o = s.glades[i];
      o.open = g.open;
      o.seen = g.seen;
      const show = g.open || (g.seen && TUNE.reveal > 0);
      o.kind = show ? g.kind : 'unknown';
      o.danger = show ? g.danger : false;
      o.trees = show ? g.trees : 0;
      o.clay = show ? g.clay : 0;
      o.bush = show ? g.bush : 0;
    }
    s.openCost = TUNE.openBase + TUNE.openStep * (s.metrics.glades - 1);
    s.heatMul = this.heatMulNow();
  }

  /** 焚き火から道をたどった距離（道のマス、焚き火の隣の道が 1）。-1 はつながっていない */
  private updateDist(): void {
    if (!this.distDirty) return;
    this.distDirty = false;
    const s = this.s;
    this.dist.fill(-1);
    this.parent.fill(-1);
    const road = new Uint8Array(W * H);
    for (const b of s.buildings) if (b.kind === 'road') road[idx(b.x, b.y)] = 1;
    const q: number[] = [idx(HEARTH.x, HEARTH.y)];
    this.dist[q[0]] = 0;
    this.bfs(q, road);
    // 倉庫: 焚き火とつながった倉庫も運び先（距離 0）にして測り直す
    const depots = s.buildings.filter((b) => b.kind === 'depot' && b.build === 0 && !b.wither && this.adjDist(b.x, b.y) >= 0);
    if (depots.length) {
      this.dist.fill(-1);
      this.parent.fill(-1);
      const q2 = [q[0], ...depots.map((b) => idx(b.x, b.y))];
      for (const c of q2) this.dist[c] = 0;
      this.bfs(q2, road);
    }
  }

  private adjDist(x: number, y: number): number {
    let best = -1;
    for (const [dx, dy] of D4) {
      const nx = x + dx;
      const ny = y + dy;
      if (!inMap(nx, ny)) continue;
      const d = this.dist[idx(nx, ny)];
      if (d >= 0 && (best < 0 || d < best)) best = d;
    }
    return best;
  }

  private bfs(q: number[], road: Uint8Array): void {
    for (let qi = 0; qi < q.length; qi++) {
      const c = q[qi];
      const cx = c % W;
      const cy = (c / W) | 0;
      for (const [dx, dy] of D4) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!inMap(nx, ny)) continue;
        const n = idx(nx, ny);
        if (!road[n] || this.dist[n] >= 0) continue;
        this.dist[n] = this.dist[c] + 1;
        this.parent[n] = c;
        q.push(n);
      }
    }
  }

  /** 建物から焚き火までの道のり（マス）。つながっていなければ -1。焚き火の隣なら 1 */
  linkLen(x: number, y: number): number {
    this.updateDist();
    let best = -1;
    for (const [dx, dy] of D4) {
      const nx = x + dx;
      const ny = y + dy;
      if (!inMap(nx, ny)) continue;
      const d = this.dist[idx(nx, ny)];
      if (d >= 0 && (best < 0 || d + 1 < best)) best = d + 1;
    }
    return best;
  }

  private linkPath(x: number, y: number): number[] {
    this.updateDist();
    let best = -1;
    let bd = 1e9;
    for (const [dx, dy] of D4) {
      const nx = x + dx;
      const ny = y + dy;
      if (!inMap(nx, ny)) continue;
      const d = this.dist[idx(nx, ny)];
      if (d >= 0 && d < bd) {
        bd = d;
        best = idx(nx, ny);
      }
    }
    const path: number[] = [x, y];
    let c = best;
    while (c >= 0) {
      path.push(c % W, (c / W) | 0);
      c = this.parent[c];
    }
    return path;
  }

  /** 半径 r（チェビシェフ）の中の数え上げ。木は霧の森（開いていないマス）も木として数える */
  countNear(x: number, y: number, r: number, what: 'tree' | 'bush'): number {
    const s = this.s;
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

  /** 作業の基本 tick（Lv の遅れの前） */
  period(b: Building): number {
    let t: number;
    if (b.kind === 'cutter') t = Math.round(480 / (3 + Math.min(12, this.countNear(b.x, b.y, 2, 'tree'))));
    else if (b.kind === 'gather') t = Math.round(320 / (1 + 2 * Math.min(5, this.countNear(b.x, b.y, 2, 'bush'))));
    else t = RECIPE[b.kind]?.t ?? 60;
    if (TUNE.chain > 0 && this.chained(b)) t = Math.round(t / (1 + TUNE.chain));
    return t;
  }

  /** 鎖の相手が隣（8近傍）で動ける状態にあるか */
  chained(b: Building): boolean {
    const want = CHAIN[b.kind];
    if (!want) return false;
    return this.s.buildings.some((q) => q !== b && want.includes(q.kind) && q.build === 0 && !q.wither && Math.abs(q.x - b.x) <= 1 && Math.abs(q.y - b.y) <= 1);
  }

  /** 運搬の行き先が倉庫か（表示用） */
  toDepot(b: Building): boolean {
    const p = this.linkPath(b.x, b.y);
    const ex = p[p.length - 2];
    const ey = p[p.length - 1];
    return !(ex === HEARTH.x && ey === HEARTH.y);
  }

  buildingAt(x: number, y: number): Building | undefined {
    return this.s.buildings.find((b) => b.x === x && b.y === y);
  }

  /** 置けるか（理由の字、置けるなら ''） */
  canBuild(kind: Kind, x: number, y: number): string {
    const s = this.s;
    if (!inMap(x, y)) return '盤の外';
    if (kind === 'hearth') return '置けない';
    if (kind === 'depot' && !TUNE.depot) return '倉庫は無い版';
    const t = s.tiles[idx(x, y)];
    if (!t.open) return '霧の森（先に区画を開く）';
    if (this.buildingAt(x, y)) return 'もう建っている';
    if (kind === 'pit') {
      if (t.t !== 'clay') return '粘土の上に置く';
    } else if (t.t !== 'ground' && t.t !== 'tree') return t.t === 'clay' ? '粘土の上は粘土掘りだけ' : t.t === 'bush' ? '藪の上には建てられない' : '遺跡の上には建てられない';
    if (kind === 'cutter' && this.countNear(x, y, 2, 'tree') < 1) return '近くに木がない';
    if (kind === 'gather' && this.countNear(x, y, 2, 'bush') === 0) return '近くに藪がない';
    const c = COST[kind];
    for (const g of GOODS) if ((c[g] ?? 0) > s.stock[g]) return `${g}が足りない`;
    return '';
  }

  // ─────────── 注文 ───────────

  private genOrder(): Order {
    const r = this.orderRng;
    const k = this.orderSeq++;
    const q = (a: number, b: number) => a + randInt(r, b - a + 1);
    let need: { g: Good; n: number }[];
    let rep: number;
    if (k === 0) {
      need = [{ g: 'wood', n: q(10, 12) }];
      rep = 1;
    } else if (k === 1) {
      need = [{ g: 'berry', n: q(4, 6) }];
      rep = 1;
    } else if (k < 4) {
      const opts: { g: Good; n: number }[][] = [[{ g: 'plank', n: q(4, 6) }], [{ g: 'clay', n: q(4, 6) }, { g: 'wood', n: q(5, 7) }], [{ g: 'berry', n: q(6, 8) }, { g: 'plank', n: q(2, 3) }]];
      need = opts[randInt(r, opts.length)];
      rep = 2;
    } else if (k < 7) {
      const opts: { g: Good; n: number }[][] = [[{ g: 'brick', n: q(4, 6) }], [{ g: 'plank', n: q(5, 7) }, { g: 'brick', n: q(2, 4) }], [{ g: 'pie', n: q(3, 5) }], [{ g: 'pie', n: q(2, 3) }, { g: 'plank', n: q(3, 5) }]];
      need = opts[randInt(r, opts.length)];
      rep = need.length > 1 || need[0].g === 'pie' ? 3 : 2;
    } else {
      const opts: { g: Good; n: number }[][] = [[{ g: 'brick', n: q(5, 7) }, { g: 'pie', n: q(3, 4) }], [{ g: 'plank', n: q(7, 9) }, { g: 'brick', n: q(4, 6) }], [{ g: 'pie', n: q(5, 7) }]];
      need = opts[randInt(r, opts.length)];
      rep = 3;
    }
    const rw: Reward[] = ['folk', 'crate', 'calm'];
    const reward = rw[randInt(r, 3)];
    return { id: k, need, rep, reward, at: this.s ? this.s.tick : 0 };
  }

  /** 今届けた時の熱の倍率: 序盤 ×earlyMul・直前の届けから burstT 以内 ×burstMul */
  heatMulNow(): number {
    const s = this.s;
    return (s.tick < TUNE.earlyT ? TUNE.earlyMul : 1) * (s.tick - s.lastDeliver < TUNE.burstT ? TUNE.burstMul : 1);
  }

  canDeliver(slot: number): boolean {
    const o = this.s.orders[slot];
    if (!o) return false;
    return o.need.every((n) => this.s.stock[n.g] >= n.n);
  }

  // ─────────── 1 tick ───────────

  private ev(e: GameEvent): void {
    this.s.events.push(e);
  }

  step(a: Action = { type: 'wait' }): GameState {
    const s = this.s;
    if (s.over) return s;
    s.events = [];
    this.act(a);
    this.tickWorld();
    this.syncGlades();
    return s;
  }

  private pay(kind: Kind): void {
    const c = COST[kind];
    for (const g of GOODS) this.s.stock[g] -= c[g] ?? 0;
  }

  private act(a: Action): void {
    const s = this.s;
    switch (a.type) {
      case 'wait':
        return;
      case 'build': {
        const why = this.canBuild(a.kind, a.x, a.y);
        if (why) {
          this.ev({ type: 'fail', x: a.x, y: a.y, text: why });
          return;
        }
        this.pay(a.kind);
        const tile = s.tiles[idx(a.x, a.y)];
        if (tile.t === 'tree') {
          // 木を切って場所を空ける（木 +1、熱も少し）
          tile.t = 'ground';
          this.truth[idx(a.x, a.y)] = 'ground';
          s.stock.wood += 1;
          s.heat += TUNE.cutHeat;
          this.ev({ type: 'made', x: a.x, y: a.y, g: 'wood', n: 1 });
        }
        const b = this.mkBuilding(a.kind, a.x, a.y, a.kind === 'road' ? 0 : TUNE.buildT);
        s.buildings.push(b);
        if (a.kind === 'road') {
          s.metrics.roads++;
          this.distDirty = true;
        } else s.metrics.buildings++;
        this.ev({ type: 'place', x: a.x, y: a.y, text: a.kind });
        return;
      }
      case 'open': {
        const g = this.trueGlades[a.gy * GW + a.gx];
        if (!g || g.open || !g.seen) {
          this.ev({ type: 'fail', x: a.gx * GS + 1, y: a.gy * GS + 1, text: '開けない区画' });
          return;
        }
        const cost = TUNE.openBase + TUNE.openStep * (s.metrics.glades - 1);
        if (s.stock.wood < cost) {
          this.ev({ type: 'fail', x: a.gx * GS + 1, y: a.gy * GS + 1, text: `木が${cost}要る` });
          return;
        }
        s.stock.wood -= cost;
        this.openGlade(a.gx, a.gy);
        return;
      }
      case 'deliver': {
        if (!this.canDeliver(a.slot)) {
          this.ev({ type: 'fail', x: HEARTH.x, y: HEARTH.y, text: '品物が足りない' });
          return;
        }
        const o = s.orders[a.slot]!;
        for (const n of o.need) s.stock[n.g] -= n.n;
        const lv0 = Math.floor(s.host / 100);
        s.rep += o.rep;
        s.imp = Math.max(0, s.imp - o.rep * TUNE.repImp);
        s.heat += TUNE.hostRep * o.rep * this.heatMulNow();
        s.lastDeliver = s.tick;
        s.host = s.hostBase + s.heat;
        if (Math.floor(s.host / 100) > lv0) s.metrics.pushUps++;
        s.metrics.delivered++;
        s.metrics.holdTicks += s.tick - o.at;
        if (o.reward === 'folk') s.folk += 2;
        else if (o.reward === 'crate') {
          s.stock.wood += 10;
          s.stock.plank += 4;
        } else s.heat = Math.max(0, s.heat - TUNE.calm);
        this.ev({ type: 'deliver', x: HEARTH.x, y: HEARTH.y, n: o.rep, text: o.reward, v: a.slot });
        s.orders[a.slot] = { ...s.next, at: s.tick };
        s.next = this.genOrder();
        return;
      }
      case 'repair': {
        const b = this.buildingAt(a.x, a.y);
        if (!b || !b.wither || s.stock.wood < TUNE.fixWood || s.stock.plank < TUNE.fixPlank) {
          this.ev({ type: 'fail', x: a.x, y: a.y, text: b?.wither ? `木${TUNE.fixWood}・板${TUNE.fixPlank}が要る` : '直す物がない' });
          return;
        }
        s.stock.wood -= TUNE.fixWood;
        s.stock.plank -= TUNE.fixPlank;
        b.wither = false;
        if (b.kind === 'depot') this.distDirty = true;
        b.phase = 'idle';
        b.work = 0;
        this.ev({ type: 'repair', x: a.x, y: a.y });
        return;
      }
      case 'pause': {
        const b = this.buildingAt(a.x, a.y);
        if (!b || !PRODUCERS.includes(b.kind)) return;
        b.paused = !b.paused;
        this.ev({ type: 'pause', x: a.x, y: a.y, v: b.paused ? 1 : 0 });
        return;
      }
      case 'demolish': {
        const b = this.buildingAt(a.x, a.y);
        if (!b || b.kind === 'hearth') return;
        const c = COST[b.kind];
        for (const g of GOODS) s.stock[g] += Math.floor((c[g] ?? 0) / 2);
        s.buildings = s.buildings.filter((q) => q !== b);
        s.carriers = s.carriers.filter((q) => q.bid !== b.id);
        if (b.kind === 'road' || b.kind === 'depot') this.distDirty = true;
        return;
      }
    }
  }

  private tickWorld(): void {
    const s = this.s;
    s.tick++;
    // 時計
    s.imp += TUNE.impMax / (TUNE.impMin * 600);
    s.hostBase += TUNE.baseRate;
    s.heat *= 1 - 1 / TUNE.heatTau;
    s.host = s.hostBase + s.heat;
    const lv = TUNE.hostOn ? Math.floor(s.host / 100) : 0;
    if (lv !== s.level) {
      const up = lv > s.level;
      this.ev({ type: 'level', v: lv, n: up ? 1 : -1 });
      // 森が怒る: 影の出る段へ上がった瞬間に、段の数だけ影が出る（提出の前に分かる）
      if (up && lv >= TUNE.shadowLv) {
        for (let k = 0; k < (lv - TUNE.shadowLv + 1) * TUNE.rage; k++) this.spawnShadow();
        // 森の記憶: 越えた分だけ土台が上がったまま残る（越えるほど次も越えやすい）
        if (TUNE.scar > 0) {
          s.hostBase += TUNE.scar;
          s.host = s.hostBase + s.heat;
          s.scars = (s.scars ?? 0) + 1;
        }
      }
      s.level = lv;
    }
    s.metrics.maxLevel = Math.max(s.metrics.maxLevel, lv);
    if (lv >= 2) {
      s.metrics.lv2Ticks++;
      if (s.metrics.firstLv2 < 0) s.metrics.firstLv2 = s.tick;
    }
    // 作業者
    let free = s.folk;
    let busy = 0;
    for (const b of s.buildings) {
      if (!PRODUCERS.includes(b.kind)) continue;
      // 材料待ち（作業前で材料が揃っていない）の小屋は作業者を手放す（autoFolk）
      const starved = TUNE.autoFolk > 0 && b.phase === 'idle' && !GOODS.every((g) => (RECIPE[b.kind]!.in[g] ?? 0) <= s.stock[g]);
      b.staffed = !b.wither && !b.paused && b.build === 0 && !starved && free > 0;
      if (b.staffed) {
        free--;
        busy++;
      }
    }
    s.busy = busy;
    const slow = 1 + TUNE.lvSlow * lv;
    for (const b of s.buildings) {
      if (b.kind === 'road' || b.kind === 'hearth') continue;
      const L = this.linkLen(b.x, b.y);
      if (b.build > 0) {
        b.why = L < 0 ? 'road' : 'site';
        if (L >= 0) {
          b.build--;
          if (b.build === 0) {
            this.ev({ type: 'built', x: b.x, y: b.y, text: b.kind });
            if (b.kind === 'depot') this.distDirty = true;
          }
        }
        continue;
      }
      if (b.kind === 'fire' || b.kind === 'depot') {
        b.why = b.wither ? 'wither' : '';
        continue;
      }
      if (b.wither) {
        b.why = 'wither';
        continue;
      }
      if (b.phase === 'carry') continue;
      if (!b.staffed) {
        b.why = b.paused ? 'paused' : TUNE.autoFolk > 0 && b.phase === 'idle' && !GOODS.every((g) => (RECIPE[b.kind]!.in[g] ?? 0) <= s.stock[g]) ? 'input' : 'folk';
        continue;
      }
      if (L < 0) {
        b.why = 'road';
        continue;
      }
      const rc = RECIPE[b.kind]!;
      if (b.phase === 'idle') {
        const ok = GOODS.every((g) => (rc.in[g] ?? 0) <= s.stock[g]);
        if (!ok) {
          b.why = 'input';
          continue;
        }
        for (const g of GOODS) s.stock[g] -= rc.in[g] ?? 0;
        b.phase = 'work';
        b.work = 0;
        b.why = '';
      }
      b.work++;
      if (b.work >= this.period(b) * slow) {
        b.work = 0;
        b.phase = 'carry';
        b.made += rc.n;
        s.metrics.made[rc.out] += rc.n;
        if (b.kind === 'cutter') s.heat += TUNE.cutHeat * rc.n;
        const path = this.linkPath(b.x, b.y);
        const len = Math.max(1, (path.length / 2 - 1) * TUNE.carry);
        this.sumDist += path.length / 2 - 1;
        this.nDist++;
        const c: Carrier = { id: this.nextId++, bid: b.id, good: rc.out, n: rc.n, path, t: 0, len };
        s.carriers.push(c);
        this.ev({ type: 'made', x: b.x, y: b.y, g: rc.out, n: rc.n });
      }
    }
    // 運搬
    const keep: Carrier[] = [];
    for (const c of s.carriers) {
      c.t++;
      if (c.t === c.len) {
        s.stock[c.good] += c.n;
        const ex = c.path[c.path.length - 2];
        const ey = c.path[c.path.length - 1];
        this.ev({ type: 'arrive', x: ex, y: ey, g: c.good, n: c.n });
      }
      if (c.t >= c.len * 2) {
        const b = s.buildings.find((q) => q.id === c.bid);
        if (b && b.phase === 'carry') b.phase = 'idle';
        continue;
      }
      keep.push(c);
    }
    s.carriers = keep;
    // 森の影
    if (TUNE.hostOn) this.tickShadows(lv);
    // 終わり
    s.metrics.maxImp = Math.max(s.metrics.maxImp, s.imp);
    if (s.rep >= s.repWin) {
      s.over = true;
      s.win = true;
      s.metrics.winTick = s.tick;
      this.ev({ type: 'win' });
    } else if (s.imp >= s.impMax) {
      s.over = true;
      this.ev({ type: 'lose' });
    }
    const m = s.metrics;
    m.rep = s.rep;
    m.win = s.win;
    m.score = Math.min(s.rep, s.repWin) + (s.win ? 2 + (s.impMax - s.imp) : 0);
    m.meanDist = this.nDist ? this.sumDist / this.nDist : 0;
  }

  private tickShadows(lv: number): void {
    const s = this.s;
    if (lv >= TUNE.shadowLv) {
      this.shadowT++;
      const gap = (lv >= 4 ? TUNE.gap4 : lv >= 3 ? TUNE.gap3 : TUNE.gap2) * TUNE.gapMul;
      if (this.shadowT >= gap) {
        this.shadowT = 0;
        this.spawnShadow();
      }
    } else this.shadowT = Math.max(0, this.shadowT - 1);
    const fires = s.buildings.filter((b) => b.kind === 'fire' && b.build === 0 && !b.wither);
    const keep = [];
    for (const sh of s.shadows) {
      sh.age++;
      if (sh.age >= TUNE.shadowLife) {
        this.ev({ type: 'dispel', x: sh.x, y: sh.y, v: 0 });
        continue;
      }
      let t = s.buildings.find((b) => b.id === sh.target && !b.wither);
      if (!t) {
        t = this.pickTarget();
        if (!t) continue;
        sh.target = t.id;
        sh.gnaw = 0;
      }
      if (fires.some((f) => Math.hypot(f.x - sh.x, f.y - sh.y) <= TUNE.fireR)) {
        s.metrics.dispelled++;
        this.ev({ type: 'dispel', x: sh.x, y: sh.y, v: 1 });
        continue;
      }
      const dx = t.x - sh.x;
      const dy = t.y - sh.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.9) {
        const v = 1 / TUNE.shadowStep;
        sh.x += (dx / d) * v;
        sh.y += (dy / d) * v;
        sh.gnaw = 0;
      } else {
        sh.gnaw++;
        if (sh.gnaw >= TUNE.gnawT) {
          t.wither = true;
          if (t.kind === 'depot') this.distDirty = true;
          t.phase = t.phase === 'carry' ? 'carry' : 'idle';
          t.work = 0;
          s.metrics.withered++;
          this.ev({ type: 'wither', x: t.x, y: t.y, text: t.kind });
          // 次の建物へ（森へ帰るまで枯らし続ける）
          sh.gnaw = 0;
          sh.target = -1;
        }
      }
      keep.push(sh);
    }
    s.shadows = keep;
  }

  /** 影の的: 霧に一番近い建物（同じなら乱数）。篝火も的になる */
  private pickTarget(): Building | undefined {
    const s = this.s;
    let best: Building[] = [];
    let bd = 1e9;
    for (const b of s.buildings) {
      if (b.kind === 'road' || b.kind === 'hearth' || b.wither) continue;
      const d = this.fogDist(b.x, b.y).d;
      if (d < bd) {
        bd = d;
        best = [b];
      } else if (d === bd) best.push(b);
    }
    if (!best.length) return undefined;
    return best[randInt(this.shadowRng, best.length)];
  }

  private fogDist(x: number, y: number): { d: number; fx: number; fy: number } {
    const s = this.s;
    let bd = 1e9;
    let fx = 0;
    let fy = 0;
    for (let yy = 0; yy < H; yy++)
      for (let xx = 0; xx < W; xx++) {
        if (s.tiles[idx(xx, yy)].open) continue;
        const d = Math.hypot(xx - x, yy - y);
        if (d < bd) {
          bd = d;
          fx = xx;
          fy = yy;
        }
      }
    return { d: bd, fx, fy };
  }

  private spawnShadow(): void {
    const s = this.s;
    const t = this.pickTarget();
    if (!t) return;
    const f = this.fogDist(t.x, t.y);
    if (f.d > 100) return;
    s.shadows.push({ id: this.nextId++, x: f.fx, y: f.fy, target: t.id, gnaw: 0, age: 0 });
    s.metrics.shadows++;
    this.ev({ type: 'spawn', x: f.fx, y: f.fy });
  }
}

// ─────────── 地図を作る ───────────

function genMap(rng: Rng): { truth: Terrain[]; glades: Glade[] } {
  const truth: Terrain[] = new Array(W * H).fill('ground');
  const glades: Glade[] = [];
  const kinds: GladeKind[] = [];
  for (let gy = 0; gy < GH; gy++)
    for (let gx = 0; gx < GW; gx++) {
      if (gx === 2 && gy === 2) {
        kinds.push('camp');
        continue;
      }
      const r = rng();
      const ring = Math.max(Math.abs(gx - 2), Math.abs(gy - 2));
      // 外側ほど遺跡（危険）が多い
      const pr = ring === 1 ? 0.06 : 0.16;
      kinds.push(r < pr ? 'ruin' : r < pr + 0.28 ? 'forest' : r < pr + 0.52 ? 'clay' : r < pr + 0.76 ? 'berry' : 'meadow');
    }
  // 最初に見える4つのうち1つは林、内側の8つに粘土と藪が1つずつ
  const orth = [7, 11, 13, 17];
  if (!orth.some((i) => kinds[i] === 'forest')) kinds[orth[randInt(rng, 4)]] = 'forest';
  const ring1 = [6, 7, 8, 11, 13, 16, 17, 18];
  // v2: 内側の保証は粘土か藪の片方だけ（もう片方は読んで探す）
  const needs: GladeKind[] = TUNE.mapV >= 2 ? [rng() < 0.5 ? 'clay' : 'berry'] : ['clay', 'berry'];
  for (const need of needs) {
    if (ring1.some((i) => kinds[i] === need)) continue;
    const cand = ring1.filter((i) => kinds[i] !== 'forest' || orth.filter((j) => kinds[j] === 'forest').length > 1 || !orth.includes(i));
    const free = cand.filter((i) => kinds[i] !== 'clay' && kinds[i] !== 'berry');
    const pick = free.length ? free : cand;
    kinds[pick[randInt(rng, pick.length)]] = need;
  }
  for (let gy = 0; gy < GH; gy++)
    for (let gx = 0; gx < GW; gx++) {
      const kind = kinds[gy * GW + gx];
      const cells: number[] = [];
      for (let y = gy * GS; y < gy * GS + GS; y++) for (let x = gx * GS; x < gx * GS + GS; x++) cells.push(idx(x, y));
      // かき混ぜる
      for (let i = cells.length - 1; i > 0; i--) {
        const j = randInt(rng, i + 1);
        [cells[i], cells[j]] = [cells[j], cells[i]];
      }
      const put = (t: Terrain, n: number) => {
        for (let k = 0; k < n && cells.length; k++) {
          const c = cells.pop()!;
          if (kind === 'camp' && c === idx(HEARTH.x, HEARTH.y)) {
            cells.unshift(c);
            k--;
            continue;
          }
          truth[c] = t;
        }
      };
      let trees = 0;
      let clay = 0;
      let bush = 0;
      const q = (a: number, b: number) => a + randInt(rng, b - a + 1);
      if (kind === 'camp') {
        // 角に木を2本、藪1つ（真ん中は焚き火）
        const corners = [idx(6, 6), idx(8, 6), idx(6, 8), idx(8, 8)];
        const a = randInt(rng, 4);
        truth[corners[a]] = 'tree';
        truth[corners[(a + 2) % 4]] = 'tree';
        trees = 2;
      } else if (kind === 'forest') {
        trees = TUNE.mapV >= 2 ? q(7, 8) : q(5, 6);
        bush = q(0, 1);
      } else if (kind === 'clay') {
        clay = q(2, 3);
        trees = q(1, 2);
      } else if (kind === 'berry') {
        bush = q(3, 4);
        trees = q(1, 2);
      } else if (kind === 'ruin') {
        trees = 2;
        if (rng() < 0.5) clay = 1;
        else bush = 2;
      } else {
        trees = TUNE.mapV >= 2 ? 0 : 1;
      }
      if (kind === 'ruin') {
        const c = idx(gx * GS + 1, gy * GS + 1);
        truth[c] = 'ruin';
        const k = cells.indexOf(c);
        if (k >= 0) cells.splice(k, 1);
      }
      if (kind !== 'camp') {
        put('tree', trees);
        put('clay', clay);
        put('bush', bush);
        // v0.3.0: 十字の大通りのマスは空き地にする（遺跡の真ん中は残す）
        if (TUNE.avenueRoad > 0 && (gx === 2 || gy === 2))
          for (let y = gy * GS; y < gy * GS + GS; y++)
            for (let x = gx * GS; x < gx * GS + GS; x++) {
              if (x !== HEARTH.x && y !== HEARTH.y) continue;
              const t = truth[idx(x, y)];
              if (t === 'tree') trees--;
              else if (t === 'clay') clay--;
              else if (t === 'bush') bush--;
              else continue;
              truth[idx(x, y)] = 'ground';
            }
      }
      glades.push({ gx, gy, kind, open: false, seen: false, danger: kind === 'ruin', trees, clay, bush });
    }
  return { truth, glades };
}
