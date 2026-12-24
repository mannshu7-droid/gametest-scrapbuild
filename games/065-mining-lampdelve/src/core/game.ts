/**
 * 065-mining-lampdelve（ランプデルヴ）のロジック。純TS（描画なし・Node で直接動く）。
 * 横から見た暗い洞窟の断面を掘り進め、金鉱・うなり鉱を手で、硬い結晶を照らした掘り機で取り、降りたポッド（受け皿）へ運ぶ。
 * 掘るほど・時間が経つほど騒ぎが溜まり、100 で群れの予告（何体・何秒・どの巣穴から）。照明の光の中では虫が遅く焼ける。
 * 土で塞いだ道は噛み破るのに時間がかかる。ラン前に選ぶ危険度（1〜5）が群れの数・強さと稼ぎの倍率を決める。
 * 7:00 に帰りのポッドが着き（6:30 に予告）、最後の群れが来る。7:40 までに乗れば受け皿の額×倍率、乗れないと危険度で 6.5〜0.5 割（v0.2.0）。
 * 群れが去ると巣穴のまわりに巣の琥珀が露出する（後半の稼ぎ）。闇の虫は噛むと袋から鉱石を奪って逃げる。
 * 受け皿の隣に来た群れの虫は受け皿をかじる（v0.3.0）＝塞ぐ・照らす・照明弾は稼ぎを守る手段。
 * 乱数はシード付き PRNG のみ（決定論）。
 */
import { mulberry32, randInt, type Rng } from './rng';
import {
  T,
  type Action,
  type Bag,
  type Bug,
  type BugKind,
  type GameEvent,
  type GameState,
  type Metrics,
} from './types';

/** つまみ（?tune=k=v・--tune k=v で変えられる） */
export const TUNE = {
  W: 30,
  H: 20,
  /** 既定の危険度 */
  hazard: 3,
  /** 8:00 で終わり */
  endTick: 4600,
  /** 6:30 に帰りのポッドの場所を予告 */
  podWarnTick: 3900,
  /** 7:00 にポッドが着き、最後の群れの予告 */
  podLandTick: 4200,
  moveCd: 2,
  digCd: 2,
  /** 叩く待ち（tick） */
  hitCd: 5,
  hpDirt: 2,
  hpRock: 5,
  hpGold: 4,
  hpHowl: 6,
  hpFill: 1,
  valGold: 3,
  valCrys: 6,
  valHowl: 12,
  bagCap: 12,
  soilCap: 6,
  playerHp: 10,
  /** 受け皿の隣で回復（/tick） */
  regen: 0.05,
  hurtInv: 5,
  lampCost: 4,
  lampR: 3.2,
  lampFuel: 60,
  depotR: 3.2,
  podR: 2.5,
  /** 帰りのポッドは自分からこれ以上離れた所に着く */
  podFar: 18,
  /** 最後の群れの予告（tick） */
  finalWarn: 100,
  flareR: 4.5,
  flareTicks: 100,
  flareStun: 50,
  flareMax: 3,
  flareRegen: 600,
  drillCost: 12,
  drillMax: 3,
  drillTicks: 60,
  drillBuf: 8,
  /** 動いている掘り機 1 台の騒ぎ（/tick） */
  drillNoise: 0.03,
  /** 時間で溜まる騒ぎ（/tick） */
  noiseTime: 0.05,
  noiseDirt: 0.15,
  noiseRock: 0.25,
  noiseGold: 1,
  noiseHowl: 60,
  noiseMax: 100,
  /** 群れの最中にうなり鉱を掘ると足される虫 */
  howlAdd: 3,
  warnTicks: 200,
  spawnEvery: 2,
  swBase: 5,
  swGrow: 2.5,
  fightMax: 500,
  finalMul: 1.6,
  /** 群れが始まってからの何回目で大きな虫が混ざるか */
  chargerFrom: 2,
  bugHp: 4,
  bugMoveT: 5,
  chewDirt: 50,
  chewRock: 150,
  chewFill: 120,
  /** 照らされたマスでは遅くなる（進みが 1/litSlow） */
  litSlow: 2.5,
  /** 照らされたマスで焼ける（hp/tick） */
  burn: 0.025,
  /** 焼ける虫 1 体が照明の燃料を減らす（/tick） */
  drain: 0.1,
  biteT: 10,
  /** 照らされたマスの虫は噛むのが遅い（間隔 ×） */
  litBite: 1.6,
  /** 暗い所に居続けると闇から虫（tick、危険度で割る） */
  darkMax: 100,
  lurkHp: 2,
  /** 乗れなかった・倒れた時に残る割合（危険度 3 の値） */
  leftK: 0.35,
  /** 危険度が 1 上がるごとに残る割合が減る（v0.2.0、危険度 5 は 0.05） */
  leftSlope: 0.15,
  /** 群れが去ると巣穴のまわりに露出する巣の琥珀のマス（v0.2.0、0 で無し） */
  amber: 3,
  /** 巣の琥珀の値打ちと硬さ */
  valAmber: 6,
  hpAmber: 4,
  /** 何回目の群れから琥珀が 1 マスずつ増えるか（後の群れほど多い） */
  amberGrow: 1,
  /** 闇の虫が噛むと袋から鉱石を 1 個奪って闇へ逃げる（v0.2.0、0 で無し） */
  lurkSteal: 1,
  /** 危険度が 1 上がるごとに騒ぎ（時間・掘る・掘り機）の溜まり方が増える割合（v0.2.0、0 で無し。うなり鉱は別） */
  noiseHazK: 0.25,
  /** 暗い所（自分の足元が照らされていない）で掘ると手元が見えず遅い（掘る待ち +tick、v0.2.0、0 で無し） */
  darkDig: 2,
  /** 照らされたマスで叩くと何倍 */
  litHit: 2,
  /** 受け皿の隣（8 マス）に来た群れの虫は受け皿をかじる: 1 回 ¥gnaw×危険度の噛む強さ（v0.3.0、0 で無し） */
  gnaw: 2,
  /** 最後の群れの数の上限（v0.3.0、危険度 5 の崖を削る） */
  finalCap: 10,
  /** 群れの回数で数が伸びるのは何回目まで（v0.3.0） */
  growCap: 2,
  /** 群れの虫の噛む強さに足す（v0.3.0、危険度の表に足す。闇の虫は足さない） */
  swarmBite: 0.5,
};
export type Tune = typeof TUNE;
const DEFAULT_TUNE: Tune = { ...TUNE };

