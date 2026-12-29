import { mulberry32, type Rng } from './rng';
import type { Action, Bug, Cell, Crack, GameEvents, GameState, Metrics, Outpost, Player } from './types';

/** 調整のつまみ（?tune=k=v,... と simulate の --tune で上書きできる） */
export const TUNE = {
  /** 盤面の一辺（奇数）。真ん中が拠点 */
  size: 57,
  /** 輪の外側の半径（0 拠点の庭・1 土・2 粘土・3 石・4 硬岩、その外は岩盤） */
  r0: 3.6,
  r1: 9,
  r2: 14,
  r3: 18.5,
  r4: 23,
  /** v0.2.0: 硬岩の外の第 5 の輪「黒岩」（深く行くなら段 4） */
  r5: 27.5,
  /** 輪ごとの壁の硬さ */
  hp1: 3,
  hp2: 9,
  hp3: 27,
  hp4: 80,
  hp5: 120,
  /** v0.2.0: 黒岩の「刃を弾く」硬さ。1 打の強さからこれを引く（段 3 の 12 では 2、段 4 の 24 では 14） */
  armor5: 10,
  /** 鉱石の硬さ＝壁 × これ */
  oreHp: 1.6,
  /** 輪ごとの鉱石の値段 */
  yen1: 3,
  yen2: 8,
  yen3: 20,
  yen4: 50,
  yen5: 150,
  /** 鉱石の多さ（マスの割合のめやす） */
  oreRate: 0.085,
  /** 道具の段ごとの 1 打の強さ */
  pow0: 1,
  pow1: 2,
  pow2: 4,
  pow3: 8,
  pow4: 16,
  /** 段を上げる値段 */
  forge1: 20,
  forge2: 60,
  forge3: 180,
  /** v0.3.0: 段 4 は ¥900（¥500 では「払って黒岩」が一択。¥900 だと残りの体力が少ない時に買うと損＝買う時の山） */
  forge4: 900,
  /** 腕前: 段 m に要る打数＝skillBase × m(m+1)/2、1 段ごとに強さ +skillBonus */
  skillBase: 18,
  skillBonus: 0.05,
  skillMax: 20,
  /** 体力（1 打＝1・1 歩＝1） */
  stamina: 1800,
  /** v0.2.0: 袋の重さ。1 歩の体力＝1 + carry × 袋の鉱石の数（重いほど往復が締め切りになる） */
  carry: 0.35,
  /** 袋に入る鉱石の数 */
  bag: 6,
  /** 出張所の値段（増やすほど高い）と数・拠点からの距離 */
  out1: 20,
  out2: 60,
  out3: 180,
  outMax: 3,
  outMinDist: 6,
  /** 歩き・振りの tick */
  stepTicks: 2,
  swingTicks: 3,
  /** 安全の上限 */
  maxTicks: 40000,
  // ── 群れ（070） ──
  /** 群れの予告＝体力がこれ（割合）を切った時 */
  hordeFrac: 0.5,
  /** 予告から最初の波までの tick */
  warnTicks: 120,
  /** 波の間の tick */
  waveGap: 110,
  /** 波 k の数＝waveBase + waveGrow × k */
  waveBase: 4,
  waveGrow: 2,
  /** 1 つの波が出る割れ目の数 */
  waveCracks: 2,
  /** 割れ目の数 */
  cracks: 6,
  /** 同時に居る虫の上限 */
  maxBugs: 90,
  /** 小虫の HP＝bugHp ×（1 + bugGrow × k） */
  bugHp: 3,
  bugGrow: 0.25,
  /** 甲殻（4 波目から、4 波ごとに 1 体＋）の HP ×、¥ × */
  bigHp: 6,
  bigYen: 5,
  /** 床を歩く・壁の中を掘り進む tick */
  bugStep: 3,
  bugBurrow: 9,
  /** 噛む（隣にいる時）: 体力 biteDmg、biteTicks ごと */
  biteDmg: 2,
  biteTicks: 10,
  /** 倒した ¥＝bugYen + ⌊k / bugYenStep⌋ */
  bugYen: 1,
  bugYenStep: 8,
  // ── 晶と重なる拾い物 ──
  /** 輪ごとの晶の数（1〜5 の輪） */
  geo1: 1,
  geo2: 2,
  geo3: 3,
  geo4: 3,
  geo5: 3,
  /** 晶の硬さ＝壁 × これ */
  geoHp: 1.6,
  /** 火薬の実: 半径 blastR0 + blastRk × √n、強さ＝虫への 1 打 × blastK × √n。1 tick に blastMax 発まで（残りは次の tick） */
  blastR0: 1.3,
  blastRk: 0.3,
  blastK: 0.7,
  blastMax: 30,
  /** 研ぎ石: 1 打の強さ ×（1 + whetK × n）（壁にも虫にも） */
  whetK: 0.15,
  /** 吸い牙: 倒すたび体力 + fangK × n（最大の体力まで） */
  fangK: 0.6,
  // ── v0.2.0 ──
  /** 一番内の輪（土）の晶は必ず火薬の実（1 で入）。v0.1.0 は中身が運だけで p01 の 29% が火薬 0 */
  geoFirst: 1,
  /** 炉で火薬の実を練る（拠点の隣、¥brew1 + brewStep × 練った数。0 で無し）。段 4 の後の ¥ の使い道 */
  brew1: 60,
  brewStep: 60,
  /** 甲殻は爆ぜを ×shellBlast しか受けない（手で叩く強さはそのまま）。v0.1.0 は 1 */
  shellBlast: 0.35,
  /** v0.3.0: 甲殻を手で 1 打すると殻が割れ、その後の爆ぜは ×shellCrack（0 で無し＝割れない、v0.2.0 は 0） */
  shellCrack: 0.7,
  /** v0.3.0: 殻を割る 1 打だけ ×crackHit（火薬の少ない・手で叩く人の受け皿。v0.2.0 は 1） */
  crackHit: 3,
  /** 甲殻の数: 波 k（0 始まり）が bigFrom 以上で ⌊(k+1)/bigEvery⌋ 体。v0.1.0 は 3・4 */
  bigFrom: 3,
  bigEvery: 2,
  /** 噛む強さ＝biteDmg ×（1 + biteGrow × 波）を丸める。v0.1.0 は 0 */
  biteGrow: 0,
};
export type Tune = typeof TUNE;
const TUNE0 = { ...TUNE };

