/**
 * 044-building-rainring のゲームロジック（純TS、描画なし）。042-building-shiftring v0.3.0 からフォーク。
 *
 * 044 の主題: 042 の「夜ごとに来る辺が変わり昼に見える」＋「辺ごとに違う地盤（mixed）」に、**夜ごとに1辺に雨が降る**を足す。
 * 雨の辺はその夜だけ湿地（自由長の上限3・射手は6マスで止まる）になり、晴れれば元の地盤に戻る。雨の辺は昼のうちに見える（weather=rain）。
 * 梁の材5本を「敵の来る辺（壁）」と「雨の辺（支え）」のどちらへ回すかを毎夜決め直す。weather=still は 042 と全く同じ。
 *
 * 以下は 042 の説明:
 *
 * 042 の主題: 敵の来る辺（北・東・南・西のどれか1辺）が夜ごとに変わる。梁の材は beamMax 本だけで、
 * 来る辺を編むには前の辺の梁を外して架け替える（材は戻るがお金は戻らない。外すと塔の自由長が伸びて折れうる）。
 * 向きの変わり方（fixed=変わらない・seen=昼に次の夜が見える・hidden=夜まで見えない）と地盤が条件。
 *
 * 以下は 040 から引き継いだ規則:
 * 拠点を囲む8つの台座に塔を積み、隣の台座どうしを梁で結ぶ。
 * - 塔は高いほど射程が長い。ただし地盤で決まる「自由長の上限」を超えて積むと、夜の突風で上の段が折れうる
 * - 梁は2塔の低い方の高さに架かり、両塔の自由長をその高さから数え直す（さらに上へ積める）。
 *   梁は拠点を囲む輪の1辺でもあり、横切ろうとする敵を止める（敵は梁を叩いて壊す）
 * - 敵の来る向き（北だけ／北と南／全周）と地盤（岩／土／湿地）が条件。スコアは守りの稼ぎ（撃破報酬−荒らされた額）
 */
import { mulberry32, type Rng } from './rng';
import type { Action, BeamState, EnemyState, GameState, Ground, Metrics, ShiftMode, SideGround, TowerState, Weather } from './types';

export const TUNE = {
  dayTicks: 500,
  nightTicks: 500,
  days: 6,
  /** 042: 50→150、収入 0.1→0.3（塔を高さ＝威力にしたので、6夜で1本おきの編みに届く経済にする。v0.1.0 の調整） */
  startGold: 150,
  incomePerTick: 0.3,
  bounty: 5,
  /** 撃破報酬の夜ごとの上乗せ（夜n の報酬 = bounty + bountyPerNight×(n−1)。0=毎夜同じ） */
  bountyPerNight: 0,
  /** 梁の材の数（同時に架けられる梁の本数）。042 新規 */
  beamMax: 5,
  /** 梁を外す作業のtick。042 新規 */
  unbeamTicks: 20,
  /** 梁を外した時に戻るお金（梁の費用に対する割合、0=戻らない）。042 新規。v0.2.0 で 0→0.5（80シードで見る型が hidden でも同等以上、大差の全勝 8→6/9） */
  unbeamRefund: 0.5,
  /** 向きが変わる時に反対の辺へ行く重み（隣の辺2つはそれぞれ1。1=3辺から一様）。042 新規 */
  oppositeWeight: 1,
  plunder: 15,
  enemyBase: 10,
  enemyPerNight: 4,
  enemyHp0: 3,
  /** 042: 2→2.5（収入を上げた分、夜6の敵の体力 3+2.5×5=15.5） */
  enemyHpPerNight: 2.5,
  enemySpeed: 0.08,
  spawnWindow: 300,
  spawnR: 9.5,
  /** 射手の割合（出現ごとに抽選） */
  archerShare: 0.15,
  /** 夜ごとの射手の割合の振れ（奇数夜は −、偶数夜は ＋。0=毎夜同じ） */
  archerSwing: 0,
  /** 振れ方: 0=奇数夜は少なく偶数夜は多く、1=夜ごとにシードで抽選、2=ランごとに1回抽選（±archerSwing の一様。2は最初から見える） */
  archerMode: 0,
  /** 射手が止まる拠点からの距離 */
  siegeR: 7,
  /** 湿地での射手の止まる距離（足場が悪く近くに寄る。0=siegeR と同じ） */
  siegeRMarsh: 6,
  archerShotTicks: 20,
  /** 射手の1発で拠点が失う額 */
  archerPlunder: 1,
  /** 射手はこの距離以内に梁があれば梁を撃つ */
  archerBeamReach: 3,
  /** one/two の出現角の幅（ラジアン、片側） */
  spawnSpread: 0.6,
  fireTicks: 10,
  /** 塔の1発の威力 = dmgBase + dmgPerH×高さ（040 は 1 と 0＝高さは射程だけ。042 は高さ＝威力: 高さ4で1、8で2）。042 新規 */
  dmgBase: 0,
  dmgPerH: 0.25,
  /** 042: 射程 1.5+0.9h → 2.5+0.25h（高い塔でも反対の辺へは届かない＝来る辺の塔だけが戦う） */
  rangeBase: 2.5,
  rangePerH: 0.25,
  baseRange: 2.5,
  raiseBase: 10,
  raisePerH: 3,
  raiseTicks: 20,
  beamBase: 15,
  beamPerH: 3,
  beamTicks: 30,
  beamHpBase: 20,
  beamHpPerH: 5,
  beamHitTicks: 10,
  slenderRock: 5,
  slenderSoil: 4,
  slenderMarsh: 3,
  gustK: 1,
  /** 折れた段が隣の梁に落ちる: 失った1段あたり、両隣の梁の最大耐久のこの割合を削る（0=無し） */
  fallBeamDmg: 0,
  /** 梁が壊された時、その場で折れの判定をする強さ（040 は 1）。042 新規 */
  breakK: 1,
  /** 輪の内側に入った歩兵は拠点でなく一番近い塔へ行って叩き、この回数で1段崩す（0=無し＝v0.1.0 と同じく拠点へ）。042 v0.2.0 で採用（3/5/2/4・敵の数6・足0.11 を20シードで比較） */
  towerHits: 3,
  /** 内側の歩兵が塔を叩く間隔（tick） */
  towerHitTicks: 10,
  /** 雨の降る夜の割合（降る夜は4辺から一様に1辺）。044 新規 */
  rainChance: 0.75,
  /** 雨の辺の台座（角を含む）の自由長の上限（3＝湿地と同じ）。044 新規 */
  rainLimit: 3,
  /** 雨で上限が下がった塔が折れる時、上限よりさらに余分に崩れる段数（ぬかるみで足元から崩れる。0=上限まで、99=梁の高さまで全部）。
   *  044 v0.1.0: 0→99（40シードで 0 は雨を見ない型が見る型より上＝雨が効かず、2 は seen/rain で altShift の全勝、99 は全勝なし。3 は 99 と同じ） */
  rainDrop: 99,
  /** 雨の辺の選び方（044 v0.2.0）: 0=4辺から一様（v0.1.0）、1=その夜の来る辺以外の3辺から（壁と支えが重ならない） */
  rainAvoid: 0,
  /** 雨の降る辺の数（044 v0.2.0）: 1（v0.1.0）か2（2辺目は1辺目と別の辺。rainAvoid=1 なら来る辺とも別）。
   *  v0.2.0 で 1→2（rainCheck 1 と組で採用。80シード×2組で見える・雨の1位が組で入れ替わり、見える−見えないが +22〜46点） */
  rainSides: 2,
  /** 雨の夜の始まりに、雨で上限を超えた塔の折れの判定をする（044 v0.2.0）: 0=しない（突風を待つ、v0.1.0）、1=夜の始まりに強さ1で判定。
   *  v0.2.0 で 0→1（昼のうちに支えないと間に合わない＝昼に見える値打ち） */
  rainCheck: 1,
  gustMin: 0.6,
  gustMax: 1.4,
  maxH: 12,
};
export type Tune = typeof TUNE;
const DEFAULT_TUNE: Tune = { ...TUNE };

