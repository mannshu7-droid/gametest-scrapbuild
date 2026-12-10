/**
 * 052-combat-meltfield のロジック（純TS、描画なし、10tps、決定論）。
 * 広い野原で10分を生き延びる。操作は歩くだけ、攻撃は自動、判断はレベルアップの3択だけ。
 * 武器 Lv5 ＋ 組の受け身を持って強敵の宝箱を取ると進化する（1対1の組み合わせ）。
 */
import { mulberry32, type Rng } from './rng';
import {
  PASSIVE_IDS,
  WEAPON_IDS,
  type Action,
  type Choice,
  type Enemy,
  type EnemyKind,
  type GameState,
  type Metrics,
  type PassiveId,
  type WeaponId,
} from './types';

export const VERSION = '0.3.1';
export const TPS = 10;

/** 調整できる値（--tune k=v、?tune=k=v） */
export const TUNE = {
  runSec: 600,
  playerSpeed: 0.4,
  playerHp: 100,
  iframes: 5,
  pickup: 2.4,
  xpBase: 5,
  xpStep: 10,
  /** 1分ごとの敵の HP の伸び */
  hpPerMin: 0.2,
  /** 8分目から（大鬼の輪・大波）の敵の HP の倍率。進化が要る時間（1 で v0.2.0） */
  lateHp: 2.4,
  /** 8分目から＝分の番号（0 始まり）がこれ以上 */
  lateFrom: 7,
  /** 進化した武器の威力の倍率（v0.2.0 は 1） */
  evoMul: 1.5,
  /** 9分の大波の宝の主の数（v0.2.0 は 2） */
  lastElites: 2,
  /** 1分ごとの敵の速さの伸び */
  spdPerMin: 0.025,
  /** 湧く最低数の倍率 */
  spawnMul: 1,
  /** 進化あり（0 で対照） */
  evo: 1,
  /** 同時の敵の上限 */
  enemyCap: 300,
  /** 最初の群れ（開始15秒に片側から固まって来る）の数 */
  firstPack: 14,
  /** 見送りの回復 */
  skipHeal: 15,
  /** 極（Lv5 の後に何度でも取れる伸び）あり（0 で v0.1.0 と同じ） */
  limit: 1,
  /** 極1段の威力の伸び（進化していない武器）。0 なら極は進化した武器だけ。v0.2.0 は 0.1 */
  limitDmg: 0,
  /** 極1段の威力の伸び（進化した武器）。v0.2.0 は 0.1 */
  limitEvoDmg: 0.15,
  /** 極は「持っている物を上げる」選択肢が3つ未満の時だけ出す（0 で v0.2.0＝いつでも） */
  limitGate: 1,
  /** 回る札が休みに入る時に内側の敵を弾き出す（0 で無し） */
  orbitPush: 1,
  /** 火の溜まりが焼く間隔（tick）。v0.1.0 は 4 */
  poolIv: 5,
  /** 火の溜まりが重なると重ねて焼く（1 で v0.1.0 と同じ） */
  poolStack: 1,
  /** 火の溜まりの威力の倍率（調整用） */
  potMul: 1,
  /** 囲まれた時に1つ目の壺を足元へ（0 で無し） */
  potFeet: 1,
  /** 写しの鏡で壺が増える（0 で増えない） */
  potExtra: 0,
  /** 撃破の手柄を一番削った武器に（0 で最後の一撃＝v0.1.0） */
  credit: 1,
  /** 火の溜まりの上の敵の足の倍率（1 で鈍らない＝v0.1.0） */
  potSlow: 0.5,
  /** ナイフで倒した敵の経験の石は手元へ転がってくる（0 で無し） */
  knifeGem: 1,
};

export interface EnemyDef {
  name: string;
  hp: number;
  spd: number;
  dmg: number;
  xp: number;
  r: number;
  /** ノックバックの効き（0〜1） */
  kb: number;
}
export const ENEMIES: Record<EnemyKind, EnemyDef> = {
  bat: { name: 'コウモリ', hp: 5, spd: 0.26, dmg: 2, xp: 1, r: 0.3, kb: 1 },
  zombie: { name: '屍', hp: 16, spd: 0.13, dmg: 3, xp: 1, r: 0.38, kb: 1 },
  skel: { name: '骨', hp: 12, spd: 0.2, dmg: 3, xp: 2, r: 0.35, kb: 1 },
  ghoul: { name: '食屍鬼', hp: 20, spd: 0.29, dmg: 4, xp: 2, r: 0.36, kb: 0.8 },
  brute: { name: '大鬼', hp: 80, spd: 0.15, dmg: 8, xp: 6, r: 0.55, kb: 0.3 },
  elite: { name: '宝の主', hp: 420, spd: 0.22, dmg: 12, xp: 30, r: 0.7, kb: 0.1 },
};

/** 分ごとのウェーブ表（Vampire_Survivors §3.6 の形: 敵種・最低数・湧き間隔）。最後の1分が大波 */
export interface Wave {
  name: string;
  kinds: EnemyKind[];
  min: number;
  /** 湧き判定の間隔（tick） */
  iv: number;
}
export const WAVES: Wave[] = [
  { name: 'コウモリの群れ', kinds: ['bat'], min: 12, iv: 10 },
  { name: '屍が起きる', kinds: ['bat', 'zombie'], min: 24, iv: 10 },
  { name: '骨の行進', kinds: ['bat', 'skel'], min: 40, iv: 6 },
  { name: '宝の主（1）', kinds: ['skel', 'zombie'], min: 50, iv: 5 },
  { name: '屍の輪', kinds: ['zombie', 'ghoul'], min: 60, iv: 5 },
  { name: '宝の主（2）・大鬼', kinds: ['ghoul', 'skel', 'brute'], min: 70, iv: 4 },
  { name: 'コウモリの川', kinds: ['bat', 'ghoul', 'brute'], min: 90, iv: 3 },
  { name: '宝の主（3）', kinds: ['skel', 'brute', 'ghoul'], min: 110, iv: 3 },
  { name: '大鬼の輪', kinds: ['ghoul', 'brute', 'zombie'], min: 130, iv: 2 },
  { name: '大波（夜明けまで）', kinds: ['ghoul', 'brute', 'skel', 'bat'], min: 170, iv: 1 },
];

