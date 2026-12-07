/**
 * 050-combat-oddsgate（オッズゲート — 確率つきの襲撃予報と一夜の柵）のロジック。描画から完全に分離した純TS。
 *
 * 1夜＝昼（柵を張る）＋夜（本隊が1本の道から来る）。昼の間、今夜の本隊がどの道から来るかの見込みが %
 * （「北70%・東20%・南10%」）で見える。予報は較正済み（「70%」と出た道から来るのは、そう出た夜の70%）。
 * 柵は門に重ねて張り、同じ門に重ねるほど1枚の耐久が減る（凹）。その日最初に張った道でない道の柵は高い（2本目の道）。
 * 柵は一夜で燃え尽きる（夜明けに片付く）。柵の無い道から来た本隊は拠点まで駆け込み、拠点の耐久を削る。
 */
import { mulberry32, randInt, type Rng } from './rng';
import type { Action, Dir, EnemyKind, EnemyState, FenceNext, FenceState, GameEvent, GameState, LaneId, Metrics, PlayerState } from './types';

/** 調整値（すべて --tune k=v で上書きできる） */
export type Tune = typeof TUNE;
export const TUNE = {
  /** 予報の見せ方 1＝確かな（来る道だけ100%）・2＝見えない・3＝確率つき（既定） */
  forecastMode: 3,
  /** 柵が使えるか（0 で柵なしの対照） */
  fenceOn: 1,
  nights: 10,
  dayLen: 150,
  nightLen: 260,
  startMoney: 30,
  baseMax: 100,
  /** 終わった時の拠点の耐久1あたりの点 */
  baseValue: 5,
  /** 柵の1枚目の耐久と、重ねるごとの倍率（凹） */
  fenceHp: 20,
  fenceDecay: 0.6,
  fenceMaxLayers: 4,
  /** その日最初に柵を張った道の柵の値段 */
  fenceCost: 10,
  /** 2本目以降の道の柵の値段 */
  splitCost: 20,
  /** 柵を叩いた敵が受ける棘のダメージ */
  thorn: 1,
  /** 柵を叩ける敵の数（前の列） */
  fenceHitters: 3,
  playerHp: 12,
  playerDmg: 3,
  playerAtkCd: 5,
  /** 1振りで斬れる敵の数（薙ぎ払い） */
  cleaveMax: 4,
  playerMoveCd: 2,
  playerRange: 1.5,
  playerRegen: 10,
  downTicks: 50,
  /** 本隊の雑兵の数 = raidBase + raidGrow × 夜 */
  raidBase: 6,
  raidGrow: 1.5,
  /** 本隊の重兵の数 = floor(夜 / bruteEvery) */
  bruteEvery: 3,
  raidStart: 30,
  raidGap: 2,
  /** ほかの道の小勢 = 1 + floor(夜 / sideEvery) */
  sideEvery: 4,
  gruntHp: 3,
  gruntSpeed: 0.25,
  gruntLeak: 2,
  gruntReward: 3,
  gruntFence: 1,
  gruntRate: 8,
  gruntHitPlayer: 1,
  bruteHp: 9,
  bruteSpeed: 0.12,
  bruteLeak: 6,
  bruteReward: 10,
  bruteFence: 4,
  bruteRate: 10,
  bruteHitPlayer: 3,
  /** v2: 本隊の大きさも予報に出す（1 で 夜ごとに sizeLo〜sizeHi 倍の5段、0 で常に1倍＝v0.1.0） */
  sizeOn: 1,
  sizeLo: 0.6,
  sizeHi: 1.6,
  /** v2: 本隊の一部が分隊として別の道から来る割合（0＝v0.1.0。分隊の道はほかの2本の見込みの比で選ぶ） */
  detachFrac: 0.4,
  /** v2: 分隊が湧く時刻の遅れ（tick、本隊の先頭から）と、分隊の雑兵の速さの倍率 */
  detachDelay: 60,
  detachSpeed: 1,
};