/** 危険度の表（Deep Rock Galactic のハザード表の形だけ借りる。1〜5） */
export const HAZ = {
  bonus: [0.25, 0.5, 0.75, 1.0, 1.33],
  count: [0.5, 0.75, 1.0, 1.4, 1.9],
  dmg: [0.5, 0.75, 1.0, 1.6, 2.4],
  hp: [0.7, 1.0, 1.1, 1.2, 1.3],
  spd: [0.8, 0.9, 1.0, 1.1, 1.25],
  ambush: [0.6, 0.8, 1.0, 1.3, 1.7],
};
export const HAZ_NAME = ['', '低い', 'ほどほど', '危ない', 'とても危ない', '命がけ'];

export function multOf(h: number): number {
  return 1 + HAZ.bonus[h - 1];
}

/** 前の版に戻す（?preset=…）。v01 = v0.1.0 */
export const PRESETS: Record<string, Partial<Tune>> = {
  v02: { swarmBite: 0, gnaw: 0, finalCap: 99, growCap: 99, amber: 5, valAmber: 8, flareStun: 30 },
  v01: { swarmBite: 0, gnaw: 0, finalCap: 99, growCap: 99, valAmber: 8, flareStun: 30, darkMax: 220, darkDig: 0, noiseHazK: 0, leftK: 0.4, leftSlope: 0, amber: 0, lurkSteal: 0, endTick: 4800, podFar: 14, lampCost: 6 },
};
export function applyPreset(name: string | null | undefined): void {
  Object.assign(TUNE, DEFAULT_TUNE);
  if (!name) return;
  const p = PRESETS[name];
  if (p) Object.assign(TUNE, p);
}

/** 騒ぎの溜まり方の倍率（危険度で上がる） */
export function noiseOf(h: number): number {
  return Math.max(0.1, 1 + TUNE.noiseHazK * (h - 3));
}

/** 倒れた・置いていかれた時に受け皿から残る割合（危険度で下がる） */
export function leftOf(h: number): number {
  return Math.max(0, Math.min(1, TUNE.leftK - TUNE.leftSlope * (h - 3)));
}

export const idx = (x: number, y: number): number => y * TUNE.W + x;

export function hpOf(t: number): number {
  switch (t) {
    case T.DIRT:
      return TUNE.hpDirt;
    case T.ROCK:
      return TUNE.hpRock;
    case T.GOLD:
      return TUNE.hpGold;
    case T.HOWL:
      return TUNE.hpHowl;
    case T.FILL:
      return TUNE.hpFill;
    case T.AMBER:
      return TUNE.hpAmber;
    default:
      return Infinity;
  }
}

export function bagCount(b: Bag): number {
  return b.gold + b.crys + b.howl + (b.amber ?? 0);
}
export function bagValue(b: Bag): number {
  return b.gold * TUNE.valGold + b.crys * TUNE.valCrys + b.howl * TUNE.valHowl + (b.amber ?? 0) * TUNE.valAmber;
}

/** 群れの数（index 回目、final は最後の群れ） */
export function swarmSize(index: number, h: number, final: boolean): number {
  const n = Math.max(1, Math.round((TUNE.swBase + TUNE.swGrow * Math.min(index, TUNE.growCap)) * HAZ.count[h - 1] * (final ? TUNE.finalMul : 1)));
  return final ? Math.min(n, TUNE.finalCap) : n;
}

/** 虫が入るのにかかる tick（Infinity は通れない）。照らされた空洞は遠回りしたがる */
export function bugEnter(t: number, lit: boolean): number {
  switch (t) {
    case T.AIR:
      return TUNE.bugMoveT * (lit ? TUNE.litSlow : 1);
    case T.DIRT:
      return TUNE.chewDirt;
    case T.FILL:
      return TUNE.chewFill;
    case T.ROCK:
    case T.GOLD:
    case T.AMBER:
      return TUNE.chewRock;
    default:
      return Infinity;
  }
}

/** 小さな二分ヒープの Dijkstra（W×H、start から各マスまでの重み）。cost(i) は i に入る重み */
export function dijkstra(W: number, H: number, start: number, cost: (i: number) => number): Float64Array {
  const n = W * H;
  const dist = new Float64Array(n).fill(Infinity);
  const heap: number[] = [];
  const hd: number[] = [];
  const push = (i: number, d: number) => {
    heap.push(i);
    hd.push(d);
    let k = heap.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (hd[p] <= hd[k]) break;
      [heap[p], heap[k]] = [heap[k], heap[p]];
      [hd[p], hd[k]] = [hd[k], hd[p]];
      k = p;
    }
  };
  const pop = (): [number, number] => {
    const top: [number, number] = [heap[0], hd[0]];
    const li = heap.pop()!;
    const ld = hd.pop()!;
    if (heap.length) {
      heap[0] = li;
      hd[0] = ld;
      let k = 0;
      for (;;) {
        const l = k * 2 + 1;
        const r = l + 1;
        let m = k;
        if (l < heap.length && hd[l] < hd[m]) m = l;
        if (r < heap.length && hd[r] < hd[m]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        [hd[m], hd[k]] = [hd[k], hd[m]];
        k = m;
      }
    }
    return top;
  };
  dist[start] = 0;
  push(start, 0);
  while (heap.length) {
    const [u, d] = pop();
    if (d > dist[u]) continue;
    const ux = u % W;
    const uy = (u / W) | 0;
    // 逆向き: v→u に入る重み＝cost(u)
    const cu = cost(u);
    if (!Number.isFinite(cu) && u !== start) continue;
    for (const [dx, dy] of DIRS) {
      const vx = ux + dx;
      const vy = uy + dy;
      if (vx < 0 || vy < 0 || vx >= W || vy >= H) continue;
      const v = vy * W + vx;
      const nd = d + (u === start ? 1 : cu);
      if (nd < dist[v]) {
        dist[v] = nd;
        push(v, nd);
      }
    }
  }
  return dist;
}
export const DIRS: [number, number][] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