export function setTune(patch: Partial<Tune>): void {
  Object.assign(TUNE, DEFAULT_TUNE, patch);
}

export const W = 17;
export const H = 17;
export const BASE_X = 8;
export const BASE_Y = 8;
/** 台座（時計回り、左上から）。隣どうしは3マス離れ、8辺で拠点を囲む正方形になる */
export const PLOTS: ReadonlyArray<[number, number]> = [
  [5, 5],
  [8, 5],
  [11, 5],
  [11, 8],
  [11, 11],
  [8, 11],
  [5, 11],
  [5, 8],
];
/** 辺 k（0=北 1=東 2=南 3=西）の台座3つと梁の辺2つ（角の台座は隣の辺と共有） */
export function sidePlots(k: number): number[] {
  return [2 * k, 2 * k + 1, (2 * k + 2) % 8];
}
export function sideEdges(k: number): number[] {
  return [2 * k, 2 * k + 1];
}
export const SIDE_JA = ['北', '東', '南', '西'];
/** 044: 向きは固定と見えるだけ（hidden は 042 で対照と分かった。GameOptions で指定はできる） */
export const MODES: ShiftMode[] = ['fixed', 'seen'];
export const WEATHERS: Weather[] = ['still', 'rain'];
export const GROUNDS: Ground[] = ['rock', 'soil', 'marsh', 'mixed'];
const SIDE_GROUNDS: SideGround[] = ['rock', 'soil', 'marsh'];

