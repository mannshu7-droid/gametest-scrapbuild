import { datan2, dcos, dhypot, dpow, dsin } from './dmath';
import { mulberry32, randInt, type Rng } from './rng';
import {
  ALL_ITEMS,
  COMMON_ITEMS,
  RARE_ITEMS,
  type Action,
  type Chest,
  type DmgSrc,
  type Enemy,
  type EnemyKind,
  type GameState,
  type ItemId,
  type Metrics,
  type Player,
  type Tile,
} from './types';

/** 調整できる数（?tune=k=v・simulate --tune k=v）。0/1 のつまみは対照（その仕組みを外す） */
export const TUNE = {
  /** 難易度の時計: 1 分ごとに係数 +perMin（RoR2 の時間係数を短いランに縮めた） */
  perMin: 0.5,
  /** 面を抜けるごとに ×stageMul（RoR2 の 1.15^n） */
  stageMul: 1.15,
  /** ディレクターの予算: 1 秒あたり credit × 係数 */
  credit: 1.7,
  /** 環を起動して溜めている間は予算 ×(chargeMul + chargeMulK × この島で上がった段)（v0.1.0 は ×2.0 一定） */
  chargeMul: 1.3,
  /** 溜め切るまでの秒（環の輪の中に居る間だけ進む） */
  chargeSec: 50,
  /** 環の輪の半径（マス） */
  teleR: 6,
  /** 敵の HP ×(1+(係数-1)×hpK)・攻撃 ×(1+(係数-1)×dmgK)（v0.1.0 の dmgK は 0.5） */
  hpK: 1.1,
  dmgK: 0.75,
  /** 箱の値段 = chestBase × 係数^chestExp（大箱 ×bigMul） */
  chestBase: 22,
  chestExp: 1.25,
  bigMul: 2.2,
  /** この島で開けた箱 1 つごとに値段 +escal（同じ島で開けるほど高い） */
  escal: 0.25,
  /** 1 面の箱の数（小・大） */
  smallChests: 13,
  bigChests: 3,
  /** 倒した時のお金 = 基本 × (1+(係数-1)×goldK) */
  goldK: 0.5,
  /** 最初の HP */
  hp0: 120,
  /** 弾の威力・撃つ間隔（tick） */
  dmg: 12,
  fireEvery: 2.5,
  /** 生きている敵の上限 */
  cap: 140,
  /** 小虫の群れの上限 */
  packMax: 26,
  /** 面の数 */
  stages: 4,
  /** 火薬の実: 半径 = blastR0 + blastR×n、威力 = blastD×n×研ぎ石 */
  blastR0: 1.3,
  blastR: 0.35,
  blastD: 9,
  /** 1 tick に処理する爆ぜの数（残りは次の tick＝連鎖が目に見える） */
  blastPerTick: 30,
  /** 対照: 1 で拾い物の効果を外す（箱は開くが効かない） */
  noItems: 0,
  /** 対照: 1 で時計を止める（係数は面の段だけ） */
  frozen: 0,
  /** 対照: 1 で火薬の実を出さない（ほかの物が出る） */
  noPowder: 0,
  /** 対照: 1 で雷の鈴を出さない */
  noBell: 0,
  /** 面を抜けた時、足りない HP のこの割合を戻す */
  clearHeal: 0.5,
  /** 1 ランの上限（秒） */
  maxSec: 1800,
  // ── v0.2.0 ──
  /** 1 で火薬の実の威力と半径を重ねた数の平方根に（威力 blastSq×√n、半径 blastR0+blastRSq×√n） */
  powderSqrt: 1,
  blastSq: 12,
  blastRSq: 0.3,
  /** 1 で雷の鈴を「倒すと雷」に（確率 1−(1−bellP)^n、跳ぶ数 3+⌊n/2⌋、威力 boltD×(1+0.3(n−1))×研ぎ石×係数の伸び） */
  bellKill: 1,
  bellP: 0.3,
  boltD: 18,
  /** 雷・爆ぜの威力が係数で伸びる割合（0 で伸びない） */
  procCoefK: 0.2,
  /** 溜めの長さ = chargeSec ×（1 + chargeK ×（起動した時の係数 − 島に入った時の係数）） */
  chargeK: 0,
  /** 溜めの間の予算の倍率 = chargeMul + chargeMulK × 上がった段（早く起動するほど溜めの群れが小さい） */
  chargeMulK: 0.35,
  /** 1 で溜めの伸びを段（係数 1.0 ごと）で数える＝段が上がる直前に起動すると得（0 で係数の連続） */
  chargeStep: 1,
  /** 輪の中で倒すと溜めが進む秒（1 体あたり） */
  ringKill: 0.12,
  /** ぬしが先に倒れたら残りの溜めの速さ ×bossFast */
  bossFast: 2,
  /** 輪の脈: 溜めている間 pulseSec 秒ごとに輪の中の敵（ぬし以外）へ最大 HP の pulsePct */
  pulseSec: 4,
  pulsePct: 0.25,
  // ── v0.3.0（3回目の候補。確かめの組 401〜560 で +30 以上だった carry だけ既定にした） ──
  /** 段が上がった時、環を起動していなければ開けていない箱を tierChest 個消す（遠い物から）。確かめの組で時計を読む値打ち +7.5±6.1pt＝入れない */
  tierChest: 0,
  /** この島で段が上がる前に起動したら、残りのお金の carry の割合を次の島へ持ち越す（v0.3.0 の既定 1、v0.2.0 は 0） */
  carry: 1,
  /** 輪の脈を上がった段で弱める: pulsePct × max(0, 1 − pulseTierK × 段)。確かめの組で hint +5.6±4.0pt・p01 −1.9＝入れない */
  pulseTierK: 0,
};
export type Tune = typeof TUNE;
const TUNE0: Tune = { ...TUNE };

/** v0.1.0 の規則（--preset v01） */
const V02: Partial<Tune> = { carry: 0 };
const V01: Partial<Tune> = { carry: 0, powderSqrt: 0, bellKill: 0, procCoefK: 0, chargeK: 0, chargeMulK: 0, chargeMul: 2, ringKill: 0, bossFast: 1, pulsePct: 0, dmgK: 0.5 };
/** 版のプリセット: 既定は v0.3.0、v02 で v0.2.0、v01 で v0.1.0 の規則 */
export function applyPreset(name: string | null | undefined): void {
  Object.assign(TUNE, TUNE0);
  if (name === 'v01') Object.assign(TUNE, V01);
  if (name === 'v02') Object.assign(TUNE, V02);
}