function emptyMetrics(h: number): Metrics {
  return {
    score: 0,
    banked: 0,
    mult: multOf(h),
    hazard: h,
    boarded: false,
    died: false,
    swarms: 0,
    firstSwarmTick: -1,
    bugsKilled: 0,
    lamps: 0,
    fills: 0,
    flaresUsed: 0,
    drills: 0,
    drillYen: 0,
    handYen: 0,
    howlMined: 0,
    dmgTaken: 0,
    lurkers: 0,
    chewed: 0,
    fillsChewed: 0,
    burned: 0,
    darkSec: 0,
    bitesLit: 0,
    bitesDark: 0,
    stolen: 0,
    amberYen: 0,
    amberShown: 0,
    gnawed: 0,
  };
}

export class Game {
  readonly seed: number;
  private s: GameState;
  private rng: Rng;
  private nextId = 1;
  private pendingFinal = false;
  /** 前の tick の出来事（描画が拾う） */
  ev: GameEvent[] = [];

  constructor(seed: number, hazard = TUNE.hazard) {
    this.seed = seed;
    this.rng = mulberry32(seed * 7919 + 17);
    const h = Math.max(1, Math.min(5, Math.round(hazard)));
    const W = TUNE.W;
    const H = TUNE.H;
    const grid = new Array<number>(W * H).fill(T.DIRT);
    const depot = { x: Math.floor(W / 2), y: 3 };
    this.s = {
      seed,
      tick: 0,
      W,
      H,
      grid,
      dmg: new Array<number>(W * H).fill(0),
      lit: new Array<number>(W * H).fill(0),
      player: {
        x: depot.x - 1,
        y: depot.y,
        hp: TUNE.playerHp,
        maxHp: TUNE.playerHp,
        cd: 0,
        face: 1,
        bag: { gold: 0, crys: 0, howl: 0, amber: 0 },
        soil: 0,
        flares: TUNE.flareMax,
        flareCd: TUNE.flareRegen,
        dark: 0,
        hurt: 0,
      },
      lamps: [],
      flares: [],
      drills: [],
      bugs: [],
      nests: [],
      depot,
      swarm: { phase: 'quiet', noise: 0, n: swarmSize(0, h, false), nest: 0, timer: 0, left: 0, index: 0, final: false, called: false },
      pod: { x: -1, y: -1, state: 'none' },
      hazard: h,
      over: false,
      died: false,
      events: [],
      metrics: emptyMetrics(h),
    };
    this.genMap();
    this.computeLit();
  }

  // ─────────────── 地形を作る ───────────────

