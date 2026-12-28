import { mulberry32, type Rng } from './rng';
import type { Action, Cell, GameEvents, GameState, Metrics, Outpost, Player } from './types';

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
}

export const RING_NAME = ['拠点', '土', '粘土', '石', '硬岩', '黒岩', '岩盤'];
/** 掘れる一番外の輪・岩盤の番号 */
export const MAX_RING = 5;
export const BEDROCK = 6;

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
/** 輪 ring の壁（ore なら鉱石）を割る打数 */
export function hitsFor(ring: number, ore: boolean, tier: number, skill: number): number {
  const hp = wallHp(ring) * (ore ? TUNE.oreHp : 1);
  return Math.max(1, Math.ceil(hp / hitDmg(tier, skill, ring) - 1e-9));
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
export function ringRate(ring: number, tier: number, skill: number, depotR: number[], oreLeft: number): number {
  if (oreLeft <= 0) return 0;
  const mid = ringMid(ring);
  let d = Infinity;
  for (const r of depotR) d = Math.min(d, Math.abs(mid - r));
  const walk = 2 * d * (1 + TUNE.carry * TUNE.bag * 0.5);
  const cost = hitsFor(ring, true, tier, skill) + WALLS_PER_ORE * hitsFor(ring, false, tier, skill) + walk / TUNE.bag;
  return (100 * oreYen(ring)) / cost;
}

function emptyEv(): GameEvents {
  return { hits: [], deposits: [], skillUp: null, forged: null, placed: null, bagFull: false, enteredRing: 0, ended: null, lowStamina: false, denied: null, ringDone: 0 };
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
    return [0, 1, 2, 3, 4, 5].map((r) => (r === 0 ? 0 : hitsFor(r, ore, tier, p.skill)));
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
    else if (a.type === 'outpost') this.placeOutpost();
    else if (a.type === 'move' && p.cd <= 0) {
      const dx = Math.sign(a.dx);
      const dy = dx ? 0 : Math.sign(a.dy);
      if (dx || dy) this.moveOrHit(dx, dy);
    }
    this.deposit();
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
    if (c === 3 || c === 4) return;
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
    // 壁・鉱石を叩く
    const ore = c === 2;
    if (ore && p.bag.length >= TUNE.bag) {
      this.ev.bagFull = true;
      return;
    }
    const r = this.ring[i];
    const dmg = hitDmg(p.tier, p.skill, r);
    this.hp[i] -= dmg;
    p.cd = TUNE.swingTicks;
    p.stamina--;
    p.target = { x: nx, y: ny };
    this.m.hits++;
    this.m.hitsByRing[r]++;
    p.xp++;
    const broke = this.hp[i] <= 1e-9;
    const left = broke ? 0 : Math.ceil(this.hp[i] / dmg - 1e-9);
    this.ev.hits.push({ x: nx, y: ny, left, broke, ring: r, ore, dmg });
    if (broke) {
      this.cell[i] = 0;
      this.hp[i] = 0;
      p.target = null;
      this.m.wallsByRing[r]++;
      if (ore) {
        p.bag.push(r);
        this.m.oreByRing[r]++;
        this.oreLeft[r]--;
        if (this.oreLeft[r] === 0) this.ev.ringDone = r;
        if (p.bag.length >= TUNE.bag) this.ev.bagFull = true;
      }
      this.recalcHome();
    }
    const ns = skillOf(p.xp);
    if (ns !== p.skill) {
      const before = this.hitsTable(false);
      p.skill = ns;
      this.m.skill = ns;
      this.ev.skillUp = { skill: ns, hitsBefore: before, hitsAfter: this.hitsTable(false) };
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
    return [0, 1, 2, 3, 4, 5].map((r) => (r === 0 || (r === 5 && TUNE.r5 <= TUNE.r4) ? 0 : ringRate(r, tier, this.player.skill, dr, this.oreLeft[r])));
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
