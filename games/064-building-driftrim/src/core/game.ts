/**
 * 064-building-driftrim: 流れてくる漂流物で足場を継ぎ足す筏（建築だけ）。
 * - 風上（上）から漂流物（木・布・樽）が流れて来る。筏の一番上の縁に当たると引っかかる（少しの間）、網に当たると自動で拾う
 * - フック（半径 4.5）で引き寄せる。歩いて触れれば手で拾う
 * - 足場（木 2）を継ぎ足すと当たる列が増える＝拾える量が増えるが、水に面した縁が長くなりサメの空腹が速く溜まる
 * - サメ: 空腹 70 でうろつく（stalk）→ 縁に立って突けば「ここへ呼ぶ」（様子見のサメ、2 回で帰る）。100 で自分で的を選ぶ
 *   （網・傷んだ所・自分から遠い所を好む。赤い線 2.5 秒の後に噛む、4 回突かないと帰らない、2 マス食べるまで続ける）
 * - 追い払うか食べ終わると静けさ 20 秒: 空腹が溜まらず、漂流物が 2.5 倍流れて来る＝広げるか直すか
 * v0.2.0: 網は 1 点・拾うと 4 秒張り直し（隣り合う網も一緒に）＝網どうしを離して置く／縁 33 を超えると
 *   サメの空腹・気の強さ・食べるマスが急に増える（膝）／呼んでも傷んだ縁があれば 7 割で血の匂いへ逸れる／
 *   静けさが終わると傷んだマスに水が染みる（耐久 −1）／木は 10 まで。`--preset v01` で 0.1.0 の規則に戻る
 * v0.3.0: 早瀬（動かない速い流れの列が 2 本、最初の筏から 3〜7 列離れた左右）＝フックも手も届かず縁で砕ける、網だけが拾う
 *   （網は張り直し中でも早瀬の物は拾う）／膝 28 で空腹の速さ寄りに（食べるマスの罰は弱く）／
 *   早く呼ぶほどサメが弱い（突く回数・食べるマス −1・−2）が静けさが短い（空腹 70 で 6 割）。`--preset v02` で 0.2.0 の規則に戻る
 */
import { mulberry32, type Rng } from './rng';
import type { Action, Debris, DebrisKind, GameState, Metrics, Player, Shark, Tile, TileKind } from './types';