export const TIER_NAMES = ['やさしい', 'ふつう', 'むずかしい', 'とても', '狂気', 'まだ上がる', 'もう無理', 'HAHAHA'];
/** 難易度の段の幅（係数 1.0 ごとに 1 段） */
export const TIER_STEP = 1;
export function tierOf(coef: number): number {
  return Math.min(TIER_NAMES.length - 1, Math.max(0, Math.floor((coef - 1) / TIER_STEP)));
}

interface KindStat {
  hp: number;
  spd: number;
  dmg: number;
  r: number;
  gold: number;
  cost: number;
}
export const KIND: Record<EnemyKind, KindStat> = {
  mite: { hp: 8, spd: 0.24, dmg: 3, r: 0.28, gold: 1, cost: 1 },
  spitter: { hp: 30, spd: 0.16, dmg: 8, r: 0.36, gold: 4, cost: 5 },
  brute: { hp: 95, spd: 0.13, dmg: 16, r: 0.5, gold: 9, cost: 11 },
  boss: { hp: 500, spd: 0.11, dmg: 22, r: 0.9, gold: 60, cost: 0 },
};

const solid = (t: Tile) => t === 0 || t === 2 || t === 3;
const blankItems = (): Record<ItemId, number> => Object.fromEntries(ALL_ITEMS.map((k) => [k, 0])) as Record<ItemId, number>;

export class Game {
  readonly seed: number;
  private rng: Rng;
  s: GameState;
  over = false;
  private nextId = 1;
  /** プレイヤーまでの歩く距離（敵の流れ場） */
  private flow: Int16Array = new Int16Array(0);
  private flowFrom = -1;
  private blastQ: { x: number; y: number; r: number; d: number; chain: number }[] = [];
  /** 倒すと雷（雷の鈴）の待ち行列 */
  private boltQ: { x: number; y: number; n: number; d: number; id: number }[] = [];
  private pulseT = 0;
  private tickKills = 0;
  private stageKills0 = { kills: 0, gun: 0, blast: 0, bolt: 0, ring: 0, ringKills: 0 };
  private meltWin: number[] = [];
  private carryGold = 0;