/** 4辺の地盤。mixed は岩・土・湿地を必ず1辺ずつ含み、残り1辺はシードで抽選して並べ替える（他の乱数と独立）。042 v0.3.0 */
export function sideGrounds(seed: number, ground: Ground): SideGround[] {
  if (ground !== 'mixed') return [ground, ground, ground, ground];
  const r = mulberry32(seed * 1543 + 29);
  const a: SideGround[] = [...SIDE_GROUNDS, SIDE_GROUNDS[Math.floor(r() * 3)]];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
/**
 * 6夜の雨の辺（空=晴れ、1〜2辺）。他の乱数と独立（weather=still でも乱数は消費しない＝042 と同じ）。
 * sides=6夜の来る辺（rainAvoid=1 で来る辺を避ける）。rainAvoid=0・rainSides=1 は v0.1.0 と同じ並び
 */
export function rainSequence(seed: number, nights: number, sides: number[] = []): number[][] {
  const r = mulberry32(seed * 6007 + 41);
  const out: number[][] = [];
  for (let n = 0; n < nights; n++) {
    const u = r();
    const v = r();
    const avoid = TUNE.rainAvoid > 0 && sides[n] !== undefined ? sides[n] : -1;
    const pool = [0, 1, 2, 3].filter((k) => k !== avoid);
    const k = pool[Math.floor(v * pool.length)];
    const list = [k];
    if (TUNE.rainSides >= 2) {
      const rest = pool.filter((x) => x !== k);
      list.push(rest[Math.floor(r() * rest.length)]);
      list.sort((a, b) => a - b);
    }
    out.push(u < TUNE.rainChance ? list : []);
  }
  return out;
}
/** 雨の辺 rain（-1=晴れ）を湿地にした4辺の地盤（射手の止まる距離に使う） */
export function rainedGrounds(sg: SideGround[], rain: number[]): SideGround[] {
  return sg.map((g, k) => (rain.includes(k) ? 'marsh' : g));
}
/** 雨の夜の台座ごとの上限: 雨の辺の3台座（角を含む）は rainLimit 以下 */
export function rainLimits(sg: SideGround[], rain: number[]): number[] {
  const l = plotLimits(sg);
  for (const k of rain) for (const p of sidePlots(k)) l[p] = Math.min(l[p], TUNE.rainLimit);
  return l;
}
/**
 * 044 v0.2.0「支えか壁かを選ぶ夜」の判定: 来る辺の2本の梁と、雨で上限を超える塔の支え（その塔に架けられる高さの梁）を
 * 全部架けるのに要る梁の最小本数（塔の高さだけで決まる＝今どこに梁が架かっているかには依らない）
 */
export function needBeams(heights: number[], limits: number[], bases: number[], side: number): number {
  const wall = side >= 0 ? sideEdges(side) : [];
  const need: Array<[number, number]> = [];
  for (let i = 0; i < 8; i++) if (limits[i] < bases[i] && heights[i] > limits[i]) need.push([i, heights[i] - limits[i]]);
  let best = 99;
  for (let m = 0; m < 256; m++) {
    let ok = wall.every((e) => m & (1 << e));
    if (!ok) continue;
    for (const [i, req] of need) {
      const can = [i, (i + 7) % 8].some((e) => m & (1 << e) && Math.min(heights[e], heights[(e + 1) % 8]) >= req);
      // 架けても支えきれない塔は数えない
      const any = [i, (i + 7) % 8].some((e) => Math.min(heights[e], heights[(e + 1) % 8]) >= req);
      if (any && !can) ok = false;
    }
    if (!ok) continue;
    let c = 0;
    for (let e = 0; e < 8; e++) if (m & (1 << e)) c++;
    best = Math.min(best, c);
  }
  return best;
}
/** 台座ごとの自由長の上限: 辺の真ん中はその辺の地盤、角は両辺の小さい方 */
export function plotLimits(sg: SideGround[]): number[] {
  const out: number[] = [];
  for (let k = 0; k < 4; k++) {
    out.push(Math.min(slenderOf(sg[k]), slenderOf(sg[(k + 3) % 4])));
    out.push(slenderOf(sg[k]));
  }
  return out;
}

export interface GameOptions {
  mode?: ShiftMode;
  ground?: Ground;
  /** 044: 天気（省略時はシードで決める。042 と同じにするなら 'still'） */
  weather?: Weather;
}

/** シードから6夜の辺の並びを作る（fixed・seen・hidden で同じ乱数＝同じシードなら最初の夜は同じ、seen と hidden は全く同じ並び） */
export function sideSequence(seed: number, mode: ShiftMode, nights: number): number[] {
  const r = mulberry32(seed * 31337 + 11);
  const first = Math.floor(r() * 4);
  const out = [first];
  for (let n = 1; n < nights; n++) {
    const prev = out[n - 1];
    const wo = TUNE.oppositeWeight;
    const u = r() * (2 + wo);
    const step = u < 1 ? 1 : u < 2 ? 3 : 2;
    out.push(mode === 'fixed' ? first : (prev + step) % 4);
  }
  return out;
}

export function slenderOf(g: Ground): number {
  if (g === 'mixed') return TUNE.slenderMarsh;
  return g === 'rock' ? TUNE.slenderRock : g === 'soil' ? TUNE.slenderSoil : TUNE.slenderMarsh;
}
/** 夜n の撃破報酬 */
export function bountyOf(day: number): number {
  return TUNE.bounty + TUNE.bountyPerNight * (day - 1);
}
/** 射手が止まる拠点からの距離（地盤で変わる） */
export function siegeROf(g: Ground | SideGround): number {
  return g === 'marsh' && TUNE.siegeRMarsh > 0 ? TUNE.siegeRMarsh : TUNE.siegeR;
}
export function rangeOf(h: number): number {
  return h <= 0 ? 0 : TUNE.rangeBase + TUNE.rangePerH * h;
}
export function dmgOf(h: number): number {
  return TUNE.dmgBase + TUNE.dmgPerH * h;
}
export function raiseCost(newH: number): number {
  return TUNE.raiseBase + TUNE.raisePerH * newH;
}
export function beamCost(h: number): number {
  return TUNE.beamBase + TUNE.beamPerH * h;
}

function segCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0) || d1 === 0 || d2 === 0) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