export const DEFAULTS = {
  w: 23,
  h: 13,
  maxTick: 6000,
  /** 平均で何 tick に 1 つ流れて来るか */
  spawnEvery: 22,
  /** 静けさの間の流れの倍率（報酬） */
  calmSpawnMul: 2.5,
  /** 流れの帯に寄る割合・帯の幅・帯が一往復する tick */
  bandShare: 0.6,
  bandSigma: 2.2,
  bandPeriod: 2400,
  driftV: 0.07,
  pWood: 0.68,
  pCloth: 0.22,
  stuckT: 45,
  hookR: 3.5,
  pullV: 0.25,
  pullBarrel: 0.14,
  /** v0.2.0: 15 → 10（木が余って直す・網・要る物を引くの値打ちが消えていた） */
  woodCap: 10,
  clothCap: 8,
  barrelWood: 3,
  barrelCloth: 2,
  costFloor: 3,
  costNetCloth: 2,
  costNetWood: 1,
  costWall: 2,
  costWallCloth: 2,
  /** 網が拾う半径（1.2 で隣の列まで＝3 列） */
  netR: 1.2,
  hpFloor: 3,
  hpNet: 2,
  hpWall: 6,
  buildTicks: 6,
  repairTicks: 6,
  moveCd: 2,
  /** 空腹の溜まり方 = base + edge × 水に面した辺の数（厚い縁は wallSide 倍） */
  hungerBase: 0.02,
  hungerEdge: 0.008,
  wallSide: 0.3,
  stalkAt: 70,
  /** 1 で突いて呼び寄せられる（0 で対照: 呼べない） */
  provoke: 1,
  warnT: 25,
  provokeWarn: 8,
  retargetWarn: 15,
  biteEvery: 10,
  /** 着いてから最初に噛むまで */
  firstBite: 3,
  /** 追い払うまでに突く回数 = patBase + 縁 × patEdge（縁が長い筏ほど気の強いサメ）。呼び寄せた襲撃は provokedBonus 回少ない */
  patBase: 1.5,
  patEdge: 0.09,
  provokedBonus: 1,
  strikeCd: 8,
  /** 食べるマスの上限 = ceil(気の強さ / 2) + eatAdd */
  eatAdd: 1,
  fleeT: 20,
  calmT: 200,
  netPref: 3,
  dmgPref: 3,
  wallPref: 0.15,
  /** 自分から遠いほど狙われる（1 + 距離 / farDiv） */
  farDiv: 3,
  fallDmg: 25,
  swimT: 20,
  regenEvery: 40,
  hpMax: 100,
  /** 最初の筏の大きさ */
  startW: 3,
  startH: 2,
  // ───── v0.2.0 で足した（`--preset v01` で全部 0.1.0 の値に戻る） ─────
  /** 網のマスの点（v0.1.0 は 2） */
  netValue: 1,
  /** 網が 1 つ拾った後、張り直すまでの tick（0 で無し） */
  netCd: 40,
  /** 網が拾うと、隣り合う（上下左右の）網も同じだけ張り直しになる＝隣り合う網は拾いを分け合う（1 で有効） */
  netShare: 1,
  /** 縁がこれを超えると、気の強さと食べるマスが急に増える（大きすぎる筏の罰） */
  /** v0.3.0: 33 → 28（膝の手前の型にも効かせる） */
  edgeKnee: 28,
  /** 膝を超えた縁 1 あたりに増える気の強さ・食べるマス */
  /** v0.3.0: 0.25 → 0.1・0.5 → 0.2（食べるマスより空腹の速さへ寄せた） */
  kneePat: 0.1,
  kneeEat: 0.2,
  /** 膝を超えた縁 1 あたりに増える空腹の溜まり（毎 tick） */
  /** v0.3.0: 0.012 → 0.02 */
  kneeHunger: 0.02,
  /** 呼んだ時、傷んだ縁があれば血の匂いでそちらへ逸れる確率 */
  bloodP: 0.7,
  /** 静けさの長さ = calmT × (calmMin + (1 − calmMin) × 空腹の進み)。呼んだ時の空腹が 70 なら短く、100 なら満額（1 で常に満額） */
  /** v0.3.0: 1 → 0.6（遅く呼ぶほど静けさが長い、早く呼ぶほどサメが弱い＝earlyBonus・earlyEat） */
  calmMin: 0.6,
  /** 静けさが終わる時、傷んだマスの耐久が 1 減る（水が染みる）＝静けさに直さない罰（1 で有効） */
  rot: 1,
  // ───── v0.3.0 で足した（`--preset v02` で 0.2.0 の規則に戻る） ─────
  /** 早瀬（動かない速い流れの列）の数。早瀬の物はフックも手も届かず、縁に当たると砕けて沈む＝網だけが拾う（0 で無し） */
  rapids: 2,
  /** 早瀬 1 本あたり平均で何 tick に 1 つ流れて来るか */
  rapidEvery: 110,
  /** 早瀬の速さの倍率 */
  fastMul: 2.5,
  /** 早瀬の物の中身（布・樽の割合。残りは木） */
  fastCloth: 0.6,
  fastBarrel: 0.3,
  /** 1: 網は張り直し中でも早瀬の物だけは拾う（早瀬の物を拾っても張り直しにならない） */
  fastNet: 1,
  /** 早く呼ぶほど（空腹 70 に近いほど）サメの気が弱い: 追い払う回数がさらに最大 earlyBonus 減る */
  earlyBonus: 1,
  /** 早く呼ぶほど食べるマスが最大 earlyEat 減る */
  earlyEat: 2,
};
export const TUNE = { ...DEFAULTS };
export type Tune = typeof TUNE;

/** v0.1.0 の値（`--preset v01`） */
export const PRESET_V01: Partial<Tune> = { rapids: 0, fastNet: 0, earlyBonus: 0, earlyEat: 0, woodCap: 15, netValue: 2, netCd: 0, netShare: 0, edgeKnee: 999, kneePat: 0, kneeEat: 0, kneeHunger: 0, bloodP: 0, calmMin: 1, rot: 0 };

/** v0.2.0 の値（`--preset v02`） */
export const PRESET_V02: Partial<Tune> = { rapids: 0, fastNet: 0, earlyBonus: 0, earlyEat: 0, calmMin: 1, edgeKnee: 33, kneePat: 0.25, kneeEat: 0.5, kneeHunger: 0.012 };

export function applyPreset(name: string | null | undefined): void {
  Object.assign(TUNE, DEFAULTS);
  if (!name) return;
  if (name === 'v02') Object.assign(TUNE, PRESET_V02);
  if (name === 'v01') Object.assign(TUNE, PRESET_V02, PRESET_V01);
}

export function tileValue(kind: TileKind, T: Tune = TUNE): number {
  return kind === 'floor' ? 1 : kind === 'net' ? T.netValue : 1.5;
}