/** ?preset=… の昔の版（v010・v020） */
export function applyPreset(name: string | null | undefined): void {
  Object.assign(TUNE, TUNE0);
  if (!name) return;
  if (name === 'v010') Object.assign(TUNE, { size: 49, r5: 23, carry: 0, forge4: 500 });
  if (name === 'v020') Object.assign(TUNE, { forge4: 500 });
  if (name === 'noarmor') Object.assign(TUNE, { armor5: 0 });
  // 対照: 群れが来ない（069 と同じ）・晶が無い
  if (name === 'nohorde') Object.assign(TUNE, { hordeFrac: 0 });
  if (name === 'nogeo') Object.assign(TUNE, { geo1: 0, geo2: 0, geo3: 0, geo4: 0, geo5: 0 });
  // 070 v0.1.0 の規則
  if (name === 'v1') Object.assign(TUNE, { geoFirst: 0, brew1: 0, shellBlast: 1, bigFrom: 3, bigEvery: 4, biteGrow: 0, shellCrack: 0, crackHit: 1 });
  // 070 v0.2.0 の規則（殻割りが無い）
  if (name === 'v2') Object.assign(TUNE, { shellCrack: 0, crackHit: 1 });
  // v0.2.0 の対照: 練れない・土の晶が運
  if (name === 'nobrew') Object.assign(TUNE, { brew1: 0 });
  if (name === 'nofirst') Object.assign(TUNE, { geoFirst: 0 });
}

export const RING_NAME = ['拠点', '土', '粘土', '石', '硬岩', '黒岩', '岩盤'];
/** 掘れる一番外の輪・岩盤の番号 */
export const MAX_RING = 5;
export const BEDROCK = 6;
export const ITEM_NAME = ['火薬の実', '研ぎ石', '吸い牙'];
export const ITEM_DESC = ['倒すと爆ぜる（重なるほど広く強く）', '打つ強さ +15%（壁にも虫にも）', '倒すと噛まれた体力を +0.6 取り返す'];
const DIR8 = ['東', '南東', '南', '南西', '西', '北西', '北', '北東'];

export function forgeCost(tier: number): number {
  return [TUNE.forge1, TUNE.forge2, TUNE.forge3, TUNE.forge4][tier] ?? 0;
}
export function outpostCost(n: number): number {
  return n >= TUNE.outMax ? 0 : [TUNE.out1, TUNE.out2, TUNE.out3][n] ?? TUNE.out3 * 3 ** (n - 2);
}
export function toolPow(tier: number): number {
  return [TUNE.pow0, TUNE.pow1, TUNE.pow2, TUNE.pow3, TUNE.pow4][tier];
}
export function wallHp(ring: number): number {
  return [0, TUNE.hp1, TUNE.hp2, TUNE.hp3, TUNE.hp4, TUNE.hp5][ring] ?? 0;
}
export function oreYen(ring: number): number {
  return [0, TUNE.yen1, TUNE.yen2, TUNE.yen3, TUNE.yen4, TUNE.yen5][ring] ?? 0;
}
/** 段 m に要る打数の合計 */
export function skillNeed(m: number): number {
  return (TUNE.skillBase * m * (m + 1)) / 2;
}
export function skillOf(xp: number): number {
  let m = 0;
  while (m < TUNE.skillMax && xp >= skillNeed(m + 1)) m++;
  return m;
}
/** 1 打の強さ（ring を渡すとその輪の「刃を弾く」硬さを引いた、効く強さ。弾かれても 1 割は効く） */
export function hitDmg(tier: number, skill: number, ring = 0): number {
  const d = toolPow(tier) * (1 + TUNE.skillBonus * skill);
  const armor = ring === 5 ? TUNE.armor5 : 0;
  return Math.max(d * 0.1, d - armor);
}
/** 研ぎ石の倍率 */
export function whetMul(n: number): number {
  return 1 + TUNE.whetK * n;
}
/** 輪 ring の壁（ore なら鉱石）を割る打数（whet＝研ぎ石の数） */
export function hitsFor(ring: number, ore: boolean, tier: number, skill: number, whet = 0): number {
  const hp = wallHp(ring) * (ore ? TUNE.oreHp : 1);
  return Math.max(1, Math.ceil(hp / (hitDmg(tier, skill, ring) * whetMul(whet)) - 1e-9));
}
export function geoCount(ring: number): number {
  return [0, TUNE.geo1, TUNE.geo2, TUNE.geo3, TUNE.geo4, TUNE.geo5][ring] ?? 0;
}
/** 火薬の実 n 個の半径と強さ（虫への 1 打 bugDmg から） */
export function blastOf(n: number, bugDmg: number): { r: number; dmg: number } {
  if (n <= 0) return { r: 0, dmg: 0 };
  return { r: TUNE.blastR0 + TUNE.blastRk * Math.sqrt(n), dmg: bugDmg * TUNE.blastK * Math.sqrt(n) };
}
/** 炉で練る火薬の実の値段（練った数 n の次。0 は練れない） */
export function brewCost(n: number): number {
  return TUNE.brew1 > 0 ? TUNE.brew1 + TUNE.brewStep * n : 0;
}
/** 波 k の虫の噛む強さ */
export function biteOf(k: number): number {
  return Math.round(TUNE.biteDmg * (1 + TUNE.biteGrow * k));
}
/** 波 k の甲殻の数 */
export function shellsOf(k: number): number {
  return k >= TUNE.bigFrom ? Math.floor((k + 1) / TUNE.bigEvery) : 0;
}
export function waveSize(k: number): number {
  return TUNE.waveBase + TUNE.waveGrow * k;
}
export function bugHpOf(k: number, kind: number): number {
  return TUNE.bugHp * (1 + TUNE.bugGrow * k) * (kind ? TUNE.bigHp : 1);
}