/** 時刻つきの出来事（秒）。pack＝片側から固まって来る、swarm＝横切る群れ、ring＝囲む輪、elite＝宝の主 */
export interface TimedEvent {
  sec: number;
  type: 'pack' | 'swarm' | 'ring' | 'elite';
  kind: EnemyKind;
  n: number;
  text: string;
}
export const EVENTS: TimedEvent[] = [
  { sec: 15, type: 'pack', kind: 'bat', n: -1, text: '最初の群れ!' },
  { sec: 130, type: 'swarm', kind: 'bat', n: 30, text: 'コウモリが横切る!' },
  { sec: 180, type: 'elite', kind: 'elite', n: 1, text: '宝の主が来た（宝箱）' },
  { sec: 240, type: 'ring', kind: 'zombie', n: 36, text: '屍の輪に囲まれた!' },
  { sec: 300, type: 'elite', kind: 'elite', n: 1, text: '宝の主が来た（宝箱）' },
  { sec: 360, type: 'swarm', kind: 'bat', n: 50, text: 'コウモリの川!' },
  { sec: 420, type: 'elite', kind: 'elite', n: 1, text: '宝の主が来た（宝箱）' },
  { sec: 480, type: 'ring', kind: 'brute', n: 24, text: '大鬼の輪!' },
  { sec: 540, type: 'elite', kind: 'elite', n: 2, text: '大波! 宝の主が2体' },
  { sec: 570, type: 'ring', kind: 'ghoul', n: 48, text: '最後の輪!' },
];

// ───────────── 武器と受け身 ─────────────

export interface WeaponDef {
  name: string;
  evoName: string;
  /** 組の受け身（進化の鍵） */
  pair: PassiveId;
  desc: string;
  evoDesc: string;
  dmg: number[];
  cd: number[];
  amount: number[];
  /** 範囲（鞭の長さ・札の半径・香炉の半径・壺の半径） */
  area: number[];
  pierce: number[];
  evo: { dmg: number; cd: number; amount: number; area: number; pierce: number };
}
export const WEAPONS: Record<WeaponId, WeaponDef> = {
  whip: {
    name: '鞭',
    evoName: '血の鞭',
    pair: 'heart',
    desc: '左右へ横薙ぎ（向いた側から）',
    evoDesc: '両側を大きく薙ぎ、倒すと HP が少し戻る',
    dmg: [16, 21, 27, 34, 44],
    cd: [11, 11, 10, 10, 9],
    amount: [2, 2, 2, 2, 2],
    area: [2.4, 2.6, 2.8, 3.0, 3.3],
    pierce: [0, 0, 0, 0, 0],
    evo: { dmg: 60, cd: 9, amount: 2, area: 3.6, pierce: 0 },
  },
  wand: {
    name: '魔弾の杖',
    evoName: '聖杖',
    pair: 'haste',
    desc: '一番近い敵へ光の弾',
    evoDesc: '止まらない連射',
    dmg: [10, 12, 14, 16, 20],
    cd: [12, 11, 10, 9, 8],
    amount: [1, 1, 2, 2, 3],
    area: [1, 1, 1, 1, 1],
    pierce: [1, 1, 1, 2, 2],
    evo: { dmg: 22, cd: 3, amount: 2, area: 1, pierce: 2 },
  },
  knife: {
    name: '投げナイフ',
    evoName: '千本ナイフ',
    pair: 'amount',
    desc: '歩いた向きへナイフ（貫く。2本目からは後ろへも）',
    evoDesc: '扇に千本、何体も貫く',
    dmg: [10, 12, 14, 16, 19],
    cd: [6, 6, 5, 5, 4],
    amount: [2, 2, 3, 3, 4],
    area: [1, 1, 1, 1, 1],
    pierce: [1, 2, 3, 3, 4],
    evo: { dmg: 14, cd: 2, amount: 4, area: 1, pierce: 5 },
  },
  orbit: {
    name: '回る札',
    evoName: '大輪の札',
    pair: 'area',
    desc: '自分のまわりを札が回る（3秒回って休む）',
    evoDesc: '6枚が休まず大きく回る',
    dmg: [12, 14, 16, 19, 22],
    cd: [20, 18, 16, 14, 12],
    amount: [2, 2, 3, 3, 4],
    area: [2.0, 2.1, 2.2, 2.3, 2.4],
    pierce: [0, 0, 0, 0, 0],
    evo: { dmg: 22, cd: 0, amount: 6, area: 2.7, pierce: 0 },
  },
  aura: {
    name: '香炉',
    evoName: '吸魂の香',
    pair: 'magnet',
    desc: '自分のまわりの敵をじわじわ焼く',
    evoDesc: '広く焼き、倒すと HP が少し戻る',
    dmg: [5, 7, 9, 11, 13],
    cd: [6, 6, 6, 6, 6],
    amount: [1, 1, 1, 1, 1],
    area: [1.5, 1.7, 1.9, 2.1, 2.3],
    pierce: [0, 0, 0, 0, 0],
    evo: { dmg: 14, cd: 5, amount: 1, area: 3.1, pierce: 0 },
  },
  pot: {
    name: '火の壺',
    evoName: '業火の壺',
    pair: 'might',
    desc: '敵の群れへ壺を投げ、火の溜まりを残す',
    evoDesc: '4つの大きな業火',
    dmg: [5, 6, 7, 9, 10],
    cd: [30, 28, 26, 24, 22],
    amount: [1, 1, 2, 2, 3],
    area: [1.0, 1.1, 1.2, 1.3, 1.5],
    pierce: [0, 0, 0, 0, 0],
    evo: { dmg: 12, cd: 28, amount: 3, area: 2.0, pierce: 0 },
  },
};

export interface PassiveDef {
  name: string;
  desc: string;
  max: number;
}
export const PASSIVES: Record<PassiveId, PassiveDef> = {
  might: { name: '力の指輪', desc: '与えるダメージ +10%', max: 5 },
  area: { name: '広がりの灯', desc: '範囲 +10%', max: 5 },
  haste: { name: '速射の書', desc: '待ち時間 −8%', max: 5 },
  amount: { name: '写しの鏡', desc: '弾・札・壺の数 +1', max: 2 },
  magnet: { name: '磁石', desc: '拾う範囲 +35%', max: 5 },
  heart: { name: '心臓', desc: '最大HP +20・回復 +0.2/秒', max: 5 },
};

/** 武器の組の受け身 → 武器 */
export function pairOf(p: PassiveId): WeaponId {
  return WEAPON_IDS.find((w) => WEAPONS[w].pair === p)!;
}

/** v0.1.0 の武器の表（--preset 052v1 で戻す） */
const V1_TABLES: Partial<Record<WeaponId, Partial<WeaponDef>>> = {
  whip: { dmg: [14, 18, 24, 30, 38], cd: [12, 12, 11, 11, 10], amount: [1, 2, 2, 2, 2], area: [2.4, 2.4, 2.7, 2.7, 3.0], evo: { dmg: 60, cd: 9, amount: 2, area: 3.6, pierce: 0 } },
  knife: { dmg: [9, 10, 12, 14, 16], pierce: [1, 2, 2, 3, 3] },
  orbit: { dmg: [10, 12, 14, 17, 20], cd: [24, 22, 20, 18, 16] },
  aura: { dmg: [5, 7, 9, 11, 13] },
  pot: { dmg: [5, 6, 7, 8, 10], evo: { dmg: 16, cd: 28, amount: 4, area: 2.0, pierce: 0 } },
};

