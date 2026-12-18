import { mulberry32, randInt, type Rng } from './rng';
import {
  DUOS,
  ELEMS,
  H,
  SLOTS,
  W,
  type Action,
  activeDuos,
  type Door,
  type Duo,
  type Elem,
  type Enemy,
  type EnemyKind,
  type GameEvent,
  type GameState,
  type Hazard,
  type Meta,
  type Offer,
  type RewardKind,
  type SlotBoon,
} from './types';

/**
 * 調整つまみ（対照の切り替えを含む）。?tune=k=v / --tune k=v で変える。
 * 既定値が v0.1.0 の規則。
 */
export const TUNE = {
  /** 1: 扉の報酬は見えた通り。0: 入った時に振り直す（扉を読む値打ちの対照＝0 になる形） */
  doorReveal: 1,
  /** 1: ダッシュあり。0: ダッシュ無し（避ける腕の対照） */
  dashOn: 1,
  /** 1: 組み合わせあり。0: 2属性がそろっても何も起きない（組み合わせの対照） */
  duoOn: 1,
  /** 組み合わせに要る段（両方の属性の段の合計がこれ以上） */
  duoNeed: 2,
  /** 予告の長さの倍率（0.5 で短く＝読みにくい） */
  tellMul: 1,
  /** 敵の HP・攻撃の倍率 */
  hpMul: 0.9,
  dmgMul: 1,
  /** 自分の HP */
  playerHp: 90,
  /** 強い部屋の出やすさ（2部屋目から） */
  eliteP: 0.3,
  /** 扉が3つになる確率（それ以外は2つ） */
  door3P: 0.35,
  /** 門番の前の部屋の数 */
  rooms: 9,
  /** 門番の HP */
  bossHp: 3200,
  /** 氷の体で予告を延ばす強さ（v0.1.0 の初版は 1。一択になったので 0 にして、氷の体は「冷えた敵へ +25%」に替えた） */
  iceBody: 0,
  iceSlow: 0.7,
  /** 泉の回復（最大 HP の割合） */
  heal: 0.1,
  /** 鍛錬の攻撃 + */
  forge: 0.05,
  // ── v0.2.0 で足したつまみ（既定は v0.2.0 の規則。`--preset v1` で v0.1.0 に戻る） ──
  /** 泉: 減っている HP のこの割合も戻す（HP が少ない時だけ大きい） */
  healMiss: 0.4,
  /** 属性のダメージ（雷・炎・氷・風・組み合わせ）の倍率 */
  boonK: 2.2,
  /** 段ごとの効き目の伸び（効き目 ×(1＋lvStep×(Lv−1))） */
  lvStep: 0.8,
  /** 1: Lv3 で形が変わる（跳ぶ数・範囲・凍るまでの回数） */
  lv3Form: 1,
  /** 組み合わせのダメージの倍率 */
  duoK: 2,
  /** 敵の HP の深さの伸び（×(1＋hpGrow×(d−1))） */
  hpGrow: 0.2,
  /** 1・2部屋目の波の数と1波の最低の数 */
  earlyWaves: 2,
  earlyMin: 7,
  /** 門番: 怒りの HP の割合・怒りで呪い師を呼ぶ */
  bossRage: 0.6,
  bossCasters: 2,
  /** 持ち越し: 体力 1段の HP、値段の倍率 */
  metaVigor: 4,
  metaCost: 1.5,
  /** 氷: 凍った敵への斬りの倍率・氷の体の + */
  frozenMul: 1.6,
  iceBodyK: 0.25,
  /** 門番の攻撃の倍率・輪の追加の数 */
  bossDmg: 3,
  bossRings: 3,
  /** 氷の冷気そのもののダメージ（斬る 5・ダッシュ 6・投げ 10、×段） */
  iceDmg: 0,
  /** 属性ごとのダメージの倍率（雷は跳ぶので素で強い） */
  fireK: 2,
  windK: 2.4,
  thunderK: 2,
  /** 門番: 行動の間の倍率（小さいほど速い）・怒りの予告の倍率 */
  bossCd: 0.5,
  bossRageTell: 0.65,
  /** 1: 次の部屋の扉（報酬）を入った時に決めて、戦っている間も薄く見せる */
  doorsEarly: 1,
  // ── v0.3.0 で足したつまみ（`--preset v2` で v0.2.0 に戻る） ──
  /** 共鳴: そろった組み合わせの2属性のダメージ +（組み合わせが働く機会に頼らない値打ち） */
  duoRes: 0.35,
  /** 門番の慣れ: 一番多く受けた属性（素の斬りを含む）を ×(1−bossAdapt) で受ける。0 で無し */
  bossAdapt: 0.7,
  /** 門番が慣れる属性を選び直す間（tick） */
  bossAdaptT: 20,
  /** 門番の慣れで、冷え 1 を何ダメージ分と数えるか */
  iceAdapt: 40,
  /** 持ち越しの体力・鋭さの上限（段） */
  metaCap: 99,
  /** 凍る時間の倍率 */
  frozenT: 1,
};

export type TuneKey = keyof typeof TUNE;
const TUNE_DEFAULT = { ...TUNE };
export function resetTune(): void {
  Object.assign(TUNE, TUNE_DEFAULT);
}
/** 前の版の規則（v0.1.0・v0.2.0） */
export function applyPreset(name: string | null | undefined): void {
  resetTune();
  if (!name) return;
  if (name === 'v1') Object.assign(TUNE, V2, V1);
  if (name === 'v2') Object.assign(TUNE, V2);
}

/** v0.2.0 の規則（`--preset v2`。v1 にもかける） */
const V2: Partial<typeof TUNE> = { bossHp: 2200, duoRes: 0, bossAdapt: 0, metaCap: 99, frozenT: 1 };

/** v0.1.0 の規則（`--preset v1`） */
const V1: Partial<typeof TUNE> = {
  hpMul: 1,
  iceSlow: 0.7,
  healMiss: 0,
  heal: 0.25,
  forge: 0.1,
  boonK: 1,
  lvStep: 0.6,
  lv3Form: 0,
  duoK: 1,
  hpGrow: 0.09,
  earlyWaves: 1,
  earlyMin: 0,
  bossHp: 900,
  bossRage: 0.5,
  bossCasters: 0,
  metaVigor: 6,
  metaCost: 1,
  doorsEarly: 0,
  frozenMul: 1.6,
  iceBodyK: 0.25,
  fireK: 1,
  windK: 1,
  thunderK: 1,
  bossCd: 1,
  bossRageTell: 0.8,
  iceDmg: 0,
  bossDmg: 1,
  bossRings: 0,
};

const lvK = (lv: number) => 1 + TUNE.lvStep * (lv - 1);
/** Lv3 の形（lv3Form のとき） */
const l3 = (b: { lv: number } | null | undefined) => !!b && TUNE.lv3Form > 0 && b.lv >= 3;

/** 持ち越しの値段（体力・鋭さ・再起）。main.ts と simulate.ts で同じ式を使う */
export function metaCosts(meta: Meta): { vigor: number; edge: number; revive: number } {
  const k = TUNE.metaCost;
  return { vigor: Math.round((6 + meta.vigor * 4) * k), edge: Math.round((8 + meta.edge * 5) * k), revive: meta.revive ? 1e9 : Math.round(20 * k) };
}
/** 安い順に買えるだけ買う（ボットと「おまかせ」の買い方）。残りの欠片を返す */
export function buyMeta(meta: Meta, bank: number): number {
  for (;;) {
    const c = metaCosts(meta);
    if (meta.vigor >= TUNE.metaCap) c.vigor = 1e9;
    if (meta.edge >= TUNE.metaCap) c.edge = 1e9;
    const m = Math.min(c.vigor, c.edge, c.revive);
    if (m >= 1e9 || bank < m) return bank;
    bank -= m;
    if (m === c.revive) meta.revive = 1;
    else if (m === c.vigor) meta.vigor++;
    else meta.edge++;
  }
}
const hyp = Math.hypot;

const SPIKE_PERIOD = 46;
const SPIKE_WARN = 10;
const SPIKE_UP = 8;