export interface Events {
  got: { x: number; y: number; kind: DebrisKind; src: 'hook' | 'hand' | 'net'; wasted: boolean; fast?: boolean }[];
  built: { x: number; y: number; kind: TileKind }[];
  repaired: { x: number; y: number }[];
  bites: { x: number; y: number; hp: number }[];
  rot: { x: number; y: number; hp: number }[];
  destroyed: { x: number; y: number; kind: TileKind }[];
  smashed: { x: number; y: number; kind: DebrisKind }[];
  strikes: { x: number; y: number; left: number }[];
  hookThrow: { id: number } | null;
  phase: string | null;
  provoked: boolean;
  drivenOff: boolean;
  blood: boolean;
  fall: boolean;
  lostDrift: number;
}

function emptyEvents(): Events {
  return { got: [], built: [], repaired: [], bites: [], rot: [], destroyed: [], smashed: [], strikes: [], hookThrow: null, phase: null, provoked: false, drivenOff: false, blood: false, fall: false, lostDrift: 0 };
}

const DIRS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

export class Game {
  readonly seed: number;
  private rng: Rng;
  tick = 0;
  over = false;
  died = false;
  tiles: Tile[] = [];
  private grid: (Tile | null)[];
  debris: Debris[] = [];
  private nextId = 1;
  private nets: Tile[] = [];
  shark: Shark;
  player: Player;
  wood = 6;
  cloth = 0;
  band = 0;
  /** 早瀬の列（動かない） */
  rapids: number[] = [];
  private bandPh: number;
  m: Metrics;
  ev: Events = emptyEvents();
  private st: GameState | null = null;
  readonly T: Tune;

  constructor(seed: number) {
    this.seed = seed;
    this.T = { ...TUNE };
    const T = this.T;
    this.rng = mulberry32(seed * 7919 + 13);
    this.grid = new Array(T.w * T.h).fill(null);
    const x0 = Math.floor((T.w - T.startW) / 2);
    const y0 = Math.floor(T.h / 2) - 1;
    for (let y = y0; y < y0 + T.startH; y++) for (let x = x0; x < x0 + T.startW; x++) this.addTile(x, y, 'floor', -100);
    this.bandPh = this.rng() * Math.PI * 2;
    this.band = this.bandAt(0);
    this.player = { x: x0 + 1, y: y0 + 1, face: 1, hp: T.hpMax, maxHp: T.hpMax, moveCd: 0, busy: 0, strikeCd: 0, hook: -1, swim: 0 };
    this.shark = { phase: 'circle', hunger: 0, rate: 0, t: 0, tx: -1, ty: -1, sx: 0, sy: 0, patience: 0, appetite: 0, eaten: 0, biteT: 0, ang: this.rng() * Math.PI * 2, provoked: false, n: 0, calmLen: 0, blood: false };
    this.m = {
      score: 0, tiles: 0, nets: 0, walls: 0, edge: 0, cols: 0, byHook: 0, byHand: 0, byNet: 0, wasted: 0, lost: 0, woodGot: 0, clothGot: 0,
      built: 0, netsBuilt: 0, wallsBuilt: 0, repaired: 0, attacks: 0, provoked: 0, drivenOff: 0, tilesLost: 0, netsLost: 0, falls: 0, hpLost: 0,
      firstAttack: -1, lostProvoked: 0, lostChosen: 0, calmBuilds: 0, calmRepairs: 0, calmGot: 0, peakTiles: 0, rotted: 0, blooded: 0, fastGot: 0, fastLost: 0,
    };
    // 最初に少しだけ流しておく（最初の 10 秒が空にならない）
    for (let i = 0; i < 6; i++) this.spawn(-0.5 + i * 1.6);
    // 早瀬の列: 最初の筏から離れた左右に 1 本ずつ（rapids 0 なら乱数を引かない）
    for (let i = 0; i < T.rapids; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const off = 3 + Math.floor(this.rng() * 5); // 筏の端から 3〜7 列
      const x = side < 0 ? x0 - off : x0 + T.startW - 1 + off;
      this.rapids.push(Math.max(1, Math.min(T.w - 2, x)));
    }
    this.updateMetrics();
  }