/** 版ごとの規則（--preset / ?preset=）。050v1 で v0.1.0 と同じランになる */
export const PRESETS: Record<string, Partial<Tune>> = {
  '050v1': { sizeOn: 0, detachFrac: 0, detachDelay: 0 },
};

export function applyPreset(name: string | null | undefined): void {
  if (!name) return;
  const p = PRESETS[name];
  if (!p) throw new Error(`unknown preset: ${name}`);
  Object.assign(TUNE, p);
}

export const W = 21;
export const H = 15;
export const CX = 10;
export const CY = 7;
/** 道の向き（拠点の中心から湧く所へ） */
export const LANE_VEC: { x: number; y: number }[] = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
];
export const SPAWN_D = 7;
export const GATE_D = 4;
/** 柵の前で止まる距離 */
export const STOP_D = 4.7;
/** 拠点に着く距離 */
export const BASE_D = 1.2;

const gateOf = (l: number) => ({ x: CX + LANE_VEC[l].x * GATE_D, y: CY + LANE_VEC[l].y * GATE_D });
const spawnOf = (l: number) => ({ x: CX + LANE_VEC[l].x * SPAWN_D, y: CY + LANE_VEC[l].y * SPAWN_D });

interface SpawnPlan {
  t: number;
  lane: LaneId;
  kind: EnemyKind;
  raid: boolean;
}

/** 夜ごとの予報（%）と本隊の道。プレイヤーの手に関係しない乱数だけで決める（条件どうしで同じ夜に同じ道） */
export function nightForecast(seed: number, night: number): { probs: number[]; lane: LaneId; size: number; detach: LaneId } {
  const r: Rng = mulberry32((seed * 7919 + night * 104729) ^ 0x5bd1e995);
  const fav = randInt(r, 3);
  const pf = [50, 60, 70, 80][randInt(r, 4)];
  const split = 0.2 + 0.6 * r();
  const o1 = Math.round(((100 - pf) * split) / 5) * 5;
  const o2 = 100 - pf - o1;
  const probs = [0, 0, 0];
  probs[fav] = pf;
  probs[(fav + 1) % 3] = o1;
  probs[(fav + 2) % 3] = o2;
  const u = r() * 100;
  const lane = (u < probs[0] ? 0 : u < probs[0] + probs[1] ? 1 : 2) as LaneId;
  // v2: ここから下の乱数は本隊の道の後に引く（v0.1.0 と同じ道・同じ%のまま）
  const steps = 5;
  const k = randInt(r, steps);
  const size = TUNE.sizeOn ? Math.round((TUNE.sizeLo + ((TUNE.sizeHi - TUNE.sizeLo) * k) / (steps - 1)) * 100) / 100 : 1;
  const a = ((lane + 1) % 3) as LaneId;
  const b = ((lane + 2) % 3) as LaneId;
  const pa = probs[a] / Math.max(1, probs[a] + probs[b]);
  const detach = r() < pa ? a : b;
  return { probs, lane, size, detach };
}

export class Game {
  readonly seed: number;
  tick = 0;
  night = 1;
  phase: 'day' | 'night' = 'day';
  phaseTick = 0;
  money: number;
  baseHp: number;
  player: PlayerState;
  enemies: EnemyState[] = [];
  fences: FenceState[];
  /** 今日最初に柵を張った道 */
  firstLane: LaneId | null = null;
  raidLane: LaneId | null = null;
  /** 今夜の本隊の道（湧く前から。state には湧いてから raidLane で出す） */
  private planLane: LaneId | null = null;
  over = false;
  events: GameEvent[] = [];
  private nextId = 1;
  private plan: SpawnPlan[] = [];
  private hitCd = new Map<number, number>();
  private regenT = 0;
  private nightLeaks = 0;
  m: Metrics;

