/**
 * 054-flagship-liftwall — 「地下で掘って流した鉱石で、予告された大波から拠点を守る」横から見た地下と地上。
 * 地下: 手で掘って背負う（苦行）→ ドリル（半自動）→ ベルトで縦坑へ（自動）→ 律速を見て広げる（053 の芯）。
 * 運び上げた1個が ¥ になり、地上の壁（¥10）・油壺（¥40）と地下の機械に使う（どの鉱脈から先に掘るか＝波に間に合うか）。
 * 地上: 予告された4つの波が左右から拠点（巻き上げ機の櫓）へ歩いてくる。敵は「歩く＋壁の HP÷壊す力＋堀を登る時間」が
 * 安い側を選ぶ（051 の経路コスト）。堀に落ちて登れない間に油壺が燃やす（051 の一掃）。自分は地上に立てば武器が自動で当たり、
 * 倒した数でレベルアップの3択（052 の芯、武器 Lv5＋組の受け身で進化）。
 * 純TS・決定論（乱数は rng.ts のみ）。
 */
import { mulberry32, randInt, type Rng } from './rng';
import {
  DX,
  DY,
  DIR_NAMES,
  EVO_PAIR,
  NAMES,
  PASSIVES,
  T,
  WEAPONS,
  type Action,
  type Card,
  type Dir,
  type Enemy,
  type Ev,
  type GameState,
  type KillBy,
  type Machine,
  type Pocket,
  type TileKind,
  type WaveDef,
  type Weapon,
  type WeaponId,
} from './types';

export const VERSION = '0.3.0';

/** 調整できる数値（?tune=k=v や --tune k=v で変える） */
export const TUNE = {
  W: 40,
  H: 24,
  shaftX: 20,
  /** 打ち切り（tick）。大波が終わらなくても拠点が残っていれば勝ち */
  limit: 9000,
  startMoney: 20,
  walkTicks: 2,
  oreTicks: 5,
  bagCap: 8,
  digDirt: 3,
  digStone: 7,
  digHard: 13,
  drillTicks: 12,
  drillBuf: 10,
  drillR: 2,
  drillBase: 50,
  drillFirst: 35,
  drillStep: 30,
  drill2: 9,
  drill3: 6,
  bladeCost2: 200,
  bladeCost3: 400,
  beltCost: 1,
  beltTicks: 5,
  belt2: 3,
  belt3: 2,
  beltCost2: 200,
  beltCost3: 400,
  liftCap: 20,
  lift1: 6,
  lift2: 4,
  lift3: 3,
  lift4: 2,
  liftCost2: 90,
  liftCost3: 250,
  liftCost4: 400,
  ore0: 6,
  ore1: 13,
  ore2: 20,
  val0: 1,
  val1: 2,
  val2: 3,
  pockets0: 4,
  pockets1: 4,
  pockets2: 4,
  // ── 地上の守り ──
  coreHp: 300,
  wallCost: 10,
  wallHp: 60,
  jarCost: 40,
  oilDmg: 60,
  /** 堀に何体沈むと燃えるか */
  oilN: 3,
  oilCd: 150,
  /** 油壺が1回燃えるごとの油代（¥。足りないと燃えない） */
  oilFuel: 10,
  /** 壁の強化（全部の壁）Lv2・Lv3 の HP と値段 */
  wallHp2: 130,
  wallHp3: 260,
  wallUp2: 150,
  wallUp3: 300,
  /** 油の強化（全部の油壺）Lv2・Lv3 の倍率と値段 */
  oil2: 1.7,
  oil3: 2.6,
  oilUp2: 150,
  oilUp3: 300,
  /** 堀を1段登る tick（歩く者・重い者） */
  climbW: 20,
  /** 堀1段に沈める数（あふれた敵は仲間の上を渡る） */
  pitCap: 2,
  climbB: 30,
  /** 1列歩く tick */
  speedW: 5,
  speedB: 8,
  /** 壁・拠点を叩く力（1tick） */
  bashW: 0.6,
  bashB: 2.5,
  /** 1つの壁を同時に叩ける数 */
  bashMax: 4,
  hpW: 10,
  hpB: 60,
  /** 敵が道を選ぶ時の見積りのぶれ（±） */
  sideNoise: 0.15,
  // ── 波（予告つき） ──
  waveMul: 1,
  hpMul: 1,
  /** 波ごとの敵の HP の倍率 */
  wh1: 1,
  wh2: 2.2,
  wh3: 4,
  wh4: 9,
  /** 第3波の数（v0.2.0 で表に出した） */
  w3W: 60,
  w3B: 8,
  bigW: 200,
  bigB: 25,
  // ── 自分の武器（052 から） ──
  /** 1 で進化あり */
  evo: 1,
  /** 自分の武器のダメージの倍率 */
  wDmg: 0.6,
  xpW: 1,
  xpB: 6,
  /** 次の段までの経験＝xpBase＋xpStep×段 */
  xpBase: 5,
  xpStep: 5,
  // ── v0.2.0 ──
  /** 主脈（深い所の大きい金の脈。第 motherWave 波を凌ぐと見える）: 0 で無し */
  mother: 1,
  motherWave: 1,
  motherCells: 12,
  motherOre: 30,
  /** 第3波・大波の別働隊（高い方の道から来る割合） */
  flank3: 0.25,
  flank4: 0.15,
  /** 波を凌ぐと宝箱（1段上がる。進化できる武器があれば必ず進化の札） */
  chest: 1,
  // ── v0.3.0 ──
  /** 壁・油の強化 Lv4（後半のお金の使い道。値段 -1 で無し） */
  wallHp4: 450,
  wallUp4: 500,
  oil4: 3.6,
  oilUp4: 500,
  /** 宝箱（進化できない時）: 一番強い武器（Lv5 未満）をこの段だけ上げる札だけにする（0 で v0.2.0 の3択） */
  chestUp: 1,
  /** 第2波の別働隊の割合・第3波の重い者が別働隊に回る割合 */
  flank2: 0,
  flankB3: 0.5,
};

const V2: Partial<typeof TUNE> = { wallUp4: -1, oilUp4: -1, chestUp: 0, flank2: 0, flankB3: 0, wh3: 5, wh4: 10 };
const V1: Partial<typeof TUNE> = { ...V2, mother: 0, chest: 0, flank3: 0, flank4: 0, wh2: 1.8, wh3: 3, wh4: 4.5 };

/** 前の版の規則に戻す（--preset 054v1 ＝ v0.1.0） */
export function applyPreset(name: string | null | undefined): void {
  if (name === '054v1') Object.assign(TUNE, V1);
  if (name === '054v2') Object.assign(TUNE, V2);
}

export const tierVal = (t: number) => [TUNE.val0, TUNE.val1, TUNE.val2][t] ?? 1;
export const beltTicksOf = (lv: number) => [TUNE.beltTicks, TUNE.belt2, TUNE.belt3][Math.max(0, Math.min(2, lv - 1))];
export const drillTicksOf = (lv: number) => [TUNE.drillTicks, TUNE.drill2, TUNE.drill3][Math.max(0, Math.min(2, lv - 1))];
const bladeCostOf = (lv: number) => (lv >= 3 || TUNE.bladeCost2 < 0 ? -1 : [TUNE.bladeCost2, TUNE.bladeCost3][lv - 1]);
const beltCostOf = (lv: number) => (lv >= 3 || TUNE.beltCost2 < 0 ? -1 : [TUNE.beltCost2, TUNE.beltCost3][lv - 1]);
export const liftTicks = (lv: number) => [TUNE.lift1, TUNE.lift2, TUNE.lift3, TUNE.lift4][Math.max(0, Math.min(3, lv - 1))];
const liftCostOf = (lv: number) => (lv >= 4 ? -1 : [TUNE.liftCost2, TUNE.liftCost3, TUNE.liftCost4][lv - 1]);
export const wallHpOf = (lv: number) => [TUNE.wallHp, TUNE.wallHp2, TUNE.wallHp3, TUNE.wallHp4][Math.max(0, Math.min(3, lv - 1))];
const wallUpOf = (lv: number) => (lv >= 4 || (lv === 3 && TUNE.wallUp4 < 0) ? -1 : [TUNE.wallUp2, TUNE.wallUp3, TUNE.wallUp4][lv - 1]);
export const oilMulOf = (lv: number) => [1, TUNE.oil2, TUNE.oil3, TUNE.oil4][Math.max(0, Math.min(3, lv - 1))];
const oilUpOf = (lv: number) => (lv >= 4 || (lv === 3 && TUNE.oilUp4 < 0) ? -1 : [TUNE.oilUp2, TUNE.oilUp3, TUNE.oilUp4][lv - 1]);