  // ───────── 盤面 ─────────
  tileAt(x: number, y: number): Tile | null {
    if (x < 0 || y < 0 || x >= this.T.w || y >= this.T.h) return null;
    return this.grid[y * this.T.w + x];
  }
  private addTile(x: number, y: number, kind: TileKind, born: number): Tile {
    const T = this.T;
    const hp = kind === 'floor' ? T.hpFloor : kind === 'net' ? T.hpNet : T.hpWall;
    const t: Tile = { x, y, kind, hp, maxHp: hp, born, cd: 0 };
    this.tiles.push(t);
    this.grid[y * T.w + x] = t;
    return t;
  }
  private removeTile(t: Tile): void {
    this.tiles = this.tiles.filter((q) => q !== t);
    this.grid[t.y * this.T.w + t.x] = null;
    // 引っかかっていた物はまた流れる
    for (const d of this.debris) if (d.state === 'stuck' && d.x === t.x && Math.round(d.y + 1) === t.y) d.state = 'drift';
  }
  /** 建てられる範囲（周りに必ず海が残る） */
  inBuild(x: number, y: number): boolean {
    return x >= 1 && x <= this.T.w - 2 && y >= 2 && y <= this.T.h - 2;
  }
  waterSides(t: Tile): number[][] {
    return DIRS.filter(([dx, dy]) => !this.tileAt(t.x + dx, t.y + dy));
  }
  edgeLen(): number {
    let e = 0;
    for (const t of this.tiles) e += this.waterSides(t).length * (t.kind === 'wall' ? this.T.wallSide : 1);
    return e;
  }
  coveredCols(): number {
    const s = new Set<number>();
    for (const t of this.tiles) s.add(t.x);
    return s.size;
  }
  private bandAt(tick: number): number {
    const T = this.T;
    return T.w / 2 - 0.5 + (T.w / 2 - 3) * Math.sin((tick / T.bandPeriod) * Math.PI * 2 + this.bandPh);
  }

  // ───────── 漂流物 ─────────
  private gauss(): number {
    let s = 0;
    for (let i = 0; i < 4; i++) s += this.rng();
    return (s - 2) * 1.73;
  }
  /** 早瀬の物を流す（rapids 0 なら乱数を引かない＝0.2.0 と同じ列） */
  private spawnRapids(): void {
    const T = this.T;
    for (const x of this.rapids) {
      if (this.rng() >= 1 / T.rapidEvery) continue;
      const r = this.rng();
      const kind: DebrisKind = r < T.fastBarrel ? 'barrel' : r < T.fastBarrel + T.fastCloth ? 'cloth' : 'wood';
      this.debris.push({ id: this.nextId++, kind, x, y: -0.5, state: 'drift', stuckT: 0, fast: true });
    }
  }
  private spawn(y = -0.5): void {
    const T = this.T;
    let x: number;
    if (this.rng() < T.bandShare) x = Math.round(this.band + this.gauss() * T.bandSigma);
    else x = Math.floor(this.rng() * T.w);
    x = Math.max(0, Math.min(T.w - 1, x));
    const r = this.rng();
    const kind: DebrisKind = r < T.pWood ? 'wood' : r < T.pWood + T.pCloth ? 'cloth' : 'barrel';
    this.debris.push({ id: this.nextId++, kind, x, y, state: 'drift', stuckT: 0 });
  }
  private collect(d: Debris, src: 'hook' | 'hand' | 'net'): void {
    const T = this.T;
    let wasted = false;
    const add = (k: 'wood' | 'cloth', n: number) => {
      const cap = k === 'wood' ? T.woodCap : T.clothCap;
      const room = Math.max(0, cap - this[k]);
      const put = Math.min(room, n);
      this[k] += put;
      if (k === 'wood') this.m.woodGot += put;
      else this.m.clothGot += put;
      if (put < n) {
        this.m.wasted += n - put;
        wasted = true;
      }
    };
    if (d.kind === 'wood') add('wood', 1);
    else if (d.kind === 'cloth') add('cloth', 1);
    else {
      add('wood', T.barrelWood);
      add('cloth', T.barrelCloth);
    }
    if (src === 'hook') this.m.byHook++;
    else if (src === 'hand') this.m.byHand++;
    else this.m.byNet++;
    if (d.fast) this.m.fastGot++;
    if (this.shark.phase === 'calm') this.m.calmGot++;
    this.ev.got.push({ x: d.x, y: d.y, kind: d.kind, src, wasted, fast: d.fast });
    this.debris = this.debris.filter((q) => q !== d);
    if (this.player.hook === d.id) this.player.hook = -1;
  }
  private releaseHook(): void {
    const p = this.player;
    if (p.hook < 0) return;
    const d = this.debris.find((q) => q.id === p.hook);
    if (d) {
      d.state = 'drift';
      d.x = Math.max(0, Math.min(this.T.w - 1, Math.round(d.x)));
    }
    p.hook = -1;
  }
  private netCatch(net: Tile, d: Debris): void {
    const T = this.T;
    this.collect(d, 'net');
    if (T.netCd > 0) {
      net.cd = T.netCd;
      if (T.netShare) {
        for (const [dx, dy] of DIRS) {
          const n = this.tileAt(net.x + dx, net.y + dy);
          if (n && n.kind === 'net') n.cd = Math.max(n.cd, T.netCd);
        }
      }
    }
  }
  private updateDebris(): void {
    const T = this.T;
    const p = this.player;
    this.nets = this.tiles.filter((t) => t.kind === 'net');
    for (const n of this.nets) if (n.cd > 0) n.cd--;
    for (const d of [...this.debris]) {
      if (d.state === 'hooked') {
        const dx = p.x - d.x;
        const dy = p.y - d.y;
        const dist = Math.hypot(dx, dy);
        const v = d.kind === 'barrel' ? T.pullBarrel : T.pullV;
        if (dist <= Math.max(0.6, v)) {
          this.collect(d, 'hook');
          continue;
        }
        d.x += (dx / dist) * v;
        d.y += (dy / dist) * v;
        continue;
      }
      if (d.state === 'stuck') {
        d.stuckT--;
        if (d.stuckT <= 0) {
          this.debris = this.debris.filter((q) => q !== d);
          this.m.lost++;
          this.ev.lostDrift++;
        }
        continue;
      }
      d.y += d.fast ? T.driftV * T.fastMul : T.driftV;
      const fastNet = d.fast && T.fastNet > 0;
      const net = this.nets.find((n) => (n.cd <= 0 || fastNet) && Math.hypot(n.x - d.x, n.y - d.y) <= T.netR);
      if (net) {
        if (fastNet) this.collect(d, 'net');
        else this.netCatch(net, d);
        continue;
      }
      const cell = Math.round(d.y + 0.45);
      const t = this.tileAt(d.x, cell);
      if (t && cell > d.y) {
        if (t.kind === 'net' && (t.cd <= 0 || fastNet)) {
          if (fastNet) this.collect(d, 'net');
          else this.netCatch(t, d);
          continue;
        }
        if (d.fast) {
          // 早瀬の物は縁に当たって砕ける（網でしか拾えない）
          this.debris = this.debris.filter((q) => q !== d);
          this.m.lost++;
          this.m.fastLost++;
          this.ev.lostDrift++;
          this.ev.smashed.push({ x: d.x, y: d.y, kind: d.kind });
          continue;
        }
        d.state = 'stuck';
        d.stuckT = T.stuckT;
        d.y = cell - 0.9;
      }
      if (d.y > T.h + 1) {
        this.debris = this.debris.filter((q) => q !== d);
        this.m.lost++;
        this.ev.lostDrift++;
      }
    }
    // 手で拾う（歩いて触れる）
    if (p.swim <= 0) {
      for (const d of [...this.debris]) {
        if (d.state === 'hooked' || d.fast) continue;
        const near = d.state === 'stuck' ? Math.abs(d.x - p.x) <= 1 && Math.abs(Math.round(d.y) - p.y) <= 1 : Math.hypot(d.x - p.x, d.y - p.y) < 0.75;
        if (near) this.collect(d, 'hand');
      }
    }
  }