  constructor(seed: number) {
    this.seed = seed;
    this.money = TUNE.startMoney;
    this.baseHp = TUNE.baseMax;
    this.player = { x: CX, y: CY + 1, hp: TUNE.playerHp, maxHp: TUNE.playerHp, face: 'down', moveCd: 0, atkCd: 0, down: 0 };
    this.fences = [0, 1, 2].map((l) => ({ lane: l as LaneId, layers: 0, hp: 0, maxHp: 0, spent: 0 }));
    this.m = {
      score: 0, money: 0, earned: 0, kills: 0, thornKills: 0, leaks: 0, baseDamage: 0,
      fencesBuilt: 0, fenceSpent: 0, fencesHit: 0, fencesWasted: 0, fencesSplit: 0,
      raidFencedNights: 0, fencedNights: 0, openLeakNights: 0, posHitNights: 0, downs: 0, nightsSurvived: 0, stolen: 0,
    };
  }

  get phaseLen(): number {
    return this.phase === 'day' ? TUNE.dayLen : TUNE.nightLen;
  }

  forecastFor(night: number): number[] | null {
    const f = nightForecast(this.seed, night);
    if (TUNE.forecastMode === 2) return null;
    if (TUNE.forecastMode === 1) return [0, 1, 2].map((l) => (l === f.lane ? 100 : 0));
    return f.probs;
  }

  /** 次の1枚の値段と耐久（state.fenceNext と同じ） */
  fenceNext(lane: LaneId): FenceNext {
    const f = this.fences[lane];
    const split = this.firstLane !== null && this.firstLane !== lane;
    const cost = split ? TUNE.splitCost : TUNE.fenceCost;
    const hp = Math.round(TUNE.fenceHp * Math.pow(TUNE.fenceDecay, f.layers));
    let why: string | null = null;
    if (!TUNE.fenceOn) why = '柵なしの対照';
    else if (this.phase !== 'day') why = '夜は張れない';
    else if (f.layers >= TUNE.fenceMaxLayers) why = `重ねられるのは${TUNE.fenceMaxLayers}枚まで`;
    else if (this.money < cost) why = `お金が足りない（¥${cost}）`;
    else if (hp <= 0) why = 'これ以上は効かない';
    return { lane, cost, hp, split, why };
  }

  /** プレイヤーが上か隣に立っている門（無ければ null） */
  gateNear(): LaneId | null {
    for (let l = 0; l < 3; l++) {
      const g = gateOf(l);
      if (Math.abs(g.x - this.player.x) <= 1 && Math.abs(g.y - this.player.y) <= 1) return l as LaneId;
    }
    return null;
  }

  step(action: Action): void {
    if (this.over) return;
    this.events = [];
    this.applyPlayer(action);
    if (this.phase === 'night') this.nightTick();
    this.regen();
    this.tick++;
    this.phaseTick++;
    if (this.phaseTick >= this.phaseLen) this.nextPhase();
    this.updateScore();
  }

  private updateScore(): void {
    this.m.money = this.money;
    this.m.score = this.money + this.baseHp * TUNE.baseValue;
  }

  private applyPlayer(a: Action): void {
    const p = this.player;
    if (p.moveCd > 0) p.moveCd--;
    if (p.atkCd > 0) p.atkCd--;
    if (p.down > 0) {
      p.down--;
      if (p.down === 0) p.hp = p.maxHp;
      return;
    }
    if (a.type === 'move') {
      p.face = a.dir;
      if (p.moveCd > 0) return;
      const dx = a.dir === 'left' ? -1 : a.dir === 'right' ? 1 : 0;
      const dy = a.dir === 'up' ? -1 : a.dir === 'down' ? 1 : 0;
      const nx = p.x + dx;
      const ny = p.y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
      p.x = nx;
      p.y = ny;
      p.moveCd = TUNE.playerMoveCd - 1;
    } else if (a.type === 'attack') {
      if (p.atkCd > 0) return;
      // 薙ぎ払い: 手の届く敵を全部斬る（柵の前に溜まった群れほど一振りの得が大きい）
      const hits = this.enemies.filter((e) => Math.hypot(e.x - p.x, e.y - p.y) <= TUNE.playerRange);
      p.atkCd = TUNE.playerAtkCd;
      let best: EnemyState | null = null;
      for (const e of hits) if (!best || e.d < best.d) best = e;
      this.events.push({ k: 'swing', x: best ? best.x : p.x, y: best ? best.y : p.y });
      if (best && best.x !== p.x) p.face = best.x > p.x ? 'right' : 'left';
      for (const e of hits.slice(0, TUNE.cleaveMax)) this.damage(e, TUNE.playerDmg, 'player');
    } else if (a.type === 'build') {
      const l = this.gateNear();
      if (l === null) return;
      const n = this.fenceNext(l);
      if (n.why) return;
      const f = this.fences[l];
      f.layers++;
      f.hp += n.hp;
      f.maxHp += n.hp;
      f.spent += n.cost;
      this.money -= n.cost;
      if (this.firstLane === null) this.firstLane = l;
      this.m.fencesBuilt++;
      this.m.fenceSpent += n.cost;
      if (n.split) this.m.fencesSplit++;
      this.events.push({ k: 'build', lane: l, cost: n.cost, hp: n.hp });
    }
  }