export const isSolid = (t: number) => t === T.DIRT || t === T.STONE || t === T.HARD;
export const isWalk = (t: number) => t === T.AIR || t === T.TUN || t === T.SHAFT;

/** 波の表（予告つき。最後が大波） */
export function waveTable(): WaveDef[] {
  const m = TUNE.waveMul;
  const h = TUNE.hpMul;
  return [
    { at: 1200, walkers: Math.round(12 * m), brutes: 0, span: 80, hpMul: TUNE.wh1 * h, name: '第1波', big: false },
    { at: 2700, walkers: Math.round(30 * m), brutes: Math.round(3 * m), span: 150, hpMul: TUNE.wh2 * h, name: '第2波', big: false },
    { at: 4200, walkers: Math.round(TUNE.w3W * m), brutes: Math.round(TUNE.w3B * m), span: 220, hpMul: TUNE.wh3 * h, name: '第3波', big: false },
    { at: 5700, walkers: Math.round(TUNE.bigW * m), brutes: Math.round(TUNE.bigB * m), span: 400, hpMul: TUNE.wh4 * h, name: '大波', big: true },
  ];
}

/** 武器の数値（段・進化・腕力の倍率込み） */
export function weaponStats(w: Weapon, might: number) {
  const mul = (1 + 0.2 * might) * TUNE.wDmg;
  const L = w.lv;
  switch (w.id) {
    case 'whip':
      return { cd: 12, r: 2 + 0.3 * L + (w.evo ? 1 : 0), dmg: (8 + 4 * L) * mul * (w.evo ? 1.6 : 1), n: 0 };
    case 'wand':
      return { cd: 10, r: 8, dmg: (10 + 5 * L) * mul * (w.evo ? 1.5 : 1), n: 1 + Math.floor(L / 2) + (w.evo ? 2 : 0) };
    case 'pot':
      return { cd: 28 - 2 * L, r: w.evo ? 2.5 : 1.5, dmg: (12 + 6 * L) * mul * (w.evo ? 1.8 : 1), n: 7 };
    case 'aura':
      return { cd: 5, r: (1.5 + 0.3 * L) * (w.evo ? 1.5 : 1), dmg: (2 + 1.2 * L) * mul * (w.evo ? 1.5 : 1), n: 0 };
  }
}

export class Game {
  readonly seed: number;
  private s: GameState;
  private rng: Rng;
  /** 戦いの乱数（3択・道のぶれ）。地形の乱数と分ける */
  private crng: Rng;
  private mAt = new Map<number, Machine>();
  private nextId = 1;
  private inflowLog: number[] = [];
  /** 守りが変わったら見込みを出し直す */
  private defDirty = true;
  private fdCache: number[] = [];
  private spawnAcc = 0;
  private wallDmgWave = 0;

  constructor(seed: number) {
    this.seed = seed;
    this.rng = mulberry32(seed * 2654435761 + 17);
    this.crng = mulberry32(seed * 40503 + 99991);
    this.s = this.generate();
    this.offer();
  }

  get over(): boolean {
    return this.s.over;
  }