/** 敵の素の値（部屋の深さで HP ×(1+0.09×(d-1))） */
const EN = {
  grunt: { hp: 44, speed: 0.2, reach: 1.15, wind: 7, rec: 8, dmg: 8, cd: 6 },
  archer: { hp: 32, speed: 0.17, reach: 0, wind: 9, rec: 6, dmg: 7, cd: 22 },
  brute: { hp: 120, speed: 0.12, reach: 1.7, wind: 12, rec: 14, dmg: 15, cd: 10 },
  caster: { hp: 36, speed: 0.15, reach: 0, wind: 13, rec: 4, dmg: 11, cd: 34 },
  boss: { hp: 900, speed: 0.19, reach: 0, wind: 10, rec: 10, dmg: 16, cd: 8 },
} as const;

export const PLAYER = {
  speed: 0.45,
  reach: 1.55,
  arc: Math.PI / 3, // 半角 60°
  atk: 12,
  atkCd: 4,
  dashDist: 3,
  dashTicks: 2,
  dashCd: 12,
  castDmg: 16,
  castCd: 30,
  castSpeed: 0.9,
  r: 0.32,
};

export class Game {
  readonly seed: number;
  private rng: Rng;
  private s: GameState;
  private nextId = 1;
  private killTimes: number[] = [];

