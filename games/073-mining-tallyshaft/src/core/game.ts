import { mulberry32, randInt, type Rng } from './rng';
import type { Action, CycleLog, GameEvents, GameState, Metrics, ShopItem, Upgrades } from './types';

/**
 * 073-mining-tallyshaft（タリーシャフト／ノルマの縦坑）のゲームロジック（純 TS、描画なし）。
 * 1 日 90 秒×3 日で 3 本の縦坑から鉱石を掘って倉庫に貯め、締め切りの売る日までに売った額でノルマを越える。
 * 売り値は締め切りに近いほど高い（残り 3 日 30%・2 日 53%・1 日 77%・売る日 100%）。ノルマは越えるたびに 2 次で上がる。
 */
export const TUNE = {
  w: 44,
  h: 34,
  surfY: 3,
  /** 1 日の tick（10tps で 90 秒） */
  dayLen: 900,
  /** 早起き 1 段で足す tick */
  earlyAdd: 100,
  /** 空の袋の 1 歩の tick */
  step: 2,
  /** 重さ 1 ごとに 1 歩が伸びる割合 */
  carry: 0.06,
  /** 背負子 1 段で carry を減らす割合 */
  frameCut: 0.35,
  /** 1 打の tick */
  hitTicks: 2,
  /** 層ごとの硬さ（1 土・2 石・3 硬岩・4 深岩）。鉱石は ×oreHard */
  hard1: 2,
  hard2: 4,
  hard3: 7,
  hard4: 10,
  oreHard: 1.5,
  /** 鉱石の値（100% の値）と重さ */
  yen1: 10,
  yen2: 22,
  yen3: 42,
  yen4: 80,
  /** 袋と倉庫の重さの上限と、1 段で足す分 */
  bagCap: 12,
  bagAdd: 4,
  shelfCap: 80,
  shelfAdd: 24,
  /** 1 打の強さ（つるはし 1 段で ×pickMul） */
  power: 1,
  pickMul: 1.5,
  /** 売り値の率（残り 3 日・2 日・1 日・売る日） */
  rate1: 0.3,
  rate2: 0.53,
  rate3: 0.85,
  rate4: 1.0,
  /** 1 にすると売り値がいつも 100%（対照） */
  flatRate: 0,
  /** ノルマ: 最初・増える分 qa×(1+n²×qn)×(1±qJit) */
  quota0: 550,
  qa: 100,
  qn: 0.35,
  qJit: 0.1,
  /** 越えた額 → クレジットの割合 */
  creditK: 0.2,
  /** ノルマを越えるたびの固定の報酬（クレジット） */
  creditBase: 40,
  /** 店の品の数: itemsBase＋越えた額 itemsPer ごとに 1（上限 itemsMax） */
  itemsBase: 2,
  itemsPer: 60,
  itemsMax: 5,
  /** 置いていかれた翌朝の遅れ（tick） */
  late: 150,
  /** 坑の深さ（はしごの段数） */
  depth1: 8,
  depth2: 16,
  depth3: 28,
  /** 豊かさ ★1〜3 の鉱石の数の倍率。norich=1 で毎日 ★2 */
  rich1: 0.5,
  rich2: 1.0,
  rich3: 1.6,
  norich: 0,
  /** 鉱石の濃さ（坑×層） */
  d11: 0.35,
  d21: 0.03,
  d22: 0.21,
  d31: 0.02,
  d32: 0.03,
  d33: 0.09,
  d34: 0.12,
  /** 売る日の相場（ノルマごとに mktLo〜mktHi の一様）。flatMkt=1 でいつも 1.0（対照） */
  mktLo: 0.5,
  mktHi: 1.5,
  flatMkt: 0,
  /** 予報の幅の半分（1・2・3 日目）。当たりは必ず幅の中 */
  fc1: 0.3,
  fc2: 0.18,
  fc3: 0.08,
  /** 豊かさの近さ: ★3 ははしごの近くに濃く、★1 は遠くに（1±richNear×(★−2)×(1−2×はしごからの距離の割合)） */
  richNear: 0,
  /** 中の坑の鉱石の硬さの倍率（柔らかい銀の脈） */
  midSoft: 0.8,
  /** 1 にすると倉庫の棚が無限（対照） */
  noCap: 0,
  /** ノルマの回数の上限（ここまで越えたら終わり） */
  maxCycles: 15,
};