  peek(): GameState {
    return this.s;
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.s));
  }

  idx(x: number, y: number): number {
    return y * this.s.W + x;
  }

  machineAt(x: number, y: number): Machine | undefined {
    return this.mAt.get(this.idx(x, y));
  }

  // ─────────────── 生成 ───────────────

  private generate(): GameState {
    const W = TUNE.W;
    const H = TUNE.H;
    const sx = TUNE.shaftX;
    const r = this.rng;
    const tiles: number[] = new Array(W * H).fill(T.DIRT);
    const hp: number[] = new Array(W * H).fill(0);
    const ore: number[] = new Array(W * H).fill(0);
    const tier: number[] = new Array(W * H).fill(0);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        let k: TileKind;
        if (y === 0) k = T.AIR;
        else if (y <= 2) k = T.DIRT;
        else if (y <= 7) k = r() < 0.14 ? T.STONE : T.DIRT;
        else if (y <= 14) k = r() < 0.12 ? T.HARD : r() < 0.08 ? T.DIRT : T.STONE;
        else k = r() < 0.1 ? T.STONE : T.HARD;
        if (x === sx && y >= 1) k = T.SHAFT;
        tiles[i] = k;
      }
    for (let c = 0; c < 5; c++) {
      const y = 4 + randInt(r, H - 6);
      const x0 = 2 + randInt(r, W - 6);
      const len = 2 + randInt(r, 3);
      for (let x = x0; x < Math.min(W, x0 + len); x++) if (x !== sx) tiles[y * W + x] = T.TUN;
    }
    const pockets: Pocket[] = [];
    const bands: [number, number, number, number][] = [
      [0, 4, 7, TUNE.pockets0],
      [1, 9, 13, TUNE.pockets1],
      [2, 16, H - 3, TUNE.pockets2],
    ];
    const centers: [number, number][] = [];
    for (const [tr, y0, y1, n] of bands) {
      let made = 0;
      for (let tries = 0; made < n && tries < 600; tries++) {
        const x = 2 + randInt(r, W - 6);
        const y = y0 + randInt(r, y1 - y0 + 1);
        // 縦坑（x=sx）の左右3マスには置かない（鉱脈の4列が縦坑にかからない）
        if (x + 3 >= sx - 2 && x <= sx + 2) continue;
        if (centers.some(([cx, cy]) => Math.abs(cx - x) < 6 && Math.abs(cy - y) < 4)) continue;
        centers.push([x, y]);
        const cand: number[] = [];
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 4; dx++) cand.push((y + dy) * W + (x + dx));
        const want = 5 + randInt(r, 3);
        const cells = [cand[0], cand[1]];
        const rest = cand.slice(2);
        while (cells.length < want && rest.length) cells.push(rest.splice(randInt(r, rest.length), 1)[0]);
        const per = [TUNE.ore0, TUNE.ore1, TUNE.ore2][tr];
        for (const c of cells) {
          tiles[c] = T.ORE;
          ore[c] = per;
          tier[c] = tr;
        }
        cells.sort((a, b) => a - b);
        pockets.push({ id: pockets.length, tier: tr as 0 | 1 | 2, cells, total: per * cells.length * tierVal(tr) });
        made++;
      }
    }
    // v0.2.0: 主脈（深い所に隠れた大きい金の脈。硬い岩の下にあって、第 motherWave 波を凌ぐと見える）
    let mother: number[] = [];
    if (TUNE.mother) {
      const n = Math.max(2, TUNE.motherCells);
      const w = Math.ceil(n / 2);
      for (let tries = 0; tries < 200; tries++) {
        const x0 = 2 + randInt(r, W - 4 - w);
        if (x0 + w - 1 >= sx - 3 && x0 <= sx + 3) continue;
        const cells: number[] = [];
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < w && cells.length < n; dx++) cells.push((H - 3 + dy) * W + x0 + dx);
        if (cells.some((c) => tiles[c] === T.ORE)) continue;
        mother = cells;
        break;
      }
      for (const c of mother) tiles[c] = T.HARD;
    }
    for (let i = 0; i < W * H; i++) hp[i] = tiles[i] === T.DIRT ? TUNE.digDirt : tiles[i] === T.STONE ? TUNE.digStone : tiles[i] === T.HARD ? TUNE.digHard : 0;
    return {
      version: VERSION,
      seed: this.seed,
      tick: 0,
      W,
      H,
      shaftX: sx,
      tiles,
      hp,
      ore,
      tier,
      pockets,
      machines: [],
      player: {
        x: sx + 2,
        y: 0,
        face: 1,
        cd: 0,
        bag: 0,
        bagT: [],
        bagCap: TUNE.bagCap,
        lay: false,
        digCell: -1,
        digProg: 0,
        swung: false,
        lv: 1,
        xp: 0,
        next: TUNE.xpBase + TUNE.xpStep,
        weapons: [],
        passives: {},
      },
      lift: { lv: 1, queue: 0, qT: [], cap: TUNE.liftCap, cd: liftTicks(1), delivered: 0, items: 0, full: false },
      money: TUNE.startMoney,
      core: TUNE.coreHp,
      coreMax: TUNE.coreHp,
      wall: new Array(W).fill(0),
      wallMax: TUNE.wallHp,
      wallLv: 1,
      wallUpCost: wallUpOf(1),
      oilLv: 1,
      oilUpCost: oilUpOf(1),
      jars: [],
      enemies: [],
      waves: waveTable(),
      waveIdx: 0,
      active: -1,
      spawned: 0,
      westShare: 0.5,
      mother,
      motherShown: false,
      choices: [],
      over: false,
      won: false,
      drillCost: TUNE.drillFirst >= 0 ? TUNE.drillFirst : TUNE.drillBase,
      liftCost: liftCostOf(1),
      beltLv: 1,
      beltCost: beltCostOf(1),
      bladeLv: 1,
      bladeCost: bladeCostOf(1),
      rates: { drill: 0, lift: Math.round(600 / liftTicks(1)), inflow: 0, lane: Math.round(600 / beltTicksOf(1)), entries: 0 },
      bottleneck: 'hand',
      events: [],
      metrics: {
        upPerMin: [],
        firstDrillTick: -1,
        firstFlowTick: -1,
        handMined: 0,
        drillMined: 0,
        handIn: 0,
        liftFullTicks: 0,
        beltJamTicks: 0,
        spent: { drill: 0, belt: 0, lift: 0, beltUp: 0, blade: 0, wall: 0, jar: 0, wallUp: 0, oilUp: 0, fuel: 0 },
        drillsPlaced: 0,
        beltsPlaced: 0,
        wallsPlaced: 0,
        jarsPlaced: 0,
        maxDrills: 0,
        bottleneck: [],
        walked: 0,
        maxEntries: 0,
        waves: [],
        coreLost: 0,
        firstKillTick: -1,
        evoTick: {},
        picks: [],
        surfaceTicks: 0,
        waveTicks: 0,
        waveSurface: 0,
        upByTier: [0, 0, 0],
        atWave: [],
      },
    };
  }

  // ─────────────── 1 tick ───────────────

  step(a: Action = { type: 'wait' }): void {
    const s = this.s;
    if (s.over) return;
    s.events = [];
    // レベルアップの3択が出ている間は時間が止まる
    if (s.choices.length) {
      if (a.type === 'pick') this.pick(a.i);
      return;
    }
    s.player.swung = false;
    this.act(a);
    this.tickDrills();
    this.pickup();
    this.tickBelts();
    this.tickLift();
    this.dumpBag();
    this.tickWaves();
    this.tickEnemies();
    this.tickWeapons();
    this.tickJars();
    this.reap();
    s.tick++;
    this.bookkeep();
  }

  private ev(e: Ev): void {
    this.s.events.push(e);
  }

  /** 列 x の堀の深さ（y=1 から下に続く掘った所の数、最大6）。拠点の列は 0 */
  fd(x: number): number {
    if (!this.defDirty && this.fdCache.length) return this.fdCache[x];
    this.recalcDefense();
    return this.fdCache[x];
  }

  private recalcDefense(): void {
    const s = this.s;
    const out: number[] = [];
    for (let x = 0; x < s.W; x++) {
      let d = 0;
      if (Math.abs(x - s.shaftX) > 1) for (let y = 1; y < Math.min(s.H, 7); y++) {
        if (isWalk(s.tiles[this.idx(x, y)])) d++;
        else break;
      }
      out.push(d);
    }
    this.fdCache = out;
    this.defDirty = false;
    s.westShare = this.shareWest();
  }

  /** 片側の道の見積り（tick）: 歩く＋壁の HP÷壊す力＋堀を登る時間 */
  sideCost(west: boolean): number {
    const s = this.s;
    const cx = s.shaftX;
    let cost = 0;
    let prev = west ? this.fd(0) : this.fd(s.W - 1);
    const xs: number[] = [];
    if (west) for (let x = 1; x <= cx - 2; x++) xs.push(x);
    else for (let x = s.W - 2; x >= cx + 2; x--) xs.push(x);
    for (const x of xs) {
      const f = this.fd(x);
      cost += TUNE.speedW;
      if (s.wall[x] > 0) cost += s.wall[x] / (TUNE.bashMax * TUNE.bashW);
      if (prev > f) cost += (prev - f) * TUNE.climbW;
      prev = f;
    }
    return cost;
  }

  /** 西から来る見込みの割合（ぶれ ±sideNoise を格子で数える） */
  private shareWest(): number {
    const cw = this.sideCost(true);
    const ce = this.sideCost(false);
    const N = 20;
    let w = 0;
    for (let i = 0; i <= N; i++)
      for (let j = 0; j <= N; j++) {
        const a = cw * (1 + TUNE.sideNoise * (2 * (i / N) - 1));
        const b = ce * (1 + TUNE.sideNoise * (2 * (j / N) - 1));
        if (a < b) w += 1;
        else if (a === b) w += 0.5;
      }
    return w / ((N + 1) * (N + 1));
  }

  private act(a: Action): void {
    const s = this.s;
    const p = s.player;
    if (p.cd > 0) p.cd--;
    if (a.type !== 'move') {
      p.digCell = -1;
      p.digProg = 0;
    }
    switch (a.type) {
      case 'move': {
        const d = DIR_NAMES.indexOf(a.dir) as Dir;
        if (d < 0) return;
        p.face = d;
        const nx = p.x + DX[d];
        const ny = p.y + DY[d];
        if (nx < 0 || ny < 0 || nx >= s.W || ny >= s.H) return;
        const ni = this.idx(nx, ny);
        const t = s.tiles[ni];
        if (isWalk(t)) {
          p.digCell = -1;
          p.digProg = 0;
          if (p.cd > 0) return;
          const from = this.idx(p.x, p.y);
          if (p.lay) {
            if (p.y === 0) this.placeWall(p.x, true);
            else this.layBelt(from, d);
          }
          p.x = nx;
          p.y = ny;
          p.cd = TUNE.walkTicks - 1;
          s.metrics.walked++;
          this.pickup();
          return;
        }
        // 壁の下は掘れない
        if (ny === 1 && s.wall[nx] > 0) {
          if (s.tick % 10 === 0) this.ev({ k: 'deny', x: nx, y: ny, why: '壁の下は掘れない' });
          return;
        }
        if (p.digCell !== ni) {
          p.digCell = ni;
          p.digProg = 0;
        }
        p.digProg++;
        p.swung = true;
        if (t === T.ORE) {
          if (p.bag >= p.bagCap) {
            p.digProg = 0;
            if (s.tick % 10 === 0) this.ev({ k: 'deny', x: nx, y: ny, why: '背負い袋が満杯—縦坑へ' });
            return;
          }
          if (p.digProg >= TUNE.oreTicks) {
            p.digProg = 0;
            p.bag++;
            p.bagT.push(s.tier[ni]);
            s.metrics.handMined++;
            this.takeOre(ni, 'hand');
          } else this.ev({ k: 'chip', x: nx, y: ny, tile: t as TileKind });
        } else if (isSolid(t)) {
          if (p.digProg >= s.hp[ni]) {
            s.tiles[ni] = T.TUN;
            s.hp[ni] = 0;
            p.digCell = -1;
            p.digProg = 0;
            this.defDirty = true;
            this.ev({ k: 'dig', x: nx, y: ny, tile: t as TileKind });
          } else this.ev({ k: 'chip', x: nx, y: ny, tile: t as TileKind });
        }
        return;
      }
      case 'place': {
        if (a.kind === 'wall') {
          this.placeWall(p.x, false);
          return;
        }
        if (a.kind === 'jar') {
          this.placeJar();
          return;
        }
        const why = this.canPlaceDrill(p.x, p.y);
        if (why) {
          this.ev({ k: 'deny', x: p.x, y: p.y, why });
          return;
        }
        const cost = s.drillCost;
        s.money -= cost;
        s.metrics.spent.drill += cost;
        s.metrics.drillsPlaced++;
        const m: Machine = { id: this.nextId++, kind: 'drill', x: p.x, y: p.y, dir: 0, cd: TUNE.drillTicks, buf: 0, bufT: [], mined: 0, item: null, jam: 0, paid: cost };
        this.addMachine(m);
        this.ev({ k: 'place', kind: 'drill', x: p.x, y: p.y, cost });
        if (s.metrics.firstDrillTick < 0) {
          s.metrics.firstDrillTick = s.tick;
          this.ev({ k: 'banner', text: '最初のドリル! もう手で掘らなくていい', color: '#ffd84a' });
        }
        return;
      }
      case 'remove': {
        if (p.y === 0 && s.wall[p.x] > 0) {
          const back = Math.floor((TUNE.wallCost * s.wall[p.x]) / s.wallMax);
          s.wall[p.x] = 0;
          s.money += back;
          this.defDirty = true;
          this.ev({ k: 'remove', kind: 'wall', x: p.x, y: 0, refund: back });
          return;
        }
        const j = s.jars.find((jj) => jj.x === p.x && jj.y === p.y);
        if (j) {
          s.jars = s.jars.filter((jj) => jj !== j);
          s.money += TUNE.jarCost;
          this.ev({ k: 'remove', kind: 'jar', x: p.x, y: p.y, refund: TUNE.jarCost });
          return;
        }
        const m = this.mAt.get(this.idx(p.x, p.y));
        if (m) this.removeMachine(m, true);
        return;
      }
      case 'lay':
        p.lay = a.on;
        return;
      case 'upgrade':
        this.upgrade(a.what ?? 'lift');
        return;
      default:
        p.digCell = -1;
        p.digProg = 0;
    }
  }

  private upgrade(what: 'lift' | 'belt' | 'drill' | 'wall' | 'oil'): void {
    const s = this.s;
    const p = s.player;
    if (what === 'wall' || what === 'oil') {
      const c = what === 'wall' ? s.wallUpCost : s.oilUpCost;
      if (c < 0 || s.money < c) {
        this.ev({ k: 'deny', x: p.x, y: p.y, why: c < 0 ? 'もう最大' : `¥${c} 要る` });
        return;
      }
      s.money -= c;
      if (what === 'wall') {
        s.metrics.spent.wallUp += c;
        s.wallLv++;
        s.wallUpCost = wallUpOf(s.wallLv);
        this.setWallMax();
        this.ev({ k: 'upgrade', lv: s.wallLv, cost: c, what: 'wall' });
        this.ev({ k: 'banner', text: `壁 Lv${s.wallLv}（1枚 HP ${s.wallMax}、今ある壁も）`, color: '#d8c8a8', key: 'up' });
      } else {
        s.metrics.spent.oilUp += c;
        s.oilLv++;
        s.oilUpCost = oilUpOf(s.oilLv);
        this.ev({ k: 'upgrade', lv: s.oilLv, cost: c, what: 'oil' });
        this.ev({ k: 'banner', text: `油 Lv${s.oilLv}（1回 ${Math.round(this.oilDmg())} ダメージ）`, color: '#ffb347', key: 'up' });
      }
      return;
    }
    if (what === 'drill') {
      const c = s.bladeCost;
      if (c < 0 || s.money < c) {
        this.ev({ k: 'deny', x: p.x, y: p.y, why: c < 0 ? '刃は最大' : `¥${c} 要る` });
        return;
      }
      s.money -= c;
      s.metrics.spent.blade += c;
      s.bladeLv++;
      s.bladeCost = bladeCostOf(s.bladeLv);
      this.ev({ k: 'upgrade', lv: s.bladeLv, cost: c, what: 'drill' });
      this.ev({ k: 'banner', text: `ドリルの刃 Lv${s.bladeLv}（1台 毎分 ${Math.round(600 / drillTicksOf(s.bladeLv))} 個）`, color: '#ffd84a', key: 'up' });
      return;
    }
    if (what === 'belt') {
      const c = s.beltCost;
      if (c < 0 || s.money < c) {
        this.ev({ k: 'deny', x: p.x, y: p.y, why: c < 0 ? 'ベルトは最大' : `¥${c} 要る` });
        return;
      }
      s.money -= c;
      s.metrics.spent.beltUp += c;
      s.beltLv++;
      s.beltCost = beltCostOf(s.beltLv);
      this.ev({ k: 'upgrade', lv: s.beltLv, cost: c, what: 'belt' });
      this.ev({ k: 'banner', text: `ベルト Lv${s.beltLv}（1本 毎分 ${Math.round(600 / beltTicksOf(s.beltLv))} 個）`, color: '#ffcf6a', key: 'up' });
      return;
    }
    const c = s.liftCost;
    if (c < 0 || s.money < c) {
      this.ev({ k: 'deny', x: s.shaftX, y: 0, why: c < 0 ? '巻き上げ機は最大' : `¥${c} 要る` });
      return;
    }
    s.money -= c;
    s.metrics.spent.lift += c;
    s.lift.lv++;
    s.liftCost = liftCostOf(s.lift.lv);
    s.lift.cd = Math.min(s.lift.cd, liftTicks(s.lift.lv));
    this.ev({ k: 'upgrade', lv: s.lift.lv, cost: c, what: 'lift' });
    this.ev({ k: 'banner', text: `巻き上げ機 Lv${s.lift.lv}（毎分 ${Math.round(600 / liftTicks(s.lift.lv))} 個）`, color: '#7fd6ff', key: 'up' });
  }

  /** 壁を置けない理由（置けるなら空文字） */
  canPlaceWall(x: number): string {
    const s = this.s;
    if (Math.abs(x - s.shaftX) <= 1) return '拠点の上には置けない';
    if (s.wall[x] > 0) return 'もう壁がある';
    if (this.fd(x) > 0) return '堀の上には置けない';
    if (s.money < TUNE.wallCost) return `¥${TUNE.wallCost} 要る`;
    return '';
  }

  private placeWall(x: number, quiet: boolean): void {
    const s = this.s;
    if (s.player.y !== 0) {
      if (!quiet) this.ev({ k: 'deny', x, y: s.player.y, why: '壁は地上に置く' });
      return;
    }
    const why = this.canPlaceWall(x);
    if (why) {
      if (!quiet || why.startsWith('¥')) this.ev({ k: 'deny', x, y: 0, why });
      return;
    }
    s.money -= TUNE.wallCost;
    s.metrics.spent.wall += TUNE.wallCost;
    s.metrics.wallsPlaced++;
    s.wall[x] = s.wallMax;
    this.defDirty = true;
    this.ev({ k: 'place', kind: 'wall', x, y: 0, cost: TUNE.wallCost });
  }

  /** 油壺を置けない理由 */
  canPlaceJar(x: number, y: number): string {
    const s = this.s;
    const f = this.fd(x);
    if (y < 1 || f < 1 || y > f) return '堀の底に置く（地上から下へ掘った所）';
    if (s.jars.some((j) => j.x === x)) return 'この列にはもう油壺がある';
    if (s.money < TUNE.jarCost) return `¥${TUNE.jarCost} 要る`;
    return '';
  }

  private placeJar(): void {
    const s = this.s;
    const p = s.player;
    const why = this.canPlaceJar(p.x, p.y);
    if (why) {
      this.ev({ k: 'deny', x: p.x, y: p.y, why });
      return;
    }
    s.money -= TUNE.jarCost;
    s.metrics.spent.jar += TUNE.jarCost;
    s.metrics.jarsPlaced++;
    s.jars.push({ x: p.x, y: this.fd(p.x), cd: 0, fired: 0, kills: 0 });
    this.ev({ k: 'place', kind: 'jar', x: p.x, y: this.fd(p.x), cost: TUNE.jarCost });
  }

  canPlaceDrill(x: number, y: number): string {
    const s = this.s;
    const i = this.idx(x, y);
    if (s.tiles[i] !== T.TUN) return '坑道の中に置く';
    const m = this.mAt.get(i);
    if (m && m.kind === 'drill') return 'もう置いてある';
    if (m) return 'ベルトの上には置けない（片付けてから）';
    if (!this.oreInRange(x, y)) return '周り5×5に鉱石が無い';
    if (s.money < s.drillCost) return `¥${s.drillCost} 要る`;
    return '';
  }

  oreInRange(x: number, y: number): boolean {
    return this.nearestOre(x, y) >= 0;
  }

  nearestOre(x: number, y: number): number {
    const s = this.s;
    const R = TUNE.drillR;
    let best = -1;
    let bd = 1e9;
    for (let dy = -R; dy <= R; dy++)
      for (let dx = -R; dx <= R; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= s.W || yy >= s.H) continue;
        const i = yy * s.W + xx;
        if (s.tiles[i] !== T.ORE) continue;
        const d = dx * dx + dy * dy;
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
    return best;
  }

  private addMachine(m: Machine): void {
    this.s.machines.push(m);
    this.mAt.set(this.idx(m.x, m.y), m);
    this.s.metrics.maxDrills = Math.max(this.s.metrics.maxDrills, this.drillCount());
    this.s.drillCost = this.nextDrillCost();
  }

  private nextDrillCost(): number {
    if (TUNE.drillFirst >= 0 && this.s.metrics.drillsPlaced === 0) return TUNE.drillFirst;
    return TUNE.drillBase + TUNE.drillStep * this.drillCount();
  }

  private removeMachine(m: Machine, refund: boolean): void {
    const s = this.s;
    s.machines = s.machines.filter((x) => x !== m);
    this.mAt.delete(this.idx(m.x, m.y));
    if (refund) {
      const back = m.paid;
      s.money += back;
      if (m.kind === 'drill') {
        const take = Math.min(m.buf, s.player.bagCap - s.player.bag);
        s.player.bag += take;
        s.player.bagT.push(...m.bufT.splice(0, take));
      }
      this.ev({ k: 'remove', kind: m.kind, x: m.x, y: m.y, refund: back });
    }
    s.drillCost = this.nextDrillCost();
  }

  drillCount(): number {
    let n = 0;
    for (const m of this.s.machines) if (m.kind === 'drill') n++;
    return n;
  }

  private layBelt(from: number, d: Dir): void {
    const s = this.s;
    if (s.tiles[from] !== T.TUN) return;
    const m = this.mAt.get(from);
    if (m) {
      if (m.kind === 'belt') m.dir = d;
      return;
    }
    if (s.money < TUNE.beltCost) {
      this.ev({ k: 'deny', x: from % s.W, y: Math.floor(from / s.W), why: 'ベルトの ¥1 が無い' });
      return;
    }
    s.money -= TUNE.beltCost;
    s.metrics.spent.belt += TUNE.beltCost;
    s.metrics.beltsPlaced++;
    const x = from % s.W;
    const y = Math.floor(from / s.W);
    this.addMachine({ id: this.nextId++, kind: 'belt', x, y, dir: d, cd: 0, buf: 0, bufT: [], mined: 0, item: null, jam: 0, paid: TUNE.beltCost });
    this.ev({ k: 'place', kind: 'belt', x, y, cost: TUNE.beltCost });
  }

  private pickup(): void {
    const s = this.s;
    const p = s.player;
    const m = this.mAt.get(this.idx(p.x, p.y));
    if (m && m.kind === 'drill' && m.buf > 0 && p.bag < p.bagCap) {
      const n = Math.min(m.buf, p.bagCap - p.bag);
      m.buf -= n;
      p.bag += n;
      p.bagT.push(...m.bufT.splice(0, n));
      this.ev({ k: 'pickup', x: p.x, y: p.y, n });
    }
  }

  private dumpBag(): void {
    const s = this.s;
    const p = s.player;
    if (p.bag <= 0 || s.tiles[this.idx(p.x, p.y)] !== T.SHAFT) return;
    const n = Math.min(p.bag, s.lift.cap - s.lift.queue);
    if (n <= 0) return;
    p.bag -= n;
    s.lift.queue += n;
    s.lift.qT.push(...p.bagT.splice(0, n));
    s.metrics.handIn += n;
    this.inflowLog.push(s.tick, n);
    this.ev({ k: 'deliver', n, by: 'hand' });
  }

  private takeOre(i: number, by: 'hand' | 'drill', m?: Machine): void {
    const s = this.s;
    s.ore[i]--;
    const x = i % s.W;
    const y = Math.floor(i / s.W);
    this.ev({ k: 'ore', x, y, by, mx: m?.x, my: m?.y });
    if (s.ore[i] <= 0) {
      s.tiles[i] = T.TUN;
      s.ore[i] = 0;
      this.defDirty = true;
      const pk = s.pockets.find((p) => p.cells.includes(i));
      const done = !!pk && pk.cells.every((c) => s.ore[c] <= 0);
      this.ev({ k: 'deplete', x, y, pocket: pk ? pk.id : -1, pocketDone: done });
      if (done) {
        const left = s.pockets.filter((p) => p.cells.some((c) => s.ore[c] > 0)).length;
        this.ev({ k: 'banner', text: `鉱脈を1つ掘り切った（残り ${left}）`, color: '#ffd84a', key: 'pocket' });
      }
    }
  }

  // ─────────────── 機械（053 から） ───────────────

  private drillTicksNow(): number {
    const miner = this.s.player.passives.miner ?? 0;
    return Math.max(2, Math.round(drillTicksOf(this.s.bladeLv) * (1 - 0.12 * miner)));
  }

  private tickDrills(): void {
    const s = this.s;
    for (const m of s.machines) {
      if (m.kind !== 'drill') continue;
      if (m.buf > 0) this.drillOut(m);
      if (m.buf >= TUNE.drillBuf) continue;
      if (m.cd > 0) m.cd--;
      if (m.cd > 0) continue;
      const t = this.nearestOre(m.x, m.y);
      if (t < 0) continue;
      m.cd = this.drillTicksNow();
      m.buf++;
      m.bufT.push(s.tier[t]);
      m.mined++;
      s.metrics.drillMined++;
      this.takeOre(t, 'drill', m);
    }
  }

  private drillOut(m: Machine): void {
    const s = this.s;
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
      const x = m.x + DX[d];
      const y = m.y + DY[d];
      if (x < 0 || y < 0 || x >= s.W || y >= s.H) continue;
      const i = this.idx(x, y);
      if (s.tiles[i] === T.SHAFT) {
        if (s.lift.queue < s.lift.cap) {
          m.buf--;
          s.lift.queue++;
          s.lift.qT.push(m.bufT.shift() ?? 0);
          this.inflowLog.push(s.tick, 1);
          this.flowed();
          return;
        }
        continue;
      }
      const b = this.mAt.get(i);
      if (b && b.kind === 'belt' && !b.item && (b.dir + 2) % 4 !== d) {
        m.buf--;
        b.item = { id: this.nextId++, t: 0, tier: m.bufT.shift() ?? 0 };
        return;
      }
    }
  }

  private flowed(): void {
    const s = this.s;
    if (s.metrics.firstFlowTick < 0) {
      s.metrics.firstFlowTick = s.tick;
      this.ev({ k: 'banner', text: '流れ始めた! 波の間も鉱石が上がってくる', color: '#8cff9a' });
    }
  }

  private tickBelts(): void {
    const s = this.s;
    const belts = s.machines.filter((m) => m.kind === 'belt');
    if (!belts.length) return;
    const moved = new Set<number>();
    const bt = beltTicksOf(s.beltLv);
    for (const b of belts) if (b.item) b.item.t++;
    for (let pass = 0; pass < 64; pass++) {
      let any = false;
      for (const b of belts) {
        if (!b.item || moved.has(b.id) || b.item.t < bt) continue;
        const x = b.x + DX[b.dir];
        const y = b.y + DY[b.dir];
        if (x < 0 || y < 0 || x >= s.W || y >= s.H) continue;
        const i = this.idx(x, y);
        if (s.tiles[i] === T.SHAFT) {
          if (s.lift.queue < s.lift.cap) {
            s.lift.queue++;
            s.lift.qT.push(b.item.tier);
            b.item = null;
            moved.add(b.id);
            this.inflowLog.push(s.tick, 1);
            this.flowed();
            any = true;
          }
          continue;
        }
        const n = this.mAt.get(i);
        if (n && n.kind === 'belt' && !n.item && !moved.has(n.id)) {
          n.item = { id: b.item.id, t: 0, tier: b.item.tier };
          b.item = null;
          moved.add(b.id);
          moved.add(n.id);
          any = true;
        }
      }
      if (!any) break;
    }
    let jams = 0;
    for (const b of belts) {
      if (b.item && b.item.t >= bt + 1) {
        b.jam++;
        jams++;
      } else b.jam = 0;
    }
    s.metrics.beltJamTicks += jams;
  }

  private tickLift(): void {
    const s = this.s;
    const L = s.lift;
    L.full = L.queue >= L.cap;
    if (L.full) s.metrics.liftFullTicks++;
    if (L.queue <= 0) {
      L.cd = Math.max(L.cd, 1);
      return;
    }
    L.cd--;
    if (L.cd > 0) return;
    L.cd = liftTicks(L.lv);
    L.queue--;
    const tr = L.qT.shift() ?? 0;
    const v = tierVal(tr);
    L.delivered += v;
    L.items++;
    s.money += v;
    s.metrics.upByTier[tr] += v;
    this.ev({ k: 'up', n: v, tier: tr });
  }

  // ─────────────── 波（予告つき） ───────────────

  /** 次の波までの tick（-1 は全部来た） */
  nextWaveIn(): number {
    const s = this.s;
    if (s.waveIdx >= s.waves.length) return -1;
    return s.waves[s.waveIdx].at - s.tick;
  }

  private tickWaves(): void {
    const s = this.s;
    // 予告の帯
    if (s.waveIdx < s.waves.length) {
      const w = s.waves[s.waveIdx];
      const left = w.at - s.tick;
      const n = w.walkers + w.brutes;
      if (left === 600 && w.big) this.ev({ k: 'banner', text: `大波まで あと1分 — ${n}体`, color: '#ff9a5a', key: 'warn' });
      if (left === 300) this.ev({ k: 'banner', text: `${w.name}まで あと30秒 — ${n}体（西${Math.round(s.westShare * 100)}%・東${Math.round((1 - s.westShare) * 100)}%）`, color: '#ffb86a', key: 'warn' });
      if (left === 0) {
        s.active = s.waveIdx;
        s.spawned = 0;
        this.spawnAcc = 0;
        this.wallDmgWave = 0;
        s.metrics.atWave.push({ money: s.money, drill: s.rates.drill, walls: s.wall.filter((v) => v > 0).length, jars: s.jars.length, moat: this.fdCache.reduce((a, v) => a + v, 0), lv: s.player.lv });
        s.metrics.waves.push({ name: w.name, kills: 0, coreLost: 0, west: 0, fell: 0, by: {}, wallDmg: 0, spawned: 0, endTick: -1 });
        s.waveIdx++;
        this.ev({ k: 'wave', i: s.active, name: w.name });
        this.ev({ k: 'banner', text: w.big ? `大波が来た! ${n}体` : `${w.name}が来た! ${n}体`, color: w.big ? '#ff5a5a' : '#ff8a5a', key: 'wave' });
      }
    }
    if (s.active < 0) return;
    const w = s.waves[s.active];
    const total = w.walkers + w.brutes;
    if (s.spawned < total) {
      this.spawnAcc += total / w.span;
      while (this.spawnAcc >= 1 && s.spawned < total) {
        this.spawnAcc -= 1;
        // 重い者は均等に混ぜる
        const k = s.spawned;
        const brute = w.brutes > 0 && Math.floor(((k + 1) * w.brutes) / total) > Math.floor((k * w.brutes) / total);
        this.spawn(brute ? 'brute' : 'walker', w.hpMul);
        s.spawned++;
      }
    }
  }

  private spawn(kind: 'walker' | 'brute', hpMul: number): void {
    const s = this.s;
    const cw = this.sideCost(true) * (1 + TUNE.sideNoise * (2 * this.crng() - 1));
    const ce = this.sideCost(false) * (1 + TUNE.sideNoise * (2 * this.crng() - 1));
    let west = cw < ce || (cw === ce && this.crng() < 0.5);
    // v0.2.0: 第3波と大波は別働隊（決まった割合が高い方の道から来る＝挟み撃ち）
    const wi = s.active;
    const fl = wi === 1 ? TUNE.flank2 : wi === 2 ? TUNE.flank3 : wi === 3 ? TUNE.flank4 : 0;
    if (kind === 'brute' && wi === 2 && TUNE.flankB3 > 0) {
      // v0.3.0: 第3波の重い者は決まった割合が別働隊（壁を破って拠点まで来る）
      const b = this.brutesOut++;
      if (Math.floor((b + 1) * TUNE.flankB3) > Math.floor(b * TUNE.flankB3)) west = !west;
    } else if (fl > 0) {
      const i = s.spawned;
      if (Math.floor((i + 1) * fl) > Math.floor(i * fl)) west = !west;
    }
    const hp = Math.round((kind === 'brute' ? TUNE.hpB : TUNE.hpW) * hpMul);
    const x = west ? 0 : s.W - 1;
    const e: Enemy = { id: this.nextId++, kind, x, d: 0, dir: west ? 1 : -1, hp, maxHp: hp, cd: kind === 'brute' ? TUNE.speedB : TUNE.speedW, state: 'walk', hit: 0, west };
    // 端の列が堀なら落ちる
    const f = this.fd(x);
    if (f > 0) e.d = f;
    s.enemies.push(e);
    const ws = s.metrics.waves[s.metrics.waves.length - 1];
    if (ws) {
      ws.spawned++;
      ws.west += west ? 1 : 0;
    }
    this.ev({ k: 'spawn', id: e.id, x, kind });
  }

  /** 列 x の堀に沈んでいる数 */
  pitCount(x: number): number {
    let n = 0;
    for (const e of this.s.enemies) if (e.hp > 0 && e.x === x && e.d > 0) n++;
    return n;
  }

  private tickEnemies(): void {
    const s = this.s;
    const cx = s.shaftX;
    const bashers = new Map<number, Enemy[]>();
    for (const e of s.enemies) {
      if (e.hp <= 0) continue;
      if (e.hit > 0) e.hit--;
      const brute = e.kind === 'brute';
      const bash = brute ? TUNE.bashB : TUNE.bashW;
      if (e.state === 'core') {
        s.core -= bash;
        s.metrics.coreLost += bash;
        const ws = s.metrics.waves[s.metrics.waves.length - 1];
        if (ws) ws.coreLost += bash;
        if (s.tick % 5 === 0) this.ev({ k: 'core', dmg: bash * 5 });
        continue;
      }
      const nx = e.x + e.dir;
      if (e.state === 'bash') {
        if (s.wall[nx] > 0 && e.d === 0) {
          const arr = bashers.get(nx) ?? [];
          arr.push(e);
          bashers.set(nx, arr);
          continue;
        }
        e.state = 'walk';
        e.cd = 0;
      }
      if (e.cd > 0) {
        e.cd--;
        continue;
      }
      if (Math.abs(nx - cx) <= 1) {
        if (e.d > 0) {
          e.d--;
          e.state = 'climb';
          e.cd = brute ? TUNE.climbB : TUNE.climbW;
          continue;
        }
        e.state = 'core';
        continue;
      }
      const f = this.fd(nx);
      if (e.d > 0) {
        if (f >= e.d && this.pitCount(nx) < f * TUNE.pitCap) {
          e.x = nx;
          if (f > e.d) {
            e.d = f;
            this.ev({ k: 'fall', id: e.id, x: nx, d: f });
          }
          e.state = 'walk';
          e.cd = brute ? TUNE.speedB : TUNE.speedW;
        } else {
          e.d--;
          e.state = 'climb';
          e.cd = brute ? TUNE.climbB : TUNE.climbW;
        }
        continue;
      }
      if (s.wall[nx] > 0) {
        e.state = 'bash';
        const arr = bashers.get(nx) ?? [];
        arr.push(e);
        bashers.set(nx, arr);
        continue;
      }
      e.x = nx;
      e.cd = brute ? TUNE.speedB : TUNE.speedW;
      e.state = 'walk';
      if (f > 0 && this.pitCount(nx) < f * TUNE.pitCap) {
        e.d = f;
        e.state = 'fall';
        const ws = s.metrics.waves[s.metrics.waves.length - 1];
        if (ws) ws.fell++;
        this.ev({ k: 'fall', id: e.id, x: nx, d: f });
      }
    }
    for (const [x, arr] of bashers) {
      arr.sort((a, b) => a.id - b.id);
      let dmg = 0;
      for (let i = 0; i < Math.min(TUNE.bashMax, arr.length); i++) dmg += arr[i].kind === 'brute' ? TUNE.bashB : TUNE.bashW;
      s.wall[x] = Math.max(0, s.wall[x] - dmg);
      this.wallDmgWave += dmg;
      const broke = s.wall[x] <= 0;
      if (broke || s.tick % 5 === 0) this.ev({ k: 'bash', x, dmg: broke ? dmg : dmg * 5, broke });
      if (broke) {
        this.defDirty = true;
        for (const e of arr) e.state = 'walk';
        this.ev({ k: 'banner', text: `${x < cx ? '西' : '東'}の壁が破られた!`, color: '#ff8a5a', key: 'broke' });
      }
    }
    if (s.core <= 0) {
      s.core = 0;
      s.over = true;
      s.won = false;
      this.ev({ k: 'banner', text: '拠点が落ちた…', color: '#ff5a5a', key: 'end' });
    }
  }

  // ─────────────── 自分の武器（052 から） ───────────────

  private inReach(e: Enemy): boolean {
    const p = this.s.player;
    return Math.abs(p.y - e.d) <= 2;
  }

  private damage(e: Enemy, dmg: number, by: KillBy): void {
    if (e.hp <= 0) return;
    e.hp -= dmg;
    e.hit = 2;
    this.ev({ k: 'hit', id: e.id, x: e.x, d: e.d, dmg: Math.round(dmg), by });
    if (e.hp <= 0) this.killed(e, by);
  }

  private killed(e: Enemy, by: KillBy): void {
    const s = this.s;
    const xp = e.kind === 'brute' ? TUNE.xpB : TUNE.xpW;
    this.ev({ k: 'kill', id: e.id, x: e.x, d: e.d, by, kind: e.kind, xp });
    if (s.metrics.firstKillTick < 0) s.metrics.firstKillTick = s.tick;
    const ws = s.metrics.waves[s.metrics.waves.length - 1];
    if (ws) {
      ws.kills++;
      ws.by[by] = (ws.by[by] ?? 0) + 1;
    }
    const w = s.player.weapons.find((ww) => ww.id === by);
    if (w) w.kills++;
    const p = s.player;
    p.xp += xp;
    while (p.xp >= p.next) {
      p.xp -= p.next;
      p.lv++;
      p.next = TUNE.xpBase + TUNE.xpStep * p.lv;
      this.ev({ k: 'levelup', lv: p.lv });
      this.pendingLv++;
    }
  }

  private pendingLv = 0;
  /** 宝箱の分（次の3択は進化できる武器があれば進化だけ） */
  private chestNext = 0;
  /** 第3波で出した重い者の数（別働隊の割合） */
  private brutesOut = 0;

  /** 主脈を見せる（隠れていた硬い岩が金の鉱石になる） */
  private revealMother(): void {
    const s = this.s;
    s.motherShown = true;
    const cells: number[] = [];
    const here = this.idx(s.player.x, s.player.y);
    for (const c of s.mother) {
      if (this.mAt.has(c) || c === here) continue;
      s.tiles[c] = T.ORE;
      s.hp[c] = 0;
      s.ore[c] = TUNE.motherOre;
      s.tier[c] = 2;
      cells.push(c);
    }
    if (!cells.length) return;
    cells.sort((a, b) => a - b);
    s.pockets.push({ id: s.pockets.length, tier: 2, cells, total: TUNE.motherOre * cells.length * tierVal(2) });
    const xs = cells.map((c) => c % s.W);
    this.ev({ k: 'reveal', x0: Math.min(...xs), x1: Math.max(...xs), y: Math.floor(cells[0] / s.W) });
    this.ev({ k: 'banner', text: `地鳴り—深い所に主脈が見えた（金 ×${cells.length * TUNE.motherOre}）`, color: '#ffd84a', key: 'mother' });
  }

  private tickWeapons(): void {
    const s = this.s;
    const p = s.player;
    const might = p.passives.might ?? 0;
    const live = s.enemies.filter((e) => e.hp > 0 && this.inReach(e));
    for (const w of p.weapons) {
      if (w.cd > 0) {
        w.cd--;
        continue;
      }
      const st = weaponStats(w, might);
      if (!live.length) continue;
      if (w.id === 'whip') {
        const sides = w.evo ? [1, -1] : [w.side];
        let any = false;
        for (const sd of sides) {
          const tg = live.filter((e) => (e.x - p.x) * sd >= 0 && Math.abs(e.x - p.x) <= st.r);
          if (!tg.length && !w.evo) continue;
          any = true;
          this.ev({ k: 'swing', w: 'whip', x: p.x, side: sd, r: st.r, evo: w.evo });
          for (const e of tg) this.damage(e, st.dmg, 'whip');
        }
        if (!w.evo) w.side = -w.side;
        if (any) w.cd = st.cd;
      } else if (w.id === 'wand') {
        const tg = live.filter((e) => Math.abs(e.x - p.x) <= st.r && e.hp > 0).sort((a, b) => Math.abs(a.x - p.x) - Math.abs(b.x - p.x) || a.id - b.id);
        if (!tg.length) continue;
        for (const e of tg.slice(0, st.n)) {
          this.ev({ k: 'bolt', tx: e.x, td: e.d, evo: w.evo });
          this.damage(e, st.dmg, 'wand');
        }
        w.cd = st.cd;
      } else if (w.id === 'pot') {
        // 7列以内で一番多い所へ投げる
        let bx = -1;
        let bn = 0;
        for (let x = p.x - st.n; x <= p.x + st.n; x++) {
          let n = 0;
          for (const e of live) if (Math.abs(e.x - x) <= st.r && e.hp > 0) n++;
          if (n > bn || (n === bn && n > 0 && Math.abs(x - p.x) < Math.abs(bx - p.x))) {
            bn = n;
            bx = x;
          }
        }
        if (bn <= 0) continue;
        const tg = live.filter((e) => Math.abs(e.x - bx) <= st.r && e.hp > 0);
        const dd = tg.length ? tg[0].d : 0;
        this.ev({ k: 'boom', x: bx, d: dd, r: st.r, evo: w.evo });
        for (const e of tg) this.damage(e, st.dmg, 'pot');
        w.cd = st.cd;
      } else {
        const tg = live.filter((e) => Math.abs(e.x - p.x) <= st.r && e.hp > 0);
        // 城の香炉: 範囲の壁を直す
        if (w.evo)
          for (let x = Math.ceil(p.x - st.r); x <= p.x + st.r; x++) if (x >= 0 && x < s.W && s.wall[x] > 0) s.wall[x] = Math.min(s.wallMax, s.wall[x] + 1.5);
        if (!tg.length) continue;
        for (const e of tg) this.damage(e, st.dmg, 'aura');
        w.cd = st.cd;
      }
    }
    if (this.pendingLv > 0 && !s.choices.length) {
      this.pendingLv--;
      this.offer();
    }
  }

  private tickJars(): void {
    const s = this.s;
    const oilLv = s.player.passives.oil ?? 0;
    const need = oilLv >= 2 ? Math.max(1, TUNE.oilN - 1) : TUNE.oilN;
    for (const j of s.jars) {
      if (j.cd > 0) {
        j.cd--;
        continue;
      }
      // つながった堀（堀のある列が続く所）
      if (this.fd(j.x) < 1) continue;
      let x0 = j.x;
      let x1 = j.x;
      while (x0 - 1 >= 0 && this.fd(x0 - 1) > 0) x0--;
      while (x1 + 1 < s.W && this.fd(x1 + 1) > 0) x1++;
      const inPit = s.enemies.filter((e) => e.hp > 0 && e.d > 0 && e.x >= x0 && e.x <= x1);
      if (inPit.length < need) continue;
      if (s.money < TUNE.oilFuel) {
        if (s.tick % 20 === 0) this.ev({ k: 'deny', x: j.x, y: j.y, why: `油代 ¥${TUNE.oilFuel} が無い` });
        continue;
      }
      s.money -= TUNE.oilFuel;
      s.metrics.spent.fuel += TUNE.oilFuel;
      j.cd = TUNE.oilCd;
      j.fired++;
      this.ev({ k: 'burn', x0, x1, n: inPit.length });
      const dmg = this.oilDmg();
      for (const e of inPit) {
        const was = e.hp;
        this.damage(e, dmg, 'oil');
        if (was > 0 && e.hp <= 0) j.kills++;
      }
      if (inPit.length >= 8) this.ev({ k: 'banner', text: `油壺が燃えた! 堀の ${inPit.length} 体`, color: '#ffb347', key: 'burn' });
    }
  }

  private reap(): void {
    const s = this.s;
    if (s.enemies.some((e) => e.hp <= 0)) s.enemies = s.enemies.filter((e) => e.hp > 0);
    if (s.active >= 0) {
      const w = s.waves[s.active];
      if (s.spawned >= w.walkers + w.brutes && s.enemies.length === 0) {
        const ws = s.metrics.waves[s.metrics.waves.length - 1];
        ws.endTick = s.tick;
        ws.wallDmg = Math.round(this.wallDmgWave);
        const by = Object.entries(ws.by)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([k, v]) => `${k === 'oil' ? '油壺' : NAMES[k] ?? k} ${v}`)
          .join('・');
        this.ev({ k: 'waveEnd', i: s.active, kills: ws.kills, coreLost: Math.round(ws.coreLost) });
        if (!w.big && TUNE.mother && !s.motherShown && s.active >= TUNE.motherWave) this.revealMother();
        if (!w.big && TUNE.chest) {
          this.chestNext++;
          this.pendingLv++;
          this.ev({ k: 'chest', i: s.active });
        }
        if (w.big) {
          s.over = true;
          s.won = true;
          this.ev({ k: 'banner', text: `大波を凌いだ! 拠点 ${Math.round((s.core / s.coreMax) * 100)}%（${by}）`, color: '#ffd84a', key: 'end' });
        } else this.ev({ k: 'banner', text: `${w.name}を凌いだ! 撃破 ${ws.kills}（${by}）`, color: '#8cff9a', key: 'waveEnd' });
        s.active = -1;
      }
    }
  }

  // ─────────────── レベルアップの3択（052 から） ───────────────

  private offer(): void {
    const s = this.s;
    const p = s.player;
    const pool: Card[] = [];
    const evo: Card[] = [];
    for (const w of p.weapons) {
      if (w.lv < 5) pool.push({ kind: 'weapon', id: w.id, lv: w.lv + 1, text: `${NAMES[w.id]} Lv${w.lv + 1}` });
      else if (TUNE.evo && !w.evo && (p.passives[EVO_PAIR[w.id]] ?? 0) > 0) evo.push({ kind: 'evo', id: w.id, lv: 6, text: `進化: ${NAMES[w.id + 'E']}` });
    }
    if (p.weapons.length < 3)
      for (const id of WEAPONS) if (!p.weapons.some((w) => w.id === id)) pool.push({ kind: 'weapon', id, lv: 1, text: `${NAMES[id]}（新しい武器）` });
    if (p.weapons.length > 0) {
      const owned = Object.keys(p.passives).length;
      for (const id of PASSIVES) {
        const lv = p.passives[id] ?? 0;
        if (lv >= 3) continue;
        if (lv === 0 && owned >= 3) continue;
        pool.push({ kind: 'passive', id, lv: lv + 1, text: `${NAMES[id]} Lv${lv + 1}` });
      }
    }
    if (this.chestNext > 0) {
      this.chestNext--;
      if (evo.length) {
        s.choices = [{ ...evo[0], text: `宝箱: ${evo[0].text}` }];
        return;
      }
      // v0.3.0: 宝箱は一番強い武器（Lv5 未満）を chestUp 段上げる札だけ（進化の Lv5 に届かせる）
      if (TUNE.chestUp > 0) {
        let top: (typeof p.weapons)[number] | null = null;
        for (const w of p.weapons) if (!w.evo && (!top || w.lv > top.lv)) top = w;
        const pair = top ? EVO_PAIR[top.id] : null;
        if (top && top.lv >= 5 && pair && (p.passives[pair] ?? 0) === 0) {
          s.choices = [{ kind: 'passive', id: pair, lv: 1, text: `宝箱: ${NAMES[pair]} Lv1→${NAMES[top.id + 'E']}`, chest: true }];
          return;
        }
        if (top && top.lv < 5) {
          const lv = Math.min(5, top.lv + TUNE.chestUp);
          s.choices = [{ kind: 'weapon', id: top.id, lv, text: `宝箱: ${NAMES[top.id]} Lv${lv}`, chest: true }];
          return;
        }
      }
      // 宝箱: 進化に近づく札だけ（持っている武器を上げる・その組の受け身）
      const near = pool.filter((c) => (c.kind === 'weapon' && c.lv > 1) || (c.kind === 'passive' && p.weapons.some((w) => EVO_PAIR[w.id] === c.id)));
      if (near.length) {
        const out: Card[] = [];
        while (out.length < 3 && near.length) out.push(near.splice(Math.floor(this.crng() * near.length), 1)[0]);
        s.choices = out.map((c) => ({ ...c, text: `宝箱: ${c.text}` }));
        return;
      }
    }
    const out: Card[] = [...evo.slice(0, 1)];
    while (out.length < 3 && pool.length) out.push(pool.splice(Math.floor(this.crng() * pool.length), 1)[0]);
    while (out.length < 3 && p.weapons.length) out.push({ kind: 'heal', id: 'heal', lv: 0, text: '拠点を直す（最大の25%）' });
    s.choices = out;
  }

  private pick(i: number): void {
    const s = this.s;
    const p = s.player;
    const c = s.choices[Math.max(0, Math.min(s.choices.length - 1, i | 0))];
    if (!c) return;
    s.choices = [];
    s.metrics.picks.push(c.kind === 'evo' ? c.id + 'E' : c.id);
    if (c.kind === 'weapon') {
      const w = p.weapons.find((ww) => ww.id === c.id);
      if (w) w.lv = c.lv;
      else p.weapons.push({ id: c.id as WeaponId, lv: 1, evo: false, cd: 0, side: 1, kills: 0 });
    } else if (c.kind === 'passive') {
      p.passives[c.id] = c.lv;
      if (c.id === 'mason') this.setWallMax();
    } else if (c.kind === 'evo') {
      const w = p.weapons.find((ww) => ww.id === c.id);
      if (w) w.evo = true;
      s.metrics.evoTick[c.id] = s.tick;
      this.ev({ k: 'banner', text: `進化! ${NAMES[c.id + 'E']}`, color: '#ff8af0', key: 'evo' });
    } else {
      s.core = Math.min(s.coreMax, s.core + s.coreMax * 0.25);
    }
    // v0.3.0: 宝箱の札で組がそろったら、その場で進化する（次の段を待たない）
    if (c.chest && TUNE.evo) {
      for (const w of p.weapons) {
        if (w.evo || w.lv < 5 || (p.passives[EVO_PAIR[w.id]] ?? 0) === 0) continue;
        w.evo = true;
        s.metrics.evoTick[w.id] = s.tick;
        s.metrics.picks.push(w.id + 'E');
        this.ev({ k: 'banner', text: `宝箱で進化! ${NAMES[w.id + 'E']}`, color: '#ff8af0', key: 'evo' });
        break;
      }
    }
    this.ev({ k: 'pick', card: c });
    if (this.pendingLv > 0) {
      this.pendingLv--;
      this.offer();
    }
  }

  /** 壁の最大 HP（壁の段×石工）。今ある壁も差の分だけ増える */
  private setWallMax(): void {
    const s = this.s;
    const old = s.wallMax;
    s.wallMax = Math.round(wallHpOf(s.wallLv) * (1 + 0.3 * (s.player.passives.mason ?? 0)));
    for (let x = 0; x < s.W; x++) if (s.wall[x] > 0) s.wall[x] += s.wallMax - old;
    this.defDirty = true;
  }

  /** 油壺1回のダメージ */
  oilDmg(): number {
    return TUNE.oilDmg * oilMulOf(this.s.oilLv) * (1 + 0.4 * (this.s.player.passives.oil ?? 0));
  }

  private bookkeep(): void {
    const s = this.s;
    const m = s.metrics;
    const min = Math.floor((s.tick - 1) / 600);
    for (const e of s.events) if (e.k === 'up') m.upPerMin[min] = (m.upPerMin[min] ?? 0) + e.n;
    m.upPerMin[min] = m.upPerMin[min] ?? 0;
    while (this.inflowLog.length && this.inflowLog[0] < s.tick - 600) this.inflowLog.splice(0, 2);
    let inflow = 0;
    for (let i = 1; i < this.inflowLog.length; i += 2) inflow += this.inflowLog[i];
    const span = Math.min(600, Math.max(1, s.tick));
    let drillRate = 0;
    const dt = this.drillTicksNow();
    for (const mm of s.machines) if (mm.kind === 'drill' && this.oreInRange(mm.x, mm.y)) drillRate += 600 / dt;
    const entries = this.entries();
    m.maxEntries = Math.max(m.maxEntries, entries);
    s.rates = { drill: Math.round(drillRate), lift: Math.round(600 / liftTicks(s.lift.lv)), inflow: Math.round((inflow * 600) / span), lane: Math.round(600 / beltTicksOf(s.beltLv)), entries };
    s.bottleneck = this.findBottleneck();
    if (s.tick % 600 === 0) m.bottleneck.push(s.bottleneck);
    if (this.defDirty) this.recalcDefense();
    if (s.player.y <= 1) m.surfaceTicks++;
    if (s.active >= 0) {
      m.waveTicks++;
      if (s.player.y <= 2) m.waveSurface++;
    }
    if (!s.over && s.tick >= TUNE.limit) {
      s.over = true;
      s.won = s.core > 0;
      this.ev({ k: 'banner', text: s.won ? '夜が明けた—拠点は残った' : '拠点が落ちた…', color: '#ffd84a', key: 'end' });
    }
  }

  private findBottleneck(): string {
    const s = this.s;
    if (s.lift.queue >= s.lift.cap * 0.75) return 'lift';
    let drills = 0;
    let jam = 0;
    for (const m of s.machines) {
      if (m.kind === 'drill') drills++;
      else if (m.jam >= 6) jam++;
    }
    if (jam >= 2) return 'belt';
    if (drills === 0) return 'hand';
    if (this.beltStarved() > 0) return 'belt';
    return 'drill';
  }

  entries(): number {
    const s = this.s;
    const set = new Set<number>();
    for (const b of s.machines) {
      if (b.kind !== 'belt') continue;
      const x = b.x + DX[b.dir];
      const y = b.y + DY[b.dir];
      if (x === s.shaftX && y >= 0 && y < s.H) set.add(y);
    }
    return set.size;
  }

  beltStarved(): number {
    const s = this.s;
    let n = 0;
    for (const m of s.machines) {
      if (m.kind !== 'drill' || m.buf < 4) continue;
      let belt = false;
      let shaft = false;
      for (let d = 0; d < 4; d++) {
        const x = m.x + DX[d];
        const y = m.y + DY[d];
        if (x < 0 || y < 0 || x >= s.W || y >= s.H) continue;
        const i = this.idx(x, y);
        if (s.tiles[i] === T.SHAFT) shaft = true;
        const b = this.mAt.get(i);
        if (b && b.kind === 'belt' && (b.dir + 2) % 4 !== d) belt = true;
      }
      if (belt && !shaft) n++;
    }
    return n;
  }
}