  constructor(seed: number, meta: Meta = { vigor: 0, edge: 0, revive: 0 }) {
    this.seed = seed;
    this.rng = mulberry32(seed * 7919 + 13);
    const maxHp = TUNE.playerHp + meta.vigor * TUNE.metaVigor;
    this.s = {
      seed,
      tick: 0,
      phase: 'fight',
      room: 0,
      elite: false,
      boss: false,
      reward: null,
      wave: 0,
      waves: 0,
      roomT: 0,
      tiles: [],
      spike: { phase: 0, period: SPIKE_PERIOD, warn: SPIKE_WARN, up: SPIKE_UP, cycle: 0 },
      player: {
        x: 8,
        y: 10,
        fx: 0,
        fy: -1,
        hp: maxHp,
        maxHp,
        atkCd: 0,
        swingT: 0,
        combo: 0,
        comboT: 0,
        atkBuf: 0,
        bufX: 0,
        bufY: -1,
        dashCd: 0,
        charges: 1,
        maxCharges: 1,
        dashT: 0,
        dvx: 0,
        dvy: 0,
        iframes: 0,
        castCd: 0,
        hurtT: 0,
        hitCount: 0,
        revives: meta.revive > 0 ? 1 : 0,
        power: 1 + meta.edge * 0.08,
      },
      slots: { attack: null, dash: null, cast: null, body: null },
      duos: [],
      enemies: [],
      hazards: [],
      shots: [],
      fires: [],
      doors: [],
      nextDoors: [],
      offers: [],
      spawnMarks: [],
      meta: { ...meta },
      shardsRun: 0,
      events: [],
      over: false,
      metrics: {
        cleared: 0,
        win: false,
        room: 1,
        ticks: 0,
        roomTicks: [],
        roomDmg: [],
        kills: 0,
        dmgTaken: 0,
        dmgDealt: 0,
        elemDmg: 0,
        dmgBy: {},
        hitsTaken: 0,
        dodges: 0,
        dashes: 0,
        casts: 0,
        boons: 0,
        overwrites: 0,
        duos: [],
        firstDuo: -1,
        duoProcs: 0,
        multiKills: 0,
        firstMulti: -1,
        elites: 0,
        heals: 0,
        forges: 0,
        shards: 0,
        build: '',
        diedRoom: 0,
        hurtBy: {},
        interrupts: 0,
        bossHpLeft: 0,
        revived: false,
        doorLog: [],
      },
    };
    // 1部屋目は「強化（属性は乱数）」の扉から入ったことにする
    this.enterRoom({ x: 8, reward: 'boon', elem: ELEMS[randInt(this.rng, 4)], elite: false, boss: false });
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.s));
  }
  /** 描画用（コピーしない。書き換えないこと） */
  peek(): GameState {
    return this.s;
  }
  get over(): boolean {
    return this.s.over;
  }

  // ───────────── 地形 ─────────────

  solid(tx: number, ty: number): boolean {
    if (tx < 1 || ty < 1 || tx > W - 2 || ty > H - 2) return true;
    return this.s.tiles[ty][tx] === 1;
  }
  private solidAt(x: number, y: number): boolean {
    return this.solid(Math.floor(x), Math.floor(y));
  }
  private free(x: number, y: number, r: number): boolean {
    return !this.solidAt(x - r, y - r) && !this.solidAt(x + r, y - r) && !this.solidAt(x - r, y + r) && !this.solidAt(x + r, y + r);
  }
  /** 軸ごとに動かす。ぶつかったら true */
  private moveBody(o: { x: number; y: number }, dx: number, dy: number, r: number): boolean {
    let hit = false;
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 0.2));
    for (let i = 0; i < n; i++) {
      const nx = o.x + dx / n;
      if (this.free(nx, o.y, r)) o.x = nx;
      else hit = true;
      const ny = o.y + dy / n;
      if (this.free(o.x, ny, r)) o.y = ny;
      else hit = true;
    }
    return hit;
  }
  private los(x0: number, y0: number, x1: number, y1: number): boolean {
    const d = hyp(x1 - x0, y1 - y0);
    const n = Math.ceil(d / 0.25);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (this.solidAt(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)) return false;
    }
    return true;
  }
  private spikeUp(): boolean {
    const sp = this.s.spike;
    return sp.phase >= sp.period - sp.up;
  }
  private onSpike(x: number, y: number): boolean {
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    return tx >= 0 && ty >= 0 && tx < W && ty < H && this.s.tiles[ty][tx] === 2;
  }

  /** 自分のマスからの距離（BFS、8方向・角は抜けない）。敵の道案内に使う */
  private dist: number[] = [];
  private buildDist(): void {
    const p = this.s.player;
    const d = new Array(W * H).fill(1e9);
    const sx = Math.floor(p.x);
    const sy = Math.floor(p.y);
    const q: number[] = [sy * W + sx];
    d[sy * W + sx] = 0;
    for (let qi = 0; qi < q.length; qi++) {
      const c = q[qi];
      const cx = c % W;
      const cy = (c - cx) / W;
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          if (!ox && !oy) continue;
          const nx = cx + ox;
          const ny = cy + oy;
          if (this.solid(nx, ny)) continue;
          if (ox && oy && (this.solid(cx + ox, cy) || this.solid(cx, cy + oy))) continue;
          const v = d[c] + (ox && oy ? 1.41 : 1);
          if (v < d[ny * W + nx] - 1e-6) {
            d[ny * W + nx] = v;
            q.push(ny * W + nx);
          }
        }
    }
    this.dist = d;
  }
  /** 自分へ近づく（away で離れる）次の向き */
  private pathDir(e: { x: number; y: number }, away = false): { x: number; y: number } {
    const p = this.s.player;
    const tx = Math.floor(e.x);
    const ty = Math.floor(e.y);
    if (!away && this.los(e.x, e.y, p.x, p.y)) {
      const d = hyp(p.x - e.x, p.y - e.y) || 1;
      return { x: (p.x - e.x) / d, y: (p.y - e.y) / d };
    }
    let best = this.dist[ty * W + tx] ?? 1e9;
    let bx = 0;
    let by = 0;
    for (let oy = -1; oy <= 1; oy++)
      for (let ox = -1; ox <= 1; ox++) {
        if (!ox && !oy) continue;
        const nx = tx + ox;
        const ny = ty + oy;
        if (this.solid(nx, ny)) continue;
        if (ox && oy && (this.solid(tx + ox, ty) || this.solid(tx, ty + oy))) continue;
        const v = this.dist[ny * W + nx];
        if (away ? v > best && v < 1e8 : v < best) {
          best = v;
          bx = nx + 0.5 - e.x;
          by = ny + 0.5 - e.y;
        }
      }
    const d = hyp(bx, by);
    return d > 0 ? { x: bx / d, y: by / d } : { x: 0, y: 0 };
  }

  // ───────────── 部屋 ─────────────

  private genRoom(boss: boolean): void {
    const s = this.s;
    for (let tries = 0; tries < 50; tries++) {
      const t: number[][] = [];
      for (let y = 0; y < H; y++) t.push(new Array(W).fill(0));
      const npil = boss ? 2 : 2 + randInt(this.rng, 3);
      for (let i = 0; i < npil; i++) {
        const horiz = this.rng() < 0.5;
        const len = 1 + randInt(this.rng, 2);
        const x = 2 + randInt(this.rng, W - 5);
        const y = 3 + randInt(this.rng, H - 6);
        for (let k = 0; k < len; k++) {
          const px = horiz ? x + k : x;
          const py = horiz ? y : y + k;
          if (px > 0 && px < W - 1 && py > 2 && py < H - 2) t[py][px] = 1;
        }
      }
      const nsp = boss ? 4 : Math.min(7, 2 + Math.floor(s.room / 2));
      for (let i = 0; i < nsp; i++) {
        const x = 1 + randInt(this.rng, W - 2);
        const y = 2 + randInt(this.rng, H - 4);
        if (t[y][x] === 0) t[y][x] = 2;
        if (this.rng() < 0.5 && x + 1 < W - 1 && t[y][x + 1] === 0) t[y][x + 1] = 2;
      }
      // 入口のまわりは空ける
      for (let y = 9; y <= 10; y++) for (let x = 7; x <= 8; x++) t[y][x] = 0;
      for (let x = 1; x < W - 1; x++) if (t[1][x] === 2) t[1][x] = 0;
      s.tiles = t;
      // つながっているか（入口から床が全部たどれる）
      const seen = new Set<number>([10 * W + 8]);
      const q = [10 * W + 8];
      for (let qi = 0; qi < q.length; qi++) {
        const c = q[qi];
        const cx = c % W;
        const cy = (c - cx) / W;
        for (const [ox, oy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const n = (cy + oy) * W + cx + ox;
          if (!this.solid(cx + ox, cy + oy) && !seen.has(n)) {
            seen.add(n);
            q.push(n);
          }
        }
      }
      let floor = 0;
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (t[y][x] !== 1) floor++;
      if (seen.size === floor) return;
    }
  }

  private enterRoom(door: Door): void {
    const s = this.s;
    const m = s.metrics;
    s.room++;
    m.room = s.room;
    s.boss = door.boss;
    s.elite = door.elite;
    let reward: { kind: RewardKind; elem: Elem | null } | null = door.boss ? null : { kind: door.reward, elem: door.elem };
    if (reward && !TUNE.doorReveal && s.room > 1) reward = this.rollReward();
    s.reward = reward;
    if (s.room > 1) m.doorLog.push(door.boss ? 'boss' : `${door.reward}${door.elem ? ':' + door.elem : ''}${door.elite ? '!' : ''}`);
    if (door.elite) m.elites++;
    this.genRoom(door.boss);
    s.enemies = [];
    s.hazards = [];
    s.shots = [];
    s.fires = [];
    s.doors = [];
    s.nextDoors = [];
    s.offers = [];
    s.spawnMarks = [];
    s.phase = 'fight';
    s.roomT = 0;
    s.spike.phase = randInt(this.rng, SPIKE_PERIOD - SPIKE_WARN - SPIKE_UP);
    const p = s.player;
    p.x = 8;
    p.y = 10;
    p.fx = 0;
    p.fy = -1;
    p.dashT = 0;
    p.iframes = 6;
    s.wave = 0;
    s.waves = door.boss ? 1 : s.room <= 2 ? TUNE.earlyWaves : 2;
    m.roomDmg.push(0);
    this.ev({ k: 'enter', x: p.x, y: p.y, v: s.room, text: door.boss ? '門番' : door.elite ? '強い部屋' : '' });
    this.planWave();
    if (TUNE.doorsEarly && !door.boss) s.nextDoors = this.rollDoors();
  }

  private rollReward(): { kind: RewardKind; elem: Elem | null } {
    const r = this.rng();
    if (r < 0.55) return { kind: 'boon', elem: ELEMS[randInt(this.rng, 4)] };
    if (r < 0.72) return { kind: 'heal', elem: null };
    if (r < 0.88) return { kind: 'forge', elem: null };
    return { kind: 'shards', elem: null };
  }

  /** 次の波の顔ぶれを決めて、出る所に予告を置く（0.9秒後に出る） */
  private planWave(): void {
    const s = this.s;
    const d = s.room;
    const kinds: EnemyKind[] = [];
    if (s.boss) {
      kinds.push('boss');
    } else {
      const n = Math.max(d <= 2 ? TUNE.earlyMin : 0, 4 + Math.floor(d / 2)) + (s.wave === 1 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const r = this.rng();
        if (d >= 2 && r < 0.22) kinds.push('archer');
        else if (d >= 3 && r < 0.36) kinds.push('caster');
        else if (d >= 4 && r < 0.5) kinds.push('brute');
        else kinds.push('grunt');
      }
      if (d === 1 && s.wave === 0) kinds[0] = 'grunt';
      if (s.elite) kinds.push('brute');
    }
    const p = s.player;
    for (const k of kinds) {
      let x = 8;
      let y = 4;
      for (let t = 0; t < 40; t++) {
        x = 1.5 + randInt(this.rng, W - 2);
        y = 1.5 + randInt(this.rng, H - 3);
        if (k === 'boss') {
          x = 8;
          y = 4;
        }
        if (this.solidAt(x, y) || this.onSpike(x, y)) continue;
        if (hyp(x - p.x, y - p.y) < 4.5) continue;
        break;
      }
      s.spawnMarks.push({ x, y, kind: k, t: 9 });
    }
    s.wave++;
    if (s.wave > 1) this.ev({ k: 'wave', x: 8, y: 6, v: s.wave });
  }

  private spawn(kind: EnemyKind, x: number, y: number): Enemy {
    const s = this.s;
    const d = s.room;
    const base = EN[kind].hp * (kind === 'boss' ? TUNE.bossHp / 900 : 1 + TUNE.hpGrow * (d - 1));
    const hp = Math.round(base * TUNE.hpMul * (s.elite ? 1.25 : 1));
    const e: Enemy = {
      id: this.nextId++,
      kind,
      x,
      y,
      hp,
      maxHp: hp,
      state: 'move',
      t: 0,
      ax: 0,
      ay: 1,
      cd: 6 + randInt(this.rng, 10),
      burn: 0,
      burnDps: 0,
      chill: 0,
      chillT: 0,
      frozen: 0,
      pvx: 0,
      pvy: 0,
      pt: 0,
      pburn: false,
      elite: s.elite,
      seq: 0,
      spikeHit: -1,
      hz: 0,
      resist: null,
      adapt: {},
    };
    s.enemies.push(e);
    this.ev({ k: 'spawn', x, y, id: e.id, text: kind });
    return e;
  }

  // ───────────── 出来事 ─────────────

  private ev(e: GameEvent): void {
    this.s.events.push(e);
  }

  // ───────────── 1tick ─────────────

  step(a: Action = { type: 'wait' }): void {
    const s = this.s;
    if (s.over) return;
    s.events = [];
    s.tick++;
    s.metrics.ticks = s.tick;
    if (s.phase === 'pick') {
      if (a.type === 'pick' && s.offers[a.i]) this.takeOffer(s.offers[a.i]);
      return;
    }
    s.roomT++;
    this.buildDist();
    this.playerAct(a);
    this.playerUpdate();
    if (s.phase === 'doors') {
      this.checkDoors();
      this.updateFires();
      return;
    }
    this.updateSpawns();
    this.updateSpikes();
    this.updateEnemies();
    this.updateHazards();
    this.updateShots();
    this.updateFires();
    this.reap();
    this.checkWave();
    if (s.player.hp <= 0) this.playerDown();
  }

  private playerAct(a: Action): void {
    const s = this.s;
    const p = s.player;
    if (p.dashT > 0) return;
    const norm = (dx: number, dy: number) => {
      const d = hyp(dx, dy);
      return d > 1e-6 ? { x: dx / d, y: dy / d } : null;
    };
    if (a.type === 'move') {
      const d = norm(a.dx, a.dy);
      if (d) {
        p.fx = d.x;
        p.fy = d.y;
        // 振りの間（0.3秒）は歩けない（ダッシュで抜けられる）
        if (p.swingT <= 0 || s.phase !== 'fight') this.moveBody(p, d.x * PLAYER.speed, d.y * PLAYER.speed, PLAYER.r);
      }
    } else if (a.type === 'attack') {
      const d = norm(a.dx ?? p.fx, a.dy ?? p.fy) ?? { x: p.fx, y: p.fy };
      p.atkBuf = 3;
      p.bufX = d.x;
      p.bufY = d.y;
    } else if (a.type === 'dash') {
      const d = norm(a.dx, a.dy) ?? { x: p.fx, y: p.fy };
      if (TUNE.dashOn && p.charges > 0 && s.phase === 'fight') this.startDash(d.x, d.y);
      else if (s.phase === 'doors') this.moveBody(p, d.x * PLAYER.speed, d.y * PLAYER.speed, PLAYER.r);
    } else if (a.type === 'cast') {
      const d = norm(a.dx, a.dy) ?? { x: p.fx, y: p.fy };
      if (p.castCd <= 0 && s.phase === 'fight') this.cast(d.x, d.y);
    }
    if (p.atkBuf > 0 && p.atkCd <= 0 && s.phase === 'fight') {
      p.fx = p.bufX;
      p.fy = p.bufY;
      p.atkBuf = 0;
      this.swing();
    }
  }

  private playerUpdate(): void {
    const s = this.s;
    const p = s.player;
    if (p.atkCd > 0) p.atkCd--;
    if (p.atkBuf > 0) p.atkBuf--;
    if (p.swingT > 0) p.swingT--;
    if (p.comboT > 0) p.comboT--;
    else p.combo = 0;
    if (p.castCd > 0) p.castCd--;
    if (p.iframes > 0) p.iframes--;
    if (p.hurtT > 0) p.hurtT--;
    const windBody = s.slots.body?.elem === 'wind' ? s.slots.body.lv : 0;
    p.maxCharges = windBody ? (TUNE.lv3Form && windBody >= 3 ? 3 : 2) : 1;
    if (p.charges < p.maxCharges) {
      p.dashCd--;
      if (p.dashCd <= 0) {
        p.charges++;
        p.dashCd = this.dashCdLen();
      }
    }
    if (p.dashT > 0) {
      this.moveBody(p, p.dvx, p.dvy, PLAYER.r);
      p.dashT--;
      if (p.dashT === 0) this.dashEnd();
    }
  }
  private dashCdLen(): number {
    const wb = this.s.slots.body?.elem === 'wind' ? this.s.slots.body.lv : 0;
    return Math.round(PLAYER.dashCd * (wb ? 0.75 - 0.1 * (wb - 1) : 1));
  }

  private startDash(dx: number, dy: number): void {
    const s = this.s;
    const p = s.player;
    p.charges--;
    if (p.dashCd <= 0) p.dashCd = this.dashCdLen();
    const wb = s.slots.body?.elem === 'wind' ? 1 : 0;
    const dist = PLAYER.dashDist + wb;
    p.dashT = PLAYER.dashTicks;
    p.dvx = (dx * dist) / PLAYER.dashTicks;
    p.dvy = (dy * dist) / PLAYER.dashTicks;
    p.fx = dx;
    p.fy = dy;
    p.iframes = Math.max(p.iframes, PLAYER.dashTicks + 1);
    s.metrics.dashes++;
    this.ev({ k: 'dash', x: p.x, y: p.y, x2: p.x + dx * dist, y2: p.y + dy * dist });
    const b = s.slots.dash;
    if (b?.elem === 'ice') {
      const nr = l3(b) ? 2.8 : 2.2;
      for (const e of this.near(p.x, p.y, nr)) {
        if (TUNE.iceDmg) this.damage(e, 6 * TUNE.iceDmg * lvK(b.lv), 'ice', true);
        this.chill(e, l3(b) ? 4 : 2, b.lv);
      }
      this.ev({ k: 'nova', x: p.x, y: p.y, v: nr });
    }
    if (b?.elem === 'fire') {
      // 通り道に火を置く（3か所）
      const nf = l3(b) ? 4 : 2;
      for (let i = 0; i <= nf; i++) s.fires.push({ x: p.x + (dx * dist * i) / nf, y: p.y + (dy * dist * i) / nf, t: l3(b) ? 35 : 25, lv: b.lv });
    }
  }
  private dashEnd(): void {
    const s = this.s;
    const p = s.player;
    const b = s.slots.dash;
    if (!b) return;
    if (b.elem === 'thunder') {
      const ts = this.near(p.x, p.y, l3(b) ? 3.4 : 2.6).slice(0, l3(b) ? 5 : 3);
      for (const e of ts) this.bolt(e, 12 * lvK(b.lv), p.x, p.y);
    } else if (b.elem === 'wind') {
      const gr = l3(b) ? 3.2 : 2.2;
      this.ev({ k: 'gust', x: p.x, y: p.y, v: gr });
      for (const e of this.near(p.x, p.y, gr)) {
        const d = hyp(e.x - p.x, e.y - p.y) || 1;
        this.push(e, (e.x - p.x) / d, (e.y - p.y) / d, 1.8 + 0.4 * (b.lv - 1), b.lv);
        this.damage(e, 4 * lvK(b.lv), 'wind', true);
      }
    }
  }

  private swing(): void {
    const s = this.s;
    const p = s.player;
    p.atkCd = PLAYER.atkCd;
    p.swingT = 3;
    p.combo = p.comboT > 0 ? p.combo + 1 : 1;
    p.comboT = 9;
    const third = p.combo % 3 === 0;
    const b = s.slots.attack;
    let any = false;
    this.ev({ k: 'swing', x: p.x, y: p.y, x2: p.fx, y2: p.fy, v: third ? 1 : 0 });
    for (const e of [...s.enemies]) {
      if (e.hp <= 0) continue;
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d = hyp(dx, dy);
      const er = e.kind === 'boss' ? 0.9 : e.kind === 'brute' ? 0.5 : 0.35;
      if (d > PLAYER.reach + er) continue;
      if (d > 0.4) {
        const cos = (dx * p.fx + dy * p.fy) / d;
        if (cos < Math.cos(PLAYER.arc)) continue;
      }
      any = true;
      let dmg = PLAYER.atk * (third ? 1.5 : 1);
      if (e.frozen > 0 && b?.elem === 'ice') dmg *= TUNE.frozenMul + 0.2 * (b.lv - 1);
      this.damage(e, dmg, null, false);
      if (b) {
        if (b.elem === 'thunder') {
          const others = this.near(e.x, e.y, 3.5).filter((o) => o !== e).slice(0, l3(b) ? 4 : 2);
          for (const o of others) this.bolt(o, 10 * lvK(b.lv), e.x, e.y);
        } else if (b.elem === 'fire') this.ignite(e, b.lv);
        else if (b.elem === 'ice') {
          if (TUNE.iceDmg) this.damage(e, 5 * TUNE.iceDmg * lvK(b.lv), 'ice', true);
          this.chill(e, 1, b.lv);
        }
        else if (b.elem === 'wind') this.push(e, p.fx, p.fy, 1.3 + 0.3 * (b.lv - 1) + (third ? 0.6 : 0), b.lv);
      } else if (third) {
        this.push(e, p.fx, p.fy, 0.5, 0);
      }
      // 体（雷）: 4回当てるごとに雷
      const body = s.slots.body;
      if (body?.elem === 'thunder') {
        p.hitCount++;
        if (p.hitCount % (l3(body) ? 2 : 4) === 0) this.bolt(e, 16 * lvK(body.lv), e.x, e.y - 3);
      }
    }
    if (!any) p.combo = Math.max(0, p.combo - 1);
  }

  private cast(dx: number, dy: number): void {
    const s = this.s;
    const p = s.player;
    p.castCd = PLAYER.castCd;
    const b = s.slots.cast;
    s.metrics.casts++;
    if (b?.elem === 'wind') {
      // 突風: 前の帯の敵をまとめて押す
      this.ev({ k: 'gust', x: p.x + dx * 2, y: p.y + dy * 2, v: 3, x2: dx, y2: dy });
      for (const e of s.enemies) {
        const rx = e.x - p.x;
        const ry = e.y - p.y;
        const along = rx * dx + ry * dy;
        const side = Math.abs(rx * dy - ry * dx);
        if (along > 0 && along < 5 && side < (l3(b) ? 2 : 1.2)) {
          this.damage(e, 8 * lvK(b.lv), 'wind', true);
          this.push(e, dx, dy, 2.6 + 0.5 * (b.lv - 1), b.lv);
        }
      }
      return;
    }
    s.shots.push({
      id: this.nextId++,
      x: p.x + dx * 0.5,
      y: p.y + dy * 0.5,
      vx: dx * PLAYER.castSpeed,
      vy: dy * PLAYER.castSpeed,
      dmg: PLAYER.castDmg,
      owner: 'player',
      life: 12,
      elem: b?.elem ?? null,
      lv: b?.lv ?? 0,
    });
    this.ev({ k: 'cast', x: p.x, y: p.y, x2: dx, y2: dy });
  }

  // ───────────── ダメージと属性 ─────────────

  private near(x: number, y: number, r: number): Enemy[] {
    return this.s.enemies
      .filter((e) => e.hp > 0 && hyp(e.x - x, e.y - y) <= r)
      .sort((a, b) => hyp(a.x - x, a.y - y) - hyp(b.x - x, b.y - y));
  }
  private hasDuo(d: Duo): boolean {
    return TUNE.duoOn > 0 && this.s.duos.includes(d);
  }
  private duoProc(d: Duo, x: number, y: number): void {
    this.s.metrics.duoProcs++;
    this.ev({ k: 'duo', x, y, text: DUOS.find((q) => q.id === d)!.ja });
  }

  /** elem が null なら素の斬り。elemSrc は属性のダメージとして数える */
  private damage(e: Enemy, amount: number, elem: Elem | null, elemSrc: boolean, duo = false): void {
    if (e.hp <= 0) return;
    const s = this.s;
    let dmg = amount * s.player.power * (elemSrc ? TUNE.boonK * (elem === 'fire' ? TUNE.fireK : elem === 'wind' ? TUNE.windK : elem === 'thunder' ? TUNE.thunderK : 1) : 1);
    const body = s.slots.body;
    if (body?.elem === 'fire' && e.burn > 0) dmg *= 1 + 0.4 * lvK(body.lv);
    if (body?.elem === 'ice' && (e.chill > 0 || e.frozen > 0)) dmg *= 1 + TUNE.iceBodyK * lvK(body.lv);
    // 共鳴: そろった組み合わせに入っている属性は強くなる
    if (elemSrc && elem && TUNE.duoOn > 0 && TUNE.duoRes > 0 && s.duos.some((d) => d.includes(elem))) dmg *= 1 + TUNE.duoRes;
    // 門番の慣れ: 一番多く受けた属性は通りにくい
    const key = elemSrc && elem ? elem : 'plain';
    if (e.kind === 'boss' && TUNE.bossAdapt > 0) {
      if (e.resist === key) dmg *= 1 - TUNE.bossAdapt;
      e.adapt[key] = (e.adapt[key] ?? 0) + dmg;
    }
    dmg = Math.round(dmg);
    e.hp -= dmg;
    s.metrics.dmgDealt += dmg;
    if (elemSrc) s.metrics.elemDmg += dmg;
    const by = duo ? 'duo' : key;
    s.metrics.dmgBy[by] = (s.metrics.dmgBy[by] ?? 0) + dmg;
    this.ev({ k: 'hit', x: e.x, y: e.y, v: dmg, id: e.id, text: elem ?? '' });
  }
  private bolt(e: Enemy, amount: number, fx: number, fy: number): void {
    let dmg = amount;
    if (this.hasDuo('thunder+ice') && (e.chill > 0 || e.frozen > 0)) {
      dmg *= 1 + TUNE.duoK;
      this.duoProc('thunder+ice', e.x, e.y);
    }
    this.ev({ k: 'bolt', x: e.x, y: e.y, x2: fx, y2: fy });
    if (this.hasDuo('thunder+fire')) {
      if (e.burn > 0) {
        this.duoProc('thunder+fire', e.x, e.y);
        this.ev({ k: 'blast', x: e.x, y: e.y, v: 1.3 });
        for (const o of this.near(e.x, e.y, 1.3 + 0.3 * (TUNE.duoK - 1))) if (o !== e) this.damage(o, 8 * TUNE.duoK, 'fire', true, true);
      }
      this.ignite(e, 1);
    }
    this.damage(e, dmg, 'thunder', true);
  }
  private ignite(e: Enemy, lv: number): void {
    if (e.hp <= 0) return;
    const fresh = e.burn <= 0;
    e.burn = 30;
    e.burnDps = Math.max(e.burnDps, 13 * lvK(lv));
    if (fresh) this.ev({ k: 'ignite', x: e.x, y: e.y, id: e.id });
  }
  private chill(e: Enemy, n: number, lv: number): void {
    if (e.hp <= 0) return;
    if (e.frozen > 0) {
      e.frozen = Math.max(e.frozen, 6);
      return;
    }
    if (e.kind === 'boss' && TUNE.bossAdapt > 0) {
      // 門番は冷えにも慣れる（冷え 1 を与ダメージ iceAdapt 分と数える）
      e.adapt.ice = (e.adapt.ice ?? 0) + TUNE.iceAdapt * n;
      if (e.resist === 'ice') n *= 1 - TUNE.bossAdapt;
    }
    e.chill += n;
    e.chillT = 20;
    const need = (e.kind === 'boss' ? 7 : 4) - (TUNE.lv3Form && lv >= 3 ? 2 : 0);
    if (e.chill >= need) {
      e.chill = 0;
      e.frozen = Math.round((e.kind === 'boss' ? 8 : 12 + 4 * (lv - 1)) * TUNE.frozenT);
      // 凍ると振りかぶりは止まる（消えない。解けたら続きから）
      this.ev({ k: 'freeze', x: e.x, y: e.y, id: e.id });
      if (this.hasDuo('fire+ice') && e.burn > 0) {
        e.burn = 0;
        this.duoProc('fire+ice', e.x, e.y);
        this.ev({ k: 'steam', x: e.x, y: e.y, v: 1.6 });
        for (const o of this.near(e.x, e.y, 1.6)) this.damage(o, (o === e ? 26 : 12) * TUNE.duoK, 'fire', true, true);
      }
    }
  }
  /** 振りかぶりを止める（凍る・飛ばされる） */
  private interrupt(e: Enemy): void {
    if (e.state === 'windup' || e.state === 'charge') {
      if (e.hz) this.s.hazards = this.s.hazards.filter((h) => h.id !== e.hz);
      e.hz = 0;
      e.state = 'recover';
      e.t = 6;
      this.s.metrics.interrupts++;
      this.ev({ k: 'interrupt', x: e.x, y: e.y, id: e.id });
    }
  }
  private push(e: Enemy, dx: number, dy: number, dist: number, lv: number): void {
    if (e.hp <= 0) return;
    const k = e.kind === 'boss' ? 0.15 : e.kind === 'brute' ? 0.35 : 1;
    const dd = dist * k;
    if (dd < 0.2) return;
    e.pt = 3;
    e.pvx = (dx * dd) / 3;
    e.pvy = (dy * dd) / 3;
    e.pburn = e.burn > 0;
    (e as Enemy & { plv?: number }).plv = lv;
    if (e.kind !== 'brute' && e.kind !== 'boss') this.interrupt(e);
  }

  // ───────────── 敵 ─────────────

  private updateSpawns(): void {
    const s = this.s;
    for (const m of s.spawnMarks) m.t--;
    for (const m of s.spawnMarks.filter((q) => q.t <= 0)) this.spawn(m.kind, m.x, m.y);
    s.spawnMarks = s.spawnMarks.filter((q) => q.t > 0);
  }

  private updateSpikes(): void {
    const s = this.s;
    const sp = s.spike;
    sp.phase = (sp.phase + 1) % sp.period;
    if (sp.phase === 0) sp.cycle++;
    if (!this.spikeUp()) return;
    const p = s.player;
    if (this.onSpike(p.x, p.y)) this.hurt(8, 'spike');
    for (const e of s.enemies) {
      if (e.hp > 0 && e.kind !== 'boss' && this.onSpike(e.x, e.y) && e.spikeHit !== sp.cycle) {
        e.spikeHit = sp.cycle;
        this.ev({ k: 'spike', x: e.x, y: e.y });
        this.damage(e, 18, null, false);
        if (this.hasDuo('ice+wind') && e.frozen > 0) this.shatter(e);
      }
    }
  }

  private shatter(e: Enemy): void {
    this.duoProc('ice+wind', e.x, e.y);
    e.frozen = 0;
    this.ev({ k: 'shatter', x: e.x, y: e.y, v: 1.5 });
    for (const o of this.near(e.x, e.y, 1.5)) this.damage(o, (o === e ? 40 : 15) * TUNE.duoK, 'ice', true, true);
  }

  private updateEnemies(): void {
    const s = this.s;
    const p = s.player;
    const frostBody = s.slots.body?.elem === 'ice' ? s.slots.body.lv : 0;
    const tellK = TUNE.tellMul * (frostBody ? 1 + TUNE.iceBody * (0.15 + 0.1 * (frostBody - 1)) : 1);
    for (const e of s.enemies) {
      if (e.hp <= 0) continue;
      if (e.kind === 'boss') this.bossAdaptTick(e);
      // 燃える
      if (e.burn > 0) {
        e.burn--;
        if (e.burn % 5 === 0) this.damage(e, e.burnDps / 2, 'fire', true);
        if (e.burn <= 0) e.burnDps = 0;
      }
      if (e.chillT > 0 && --e.chillT === 0) e.chill = 0;
      // 飛ばされる
      if (e.pt > 0) {
        const hit = this.moveBody(e, e.pvx, e.pvy, 0.33);
        e.pt--;
        const lv = (e as Enemy & { plv?: number }).plv ?? 1;
        if (hit && lv > 0) {
          e.pt = 0;
          this.ev({ k: 'slam', x: e.x, y: e.y });
          if (this.hasDuo('ice+wind') && e.frozen > 0) this.shatter(e);
          else this.damage(e, 22 * lvK(lv), 'wind', true);
          if (TUNE.lv3Form && lv >= 3) for (const o of this.near(e.x, e.y, 1.4)) if (o !== e) this.damage(o, 11 * lvK(lv), 'wind', true);
        }
        if (e.pt === 0 && lv > 0) {
          if (this.hasDuo('fire+wind') && e.pburn) {
            this.duoProc('fire+wind', e.x, e.y);
            for (const o of this.near(e.x, e.y, 1.6)) this.ignite(o, TUNE.duoK > 1 ? 2 : 1);
          }
          if (this.hasDuo('thunder+wind')) {
            this.duoProc('thunder+wind', e.x, e.y);
            this.bolt(e, 6 * TUNE.duoK * lvK(lv), e.x, e.y - 3);
          }
        }
        continue;
      }
      if (e.frozen > 0) {
        e.frozen--;
        continue;
      }
      if (e.cd > 0) e.cd--;
      const slow = e.chill > 0 ? (frostBody ? TUNE.iceSlow - 0.15 : TUNE.iceSlow) : 1;
      const def = EN[e.kind];
      const dx = p.x - e.x;
      const dy = p.y - e.y;
      const d = hyp(dx, dy) || 1;
      if (e.state === 'spawn' || e.state === 'move') {
        e.state = 'move';
        if (e.kind === 'grunt' || e.kind === 'brute') {
          if (d <= def.reach && e.cd <= 0) {
            const wind = Math.round(def.wind * tellK);
            e.state = 'windup';
            e.t = wind;
            e.ax = dx / d;
            e.ay = dy / d;
            const h = this.addHazard(e.kind === 'grunt' ? 'arc' : 'ring', e.id, e.x, e.y, e.ax, e.ay, e.kind === 'grunt' ? 1.6 : 2.1, e.kind === 'grunt' ? 0.95 : 0, wind, def.dmg, 'hit');
            e.hz = h.id;
          } else if (d > def.reach * 0.8) {
            const v = this.pathDir(e);
            this.moveBody(e, v.x * def.speed * slow, v.y * def.speed * slow, 0.33);
          }
        } else if (e.kind === 'archer') {
          const see = this.los(e.x, e.y, p.x, p.y);
          if (see && e.cd <= 0 && d < 9) {
            const wind = Math.round(def.wind * tellK);
            e.state = 'windup';
            e.t = wind;
            e.ax = dx / d;
            e.ay = dy / d;
            const h = this.addHazard('line', e.id, e.x, e.y, e.ax, e.ay, this.rayLen(e.x, e.y, e.ax, e.ay, 10), 0.45, wind, def.dmg, 'arrow');
            e.hz = h.id;
          } else {
            const v = d < 3.5 ? this.pathDir(e, true) : !see || d > 6.5 ? this.pathDir(e) : { x: 0, y: 0 };
            this.moveBody(e, v.x * def.speed * slow, v.y * def.speed * slow, 0.33);
          }
        } else if (e.kind === 'caster') {
          if (e.cd <= 0 && d < 10) {
            const wind = Math.round(def.wind * tellK);
            e.state = 'windup';
            e.t = 4;
            // 落ちる輪は自分の今いる所（遅れて落ちる＝動けば外れる）
            const h = this.addHazard('ring', e.id, p.x, p.y, 0, 0, 1.3, 0, wind, def.dmg, 'hit');
            h.src = -e.id; // 呪い師が凍っても輪は落ちる
            e.cd = def.cd;
          } else {
            const v = d < 4 ? this.pathDir(e, true) : d > 7 ? this.pathDir(e) : { x: 0, y: 0 };
            this.moveBody(e, v.x * def.speed * slow, v.y * def.speed * slow, 0.33);
          }
        } else if (e.kind === 'boss') {
          this.bossThink(e, d, dx, dy, tellK, slow);
        }
      } else if (e.state === 'windup') {
        e.t--;
        if (e.t <= 0) {
          e.state = 'recover';
          e.t = Math.round(def.rec);
          e.cd = def.cd;
          e.hz = 0;
          if (e.kind === 'boss') {
            e.t = e.hp < e.maxHp * TUNE.bossRage ? 7 : 10;
          }
        }
      } else if (e.state === 'charge') {
        // 門番の突進: 向きへ走る
        const hit = this.moveBody(e, e.ax * 1.1, e.ay * 1.1, 0.8);
        if (hyp(p.x - e.x, p.y - e.y) < 1.1) this.hurt(Math.round(EN.boss.dmg * TUNE.dmgMul * TUNE.bossDmg), 'boss-charge');
        e.t--;
        if (hit || e.t <= 0) {
          e.state = 'recover';
          e.t = hit ? 16 : 10;
          if (hit) this.ev({ k: 'slam', x: e.x, y: e.y });
        }
      } else if (e.state === 'recover') {
        e.t--;
        if (e.t <= 0) e.state = 'move';
      }
    }
  }

  /** 門番の慣れ: 決まった間ごとに、一番多く受けた属性へ鎧を替える（属性を混ぜたビルドほど通る） */
  private bossAdaptTick(e: Enemy): void {
    if (TUNE.bossAdapt <= 0 || this.s.tick % TUNE.bossAdaptT !== 0) return;
    let best: string | null = null;
    let bv = 0;
    for (const [k, v] of Object.entries(e.adapt)) if (v > bv) [best, bv] = [k, v];
    if (best && best !== e.resist) this.ev({ k: 'resist', x: e.x, y: e.y, text: best, id: e.id });
    e.resist = best;
    e.adapt = {};
  }
  private bossThink(e: Enemy, d: number, dx: number, dy: number, tellK: number, slow: number): void {
    const s = this.s;
    const p = s.player;
    if (e.cd > 0) {
      const v = d > 3 ? this.pathDir(e) : { x: 0, y: 0 };
      this.moveBody(e, v.x * EN.boss.speed * slow, v.y * EN.boss.speed * slow, 0.8);
      return;
    }
    const rage = e.hp < e.maxHp * TUNE.bossRage;
    const kK = tellK * (rage ? TUNE.bossRageTell : 1);
    const act = e.seq % 4;
    e.seq++;
    if (act === 0 || act === 2) {
      // 突進: 線で予告して走る
      const wind = Math.round(10 * kK);
      e.state = 'windup';
      e.t = wind;
      e.ax = dx / d;
      e.ay = dy / d;
      const h = this.addHazard('line', e.id, e.x, e.y, e.ax, e.ay, this.rayLen(e.x, e.y, e.ax, e.ay, 12), 1.6, wind, 0, 'charge');
      e.hz = h.id;
      e.cd = Math.round(4 * TUNE.bossCd);
    } else if (act === 1) {
      // 輪を3つ（自分の所と前後）
      const wind = Math.round(12 * kK);
      e.state = 'windup';
      e.t = 5;
      const n = (rage ? 4 : 3) + TUNE.bossRings;
      for (let i = 0; i < n; i++) {
        const ox = i === 0 ? 0 : (this.rng() - 0.5) * 5;
        const oy = i === 0 ? 0 : (this.rng() - 0.5) * 4;
        const h = this.addHazard('ring', -e.id, p.x + ox, p.y + oy, 0, 0, 1.5, 0, wind + i * 3, 12 * TUNE.bossDmg, 'hit');
        h.src = -e.id;
      }
      e.cd = Math.round(14 * TUNE.bossCd);
    } else {
      // 雑兵を2体呼ぶ（怒ると3体）
      const n = rage ? 3 : 2;
      for (let i = 0; i < n; i++) {
        let x = 3;
        let y = 3;
        for (let t = 0; t < 20; t++) {
          x = 1.5 + randInt(this.rng, W - 2);
          y = 1.5 + randInt(this.rng, H - 3);
          if (!this.solidAt(x, y) && hyp(x - p.x, y - p.y) > 4) break;
        }
        s.spawnMarks.push({ x, y, kind: rage && i < TUNE.bossCasters ? 'caster' : 'grunt', t: 9 });
      }
      e.state = 'recover';
      e.t = 8;
      e.cd = Math.round(16 * TUNE.bossCd);
    }
  }

  private rayLen(x: number, y: number, ax: number, ay: number, max: number): number {
    for (let t = 0.25; t <= max; t += 0.25) if (this.solidAt(x + ax * t, y + ay * t)) return t;
    return max;
  }

  private addHazard(kind: Hazard['kind'], src: number, x: number, y: number, ax: number, ay: number, r: number, w: number, t: number, dmg: number, fire: Hazard['fire']): Hazard {
    const h: Hazard = { id: this.nextId++, kind, src, x, y, ax, ay, r, w, t, total: t, dmg: Math.round(dmg * TUNE.dmgMul), fire, wasIn: false };
    h.wasIn = inHazard(h, this.s.player.x, this.s.player.y, 0.25);
    this.s.hazards.push(h);
    return h;
  }

  private updateHazards(): void {
    const s = this.s;
    const p = s.player;
    const keep: Hazard[] = [];
    for (const h of s.hazards) {
      // 振りかぶった敵が死んだら消える（呪い師・門番の輪は残る）
      if (h.src > 0 && !s.enemies.some((e) => e.id === h.src && e.hp > 0)) continue;
      // 凍った敵の予告は進まない
      if (h.src > 0 && s.enemies.some((e) => e.id === h.src && e.frozen > 0)) {
        keep.push(h);
        continue;
      }
      h.t--;
      if (h.t > 0) {
        keep.push(h);
        continue;
      }
      if (h.fire === 'arrow') {
        s.shots.push({ id: this.nextId++, x: h.x + h.ax * 0.5, y: h.y + h.ay * 0.5, vx: h.ax * 0.75, vy: h.ay * 0.75, dmg: h.dmg, owner: 'enemy', life: 16, elem: null, lv: 0 });
      } else if (h.fire === 'charge') {
        const e = s.enemies.find((q) => q.id === h.src);
        if (e) {
          e.state = 'charge';
          e.t = Math.ceil(h.r / 1.1);
        }
      } else {
        const inside = inHazard(h, p.x, p.y, 0);
        if (inside && p.iframes <= 0) this.hurt(h.dmg, h.kind === 'ring' ? (h.src < 0 ? 'ring' : 'brute') : 'grunt');
        else if (h.wasIn || inHazard(h, p.x, p.y, 0.9)) {
          s.metrics.dodges++;
          this.ev({ k: 'dodge', x: p.x, y: p.y });
        }
        // 落ちる輪は敵にも当たる（呼び込むと得）
        if (h.kind === 'ring' && h.src < 0) for (const e of this.near(h.x, h.y, h.r)) if (e.kind !== 'boss' && e.kind !== 'caster') this.damage(e, 10, null, false);
        this.ev({ k: 'slam', x: h.x, y: h.y, v: h.kind === 'ring' ? h.r : 0 });
      }
    }
    s.hazards = keep;
  }

  private updateShots(): void {
    const s = this.s;
    const p = s.player;
    const keep = [];
    for (const sh of s.shots) {
      sh.x += sh.vx;
      sh.y += sh.vy;
      sh.life--;
      if (this.solidAt(sh.x, sh.y) || sh.life <= 0) {
        if (sh.owner === 'player' && sh.elem === 'fire') this.fireball(sh);
        continue;
      }
      if (sh.owner === 'enemy') {
        if (hyp(p.x - sh.x, p.y - sh.y) < 0.45) {
          if (p.iframes <= 0) {
            this.hurt(sh.dmg, 'archer');
            continue;
          }
        }
        keep.push(sh);
      } else {
        const e = s.enemies.find((q) => q.hp > 0 && hyp(q.x - sh.x, q.y - sh.y) < (q.kind === 'boss' ? 1 : 0.55));
        if (!e) {
          keep.push(sh);
          continue;
        }
        this.damage(e, sh.dmg, sh.elem, false);
        if (sh.elem === 'thunder') {
          const ts = this.near(e.x, e.y, 4).filter((o) => o !== e).slice(0, TUNE.lv3Form && sh.lv >= 3 ? 5 : 3);
          for (const o of ts) this.bolt(o, 10 * lvK(sh.lv), e.x, e.y);
          this.bolt(e, 6 * lvK(sh.lv), e.x, e.y - 2);
        } else if (sh.elem === 'fire') this.fireball(sh);
        else if (sh.elem === 'ice') {
          if (TUNE.iceDmg) this.damage(e, 10 * TUNE.iceDmg * lvK(sh.lv), 'ice', true);
          if (TUNE.lv3Form && sh.lv >= 3) {
            this.ev({ k: 'nova', x: e.x, y: e.y, v: 1.6 });
            for (const o of this.near(e.x, e.y, 1.6)) this.chill(o, 4, sh.lv);
          } else this.chill(e, 4, sh.lv);
        }
      }
    }
    s.shots = keep;
  }
  private fireball(sh: { x: number; y: number; lv: number }): void {
    const r = TUNE.lv3Form && sh.lv >= 3 ? 2.6 : 1.8;
    this.ev({ k: 'blast', x: sh.x, y: sh.y, v: r });
    for (const e of this.near(sh.x, sh.y, r)) {
      this.damage(e, 12 * lvK(sh.lv), 'fire', true);
      this.ignite(e, sh.lv);
    }
  }

  private updateFires(): void {
    const s = this.s;
    for (const f of s.fires) {
      f.t--;
      if (s.tick % 3 === 0) for (const e of this.near(f.x, f.y, 0.9)) this.ignite(e, f.lv);
    }
    s.fires = s.fires.filter((f) => f.t > 0);
  }

  private reap(): void {
    const s = this.s;
    const m = s.metrics;
    const fa = s.slots.attack;
    const pop = fa?.elem === 'fire' && l3(fa);
    for (const e of s.enemies) {
      if (e.hp > 0) continue;
      if (pop && e.burn > 0) {
        this.ev({ k: 'blast', x: e.x, y: e.y, v: 1.8 });
        for (const o of this.near(e.x, e.y, 1.8)) this.ignite(o, fa!.lv);
      }
      m.kills++;
      this.killTimes.push(s.tick);
      this.ev({ k: 'kill', x: e.x, y: e.y, id: e.id, text: e.kind });
      if (e.kind === 'boss') m.bossHpLeft = 0;
    }
    s.enemies = s.enemies.filter((e) => e.hp > 0);
    this.killTimes = this.killTimes.filter((t) => s.tick - t < 10);
    if (this.killTimes.length >= 3) {
      m.multiKills++;
      if (m.firstMulti < 0) m.firstMulti = s.tick;
      this.killTimes = [];
    }
    const boss = s.enemies.find((e) => e.kind === 'boss');
    if (boss) m.bossHpLeft = boss.hp / boss.maxHp;
  }

  private hurt(dmg: number, by: string): void {
    const s = this.s;
    const p = s.player;
    if (p.iframes > 0 || p.dashT > 0) return;
    const d = Math.round(dmg * (by === 'spike' ? 1 : 1));
    p.hp -= d;
    p.iframes = 6;
    p.hurtT = 4;
    s.metrics.dmgTaken += d;
    s.metrics.hitsTaken++;
    s.metrics.roomDmg[s.metrics.roomDmg.length - 1] += d;
    s.metrics.hurtBy[by] = (s.metrics.hurtBy[by] ?? 0) + d;
    this.ev({ k: 'hurt', x: p.x, y: p.y, v: d, text: by });
  }

  private playerDown(): void {
    const s = this.s;
    const p = s.player;
    if (p.revives > 0) {
      p.revives--;
      p.hp = Math.round(p.maxHp * 0.4);
      p.iframes = 15;
      s.metrics.revived = true;
      this.ev({ k: 'revive', x: p.x, y: p.y });
      return;
    }
    p.hp = 0;
    s.over = true;
    s.phase = 'over';
    s.metrics.diedRoom = s.room;
    this.finish();
  }

  private finish(): void {
    const s = this.s;
    s.metrics.build = SLOTS.map((k) => (s.slots[k] ? `${k}:${s.slots[k]!.elem}${s.slots[k]!.lv}` : `${k}:-`)).join(' ');
    s.metrics.shards = s.shardsRun;
  }

  private checkWave(): void {
    const s = this.s;
    if (s.phase !== 'fight' || s.enemies.length || s.spawnMarks.length) return;
    if (s.wave < s.waves) {
      this.planWave();
      return;
    }
    this.clearRoom();
  }

  private clearRoom(): void {
    const s = this.s;
    const m = s.metrics;
    m.cleared++;
    m.roomTicks.push(s.roomT);
    s.hazards = [];
    s.shots = [];
    s.shardsRun += 1;
    this.ev({ k: 'clear', x: 8, y: 6, v: s.room });
    if (s.boss) {
      m.win = true;
      s.shardsRun += 10;
      s.over = true;
      s.phase = 'over';
      this.finish();
      return;
    }
    const r = s.reward;
    const p = s.player;
    const eK = s.elite ? 1 : 0;
    if (r?.kind === 'boon' && r.elem) {
      s.offers = this.makeOffers(r.elem, eK);
      s.phase = 'pick';
      this.makeDoors();
      return;
    }
    if (r?.kind === 'heal') {
      const v = healAmount(p.hp, p.maxHp, eK > 0);
      const got = Math.min(v, p.maxHp - p.hp);
      p.hp += got;
      m.heals++;
      this.ev({ k: 'heal', x: p.x, y: p.y, v: got });
    } else if (r?.kind === 'forge') {
      p.power += TUNE.forge * (eK ? 1.6 : 1);
      m.forges++;
      this.ev({ k: 'forge', x: p.x, y: p.y, v: Math.round(TUNE.forge * (eK ? 1.6 : 1) * 100) });
    } else if (r?.kind === 'shards') {
      const v = 4 * (eK ? 2 : 1);
      s.shardsRun += v;
      this.ev({ k: 'shards', x: p.x, y: p.y, v });
    }
    this.makeDoors();
    s.phase = 'doors';
  }

  private makeOffers(elem: Elem, eliteK: number): Offer[] {
    const s = this.s;
    const order = [...SLOTS];
    for (let i = order.length - 1; i > 0; i--) {
      const j = randInt(this.rng, i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order.slice(0, 3).map((slot) => {
      const prev = s.slots[slot];
      const lv = Math.min(3, (prev?.elem === elem ? prev.lv + 1 : 1) + eliteK);
      // 取った後の枠で新しくそろう組み合わせ（上書きで崩れる物も考える）
      const after = { ...s.slots, [slot]: { elem, lv } };
      const newDuo = activeDuos(after, TUNE.duoNeed).find((d) => !s.duos.includes(d)) ?? null;
      return { slot, elem, lv, prev: prev ? { ...prev } : null, newDuo };
    });
  }

  private takeOffer(o: Offer): void {
    const s = this.s;
    const m = s.metrics;
    if (s.slots[o.slot] && s.slots[o.slot]!.elem !== o.elem) m.overwrites++;
    s.slots[o.slot] = { elem: o.elem, lv: o.lv } as SlotBoon;
    m.boons++;
    const before = s.duos;
    s.duos = activeDuos(s.slots, TUNE.duoNeed);
    m.duos = [...s.duos];
    const fresh = s.duos.filter((d) => !before.includes(d));
    if (fresh.length && m.firstDuo < 0 && TUNE.duoOn) m.firstDuo = s.tick;
    this.ev({ k: 'pick', x: s.player.x, y: s.player.y, text: `${o.slot}:${o.elem}${o.lv}` });
    for (const d of fresh) this.ev({ k: 'duo', x: s.player.x, y: s.player.y - 1, text: '組み合わせ ' + DUOS.find((q) => q.id === d)!.ja, v: 1 });
    s.offers = [];
    s.phase = 'doors';
  }

  private makeDoors(): void {
    const s = this.s;
    s.doors = s.nextDoors.length ? s.nextDoors : this.rollDoors();
    s.nextDoors = [];
    // 扉のマスは開ける
    for (const d of s.doors) s.tiles[1][d.x] = 0;
  }

  private rollDoors(): Door[] {
    const s = this.s;
    if (s.room >= TUNE.rooms) return [{ x: 8, reward: 'boon', elem: null, elite: false, boss: true }];
    const n = this.rng() < TUNE.door3P ? 3 : 2;
    const xs = n === 3 ? [3, 8, 12] : [5, 11];
    const used = new Set<string>();
    return xs.map((x) => {
      let r = this.rollReward();
      for (let t = 0; t < 6 && used.has(r.kind + r.elem); t++) r = this.rollReward();
      used.add(r.kind + r.elem);
      const elite = s.room >= 1 && this.rng() < TUNE.eliteP;
      return { x, reward: r.kind, elem: r.elem, elite, boss: false };
    });
  }

  private checkDoors(): void {
    const s = this.s;
    const p = s.player;
    if (p.y > 1.75) return;
    for (const d of s.doors) {
      if (Math.abs(p.x - (d.x + 0.5)) < 0.9) {
        this.enterRoom(d);
        return;
      }
    }
  }
}

/** 泉で戻る HP（elite は強い部屋）。描画の扉の字でも使う */
export function healAmount(hp: number, maxHp: number, elite: boolean): number {
  const v = (maxHp * TUNE.heal + Math.max(0, maxHp - hp) * TUNE.healMiss) * (elite ? 1.6 : 1);
  return Math.min(Math.round(v), Math.max(0, maxHp - hp));
}

/** 予告の範囲に (x,y) が入っているか（slack で広げる） */
export function inHazard(h: Hazard, x: number, y: number, slack: number): boolean {
  const dx = x - h.x;
  const dy = y - h.y;
  if (h.kind === 'ring') return hyp(dx, dy) <= h.r + slack;
  if (h.kind === 'arc') {
    const d = hyp(dx, dy);
    if (d > h.r + slack) return false;
    if (d < 0.5) return true;
    return (dx * h.ax + dy * h.ay) / d >= Math.cos(h.w + slack * 0.5);
  }
  const along = dx * h.ax + dy * h.ay;
  const side = Math.abs(dx * h.ay - dy * h.ax);
  return along >= -0.3 && along <= h.r + 0.3 && side <= h.w + slack;
}