  // ───────── サメ ─────────
  private setPhase(ph: Shark['phase'], t = 0): void {
    this.shark.phase = ph;
    this.shark.t = t;
    this.ev.phase = ph;
  }
  /** 今の縁で来るサメの気の強さ（突く回数） */
  sharkPatience(): number {
    const e = this.edgeLen();
    return Math.max(1, Math.round(this.T.patBase + e * this.T.patEdge + Math.max(0, e - this.T.edgeKnee) * this.T.kneePat));
  }
  /** 今の縁で来るサメが食べるマスの上限 */
  sharkAppetite(): number {
    const e = this.edgeLen();
    const T = this.T;
    const base = Math.max(1, Math.round(T.patBase + e * T.patEdge));
    return Math.ceil(base / 2) + T.eatAdd + Math.floor(Math.max(0, e - T.edgeKnee) * T.kneeEat);
  }
  edgeTiles(): Tile[] {
    return this.tiles.filter((t) => this.waterSides(t).length > 0);
  }
  private pickTarget(near: { x: number; y: number } | null): Tile | null {
    const T = this.T;
    const p = this.player;
    const es = this.edgeTiles();
    if (!es.length) return null;
    if (near) {
      // 食べた所の隣（一番近い縁）へ
      let best: Tile | null = null;
      let bd = 1e9;
      for (const t of es) {
        const d = Math.abs(t.x - near.x) + Math.abs(t.y - near.y) + (t.kind === 'wall' ? 3 : 0);
        if (d < bd) {
          bd = d;
          best = t;
        }
      }
      return best;
    }
    const ws = es.map((t) => {
      let w = 1;
      if (t.kind === 'net') w *= T.netPref;
      if (t.kind === 'wall') w *= T.wallPref;
      if (t.hp < t.maxHp) w *= T.dmgPref;
      w *= 1 + (Math.abs(t.x - p.x) + Math.abs(t.y - p.y)) / T.farDiv;
      return w;
    });
    let r = this.rng() * ws.reduce((a, b) => a + b, 0);
    for (let i = 0; i < es.length; i++) {
      r -= ws[i];
      if (r <= 0) return es[i];
    }
    return es[es.length - 1];
  }
  private aim(t: Tile, warn: number): void {
    const s = this.shark;
    const sides = this.waterSides(t);
    const [sx, sy] = sides[Math.floor(this.rng() * sides.length)];
    s.tx = t.x;
    s.ty = t.y;
    s.sx = sx;
    s.sy = sy;
    this.setPhase('warn', warn);
  }
  /** 呼んだ時の空腹の進み（70 で 0・100 で 1） */
  hungerProg(): number {
    const T = this.T;
    return Math.max(0, Math.min(1, (this.shark.hunger - T.stalkAt) / (100 - T.stalkAt)));
  }
  /** 今呼んだら減る、追い払う回数と食べるマス（札・ボット用） */
  provokeDiscount(): { pat: number; eat: number } {
    const T = this.T;
    const e = 1 - this.hungerProg();
    return { pat: T.provokedBonus + Math.round(T.earlyBonus * e), eat: Math.round(T.earlyEat * e) };
  }
  private startAttack(t: Tile, provoked: boolean): void {
    // eslint-disable-next-line no-param-reassign
    const s = this.shark;
    s.provoked = provoked;
    const disc = provoked ? this.provokeDiscount() : { pat: 0, eat: 0 };
    s.patience = this.sharkPatience() - disc.pat;
    s.patience = Math.max(1, s.patience);
    s.eaten = 0;
    s.appetite = Math.max(1, this.sharkAppetite() - disc.eat);
    s.n++;
    s.calmLen = Math.round(this.T.calmT * (this.T.calmMin + (1 - this.T.calmMin) * Math.max(0, Math.min(1, (s.hunger - this.T.stalkAt) / (100 - this.T.stalkAt)))));
    s.blood = false;
    if (provoked && this.T.bloodP > 0) {
      const hurt = this.edgeTiles().filter((q) => q.hp < q.maxHp && q !== t);
      if (hurt.length && this.rng() < this.T.bloodP) {
        hurt.sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp || Math.abs(a.x - t.x) + Math.abs(a.y - t.y) - (Math.abs(b.x - t.x) + Math.abs(b.y - t.y)));
        t = hurt[0];
        s.blood = true;
        this.m.blooded++;
        this.ev.blood = true;
      }
    }
    this.m.attacks++;
    if (provoked) {
      this.m.provoked++;
      this.ev.provoked = true;
    }
    this.aim(t, provoked ? this.T.provokeWarn : this.T.warnT);
  }
  private sinkTile(target: Tile): void {
    const T = this.T;
    this.removeTile(target);
    this.ev.destroyed.push({ x: target.x, y: target.y, kind: target.kind });
    this.m.tilesLost++;
    if (target.kind === 'net') this.m.netsLost++;
    const p = this.player;
    if (p.x === target.x && p.y === target.y) {
      p.swim = T.swimT;
      p.hp -= T.fallDmg;
      this.m.hpLost += T.fallDmg;
      this.m.falls++;
      this.ev.fall = true;
      this.releaseHook();
    }
  }
  private updateShark(): void {
    const T = this.T;
    const s = this.shark;
    s.ang += s.phase === 'stalk' ? 0.05 : 0.025;
    const target = s.tx >= 0 ? this.tileAt(s.tx, s.ty) : null;
    switch (s.phase) {
      case 'circle':
      case 'stalk': {
        const e = this.edgeLen();
        s.rate = T.hungerBase + T.hungerEdge * e + T.kneeHunger * Math.max(0, e - T.edgeKnee);
        s.hunger = Math.min(100, s.hunger + s.rate);
        if (s.phase === 'circle' && s.hunger >= T.stalkAt) this.setPhase('stalk');
        if (s.hunger >= 100) {
          const t = this.pickTarget(null);
          if (t) this.startAttack(t, false);
        }
        break;
      }
      case 'warn': {
        if (!target) {
          const t = this.pickTarget({ x: s.tx, y: s.ty });
          if (t) this.aim(t, T.retargetWarn);
          else this.over = this.died = true;
          break;
        }
        s.t--;
        if (s.t <= 0) {
          this.setPhase('bite');
          s.biteT = T.firstBite;
          if (this.m.firstAttack < 0) this.m.firstAttack = this.tick;
        }
        break;
      }
      case 'bite': {
        if (!target) {
          const t = this.pickTarget({ x: s.tx, y: s.ty });
          if (t) this.aim(t, T.retargetWarn);
          break;
        }
        s.biteT--;
        if (s.biteT <= 0) {
          s.biteT = T.biteEvery;
          target.hp--;
          this.ev.bites.push({ x: target.x, y: target.y, hp: target.hp });
          if (target.hp <= 0) {
            this.sinkTile(target);
            if (s.provoked) this.m.lostProvoked++;
            else this.m.lostChosen++;
            s.eaten++;
            if (!this.tiles.length) {
              this.over = this.died = true;
              break;
            }
            if (s.eaten >= s.appetite) {
              this.setPhase('flee', T.fleeT);
            } else {
              const t = this.pickTarget({ x: target.x, y: target.y });
              if (t) this.aim(t, T.retargetWarn);
            }
          }
        }
        break;
      }
      case 'flee': {
        s.t--;
        if (s.t <= 0) this.setPhase('calm', s.calmLen || T.calmT);
        s.tx = -1;
        break;
      }
      case 'calm': {
        s.t--;
        s.hunger = 0;
        if (s.t <= 0) {
          this.setPhase('circle');
          if (T.rot) {
            for (const q of [...this.tiles]) {
              if (q.hp >= q.maxHp) continue;
              q.hp--;
              this.ev.rot.push({ x: q.x, y: q.y, hp: q.hp });
              this.m.rotted++;
              if (q.hp <= 0) this.sinkTile(q);
            }
            if (!this.tiles.length) this.over = this.died = true;
          }
        }
        break;
      }
    }
  }

  // ───────── 手番 ─────────
  private act(a: Action): void {
    const T = this.T;
    const p = this.player;
    if (p.swim > 0 || p.busy > 0) return;
    const cheb = (x: number, y: number) => Math.max(Math.abs(x - p.x), Math.abs(y - p.y));
    switch (a.type) {
      case 'wait':
        return;
      case 'move': {
        const dx = Math.sign(a.dx);
        const dy = dx ? 0 : Math.sign(a.dy);
        if (!dx && !dy) return;
        if (dx) p.face = dx;
        if (p.moveCd > 0) return;
        if (!this.tileAt(p.x + dx, p.y + dy)) return;
        this.releaseHook();
        p.x += dx;
        p.y += dy;
        p.moveCd = T.moveCd;
        return;
      }
      case 'hook': {
        if (p.hook >= 0) return;
        let d: Debris | undefined;
        if (a.id !== undefined) d = this.debris.find((q) => q.id === a.id);
        else {
          let bd = 1e9;
          for (const q of this.debris) {
            const dd = Math.hypot(q.x - p.x, q.y - p.y);
            if (q.state !== 'hooked' && !q.fast && dd < bd) {
              bd = dd;
              d = q;
            }
          }
        }
        if (!d || d.state === 'hooked' || d.fast || Math.hypot(d.x - p.x, d.y - p.y) > T.hookR) return;
        d.state = 'hooked';
        p.hook = d.id;
        if (d.x !== p.x) p.face = d.x > p.x ? 1 : -1;
        this.ev.hookThrow = { id: d.id };
        return;
      }
      case 'build': {
        const { x, y, kind } = a;
        if (kind === 'floor') {
          if (Math.abs(x - p.x) + Math.abs(y - p.y) !== 1 || this.tileAt(x, y) || !this.inBuild(x, y) || this.wood < T.costFloor) return;
          this.wood -= T.costFloor;
          this.releaseHook();
          this.addTile(x, y, 'floor', this.tick);
          this.m.built++;
        } else {
          const t = this.tileAt(x, y);
          if (!t || t.kind !== 'floor' || cheb(x, y) > 1) return;
          if (kind === 'net') {
            if (this.cloth < T.costNetCloth || this.wood < T.costNetWood) return;
            this.cloth -= T.costNetCloth;
            this.wood -= T.costNetWood;
            this.m.netsBuilt++;
          } else {
            if (this.wood < T.costWall || this.cloth < T.costWallCloth) return;
            this.wood -= T.costWall;
            this.cloth -= T.costWallCloth;
            this.m.wallsBuilt++;
          }
          this.releaseHook();
          const hpLoss = t.maxHp - t.hp;
          this.removeTile(t);
          const nt = this.addTile(x, y, kind, this.tick);
          nt.hp = Math.max(1, nt.maxHp - hpLoss);
        }
        if (this.shark.phase === 'calm') this.m.calmBuilds++;
        if (x !== p.x) p.face = x > p.x ? 1 : -1;
        p.busy = T.buildTicks;
        this.ev.built.push({ x, y, kind });
        return;
      }
      case 'repair': {
        const t = this.tileAt(a.x, a.y);
        if (!t || t.hp >= t.maxHp || cheb(a.x, a.y) > 1 || this.wood < 1) return;
        this.releaseHook();
        this.wood--;
        t.hp++;
        this.m.repaired++;
        if (this.shark.phase === 'calm') this.m.calmRepairs++;
        p.busy = T.repairTicks;
        this.ev.repaired.push({ x: t.x, y: t.y });
        return;
      }
      case 'strike': {
        if (p.strikeCd > 0) return;
        const s = this.shark;
        p.strikeCd = T.strikeCd;
        if (s.phase === 'bite' && s.tx >= 0 && cheb(s.tx, s.ty) <= 1) {
          s.patience--;
          this.ev.strikes.push({ x: s.tx + s.sx * 0.7, y: s.ty + s.sy * 0.7, left: s.patience });
          if (s.patience <= 0) {
            this.m.drivenOff++;
            this.ev.drivenOff = true;
            this.setPhase('flee', T.fleeT);
          }
          return;
        }
        if (s.phase === 'stalk' && T.provoke) {
          const here = this.tileAt(p.x, p.y);
          if (here && this.waterSides(here).length > 0) {
            this.releaseHook();
            this.startAttack(here, true);
            this.ev.strikes.push({ x: p.x, y: p.y, left: -1 });
          }
        }
        return;
      }
    }
  }

  step(a: Action = { type: 'wait' }): void {
    if (this.over) return;
    const T = this.T;
    this.ev = emptyEvents();
    this.st = null;
    const p = this.player;
    if (p.moveCd > 0) p.moveCd--;
    if (p.busy > 0) p.busy--;
    if (p.strikeCd > 0) p.strikeCd--;
    if (p.swim > 0) {
      p.swim--;
      if (p.swim === 0) {
        // 一番近い足場へ上がる
        let best: Tile | null = null;
        let bd = 1e9;
        for (const t of this.tiles) {
          const d = Math.abs(t.x - p.x) + Math.abs(t.y - p.y);
          if (d < bd) {
            bd = d;
            best = t;
          }
        }
        if (best) {
          p.x = best.x;
          p.y = best.y;
        }
      }
    }
    this.act(a);
    this.band = this.bandAt(this.tick);
    const calm = this.shark.phase === 'calm';
    if (this.rng() < (1 / T.spawnEvery) * (calm ? T.calmSpawnMul : 1)) this.spawn();
    if (this.rapids.length) this.spawnRapids();
    this.updateDebris();
    this.updateShark();
    if (this.tick % T.regenEvery === 0 && p.hp < p.maxHp && p.swim <= 0) p.hp = Math.min(p.maxHp, p.hp + 1);
    if (p.hp <= 0) this.over = this.died = true;
    this.tick++;
    if (this.tick >= T.maxTick) this.over = true;
    this.updateMetrics();
  }

  score(): number {
    let v = 0;
    for (const t of this.tiles) v += tileValue(t.kind, this.T);
    v += (this.wood + this.cloth) / 10;
    return this.died ? v * 0.5 : v;
  }
  private updateMetrics(): void {
    const m = this.m;
    m.tiles = this.tiles.length;
    m.nets = this.tiles.filter((t) => t.kind === 'net').length;
    m.walls = this.tiles.filter((t) => t.kind === 'wall').length;
    m.edge = Math.round(this.edgeLen() * 10) / 10;
    m.cols = this.coveredCols();
    m.peakTiles = Math.max(m.peakTiles, m.tiles);
    m.score = Math.round(this.score() * 100) / 100;
  }

  /** 描画・ボット用（コピーしない。書き換えないこと） */
  peek(): GameState {
    if (!this.st) this.st = this.build();
    return this.st;
  }
  getState(): GameState {
    return JSON.parse(JSON.stringify(this.peek()));
  }
  private build(): GameState {
    const T = this.T;
    return {
      seed: this.seed,
      tick: this.tick,
      maxTick: T.maxTick,
      over: this.over,
      died: this.died,
      w: T.w,
      h: T.h,
      tiles: this.tiles,
      debris: this.debris,
      shark: this.shark,
      player: this.player,
      wood: this.wood,
      cloth: this.cloth,
      woodCap: T.woodCap,
      clothCap: T.clothCap,
      band: this.band,
      rapids: this.rapids,
      metrics: this.m,
    };
  }
}