/** 輪の真ん中の半径 */
export function ringMid(ring: number): number {
  const rs = [0, TUNE.r0, TUNE.r1, TUNE.r2, TUNE.r3, TUNE.r4, TUNE.r5];
  return (rs[ring] + rs[ring + 1]) / 2;
}
/** 鉱石 1 つに割る壁のめやす（掘り進む道の分） */
const WALLS_PER_ORE = 1.5;

/**
 * v0.3.0: 輪 ring の「割」＝体力 100 あたりの ¥ のめやす（鉱石 1 つの ¥ ÷（鉱石の打数＋道の壁の打数＋往復の歩きの体力 ÷ 袋））。
 * 往復は一番近い預け場（拠点・出張所）の半径から輪の真ん中まで、袋は半分の重さで数える。鉱石が尽きた輪は 0。
 * 慎重な人へ「尽きた時」でなく「割が下がった時」に外へ出る合図（HUD と p02 のボット）。
 */
export function ringRate(ring: number, tier: number, skill: number, depotR: number[], oreLeft: number, whet = 0): number {
  if (oreLeft <= 0) return 0;
  const mid = ringMid(ring);
  let d = Infinity;
  for (const r of depotR) d = Math.min(d, Math.abs(mid - r));
  const walk = 2 * d * (1 + TUNE.carry * TUNE.bag * 0.5);
  const cost = hitsFor(ring, true, tier, skill, whet) + WALLS_PER_ORE * hitsFor(ring, false, tier, skill, whet) + walk / TUNE.bag;
  return (100 * oreYen(ring)) / cost;
}

function emptyEv(): GameEvents {
  return {
    hits: [],
    deposits: [],
    skillUp: null,
    forged: null,
    placed: null,
    bagFull: false,
    enteredRing: 0,
    ended: null,
    lowStamina: false,
    denied: null,
    ringDone: 0,
    hordeWarn: null,
    wave: null,
    kills: [],
    blasts: [],
    bugHits: [],
    bitten: 0,
    healed: 0,
    item: null,
    biters: [],
  };
}

export class Game {
  readonly seed: number;
  tick = 0;
  over = false;
  w: number;
  h: number;
  cx: number;
  cy: number;
  cell: Cell[];
  hp: number[];
  ring: number[];
  player: Player;
  outposts: Outpost[] = [];
  m: Metrics;
  ev: GameEvents = emptyEv();
  private rng: Rng;
  /** 預け場までの歩数（床だけ）。-1 は届かない */
  home: Int32Array;
  private lowWarned = false;
  /** 輪ごとの残りの鉱石の数 */
  oreLeft: number[] = [0, 0, 0, 0, 0, 0];
  private tripSum = 0;
  private tripMax = 0;
  // 群れ
  bugs: Bug[] = [];
  cracks: Crack[] = [];
  geode: number[];
  items = [0, 0, 0];
  hordeAt: number;
  hordeWarnTick = 0;
  nextWaveTick = 0;
  nextWaveCracks: number[] = [];
  wave = 0;
  private bugSeq = 0;
  /** 虫の道しるべ（自分までの重み付きの距離。床 1・壁 3） */
  field: Int32Array;
  private fieldKey = '';
  private blastQ: { x: number; y: number }[] = [];