export const SHAFT_NAME = ['', '浅い坑', '中の坑', '深い坑'];
export const ORE_NAME = ['', '銅', '銀', '金', '宝石'];
export const LAYER_NAME = ['', '土', '石', '硬岩', '深岩'];
export const UPG_NAME: Record<keyof Upgrades, string> = { pick: 'つるはし', bag: '大きな袋', frame: '背負子', shelf: '倉庫の棚', early: '早起き' };
export const UPG_COST: Record<keyof Upgrades, number[]> = {
  pick: [40, 90, 200],
  bag: [30, 70, 150],
  frame: [45, 100],
  shelf: [25, 60, 130],
  early: [50, 120],
};
export const UPG_DESC: Record<keyof Upgrades, string> = {
  pick: '1 打 ×1.5',
  bag: '袋 +4',
  frame: '重さの遅れ −35%',
  shelf: '倉庫 +24',
  early: '1 日 +10 秒',
};
export const SHAFT_X = [0, 12, 23, 36];
export const ZONE_X: [number, number][] = [
  [0, 0],
  [8, 16],
  [18, 28],
  [30, 42],
];
/** 地上の倉庫・売り場の前（x ≤ この値）で預ける・売る */
export const DEPOT_X = 6;
export const HUT_X = 1;
export const STORE_X = 3;
export const COUNTER_X = 5;

export const oreYen = (k: number): number => [0, TUNE.yen1, TUNE.yen2, TUNE.yen3, TUNE.yen4][k] ?? 0;
export const oreW = (k: number): number => k;
export const layerHard = (l: number): number => [0, TUNE.hard1, TUNE.hard2, TUNE.hard3, TUNE.hard4][l] ?? 1;
export const depthOf = (i: number): number => [0, TUNE.depth1, TUNE.depth2, TUNE.depth3][i];
export const rateOf = (day: number): number => (TUNE.flatRate ? 1 : [0, TUNE.rate1, TUNE.rate2, TUNE.rate3, TUNE.rate4][day] ?? 1);
export const richMul = (r: number): number => [0, TUNE.rich1, TUNE.rich2, TUNE.rich3][r] ?? 1;
export const layerAt = (y: number): number => {
  const d = y - TUNE.surfY - 1;
  return d < 8 ? 1 : d < 16 ? 2 : d < 24 ? 3 : 4;
};
const dens = (shaft: number, layer: number): number => {
  const t = TUNE as Record<string, number>;
  return t[`d${shaft}${layer}`] ?? 0;
};
export function nextQuotaAdd(n: number, j: number): number {
  return Math.round(TUNE.qa * (1 + n * n * TUNE.qn) * (1 + j));
}

/** 名前付きの調整（?preset=… / --preset …） */
export function applyPreset(name: string | null): void {
  if (!name) return;
  for (const kv of name.split(',')) {
    const [k, v] = kv.split('=');
    if (k in TUNE) (TUNE as Record<string, number>)[k] = Number(v ?? 1);
  }
}

function emptyEvents(): GameEvents {
  return { hits: [], deposits: [], sold: [], dayStart: null, dayEnd: null, judged: null, bought: null, bagFull: false, denied: null, dusk: 0 };
}

export class Game {
  readonly seed: number;
  private rng: Rng;
  private s: GameState;
  ev: GameEvents = emptyEvents();
  private cycleLog: CycleLog;
  private dayBest: number[] = [0, 0, 0, 0];
  /** 売る日の相場（状態には予報の幅だけを出す） */
  private market = 1;
  private fcC = [1, 1, 1, 1];
  /** 相場の乱数（地図・店と別の流れ。対照と同じ地図になるように） */
  private mrng: Rng;