export function applyPreset(p: string | null | undefined): void {
  if (p === '052v2' || p === '052v1') {
    // v0.2.0: 極はどの武器にも +10%/段でいつでも出る・終盤の硬さ無し・進化の倍率無し
    TUNE.limitDmg = 0.1;
    TUNE.limitEvoDmg = 0.1;
    TUNE.limitGate = 0;
    TUNE.lateHp = 1;
    TUNE.evoMul = 1;
    TUNE.lastElites = 2;
  }
  if (p === '052v1') {
    for (const [w, t] of Object.entries(V1_TABLES)) Object.assign(WEAPONS[w as WeaponId], JSON.parse(JSON.stringify(t)));
    TUNE.limit = 0;
    TUNE.orbitPush = 0;
    TUNE.poolIv = 4;
    TUNE.poolStack = 1;
    TUNE.potFeet = 0;
    TUNE.potExtra = 1;
    TUNE.credit = 0;
    TUNE.potSlow = 1;
    TUNE.knifeGem = 0;
  }
}

const zeroBy = (): Record<WeaponId, number> => ({ whip: 0, wand: 0, knife: 0, orbit: 0, aura: 0, pot: 0 });
const MAX_W = 4;
const MAX_P = 4;
const MELT_WIN = 30; // 3秒

// ───────────── ゲーム ─────────────

export class Game {
  readonly seed: number;
  private rng: Rng;
  private s: GameState;
  private nextId = 1;
  /** 3秒の撃破の窓（tick ごとの撃破数） */
  private meltRing: number[] = [];
  private grid = new Map<number, number[]>();
  private recordKills: Record<WeaponId, number> = zeroBy();

  constructor(seed: number) {
    this.seed = seed;
    this.rng = mulberry32(seed * 2654435761 + 17);
    const m: Metrics = {
      kills: 0,
      killsBy: zeroBy(),
      dmgBy: zeroBy(),
      level: 1,
      survivedSec: 0,
      won: false,
      evolutions: [],
      maxCombo: 0,
      firstMeltSec: -1,
      maxMelt3s: 0,
      killsPerMin: new Array(Math.ceil(TUNE.runSec / 60)).fill(0),
      dmgPerMin: new Array(Math.ceil(TUNE.runSec / 60)).fill(0),
      minHp: TUNE.playerHp,
      chests: 0,
      picks: [],
      hurtTaken: 0,
      powerLv: 0,
    };
    this.s = {
      version: VERSION,
      seed,
      tick: 0,
      runTicks: TUNE.runSec * TPS,
      minute: 0,
      over: false,
      won: false,
      player: { x: 0, y: 0, face: 1, dirX: 1, dirY: 0, hp: TUNE.playerHp, maxHp: TUNE.playerHp, iframe: 0, pickup: TUNE.pickup },
      level: 1,
      xp: 0,
      xpNext: TUNE.xpBase,
      weapons: [],
      passives: [],
      enemies: [],
      gems: [],
      chests: [],
      shots: [],
      pools: [],
      orbitAngle: 0,
      choices: null,
      recommend: 0,
      pendingLevels: 0,
      waveName: WAVES[0].name,
      nextEliteSec: EVENTS.find((e) => e.type === 'elite')?.sec ?? -1,
      events: [],
      metrics: m,
    };
    // 最初の武器を選ぶ（企画の宣言）
    this.s.choices = WEAPON_IDS.map((w) => this.weaponChoice(w, 1));
    this.s.recommend = 0;
  }