  constructor(seed: number) {
    this.seed = seed;
    this.rng = mulberry32(seed * 2654435761 + 7);
    const n = TUNE.size | 1;
    this.w = n;
    this.h = n;
    this.cx = (n - 1) / 2;
    this.cy = (n - 1) / 2;
    this.cell = new Array(n * n).fill(1);
    this.hp = new Array(n * n).fill(0);
    this.ring = new Array(n * n).fill(BEDROCK);
    this.home = new Int32Array(n * n).fill(-1);
    this.geode = new Array(n * n).fill(-1);
    this.field = new Int32Array(n * n).fill(-1);
    this.hordeAt = TUNE.stamina * TUNE.hordeFrac;
    this.generate();
    this.player = {
      x: this.cx,
      y: this.cy + 2,
      cd: 0,
      face: { dx: 0, dy: 1 },
      bag: [],
      stamina: TUNE.stamina,
      tier: 0,
      xp: 0,
      skill: 0,
      target: null,
    };
    this.m = {
      score: 0,
      banked: 0,
      spent: 0,
      forgeSpent: 0,
      outpostSpent: 0,
      lostBag: 0,
      hits: 0,
      steps: 0,
      oreByRing: [0, 0, 0, 0, 0, 0],
      yenByRing: [0, 0, 0, 0, 0, 0],
      hitsByRing: [0, 0, 0, 0, 0, 0],
      wallsByRing: [0, 0, 0, 0, 0, 0],
      maxRing: 0,
      tier: 0,
      skill: 0,
      outposts: 0,
      deposits: 0,
      outpostYen: 0,
      tripLen: 0,
      forgeAt: [0, 0, 0, 0, 0],
      ringAt: [0, 0, 0, 0, 0, 0],
      endTick: 0,
      kills: 0,
      killsHit: 0,
      killsBlast: 0,
      maxChain: 0,
      bounty: 0,
      bitten: 0,
      healed: 0,
      items: this.items,
      waves: 0,
      hordeTick: 0,
      lateYen: 0,
      bigChains: 0,
      brewed: 0,
      brewSpent: 0,
    };
    this.recalcHome();
  }

