import { mulberry32, randInt, type Rng } from './rng';
import {
  H,
  type Budget,
  type LineInfo,
  ORES,
  W,
  type Action,
  type Building,
  type GameEvent,
  type GameState,
  type Kind,
  type Order,
  type Ore,
  type Tile,
  type VeinInfo,
} from './types';

/**
 * 061-mining-flowvein（掘った鉱石が自分で流れる鉱脈）
 * 手で掘り始め、ドリルとベルトでコアへ流し、予告された打ち上げの注文を締め切りまでにロケットへ積む。
 * コアには容量の上限があり、満杯になるとベルトが詰まりドリルが止まる＝「今使う（置く）か、送る（積む）か」。
 * 鉱脈は掘ると尽きるので、流れが途切れる前に次の鉱脈へ線を延ばす。
 */
export const TUNE = {
  /** 0 でコアの容量の上限なし（対照） */
  capOn: 1,
  cap0: 60,
  capUp: 60,
  boxCap: 30,
  /** 倉庫の型: 1 = v0.1.0（容量 +30）、2 = v0.2.0（満杯の鉱石を預かる受け皿、空くとコアへ戻す） */
  boxMode: 2,
  /** ドリルの1個の tick */
  drillT: 25,
  /** ベルト1マスの tick（1マス1個） */
  beltT: 6,
  /** 手で1個掘る tick・持てる数 */
  handT: 10,
  carry: 10,
  /** 岩を崩す tick */
  digT: 15,
  /** 自分が1マス歩く tick */
  playerT: 2,
  drillCost: 6,
  beltCost: 1,
  boxCost: 10,
  upCost: 25,
  upMax: 3,
  /** 最初の打ち上げ・間隔・回数 */
  launch0: 1200,
  launchDt: 750,
  nLaunch: 7,
  /** 何回失敗で終わりか */
  maxStrikes: 2,
  /** 注文より多く送った1個の点 */
  extraPt: 0.01,
  /** 注文の量・鉱石の量の倍率 */
  orderMul: 1.4,
  oreMul: 1,
  /** 最初の銅 */
  startCu: 12,
  /** 0 で鉱脈の残りの秒を出さない（描画の対照、core の結果は変わらない） */
  reveal: 1,
  /** 注文の表の版（1 = v0.1.0 の倍々、2 = v0.2.0 の途中に山がある表） */
  orderV: 2,
  /** 近い鉱脈（コアまで岩を除いた3本）・遠い鉱脈の量の倍率 */
  /** ドリルの立ち上がり（置いてから全速になるまでの tick、0 で無し） */
  warm: 0,
  nearMul: 0.6,
  farMul: 1.3,
  /** v0.3.0: ドリルの電力（置ける台数の上限）。0 で上限なし。コアを強くすると +powUp */
  powOn: 0,
  pow0: 10,
  powUp: 2,
  /** 電力の上限を越えて置ける予備の台数（組み立て中・電力待ち。尽きたドリルは電力を使わない） */
  powSpare: 2,
  /** ドリルの組み立て: コアからのマス数（縦＋横）× buildPer tick（遠いほど資材を運ぶのに時間がかかる。電力は使わない）。buildFree マス以内は無し */
  buildPer: 0,
  buildFree: 3,
  /** v0.3.0: 延期（1 ランに 1 回、今の便を delayT tick 遅らせる。その便の点は −delayPen） */
  delayOn: 1,
  delayT: 450,
  delayPen: 2,
};
/** 試し用: 注文の表2 を外から差し替える（simulate の --orders） */
export const ORDER_EDIT: { table: [number, number, number][] | null } = { table: null };

export function applyPreset(name: string | null): void {
  if (!name) return;
  if (name === 'v1') {
    Object.assign(TUNE, V1, V2);
    return;
  }
  if (name === 'v2') {
    Object.assign(TUNE, V2);
    return;
  }
  throw new Error(`unknown preset ${name}`);
}

/** v0.1.0 の数値（--preset v1 で戻す） */
const V1: Partial<typeof TUNE> = { orderV: 1, boxMode: 1, boxCost: 12, nearMul: 1, farMul: 1 };
/** v0.2.0 の数値（--preset v2 で戻す。電力の上限・延期なし） */
const V2: Partial<typeof TUNE> = { powOn: 0, delayOn: 0, buildPer: 0 };

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

/** 注文の表（k 回目: 銅・鉄・点） */
const ORDER_TABLE_V1: [number, number, number][] = [
  [30, 0, 2],
  [60, 20, 3],
  [90, 40, 4],
  [130, 65, 5],
  [170, 90, 6],
  [220, 120, 7],
  [270, 150, 8],
];
/** v0.2.0: 近い鉱脈が尽きる 3〜5 分に山を置き、最後は倍々にしない */
const ORDER_TABLE_V2: [number, number, number][] = [
  [30, 0, 2],
  [90, 30, 3],
  [120, 50, 4],
  [140, 65, 5],
  [165, 85, 6],
  [190, 100, 7],
  [215, 115, 8],
];

/** 鉱脈の作り方: 鉱石・コアからの距離の幅・マス数・1マスの量 */
const VEIN_SPEC: { ore: Ore; d0: number; d1: number; n: number; amt: number; carve: boolean }[] = [
  { ore: 'cu', d0: 3, d1: 5, n: 6, amt: 25, carve: true },
  { ore: 'cu', d0: 4, d1: 6, n: 5, amt: 25, carve: true },
  { ore: 'fe', d0: 5, d1: 8, n: 6, amt: 35, carve: true },
  { ore: 'cu', d0: 7, d1: 10, n: 8, amt: 40, carve: false },
  { ore: 'cu', d0: 8, d1: 11, n: 8, amt: 40, carve: false },
  { ore: 'fe', d0: 8, d1: 11, n: 7, amt: 40, carve: false },
  { ore: 'cu', d0: 11, d1: 30, n: 9, amt: 70, carve: false },
  { ore: 'fe', d0: 11, d1: 30, n: 9, amt: 60, carve: false },
];