  private damage(e: EnemyState, dmg: number, by: 'player' | 'thorn'): void {
    e.hp -= dmg;
    const kill = e.hp <= 0;
    const reward = kill ? (e.kind === 'brute' ? TUNE.bruteReward : TUNE.gruntReward) : 0;
    if (kill) {
      this.money += reward;
      this.m.earned += reward;
      this.m.kills++;
      if (by === 'thorn') this.m.thornKills++;
      this.enemies = this.enemies.filter((x) => x !== e);
      this.hitCd.delete(e.id);
    }
    this.events.push({ k: 'hit', id: e.id, x: e.x, y: e.y, dmg, kill, reward, by });
  }

  private regen(): void {
    const p = this.player;
    if (p.down > 0 || p.hp >= p.maxHp) return;
    if (++this.regenT >= TUNE.playerRegen) {
      this.regenT = 0;
      p.hp++;
    }
  }

  private makePlan(): void {
    const n = this.night;
    const r = mulberry32((this.seed * 2654435761 + n * 40503) >>> 0);
    const nf = nightForecast(this.seed, n);
    const raid = nf.lane;
    this.planLane = raid;
    this.plan = [];
    const g = Math.floor((TUNE.raidBase + TUNE.raidGrow * n) * nf.size);
    const b = Math.floor((n / TUNE.bruteEvery) * nf.size);
    let t = TUNE.raidStart;
    const kinds: EnemyKind[] = [];
    for (let i = 0; i < g; i++) kinds.push('grunt');
    // 重兵は群れの後ろ半分に混ぜる
    for (let i = 0; i < b; i++) kinds.splice(Math.floor(kinds.length * (0.5 + 0.5 * ((i + 1) / (b + 1)))), 0, 'brute');
    // v2: 分隊（群れの後ろから detachFrac の割合の雑兵を、別の道へ同じ時刻に）
    const nDetach = Math.round(g * TUNE.detachFrac);
    let detached = 0;
    for (let i = kinds.length - 1; i >= 0 && detached < nDetach; i--) {
      if (kinds[i] !== 'grunt') continue;
      kinds.splice(i, 1);
      detached++;
    }
    let td = TUNE.raidStart + TUNE.detachDelay;
    for (let i = 0; i < detached; i++) {
      this.plan.push({ t: td, lane: nf.detach, kind: 'grunt', raid: true });
      td += TUNE.raidGap * 2;
    }
    for (const k of kinds) {
      this.plan.push({ t, lane: raid, kind: k, raid: true });
      t += TUNE.raidGap;
    }
    const side = 1 + Math.floor(n / TUNE.sideEvery);
    for (let l = 0; l < 3; l++) {
      if (l === raid) continue;
      if (detached > 0 && l === nf.detach) continue;
      for (let i = 0; i < side; i++) this.plan.push({ t: 40 + randInt(r, 140), lane: l as LaneId, kind: 'grunt', raid: false });
    }
    this.plan.sort((a, c) => a.t - c.t || a.lane - c.lane);
  }