  constructor(seed: number) {
    this.seed = seed;
    this.rng = mulberry32(seed * 2654435761 + 12345);
    this.mrng = mulberry32(seed * 40503 + 777);
    const W = TUNE.w;
    const H = TUNE.h;
    const metrics: Metrics = {
      score: 0,
      quotas: 0,
      dug: 0,
      sold: 0,
      soldEarly: 0,
      earlyLoss: 0,
      hedgeGain: 0,
      leftBehind: 0,
      lostBag: 0,
      yenByShaft: [0, 0, 0, 0],
      shelfFull: 0,
      stockEnd: 0,
      spent: 0,
      hits: 0,
      steps: 0,
      endTick: 0,
      cycles: [],
      days: [],
    };
    this.s = {
      seed,
      tick: 0,
      w: W,
      h: H,
      surfY: TUNE.surfY,
      cell: new Array(W * H).fill(3),
      ore: new Array(W * H).fill(0),
      layer: new Array(W * H).fill(0),
      hp: new Array(W * H).fill(0),
      zone: new Array(W * H).fill(0),
      shafts: [],
      player: { x: HUT_X, y: TUNE.surfY, face: { dx: 1, dy: 0 }, cd: 0, bag: [] },
      phase: 'mine',
      over: false,
      cycle: 1,
      day: 1,
      dayTick: 0,
      dayLen: TUNE.dayLen,
      rate: rateOf(1),
      quota: TUNE.quota0,
      sold: 0,
      stock: [0, 0, 0, 0, 0],
      stockW: 0,
      shelfCap: TUNE.shelfCap,
      bagW: 0,
      bagCap: TUNE.bagCap,
      stepTicks: TUNE.step,
      power: TUNE.power,
      homeSteps: 0,
      homeTicks: 0,
      credits: 0,
      upgrades: { pick: 0, bag: 0, frame: 0, shelf: 0, early: 0 },
      shop: [],
      lateStart: 0,
      fcLo: 1,
      fcHi: 1,
      metrics,
    };
    this.rollMarket();
    this.cycleLog = this.newLog();
    this.startDay();
    this.ev = emptyEvents();
    this.startDayEvent();
  }

  get over(): boolean {
    return this.s.over;
  }