export class Game {
  readonly seed: number;
  private s: GameState;
  private rng: Rng;
  private bAt: (Building | null)[] = [];
  private beltOrder: Building[] = [];
  private dirty = true;
  private nextId = 1;
  private veinAmt: number[] = [];
  private veinTiles: number[][] = [];
  private flowRing: Record<Ore, number[]> = { cu: [], fe: [] };
  private flowAcc: Record<Ore, number> = { cu: 0, fe: 0 };
  private fullAt = -1;
  /** 鉱脈ごとの直近 10 秒に掘った数（速さの見積もり） */
  private veinRing: number[][] = [];
  private veinTickCount: number[] = [];
  private veinDistCache: number[] = [];

  constructor(seed: number) {
    this.seed = seed;
    this.rng = mulberry32(seed * 7919 + 13);
    this.s = this.makeWorld();
    this.rebuildIndex();
    this.updateVeins();
  }

  get over(): boolean {
    return this.s.over;
  }

  /** 生の state（読むだけ。ボットと描画が使う） */
  peek(): GameState {
    return this.s;
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.s));
  }

  // ─────────── 世界を作る ───────────

  private makeWorld(): GameState {
    const rng = this.rng;
    const cx = 11;
    const cy = 8;
    const tiles: Tile[] = [];
    for (let i = 0; i < W * H; i++) tiles.push({ t: 'floor', ore: null, amt: 0, amt0: 0, vein: -1 });
    const at = (x: number, y: number) => tiles[y * W + x];
    const cd = (x: number, y: number) => Math.abs(x + 0.5 - (cx + 1)) + Math.abs(y + 0.5 - (cy + 1));
    // 岩: ばらまいて3回ならす
    let rock: boolean[] = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) rock.push(cd(x, y) > 4 && rng() < 0.47);
    for (let it = 0; it < 3; it++) {
      const nr: boolean[] = [];
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          let n = 0;
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              if (!dx && !dy) continue;
              const X = x + dx;
              const Y = y + dy;
              if (X < 0 || Y < 0 || X >= W || Y >= H) n++;
              else if (rock[Y * W + X]) n++;
            }
          nr.push(cd(x, y) > 4 && (n >= 5 || (rock[y * W + x] && n >= 4)));
        }
      rock = nr;
    }
    for (let i = 0; i < W * H; i++) if (rock[i]) tiles[i].t = 'rock';
    // コア 2×2・発射台 2×2（コアの上）
    for (let dy = 0; dy < 2; dy++)
      for (let dx = 0; dx < 2; dx++) {
        at(cx + dx, cy + dy).t = 'core';
        at(cx + dx, cy - 4 + dy).t = 'pad';
      }
    for (let y = cy - 5; y <= cy - 2; y++) for (let x = cx - 1; x <= cx + 2; x++) if (at(x, y).t === 'rock') at(x, y).t = 'floor';
    // 鉱脈
    const used = new Set<number>();
    const veins: number[][] = [];
    VEIN_SPEC.forEach((sp, vi) => {
      let seedIdx = -1;
      for (let tries = 0; tries < 400 && seedIdx < 0; tries++) {
        const x = 1 + randInt(rng, W - 2);
        const y = 1 + randInt(rng, H - 2);
        const d = cd(x, y);
        if (d < sp.d0 || d > sp.d1) continue;
        const t = at(x, y);
        if (t.t === 'core' || t.t === 'pad' || t.t === 'ore') continue;
        let near = false;
        for (const u of used) {
          const ux = u % W;
          const uy = Math.floor(u / W);
          if (Math.abs(ux - x) + Math.abs(uy - y) < 3) near = true;
        }
        if (Math.abs(x - (cx + 0.5)) < 2.5 && y < cy && y > cy - 6) near = true; // 発射台の前は空ける
        if (!near) seedIdx = y * W + x;
      }
      if (seedIdx < 0) {
        veins.push([]);
        return;
      }
      const list = [seedIdx];
      used.add(seedIdx);
      let guard = 0;
      while (list.length < sp.n && guard++ < 200) {
        const from = list[randInt(rng, list.length)];
        const dir = randInt(rng, 4);
        const x = (from % W) + DX[dir];
        const y = Math.floor(from / W) + DY[dir];
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const i = y * W + x;
        const t = tiles[i];
        if (t.t === 'core' || t.t === 'pad' || used.has(i)) continue;
        if (cd(x, y) < 2.5) continue;
        let otherNear = false;
        for (const u of used) {
          if (list.includes(u)) continue;
          if (Math.abs((u % W) - x) + Math.abs(Math.floor(u / W) - y) < 2) otherNear = true;
        }
        if (otherNear) continue;
        list.push(i);
        used.add(i);
      }
      for (const i of list) {
        const t = tiles[i];
        t.t = 'ore';
        t.ore = sp.ore;
        const vm = sp.carve ? TUNE.nearMul : vi >= 6 ? TUNE.farMul : 1;
        t.amt = Math.round(sp.amt * TUNE.oreMul * vm * (0.85 + rng() * 0.3));
        t.amt0 = t.amt;
        t.vein = vi;
      }
      veins.push(list);
      // 近い鉱脈はコアまでの岩を除く（最初の数分は手と1本のベルトで届く）
      if (sp.carve) {
        let x = seedIdx % W;
        let y = Math.floor(seedIdx / W);
        const tx = cx + (x > cx ? 1 : 0);
        const ty = cy + (y > cy ? 1 : 0);
        let guard2 = 0;
        while ((x !== tx || y !== ty) && guard2++ < 60) {
          if (at(x, y).t === 'rock') at(x, y).t = 'floor';
          if (x !== tx && (y === ty || rng() < 0.5)) x += x < tx ? 1 : -1;
          else y += y < ty ? 1 : -1;
        }
      }
    });
    this.veinTiles = veins;
    this.veinAmt = veins.map((l) => l.reduce((a, i) => a + tiles[i].amt, 0));
    this.veinRing = veins.map(() => []);
    this.veinTickCount = veins.map(() => 0);
    // 注文
    const order = (k: number): Order | null => {
      if (k >= TUNE.nLaunch) return null;
      const T = TUNE.orderV === 1 ? ORDER_TABLE_V1 : ORDER_EDIT.table ?? ORDER_TABLE_V2;
      const row = T[Math.min(k, T.length - 1)];
      const r5 = (v: number) => Math.max(0, Math.round((v * TUNE.orderMul * (0.9 + rng() * 0.2)) / 5) * 5);
      return { idx: k, at: TUNE.launch0 + k * TUNE.launchDt, need: { cu: r5(row[0]), fe: r5(row[1]) }, pts: row[2] };
    };
    const orders: (Order | null)[] = [];
    for (let k = 0; k < TUNE.nLaunch; k++) orders.push(order(k));
    this.orders = orders;
    return {
      tick: 0,
      seed: this.seed,
      tiles,
      buildings: [],
      player: { x: cx, y: cy + 2, mx: -1, my: -1, digQ: [], job: 'idle', carry: null, n: 0, work: 0, face: 1 },
      core: { stock: { cu: TUNE.startCu, fe: 0 }, cap: TUNE.cap0, lv: 0, x: cx, y: cy, pow: TUNE.powOn ? TUNE.pow0 : 999 },
      delayed: -1,
      pad: { x: cx, y: cy - 4 },
      rocket: orders[0] ? { order: orders[0], loaded: { cu: 0, fe: 0 } } : null,
      next: orders[1] ?? null,
      flow: { cu: 0, fe: 0 },
      veins: [],
      lines: [],
      budget: { cu: { have: 0, need: 0 }, fe: { have: 0, need: 0 } },
      card: null,
      strikes: 0,
      over: false,
      events: [],
      metrics: {
        score: 0,
        win: false,
        met: 0,
        missed: 0,
        launches: 0,
        extra: 0,
        handMined: 0,
        drillMined: 0,
        firstDrill: -1,
        autoOver: -1,
        fullTicks: 0,
        emptyTicks: 0,
        runTicks: 0,
        beltJamTicks: 0,
        capTicks: 0,
        dug: 0,
        built: 0,
        removed: 0,
        upgrades: 0,
        boxes: 0,
        maxDrills: 0,
        depleted: 0,
        firstDeplete: -1,
        lateLoad: 0,
        loaded: 0,
        drills5: 0,
        flow5: 0,
        results: [],
        slack: [],
        delayed: -1,
      },
    };
  }
  private orders: (Order | null)[] = [];
  private cardMark = { mined: 0, cap: 0, flow: 0 };

  // ─────────── 助け ───────────

  private tile(x: number, y: number): Tile | null {
    if (x < 0 || y < 0 || x >= W || y >= H) return null;
    return this.s.tiles[y * W + x];
  }
  bAtXY(x: number, y: number): Building | null {
    if (x < 0 || y < 0 || x >= W || y >= H) return null;
    return this.bAt[y * W + x];
  }
  private rebuildIndex(): void {
    this.bAt = new Array(W * H).fill(null);
    for (const b of this.s.buildings) this.bAt[b.y * W + b.x] = b;
    this.nextId = Math.max(this.nextId, ...this.s.buildings.map((b) => b.id + 1), 1);
    this.dirty = true;
  }
  /** コア・つながった倉庫か */
  private isSink(x: number, y: number): boolean {
    const t = this.tile(x, y);
    if (!t) return false;
    if (t.t === 'core') return true;
    const b = this.bAtXY(x, y);
    return !!b && b.kind === 'box' && b.linked;
  }
  /** ドリルの組み立ての tick（コアからのマス数に比例） */
  buildTicks(x: number, y: number): number {
    const c = this.s.core;
    const d = Math.abs(x + 0.5 - (c.x + 1)) + Math.abs(y + 0.5 - (c.y + 1));
    return Math.max(0, Math.round((d - TUNE.buildFree) * TUNE.buildPer));
  }
  /** つながった倉庫に預けてある鉱石の数 */
  boxHas(o: Ore): number {
    let n = 0;
    for (const b of this.s.buildings) if (b.kind === 'box' && b.linked) for (const q of b.buf) if (q === o) n++;
    return n;
  }
  drillCount(): number {
    let n = 0;
    for (const b of this.s.buildings) if (b.kind === 'drill') n++;
    return n;
  }
  /** 延期できるか（できない理由、できるなら null） */
  canDelay(): string | null {
    const s = this.s;
    if (!TUNE.delayOn) return '延期なし';
    if (s.delayed >= 0) return 'もう使った（1回だけ）';
    const r = s.rocket;
    if (!r) return '便がない';
    if (s.next && r.order.at + TUNE.delayT > s.next.at - 150) return '次の便に近すぎる';
    return null;
  }
  capOf(): number {
    return TUNE.capOn ? this.s.core.cap : 1e9;
  }
  private store(ore: Ore): boolean {
    const st = this.s.core.stock;
    if (st[ore] >= this.capOf()) {
      // v0.2.0: つながった倉庫が満杯の鉱石を預かる（空くとコアへ戻す）
      if (TUNE.boxMode >= 2 && TUNE.capOn) {
        for (const b of this.s.buildings)
          if (b.kind === 'box' && b.linked && b.buf.length < TUNE.boxCap) {
            b.buf.push(ore);
            this.flowAcc[ore]++;
            return true;
          }
      }
      return false;
    }
    st[ore]++;
    this.flowAcc[ore]++;
    return true;
  }
  /** 倉庫に預けた鉱石を、コアが空いたら 1 tick に倉庫ごと 1 個戻す */
  private drainBoxes(): void {
    if (TUNE.boxMode !== 2) return; // 3: 戻さない（ロケットへ直接積む）
    const st = this.s.core.stock;
    const cap = this.capOf();
    for (const b of this.s.buildings) {
      if (b.kind !== 'box' || !b.buf.length) continue;
      const k = b.buf.findIndex((o) => st[o] < cap);
      if (k < 0) continue;
      st[b.buf[k]]++;
      b.buf.splice(k, 1);
    }
  }
  private recalcCap(): void {
    const boxes = this.s.buildings.filter((b) => b.kind === 'box' && b.linked).length;
    this.s.core.cap = TUNE.cap0 + this.s.core.lv * TUNE.capUp + (TUNE.boxMode === 1 ? boxes * TUNE.boxCap : 0);
  }
  private relink(): void {
    const boxes = this.s.buildings.filter((b) => b.kind === 'box');
    for (const b of boxes) b.linked = false;
    let changed = true;
    while (changed) {
      changed = false;
      for (const b of boxes) {
        if (b.linked) continue;
        for (let d = 0; d < 4; d++) {
          const x = b.x + DX[d];
          const y = b.y + DY[d];
          const t = this.tile(x, y);
          const o = this.bAtXY(x, y);
          if ((t && t.t === 'core') || (o && o.kind === 'box' && o.linked)) {
            b.linked = true;
            changed = true;
            break;
          }
        }
      }
    }
    this.recalcCap();
  }

  /** 置けるか（置けない理由、置けるなら null） */
  canBuild(kind: Kind, x: number, y: number): string | null {
    const t = this.tile(x, y);
    if (!t) return '盤の外';
    const b = this.bAtXY(x, y);
    if (b && !(kind === 'belt' && b.kind === 'belt')) return '物がある';
    if (t.t === 'rock') return '岩（手で崩す）';
    if (t.t === 'core' || t.t === 'pad') return 'コア・発射台';
    const live = t.t === 'ore' && t.amt > 0;
    if (kind === 'drill') {
      if (!live) return '鉱石の上だけ';
      if (TUNE.powOn && this.drillCount() >= this.s.core.pow + TUNE.powSpare) return `電力が足りない（${this.s.core.pow}台＋予備${TUNE.powSpare}まで）`;
    } else if (live) return '鉱石の上はドリルだけ';
    if (b && kind === 'belt') return null; // 向きを変える
    const cost = kind === 'drill' ? TUNE.drillCost : kind === 'box' ? TUNE.boxCost : TUNE.beltCost;
    if (this.s.core.stock.cu < cost) return `銅が足りない（${cost}）`;
    return null;
  }

  private ev(e: GameEvent): void {
    this.s.events.push(e);
  }

  // ─────────── 1 tick ───────────

  step(a: Action = { type: 'wait' }): void {
    const s = this.s;
    if (s.over) return;
    s.events = [];
    this.act(a);
    this.tickPlayer();
    this.tickDrills();
    this.tickBelts();
    this.drainBoxes();
    this.tickFlow();
    s.tick++;
    if (s.tick % 10 === 0) {
      this.updateVeins();
      this.updateLines();
      this.updateBudget();
    }
    if (s.tick === 3000) {
      s.metrics.drills5 = s.buildings.filter((b) => b.kind === 'drill').length;
      s.metrics.flow5 = Math.round((s.flow.cu + s.flow.fe) * 60);
    }
    const st = s.core.stock;
    if (TUNE.capOn && (st.cu >= s.core.cap || st.fe >= s.core.cap)) s.metrics.capTicks++;
    this.tickRocket();
  }

  private act(a: Action): void {
    const s = this.s;
    const m = s.metrics;
    switch (a.type) {
      case 'build': {
        if (this.canBuild(a.kind, a.x, a.y)) return;
        const old = this.bAtXY(a.x, a.y);
        if (old) {
          old.dir = ((a.dir ?? 0) % 4 + 4) % 4;
          this.dirty = true;
          return;
        }
        const cost = a.kind === 'drill' ? TUNE.drillCost : a.kind === 'box' ? TUNE.boxCost : TUNE.beltCost;
        s.core.stock.cu -= cost;
        const b: Building = {
          id: this.nextId++,
          kind: a.kind,
          x: a.x,
          y: a.y,
          dir: a.kind === 'belt' ? ((a.dir ?? 0) % 4 + 4) % 4 : 0,
          item: null,
          prog: 0,
          buf: [],
          work: 0,
          st: 'run',
          made: 0,
          linked: false,
          out: 0,
          why: null,
          bt: a.kind === 'drill' ? this.buildTicks(a.x, a.y) : 0,
        };
        s.buildings.push(b);
        this.bAt[a.y * W + a.x] = b;
        this.dirty = true;
        m.built++;
        if (a.kind === 'drill' && m.firstDrill < 0) m.firstDrill = s.tick;
        if (a.kind === 'box') {
          this.relink();
          m.boxes = s.buildings.filter((q) => q.kind === 'box').length;
        }
        m.maxDrills = Math.max(m.maxDrills, s.buildings.filter((q) => q.kind === 'drill').length);
        this.ev({ k: 'build', x: a.x, y: a.y, kind: a.kind });
        return;
      }
      case 'remove': {
        const b = this.bAtXY(a.x, a.y);
        if (!b) return;
        const cost = b.kind === 'drill' ? TUNE.drillCost : b.kind === 'box' ? TUNE.boxCost : TUNE.beltCost;
        s.core.stock.cu += cost; // 全額返す（上限は越えてよい）
        for (const o of b.kind === 'box' ? b.buf : []) s.core.stock[o]++; // 倉庫の中身もコアへ（上限は越えてよい）
        s.buildings = s.buildings.filter((q) => q !== b);
        this.bAt[b.y * W + b.x] = null;
        this.dirty = true;
        m.removed++;
        if (b.kind === 'box') this.relink();
        this.ev({ k: 'remove', x: a.x, y: a.y, kind: b.kind });
        return;
      }
      case 'mine': {
        const t = this.tile(a.x, a.y);
        if (!t || t.t !== 'ore' || t.amt <= 0) return;
        s.player.mx = a.x;
        s.player.my = a.y;
        return;
      }
      case 'dig': {
        const t = this.tile(a.x, a.y);
        if (!t || t.t !== 'rock') return;
        const q = s.player.digQ;
        if (q.length < 16 && !q.some((p) => p.x === a.x && p.y === a.y)) q.push({ x: a.x, y: a.y });
        return;
      }
      case 'stop':
        s.player.mx = -1;
        s.player.my = -1;
        s.player.digQ = [];
        return;
      case 'load': {
        const r = s.rocket;
        if (!r) return;
        const room = r.order.need[a.ore] * 2 + 20 - r.loaded[a.ore];
        const inBox = TUNE.boxMode === 3 ? this.boxHas(a.ore) : 0;
        const n = Math.max(0, Math.min(a.n ?? 10, s.core.stock[a.ore] + inBox, room));
        if (n <= 0) return;
        // v0.3.0（boxMode 3）: 倉庫に預けた分から先に積む（倉庫は積み込み口）、足りない分をコアから
        let fromBox = Math.min(n, inBox);
        for (const b of s.buildings) {
          if (fromBox <= 0) break;
          if (b.kind !== 'box' || !b.linked) continue;
          for (let k = b.buf.length - 1; k >= 0 && fromBox > 0; k--)
            if (b.buf[k] === a.ore) {
              b.buf.splice(k, 1);
              fromBox--;
            }
        }
        s.core.stock[a.ore] -= n - Math.min(n, inBox);
        r.loaded[a.ore] += n;
        m.loaded += n;
        if (r.order.at - s.tick <= 300) m.lateLoad += n;
        if (this.fullAt < 0 && ORES.every((o) => r.loaded[o] >= r.order.need[o])) this.fullAt = s.tick;
        this.ev({ k: 'load', ore: a.ore, n });
        return;
      }
      case 'upgrade': {
        if (s.core.lv >= TUNE.upMax || s.core.stock.fe < TUNE.upCost) return;
        s.core.stock.fe -= TUNE.upCost;
        s.core.lv++;
        if (TUNE.powOn) s.core.pow = TUNE.pow0 + s.core.lv * TUNE.powUp;
        m.upgrades++;
        this.recalcCap();
        this.ev({ k: 'upgrade', lv: s.core.lv });
        return;
      }
      case 'delay': {
        if (this.canDelay()) return;
        const r = s.rocket!;
        r.order.at += TUNE.delayT;
        s.delayed = r.order.idx;
        m.delayed = r.order.idx;
        this.ev({ k: 'delay', idx: r.order.idx, at: r.order.at });
        return;
      }
      default:
        return;
    }
  }

  // ─────────── 自分（手で掘る・崩す・運ぶ） ───────────

  /** 歩ける所を通って、goal(x,y) が真のマスへの最初の一歩（無ければ null、既に居れば 'here'） */
  private stepToward(goal: (x: number, y: number) => boolean): { x: number; y: number } | 'here' | null {
    const p = this.s.player;
    if (goal(p.x, p.y)) return 'here';
    const prev = new Int16Array(W * H).fill(-1);
    const start = p.y * W + p.x;
    prev[start] = start;
    const q = [start];
    for (let h = 0; h < q.length; h++) {
      const i = q[h];
      const x = i % W;
      const y = (i / W) | 0;
      for (let d = 0; d < 4; d++) {
        const X = x + DX[d];
        const Y = y + DY[d];
        if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const j = Y * W + X;
        if (prev[j] >= 0) continue;
        if (this.s.tiles[j].t === 'rock') continue;
        prev[j] = i;
        if (goal(X, Y)) {
          let k = j;
          while (prev[k] !== start) k = prev[k];
          return { x: k % W, y: (k / W) | 0 };
        }
        q.push(j);
      }
    }
    return null;
  }

  private moveWalk(goal: (x: number, y: number) => boolean): 'here' | 'moving' | 'none' {
    const p = this.s.player;
    const st = this.stepToward(goal);
    if (st === 'here') return 'here';
    if (!st) return 'none';
    p.work++;
    if (p.work >= TUNE.playerT) {
      p.work = 0;
      if (st.x !== p.x) p.face = st.x > p.x ? 1 : -1;
      p.x = st.x;
      p.y = st.y;
    }
    return 'moving';
  }

  private mineValid(x: number, y: number): boolean {
    const t = this.tile(x, y);
    return !!t && t.t === 'ore' && t.amt > 0 && !this.bAtXY(x, y);
  }

  private tickPlayer(): void {
    const s = this.s;
    const p = s.player;
    // 崩す岩の列が先
    while (p.digQ.length && this.tile(p.digQ[0].x, p.digQ[0].y)?.t !== 'rock') p.digQ.shift();
    if (p.digQ.length) {
      const d = p.digQ[0];
      const adj = (x: number, y: number) => Math.abs(x - d.x) + Math.abs(y - d.y) === 1;
      if (p.job !== 'dig' || !adj(p.x, p.y)) {
        const r = this.moveWalk(adj);
        if (r === 'none') {
          p.digQ.shift();
          return;
        }
        if (r === 'moving') {
          p.job = 'walk';
          return;
        }
        p.job = 'dig';
        p.work = 0;
        if (d.x !== p.x) p.face = d.x > p.x ? 1 : -1;
      }
      p.work++;
      this.ev({ k: 'dig', x: d.x, y: d.y, done: false });
      if (p.work >= TUNE.digT) {
        const t = this.tile(d.x, d.y)!;
        t.t = 'floor';
        s.metrics.dug++;
        p.digQ.shift();
        p.work = 0;
        p.job = 'idle';
        this.veinDistCache = [];
        this.ev({ k: 'dig', x: d.x, y: d.y, done: true });
      }
      return;
    }
    // 掘る的が尽きた・ドリルが置かれた → 同じ鉱脈の近いマスへ
    if (p.mx >= 0 && !this.mineValid(p.mx, p.my)) {
      const t = this.tile(p.mx, p.my);
      const v = t ? t.vein : -1;
      let best = -1;
      let bd = 1e9;
      if (v >= 0)
        for (const i of this.veinTiles[v]) {
          const x = i % W;
          const y = (i / W) | 0;
          if (!this.mineValid(x, y)) continue;
          const dd = Math.abs(x - p.mx) + Math.abs(y - p.my);
          if (dd < bd) {
            bd = dd;
            best = i;
          }
        }
      if (best >= 0) {
        p.mx = best % W;
        p.my = (best / W) | 0;
      } else {
        p.mx = -1;
        p.my = -1;
      }
    }
    const wantMine = p.mx >= 0;
    const mineOre = wantMine ? this.tile(p.mx, p.my)!.ore : null;
    const mustHome = p.n > 0 && (p.n >= TUNE.carry || !wantMine || p.carry !== mineOre);
    if (mustHome) {
      const onCore = (x: number, y: number) => this.tile(x, y)?.t === 'core';
      const r = this.moveWalk(onCore);
      if (r === 'moving') {
        p.job = 'home';
        return;
      }
      if (r === 'none') {
        p.job = 'wait';
        return;
      }
      // コアに着いた: 入るだけ入れる
      let put = 0;
      while (p.n > 0 && p.carry && this.store(p.carry)) {
        p.n--;
        put++;
      }
      if (put) this.ev({ k: 'deposit', ore: p.carry!, n: put });
      if (p.n > 0) {
        p.job = 'wait';
        return;
      }
      p.carry = null;
      p.job = 'idle';
      return;
    }
    if (!wantMine) {
      p.job = 'idle';
      return;
    }
    const r = this.moveWalk((x, y) => x === p.mx && y === p.my);
    if (r === 'moving') {
      p.job = 'walk';
      return;
    }
    if (r === 'none') {
      p.mx = -1;
      p.my = -1;
      p.job = 'idle';
      return;
    }
    if (p.job !== 'mine') {
      p.job = 'mine';
      p.work = 0;
    }
    p.work++;
    if (p.work >= TUNE.handT) {
      p.work = 0;
      const t = this.tile(p.mx, p.my)!;
      this.take(t, p.mx, p.my);
      p.carry = t.ore;
      p.n++;
      s.metrics.handMined++;
      this.ev({ k: 'mine', x: p.mx, y: p.my, ore: t.ore! });
    }
  }

  /** 鉱石のマスから1個減らす（鉱脈の残りと尽きたの出来事） */
  private take(t: Tile, x: number, y: number): void {
    t.amt--;
    if (t.vein >= 0) {
      this.veinAmt[t.vein]--;
      this.veinTickCount[t.vein]++;
      if (this.veinAmt[t.vein] === 0) {
        this.s.metrics.depleted++;
        if (this.s.metrics.firstDeplete < 0) this.s.metrics.firstDeplete = this.s.tick;
        this.ev({ k: 'deplete', vein: t.vein, ore: t.ore!, x, y });
      }
    }
    if (t.amt === 0) this.dirty = true;
  }

  // ─────────── ドリル ───────────

  /** ドリルが掘れるマス（自分のマス＋十字の同じ鉱石で残りのある物、多い順） */
  private drillSource(b: Building): { t: Tile; x: number; y: number } | null {
    const own = this.tile(b.x, b.y)!;
    const ore = own.ore;
    let best: { t: Tile; x: number; y: number } | null = null;
    for (let d = -1; d < 4; d++) {
      const x = d < 0 ? b.x : b.x + DX[d];
      const y = d < 0 ? b.y : b.y + DY[d];
      const t = this.tile(x, y);
      if (!t || t.t !== 'ore' || t.ore !== ore || t.amt <= 0) continue;
      if (d >= 0 && this.bAtXY(x, y)?.kind === 'drill') continue; // 隣のドリルの足元は取らない
      if (!best || t.amt > best.t.amt) best = { t, x, y };
    }
    return best;
  }

  private tickDrills(): void {
    const s = this.s;
    const m = s.metrics;
    const anyCap = TUNE.capOn && (s.core.stock.cu >= s.core.cap || s.core.stock.fe >= s.core.cap);
    // 電力: 組み立て済みで掘る所の残っているドリルが、置いた順に電力を使う
    let powLeft = TUNE.powOn ? s.core.pow : 1e9;
    for (const b of s.buildings) {
      if (b.kind !== 'drill') continue;
      if (b.prog < b.bt) {
        b.prog++;
        b.st = 'build';
        if (b.prog >= b.bt) this.ev({ k: 'built', x: b.x, y: b.y });
        continue;
      }
      // 出す
      if (b.buf.length) {
        let done = false;
        for (let k = 0; k < 4 && !done; k++) {
          const d = (b.out + k) % 4;
          const x = b.x + DX[d];
          const y = b.y + DY[d];
          if (this.isSink(x, y)) {
            if (this.store(b.buf[0])) {
              this.ev({ k: 'store', x, y, ore: b.buf[0] });
              b.buf.shift();
              done = true;
              b.out = (d + 1) % 4;
            }
            continue;
          }
          const o = this.bAtXY(x, y);
          if (o && o.kind === 'belt' && !o.item && o.dir !== (d + 2) % 4) {
            o.item = b.buf.shift()!;
            o.prog = 0;
            done = true;
            b.out = (d + 1) % 4;
          }
        }
      }
      const src = this.drillSource(b);
      if (!src) {
        if (b.st !== 'empty') this.dirty = true;
        b.st = 'empty';
        m.emptyTicks++;
        continue;
      }
      if (powLeft <= 0) {
        b.st = 'nopow';
        b.why = null;
        continue;
      }
      powLeft--;
      if (b.buf.length >= 2) {
        if (b.st !== 'full') this.ev({ k: 'jam', x: b.x, y: b.y });
        b.st = 'full';
        b.why = this.drillWhy(b);
        if (anyCap) m.fullTicks++;
        else m.beltJamTicks++;
        continue;
      }
      b.st = 'run';
      b.why = null;
      m.runTicks++;
      if (TUNE.warm > 0 && b.prog < TUNE.warm + b.bt) {
        b.prog++;
        b.work += (b.prog - b.bt) / TUNE.warm;
      } else b.work++;
      if (b.work >= TUNE.drillT) {
        b.work = 0;
        this.take(src.t, src.x, src.y);
        b.buf.push(src.t.ore!);
        b.made++;
        m.drillMined++;
        if (m.autoOver < 0 && m.drillMined > m.handMined) m.autoOver = s.tick;
        this.ev({ k: 'drill', x: b.x, y: b.y, ore: src.t.ore! });
      }
    }
  }

  // ─────────── ベルト ───────────

  private sortBelts(): void {
    const belts = this.s.buildings.filter((b) => b.kind === 'belt');
    const dist = new Map<Building, number>();
    const get = (b: Building): number => {
      const seen = new Set<Building>();
      let cur: Building | null = b;
      let n = 0;
      while (cur && !seen.has(cur)) {
        if (dist.has(cur)) return dist.get(cur)! + n;
        seen.add(cur);
        const x = cur.x + DX[cur.dir];
        const y = cur.y + DY[cur.dir];
        if (this.isSink(x, y)) break;
        const o = this.bAtXY(x, y);
        cur = o && o.kind === 'belt' ? o : null;
        n++;
      }
      return n + (cur ? 1000 : 0);
    };
    for (const b of belts) dist.set(b, get(b));
    belts.sort((a, b) => dist.get(a)! - dist.get(b)! || a.id - b.id);
    this.beltOrder = belts;
    this.dirty = false;
  }

  private tickBelts(): void {
    if (this.dirty) this.sortBelts();
    for (const b of this.beltOrder) if (b.item) b.prog++;
    for (const b of this.beltOrder) {
      if (!b.item || b.prog < TUNE.beltT) continue;
      const x = b.x + DX[b.dir];
      const y = b.y + DY[b.dir];
      if (this.isSink(x, y)) {
        if (this.store(b.item)) {
          this.ev({ k: 'store', x, y, ore: b.item });
          this.outletAcc.set(b.id, (this.outletAcc.get(b.id) ?? 0) + 1);
          b.item = null;
          b.st = 'run';
          b.why = null;
        } else {
          b.st = 'full';
          b.why = 'cap';
        }
        continue;
      }
      const o = this.bAtXY(x, y);
      if (o && o.kind === 'belt' && !o.item && o.dir !== (b.dir + 2) % 4) {
        o.item = b.item;
        o.prog = 0;
        b.item = null;
        b.st = 'run';
        b.why = null;
      } else {
        b.st = 'full';
        b.why = o && o.kind === 'belt' && o.st === 'full' && o.why ? o.why : 'line';
      }
    }
  }

  private tickFlow(): void {
    for (const o of ORES) {
      const r = this.flowRing[o];
      r.push(this.flowAcc[o]);
      this.flowAcc[o] = 0;
      if (r.length > 100) r.shift();
      this.s.flow[o] = r.reduce((a, v) => a + v, 0) / (r.length / 10);
    }
    for (let v = 0; v < this.veinRing.length; v++) {
      const r = this.veinRing[v];
      r.push(this.veinTickCount[v]);
      this.veinTickCount[v] = 0;
      if (r.length > 100) r.shift();
    }
  }

  // ─────────── 鉱脈の見積もり ───────────

  private veinDist(v: number): number {
    if (this.veinDistCache[v] !== undefined) return this.veinDistCache[v];
    // コアから 0-1 BFS（岩は 4）で一番近い鉱石のマスまで
    const cost = new Int32Array(W * H).fill(1e9);
    const dq: number[] = [];
    for (let i = 0; i < W * H; i++)
      if (this.s.tiles[i].t === 'core') {
        cost[i] = 0;
        dq.push(i);
      }
    // 単純なダイクストラ（小さい盤なので配列で）
    const done = new Uint8Array(W * H);
    for (;;) {
      let bi = -1;
      let bc = 1e9;
      for (const i of dq) if (!done[i] && cost[i] < bc) {
        bc = cost[i];
        bi = i;
      }
      if (bi < 0) break;
      done[bi] = 1;
      if (this.s.tiles[bi].vein === v) {
        this.veinDistCache[v] = bc;
        return bc;
      }
      const x = bi % W;
      const y = (bi / W) | 0;
      for (let d = 0; d < 4; d++) {
        const X = x + DX[d];
        const Y = y + DY[d];
        if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const j = Y * W + X;
        const c = bc + (this.s.tiles[j].t === 'rock' ? 4 : 1);
        if (c < cost[j]) {
          cost[j] = c;
          dq.push(j);
        }
      }
    }
    this.veinDistCache[v] = 99;
    return 99;
  }

  private updateVeins(): void {
    const s = this.s;
    const out: VeinInfo[] = [];
    for (let v = 0; v < this.veinTiles.length; v++) {
      const list = this.veinTiles[v];
      if (!list.length) continue;
      let sx = 0;
      let sy = 0;
      let a0 = 0;
      for (const i of list) {
        sx += i % W;
        sy += (i / W) | 0;
        a0 += s.tiles[i].amt0;
      }
      const ore = s.tiles[list[0]].ore!;
      let drills = 0;
      for (const b of s.buildings) if (b.kind === 'drill' && (b.st === 'run' || b.st === 'full') && s.tiles[b.y * W + b.x].vein === v) drills++;
      const r = this.veinRing[v];
      const rate = r.length ? r.reduce((a, q) => a + q, 0) / (r.length / 10) : 0;
      const amt = this.veinAmt[v];
      out.push({
        id: v,
        ore,
        cx: sx / list.length,
        cy: sy / list.length,
        tiles: list.length,
        amt,
        amt0: a0,
        drills,
        rate: Math.round(rate * 100) / 100,
        eta: rate > 0.01 && amt > 0 ? Math.round(amt / rate) : -1,
        dist: this.veinDist(v),
      });
    }
    s.veins = out;
  }

  /** 詰まったドリルの理由: 出口の先が満杯のコア（か、満杯で止まった線）なら 'cap'、それ以外は 'line' */
  private drillWhy(b: Building): 'cap' | 'line' {
    for (let d = 0; d < 4; d++) {
      const x = b.x + DX[d];
      const y = b.y + DY[d];
      if (this.isSink(x, y)) return 'cap';
      const o = this.bAtXY(x, y);
      if (o && o.kind === 'belt' && o.dir !== (d + 2) % 4 && o.why === 'cap') return 'cap';
    }
    return 'line';
  }

  // ─────────── 線の流れ・残りの見積もり ───────────

  private outletAcc = new Map<number, number>();
  private outletRing = new Map<number, number[]>();

  /** 線（出口のベルト）ごとの流れ・ドリルの数・上限 */
  private updateLines(): void {
    const s = this.s;
    const term = new Map<number, number>();
    const termOf = (b0: Building): Building | null => {
      let b: Building | null = b0;
      const seen: Building[] = [];
      let res: Building | null = null;
      while (b && b.kind === 'belt') {
        if (term.has(b.id)) {
          const id = term.get(b.id)!;
          res = id < 0 ? null : s.buildings.find((q) => q.id === id) ?? null;
          break;
        }
        if (seen.includes(b)) break;
        seen.push(b);
        const x = b.x + DX[b.dir];
        const y = b.y + DY[b.dir];
        if (this.isSink(x, y)) {
          res = b;
          break;
        }
        b = this.bAtXY(x, y);
      }
      for (const q of seen) term.set(q.id, res ? res.id : -1);
      return res;
    };
    const lines = new Map<number, LineInfo & { ores: Set<string> }>();
    const outlets: Building[] = [];
    for (const b of s.buildings) if (b.kind === 'belt') {
      const t = termOf(b);
      if (t && t === b) outlets.push(b);
    }
    for (const b of outlets) {
      const ring = this.outletRing.get(b.id) ?? [];
      ring.push(this.outletAcc.get(b.id) ?? 0);
      if (ring.length > 10) ring.shift();
      this.outletRing.set(b.id, ring);
      lines.set(b.id, {
        x: b.x,
        y: b.y,
        drills: 0,
        rate: Math.round((ring.reduce((a, v) => a + v, 0) / ring.length) * 100) / 100,
        cap: Math.round((10 / TUNE.beltT) * 100) / 100,
        want: 0,
        jam: null,
        ore: null,
        ores: new Set(),
      });
    }
    this.outletAcc.clear();
    for (const id of [...this.outletRing.keys()]) if (!lines.has(id)) this.outletRing.delete(id);
    const drillRate = 10 / TUNE.drillT;
    for (const d of s.buildings) {
      if (d.kind !== 'drill' || d.st === 'empty' || d.st === 'nopow') continue;
      const ts = new Set<Building>();
      let direct = false;
      for (let k = 0; k < 4; k++) {
        const x = d.x + DX[k];
        const y = d.y + DY[k];
        if (this.isSink(x, y)) direct = true;
        const o = this.bAtXY(x, y);
        if (o && o.kind === 'belt' && o.dir !== (k + 2) % 4) {
          const t = termOf(o);
          if (t) ts.add(t);
        }
      }
      if (direct || !ts.size) continue;
      const ore = s.tiles[d.y * W + d.x].ore;
      for (const t of ts) {
        const L = lines.get(t.id);
        if (!L) continue;
        L.drills += 1 / ts.size;
        L.want += drillRate / ts.size;
        if (ore) L.ores.add(ore);
      }
    }
    for (const b of s.buildings) if (b.kind === 'belt' && b.st === 'full') {
      const t = termOf(b);
      const L = t ? lines.get(t.id) : null;
      if (L && L.jam !== 'cap') L.jam = b.why ?? 'line';
    }
    s.lines = [...lines.values()].map(({ ores, ...L }) => ({
      ...L,
      drills: Math.round(L.drills * 10) / 10,
      want: Math.round(L.want * 100) / 100,
      ore: ores.size > 1 ? 'mix' : ores.size ? ([...ores][0] as Ore) : null,
    }));
  }

  /** 鉱石ごとに: 掘れる残り（鉱脈＋コア＋倉庫＋ベルトの上）と、まだ積んでいない残りの注文 */
  private updateBudget(): void {
    const s = this.s;
    const b: Record<Ore, Budget> = { cu: { have: 0, need: 0 }, fe: { have: 0, need: 0 } };
    for (const v of s.veins) b[v.ore].have += v.amt;
    for (const o of ORES) b[o].have += s.core.stock[o];
    for (const q of s.buildings) {
      if (q.kind === 'belt' && q.item) b[q.item].have++;
      if (q.kind === 'box' || q.kind === 'drill') for (const o of q.buf) b[o].have++;
    }
    const r = s.rocket;
    if (r) {
      for (const o of ORES) b[o].need += Math.max(0, r.order.need[o] - r.loaded[o]);
      for (let k = r.order.idx + 1; k < this.orders.length; k++) {
        const od = this.orders[k];
        if (od) for (const o of ORES) b[o].need += od.need[o];
      }
    }
    s.budget = b;
  }

  // ─────────── 打ち上げ ───────────

  private tickRocket(): void {
    const s = this.s;
    const r = s.rocket;
    if (!r || s.tick < r.order.at) return;
    const m = s.metrics;
    const ok = ORES.every((o) => r.loaded[o] >= r.order.need[o]);
    const extra = ORES.reduce((a, o) => a + Math.max(0, r.loaded[o] - r.order.need[o]), 0);
    const pen = s.delayed === r.order.idx ? TUNE.delayPen : 0;
    const pts = ok ? Math.max(0, r.order.pts - pen) + extra * TUNE.extraPt : 0;
    m.launches++;
    m.results.push(ok ? 1 : 0);
    m.slack.push(ok ? Math.round((r.order.at - (this.fullAt >= 0 ? this.fullAt : r.order.at)) / 10) : -1);
    if (ok) {
      m.met++;
      m.extra += extra;
      m.score = Math.round((m.score + pts) * 100) / 100;
    } else {
      m.missed++;
      s.strikes++;
    }
    this.ev({ k: 'launch', idx: r.order.idx, ok, pts, extra });
    const mined = m.handMined + m.drillMined;
    const flowNow = Math.round((s.flow.cu + s.flow.fe) * 60);
    s.card = {
      idx: r.order.idx,
      ok,
      pts,
      extra,
      mined: mined - this.cardMark.mined,
      loaded: ORES.reduce((a, o) => a + r.loaded[o], 0),
      capSec: Math.round((m.capTicks - this.cardMark.cap) / 10),
      flow: flowNow,
      flowPrev: this.cardMark.flow,
      tick: s.tick,
    };
    this.cardMark = { mined, cap: m.capTicks, flow: flowNow };
    this.fullAt = -1;
    const nextIdx = r.order.idx + 1;
    s.rocket = this.orders[nextIdx] ? { order: this.orders[nextIdx]!, loaded: { cu: 0, fe: 0 } } : null;
    s.next = this.orders[nextIdx + 1] ?? null;
    if (s.strikes >= TUNE.maxStrikes || !s.rocket) {
      s.over = true;
      m.win = s.strikes < TUNE.maxStrikes && !s.rocket;
      this.ev({ k: 'end', win: m.win });
    }
  }
}