  private nightTick(): void {
    // 湧く
    while (this.plan.length && this.plan[0].t <= this.phaseTick) {
      const s = this.plan.shift()!;
      const brute = s.kind === 'brute';
      const hp = brute ? TUNE.bruteHp : TUNE.gruntHp;
      const e: EnemyState = { id: this.nextId++, kind: s.kind, lane: s.lane, d: SPAWN_D, x: 0, y: 0, hp, maxHp: hp, blocked: false, raid: s.raid };
      this.place(e);
      this.enemies.push(e);
      if (s.raid && this.raidLane === null && s.lane === this.planLane) this.raidLane = s.lane;
      this.events.push({ k: 'spawn', lane: s.lane, raid: s.raid });
    }
    // 歩く・柵で止まる・拠点に着く
    const atFence: EnemyState[][] = [[], [], []];
    for (const e of [...this.enemies]) {
      const f = this.fences[e.lane];
      const speed = e.kind === 'brute' ? TUNE.bruteSpeed : TUNE.gruntSpeed * (e.raid && e.lane !== this.planLane ? TUNE.detachSpeed : 1);
      const fenceUp = f.hp > 0;
      let nd = e.d - speed;
      e.blocked = false;
      if (fenceUp && e.d >= STOP_D - 1e-9 && nd < STOP_D) {
        nd = STOP_D;
        e.blocked = true;
      }
      e.d = nd;
      this.place(e);
      if (e.blocked) atFence[e.lane].push(e);
      if (e.d <= BASE_D) {
        const dmg = e.kind === 'brute' ? TUNE.bruteLeak : TUNE.gruntLeak;
        // 拠点の耐久が尽きた後は、着いた敵が蓄えを荒らす（耐久1あたり¥baseValue）。拠点が落ちて終わる崖は作らない
        const over = Math.max(0, dmg - this.baseHp);
        this.baseHp = Math.max(0, this.baseHp - dmg);
        if (over > 0) {
          const lost = Math.min(this.money, over * TUNE.baseValue);
          this.money -= lost;
          this.m.stolen += lost;
        }
        this.m.leaks++;
        this.m.baseDamage += dmg;
        if (e.raid) this.nightLeaks++;
        this.enemies = this.enemies.filter((x) => x !== e);
        this.hitCd.delete(e.id);
        this.events.push({ k: 'leak', x: e.x, y: e.y, dmg, kind: e.kind });
      }
    }
    // 柵を叩く（前の列だけ）・棘
    for (let l = 0; l < 3; l++) {
      const f = this.fences[l];
      const list = atFence[l].sort((a, b) => a.id - b.id).slice(0, TUNE.fenceHitters);
      for (const e of list) {
        if (f.hp <= 0) break;
        const cd = this.hitCd.get(e.id) ?? 0;
        if (cd > 0) continue;
        const brute = e.kind === 'brute';
        const dmg = brute ? TUNE.bruteFence : TUNE.gruntFence;
        f.hp = Math.max(0, f.hp - dmg);
        this.hitCd.set(e.id, brute ? TUNE.bruteRate : TUNE.gruntRate);
        this.events.push({ k: 'fenceHit', lane: l as LaneId, dmg });
        if (f.hp <= 0) this.events.push({ k: 'fenceBreak', lane: l as LaneId });
        if (TUNE.thorn > 0) this.damage(e, TUNE.thorn, 'thorn');
      }
    }
    // 歩いている敵は隣のプレイヤーを叩く
    const p = this.player;
    for (const e of this.enemies) {
      const cd = this.hitCd.get(e.id) ?? 0;
      if (cd > 0) {
        this.hitCd.set(e.id, cd - 1);
        continue;
      }
      if (e.blocked || p.down > 0) continue;
      if (Math.hypot(e.x - p.x, e.y - p.y) > 1.05) continue;
      const brute = e.kind === 'brute';
      const dmg = brute ? TUNE.bruteHitPlayer : TUNE.gruntHitPlayer;
      p.hp -= dmg;
      this.hitCd.set(e.id, brute ? TUNE.bruteRate : TUNE.gruntRate);
      this.events.push({ k: 'playerHit', dmg });
      if (p.hp <= 0) {
        p.hp = 0;
        p.down = TUNE.downTicks;
        p.x = CX;
        p.y = CY + 1;
        this.m.downs++;
        this.events.push({ k: 'down' });
      }
    }
  }