  /** 中身をそのまま返す（描画・ボット用、書き換えないこと） */
  peek(): GameState {
    return this.s;
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.s));
  }

  private newLog(): CycleLog {
    return { cycle: this.s.cycle, quota: this.s.quota, sold: 0, early: 0, carry: 0, market: this.market, passed: false, shafts: [], credits: 0, bought: [] };
  }

  /** ノルマの始めに売る日の相場と、1〜3 日目の予報の中心を決める */
  private rollMarket(): void {
    const r = this.mrng;
    const m = TUNE.mktLo + (TUNE.mktHi - TUNE.mktLo) * r();
    const fc = [0, TUNE.fc1, TUNE.fc2, TUNE.fc3];
    const c = [1, 1, 1, 1];
    for (let d = 1; d <= 3; d++) c[d] = m + (r() * 2 - 1) * fc[d];
    if (TUNE.flatMkt) {
      this.market = 1;
      this.fcC = [1, 1, 1, 1];
    } else {
      this.market = Math.round(m * 100) / 100;
      this.fcC = c;
    }
  }

  private setForecast(): void {
    const s = this.s;
    if (TUNE.flatMkt) {
      s.fcLo = s.fcHi = 1;
      return;
    }
    if (s.day >= 4) {
      s.fcLo = s.fcHi = this.market;
      return;
    }
    const h = [0, TUNE.fc1, TUNE.fc2, TUNE.fc3][s.day];
    s.fcLo = Math.round(Math.max(TUNE.mktLo, this.fcC[s.day] - h) * 100) / 100;
    s.fcHi = Math.round(Math.min(TUNE.mktHi, this.fcC[s.day] + h) * 100) / 100;
  }

  private derive(): void {
    const s = this.s;
    const u = s.upgrades;
    s.bagCap = TUNE.bagCap + TUNE.bagAdd * u.bag;
    s.shelfCap = TUNE.noCap ? 99999 : TUNE.shelfCap + TUNE.shelfAdd * u.shelf;
    s.power = TUNE.power * Math.pow(TUNE.pickMul, u.pick);
    s.dayLen = TUNE.dayLen + TUNE.earlyAdd * u.early;
    s.bagW = s.player.bag.reduce((a, k) => a + oreW(k), 0);
    s.stockW = s.stock.reduce((a, n, k) => a + n * oreW(k), 0);
    const carry = TUNE.carry * Math.pow(1 - TUNE.frameCut, u.frame);
    s.stepTicks = TUNE.step * (1 + carry * s.bagW);
    s.rate = s.phase === 'sell' || s.phase === 'shop' || s.phase === 'over' ? rateOf(4) * this.market : rateOf(s.day);
    s.metrics.score = s.metrics.quotas + (s.over && s.metrics.quotas >= TUNE.maxCycles ? 0 : Math.min(0.999, s.sold / Math.max(1, s.quota)));
  }

  /** 地上（surfY の列）までの歩数を、掘った道を通って数える */
  private computeHome(): void {
    const s = this.s;
    const { w, h } = s;
    const p = s.player;
    if (p.y <= s.surfY) {
      s.homeSteps = 0;
      s.homeTicks = 0;
      return;
    }
    const dist = new Int16Array(w * h).fill(-1);
    const q: number[] = [p.y * w + p.x];
    dist[q[0]] = 0;
    let found = -1;
    for (let qi = 0; qi < q.length && found < 0; qi++) {
      const i = q[qi];
      const x = i % w;
      const y = (i - x) / w;
      for (const [dx, dy] of [[0, -1], [1, 0], [-1, 0], [0, 1]]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < s.surfY || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (dist[j] >= 0) continue;
        const c = s.cell[j];
        if (c !== 0 && c !== 4) continue;
        dist[j] = dist[i] + 1;
        if (ny === s.surfY) {
          found = dist[j];
          break;
        }
        q.push(j);
      }
    }
    s.homeSteps = found < 0 ? 99 : found;
    s.homeTicks = s.homeSteps * s.stepTicks;
  }

  private genMap(): void {
    const s = this.s;
    const { w, surfY } = s;
    const rng = this.rng;
    s.cell.fill(3);
    s.ore.fill(0);
    s.layer.fill(0);
    s.hp.fill(0);
    s.zone.fill(0);
    for (let x = 0; x < w; x++) s.cell[surfY * w + x] = 0;
    s.shafts = [];
    for (let k = 1; k <= 3; k++) {
      const rich = TUNE.norich ? 2 : 1 + randInt(rng, 3);
      const [x0, x1] = ZONE_X[k];
      const sx = SHAFT_X[k];
      const bottom = surfY + depthOf(k);
      let left = 0;
      for (let y = surfY + 1; y <= bottom; y++)
        for (let x = x0; x <= x1; x++) {
          const i = y * w + x;
          const l = layerAt(y);
          s.layer[i] = l;
          s.zone[i] = k;
          if (x === sx) {
            s.cell[i] = 4;
            continue;
          }
          const dxn = Math.abs(x - sx) / Math.max(1, Math.max(sx - x0, x1 - sx));
          const near = Math.max(0, 1 + TUNE.richNear * (rich - 2) * (1 - 2 * dxn));
          const pOre = dens(k, l) * richMul(rich) * near;
          if (rng() < pOre) {
            s.cell[i] = 2;
            s.ore[i] = l;
            s.hp[i] = layerHard(l) * TUNE.oreHard * (k === 2 ? TUNE.midSoft : 1);
            left += oreYen(l);
          } else {
            s.cell[i] = 1;
            s.hp[i] = layerHard(l);
          }
        }
      // 底の部屋（はしごの底の左右 1 マスは掘ってある）
      for (const dx of [-1, 1]) {
        const i = bottom * w + sx + dx;
        if (s.cell[i] === 2) left -= oreYen(s.ore[i]);
        s.cell[i] = 0;
        s.ore[i] = 0;
        s.hp[i] = 0;
      }
      s.shafts.push({ x: sx, bottom, x0, x1, rich, left, steps: Math.abs(sx - STORE_X) + depthOf(k) });
    }
  }

  private startDay(): void {
    const s = this.s;
    this.genMap();
    s.phase = 'mine';
    s.player.x = HUT_X;
    s.player.y = s.surfY;
    s.player.face = { dx: 1, dy: 0 };
    s.player.cd = 0;
    s.dayTick = s.lateStart;
    this.dayBest = [0, 0, 0, 0];
    this.setForecast();
    this.derive();
    this.computeHome();
  }

  private startDayEvent(): void {
    const s = this.s;
    this.ev.dayStart = { day: s.day, cycle: s.cycle, rich: s.shafts.map((q) => q.rich), late: s.lateStart };
    s.lateStart = 0;
  }

  /** 袋を倉庫へ（重さあたり高い物から、棚に入るだけ） */
  private deposit(): void {
    const s = this.s;
    const p = s.player;
    if (!p.bag.length) return;
    p.bag.sort((a, b) => oreYen(b) / oreW(b) - oreYen(a) / oreW(a));
    const keep: number[] = [];
    let n = 0;
    let yen = 0;
    let stockW = s.stockW;
    for (const k of p.bag) {
      if (stockW + oreW(k) <= s.shelfCap) {
        s.stock[k]++;
        stockW += oreW(k);
        n++;
        yen += oreYen(k);
      } else keep.push(k);
    }
    p.bag = keep;
    if (keep.length) s.metrics.shelfFull++;
    if (n || keep.length) this.ev.deposits.push({ n, yen, full: keep.length > 0 });
    this.derive();
  }

  private sellOne(kind: number): boolean {
    const s = this.s;
    if (kind < 1 || kind > 4 || s.stock[kind] <= 0) return false;
    s.stock[kind]--;
    const base = oreYen(kind);
    const got = Math.round(base * s.rate * 100) / 100;
    s.sold += got;
    s.metrics.sold += got;
    this.cycleLog.sold += got;
    if (s.phase === 'mine') {
      s.metrics.soldEarly += got;
      s.metrics.earlyLoss += base - got;
      if (s.day === 3) s.metrics.hedgeGain += got - base * rateOf(4) * this.market;
      this.cycleLog.early += got;
    }
    this.ev.sold.push({ kind, base, got, rate: s.rate });
    return true;
  }

  private canSell(): boolean {
    const s = this.s;
    if (s.phase === 'sell') return true;
    return s.phase === 'mine' && s.player.y === s.surfY && s.player.x <= DEPOT_X;
  }

  private endDay(): void {
    const s = this.s;
    const p = s.player;
    const left = p.y > s.surfY;
    let lost = 0;
    if (left) {
      lost = p.bag.reduce((a, k) => a + oreYen(k), 0);
      s.metrics.leftBehind++;
      s.metrics.lostBag += lost;
      p.bag = [];
      s.lateStart = TUNE.late;
    } else this.deposit();
    let best = 0;
    for (let k = 1; k <= 3; k++) if (this.dayBest[k] > this.dayBest[best]) best = k;
    this.cycleLog.shafts.push(best);
    s.metrics.days.push([s.cycle, s.day, best, best ? s.shafts[best - 1].rich : 0, Math.round(this.dayBest[1] + this.dayBest[2] + this.dayBest[3])]);
    this.ev.dayEnd = { day: s.day, left, lost };
    if (s.day < 3) {
      s.day++;
      this.startDay();
      this.startDayEvent();
    } else {
      s.day = 4;
      s.phase = 'sell';
      this.setForecast();
      p.x = COUNTER_X;
      p.y = s.surfY;
      // 売る日: 袋に残った物も（棚が空けば）預けられるよう、売り場の前に立たせる
      this.derive();
      this.computeHome();
    }
  }

  private judge(): void {
    const s = this.s;
    const m = s.metrics;
    const passed = s.sold >= s.quota;
    const log = this.cycleLog;
    log.passed = passed;
    log.carry = s.stock.reduce((a, n, k) => a + n * oreYen(k), 0);
    m.cycles.push(log);
    if (!passed) {
      this.derive();
      s.over = true;
      s.phase = 'over';
      m.stockEnd = log.carry;
      m.endTick = s.tick;
      this.ev.judged = { passed, quota: s.quota, sold: s.sold, excess: 0, credits: 0, next: 0, items: 0 };
      this.derive();
      return;
    }
    const excess = s.sold - s.quota;
    const credits = Math.floor(excess * TUNE.creditK) + TUNE.creditBase;
    s.credits += credits;
    log.credits = credits;
    const add = nextQuotaAdd(m.quotas, (this.rng() * 2 - 1) * TUNE.qJit);
    m.quotas++;
    const items = Math.min(TUNE.itemsMax, TUNE.itemsBase + Math.floor(excess / TUNE.itemsPer));
    this.ev.judged = { passed, quota: s.quota, sold: s.sold, excess, credits, next: s.quota + add, items };
    s.quota += add;
    s.sold = 0;
    if (m.quotas >= TUNE.maxCycles) {
      s.over = true;
      s.phase = 'over';
      m.stockEnd = log.carry;
      m.endTick = s.tick;
      this.derive();
      return;
    }
    // 店: 上げられる品から items 個
    const ids = (Object.keys(UPG_COST) as (keyof Upgrades)[]).filter((id) => s.upgrades[id] < UPG_COST[id].length);
    const shop: ShopItem[] = [];
    while (shop.length < items && ids.length) {
      const j = randInt(this.rng, ids.length);
      const id = ids.splice(j, 1)[0];
      shop.push({ id, cost: UPG_COST[id][s.upgrades[id]], lv: s.upgrades[id] + 1 });
    }
    s.shop = shop;
    s.phase = 'shop';
    this.derive();
  }

  step(a: Action = { type: 'wait' }): void {
    this.ev = emptyEvents();
    const s = this.s;
    if (s.over) return;
    s.tick++;
    const p = s.player;
    const m = s.metrics;
    if (s.phase === 'sell' || s.phase === 'shop') {
      if (s.phase === 'sell') {
        if (a.type === 'sell') this.sellOne(a.kind);
        else if (a.type === 'sellTo') this.sellTo();
        else if (a.type === 'sellAll') for (let k = 1; k <= 4; k++) while (this.sellOne(k));
        else if (a.type === 'sellRoom') this.sellRoom();
        else if (a.type === 'done') this.judge();
        // 売る日は袋の残りも預ける
        if (s.phase === 'sell' && p.bag.length) this.deposit();
      } else {
        if (a.type === 'buy') {
          const it = s.shop[a.i];
          if (it && s.credits >= it.cost) {
            s.credits -= it.cost;
            m.spent += it.cost;
            s.upgrades[it.id] = it.lv;
            s.shop.splice(a.i, 1);
            this.cycleLog.bought.push(it.id);
            this.ev.bought = { id: it.id, lv: it.lv, cost: it.cost };
            this.derive();
          } else this.ev.denied = it ? 'クレジットが足りない' : '品が無い';
        } else if (a.type === 'done') {
          s.cycle++;
          s.day = 1;
          s.shop = [];
          this.rollMarket();
          this.cycleLog = this.newLog();
          this.startDay();
          this.startDayEvent();
        }
      }
      this.derive();
      return;
    }
    // 掘る日
    s.dayTick++;
    if (p.cd > 0) p.cd -= 1;
    if (a.type === 'sell' || a.type === 'sellTo' || a.type === 'sellAll' || a.type === 'sellRoom') {
      if (!this.canSell()) this.ev.denied = '売り場の前（地上の左端）で売る';
      else if (a.type === 'sell') this.sellOne(a.kind);
      else if (a.type === 'sellTo') this.sellTo();
      else if (a.type === 'sellRoom') this.sellRoom();
      else for (let k = 1; k <= 4; k++) while (this.sellOne(k));
      this.derive();
      // 売って空いた棚に袋の残りを
      if (p.y === s.surfY && p.x <= DEPOT_X && p.bag.length) this.deposit();
    } else if (a.type === 'done') {
      if (p.y === s.surfY) s.dayTick = s.dayLen;
      else this.ev.denied = '地上で今日を終える';
    } else if (a.type === 'move' && p.cd <= 0) {
      const dx = Math.sign(a.dx);
      const dy = dx ? 0 : Math.sign(a.dy);
      if (dx || dy) {
        p.face = { dx, dy };
        const nx = p.x + dx;
        const ny = p.y + dy;
        if (nx >= 0 && nx < s.w && ny >= s.surfY && ny < s.h) {
          const i = ny * s.w + nx;
          const c = s.cell[i];
          if (c === 0 || c === 4) {
            p.x = nx;
            p.y = ny;
            p.cd += s.stepTicks;
            m.steps++;
            if (p.y === s.surfY && p.x <= DEPOT_X && p.bag.length) this.deposit();
          } else if (c === 1 || c === 2) {
            const ore = s.ore[i];
            if (c === 2 && s.bagW + oreW(ore) > s.bagCap) {
              this.ev.bagFull = true;
            } else {
              s.hp[i] -= s.power;
              p.cd += TUNE.hitTicks;
              m.hits++;
              const broke = s.hp[i] <= 1e-9;
              if (broke) {
                s.hp[i] = 0;
                s.cell[i] = 0;
                if (ore) {
                  p.bag.push(ore);
                  s.ore[i] = 0;
                  const z = s.zone[i];
                  m.dug += oreYen(ore);
                  m.yenByShaft[z] += oreYen(ore);
                  this.dayBest[z] += oreYen(ore);
                  const sh = s.shafts[z - 1];
                  if (sh) sh.left -= oreYen(ore);
                }
              }
              this.ev.hits.push({ x: nx, y: ny, broke, ore, layer: s.layer[i], left: broke ? 0 : Math.ceil(s.hp[i] / s.power - 1e-9) });
            }
          } else this.ev.denied = '岩盤（掘れない）';
        }
      }
    }
    this.derive();
    this.computeHome();
    const leftT = s.dayLen - s.dayTick;
    if (leftT === 150 || leftT === 50) this.ev.dusk = leftT;
    if (s.dayTick >= s.dayLen) {
      this.endDay();
      this.derive();
      this.computeHome();
    }
  }

  /** 袋の残りが棚に入るまで、在庫の重さあたり安い物（袋の物より安い物だけ）を売って空ける */
  private sellRoom(): void {
    const s = this.s;
    const p = s.player;
    if (!p.bag.length) {
      this.ev.denied = '袋が空（空ける必要が無い）';
      return;
    }
    const best = Math.max(...p.bag.map((k) => oreYen(k) / oreW(k)));
    const need = p.bag.reduce((a, k) => a + oreW(k), 0);
    let free = s.shelfCap - s.stockW;
    let n = 0;
    for (let k = 1; k <= 4 && free < need; k++) {
      if (oreYen(k) / oreW(k) > best) break;
      while (s.stock[k] > 0 && free < need) {
        this.sellOne(k);
        free += oreW(k);
        n++;
      }
    }
    this.derive();
    if (!n) this.ev.denied = '袋の物より安い在庫が無い';
  }

  /** ノルマに届くまで、重さあたり安い物から売る（最後の 1 つは越えすぎない物を選ぶ） */
  private sellTo(): void {
    const s = this.s;
    for (let guard = 0; guard < 500 && s.sold < s.quota; guard++) {
      const need = s.quota - s.sold;
      // 1 つで届く物があれば、その中で一番安い物
      let pick = 0;
      for (let k = 1; k <= 4; k++) if (s.stock[k] > 0 && oreYen(k) * s.rate >= need && (!pick || oreYen(k) < oreYen(pick))) pick = k;
      if (!pick) for (let k = 1; k <= 4; k++) if (s.stock[k] > 0) {
        pick = k;
        break;
      }
      if (!pick || !this.sellOne(pick)) break;
    }
  }
}