export class Game {
  readonly seed: number;
  over = false;
  private s: GameState;
  private spawnRng: Rng;
  private gustRng: Rng;
  private fallRng: Rng;
  private mixRng: Rng;
  private runMix = 0;
  private sides: number[] = [];
  private rains: number[][] = [];
  private baseLimits: number[] = [];
  private spawnQueue: Array<{ at: number; x: number; y: number; archer: boolean }> = [];
  private nextId = 1;
  private baseCd = 0;

  constructor(seed: number, opts: GameOptions = {}) {
    this.seed = seed;
    this.spawnRng = mulberry32(seed * 2654435761);
    this.gustRng = mulberry32(seed * 40503 + 17);
    this.fallRng = mulberry32(seed * 97 + 5);
    this.mixRng = mulberry32(seed * 7919 + 3);
    this.runMix = this.mixRng() * 2 - 1;
    // 条件を指定しなければシードで決める（人が遊ぶ時に毎回違う条件になる）
    // 044: 人が遊ぶ時は地盤はいつも辺ごとに違う（mixed）、向き＝seed の偶奇、天気＝⌊seed÷2⌋ の偶奇
    const mode = opts.mode ?? MODES[seed % 2];
    const ground = opts.ground ?? 'mixed';
    const weather = opts.weather ?? WEATHERS[Math.floor(seed / 2) % 2];
    this.sides = sideSequence(seed, mode, TUNE.days);
    this.rains = weather === 'still' ? Array.from({ length: TUNE.days }, () => []) : rainSequence(seed, TUNE.days, this.sides);
    const sg = sideGrounds(seed, ground);
    const limits = plotLimits(sg);
    this.baseLimits = limits;
    const nextLim = weather === 'rain' ? rainLimits(sg, this.rains[0]) : limits;
    const metrics: Metrics = {
      score: 0,
      gold: TUNE.startGold,
      earned: 0,
      income: 0,
      bounty: 0,
      spent: 0,
      plunder: 0,
      arrowLoss: 0,
      kills: 0,
      leaks: 0,
      fled: 0,
      spawned: 0,
      collapses: 0,
      lostLevels: 0,
      beamBreaks: 0,
      beamsBuilt: 0,
      raises: 0,
      heldTicks: 0,
      maxH: 0,
      sumH: 0,
      unbeams: 0,
      facedNights: 0,
      shifts: 0,
      chewed: 0,
      innerTicks: 0,
      rainNights: 0,
      rainLost: 0,
      dryNights: 0,
      squeezeNights: 0,
      rainBreaks: 0,
      wallMissNights: 0,
      coverMissNights: 0,
      choseNights: 0,
    };
    const towers: TowerState[] = PLOTS.map(([x, y], id) => ({ id, x, y, h: 0, beamTop: 0, free: 0, limit: limits[id], base: limits[id], nextLimit: nextLim[id], over: 0, range: 0, cooldown: 0, aim: -Math.PI / 2, chew: 0 }));
    const beams: BeamState[] = PLOTS.map((_, edge) => ({ edge, a: edge, b: (edge + 1) % 8, h: 0, hp: 0, maxHp: 0 }));
    this.s = {
      tick: 0,
      maxTicks: (TUNE.dayTicks + TUNE.nightTicks) * TUNE.days,
      seed,
      day: 1,
      night: false,
      phaseLeft: TUNE.dayTicks,
      mode,
      side: -1,
      nextSide: mode === 'hidden' ? -1 : this.sides[0],
      ground,
      beamMax: TUNE.beamMax,
      beamsUp: 0,
      archerShare: TUNE.archerMode === 2 ? Math.max(0, Math.min(1, TUNE.archerShare + TUNE.archerSwing * this.runMix)) : TUNE.archerShare,
      slender: Math.min(...limits),
      sideGround: sg,
      weather,
      rainSide: -1,
      rainSides: [],
      nextRain: weather === 'rain' ? (this.rains[0][0] ?? -1) : -1,
      nextRains: weather === 'rain' ? [...this.rains[0]] : [],
      rainKnown: weather === 'rain',
      gold: TUNE.startGold,
      player: { x: BASE_X, y: BASE_Y + 1, busy: 0, busyKind: '', busyTarget: -1, moveCd: 0, face: 1 },
      towers,
      beams,
      enemies: [],
      toSpawn: 0,
      gustIn: -1,
      events: [],
      over: false,
      metrics,
      w: W,
      h: H,
      baseX: BASE_X,
      baseY: BASE_Y,
    };
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.s)) as GameState;
  }

  /** ボット用: コピーせずに読む（書き換えないこと） */
  peek(): Readonly<GameState> {
    return this.s;
  }

  private log(msg: string): void {
    const ev = this.s.events;
    ev.push(`${(this.s.tick / 10).toFixed(0)}s ${msg}`);
    if (ev.length > 8) ev.shift();
  }

  /** プレイヤーの隣（チェビシェフ1以内）の台座 */
  adjacentPlot(): number {
    const p = this.s.player;
    for (let i = 0; i < PLOTS.length; i++) {
      const [x, y] = PLOTS[i];
      if (Math.abs(x - p.x) <= 1 && Math.abs(y - p.y) <= 1) return i;
    }
    return -1;
  }

  private refreshTowers(): void {
    const s = this.s;
    for (const t of s.towers) t.beamTop = 0;
    s.beamsUp = 0;
    for (const b of s.beams) {
      if (b.h <= 0) continue;
      s.beamsUp++;
      s.towers[b.a].beamTop = Math.max(s.towers[b.a].beamTop, b.h);
      s.towers[b.b].beamTop = Math.max(s.towers[b.b].beamTop, b.h);
    }
    let maxH = 0;
    let sumH = 0;
    s.slender = Math.min(...s.towers.map((t) => t.limit));
    for (const t of s.towers) {
      t.free = t.h - t.beamTop;
      t.over = Math.max(0, t.free - t.limit);
      t.range = rangeOf(t.h);
      maxH = Math.max(maxH, t.h);
      sumH += t.h;
    }
    s.metrics.maxH = Math.max(s.metrics.maxH, maxH);
    s.metrics.sumH = sumH;
  }

  /** 自由長の上限を超えた塔を、強さ k で折る判定 */
  private collapseCheck(t: TowerState, k: number, why: string): void {
    if (t.over <= 0) return;
    const p = Math.min(1, TUNE.gustK * t.over * k);
    if (this.fallRng() >= p) return;
    const rained = t.limit < t.base;
    const keep = rained ? Math.max(t.beamTop, t.beamTop + t.limit - TUNE.rainDrop) : t.beamTop + t.limit;
    const lost = t.h - keep;
    t.h = keep;
    this.s.metrics.collapses++;
    this.s.metrics.lostLevels += lost;
    if (rained) this.s.metrics.rainLost += lost;
    this.log(`${why}で塔${t.id + 1}が折れた（−${lost}段）`);
    this.refreshTowers();
    if (TUNE.fallBeamDmg > 0) {
      for (const e of [t.id, (t.id + 7) % 8]) {
        const b = this.s.beams[e];
        if (b.h <= 0) continue;
        b.hp -= Math.ceil(b.maxHp * TUNE.fallBeamDmg * lost);
        if (b.hp <= 0) this.breakBeam(b);
      }
    }
  }

  private pay(cost: number): void {
    this.s.gold -= cost;
    this.s.metrics.spent += cost;
  }

  private startNight(): void {
    const s = this.s;
    const n = s.day;
    const count = TUNE.enemyBase + TUNE.enemyPerNight * (n - 1);
    const prev = s.side;
    s.side = this.sides[n - 1];
    if (prev >= 0 && prev !== s.side) s.metrics.shifts++;
    // seen は夜の間は次の夜を見せない（夜明けに見える）。fixed はいつも見える
    s.nextSide = s.mode === 'fixed' ? s.side : -1;
    if (sideEdges(s.side).every((e) => s.beams[e].h > 0)) s.metrics.facedNights++;
    // 044: 今夜の雨（雨の辺は湿地＝上限が下がる。次の夜の雨は夜明けに見える）
    s.rainSides = [...this.rains[n - 1]];
    s.rainSide = s.rainSides[0] ?? -1;
    s.nextRain = -1;
    s.nextRains = [];
    s.rainKnown = false;
    if (s.rainSide >= 0) {
      s.metrics.rainNights++;
      const lim = rainLimits(s.sideGround, s.rainSides);
      for (const t of s.towers) t.limit = lim[t.id];
      this.refreshTowers();
      if (s.towers.every((t) => t.over <= 0)) s.metrics.dryNights++;
      // v0.2.0: 来る辺の壁と雨の支えを全部架けるのに材が足りない夜
      if (needBeams(s.towers.map((t) => t.h), lim, this.baseLimits, s.side) > s.beamMax) s.metrics.squeezeNights++;
      // v0.3.0: 日暮れに壁（来る辺の2本）か支え（雨で上限を超えた塔）のどちらを諦めていたか（時間とお金の縛り）
      const wallMiss = !sideEdges(s.side).every((e) => s.beams[e].h > 0);
      const coverMiss = s.towers.some((t) => t.limit < t.base && t.over > 0);
      if (wallMiss) s.metrics.wallMissNights++;
      if (coverMiss) s.metrics.coverMissNights++;
      if (wallMiss !== coverMiss) s.metrics.choseNights++;
      // v0.2.0 rainCheck: 雨の夜は夜の始まりに折れの判定（昼のうちに支えていないと間に合わない）
      if (TUNE.rainCheck > 0) for (const t of s.towers) if (t.limit < t.base && t.over > 0) {
        const before = s.metrics.rainLost;
        this.collapseCheck(t, TUNE.rainCheck, '雨');
        if (s.metrics.rainLost > before) s.metrics.rainBreaks++;
      }
    }
    for (const t of s.towers) t.nextLimit = t.limit;
    const q: Array<{ at: number; x: number; y: number; archer: boolean }> = [];
    const u = TUNE.archerMode === 2 ? this.runMix : TUNE.archerMode === 1 ? this.mixRng() * 2 - 1 : n % 2 === 1 ? -1 : 1;
    const share = Math.max(0, Math.min(1, TUNE.archerShare + TUNE.archerSwing * u));
    s.archerShare = share;
    for (let i = 0; i < count; i++) {
      const at = Math.floor((TUNE.spawnWindow * i) / count + this.spawnRng() * (TUNE.spawnWindow / count));
      let ang: number;
      const off = (this.spawnRng() * 2 - 1) * TUNE.spawnSpread;
      const r = this.spawnRng();
      const archer = this.spawnRng() < share;
      void r;
      ang = -Math.PI / 2 + (s.side * Math.PI) / 2 + off;
      q.push({ at, x: BASE_X + Math.cos(ang) * TUNE.spawnR, y: BASE_Y + Math.sin(ang) * TUNE.spawnR, archer });
    }
    this.spawnQueue = q;
    s.toSpawn = count;
    s.gustIn = 50 + Math.floor(this.gustRng() * (TUNE.nightTicks - 100));
    this.gustK = TUNE.gustMin + this.gustRng() * (TUNE.gustMax - TUNE.gustMin);
    this.log(`夜${n}: 敵${count}体（${SIDE_JA[s.side]}から${prev >= 0 && prev !== s.side ? '・向きが変わった' : ''}${s.rainSides.length ? `・${s.rainSides.map((k) => SIDE_JA[k]).join('と')}に雨` : ''}）`);
  }
  private gustK = 1;

  private endNight(): void {
    const s = this.s;
    if (s.enemies.length > 0) {
      s.metrics.fled += s.enemies.length;
      this.log(`夜明け: ${s.enemies.length}体が逃げた`);
    }
    s.enemies = [];
    this.spawnQueue = [];
    s.toSpawn = 0;
    s.gustIn = -1;
    // 夜明け: seen は次の夜の辺が見える
    if (s.mode === 'seen' && s.day < TUNE.days) {
      s.nextSide = this.sides[s.day];
      this.log(`次の夜は${SIDE_JA[s.nextSide]}から`);
    }
    // 044: 雨が上がり元の地盤に戻る。weather=rain は次の夜の雨の辺が見える
    s.rainSide = -1;
    s.rainSides = [];
    for (const t of s.towers) t.limit = this.baseLimits[t.id];
    if (s.weather === 'rain' && s.day < TUNE.days) {
      s.nextRains = [...this.rains[s.day]];
      s.nextRain = s.nextRains[0] ?? -1;
      s.rainKnown = true;
      this.log(s.nextRain >= 0 ? `次の夜は${s.nextRains.map((k) => SIDE_JA[k]).join('と')}に雨` : '次の夜は晴れ');
    }
    const nl = s.rainKnown ? rainLimits(s.sideGround, s.nextRains) : this.baseLimits;
    for (const t of s.towers) t.nextLimit = nl[t.id];
    this.refreshTowers();
  }

  private doAction(a: Action): void {
    const s = this.s;
    const p = s.player;
    if (p.busy > 0) return;
    if (a.type === 'move') {
      if (p.moveCd > 0) return;
      const dx = a.dir === 'left' ? -1 : a.dir === 'right' ? 1 : 0;
      const dy = a.dir === 'up' ? -1 : a.dir === 'down' ? 1 : 0;
      p.x = Math.max(0, Math.min(W - 1, p.x + dx));
      p.y = Math.max(0, Math.min(H - 1, p.y + dy));
      if (dx !== 0) p.face = dx;
      p.moveCd = 1;
      return;
    }
    if (a.type === 'raise') {
      const i = this.adjacentPlot();
      if (i < 0) return;
      const t = s.towers[i];
      if (t.h >= TUNE.maxH) return;
      const cost = raiseCost(t.h + 1);
      if (s.gold < cost) return;
      this.pay(cost);
      p.busy = TUNE.raiseTicks;
      p.busyKind = 'raise';
      p.busyTarget = i;
      return;
    }
    if (a.type === 'beam') {
      const i = this.adjacentPlot();
      if (i < 0) return;
      const edge = a.side === 'cw' ? i : (i + 7) % 8;
      const b = s.beams[edge];
      const bh = Math.min(s.towers[b.a].h, s.towers[b.b].h);
      if (bh <= 0) return;
      if (!(bh > b.h || (bh === b.h && b.hp < b.maxHp))) return;
      // 材: 空いた辺に新しく架けるには、今架かっている梁が beamMax 本未満であること
      if (b.h <= 0 && s.beamsUp >= s.beamMax) return;
      const cost = beamCost(bh);
      if (s.gold < cost) return;
      this.pay(cost);
      p.busy = TUNE.beamTicks;
      p.busyKind = 'beam';
      p.busyTarget = edge;
      return;
    }
    if (a.type === 'unbeam') {
      const i = this.adjacentPlot();
      if (i < 0) return;
      const edge = a.side === 'cw' ? i : (i + 7) % 8;
      if (s.beams[edge].h <= 0) return;
      p.busy = TUNE.unbeamTicks;
      p.busyKind = 'unbeam';
      p.busyTarget = edge;
    }
  }

  private finishWork(): void {
    const s = this.s;
    const p = s.player;
    if (p.busyKind === 'raise') {
      const t = s.towers[p.busyTarget];
      if (t.h < TUNE.maxH) {
        t.h++;
        s.metrics.raises++;
      }
    } else if (p.busyKind === 'beam') {
      const b = s.beams[p.busyTarget];
      const bh = Math.min(s.towers[b.a].h, s.towers[b.b].h);
      if (bh > 0 && bh >= b.h && (b.h > 0 || s.beamsUp < s.beamMax)) {
        b.h = bh;
        b.maxHp = TUNE.beamHpBase + TUNE.beamHpPerH * bh;
        b.hp = b.maxHp;
        s.metrics.beamsBuilt++;
      }
    } else if (p.busyKind === 'unbeam') {
      const b = s.beams[p.busyTarget];
      if (b.h > 0) {
        const refund = TUNE.unbeamRefund * beamCost(b.h);
        s.gold += refund;
        s.metrics.spent -= refund;
        this.log(`梁${b.edge + 1}（高さ${b.h}）を外した`);
        b.h = 0;
        b.hp = 0;
        b.maxHp = 0;
        s.metrics.unbeams++;
        for (const e of s.enemies) if (e.holdEdge === b.edge) e.holdEdge = -1;
        // 外した梁は折れの判定をしない（自由長が伸びて上限を超えた塔は、次の突風で折れうる）
      }
    }
    p.busyKind = '';
    p.busyTarget = -1;
    this.refreshTowers();
  }

  private breakBeam(b: BeamState): void {
    const s = this.s;
    this.log(`梁${b.edge + 1}（高さ${b.h}）が壊された`);
    b.h = 0;
    b.hp = 0;
    b.maxHp = 0;
    s.metrics.beamBreaks++;
    for (const e of s.enemies) if (e.holdEdge === b.edge) e.holdEdge = -1;
    this.refreshTowers();
    // 梁が落ちると両塔の自由長が伸びる。上限を超えたらその場で折れうる（強さ breakK で判定。0=その場では折れず次の突風を待つ）
    if (TUNE.breakK > 0) {
      this.collapseCheck(s.towers[b.a], TUNE.breakK, '梁の落下');
      this.collapseCheck(s.towers[b.b], TUNE.breakK, '梁の落下');
    }
  }

  /** 射手の1発: 近くに梁があれば梁を、無ければ拠点を撃つ */
  private archerShot(e: EnemyState): void {
    const s = this.s;
    let best: BeamState | null = null;
    let bestD = TUNE.archerBeamReach;
    for (const b of s.beams) {
      if (b.h <= 0) continue;
      const mx = (PLOTS[b.a][0] + PLOTS[b.b][0]) / 2;
      const my = (PLOTS[b.a][1] + PLOTS[b.b][1]) / 2;
      const d = Math.hypot(mx - e.x, my - e.y);
      if (d <= bestD) {
        bestD = d;
        best = b;
      }
    }
    e.shotAt = s.tick;
    e.shotEdge = best ? best.edge : -1;
    if (best) {
      best.hp -= 1;
      if (best.hp <= 0) this.breakBeam(best);
      return;
    }
    s.gold -= TUNE.archerPlunder;
    s.metrics.plunder += TUNE.archerPlunder;
    s.metrics.arrowLoss += TUNE.archerPlunder;
  }

  private kill(): void {
    const m = this.s.metrics;
    m.kills++;
    const v = bountyOf(this.s.day);
    m.bounty += v;
    m.earned += v;
    this.s.gold += v;
  }

  private shoot(x: number, y: number, range: number, dmg = 1): EnemyState | null {
    let best: EnemyState | null = null;
    let bestD = Infinity;
    const r2 = range * range;
    for (const e of this.s.enemies) {
      if (e.hp <= 0) continue;
      const dx = e.x - x;
      const dy = e.y - y;
      if (dx * dx + dy * dy > r2) continue;
      const db = (e.x - BASE_X) ** 2 + (e.y - BASE_Y) ** 2;
      if (db < bestD) {
        bestD = db;
        best = e;
      }
    }
    if (best) {
      best.hp -= dmg;
      if (best.hp <= 0) this.kill();
    }
    return best;
  }

  step(action: Action = { type: 'wait' }): void {
    if (this.over) return;
    const s = this.s;
    const p = s.player;
    // 昼夜
    const cyc = TUNE.dayTicks + TUNE.nightTicks;
    const inCyc = s.tick % cyc;
    if (inCyc === 0) {
      s.day = Math.floor(s.tick / cyc) + 1;
      s.night = false;
    } else if (inCyc === TUNE.dayTicks) {
      s.night = true;
      this.startNight();
    }
    s.phaseLeft = s.night ? cyc - inCyc : TUNE.dayTicks - inCyc;

    // 入力と作業
    if (p.moveCd > 0) p.moveCd--;
    if (p.busy > 0) {
      p.busy--;
      if (p.busy === 0) this.finishWork();
    } else {
      this.doAction(action);
    }

    // 収入
    s.gold += TUNE.incomePerTick;
    s.metrics.income += TUNE.incomePerTick;
    s.metrics.earned += TUNE.incomePerTick;

    if (s.night) {
      const nt = inCyc - TUNE.dayTicks;
      // 出現
      while (this.spawnQueue.length && this.spawnQueue[0].at <= nt) {
        const q = this.spawnQueue.shift()!;
        const hp = TUNE.enemyHp0 + TUNE.enemyHpPerNight * (s.day - 1);
        s.enemies.push({ id: this.nextId++, kind: q.archer ? 'archer' : 'walker', siege: false, x: q.x, y: q.y, hp, maxHp: hp, holdEdge: -1, hitCd: q.archer ? TUNE.archerShotTicks : TUNE.beamHitTicks, shotAt: -1, shotEdge: -1, chewTower: -1 });
        s.metrics.spawned++;
        s.toSpawn--;
      }
      // 突風
      if (s.gustIn >= 0 && nt === s.gustIn) {
        this.log(`突風（強さ${this.gustK.toFixed(2)}）`);
        for (const t of s.towers) this.collapseCheck(t, this.gustK, '突風');
        s.gustIn = -1;
      }
      // 敵の移動と梁
      for (const e of s.enemies) {
        if (e.hp <= 0) continue;
        if (e.holdEdge >= 0) {
          s.metrics.heldTicks++;
          const b = s.beams[e.holdEdge];
          if (b.h <= 0) {
            e.holdEdge = -1;
            continue;
          }
          if (--e.hitCd <= 0) {
            e.hitCd = TUNE.beamHitTicks;
            b.hp -= 1;
            if (b.hp <= 0) this.breakBeam(b);
          }
          continue;
        }
        if (e.siege) {
          if (--e.hitCd <= 0) {
            e.hitCd = TUNE.archerShotTicks;
            this.archerShot(e);
          }
          continue;
        }
        // 042 v0.2.0: 輪の内側に入った歩兵は一番近い塔を叩く（梁の壁が無い辺から入られると、内側の塔が崩される）
        if (e.kind === 'walker' && TUNE.towerHits > 0 && Math.abs(e.x - BASE_X) < 3 && Math.abs(e.y - BASE_Y) < 3) {
          s.metrics.innerTicks++;
          let ti = e.chewTower;
          if (ti < 0 || s.towers[ti].h <= 0) {
            ti = -1;
            let bd = Infinity;
            for (const t of s.towers) {
              if (t.h <= 0) continue;
              const dd = (t.x - e.x) ** 2 + (t.y - e.y) ** 2;
              if (dd < bd) {
                bd = dd;
                ti = t.id;
              }
            }
            e.chewTower = ti;
            e.hitCd = TUNE.towerHitTicks;
          }
          if (ti >= 0) {
            const t = s.towers[ti];
            const tx = t.x - e.x;
            const ty = t.y - e.y;
            const td = Math.hypot(tx, ty);
            if (td > 0.7) {
              e.x += (tx / td) * TUNE.enemySpeed;
              e.y += (ty / td) * TUNE.enemySpeed;
            } else if (--e.hitCd <= 0) {
              e.hitCd = TUNE.towerHitTicks;
              if (++t.chew >= TUNE.towerHits) {
                t.chew = 0;
                t.h--;
                s.metrics.chewed++;
                this.log(`歩兵が塔${t.id + 1}を1段崩した`);
                this.refreshTowers();
              }
            }
            continue;
          }
        }
        const dx = BASE_X - e.x;
        const dy = BASE_Y - e.y;
        const d = Math.hypot(dx, dy);
        if (e.kind === 'archer' && d <= siegeROf(s.rainSides.includes(s.side) ? 'marsh' : s.sideGround[s.side])) {
          e.siege = true;
          continue;
        }
        if (d < 0.6) {
          // 払えない分は借り（所持金がマイナスになる＝建てられない）
          const st = TUNE.plunder;
          s.gold -= st;
          s.metrics.plunder += st;
          s.metrics.leaks++;
          e.hp = 0;
          e.maxHp = -1; // 盗んで消えた印
          this.log('拠点が荒らされた');
          continue;
        }
        const nx = e.x + (dx / d) * TUNE.enemySpeed;
        const ny = e.y + (dy / d) * TUNE.enemySpeed;
        let blocked = -1;
        for (const b of s.beams) {
          if (b.h <= 0) continue;
          const [ax, ay] = PLOTS[b.a];
          const [bx, by] = PLOTS[b.b];
          if (segCross(e.x, e.y, nx, ny, ax, ay, bx, by)) {
            blocked = b.edge;
            break;
          }
        }
        if (blocked >= 0) {
          e.holdEdge = blocked;
          e.hitCd = TUNE.beamHitTicks;
        } else {
          e.x = nx;
          e.y = ny;
        }
      }
      // 射撃
      for (const t of s.towers) {
        if (t.h <= 0) continue;
        if (t.cooldown > 0) {
          t.cooldown--;
          continue;
        }
        const tg = this.shoot(t.x, t.y, t.range, dmgOf(t.h));
        if (tg) {
          t.cooldown = TUNE.fireTicks - 1;
          t.aim = Math.atan2(tg.y - t.y, tg.x - t.x);
        }
      }
      if (this.baseCd > 0) this.baseCd--;
      else if (this.shoot(BASE_X, BASE_Y, TUNE.baseRange)) this.baseCd = TUNE.fireTicks - 1;
      s.enemies = s.enemies.filter((e) => e.hp > 0);
      if (inCyc === cyc - 1) this.endNight();
    }

    s.tick++;
    s.metrics.gold = s.gold;
    // スコア = 守りの稼ぎ（撃破報酬 − 荒らされた額）。所持金の残りは数えない（お金は建てるためのもの）
    s.metrics.score = Math.round(s.metrics.bounty - s.metrics.plunder);
    if (s.tick >= s.maxTicks) {
      this.over = true;
      s.over = true;
    }
  }
}