  private place(e: EnemyState): void {
    const v = LANE_VEC[e.lane];
    e.x = CX + v.x * e.d;
    e.y = CY + v.y * e.d;
  }

  private nextPhase(): void {
    this.phaseTick = 0;
    if (this.phase === 'day') {
      this.phase = 'night';
      this.nightLeaks = 0;
      this.makePlan();
      const raid = nightForecast(this.seed, this.night).lane;
      const fc = this.forecastFor(this.night);
      // 日暮れの時点での張り方と立ち位置を数える
      const built = this.fences.reduce((a, f) => a + f.layers, 0);
      if (built > 0) this.m.fencedNights++;
      for (const f of this.fences) {
        if (f.lane === raid) this.m.fencesHit += f.layers;
        else this.m.fencesWasted += f.layers;
      }
      if (this.fences[raid].layers > 0) this.m.raidFencedNights++;
      const g = gateOf(raid);
      if (Math.abs(g.x - this.player.x) + Math.abs(g.y - this.player.y) <= 3) this.m.posHitNights++;
      this.events.push({ k: 'dusk', raidLane: raid, prob: fc ? fc[raid] : null });
    } else {
      const raid = this.raidLane;
      const fenced = raid !== null && this.fences[raid].layers > 0;
      if (!fenced && this.nightLeaks > 0) this.m.openLeakNights++;
      this.events.push({ k: 'dawn', night: this.night, fenced, leaked: this.nightLeaks });
      // 残った敵は朝日で逃げる。柵は燃え尽きる
      this.enemies = [];
      this.hitCd.clear();
      for (const f of this.fences) {
        f.layers = 0;
        f.hp = 0;
        f.maxHp = 0;
        f.spent = 0;
      }
      this.firstLane = null;
      this.raidLane = null;
      this.player.hp = this.player.maxHp;
      if (this.player.down > 0) this.player.down = 1;
      if (this.baseHp > 0) this.m.nightsSurvived++;
      this.phase = 'day';
      this.night++;
      if (this.night > TUNE.nights) {
        this.night = TUNE.nights;
        this.over = true;
      }
    }
  }

  getState(): GameState {
    return {
      seed: this.seed,
      tick: this.tick,
      night: this.night,
      nights: TUNE.nights,
      phase: this.phase,
      phaseTick: this.phaseTick,
      phaseLen: this.phaseLen,
      money: this.money,
      baseHp: this.baseHp,
      baseMax: TUNE.baseMax,
      player: { ...this.player },
      enemies: this.enemies.map((e) => ({ ...e })),
      fences: this.fences.map((f) => ({ ...f })),
      fenceNext: [0, 1, 2].map((l) => this.fenceNext(l as LaneId)),
      forecast: this.forecastFor(this.night),
      forecastMode: TUNE.forecastMode === 1 ? 'sure' : TUNE.forecastMode === 2 ? 'hidden' : 'odds',
      raidSize: TUNE.forecastMode === 2 ? null : nightForecast(this.seed, this.night).size,
      detachFrac: TUNE.detachFrac,
      raidLane: this.raidLane,
      gates: [0, 1, 2].map(gateOf),
      spawns: [0, 1, 2].map(spawnOf),
      center: { x: CX, y: CY },
      w: W,
      h: H,
      fenceOn: !!TUNE.fenceOn,
      events: this.events.slice(),
      over: this.over,
      metrics: { ...this.m },
    };
  }
}

export type { Dir };