  get over(): boolean {
    return this.s.over;
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.s));
  }

  /** 描画用（コピーしない。書き換え禁止） */
  peek(): GameState {
    return this.s;
  }

  // ───────────── 1 tick ─────────────

  step(a: Action): void {
    const s = this.s;
    s.events = [];
    if (s.over) return;
    if (s.choices) {
      if (a.type === 'pick') this.pick(a.index);
      return;
    }
    const p = s.player;
    // 歩く
    if (a.type === 'move' && (a.dx || a.dy)) {
      const k = a.dx && a.dy ? Math.SQRT1_2 : 1;
      p.x += a.dx * TUNE.playerSpeed * k;
      p.y += a.dy * TUNE.playerSpeed * k;
      if (a.dx) p.face = a.dx;
      p.dirX = a.dx * k;
      p.dirY = a.dy * k;
    }
    else {
      // 立ち止まると一番近い敵の方を向く（鞭・ナイフの向き。タッチで指を離した時も同じ）
      let best: Enemy | null = null;
      let bd = 36;
      for (const e of s.enemies) {
        const d = (e.x - p.x) ** 2 + (e.y - p.y) ** 2;
        if (d < bd) {
          bd = d;
          best = e;
        }
      }
      if (best) {
        const d = Math.sqrt(bd) || 1;
        p.dirX = (best.x - p.x) / d;
        p.dirY = (best.y - p.y) / d;
        if (Math.abs(best.x - p.x) > 0.05) p.face = best.x > p.x ? 1 : -1;
      }
    }
    if (p.iframe > 0) p.iframe--;
    const heartLv = this.pLv('heart');
    if (heartLv > 0) p.hp = Math.min(p.maxHp, p.hp + 0.02 * heartLv);

    this.spawn();
    this.buildGrid();
    this.moveEnemies();
    this.buildGrid();
    this.fire();
    this.updateShots();
    this.updatePools();
    this.contact();
    const killsThisTick = this.reap();
    this.collect();

    // 撃破の窓（3秒で何体）
    this.meltRing.push(killsThisTick);
    if (this.meltRing.length > MELT_WIN) this.meltRing.shift();
    const melt = this.meltRing.reduce((x, y) => x + y, 0);
    const m = s.metrics;
    if (melt > m.maxMelt3s) m.maxMelt3s = melt;
    if (m.firstMeltSec < 0 && melt >= 20) m.firstMeltSec = Math.round(s.tick / TPS);
    if (killsThisTick > m.maxCombo) m.maxCombo = killsThisTick;
    if (killsThisTick >= 5) s.events.push({ type: 'combo', n: killsThisTick, x: p.x, y: p.y - 1.4 });

    s.tick++;
    m.survivedSec = Math.floor(s.tick / TPS);
    const minute = Math.min(WAVES.length - 1, Math.floor(s.tick / (60 * TPS)));
    if (s.tick % (60 * TPS) === 0) {
      // 1分の戦績（どの武器が何体）
      const parts = WEAPON_IDS.filter((w) => this.recordKills[w] > 0)
        .sort((x, y) => this.recordKills[y] - this.recordKills[x])
        .map((w) => `${this.wName(w)} ${this.recordKills[w]}`);
      if (parts.length) s.events.push({ type: 'record', text: `${s.tick / (60 * TPS)}分目の戦績: ${parts.join('・')}` });
      this.recordKills = zeroBy();
    }
    if (minute !== s.minute) {
      s.minute = minute;
      s.waveName = WAVES[minute].name;
      const late = minute === TUNE.lateFrom && TUNE.lateHp > 1 ? `・敵が硬くなる（進化した武器で）` : '';
      s.events.push({ type: 'minute', n: minute, text: `${minute}:00 ${WAVES[minute].name}${late}` });
    }
    if (s.tick >= s.runTicks) {
      s.over = true;
      s.won = true;
      m.won = true;
      s.events.push({ type: 'win', text: '夜明け! 生き残った' });
    }
    if (s.pendingLevels > 0 && !s.choices) this.offerLevel();
  }

  private wName(w: WeaponId): string {
    const wp = this.s.weapons.find((x) => x.id === w);
    return wp?.evo ? WEAPONS[w].evoName : WEAPONS[w].name;
  }

  private pLv(id: PassiveId): number {
    return this.s.passives.find((p) => p.id === id)?.lv ?? 0;
  }
  private might(): number {
    return 1 + 0.1 * this.pLv('might');
  }
  private areaMul(): number {
    return 1 + 0.1 * this.pLv('area');
  }
  private hasteMul(): number {
    return 1 - 0.08 * this.pLv('haste');
  }
  private extra(): number {
    return this.pLv('amount');
  }

  // ───────────── 湧き ─────────────

  private spawnAt(kind: EnemyKind, x: number, y: number, vx = 0, vy = 0, life = -1): void {
    const s = this.s;
    if (s.enemies.length >= TUNE.enemyCap && kind !== 'elite') return;
    const d = ENEMIES[kind];
    const hp = Math.round(d.hp * (1 + TUNE.hpPerMin * s.minute) * (s.minute >= TUNE.lateFrom && kind !== 'elite' ? TUNE.lateHp : 1));
    s.enemies.push({ id: this.nextId++, kind, x, y, hp, maxHp: hp, vx, vy, life, stun: 0, lastHit: null, orbitWait: 0 });
  }

  private ringPoint(r: number): { x: number; y: number } {
    const a = this.rng() * Math.PI * 2;
    const p = this.s.player;
    return { x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r };
  }

  private spawn(): void {
    const s = this.s;
    const w = WAVES[s.minute];
    const sec = s.tick / TPS;
    // 時刻つきの出来事
    for (const ev of EVENTS) {
      if (Math.round(ev.sec * TPS) !== s.tick) continue;
      const p = s.player;
      if (ev.type === 'pack') {
        // 片側から固まって来る（051 の「1波は固まって来る」）
        const a = this.rng() * Math.PI * 2;
        const n = ev.n < 0 ? TUNE.firstPack : ev.n;
        for (let i = 0; i < n; i++) {
          const r = 11 + this.rng() * 1.5;
          const aa = a + (this.rng() - 0.5) * 0.5;
          this.spawnAt(ev.kind, p.x + Math.cos(aa) * r, p.y + Math.sin(aa) * r);
        }
      } else if (ev.type === 'swarm') {
        // 横切る群れ: 片側の列から反対へまっすぐ
        const a = this.rng() * Math.PI * 2;
        const dx = Math.cos(a);
        const dy = Math.sin(a);
        const spd = ENEMIES[ev.kind].spd * 1.3;
        for (let i = 0; i < ev.n; i++) {
          const off = (i / ev.n - 0.5) * 10 + (this.rng() - 0.5) * 0.6;
          const back = 13 + this.rng() * 3;
          this.spawnAt(ev.kind, p.x - dx * back - dy * off, p.y - dy * back + dx * off, dx * spd, dy * spd, 140);
        }
      } else if (ev.type === 'ring') {
        for (let i = 0; i < ev.n; i++) {
          const a = (i / ev.n) * Math.PI * 2;
          this.spawnAt(ev.kind, p.x + Math.cos(a) * 8, p.y + Math.sin(a) * 8);
        }
      } else if (ev.type === 'elite') {
        const n = ev.sec === 540 ? TUNE.lastElites : ev.n;
        for (let i = 0; i < n; i++) {
          const q = this.ringPoint(11);
          this.spawnAt('elite', q.x, q.y);
        }
      }
      s.events.push({ type: 'event', text: ev.sec === 540 ? `大波! 宝の主が${TUNE.lastElites}体` : ev.text, kind: ev.kind });
      const next = EVENTS.find((e) => e.type === 'elite' && e.sec > sec);
      s.nextEliteSec = next ? next.sec : -1;
    }
    // 分ごとのウェーブ: 最低数を割れば一気に補充、それ以上なら各種1体
    if (s.tick % w.iv !== 0) return;
    const minN = Math.round(w.min * TUNE.spawnMul);
    const normal = s.enemies.filter((e) => e.life < 0).length;
    if (normal < minN) {
      const need = Math.min(minN - normal, 40);
      for (let i = 0; i < need; i++) {
        const q = this.ringPoint(12 + this.rng() * 2);
        this.spawnAt(w.kinds[i % w.kinds.length], q.x, q.y);
      }
    } else {
      for (const k of w.kinds) {
        const q = this.ringPoint(12 + this.rng() * 2);
        this.spawnAt(k, q.x, q.y);
      }
    }
  }

  // ───────────── 空間の格子（当たり判定の下ごしらえ） ─────────────

  private key(cx: number, cy: number): number {
    return (cx + 5000) * 10007 + (cy + 5000);
  }
  private buildGrid(): void {
    this.grid.clear();
    const es = this.s.enemies;
    for (let i = 0; i < es.length; i++) {
      const k = this.key(Math.floor(es[i].x), Math.floor(es[i].y));
      const b = this.grid.get(k);
      if (b) b.push(i);
      else this.grid.set(k, [i]);
    }
  }
  /** 中心 (x,y) 半径 r に入りうる敵の番号 */
  private near(x: number, y: number, r: number): number[] {
    const out: number[] = [];
    const x0 = Math.floor(x - r - 0.8);
    const x1 = Math.floor(x + r + 0.8);
    const y0 = Math.floor(y - r - 0.8);
    const y1 = Math.floor(y + r + 0.8);
    for (let cx = x0; cx <= x1; cx++)
      for (let cy = y0; cy <= y1; cy++) {
        const b = this.grid.get(this.key(cx, cy));
        if (b) for (const i of b) out.push(i);
      }
    return out;
  }

  private moveEnemies(): void {
    const s = this.s;
    const p = s.player;
    const es = s.enemies;
    const spdMul = 1 + TUNE.spdPerMin * s.minute;
    for (const e of es) {
      if (e.stun > 0) {
        e.stun--;
        continue;
      }
      const d = ENEMIES[e.kind];
      if (e.life >= 0) {
        e.x += e.vx;
        e.y += e.vy;
        e.life--;
        continue;
      }
      const dx = p.x - e.x;
      const dy = p.y - e.y;
      const dist = Math.hypot(dx, dy);
      // 遠く離れたら（18マス）、歩いている向きの先へ回り込む（Vampire_Survivors §3.6）
      if (dist > 18 && e.kind !== 'elite') {
        const fx = p.dirX || 1;
        const fy = p.dirY;
        const a = Math.atan2(fy, fx) + (this.rng() - 0.5) * 1.6;
        e.x = p.x + Math.cos(a) * 13;
        e.y = p.y + Math.sin(a) * 13;
        continue;
      }
      if (dist > 0.01) {
        let sp = d.spd * spdMul;
        // 火の溜まりの上では足が鈍る（火の壺だけでも逃げ切れる）
        if (e.burnAt !== undefined && s.tick - e.burnAt <= TUNE.poolIv) sp *= TUNE.potSlow;
        if (e.kind === 'bat') sp *= 0.85 + 0.3 * Math.sin((s.tick + e.id * 7) * 0.4);
        const step = Math.min(sp, dist);
        e.x += (dx / dist) * step;
        e.y += (dy / dist) * step;
      }
    }
    // 押し合い（肉の壁）
    for (let i = 0; i < es.length; i++) {
      const a = es[i];
      const ra = ENEMIES[a.kind].r;
      for (const j of this.near(a.x, a.y, 1.0)) {
        if (j <= i) continue;
        const b = es[j];
        const rb = ENEMIES[b.kind].r;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        const min = (ra + rb) * 0.9;
        if (d2 >= min * min || d2 < 1e-9) continue;
        const d = Math.sqrt(d2);
        const push = (min - d) / 2;
        const ux = dx / d;
        const uy = dy / d;
        const wa = a.kind === 'elite' || a.kind === 'brute' ? 0.3 : 1;
        const wb = b.kind === 'elite' || b.kind === 'brute' ? 0.3 : 1;
        a.x -= ux * push * wa;
        a.y -= uy * push * wa;
        b.x += ux * push * wb;
        b.y += uy * push * wb;
      }
    }
    // 横切る群れが寿命を終えたら消える
    s.enemies = es.filter((e) => e.life !== 0);
  }

  // ───────────── 攻撃 ─────────────

  private hurt(e: Enemy, dmg: number, w: WeaponId, kb = 0, fx = 0, fy = 0): void {
    if (e.hp <= 0) return;
    const real = Math.min(e.hp, dmg);
    e.hp -= dmg;
    e.lastHit = w;
    if (TUNE.credit) {
      const dw = (e.dw ??= [0, 0, 0, 0, 0, 0]);
      dw[WEAPON_IDS.indexOf(w)] += real;
    }
    const m = this.s.metrics;
    m.dmgBy[w] += real;
    const mi = Math.min(m.dmgPerMin.length - 1, this.s.minute);
    m.dmgPerMin[mi] += real;
    if (kb > 0) {
      const k = kb * ENEMIES[e.kind].kb;
      const d = Math.hypot(fx, fy) || 1;
      e.x += (fx / d) * k;
      e.y += (fy / d) * k;
      if (k > 0.05) e.stun = Math.max(e.stun, 2);
    }
    this.s.events.push({ type: 'hit', x: e.x, y: e.y, n: Math.round(dmg), w, id: e.id });
  }

  private stats(id: WeaponId) {
    const w = this.s.weapons.find((x) => x.id === id)!;
    const d = WEAPONS[id];
    const i = w.lv - 1;
    const base = w.evo ? d.evo : { dmg: d.dmg[i], cd: d.cd[i], amount: d.amount[i], area: d.area[i], pierce: d.pierce[i] };
    const ex = w.ex ?? 0;
    return {
      w,
      dmg: base.dmg * this.might() * (1 + this.limitRate(w.evo) * ex) * (w.evo ? TUNE.evoMul : 1),
      cd: Math.max(1, Math.round(base.cd * this.hasteMul())),
      amount: base.amount + (id === 'whip' || id === 'aura' || (id === 'pot' && !TUNE.potExtra) ? 0 : this.extra()),
      area: base.area * this.areaMul() * (1 + 0.03 * ex),
      pierce: base.pierce,
    };
  }

  /** 極1段の威力の伸び（進化した武器ほど伸びる） */
  limitRate(evo: boolean): number {
    return evo ? TUNE.limitEvoDmg : TUNE.limitDmg;
  }

  private nearestEnemies(n: number, maxD: number): Enemy[] {
    const p = this.s.player;
    const cand = this.s.enemies
      .filter((e) => e.hp > 0)
      .map((e) => ({ e, d: (e.x - p.x) ** 2 + (e.y - p.y) ** 2 }))
      .filter((o) => o.d <= maxD * maxD);
    cand.sort((a, b) => a.d - b.d || a.e.id - b.e.id);
    return cand.slice(0, n).map((o) => o.e);
  }

  private fire(): void {
    const s = this.s;
    const p = s.player;
    for (const w of s.weapons) {
      const st = this.stats(w.id);
      // 回る札: 回っている間は当て続ける
      if (w.id === 'orbit') {
        s.orbitAngle += w.evo ? 0.32 : 0.38;
        if (w.evo) w.active = 999;
        if (w.active > 0) {
          if (!w.evo) w.active--;
          for (let k = 0; k < st.amount; k++) {
            const a = s.orbitAngle + (k / st.amount) * Math.PI * 2;
            const ox = p.x + Math.cos(a) * st.area;
            const oy = p.y + Math.sin(a) * st.area;
            for (const i of this.near(ox, oy, 0.6)) {
              const e = s.enemies[i];
              if (e.orbitWait > 0 || e.hp <= 0) continue;
              if ((e.x - ox) ** 2 + (e.y - oy) ** 2 > (0.55 + ENEMIES[e.kind].r) ** 2) continue;
              e.orbitWait = 6;
              this.hurt(e, st.dmg, 'orbit', 0.5, e.x - p.x, e.y - p.y);
            }
          }
          if (w.active > 0) continue;
          w.cd = st.cd;
          if (TUNE.orbitPush) this.orbitPush(st.area, st.dmg);
          continue;
        }
      }
      if (w.cd > 0) {
        w.cd--;
        continue;
      }
      w.cd = st.cd;
      switch (w.id) {
        case 'whip': {
          const len = st.area;
          const h = w.evo ? 1.8 * this.areaMul() : 1.4 * this.areaMul();
          for (let side = 0; side < st.amount; side++) {
            const dir = side === 0 ? p.face : -p.face;
            const cx = p.x + dir * (len / 2 + 0.2);
            for (const i of this.near(cx, p.y, len / 2 + h)) {
              const e = s.enemies[i];
              const r = ENEMIES[e.kind].r;
              if (Math.abs(e.x - cx) <= len / 2 + r && Math.abs(e.y - p.y) <= h / 2 + r) this.hurt(e, st.dmg, 'whip', 0.35, dir, 0);
            }
            s.events.push({ type: 'slash', x: p.x, y: p.y, dir, len, h, evo: w.evo, w: 'whip' });
          }
          break;
        }
        case 'wand': {
          const ts = this.nearestEnemies(st.amount, 9);
          ts.forEach((t, k) => {
            const dx = t.x - p.x;
            const dy = t.y - p.y;
            const d = Math.hypot(dx, dy) || 1;
            const sp = 1.0;
            s.shots.push({ id: this.nextId++, w: 'wand', x: p.x, y: p.y - 0.3, vx: (dx / d) * sp, vy: (dy / d) * sp, life: 14 + k, pierce: st.pierce, dmg: st.dmg, hit: [], evo: w.evo });
          });
          if (ts.length) s.events.push({ type: 'shoot', w: 'wand', x: p.x, y: p.y });
          break;
        }
        case 'knife': {
          const base = Math.atan2(p.dirY, p.dirX || (p.dirY ? 0 : p.face));
          for (let k = 0; k < st.amount; k++) {
            // 偶数本目は前、奇数本目は後ろへ（逃げながらでも追っ手に刺さる）
            const back = k % 2 === 1;
            const nk = back ? Math.floor(k / 2) : k / 2;
            const nSide = back ? Math.floor(st.amount / 2) : Math.ceil(st.amount / 2);
            const off = (nk - (nSide - 1) / 2) * (w.evo ? 0.22 : 0.12);
            const a = base + off + (back ? Math.PI : 0);
            const sp = 1.5;
            s.shots.push({ id: this.nextId++, w: 'knife', x: p.x, y: p.y - 0.2, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 6, pierce: st.pierce, dmg: st.dmg, hit: [], evo: w.evo });
          }
          s.events.push({ type: 'shoot', w: 'knife', x: p.x, y: p.y });
          break;
        }
        case 'orbit': {
          w.active = 30;
          break;
        }
        case 'aura': {
          const r = st.area;
          for (const i of this.near(p.x, p.y, r)) {
            const e = s.enemies[i];
            if ((e.x - p.x) ** 2 + (e.y - p.y) ** 2 <= (r + ENEMIES[e.kind].r * 0.5) ** 2) this.hurt(e, st.dmg, 'aura', 0.2, e.x - p.x, e.y - p.y);
          }
          s.events.push({ type: 'aura', x: p.x, y: p.y, len: r, evo: w.evo, w: 'aura' });
          break;
        }
        case 'pot': {
          // 7マス以内の敵の中から、まわりに一番敵が多い所へ（無ければ自分の前）
          const cand = this.nearestEnemies(40, 7);
          // 囲まれている（1.6マス以内に4体）時は、1つ目を足元に落とす（火の壺だけでも身を守れる）
          let close = 0;
          if (TUNE.potFeet) for (const o of cand) if ((o.x - p.x) ** 2 + (o.y - p.y) ** 2 <= 1.6 * 1.6) close++;
          for (let k = 0; k < st.amount; k++) {
            let tx = p.x + p.face * 2;
            let ty = p.y;
            if (k === 0 && close >= 4) {
              tx = p.x;
              ty = p.y;
            } else if (cand.length) {
              let best = cand[0];
              let bestN = -1;
              for (let t = 0; t < 6; t++) {
                const c = cand[Math.floor(this.rng() * cand.length)];
                const n = this.near(c.x, c.y, 1.2).length;
                if (n > bestN) {
                  bestN = n;
                  best = c;
                }
              }
              tx = best.x;
              ty = best.y;
            }
            s.pools.push({ id: this.nextId++, x: tx, y: ty, r: st.area, life: w.evo ? 40 : 30, dmg: st.dmg * TUNE.potMul, evo: w.evo });
            s.events.push({ type: 'throw', w: 'pot', x: tx, y: ty, len: st.area, evo: w.evo });
          }
          break;
        }
      }
    }
    for (const e of s.enemies) if (e.orbitWait > 0) e.orbitWait--;
  }

  /** 回る札が休みに入る時、札の輪の内側の敵を輪の外へ弾き出す（内側に入られる弱さの手当て） */
  private orbitPush(area: number, dmg: number): void {
    const s = this.s;
    const p = s.player;
    let n = 0;
    for (const i of this.near(p.x, p.y, area)) {
      const e = s.enemies[i];
      if (e.hp <= 0 || e.kind === 'elite') continue;
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d > area) continue;
      const to = area + 0.8;
      const k = ENEMIES[e.kind].kb;
      const ux = d > 0.01 ? dx / d : 1;
      const uy = d > 0.01 ? dy / d : 0;
      e.x += ux * (to - d) * k;
      e.y += uy * (to - d) * k;
      e.stun = Math.max(e.stun, 6);
      this.hurt(e, dmg * 0.5, 'orbit');
      n++;
    }
    s.events.push({ type: 'push', x: p.x, y: p.y, len: area, n });
  }

  private updateShots(): void {
    const s = this.s;
    for (const sh of s.shots) {
      // 2段で動かして素通りを防ぐ
      for (let sub = 0; sub < 2 && sh.pierce >= 0 && sh.life > 0; sub++) {
        sh.x += sh.vx / 2;
        sh.y += sh.vy / 2;
        for (const i of this.near(sh.x, sh.y, 0.5)) {
          const e = s.enemies[i];
          if (e.hp <= 0 || sh.hit.includes(e.id)) continue;
          const r = ENEMIES[e.kind].r + 0.2;
          if ((e.x - sh.x) ** 2 + (e.y - sh.y) ** 2 > r * r) continue;
          sh.hit.push(e.id);
          this.hurt(e, sh.dmg, sh.w, 0.25, sh.vx, sh.vy);
          sh.pierce--;
          if (sh.pierce < 0) break;
        }
      }
      sh.life--;
    }
    s.shots = s.shots.filter((sh) => sh.life > 0 && sh.pierce >= 0);
  }

  private updatePools(): void {
    const s = this.s;
    for (const pl of s.pools) {
      if (pl.life % TUNE.poolIv === 0) {
        for (const i of this.near(pl.x, pl.y, pl.r)) {
          const e = s.enemies[i];
          // 溜まりが重なっても、同じ敵を焼くのは間隔ごとに1回（v0.1.0 は重ねて焼けた＝火の壺の取りすぎの元）
          if (TUNE.poolStack === 0 && e.burnAt !== undefined && s.tick - e.burnAt < TUNE.poolIv) continue;
          if ((e.x - pl.x) ** 2 + (e.y - pl.y) ** 2 <= (pl.r + ENEMIES[e.kind].r * 0.5) ** 2) {
            e.burnAt = s.tick;
            this.hurt(e, pl.dmg, 'pot');
          }
        }
      }
      pl.life--;
    }
    s.pools = s.pools.filter((pl) => pl.life > 0);
  }

  /** 倒れた敵を片付け、宝石・宝箱を落とす。返り値はこの tick の撃破数 */
  private reap(): number {
    const s = this.s;
    const m = s.metrics;
    let n = 0;
    const alive: Enemy[] = [];
    for (const e of s.enemies) {
      if (e.hp > 0) {
        alive.push(e);
        continue;
      }
      n++;
      m.kills++;
      // 手柄: 一番削った武器（v0.1.0 は最後の一撃＝火の溜まりが他の武器の削った敵を焼いて手柄を取っていた）
      let w: WeaponId = e.lastHit ?? 'whip';
      if (TUNE.credit && e.dw) {
        let bi = WEAPON_IDS.indexOf(w);
        e.dw.forEach((v, i) => {
          if (v > e.dw![bi]) bi = i;
        });
        w = WEAPON_IDS[bi];
      }
      m.killsBy[w]++;
      this.recordKills[w]++;
      m.killsPerMin[Math.min(m.killsPerMin.length - 1, s.minute)]++;
      s.events.push({ type: 'kill', x: e.x, y: e.y, kind: e.kind, w });
      // 吸血（進化した鞭・香炉）
      const wp = s.weapons.find((x) => x.id === w);
      if (wp?.evo && (w === 'whip' || w === 'aura')) {
        const p = s.player;
        p.hp = Math.min(p.maxHp, p.hp + (w === 'whip' ? 0.5 : 0.3));
      }
      if (e.kind === 'elite') {
        s.chests.push({ id: this.nextId++, x: e.x, y: e.y });
        s.events.push({ type: 'chestDrop', x: e.x, y: e.y });
      }
      const v = ENEMIES[e.kind].xp;
      if (s.gems.length >= 260) {
        // 宝石が多すぎる時は一番近い宝石へまとめる（負荷の上限）
        let best = s.gems[0];
        let bd = Infinity;
        for (const g of s.gems) {
          const d = (g.x - e.x) ** 2 + (g.y - e.y) ** 2;
          if (d < bd) {
            bd = d;
            best = g;
          }
        }
        best.v += v;
      } else s.gems.push({ id: this.nextId++, x: e.x, y: e.y, v, pull: TUNE.knifeGem > 0 && w === 'knife' });
    }
    s.enemies = alive;
    return n;
  }

  private contact(): void {
    const s = this.s;
    const p = s.player;
    if (p.iframe > 0) return;
    let worst = 0;
    for (const i of this.near(p.x, p.y, 1)) {
      const e = s.enemies[i];
      if (!e || e.hp <= 0) continue;
      const r = ENEMIES[e.kind].r + 0.3;
      if ((e.x - p.x) ** 2 + (e.y - p.y) ** 2 <= r * r) worst = Math.max(worst, ENEMIES[e.kind].dmg * (1 + 0.04 * s.minute));
    }
    if (worst <= 0) return;
    p.hp -= worst;
    p.iframe = TUNE.iframes;
    s.metrics.hurtTaken += worst;
    s.metrics.minHp = Math.min(s.metrics.minHp, Math.max(0, p.hp));
    s.events.push({ type: 'hurt', x: p.x, y: p.y, n: Math.round(worst) });
    if (p.hp <= 0) {
      p.hp = 0;
      s.over = true;
      s.won = false;
      s.events.push({ type: 'dead', text: `倒れた… ${Math.floor(s.tick / 600)}:${String(Math.floor((s.tick / 10) % 60)).padStart(2, '0')}` });
    }
  }

  private collect(): void {
    const s = this.s;
    const p = s.player;
    const pr = TUNE.pickup * (1 + 0.35 * this.pLv('magnet'));
    p.pickup = pr;
    for (const g of s.gems) {
      const d = Math.hypot(g.x - p.x, g.y - p.y);
      if (d <= pr) g.pull = true;
      if (g.pull) {
        const sp = 0.7;
        if (d <= sp + 0.3) {
          g.v = -g.v - 1; // 拾った印
          continue;
        }
        g.x += ((p.x - g.x) / d) * sp;
        g.y += ((p.y - g.y) / d) * sp;
      }
    }
    let got = 0;
    s.gems = s.gems.filter((g) => {
      if (g.v < 0) {
        got += -g.v - 1;
        return false;
      }
      return true;
    });
    if (got > 0) {
      s.events.push({ type: 'gem', n: got, x: p.x, y: p.y });
      s.xp += got;
      while (s.xp >= s.xpNext) {
        s.xp -= s.xpNext;
        s.level++;
        s.metrics.level = s.level;
        s.xpNext = TUNE.xpBase + TUNE.xpStep * (s.level - 1);
        s.pendingLevels++;
      }
    }
    // 宝箱
    s.chests = s.chests.filter((c) => {
      if (Math.hypot(c.x - p.x, c.y - p.y) > 0.9) return true;
      this.openChest(c.x, c.y);
      return false;
    });
  }

  private openChest(x: number, y: number): void {
    const s = this.s;
    s.metrics.chests++;
    if (TUNE.evo) {
      const w = s.weapons.find((w) => !w.evo && w.lv >= 5 && this.pLv(WEAPONS[w.id].pair) > 0);
      if (w) {
        w.evo = true;
        w.cd = 0;
        s.metrics.evolutions.push({ w: w.id, sec: Math.floor(s.tick / TPS) });
        s.events.push({ type: 'evolve', w: w.id, x, y, text: `進化! ${WEAPONS[w.id].name}＋${PASSIVES[WEAPONS[w.id].pair].name}＝${WEAPONS[w.id].evoName}` });
        this.updatePower();
        return;
      }
    }
    // 進化できなければ、持ち物を1つ +1（まだ上がる物の中から、ランダム）
    const up: string[] = [];
    for (const w of s.weapons) if (!w.evo && w.lv < 5) up.push('w:' + w.id);
    for (const p of s.passives) if (p.lv < PASSIVES[p.id].max) up.push('p:' + p.id);
    if (!up.length) {
      s.player.hp = Math.min(s.player.maxHp, s.player.hp + 40);
      s.events.push({ type: 'chest', x, y, text: '宝箱: HP+40' });
      return;
    }
    const pick = up[Math.floor(this.rng() * up.length)];
    const [k, id] = pick.split(':');
    this.applyUp(k === 'w' ? 'weapon' : 'passive', id as WeaponId & PassiveId);
    const nm = k === 'w' ? WEAPONS[id as WeaponId].name : PASSIVES[id as PassiveId].name;
    s.events.push({ type: 'chest', x, y, text: `宝箱: ${nm} +1` });
  }

  // ───────────── レベルアップ ─────────────

  private weaponChoice(w: WeaponId, toLv: number): Choice {
    const d = WEAPONS[w];
    const pairName = PASSIVES[d.pair].name;
    const has = this.pLv(d.pair) > 0;
    const hint = has ? `${pairName}は持っている → Lv5で宝箱を取ると${d.evoName}` : `＋${pairName}で進化: ${d.evoName}`;
    return { kind: 'weapon', id: w, toLv, name: d.name, desc: toLv === 1 ? d.desc : `Lv${toLv}: ${this.lvDesc(w, toLv)}`, hint };
  }

  private lvDesc(w: WeaponId, lv: number): string {
    const d = WEAPONS[w];
    const i = lv - 1;
    const parts: string[] = [];
    if (d.dmg[i] !== d.dmg[i - 1]) parts.push(`威力 ${d.dmg[i - 1]}→${d.dmg[i]}`);
    if (d.amount[i] !== d.amount[i - 1]) parts.push(w === 'whip' ? '両側' : `数 ${d.amount[i - 1]}→${d.amount[i]}`);
    if (d.area[i] !== d.area[i - 1]) parts.push(`範囲 ${d.area[i - 1]}→${d.area[i]}`);
    if (d.pierce[i] !== d.pierce[i - 1]) parts.push(`貫く ${d.pierce[i]}`);
    if (d.cd[i] !== d.cd[i - 1]) parts.push(`間隔 ${(d.cd[i - 1] / 10).toFixed(1)}→${(d.cd[i] / 10).toFixed(1)}秒`);
    return parts.join('・');
  }

  private limitChoice(w: WeaponId, ex: number): Choice {
    const wp = this.s.weapons.find((x) => x.id === w);
    const nm = wp?.evo ? WEAPONS[w].evoName : WEAPONS[w].name;
    const pct = Math.round(this.limitRate(!!wp?.evo) * 100 * ex);
    const hint = wp && !wp.evo && this.pLv(WEAPONS[w].pair) === 0 ? `＋${PASSIVES[WEAPONS[w].pair].name}で進化: ${WEAPONS[w].evoName}` : '何度でも取れる';
    return { kind: 'weapon', id: w, toLv: 5 + ex, name: `${nm} 極+${ex}`, desc: `威力 +${pct}%・範囲 +${3 * ex}%（合計）`, hint };
  }

  private passiveChoice(p: PassiveId, toLv: number): Choice {
    const d = PASSIVES[p];
    const w = pairOf(p);
    const has = this.s.weapons.find((x) => x.id === w);
    const hint = has ? `${WEAPONS[w].name}と組むと進化: ${WEAPONS[w].evoName}` : `（${WEAPONS[w].name}の進化の鍵）`;
    return { kind: 'passive', id: p, toLv, name: d.name, desc: `Lv${toLv}: ${d.desc}`, hint };
  }

  private offerLevel(): void {
    const s = this.s;
    s.pendingLevels--;
    const pool: { c: Choice; wt: number }[] = [];
    for (const w of s.weapons) if (!w.evo && w.lv < 5) pool.push({ c: this.weaponChoice(w.id, w.lv + 1), wt: 2 });
    for (const p of s.passives) if (p.lv < PASSIVES[p.id].max) pool.push({ c: this.passiveChoice(p.id, p.lv + 1), wt: 2 });
    if (s.weapons.length < MAX_W) for (const w of WEAPON_IDS) if (!s.weapons.find((x) => x.id === w)) pool.push({ c: this.weaponChoice(w, 1), wt: 1 });
    if (s.passives.length < MAX_P) for (const p of PASSIVE_IDS) if (!s.passives.find((x) => x.id === p)) pool.push({ c: this.passiveChoice(p, 1), wt: 1 });
    // 極: Lv5（進化の後も）の武器は何度でも伸ばせる（全部最大でも「回復だけ」にならない）。
    // v0.3.0: 持っている物を上げる選択肢が3つ未満の時だけ（極が進化の代わりにならないように）
    const ups = pool.filter((o) => o.c.toLv > 1).length;
    if (TUNE.limit && (!TUNE.limitGate || ups < 3)) for (const w of s.weapons) if (w.lv >= 5 && this.limitRate(w.evo) > 0) pool.push({ c: this.limitChoice(w.id, (w.ex ?? 0) + 1), wt: 1 });
    const out: Choice[] = [];
    while (out.length < 3 && pool.length) {
      const tot = pool.reduce((a, b) => a + b.wt, 0);
      let r = this.rng() * tot;
      let i = 0;
      for (; i < pool.length - 1; i++) {
        r -= pool[i].wt;
        if (r < 0) break;
      }
      out.push(pool[i].c);
      pool.splice(i, 1);
    }
    if (!out.length) out.push({ kind: 'heal', id: 'heal', toLv: 0, name: '回復', desc: 'HP +30', hint: 'もう強くなれる物が無い' });
    s.choices = out;
    s.recommend = this.recommendOf(out);
    s.events.push({ type: 'level', n: s.level });
  }

  /** 次の1つ: 進化の組を完成させる物 → 組が揃った武器を上げる → 2本目の武器 → 一番高い Lv の物 */
  recommendOf(cs: Choice[]): number {
    const s = this.s;
    let best = 0;
    let bestV = -1;
    cs.forEach((c, i) => {
      let v = 0;
      if (c.kind === 'passive') {
        const w = s.weapons.find((x) => x.id === pairOf(c.id as PassiveId));
        v = w && this.pLv(c.id as PassiveId) === 0 ? 5 : 1 + c.toLv * 0.1;
      } else if (c.kind === 'weapon') {
        const pair = WEAPONS[c.id as WeaponId].pair;
        if (c.toLv > 5) v = 0.8;
        else if (c.toLv > 1) v = this.pLv(pair) > 0 ? 4 + c.toLv * 0.1 : 3 + c.toLv * 0.1;
        else v = s.weapons.length < 2 ? 3.5 : 1.5;
      }
      if (v > bestV) {
        bestV = v;
        best = i;
      }
    });
    return best;
  }

  private applyUp(kind: 'weapon' | 'passive', id: WeaponId & PassiveId): void {
    const s = this.s;
    if (kind === 'weapon') {
      const w = s.weapons.find((x) => x.id === id);
      if (w && w.lv >= 5) {
        w.ex = (w.ex ?? 0) + 1;
        s.events.push({ type: 'limit', w: id, n: w.ex, x: s.player.x, y: s.player.y });
      } else if (w) w.lv++;
      else s.weapons.push({ id, lv: 1, evo: false, cd: 0, active: 0, ex: 0 });
    } else {
      const p = s.passives.find((x) => x.id === id);
      if (p) p.lv++;
      else s.passives.push({ id, lv: 1 });
      if (id === 'heart') {
        s.player.maxHp += 20;
        s.player.hp = Math.min(s.player.maxHp, s.player.hp + 20);
      }
    }
    this.updatePower();
  }

  private updatePower(): void {
    const s = this.s;
    s.metrics.powerLv = s.weapons.reduce((a, w) => a + w.lv + (w.evo ? 3 : 0) + (w.ex ?? 0), 0) + s.passives.reduce((a, p) => a + p.lv, 0);
  }

  private pick(index: number): void {
    const s = this.s;
    const cs = s.choices!;
    const c = cs[index];
    // 最初の武器の3択は見送れない（武器なしのランになるのを防ぐ。v0.3.1、ボットは見送らないので結果は変わらない）
    if (!c && s.weapons.length === 0) return;
    if (!c || c.kind === 'heal') {
      s.player.hp = Math.min(s.player.maxHp, s.player.hp + (c ? 30 : TUNE.skipHeal));
      s.metrics.picks.push(c ? 'heal' : 'skip');
      s.events.push({ type: 'heal', x: s.player.x, y: s.player.y, n: c ? 30 : TUNE.skipHeal });
    } else {
      this.applyUp(c.kind, c.id as WeaponId & PassiveId);
      s.metrics.picks.push(c.toLv > 5 ? `${c.id}+${c.toLv - 5}` : `${c.id}${c.toLv}`);
      s.events.push({ type: 'pick', text: `${c.name} Lv${c.toLv}`, x: s.player.x, y: s.player.y });
    }
    s.choices = null;
    if (s.pendingLevels > 0) this.offerLevel();
  }
}