  private genMap(): void {
    const { W, H } = TUNE;
    const g = this.s.grid;
    const r = this.rng;
    // 岩の塊: 深いほど多い。乱数の場をならす
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) g[idx(x, y)] = r() < 0.12 + 0.38 * (y / H) ? T.ROCK : T.DIRT;
    for (let pass = 0; pass < 2; pass++) {
      const c = g.slice();
      for (let y = 1; y < H - 1; y++)
        for (let x = 1; x < W - 1; x++) {
          let n = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (c[idx(x + dx, y + dy)] === T.ROCK) n++;
          g[idx(x, y)] = n >= 5 ? T.ROCK : n <= 2 ? T.DIRT : c[idx(x, y)];
        }
    }
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) if (x === 0 || y === 0 || x === W - 1 || y === H - 1) g[idx(x, y)] = T.BED;
    const inStart = (x: number, y: number) => y <= 4 && Math.abs(x - this.s.depot.x) <= 4;
    const setIf = (x: number, y: number, t: number) => {
      if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1 || inStart(x, y)) return;
      g[idx(x, y)] = t;
    };
    // 暗い洞（空洞のポケット）
    for (let k = 0; k < 5; k++) {
      const cx = 3 + randInt(r, W - 6);
      const cy = 6 + randInt(r, H - 9);
      const rx = 1 + randInt(r, 2);
      const ry = 1;
      for (let dy = -ry; dy <= ry; dy++) for (let dx = -rx; dx <= rx; dx++) setIf(cx + dx, cy + dy, T.AIR);
    }
    // 金鉱の塊（深いほど多い）
    for (let k = 0; k < 15; k++) {
      let x = 2 + randInt(r, W - 4);
      let y = 4 + Math.floor(Math.sqrt(r()) * (H - 6));
      const n = 3 + randInt(r, 3);
      for (let i = 0; i < n; i++) {
        setIf(x, y, T.GOLD);
        const d = randInt(r, 4);
        x += [0, 1, 0, -1][d];
        y += [-1, 0, 1, 0][d];
      }
    }
    // 硬い結晶の鉱脈（深く・岩に包まれる）＝照らした掘り機だけが取る
    for (let k = 0; k < 4; k++) {
      let x = 3 + randInt(r, W - 6);
      let y = 10 + randInt(r, H - 12);
      const cells: [number, number][] = [];
      const n = 5 + randInt(r, 3);
      for (let i = 0; i < n * 3 && cells.length < n; i++) {
        if (x >= 2 && y >= 9 && x < W - 2 && y < H - 2 && !inStart(x, y)) {
          if (g[idx(x, y)] !== T.CRYS) cells.push([x, y]);
          g[idx(x, y)] = T.CRYS;
        }
        const d = randInt(r, 4);
        x = Math.max(2, Math.min(W - 3, x + [0, 1, 0, -1][d]));
        y = Math.max(9, Math.min(H - 3, y + [-1, 0, 1, 0][d]));
      }
      for (const [cx, cy] of cells)
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const t = g[idx(cx + dx, cy + dy)];
            if (t === T.DIRT || t === T.AIR) setIf(cx + dx, cy + dy, T.ROCK);
          }
    }
    // うなり鉱（掘ると群れを呼ぶ）
    for (let k = 0; k < 4; k++) {
      for (let tries = 0; tries < 20; tries++) {
        const x = 2 + randInt(r, W - 4);
        const y = 7 + randInt(r, H - 9);
        const t = g[idx(x, y)];
        if (t === T.DIRT || t === T.ROCK) {
          setIf(x, y, T.HOWL);
          break;
        }
      }
    }
    // 巣穴: 左の壁・右の壁・底
    const nests = [
      { x: 1, y: 11 + randInt(r, 5) },
      { x: W - 2, y: 9 + randInt(r, 5) },
      { x: 8 + randInt(r, W - 16), y: H - 2 },
    ];
    for (const n of nests) {
      g[idx(n.x, n.y)] = T.NEST;
      const ix = n.x === 1 ? 1 : n.x === W - 2 ? -1 : 0;
      const iy = n.y === H - 2 ? -1 : 0;
      setIf(n.x + ix, n.y + iy, T.AIR);
      setIf(n.x + 2 * ix, n.y + 2 * iy, T.AIR);
    }
    this.s.nests = nests;
    // 降りた所（受け皿のまわり）は空洞
    for (let y = 2; y <= 3; y++) for (let x = this.s.depot.x - 2; x <= this.s.depot.x + 2; x++) g[idx(x, y)] = T.AIR;
  }

  // ─────────────── 読み出し ───────────────

  get over(): boolean {
    return this.s.over;
  }
  /** 中身をそのまま返す（ボット・描画用、書き換えないこと） */
  peek(): GameState {
    return this.s;
  }
  getState(): GameState {
    return JSON.parse(JSON.stringify(this.s));
  }

  private emit(kind: GameEvent['kind'], x: number, y: number, v?: number, str?: string): void {
    const e: GameEvent = { kind, x, y };
    if (v !== undefined) e.v = v;
    if (str !== undefined) e.s = str;
    this.s.events.push(e);
  }

  private bugAt(x: number, y: number): Bug | undefined {
    return this.s.bugs.find((b) => b.x === x && b.y === y && b.hp > 0);
  }

  /** 金鉱を袋から先に払い、足りない分を受け皿から。払えなければ false */
  private pay(yen: number): boolean {
    const p = this.s.player;
    const m = this.s.metrics;
    const fromBag = Math.min(p.bag.gold, Math.ceil(yen / TUNE.valGold));
    const rest = yen - fromBag * TUNE.valGold;
    if (rest > m.banked + 1e-9) return false;
    p.bag.gold -= fromBag;
    if (rest > 0) m.banked -= rest;
    return true;
  }

  // ─────────────── 1 tick ───────────────

  step(a: Action = { type: 'wait' }): void {
    const s = this.s;
    if (s.over) return;
    s.events = [];
    s.tick++;
    const p = s.player;
    if (p.cd > 0) p.cd--;
    if (p.hurt > 0) p.hurt--;
    if (p.flares < TUNE.flareMax && --p.flareCd <= 0) {
      p.flares++;
      p.flareCd = TUNE.flareRegen;
    }
    this.act(a);
    // 照明弾
    for (const f of s.flares) f.t--;
    s.flares = s.flares.filter((f) => f.t > 0);
    this.computeLit();
    this.updateDrills();
    this.updatePod();
    this.updateSwarm();
    this.updateBugs();
    this.updateDark();
    this.bank();
    if (Math.max(Math.abs(p.x - s.depot.x), Math.abs(p.y - s.depot.y)) <= 1) p.hp = Math.min(p.maxHp, p.hp + TUNE.regen);
    if (!s.over && p.hp <= 0) {
      s.over = true;
      s.died = true;
      s.metrics.died = true;
      this.emit('down', p.x, p.y, bagValue(p.bag));
    }
    if (!s.over && s.tick >= TUNE.endTick) {
      s.over = true;
      this.emit('left', p.x, p.y);
    }
    const m = s.metrics;
    m.score = m.banked * m.mult * (m.boarded ? 1 : s.over ? leftOf(s.hazard) : 1);
    this.ev = s.events;
  }

  private act(a: Action): void {
    const s = this.s;
    const p = s.player;
    const g = s.grid;
    const m = s.metrics;
    switch (a.type) {
      case 'move': {
        if (p.cd > 0) return;
        const dx = Math.sign(a.dx);
        const dy = dx ? 0 : Math.sign(a.dy);
        if (!dx && !dy) return;
        if (dx) p.face = dx;
        const nx = p.x + dx;
        const ny = p.y + dy;
        if (nx < 0 || ny < 0 || nx >= s.W || ny >= s.H) return;
        const i = idx(nx, ny);
        const bug = this.bugAt(nx, ny);
        if (bug) {
          const d = s.lit[i] ? TUNE.litHit : 1;
          bug.hp -= d;
          bug.stun = Math.max(bug.stun, 3);
          p.cd = TUNE.hitCd;
          this.emit('bugHit', nx, ny, d);
          if (bug.hp <= 0) this.killBug(bug, false);
          return;
        }
        const t = g[i];
        if (t === T.AIR) {
          p.x = nx;
          p.y = ny;
          p.cd = TUNE.moveCd;
          if (s.pod.state === 'landed' && nx === s.pod.x && ny === s.pod.y) this.board();
          return;
        }
        p.cd = TUNE.digCd + (s.lit[idx(p.x, p.y)] ? 0 : TUNE.darkDig);
        const hp = hpOf(t);
        if (!Number.isFinite(hp)) {
          this.emit('hit', nx, ny, -1, t === T.CRYS ? 'hard' : 'bed');
          return;
        }
        const ore = t === T.GOLD || t === T.HOWL || t === T.AMBER;
        if (ore && bagCount(p.bag) >= TUNE.bagCap && s.dmg[i] + 1 >= hp) {
          this.emit('bagFull', nx, ny);
          return;
        }
        s.dmg[i]++;
        if (s.dmg[i] < hp) {
          this.emit('hit', nx, ny, t);
          return;
        }
        g[i] = T.AIR;
        s.dmg[i] = 0;
        this.emit('break', nx, ny, t);
        if (t === T.DIRT || t === T.FILL) {
          p.soil = Math.min(TUNE.soilCap, p.soil + 1);
          if (t === T.DIRT) this.addNoise(TUNE.noiseDirt);
        } else if (t === T.ROCK) this.addNoise(TUNE.noiseRock);
        else if (t === T.GOLD) {
          p.bag.gold++;
          m.handYen += TUNE.valGold;
          this.addNoise(TUNE.noiseGold);
          this.emit('ore', nx, ny, TUNE.valGold, 'gold');
        } else if (t === T.AMBER) {
          p.bag.amber++;
          m.handYen += TUNE.valAmber;
          m.amberYen += TUNE.valAmber;
          this.addNoise(TUNE.noiseGold);
          this.emit('ore', nx, ny, TUNE.valAmber, 'amber');
        } else if (t === T.HOWL) {
          p.bag.howl++;
          m.handYen += TUNE.valHowl;
          m.howlMined++;
          this.emit('ore', nx, ny, TUNE.valHowl, 'howl');
          this.emit('howl', nx, ny);
          const sw = s.swarm;
          if (sw.phase === 'quiet') {
            this.addNoise(TUNE.noiseHowl, true);
            if (sw.phase !== 'quiet') sw.called = true;
          } else if (sw.phase === 'warn') sw.n += TUNE.howlAdd;
          else sw.left += TUNE.howlAdd;
        }
        return;
      }
      case 'lamp': {
        if (s.lamps.some((l) => l.x === p.x && l.y === p.y)) return;
        if (!this.pay(TUNE.lampCost)) return;
        s.lamps.push({ id: this.nextId++, x: p.x, y: p.y, fuel: TUNE.lampFuel });
        m.lamps++;
        this.emit('lamp', p.x, p.y);
        return;
      }
      case 'fill': {
        const dx = Math.sign(a.dx);
        const dy = dx ? 0 : Math.sign(a.dy);
        if (!dx && !dy) return;
        const nx = p.x + dx;
        const ny = p.y + dy;
        if (nx < 1 || ny < 1 || nx >= s.W - 1 || ny >= s.H - 1) return;
        if (p.soil < 1 || g[idx(nx, ny)] !== T.AIR || this.bugAt(nx, ny)) return;
        if (Math.max(Math.abs(nx - s.depot.x), Math.abs(ny - s.depot.y)) <= 0) return;
        if (s.lamps.some((l) => l.x === nx && l.y === ny) || s.drills.some((d) => d.x === nx && d.y === ny)) return;
        if (s.pod.state === 'landed' && nx === s.pod.x && ny === s.pod.y) return;
        g[idx(nx, ny)] = T.FILL;
        s.dmg[idx(nx, ny)] = 0;
        p.soil--;
        m.fills++;
        this.emit('fill', nx, ny);
        return;
      }
      case 'flare': {
        if (p.flares < 1) return;
        p.flares--;
        s.flares.push({ id: this.nextId++, x: p.x, y: p.y, t: TUNE.flareTicks });
        m.flaresUsed++;
        for (const b of s.bugs) if (Math.hypot(b.x - p.x, b.y - p.y) <= TUNE.flareR) b.stun = Math.max(b.stun, TUNE.flareStun);
        this.emit('flare', p.x, p.y);
        return;
      }
      case 'drill': {
        if (s.drills.length >= TUNE.drillMax) return;
        if (s.drills.some((d) => d.x === p.x && d.y === p.y)) return;
        if (!this.crysNear(p.x, p.y)) return;
        if (!this.pay(TUNE.drillCost)) return;
        s.drills.push({ id: this.nextId++, x: p.x, y: p.y, buf: 0, prog: 0, tx: -1, ty: -1, on: false });
        m.drills++;
        this.emit('drill', p.x, p.y);
        return;
      }
      default:
        return;
    }
  }

  /** (x,y) のまわり 8 マスの硬い結晶（無ければ null） */
  crysNear(x: number, y: number): [number, number] | null {
    const g = this.s.grid;
    for (const [dx, dy] of [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
      [1, -1],
      [1, 1],
      [-1, 1],
      [-1, -1],
    ]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < TUNE.W && ny < TUNE.H && g[idx(nx, ny)] === T.CRYS) return [nx, ny];
    }
    return null;
  }

  private addNoise(v: number, raw = false): void {
    const sw = this.s.swarm;
    if (sw.phase !== 'quiet') return;
    sw.noise += raw ? v : v * noiseOf(this.s.hazard);
    if (sw.noise >= TUNE.noiseMax) this.startWarn(false, TUNE.warnTicks);
  }

  private startWarn(final: boolean, ticks: number): void {
    const s = this.s;
    const sw = s.swarm;
    sw.phase = 'warn';
    sw.final = final;
    sw.called = false;
    sw.timer = ticks;
    sw.noise = TUNE.noiseMax;
    sw.n = swarmSize(sw.index, s.hazard, final);
    sw.nest = randInt(this.rng, s.nests.length);
    const n = s.nests[sw.nest];
    this.emit('warn', n.x, n.y, sw.n, final ? 'final' : '');
  }

  private killBug(b: Bug, burned: boolean): void {
    b.hp = 0;
    this.s.metrics.bugsKilled++;
    if (burned) this.s.metrics.burned++;
    this.emit(burned ? 'burn' : 'bugDie', b.x, b.y, b.kind === 'charger' ? 2 : 1);
  }

  computeLit(): void {
    const s = this.s;
    const { W, H } = s;
    const lit = s.lit;
    lit.fill(0);
    const src: [number, number, number][] = [[s.depot.x, s.depot.y, TUNE.depotR]];
    for (const l of s.lamps) src.push([l.x, l.y, TUNE.lampR]);
    for (const f of s.flares) src.push([f.x, f.y, TUNE.flareR]);
    if (s.pod.state === 'landed') src.push([s.pod.x, s.pod.y, TUNE.podR]);
    for (const [sx, sy, r] of src) {
      const R = Math.ceil(r);
      for (let y = Math.max(0, sy - R); y <= Math.min(H - 1, sy + R); y++)
        for (let x = Math.max(0, sx - R); x <= Math.min(W - 1, sx + R); x++) if ((x - sx) ** 2 + (y - sy) ** 2 <= r * r) lit[y * W + x] = 1;
    }
  }

  private updateDrills(): void {
    const s = this.s;
    const g = s.grid;
    for (const d of s.drills) {
      d.on = false;
      if (d.buf >= TUNE.drillBuf) continue;
      if (d.tx < 0 || g[idx(d.tx, d.ty)] !== T.CRYS) {
        const c = this.crysNear(d.x, d.y);
        if (!c) {
          d.tx = d.ty = -1;
          continue;
        }
        [d.tx, d.ty] = c;
        d.prog = 0;
      }
      if (!s.lit[idx(d.x, d.y)]) continue;
      d.on = true;
      d.prog++;
      if (s.swarm.phase === 'quiet') {
        s.swarm.noise += TUNE.drillNoise * noiseOf(s.hazard);
        if (s.swarm.noise >= TUNE.noiseMax) this.startWarn(false, TUNE.warnTicks);
      }
      if (d.prog >= TUNE.drillTicks) {
        g[idx(d.tx, d.ty)] = T.AIR;
        d.buf++;
        d.prog = 0;
        s.metrics.drillYen += TUNE.valCrys;
        this.emit('drillOre', d.tx, d.ty, TUNE.valCrys);
        d.tx = d.ty = -1;
      }
    }
    // 回収: 掘り機の隣（8 マス）に立つと袋へ
    const p = s.player;
    for (const d of s.drills) {
      if (d.buf <= 0 || Math.max(Math.abs(d.x - p.x), Math.abs(d.y - p.y)) > 1) continue;
      const room = TUNE.bagCap - bagCount(p.bag);
      const k = Math.min(room, d.buf);
      if (k <= 0) continue;
      d.buf -= k;
      p.bag.crys += k;
      this.emit('collect', d.x, d.y, k * TUNE.valCrys);
    }
  }

  private updatePod(): void {
    const s = this.s;
    if (s.tick === TUNE.podWarnTick) {
      // 着く場所は着くまで分からない（受け皿から離れた上の方）
      s.pod = { x: -1, y: -1, state: 'coming' };
      this.emit('podWarn', s.depot.x, s.depot.y);
    }
    if (s.tick === TUNE.podLandTick) {
      const { W } = s;
      let x = 0;
      let y = 0;
      // 自分から遠い所（マンハッタンで podFar 以上）
      const p = s.player;
      for (let k = 0; k < 60; k++) {
        x = 2 + randInt(this.rng, W - 4);
        y = 2 + randInt(this.rng, s.H - 6);
        if (Math.abs(x - p.x) + Math.abs(y - p.y) >= TUNE.podFar && Math.abs(x - s.depot.x) >= 4) break;
      }
      s.pod = { x, y, state: 'landed' };
      const g = s.grid;
      for (let dy = -1; dy <= 0; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const i = idx(s.pod.x + dx, s.pod.y + dy);
          if (g[i] !== T.BED && g[i] !== T.NEST) g[i] = T.AIR;
        }
      s.bugs = s.bugs.filter((b) => !(b.x === s.pod.x && b.y === s.pod.y));
      this.emit('podLand', s.pod.x, s.pod.y);
      if (s.swarm.phase === 'quiet') this.startWarn(true, TUNE.finalWarn);
      else this.pendingFinal = true;
      if (s.player.x === s.pod.x && s.player.y === s.pod.y) this.board();
    }
  }

  private board(): void {
    const s = this.s;
    const p = s.player;
    const v = bagValue(p.bag);
    s.metrics.banked += v;
    p.bag = { gold: 0, crys: 0, howl: 0, amber: 0 };
    s.metrics.boarded = true;
    s.over = true;
    this.emit('board', p.x, p.y, s.metrics.banked);
  }

  private bank(): void {
    const s = this.s;
    const p = s.player;
    if (Math.max(Math.abs(p.x - s.depot.x), Math.abs(p.y - s.depot.y)) > 1) return;
    const v = bagValue(p.bag);
    if (v <= 0) return;
    s.metrics.banked += v;
    p.bag = { gold: 0, crys: 0, howl: 0, amber: 0 };
    this.emit('bank', s.depot.x, s.depot.y, v);
  }

  private updateSwarm(): void {
    const s = this.s;
    const sw = s.swarm;
    switch (sw.phase) {
      case 'quiet':
        sw.noise += TUNE.noiseTime * noiseOf(s.hazard);
        if (sw.noise >= TUNE.noiseMax) this.startWarn(false, TUNE.warnTicks);
        break;
      case 'warn':
        if (--sw.timer <= 0) {
          sw.phase = 'spawn';
          sw.left = sw.n;
          sw.timer = 0;
          s.metrics.swarms++;
          if (s.metrics.firstSwarmTick < 0) s.metrics.firstSwarmTick = s.tick;
          const n = s.nests[sw.nest];
          this.emit('swarm', n.x, n.y, sw.n, sw.final ? 'final' : '');
        }
        break;
      case 'spawn':
        if (++sw.timer >= TUNE.spawnEvery) {
          sw.timer = 0;
          const n = s.nests[sw.nest];
          const k = sw.n - sw.left;
          const kind: BugKind = sw.index >= TUNE.chargerFrom && k % 4 === 3 ? 'charger' : 'mite';
          this.spawnBug(kind, n.x, n.y, true);
          if (--sw.left <= 0) {
            sw.phase = 'fight';
            sw.timer = TUNE.fightMax;
          }
        }
        break;
      case 'fight': {
        sw.timer--;
        if (sw.left > 0) {
          // 群れの最中に呼んだ分
          const n = s.nests[sw.nest];
          this.spawnBug('mite', n.x, n.y, true);
          sw.left--;
        }
        const alive = s.bugs.some((b) => b.swarm && b.hp > 0);
        if (!alive || sw.timer <= 0) {
          s.bugs = s.bugs.filter((b) => !b.swarm);
          this.emit('swarmEnd', s.player.x, s.player.y, sw.index);
          if (!sw.final) this.exposeAmber(sw.nest, sw.index);
          sw.phase = 'quiet';
          sw.noise = 0;
          sw.index++;
          sw.final = false;
          sw.n = swarmSize(sw.index, s.hazard, false);
          if (this.pendingFinal) {
            this.pendingFinal = false;
            this.startWarn(true, 100);
          }
        }
        break;
      }
    }
  }

  /** 群れが去った巣穴のまわり（虫が噛み進んだ跡）に巣の琥珀が露出する。後の群れほど多い */
  private exposeAmber(nest: number, index: number): void {
    const s = this.s;
    if (TUNE.amber <= 0) return;
    const n = s.nests[nest];
    const g = s.grid;
    const want = TUNE.amber + Math.floor(index * TUNE.amberGrow);
    const ix = n.x === 1 ? 1 : n.x === s.W - 2 ? -1 : 0;
    const iy = n.y === s.H - 2 ? -1 : 0;
    let x = n.x + ix * 2;
    let y = n.y + iy * 2;
    let put = 0;
    for (let k = 0; k < want * 6 && put < want; k++) {
      const i = idx(x, y);
      const t = g[i];
      if ((t === T.DIRT || t === T.ROCK || t === T.AIR) && !(x === s.player.x && y === s.player.y) && !this.bugAt(x, y)) {
        g[i] = T.AMBER;
        s.dmg[i] = 0;
        put++;
        this.emit('amber', x, y);
      }
      const d = randInt(this.rng, 4);
      x = Math.max(2, Math.min(s.W - 3, x + [0, 1, 0, -1][d] + (k % 3 === 0 ? ix : 0)));
      y = Math.max(5, Math.min(s.H - 2, y + [-1, 0, 1, 0][d] + (k % 3 === 0 ? iy : 0)));
    }
    s.metrics.amberShown += put;
  }

  private spawnBug(kind: BugKind, x: number, y: number, swarm: boolean): void {
    const h = this.s.hazard;
    const base = kind === 'lurk' ? TUNE.lurkHp : TUNE.bugHp * (kind === 'charger' ? 3 : 1);
    const hp = base * HAZ.hp[h - 1];
    this.s.bugs.push({ id: this.nextId++, kind, x, y, hp, maxHp: hp, prog: 0, nx: x, ny: y, acd: TUNE.biteT, stun: 0, swarm, face: 1 });
  }

  private updateBugs(): void {
    const s = this.s;
    if (!s.bugs.length) return;
    const { W, H } = s;
    const p = s.player;
    const g = s.grid;
    const lit = s.lit;
    const h = s.hazard;
    const dist = dijkstra(W, H, idx(p.x, p.y), (i) => bugEnter(g[i], !!lit[i]));
    for (const b of s.bugs) {
      if (b.hp <= 0) continue;
      const bi = idx(b.x, b.y);
      if (lit[bi]) {
        b.hp -= TUNE.burn;
        for (const l of s.lamps) if ((l.x - b.x) ** 2 + (l.y - b.y) ** 2 <= TUNE.lampR * TUNE.lampR) l.fuel -= TUNE.drain;
        if (b.hp <= 0) {
          this.killBug(b, true);
          continue;
        }
      }
      if (b.stun > 0) {
        b.stun--;
        continue;
      }
      const atDepot = b.swarm && TUNE.gnaw > 0 && Math.max(Math.abs(b.x - s.depot.x), Math.abs(b.y - s.depot.y)) <= 1;
      if (Math.abs(b.x - p.x) + Math.abs(b.y - p.y) <= 1) {
        if (b.x !== p.x) b.face = p.x > b.x ? 1 : -1;
        if (--b.acd <= 0) {
          b.acd = Math.round(TUNE.biteT * (lit[bi] ? TUNE.litBite : 1));
          if (atDepot) this.gnaw(b);
          if (p.hurt <= 0) {
            const d = (HAZ.dmg[h - 1] + (b.swarm ? TUNE.swarmBite : 0)) * (b.kind === 'charger' ? 2 : 1);
            p.hp -= d;
            p.hurt = TUNE.hurtInv;
            s.metrics.dmgTaken += d;
            if (lit[idx(p.x, p.y)]) s.metrics.bitesLit++;
            else s.metrics.bitesDark++;
            this.emit('bite', p.x, p.y, d);
            if (b.kind === 'lurk' && TUNE.lurkSteal > 0 && this.steal(b)) continue;
          }
        }
        continue;
      }
      // 受け皿の隣まで来た群れの虫は、自分が離れていても受け皿をかじる（v0.3.0）
      if (atDepot && s.metrics.banked > 0) {
        if (b.x !== s.depot.x) b.face = s.depot.x > b.x ? 1 : -1;
        if (--b.acd <= 0) {
          b.acd = Math.round(TUNE.biteT * (lit[bi] ? TUNE.litBite : 1));
          this.gnaw(b);
        }
        continue;
      }
      // 次のマス
      let best = -1;
      let bd = Infinity;
      for (const [dx, dy] of DIRS) {
        const nx = b.x + dx;
        const ny = b.y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        const c = dist[ni] + bugEnter(g[ni], !!lit[ni]);
        if (c < bd) {
          bd = c;
          best = ni;
        }
      }
      if (best < 0 || !Number.isFinite(bd)) continue;
      const tx = best % W;
      const ty = (best / W) | 0;
      if (tx !== b.nx || ty !== b.ny) {
        b.nx = tx;
        b.ny = ty;
        b.prog = 0;
      }
      if (tx !== b.x) b.face = tx > b.x ? 1 : -1;
      const sp = HAZ.spd[h - 1] * (b.kind === 'charger' ? 0.67 : b.kind === 'lurk' ? 0.8 : 1);
      const t = g[best];
      // 照らされたマスにいる虫は噛み破るのも遅い
      b.prog += t !== T.AIR && lit[bi] ? sp / TUNE.litSlow : sp;
      if (t === T.AIR) {
        if (b.prog >= TUNE.bugMoveT * (lit[best] || lit[bi] ? TUNE.litSlow : 1)) {
          if (tx === p.x && ty === p.y) continue;
          b.x = tx;
          b.y = ty;
          b.prog = 0;
        }
      } else if (b.prog >= bugEnter(t, false)) {
        g[best] = T.AIR;
        s.dmg[best] = 0;
        b.prog = 0;
        s.metrics.chewed++;
        if (t === T.FILL) s.metrics.fillsChewed++;
        this.emit('chew', tx, ty, t);
      }
    }
    s.bugs = s.bugs.filter((b) => b.hp > 0);
    const before = s.lamps.length;
    for (const l of s.lamps) if (l.fuel <= 0) this.emit('lampOut', l.x, l.y);
    s.lamps = s.lamps.filter((l) => l.fuel > 0);
    if (s.lamps.length !== before) this.computeLit();
  }

  /** 群れの虫が受け皿をかじる（受け皿の額が減る） */
  private gnaw(b: Bug): void {
    const s = this.s;
    const v = Math.min(s.metrics.banked, TUNE.gnaw * HAZ.dmg[s.hazard - 1] * (b.kind === 'charger' ? 2 : 1));
    if (v <= 0) return;
    s.metrics.banked -= v;
    s.metrics.gnawed += v;
    this.emit('gnaw', b.x, b.y, v);
  }

  /** 闇の虫が袋から一番高い鉱石を 1 個奪って闇へ逃げる。奪えたら true（虫は消える） */
  private steal(b: Bug): boolean {
    const s = this.s;
    const bag = s.player.bag;
    const order: [keyof typeof bag, number][] = [
      ['howl', TUNE.valHowl],
      ['amber', TUNE.valAmber],
      ['crys', TUNE.valCrys],
      ['gold', TUNE.valGold],
    ];
    for (const [k, v] of order) {
      if (bag[k] > 0) {
        bag[k]--;
        s.metrics.stolen += v;
        b.hp = 0;
        this.emit('steal', b.x, b.y, v, k);
        return true;
      }
    }
    return false;
  }

  private updateDark(): void {
    const s = this.s;
    const p = s.player;
    const i = idx(p.x, p.y);
    if (s.lit[i]) {
      p.dark = Math.max(0, p.dark - 3);
      return;
    }
    p.dark++;
    s.metrics.darkSec += 0.1;
    if (p.dark < TUNE.darkMax / HAZ.ambush[s.hazard - 1]) return;
    p.dark = 0;
    // 闇から虫: 近くの暗い空洞か、近くの土から
    const cand: number[] = [];
    const cand2: number[] = [];
    for (let y = Math.max(1, p.y - 3); y <= Math.min(s.H - 2, p.y + 3); y++)
      for (let x = Math.max(1, p.x - 3); x <= Math.min(s.W - 2, p.x + 3); x++) {
        const d = Math.abs(x - p.x) + Math.abs(y - p.y);
        if (d < 2 || d > 3) continue;
        const j = idx(x, y);
        if (s.lit[j]) continue;
        if (s.grid[j] === T.AIR && !this.bugAt(x, y)) cand.push(j);
        else if (s.grid[j] === T.DIRT) cand2.push(j);
      }
    const pool = cand.length ? cand : cand2;
    if (!pool.length) return;
    const j = pool[randInt(this.rng, pool.length)];
    s.grid[j] = T.AIR;
    s.dmg[j] = 0;
    this.spawnBug('lurk', j % s.W, (j / s.W) | 0, false);
    s.metrics.lurkers++;
    this.emit('lurk', j % s.W, (j / s.W) | 0);
  }
}

/** 今うなり鉱を掘ると何が起きるか（予告の一文に使う） */
export function howlForecast(s: GameState): { n: number; sec: number; now: boolean } {
  const sw = s.swarm;
  if (sw.phase === 'quiet') {
    const now = sw.noise + TUNE.noiseHowl >= TUNE.noiseMax;
    const n = swarmSize(sw.index, s.hazard, false);
    const sec = now ? TUNE.warnTicks / 10 : Math.round((TUNE.noiseMax - sw.noise - TUNE.noiseHowl) / (TUNE.noiseTime * noiseOf(s.hazard) * 10) + TUNE.warnTicks / 10);
    return { n, sec, now };
  }
  return { n: TUNE.howlAdd, sec: sw.phase === 'warn' ? Math.ceil(sw.timer / 10) : 0, now: true };
}