  idx(x: number, y: number): number {
    return y * this.w + x;
  }
  inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.w && y < this.h;
  }
  ringAt(x: number, y: number): number {
    const d = Math.hypot(x - this.cx, y - this.cy);
    if (d < TUNE.r0) return 0;
    if (d < TUNE.r1) return 1;
    if (d < TUNE.r2) return 2;
    if (d < TUNE.r3) return 3;
    if (d < TUNE.r4) return 4;
    if (d < TUNE.r5) return 5;
    return BEDROCK;
  }

  private generate(): void {
    const { w, h } = this;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = this.idx(x, y);
        const r = this.ringAt(x, y);
        this.ring[i] = r;
        if (r === 0) this.cell[i] = Math.abs(x - this.cx) <= 1 && Math.abs(y - this.cy) <= 1 ? 4 : 0;
        else if (r === BEDROCK) this.cell[i] = 3;
        else {
          this.cell[i] = 1;
          this.hp[i] = wallHp(r);
        }
      }
    // 鉱脈: 輪ごとに面積 × oreRate 個の鉱石を、3〜6 個の塊にして撒く（隣の輪へははみ出さない）
    for (let r = 1; r <= MAX_RING; r++) {
      const cells: number[] = [];
      for (let i = 0; i < w * h; i++) if (this.ring[i] === r) cells.push(i);
      let want = Math.round(cells.length * TUNE.oreRate);
      let guard = 0;
      while (want > 0 && guard++ < 5000) {
        let c = cells[Math.floor(this.rng() * cells.length)];
        if (this.cell[c] !== 1) continue;
        const size = 3 + Math.floor(this.rng() * 4);
        for (let k = 0; k < size && want > 0; k++) {
          if (this.cell[c] === 1 && this.ring[c] === r) {
            this.cell[c] = 2;
            this.hp[c] = wallHp(r) * TUNE.oreHp;
            this.oreLeft[r]++;
            want--;
          }
          const d = Math.floor(this.rng() * 4);
          const x = (c % w) + [1, -1, 0, 0][d];
          const y = Math.floor(c / w) + [0, 0, 1, -1][d];
          if (this.inside(x, y) && this.ring[this.idx(x, y)] === r) c = this.idx(x, y);
        }
      }
      // 晶: 輪ごとに geoCount 個、中身は火薬の実が半分・研ぎ石と吸い牙が 1/4 ずつ（中身は盤面で見える）
      let g = geoCount(r);
      guard = 0;
      while (g > 0 && guard++ < 5000) {
        const c = cells[Math.floor(this.rng() * cells.length)];
        if (this.cell[c] !== 1) continue;
        const x = c % w;
        const y = (c - x) / w;
        // 晶どうしは 4 マス離す
        let near = false;
        for (let j = 0; j < w * h && !near; j++) if (this.cell[j] === 5 && Math.abs((j % w) - x) + Math.abs(Math.floor(j / w) - y) < 4) near = true;
        if (near) continue;
        const u = this.rng();
        this.cell[c] = 5;
        this.hp[c] = wallHp(r) * TUNE.geoHp;
        this.geode[c] = r === 1 && TUNE.geoFirst ? 0 : u < 0.5 ? 0 : u < 0.75 ? 1 : 2;
        g--;
      }
    }
    // 割れ目: 黒岩の外の岩盤に TUNE.cracks 個、角度を等分（始まりの向きはシード）
    const a0 = this.rng() * Math.PI * 2;
    const R = TUNE.r5 + 0.6;
    for (let k = 0; k < TUNE.cracks; k++) {
      const a = a0 + (k * Math.PI * 2) / TUNE.cracks;
      // その向きで、黒岩（掘れる一番外）に面した一番内の岩盤のマスを割れ目にする
      let x = -1;
      let y = -1;
      for (let rr = R - 2; rr < R + 4 && x < 0; rr += 0.25) {
        const qx = Math.round(this.cx + Math.cos(a) * rr);
        const qy = Math.round(this.cy + Math.sin(a) * rr);
        if (!this.inside(qx, qy) || this.cell[this.idx(qx, qy)] !== 3) continue;
        const open = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => this.inside(qx + dx, qy + dy) && this.ring[this.idx(qx + dx, qy + dy)] <= MAX_RING);
        if (open) {
          x = qx;
          y = qy;
        }
      }
      if (x < 0) continue;
      this.cell[this.idx(x, y)] = 6;
      const oct = ((Math.round(Math.atan2(y - this.cy, x - this.cx) / (Math.PI / 4)) % 8) + 8) % 8;
      this.cracks.push({ x, y, dir: DIR8[oct] });
    }
  }

  /** 預け場（拠点・出張所）の隣か上にいるか */
  atDepot(x: number, y: number): Outpost | 'core' | null {
    for (const [dx, dy] of [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = x + dx;
      const ny = y + dy;
      if (this.inside(nx, ny) && this.cell[this.idx(nx, ny)] === 4) return 'core';
    }
    for (const o of this.outposts) if (Math.abs(o.x - x) + Math.abs(o.y - y) <= 1) return o;
    return null;
  }

  /** 預け場までの歩数（床だけを通る）を引き直す */
  recalcHome(): void {
    const { w, h } = this;
    this.home.fill(-1);
    const q: number[] = [];
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = this.idx(x, y);
        if (this.cell[i] === 0 && this.atDepot(x, y)) {
          this.home[i] = 0;
          q.push(i);
        }
      }
    for (let qi = 0; qi < q.length; qi++) {
      const i = q[qi];
      const x = i % w;
      const y = (i - x) / w;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = x + dx;
        const ny = y + dy;
        if (!this.inside(nx, ny)) continue;
        const j = this.idx(nx, ny);
        if (this.cell[j] !== 0 || this.home[j] >= 0) continue;
        this.home[j] = this.home[i] + 1;
        q.push(j);
      }
    }
  }

  bagYen(): number {
    return this.player.bag.reduce((a, r) => a + oreYen(r), 0);
  }

  hitsTable(ore: boolean): number[] {
    const p = this.player;
    return this.hitsTableAt(ore, p.tier);
  }
  hitsTableAt(ore: boolean, tier: number): number[] {
    const p = this.player;
    return [0, 1, 2, 3, 4, 5].map((r) => (r === 0 ? 0 : hitsFor(r, ore, tier, p.skill, this.items[1])));
  }

  /** 1 歩の体力（袋が重いほど増える） */
  stepCost(): number {
    return 1 + TUNE.carry * this.player.bag.length;
  }

  private deposit(): void {
    const p = this.player;
    if (!p.bag.length) return;
    const d = this.atDepot(p.x, p.y);
    if (!d) return;
    const yen = this.bagYen();
    for (const r of p.bag) this.m.yenByRing[r] += oreYen(r);
    this.m.banked += yen;
    if (this.wave > 0) this.m.lateYen += yen;
    this.m.deposits++;
    if (d !== 'core') {
      d.got += yen;
      this.m.outpostYen += yen;
    }
    this.ev.deposits.push({ x: d === 'core' ? this.cx : d.x, y: d === 'core' ? this.cy : d.y, yen, n: p.bag.length, outpost: d !== 'core' });
    this.tripSum += this.tripMax;
    this.tripMax = 0;
    p.bag = [];
    this.lowWarned = false;
  }

  step(a: Action): void {
    this.ev = emptyEv();
    if (this.over) return;
    this.tick++;
    const p = this.player;
    if (p.cd > 0) p.cd--;
    if (a.type === 'finish') {
      this.end();
      return;
    }
    if (a.type === 'forge') this.forge();
    else if (a.type === 'brew') this.brew();
    else if (a.type === 'outpost') this.placeOutpost();
    else if (a.type === 'move' && p.cd <= 0) {
      const dx = Math.sign(a.dx);
      const dy = dx ? 0 : Math.sign(a.dy);
      if (dx || dy) this.moveOrHit(dx, dy);
    }
    this.deposit();
    this.horde();
    const hd = this.home[this.idx(p.x, p.y)];
    if (!this.lowWarned && p.bag.length && hd >= 0 && p.stamina - hd * this.stepCost() <= 15) {
      this.lowWarned = true;
      this.ev.lowStamina = true;
    }
    if (p.stamina <= 0 || this.tick >= TUNE.maxTicks) this.end();
  }

  private moveOrHit(dx: number, dy: number): void {
    const p = this.player;
    p.face = { dx, dy };
    const nx = p.x + dx;
    const ny = p.y + dy;
    if (!this.inside(nx, ny)) return;
    const i = this.idx(nx, ny);
    const c = this.cell[i];
    // 虫が居るマスへは虫を叩く（壁の中を掘り進んでいる虫も）
    const bug = this.bugAt(nx, ny);
    if (bug) {
      this.hitBug(bug);
      return;
    }
    if (c === 3 || c === 4 || c === 6) return;
    if (c === 0) {
      p.x = nx;
      p.y = ny;
      p.cd = TUNE.stepTicks;
      p.stamina -= this.stepCost();
      p.target = null;
      this.m.steps++;
      this.tripMax = Math.max(this.tripMax, this.home[i]);
      const r = this.ring[i];
      if (r > this.m.maxRing) {
        this.m.maxRing = r;
        this.m.ringAt[r] = TUNE.stamina - p.stamina;
        this.ev.enteredRing = r;
      }
      return;
    }
    // 壁・鉱石・晶を叩く
    const ore = c === 2;
    const geo = c === 5;
    if (ore && p.bag.length >= TUNE.bag) {
      this.ev.bagFull = true;
      return;
    }
    const r = this.ring[i];
    const dmg = hitDmg(p.tier, p.skill, r) * whetMul(this.items[1]);
    this.hp[i] -= dmg;
    p.cd = TUNE.swingTicks;
    p.stamina--;
    p.target = { x: nx, y: ny };
    this.m.hits++;
    this.m.hitsByRing[r]++;
    p.xp++;
    const broke = this.hp[i] <= 1e-9;
    const left = broke ? 0 : Math.ceil(this.hp[i] / dmg - 1e-9);
    this.ev.hits.push({ x: nx, y: ny, left, broke, ring: r, ore: ore || geo, dmg });
    if (broke) {
      this.cell[i] = 0;
      this.hp[i] = 0;
      p.target = null;
      this.m.wallsByRing[r]++;
      if (geo) {
        const id = this.geode[i];
        this.geode[i] = -1;
        this.items[id]++;
        this.ev.item = { id, n: this.items[id], x: nx, y: ny };
      }
      if (ore) {
        p.bag.push(r);
        this.m.oreByRing[r]++;
        this.oreLeft[r]--;
        if (this.oreLeft[r] === 0) this.ev.ringDone = r;
        if (p.bag.length >= TUNE.bag) this.ev.bagFull = true;
      }
      this.recalcHome();
    }
    this.skillCheck();
  }

  private skillCheck(): void {
    const p = this.player;
    const ns = skillOf(p.xp);
    if (ns !== p.skill) {
      const before = this.hitsTable(false);
      p.skill = ns;
      this.m.skill = ns;
      this.ev.skillUp = { skill: ns, hitsBefore: before, hitsAfter: this.hitsTable(false) };
    }
  }

  bugAt(x: number, y: number): Bug | null {
    let best: Bug | null = null;
    for (const b of this.bugs) if (b.x === x && b.y === y && (!best || b.hp < best.hp)) best = b;
    return best;
  }

  /** 虫への 1 打の強さ（弾く硬さは無い、研ぎ石は効く） */
  bugDmg(): number {
    const p = this.player;
    return hitDmg(p.tier, p.skill, 0) * whetMul(this.items[1]);
  }

  private hitBug(b: Bug): void {
    const p = this.player;
    const crack = b.kind === 1 && TUNE.shellCrack > 0 && !b.cracked;
    const dmg = this.bugDmg() * (crack ? TUNE.crackHit : 1);
    b.hp -= dmg;
    if (crack) b.cracked = true;
    p.cd = TUNE.swingTicks;
    p.stamina--;
    p.target = null;
    this.m.hits++;
    p.xp++;
    this.ev.bugHits.push({ x: b.x, y: b.y, left: Math.max(0, b.hp), dmg, crack });
    if (b.hp <= 1e-9) this.kill(b, 'hit');
    this.skillCheck();
  }

  private kill(b: Bug, by: 'hit' | 'blast'): void {
    if (b.hp > 1e-9 && by === 'hit') return;
    const i = this.bugs.indexOf(b);
    if (i < 0) return;
    this.bugs.splice(i, 1);
    const yen = (TUNE.bugYen + Math.floor(b.wave / TUNE.bugYenStep)) * (b.kind ? TUNE.bigYen : 1);
    this.m.banked += yen;
    this.m.bounty += yen;
    this.m.kills++;
    if (by === 'hit') this.m.killsHit++;
    else this.m.killsBlast++;
    this.ev.kills.push({ x: b.x, y: b.y, yen, by, kind: b.kind });
    const p = this.player;
    if (this.items[2] > 0) {
      // 吸い牙は噛まれた分だけを取り返す（群れで体力が増え続ける回り方にしない）
      const h = Math.min(TUNE.stamina - p.stamina, TUNE.fangK * this.items[2], this.m.bitten - this.m.healed);
      if (h > 0) {
        p.stamina += h;
        this.m.healed += h;
        this.ev.healed += h;
      }
    }
    if (this.items[0] > 0) this.blastQ.push({ x: b.x, y: b.y });
  }

  /** 次の波の割れ目と数を決める（予告に出す） */
  private planWave(): void {
    const n = this.cracks.length;
    const pick: number[] = [];
    while (pick.length < Math.min(TUNE.waveCracks, n)) {
      const k = Math.floor(this.rng() * n);
      if (!pick.includes(k)) pick.push(k);
    }
    pick.sort((a, b) => a - b);
    this.nextWaveCracks = pick;
  }

  /** 群れ: 予告 → 波 → 虫が自分へ向かう・噛む → 爆ぜの連鎖 */
  private horde(): void {
    const p = this.player;
    if (TUNE.hordeFrac <= 0 || !this.cracks.length) return;
    if (!this.hordeWarnTick) {
      if (p.stamina > this.hordeAt) return;
      this.hordeWarnTick = this.tick;
      this.m.hordeTick = this.tick;
      this.nextWaveTick = this.tick + TUNE.warnTicks;
      this.planWave();
      this.ev.hordeWarn = { inTicks: TUNE.warnTicks, cracks: this.nextWaveCracks, n: waveSize(0) };
    }
    if (this.tick >= this.nextWaveTick) {
      const k = this.wave;
      const n = waveSize(k);
      let made = 0;
      for (let q = 0; q < n && this.bugs.length < TUNE.maxBugs; q++) {
        const c = this.cracks[this.nextWaveCracks[q % this.nextWaveCracks.length]];
        const kind: 0 | 1 = q < shellsOf(k) ? 1 : 0;
        const hp = bugHpOf(k, kind);
        this.bugs.push({ id: ++this.bugSeq, x: c.x, y: c.y, hp, maxHp: hp, kind, cd: 2 + (q >> 1) * 2, burrow: false, wave: k });
        made++;
      }
      this.ev.wave = { k: k + 1, n: made, cracks: this.nextWaveCracks };
      this.wave++;
      this.m.waves = this.wave;
      this.nextWaveTick = this.tick + TUNE.waveGap;
      this.planWave();
    }
    if (!this.bugs.length && !this.blastQ.length) return;
    this.calcField();
    for (const b of this.bugs) {
      if (b.cd > 0) {
        b.cd--;
        continue;
      }
      const d = Math.abs(b.x - p.x) + Math.abs(b.y - p.y);
      if (d <= 1) {
        const bd = biteOf(b.wave);
        p.stamina -= bd;
        this.m.bitten += bd;
        this.ev.bitten += bd;
        this.ev.biters.push({ x: b.x, y: b.y });
        b.cd = TUNE.biteTicks;
        continue;
      }
      // 道しるべが一番小さい隣へ（同じなら決まった順）
      const here = this.field[this.idx(b.x, b.y)];
      let bx = -1;
      let by = -1;
      let bv = here < 0 ? 1e9 : here;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = b.x + dx;
        const ny = b.y + dy;
        if (!this.inside(nx, ny) || (nx === p.x && ny === p.y)) continue;
        const v = this.field[this.idx(nx, ny)];
        if (v >= 0 && v < bv) {
          bv = v;
          bx = nx;
          by = ny;
        }
      }
      if (bx < 0) {
        b.cd = 2;
        continue;
      }
      b.x = bx;
      b.y = by;
      const c = this.cell[this.idx(bx, by)];
      b.burrow = c !== 0 && c !== 6;
      b.cd = b.burrow ? TUNE.bugBurrow : TUNE.bugStep;
    }
    // 爆ぜの連鎖（1 tick に blastMax 発まで、残りは次の tick）
    let shots = 0;
    while (this.blastQ.length && shots < TUNE.blastMax) {
      const o = this.blastQ.shift()!;
      shots++;
      const bl = blastOf(this.items[0], this.bugDmg());
      this.ev.blasts.push({ x: o.x, y: o.y, r: bl.r });
      const hit = this.bugs.filter((b) => (b.x - o.x) ** 2 + (b.y - o.y) ** 2 <= bl.r * bl.r);
      for (const b of hit) {
        b.hp -= bl.dmg * (b.kind ? (b.cracked ? TUNE.shellCrack : TUNE.shellBlast) : 1);
        if (b.hp <= 1e-9) this.kill(b, 'blast');
      }
    }
    const chain = this.ev.kills.length;
    if (chain > this.m.maxChain) this.m.maxChain = chain;
    if (chain >= 10) this.m.bigChains++;
  }

  /** 虫の道しるべ: 自分からの重み付きの距離（床・割れ目 1、壁・鉱石・晶 3、岩盤・拠点は通れない）。自分か盤面が変わった時だけ引き直す */
  private calcField(): void {
    const p = this.player;
    const key = `${p.x},${p.y},${this.m.wallsByRing.join(',')}`;
    if (key === this.fieldKey) return;
    this.fieldKey = key;
    const { w, h } = this;
    const f = this.field;
    f.fill(-1);
    const wallCost = TUNE.bugBurrow / TUNE.bugStep;
    const W = Math.max(1, Math.round(wallCost));
    // 重みが 1 と W だけなので、バケツの列（Dial）で引く
    const buckets: number[][] = [[]];
    const start = this.idx(p.x, p.y);
    f[start] = 0;
    buckets[0].push(start);
    for (let d = 0; d < buckets.length; d++) {
      const bk = buckets[d];
      if (!bk) continue;
      for (let qi = 0; qi < bk.length; qi++) {
        const i = bk[qi];
        if (f[i] !== d) continue;
        const x = i % w;
        const y = (i - x) / w;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          const c = this.cell[j];
          if (c === 3 || c === 4) continue;
          const nd = d + (c === 0 || c === 6 ? 1 : W);
          if (f[j] >= 0 && f[j] <= nd) continue;
          f[j] = nd;
          (buckets[nd] ??= []).push(j);
        }
      }
    }
  }

  private forge(): void {
    const p = this.player;
    if (p.tier >= 4) return void (this.ev.denied = { what: 'forge', why: 'max', need: 0 });
    if (this.atDepot(p.x, p.y) !== 'core') return void (this.ev.denied = { what: 'forge', why: 'far', need: 0 });
    const cost = forgeCost(p.tier);
    if (this.m.banked - this.m.spent < cost) return void (this.ev.denied = { what: 'forge', why: 'money', need: cost - (this.m.banked - this.m.spent) });
    const before = this.hitsTable(false);
    this.m.spent += cost;
    this.m.forgeSpent += cost;
    p.tier++;
    this.m.tier = p.tier;
    this.m.forgeAt[p.tier] = p.stamina;
    this.ev.forged = { tier: p.tier, cost, hitsBefore: before, hitsAfter: this.hitsTable(false) };
  }

  /** 炉で火薬の実を練る（拠点の隣） */
  private brew(): void {
    const p = this.player;
    const cost = brewCost(this.m.brewed);
    if (!cost) return void (this.ev.denied = { what: 'brew', why: 'max', need: 0 });
    if (this.atDepot(p.x, p.y) !== 'core') return void (this.ev.denied = { what: 'brew', why: 'far', need: 0 });
    if (this.m.banked - this.m.spent < cost) return void (this.ev.denied = { what: 'brew', why: 'money', need: cost - (this.m.banked - this.m.spent) });
    this.m.spent += cost;
    this.m.brewSpent += cost;
    this.m.brewed++;
    this.items[0]++;
    this.ev.item = { id: 0, n: this.items[0], x: this.cx, y: this.cy, brewed: cost };
  }

  private placeOutpost(): void {
    const p = this.player;
    const cost = outpostCost(this.outposts.length);
    if (!cost) return void (this.ev.denied = { what: 'outpost', why: 'max', need: 0 });
    if (this.m.banked - this.m.spent < cost) return void (this.ev.denied = { what: 'outpost', why: 'money', need: cost - (this.m.banked - this.m.spent) });
    if (Math.hypot(p.x - this.cx, p.y - this.cy) < TUNE.outMinDist) return void (this.ev.denied = { what: 'outpost', why: 'near', need: 0 });
    if (this.outposts.some((o) => Math.abs(o.x - p.x) + Math.abs(o.y - p.y) < 3)) return void (this.ev.denied = { what: 'outpost', why: 'close', need: 0 });
    this.m.spent += cost;
    this.m.outpostSpent += cost;
    this.outposts.push({ id: this.outposts.length + 1, x: p.x, y: p.y, got: 0 });
    this.m.outposts = this.outposts.length;
    this.ev.placed = { x: p.x, y: p.y, cost };
    this.recalcHome();
  }

  private end(): void {
    if (this.over) return;
    const p = this.player;
    this.deposit();
    const lost = this.bagYen();
    this.m.lostBag = lost;
    p.bag = [];
    this.over = true;
    this.m.endTick = this.tick;
    this.ev.ended = { lost };
    this.m.score = this.m.banked - this.m.spent;
  }

  /** 輪ごとの割（[0] は 0） */
  rates(tier: number): number[] {
    const dr = [0, ...this.outposts.map((o) => Math.sqrt((o.x - this.cx) ** 2 + (o.y - this.cy) ** 2))];
    return [0, 1, 2, 3, 4, 5].map((r) => (r === 0 || (r === 5 && TUNE.r5 <= TUNE.r4) ? 0 : ringRate(r, tier, this.player.skill, dr, this.oreLeft[r], this.items[1])));
  }

  /** 描画・ボット用の軽い参照（コピーしない。書き換えないこと） */
  peek(): GameState {
    const p = this.player;
    this.m.score = this.m.banked - this.m.spent;
    this.m.tripLen = this.m.deposits ? this.tripSum / this.m.deposits : 0;
    return {
      seed: this.seed,
      tick: this.tick,
      over: this.over,
      w: this.w,
      h: this.h,
      cx: this.cx,
      cy: this.cy,
      cell: this.cell,
      hp: this.hp,
      ring: this.ring,
      player: p,
      outposts: this.outposts,
      hitsWall: this.hitsTable(false),
      hitsOre: this.hitsTable(true),
      hitsWallNext: p.tier >= 4 ? this.hitsTable(false) : this.hitsTableAt(false, p.tier + 1),
      hitsOreNext: p.tier >= 4 ? this.hitsTable(true) : this.hitsTableAt(true, p.tier + 1),
      oreLeft: this.oreLeft,
      stepCost: this.stepCost(),
      homeCost: this.home[this.idx(p.x, p.y)] * this.stepCost(),
      nextOutpostCost: outpostCost(this.outposts.length),
      nextForgeCost: p.tier >= 4 ? 0 : forgeCost(p.tier),
      homeDist: this.home[this.idx(p.x, p.y)],
      bugs: this.bugs,
      cracks: this.cracks,
      geode: this.geode,
      items: this.items,
      hordeAt: this.hordeAt,
      hordeWarnTick: this.hordeWarnTick,
      nextWaveTick: this.nextWaveTick,
      nextWaveCracks: this.nextWaveCracks,
      nextWaveN: waveSize(this.wave),
      nextWaveShells: shellsOf(this.wave),
      nextBite: biteOf(this.wave),
      nextBrewCost: brewCost(this.m.brewed),
      wave: this.wave,
      blastR: blastOf(this.items[0], this.bugDmg()).r,
      blastDmg: blastOf(this.items[0], this.bugDmg()).dmg,
      bugDmg: this.bugDmg(),
      rate: this.rates(p.tier),
      rateNext: p.tier >= 4 ? this.rates(p.tier) : this.rates(p.tier + 1),
      metrics: this.m,
      ev: this.ev,
    };
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.peek()));
  }
}