  constructor(seed: number) {
    this.seed = seed;
    this.rng = mulberry32(seed * 7919 + 13);
    const p: Player = {
      x: 0,
      y: 0,
      hp: TUNE.hp0,
      maxHp: TUNE.hp0,
      aim: 0,
      fireAcc: 0,
      dashCd: 0,
      dashT: 0,
      dashDx: 0,
      dashDy: 0,
      iframes: 0,
      gold: 0,
      items: blankItems(),
      firing: false,
      moving: false,
    };
    const m: Metrics = {
      score: 0,
      stagesCleared: 0,
      won: false,
      died: false,
      kills: 0,
      killsBy: { gun: 0, blast: 0, bolt: 0, ring: 0, clear: 0 },
      dmgBy: { gun: 0, blast: 0, bolt: 0, ring: 0, clear: 0 },
      goldEarned: 0,
      goldLeft: 0,
      chests: 0,
      items: 0,
      teleCoef: [],
      teleSec: [],
      stageChests: [],
      bestChain: 0,
      bestTickKills: 0,
      timeSec: 0,
      dmgTaken: 0,
      maxAlive: 0,
      firstMelt: -1,
      finalCoef: 1,
      bossEarly: 0,
      bossTotal: 0,
      ringKills: 0,
      chargeTook: [],
      stageCards: [],
      vanished: 0,
      carried: 0,
    };
    this.s = {
      seed,
      tick: 0,
      stage: 0,
      stages: TUNE.stages,
      stageT: 0,
      clockMin: 0,
      coef: 1,
      stageCoef: 1,
      tier: 0,
      tierName: TIER_NAMES[0],
      W: 36,
      H: 24,
      tiles: [],
      player: p,
      enemies: [],
      bullets: [],
      spits: [],
      chests: [],
      tele: { x: 0, y: 0, state: 'idle', charge: 0, bossId: 0, bossDead: false, sec: TUNE.chargeSec, mul: TUNE.chargeMul, rise: 0 },
      credits: 0,
      est: { bossHp: 0, perMin: 0, chestPrice: 0, bigPrice: 0, nextTierSec: 0, mulNow: 0, mulNext: 0, chargeNow: 0, wait1Charge: 0, tierCharge: 0, wait1Boss: 0, wait1Chest: 0, tierCost: 0, carryNow: 0 },
      over: false,
      won: false,
      pause: 0,
      events: [],
      metrics: m,
    };
    this.buildStage();
    this.updateCoef();
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.s));
  }
  /** 描画用（コピーしない） */
  peek(): GameState {
    return this.s;
  }

  // ───────────── 島を作る ─────────────

  private buildStage(): void {
    const s = this.s;
    const { W, H } = s;
    const r = this.rng;
    for (let attempt = 0; attempt < 20; attempt++) {
      const tiles: Tile[] = new Array(W * H).fill(0);
      // 楕円＋なみ（シードで形が変わる）
      const ph = [r() * 6.28, r() * 6.28, r() * 6.28];
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const nx = (x - W / 2 + 0.5) / (W / 2 - 1.2);
          const ny = (y - H / 2 + 0.5) / (H / 2 - 1.2);
          const a = datan2(ny, nx);
          const edge = 0.86 + 0.09 * dsin(a * 3 + ph[0]) + 0.06 * dsin(a * 5 + ph[1]) + 0.04 * dsin(a * 7 + ph[2]);
          const d = dhypot(nx, ny);
          if (d < edge) tiles[y * W + x] = d > edge - 0.1 ? 4 : 1;
        }
      // 岩と木（まとまりで）
      const clumps = 14 + randInt(r, 6);
      for (let i = 0; i < clumps; i++) {
        const cx = 2 + randInt(r, W - 4);
        const cy = 2 + randInt(r, H - 4);
        const t: Tile = r() < 0.5 ? 2 : 3;
        const n = 2 + randInt(r, 4);
        for (let j = 0; j < n; j++) {
          const x = cx + randInt(r, 3) - 1;
          const y = cy + randInt(r, 3) - 1;
          if (tiles[y * W + x] === 1) tiles[y * W + x] = t;
        }
      }
      // 出発点: 左寄りの草地
      const land: number[] = [];
      for (let i = 0; i < W * H; i++) if (tiles[i] === 1) land.push(i);
      const left = land.filter((i) => i % W < W * 0.3);
      if (!left.length) continue;
      const start = left[randInt(r, left.length)];
      // 出発点のまわりは空ける
      this.clearAround(tiles, start % W, Math.floor(start / W), 1);
      const dist = this.bfs(tiles, start);
      const reach = land.filter((i) => dist[i] >= 0 && tiles[i] !== 2 && tiles[i] !== 3);
      if (reach.length < W * H * 0.35) continue;
      // 届かない草地は岩に（閉じた場所を作らない）
      for (let i = 0; i < W * H; i++) if ((tiles[i] === 1 || tiles[i] === 4) && dist[i] < 0) tiles[i] = 2;
      // 環: 出発点から遠い草地（距離 18 以上の中からランダム）
      const far = reach.filter((i) => dist[i] >= 18 && tiles[i] === 1);
      if (!far.length) continue;
      const ti = far[randInt(r, far.length)];
      this.clearAround(tiles, ti % W, Math.floor(ti / W), 2);
      const dist2 = this.bfs(tiles, start);
      // 箱: 届く草地、ほかの箱・出発点・環から 3 マス以上
      const placed: { x: number; y: number }[] = [
        { x: start % W, y: Math.floor(start / W) },
        { x: ti % W, y: Math.floor(ti / W) },
      ];
      const chests: Chest[] = [];
      const want = TUNE.smallChests + TUNE.bigChests;
      let guard = 0;
      while (chests.length < want && guard++ < 2000) {
        const i = reach[randInt(r, reach.length)];
        if (tiles[i] !== 1 || dist2[i] < 0) continue;
        const x = i % W;
        const y = Math.floor(i / W);
        if (placed.some((q) => Math.abs(q.x - x) + Math.abs(q.y - y) < 4)) continue;
        placed.push({ x, y });
        chests.push({ id: this.nextId++, x: x + 0.5, y: y + 0.5, big: chests.length >= TUNE.smallChests, opened: false, item: null });
      }
      s.tiles = tiles;
      s.chests = chests;
      s.player.x = (start % W) + 0.5;
      s.player.y = Math.floor(start / W) + 0.5;
      s.tele = { x: (ti % W) + 0.5, y: Math.floor(ti / W) + 0.5, state: 'idle', charge: 0, bossId: 0, bossDead: false, sec: TUNE.chargeSec, mul: TUNE.chargeMul, rise: 0 };
      this.flowFrom = -1;
      return;
    }
    throw new Error('island failed');
  }

  private clearAround(tiles: Tile[], cx: number, cy: number, r: number): void {
    const { W, H } = this.s;
    for (let y = cy - r; y <= cy + r; y++)
      for (let x = cx - r; x <= cx + r; x++) {
        if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) continue;
        tiles[y * W + x] = 1;
      }
  }

  /** 4 近傍の歩く距離（-1 届かない） */
  bfs(tiles: Tile[], from: number): Int16Array {
    const { W, H } = this.s;
    const d = new Int16Array(W * H).fill(-1);
    const q = new Int32Array(W * H);
    let h = 0;
    let t = 0;
    d[from] = 0;
    q[t++] = from;
    while (h < t) {
      const i = q[h++];
      const x = i % W;
      const y = (i - x) / W;
      const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1];
      for (const j of nb) {
        if (j < 0 || d[j] >= 0 || solid(tiles[j])) continue;
        d[j] = d[i] + 1;
        q[t++] = j;
      }
    }
    return d;
  }

  isSolid(x: number, y: number): boolean {
    const { W, H } = this.s;
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (tx < 0 || ty < 0 || tx >= W || ty >= H) return true;
    return solid(this.s.tiles[ty * W + tx]);
  }

  /** 半径 r の円が通れるか（4 隅と中心） */
  private free(x: number, y: number, r: number): boolean {
    return !this.isSolid(x - r, y - r) && !this.isSolid(x + r, y - r) && !this.isSolid(x - r, y + r) && !this.isSolid(x + r, y + r) && !this.isSolid(x, y);
  }

  private moveBody(o: { x: number; y: number }, dx: number, dy: number, r: number): boolean {
    let moved = false;
    if (dx && this.free(o.x + dx, o.y, r)) {
      o.x += dx;
      moved = true;
    }
    if (dy && this.free(o.x, o.y + dy, r)) {
      o.y += dy;
      moved = true;
    }
    return moved;
  }

  // ───────────── 係数・値段 ─────────────

  private updateCoef(): void {
    const s = this.s;
    const timePart = TUNE.frozen ? 0 : s.clockMin * TUNE.perMin;
    s.coef = (1 + timePart) * dpow(TUNE.stageMul, s.stage);
    const t = tierOf(s.coef);
    if (t > s.tier) {
      s.tier = t;
      s.tierName = TIER_NAMES[t];
      s.events.push({ k: 'tier', tier: t, name: TIER_NAMES[t] });
      if (TUNE.tierChest > 0 && s.tele.state === 'idle' && s.pause === 0) this.vanishChests(TUNE.tierChest);
    }
    const hpMul = 1 + (s.coef - 1) * TUNE.hpK;
    const clockRate = this.clockRate();
    const nextCoef = 1 + (s.tier + 1) * TIER_STEP;
    const perSecCoef = TUNE.frozen ? 0 : (TUNE.perMin / 60) * clockRate * dpow(TUNE.stageMul, s.stage);
    const perMinCoef = perSecCoef * 60;
    const c1 = s.coef + perMinCoef;
    s.est = {
      bossHp: Math.round(KIND.boss.hp * hpMul),
      perMin: Math.round(TUNE.credit * s.coef * this.chargeMulAt(s.coef) * 60),
      mulNow: Math.round(this.chargeMulAt(s.coef) * 100) / 100,
      mulNext: Math.round(this.chargeMulAt(nextCoef + 1e-6) * 100) / 100,
      chestPrice: this.price(false),
      bigPrice: this.price(true),
      nextTierSec: perSecCoef > 0 ? Math.max(0, Math.ceil((nextCoef - s.coef) / perSecCoef)) : -1,
      chargeNow: Math.round(this.chargeLen(s.coef)),
      wait1Charge: Math.round(this.chargeLen(c1) - this.chargeLen(s.coef)),
      tierCharge: Math.round(this.chargeLen(nextCoef + 1e-6) - this.chargeLen(s.coef)),
      wait1Boss: Math.round(KIND.boss.hp * (1 + (c1 - 1) * TUNE.hpK)) - Math.round(KIND.boss.hp * hpMul),
      wait1Chest: Math.round((dpow(c1 / s.coef, TUNE.chestExp) - 1) * 100),
      tierCost: (TUNE.tierChest > 0 && s.chests.some((c) => !c.opened)) || (TUNE.carry > 0 && this.rise(s.coef) === 0) ? 1 : 0,
      carryNow: TUNE.carry > 0 && this.rise(s.coef) === 0 ? Math.floor(s.player.gold * TUNE.carry) : 0,
    };
  }

  /** 段が上がった時に開けていない箱を消す（プレイヤーから遠い物から。乱数は使わない） */
  private vanishChests(n: number): void {
    const s = this.s;
    const p = s.player;
    const left = s.chests.filter((c) => !c.opened).sort((a, b) => dhypot(b.x - p.x, b.y - p.y) - dhypot(a.x - p.x, a.y - p.y) || a.id - b.id);
    for (const c of left.slice(0, n)) {
      s.chests.splice(s.chests.indexOf(c), 1);
      s.metrics.vanished++;
      s.events.push({ k: 'vanish', x: c.x, y: c.y, big: c.big });
    }
  }

  /** この島に入ってから上がった段（chargeStep 0 なら係数の差） */
  rise(c: number): number {
    return TUNE.chargeStep ? Math.max(0, tierOf(c) - tierOf(this.s.stageCoef)) : Math.max(0, c - this.s.stageCoef);
  }

  /** 係数 c で起動した時の、溜めの間の敵の予算の倍率 */
  chargeMulAt(c: number): number {
    return TUNE.chargeMul + TUNE.chargeMulK * this.rise(c);
  }

  chargeLen(c: number): number {
    const rise = TUNE.chargeStep ? Math.max(0, tierOf(c) - tierOf(this.s.stageCoef)) : Math.max(0, c - this.s.stageCoef);
    return TUNE.chargeSec * (1 + TUNE.chargeK * rise);
  }

  /** 雷・爆ぜの係数の伸び */
  private procMul(): number {
    return 1 + (this.s.coef - 1) * TUNE.procCoefK;
  }

  private clockRate(): number {
    return dpow(0.85, this.eff('sand'));
  }

  price(big: boolean): number {
    const opened = this.s.chests.filter((c) => c.opened).length;
    return Math.round(TUNE.chestBase * dpow(this.s.coef, TUNE.chestExp) * (big ? TUNE.bigMul : 1) * (1 + TUNE.escal * opened));
  }

  /** 効く数（noItems なら 0） */
  eff(id: ItemId): number {
    return TUNE.noItems ? 0 : this.s.player.items[id];
  }

  // ───────────── 1 tick ─────────────

  step(a: Action): void {
    const s = this.s;
    s.events = [];
    if (s.over) return;
    if (s.pause > 0) {
      s.pause--;
      s.tick++;
      if (s.pause === 0) this.nextStage();
      return;
    }
    s.tick++;
    s.stageT++;
    this.tickKills = 0;
    s.clockMin += this.clockRate() / 600;
    this.updateCoef();
    this.playerStep(a);
    this.director();
    this.enemyStep();
    this.bulletStep();
    this.blastStep();
    this.boltStep();
    this.teleStep();
    // 1 秒で 10 体溶けた最初の時刻
    this.meltWin.push(this.tickKills);
    if (this.meltWin.length > 10) this.meltWin.shift();
    if (s.metrics.firstMelt < 0 && this.meltWin.reduce((x, y) => x + y, 0) >= 10) s.metrics.firstMelt = Math.round(s.tick / 10);
    s.metrics.bestTickKills = Math.max(s.metrics.bestTickKills, this.tickKills);
    s.metrics.maxAlive = Math.max(s.metrics.maxAlive, s.enemies.length);
    s.metrics.timeSec = s.tick / 10;
    s.metrics.finalCoef = Math.round(s.coef * 100) / 100;
    if (s.player.hp <= 0) this.end(false);
    else if (s.tick >= TUNE.maxSec * 10) this.end(false);
    this.scoreUpdate();
  }

  private scoreUpdate(): void {
    const m = this.s.metrics;
    m.goldLeft = Math.floor(this.s.player.gold);
    m.score = m.stagesCleared * 1000 + (m.won ? 1000 : 0) + Math.floor(m.kills / 50);
  }

  private end(won: boolean): void {
    const s = this.s;
    s.over = true;
    this.over = true;
    s.won = won;
    s.metrics.won = won;
    s.metrics.died = !won && s.player.hp <= 0;
    this.scoreUpdate();
  }

  private playerStep(a: Action): void {
    const s = this.s;
    const p = s.player;
    if (p.dashCd > 0) p.dashCd--;
    if (p.iframes > 0) p.iframes--;
    p.firing = false;
    p.moving = false;
    // 自然回復 0.5/秒
    p.hp = Math.min(p.maxHp, p.hp + 0.05);
    if (a.type !== 'play') {
      p.fireAcc = Math.min(p.fireAcc, 1);
      return;
    }
    let mx = Math.max(-1, Math.min(1, a.mx || 0));
    let my = Math.max(-1, Math.min(1, a.my || 0));
    const ml = dhypot(mx, my);
    if (ml > 1) {
      mx /= ml;
      my /= ml;
    }
    if (a.dash && p.dashCd === 0 && p.dashT === 0) {
      let dx = mx;
      let dy = my;
      if (!dx && !dy) {
        dx = -dcos(p.aim);
        dy = -dsin(p.aim);
      }
      const l = dhypot(dx, dy) || 1;
      p.dashDx = dx / l;
      p.dashDy = dy / l;
      p.dashT = 4;
      p.dashCd = 15;
      p.iframes = Math.max(p.iframes, 5);
      s.events.push({ k: 'dash', x: p.x, y: p.y });
    }
    if (p.dashT > 0) {
      p.dashT--;
      this.moveBody(p, p.dashDx * 0.8, p.dashDy * 0.8, 0.3);
      p.moving = true;
    } else if (mx || my) {
      const spd = 0.42 * (1 + 0.12 * this.eff('boots')) * (a.aim != null ? 0.85 : 1);
      p.moving = this.moveBody(p, mx * spd, my * spd, 0.3);
    }
    // 撃つ
    if (a.aim != null && Number.isFinite(a.aim)) {
      p.aim = a.aim;
      p.firing = true;
      p.fireAcc += (1 + 0.18 * this.eff('feather')) / TUNE.fireEvery;
      let shots = 0;
      while (p.fireAcc >= 1 && shots < 4) {
        p.fireAcc -= 1;
        shots++;
        this.fire();
      }
    } else p.fireAcc = Math.min(p.fireAcc, 1);
    if (a.use) this.use();
  }

  private fire(): void {
    const s = this.s;
    const p = s.player;
    const n = 1 + this.eff('fork');
    const dmg = TUNE.dmg * (1 + 0.2 * this.eff('whet'));
    for (let i = 0; i < n; i++) {
      const a = p.aim + (i - (n - 1) / 2) * 0.13;
      s.bullets.push({ id: this.nextId++, x: p.x, y: p.y, dx: dcos(a) * 2.1, dy: dsin(a) * 2.1, life: 5, dmg, pierce: this.eff('pierce'), hit: [] });
    }
    s.events.push({ k: 'shot', x: p.x, y: p.y, a: p.aim });
  }

  private use(): void {
    const s = this.s;
    const p = s.player;
    // 環
    const t = s.tele;
    if (t.state === 'idle' && dhypot(t.x - p.x, t.y - p.y) < 1.8) {
      this.activate();
      return;
    }
    let best: Chest | null = null;
    let bd = 1.6;
    for (const c of s.chests) {
      if (c.opened) continue;
      const d = dhypot(c.x - p.x, c.y - p.y);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    if (!best) return;
    const price = this.price(best.big);
    if (p.gold < price) {
      s.events.push({ k: 'poor', x: best.x, y: best.y, price });
      return;
    }
    p.gold -= price;
    best.opened = true;
    let pool = best.big ? RARE_ITEMS : COMMON_ITEMS;
    if (TUNE.noPowder) pool = pool.filter((q) => q !== 'powder');
    if (TUNE.noBell) pool = pool.filter((q) => q !== 'bell');
    const item = pool[randInt(this.rng, pool.length)];
    best.item = item;
    p.items[item]++;
    if (item === 'shell' && !TUNE.noItems) {
      p.maxHp += 25;
      p.hp += 25;
    }
    s.metrics.chests++;
    s.metrics.items++;
    s.events.push({ k: 'open', item, x: best.x, y: best.y, big: best.big, n: p.items[item], price });
  }

  private activate(): void {
    const s = this.s;
    const t = s.tele;
    t.state = 'charging';
    t.charge = 0;
    t.sec = this.chargeLen(s.coef);
    t.mul = this.chargeMulAt(s.coef);
    t.rise = this.rise(s.coef);
    this.pulseT = 0;
    s.metrics.teleCoef.push(Math.round(s.coef * 100) / 100);
    s.metrics.teleSec.push(Math.round(s.stageT / 10));
    s.metrics.stageChests.push(s.chests.filter((c) => c.opened).length);
    // ぬし: 環から少し離れた所
    let bx = t.x;
    let by = t.y;
    for (let k = 0; k < 30; k++) {
      const a = this.rng() * Math.PI * 2;
      const x = t.x + dcos(a) * 3.5;
      const y = t.y + dsin(a) * 3.5;
      if (this.free(x, y, 0.9)) {
        bx = x;
        by = y;
        break;
      }
    }
    const b = this.spawnOne('boss', bx, by, 20);
    t.bossId = b.id;
    t.bossDead = false;
    s.events.push({ k: 'teleOn' });
  }

  // ───────────── ディレクター（予算で敵を出す） ─────────────

  private director(): void {
    const s = this.s;
    const charging = s.tele.state === 'charging';
    s.credits += (TUNE.credit * s.coef * (charging ? s.tele.mul : 1)) / 10;
    s.credits = Math.min(s.credits, 120 * s.coef);
    // 2 秒ごとに使う
    if (s.stageT % 20 !== 0 || s.stageT < 30) return;
    if (s.enemies.length >= TUNE.cap) return;
    const r = this.rng;
    let guard = 0;
    while (s.credits >= 6 && s.enemies.length < TUNE.cap && guard++ < 4) {
      const roll = r();
      let kind: EnemyKind = 'mite';
      if (roll < 0.22 && s.credits >= KIND.brute.cost && s.coef >= 1.25) kind = 'brute';
      else if (roll < 0.5 && s.credits >= KIND.spitter.cost) kind = 'spitter';
      // 置く点
      const pt = this.spawnPoint();
      if (!pt) return;
      if (kind === 'mite') {
        const n = Math.min(TUNE.packMax, Math.floor(s.credits * 0.75), TUNE.cap - s.enemies.length);
        if (n < 4) return;
        for (let i = 0; i < n; i++) {
          const a = r() * Math.PI * 2;
          const d = r() * 1.6;
          const x = pt.x + dcos(a) * d;
          const y = pt.y + dsin(a) * d;
          this.spawnOne('mite', this.free(x, y, 0.28) ? x : pt.x, this.free(x, y, 0.28) ? y : pt.y, 10);
        }
        s.credits -= n * KIND.mite.cost;
        s.events.push({ k: 'spawn', x: pt.x, y: pt.y, kind, n });
      } else {
        const n = Math.max(1, Math.min(3, Math.floor(s.credits / KIND[kind].cost / 2)));
        for (let i = 0; i < n; i++) this.spawnOne(kind, pt.x + (i - (n - 1) / 2) * 0.9, pt.y, 10);
        s.credits -= n * KIND[kind].cost;
        s.events.push({ k: 'spawn', x: pt.x, y: pt.y, kind, n });
      }
    }
  }

  private spawnPoint(): { x: number; y: number } | null {
    const s = this.s;
    const p = s.player;
    for (let k = 0; k < 40; k++) {
      const a = this.rng() * Math.PI * 2;
      const d = 8 + this.rng() * 5;
      const x = p.x + dcos(a) * d;
      const y = p.y + dsin(a) * d;
      if (this.free(x, y, 0.5)) return { x, y };
    }
    return null;
  }

  private spawnOne(kind: EnemyKind, x: number, y: number, delay: number): Enemy {
    const s = this.s;
    const hpMul = 1 + (s.coef - 1) * TUNE.hpK;
    const hp = Math.round(KIND[kind].hp * hpMul);
    const e: Enemy = { id: this.nextId++, kind, x, y, hp, maxHp: hp, cd: 10, wind: 0, tx: 0, ty: 0, spawnT: delay, phase: 0 };
    s.enemies.push(e);
    return e;
  }

  // ───────────── 敵 ─────────────

  private ensureFlow(): void {
    const s = this.s;
    const pi = Math.floor(s.player.y) * s.W + Math.floor(s.player.x);
    if (pi === this.flowFrom) return;
    this.flowFrom = pi;
    this.flow = this.bfs(s.tiles, pi);
  }

  private enemyStep(): void {
    const s = this.s;
    const p = s.player;
    this.ensureFlow();
    const dmgMul = 1 + (s.coef - 1) * TUNE.dmgK;
    const { W } = s;
    // 押し合い用の格子
    const grid = new Map<number, Enemy[]>();
    for (const e of s.enemies) {
      const k = Math.floor(e.y) * W + Math.floor(e.x);
      let g = grid.get(k);
      if (!g) grid.set(k, (g = []));
      g.push(e);
    }
    for (const e of s.enemies) {
      if (e.spawnT > 0) {
        e.spawnT--;
        continue;
      }
      const st = KIND[e.kind];
      if (e.cd > 0) e.cd--;
      const dx = p.x - e.x;
      const dy = p.y - e.y;
      const d = dhypot(dx, dy) || 0.001;
      // 予兆中
      if (e.wind > 0) {
        e.wind--;
        if (e.wind === 0) this.release(e, dmgMul);
        continue;
      }
      let vx = 0;
      let vy = 0;
      if (e.kind === 'spitter') {
        if (d < 3.5) {
          vx = -dx / d;
          vy = -dy / d;
        } else if (d > 5.5) [vx, vy] = this.flowDir(e, dx, dy, d);
        if (d < 8 && e.cd === 0) {
          e.wind = 8;
          e.tx = p.x;
          e.ty = p.y;
          e.cd = 32;
          continue;
        }
      } else {
        const reach = st.r + 0.3 + (e.kind === 'boss' ? 0.6 : 0);
        if (e.kind === 'boss' && e.cd === 0 && d < 6) {
          e.wind = 12;
          e.tx = p.x;
          e.ty = p.y;
          e.cd = 45;
          continue;
        }
        if (d <= reach + 0.05) {
          if (e.cd === 0) {
            if (e.kind === 'brute') {
              e.wind = 6;
              e.cd = 16;
              continue;
            }
            if (e.kind === 'mite') {
              this.hurtPlayer(st.dmg * dmgMul, e.x, e.y);
              e.cd = 10;
            }
          }
        } else [vx, vy] = this.flowDir(e, dx, dy, d);
      }
      let spd = st.spd;
      if (e.kind === 'boss' && e.hp < e.maxHp * 0.5) spd *= 1.25;
      // 押し合い
      let px = 0;
      let py = 0;
      const tx = Math.floor(e.x);
      const ty = Math.floor(e.y);
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          const g = grid.get((ty + oy) * W + tx + ox);
          if (!g) continue;
          for (const o of g) {
            if (o === e) continue;
            const ex = e.x - o.x;
            const ey = e.y - o.y;
            const rr = st.r + KIND[o.kind].r;
            const dd = ex * ex + ey * ey;
            if (dd < rr * rr && dd > 1e-6) {
              const l = Math.sqrt(dd);
              px += (ex / l) * (rr - l) * 0.5;
              py += (ey / l) * (rr - l) * 0.5;
            }
          }
        }
      this.moveBody(e, vx * spd + Math.max(-0.15, Math.min(0.15, px)), vy * spd + Math.max(-0.15, Math.min(0.15, py)), Math.min(0.45, st.r * 0.8));
      // ぬしの段: 66%・33% で小虫を呼ぶ
      if (e.kind === 'boss') {
        const ph = e.hp < e.maxHp * 0.34 ? 2 : e.hp < e.maxHp * 0.67 ? 1 : 0;
        if (ph > e.phase) {
          e.phase = ph;
          const n = Math.min(14, TUNE.cap - s.enemies.length);
          for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2;
            const x = e.x + dcos(a) * 1.6;
            const y = e.y + dsin(a) * 1.6;
            if (this.free(x, y, 0.28)) this.spawnOne('mite', x, y, 6);
          }
          s.events.push({ k: 'spawn', x: e.x, y: e.y, kind: 'mite', n });
        }
      }
    }
    // 唾
    for (const sp of s.spits) {
      sp.x += sp.dx;
      sp.y += sp.dy;
      sp.life--;
      if (this.isSolid(sp.x, sp.y)) sp.life = 0;
      else if (dhypot(sp.x - p.x, sp.y - p.y) < 0.45) {
        this.hurtPlayer(sp.dmg, sp.x, sp.y);
        sp.life = 0;
      }
    }
    s.spits = s.spits.filter((q) => q.life > 0);
  }

  private flowDir(e: Enemy, dx: number, dy: number, d: number): [number, number] {
    const s = this.s;
    if (d < 1.5) return [dx / d, dy / d];
    const { W, H } = s;
    const tx = Math.floor(e.x);
    const ty = Math.floor(e.y);
    const cur = this.flow[ty * W + tx];
    let best = cur < 0 ? 9999 : cur;
    let bx = 0;
    let by = 0;
    for (let oy = -1; oy <= 1; oy++)
      for (let ox = -1; ox <= 1; ox++) {
        if (!ox && !oy) continue;
        const nx = tx + ox;
        const ny = ty + oy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const v = this.flow[ny * W + nx];
        if (v < 0) continue;
        // 斜めは角が通れる時だけ
        if (ox && oy && (this.flow[ty * W + nx] < 0 || this.flow[ny * W + tx] < 0)) continue;
        const score = v + (ox && oy ? 0.4 : 0);
        if (score < best) {
          best = score;
          bx = nx + 0.5 - e.x;
          by = ny + 0.5 - e.y;
        }
      }
    if (!bx && !by) return [dx / d, dy / d];
    const l = dhypot(bx, by) || 1;
    return [bx / l, by / l];
  }

  /** 予兆の後の攻撃 */
  private release(e: Enemy, dmgMul: number): void {
    const s = this.s;
    const p = s.player;
    const st = KIND[e.kind];
    if (e.kind === 'spitter') {
      const dx = e.tx - e.x;
      const dy = e.ty - e.y;
      const l = dhypot(dx, dy) || 1;
      s.spits.push({ id: this.nextId++, x: e.x, y: e.y, dx: (dx / l) * 0.5, dy: (dy / l) * 0.5, life: 22, dmg: st.dmg * dmgMul });
      s.events.push({ k: 'spitShot', x: e.x, y: e.y });
    } else if (e.kind === 'brute') {
      if (dhypot(p.x - e.x, p.y - e.y) < st.r + 0.75) this.hurtPlayer(st.dmg * dmgMul, e.x, e.y);
    } else if (e.kind === 'boss') {
      s.events.push({ k: 'slam', x: e.tx, y: e.ty, r: 2.2 });
      if (dhypot(p.x - e.tx, p.y - e.ty) < 2.2) this.hurtPlayer(st.dmg * dmgMul, e.tx, e.ty);
      // 叩きつけた所へ寄る
      const dx = e.tx - e.x;
      const dy = e.ty - e.y;
      const l = dhypot(dx, dy);
      if (l > 0.1) this.moveBody(e, (dx / l) * Math.min(1.2, l), (dy / l) * Math.min(1.2, l), 0.7);
    }
  }

  private hurtPlayer(v: number, x: number, y: number): void {
    const p = this.s.player;
    if (p.iframes > 0) return;
    p.hp -= v;
    p.iframes = 2;
    this.s.metrics.dmgTaken += v;
    this.s.events.push({ k: 'hurt', v: Math.round(v), x, y });
  }

  // ───────────── 弾・爆ぜ・雷 ─────────────

  private bulletStep(): void {
    const s = this.s;
    const live: typeof s.bullets = [];
    for (const b of s.bullets) {
      let alive = true;
      for (let sub = 0; sub < 3 && alive; sub++) {
        b.x += b.dx / 3;
        b.y += b.dy / 3;
        if (this.isSolid(b.x, b.y) && this.s.tiles[Math.floor(b.y) * s.W + Math.floor(b.x)] !== 0) {
          alive = false;
          break;
        }
        for (const e of s.enemies) {
          if (e.hp <= 0 || e.spawnT > 0 || b.hit.includes(e.id)) continue;
          const r = KIND[e.kind].r + 0.12;
          if (Math.abs(e.x - b.x) > r || Math.abs(e.y - b.y) > r) continue;
          if ((e.x - b.x) ** 2 + (e.y - b.y) ** 2 > r * r) continue;
          b.hit.push(e.id);
          this.damage(e, b.dmg, 'gun');
          this.onHit(e, b.dmg);
          if (b.pierce > 0) b.pierce--;
          else {
            alive = false;
            break;
          }
        }
      }
      b.life--;
      if (alive && b.life > 0) live.push(b);
    }
    s.bullets = live;
    this.reap();
  }

  private onHit(e: Enemy, dmg: number): void {
    const s = this.s;
    const fang = this.eff('fang');
    if (fang) s.player.hp = Math.min(s.player.maxHp, s.player.hp + 0.8 * fang);
    const bell = TUNE.bellKill ? 0 : this.eff('bell');
    if (bell && this.rng() < 1 - dpow(0.88, bell)) {
      const pts = [e.x, e.y];
      let from = e;
      const done = new Set<number>([e.id]);
      for (let k = 0; k < 3; k++) {
        let best: Enemy | null = null;
        let bd = 4;
        for (const o of s.enemies) {
          if (o.hp <= 0 || done.has(o.id) || o.spawnT > 0) continue;
          const d = dhypot(o.x - from.x, o.y - from.y);
          if (d < bd) {
            bd = d;
            best = o;
          }
        }
        if (!best) break;
        done.add(best.id);
        pts.push(best.x, best.y);
        this.damage(best, dmg * 0.7, 'bolt');
        from = best;
      }
      if (pts.length > 2) s.events.push({ k: 'bolt', pts });
    }
  }

  private damage(e: Enemy, v: number, src: DmgSrc): void {
    if (e.hp <= 0) return;
    const real = Math.min(e.hp, v);
    e.hp -= v;
    this.s.metrics.dmgBy[src] += real;
    this.s.events.push({ k: 'hit', x: e.x, y: e.y, v: Math.round(v), src, id: e.id });
    if (e.hp <= 0) (e as Enemy & { by?: DmgSrc }).by = src;
  }

  /** 倒れた敵を片付ける（お金・火薬の実） */
  private reap(chain = 0): void {
    const s = this.s;
    const dead = s.enemies.filter((e) => e.hp <= 0);
    if (!dead.length) return;
    s.enemies = s.enemies.filter((e) => e.hp > 0);
    const powder = this.eff('powder');
    for (const e of dead) {
      const src = (e as Enemy & { by?: DmgSrc }).by ?? 'gun';
      const gold = Math.max(1, Math.round(KIND[e.kind].gold * (1 + (s.coef - 1) * TUNE.goldK)));
      if (src !== 'clear') {
        s.player.gold += gold;
        s.metrics.goldEarned += gold;
      }
      s.metrics.kills++;
      s.metrics.killsBy[src]++;
      this.tickKills++;
      s.events.push({ k: 'kill', x: e.x, y: e.y, kind: e.kind, src, gold: src === 'clear' ? 0 : gold });
      if (e.kind === 'boss' && e.id === s.tele.bossId) s.tele.bossDead = true;
      if (src === 'clear') continue;
      if (e.kind === 'boss' && e.id === s.tele.bossId && s.tele.charge < 1) s.metrics.bossEarly++;
      // 輪の中で倒すと溜めが進む
      const t = s.tele;
      if (t.state === 'charging' && TUNE.ringKill > 0 && dhypot(e.x - t.x, e.y - t.y) <= TUNE.teleR) {
        t.charge = Math.min(1, t.charge + TUNE.ringKill / t.sec);
        s.metrics.ringKills++;
      }
      const whet = 1 + 0.2 * this.eff('whet');
      if (powder) {
        const big = e.kind === 'boss' ? 2 : e.kind === 'brute' ? 1.4 : 1;
        const sq = TUNE.powderSqrt ? Math.sqrt(powder) : 0;
        const r = TUNE.powderSqrt ? TUNE.blastR0 + TUNE.blastRSq * sq : TUNE.blastR0 + TUNE.blastR * powder;
        const d = (TUNE.powderSqrt ? TUNE.blastSq * sq : TUNE.blastD * powder) * whet * this.procMul();
        this.blastQ.push({ x: e.x, y: e.y, r: r * big, d, chain: chain + 1 });
      }
      const bell = TUNE.bellKill ? this.eff('bell') : 0;
      if (bell && this.rng() < 1 - dpow(1 - TUNE.bellP, bell)) {
        this.boltQ.push({ x: e.x, y: e.y, n: 3 + Math.floor(bell / 2), d: TUNE.boltD * (1 + 0.3 * (bell - 1)) * whet * this.procMul(), id: e.id });
      }
    }
  }

  private blastStep(): void {
    const s = this.s;
    let n = 0;
    let chainKills = 0;
    while (this.blastQ.length && n < TUNE.blastPerTick) {
      const b = this.blastQ.shift()!;
      n++;
      s.events.push({ k: 'blast', x: b.x, y: b.y, r: b.r });
      for (const e of s.enemies) {
        if (e.hp <= 0 || e.spawnT > 0) continue;
        if ((e.x - b.x) ** 2 + (e.y - b.y) ** 2 > (b.r + KIND[e.kind].r) ** 2) continue;
        this.damage(e, b.d, 'blast');
        if (e.hp <= 0) chainKills++;
      }
      this.reap(b.chain);
    }
    s.metrics.bestChain = Math.max(s.metrics.bestChain, chainKills);
  }

  /** 倒すと雷: 近い敵へ順に跳ぶ（1 tick に blastPerTick まで、残りは次の tick） */
  private boltStep(): void {
    const s = this.s;
    let n = 0;
    while (this.boltQ.length && n < TUNE.blastPerTick) {
      const b = this.boltQ.shift()!;
      n++;
      const pts = [b.x, b.y];
      let fx = b.x;
      let fy = b.y;
      const done = new Set<number>([b.id]);
      for (let k = 0; k < b.n; k++) {
        let best: Enemy | null = null;
        let bd = 4.5;
        for (const o of s.enemies) {
          if (o.hp <= 0 || done.has(o.id) || o.spawnT > 0) continue;
          const d = Math.abs(o.x - fx) + Math.abs(o.y - fy);
          if (d < bd) {
            bd = d;
            best = o;
          }
        }
        if (!best) break;
        done.add(best.id);
        pts.push(best.x, best.y);
        this.damage(best, b.d, 'bolt');
        fx = best.x;
        fy = best.y;
      }
      if (pts.length > 2) s.events.push({ k: 'bolt', pts });
      this.reap();
    }
  }

  /** 輪の脈: 溜めている間、輪の中の敵（ぬし以外）へ最大 HP の割合 */
  private pulse(): void {
    const s = this.s;
    const t = s.tele;
    const pct = TUNE.pulsePct * Math.max(0, 1 - TUNE.pulseTierK * t.rise);
    if (pct <= 0) return;
    s.events.push({ k: 'pulse', x: t.x, y: t.y, r: TUNE.teleR });
    for (const e of s.enemies) {
      if (e.hp <= 0 || e.spawnT > 0 || e.kind === 'boss') continue;
      if ((e.x - t.x) ** 2 + (e.y - t.y) ** 2 > TUNE.teleR * TUNE.teleR) continue;
      this.damage(e, e.maxHp * pct, 'ring');
    }
    this.reap();
  }

  // ───────────── 転送の環 ─────────────

  private teleStep(): void {
    const s = this.s;
    const t = s.tele;
    if (t.state !== 'charging') return;
    const p = s.player;
    const was = t.charge;
    const fast = t.bossDead ? TUNE.bossFast : 1;
    if (dhypot(p.x - t.x, p.y - t.y) <= TUNE.teleR) t.charge = Math.min(1, t.charge + fast / (t.sec * 10));
    if (TUNE.pulsePct > 0 && ++this.pulseT >= TUNE.pulseSec * 10) {
      this.pulseT = 0;
      this.pulse();
    }
    if (was < 1 && t.charge >= 1) s.events.push({ k: 'charged' });
    if (t.charge >= 1 && t.bossDead) this.clearStage();
  }

  private clearStage(): void {
    const s = this.s;
    s.tele.state = 'done';
    // 島に残った敵は溶ける（お金は出ない）
    const melt = s.enemies.length;
    const m0 = s.metrics;
    m0.chargeTook.push(Math.round((s.stageT / 10 - (m0.teleSec[m0.teleSec.length - 1] ?? 0)) * 10) / 10);
    m0.bossTotal++;
    const k0 = this.stageKills0;
    m0.stageCards.push({
      stage: s.stage + 1,
      chests: s.chests.filter((c) => c.opened).length,
      teleSec: m0.teleSec[m0.teleSec.length - 1] ?? 0,
      teleCoef: m0.teleCoef[m0.teleCoef.length - 1] ?? s.coef,
      chargeSec: m0.chargeTook[m0.chargeTook.length - 1],
      kills: m0.kills - k0.kills,
      gun: m0.killsBy.gun - k0.gun,
      blast: m0.killsBy.blast - k0.blast,
      bolt: m0.killsBy.bolt - k0.bolt,
      ring: m0.killsBy.ring - k0.ring,
      ringKills: m0.ringKills - k0.ringKills,
      melt,
      coef: Math.round(s.coef * 100) / 100,
    });
    for (const e of s.enemies) {
      e.hp = 0;
      (e as Enemy & { by?: DmgSrc }).by = 'clear';
    }
    this.reap();
    this.blastQ = [];
    this.boltQ = [];
    s.spits = [];
    s.bullets = [];
    s.metrics.stagesCleared++;
    const p = s.player;
    p.hp += (p.maxHp - p.hp) * TUNE.clearHeal;
    // 段が上がる前に起動していたら、残りのお金の一部を次の島へ
    this.carryGold = TUNE.carry > 0 && s.tele.rise === 0 && s.stage + 1 < TUNE.stages ? Math.floor(p.gold * TUNE.carry) : 0;
    s.metrics.carried += this.carryGold;
    m0.stageCards[m0.stageCards.length - 1].carry = this.carryGold;
    s.events.push({ k: 'clear', stage: s.stage + 1, melt });
    if (s.stage + 1 >= TUNE.stages) {
      this.end(true);
      return;
    }
    s.pause = 25;
  }

  private nextStage(): void {
    const s = this.s;
    s.stage++;
    s.stageT = 0;
    s.enemies = [];
    s.credits = 0;
    // お金は島に置いていく（v0.3.0: 段が上がる前に起動していたら carryGold だけ持ち越す）
    s.player.gold = this.carryGold;
    this.carryGold = 0;
    const m = s.metrics;
    this.stageKills0 = { kills: m.kills, gun: m.killsBy.gun, blast: m.killsBy.blast, bolt: m.killsBy.bolt, ring: m.killsBy.ring, ringKills: m.ringKills };
    this.buildStage();
    this.updateCoef();
    s.stageCoef = s.coef;
  }
}
