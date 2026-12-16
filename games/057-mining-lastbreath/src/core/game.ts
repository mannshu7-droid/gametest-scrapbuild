/**
 * 057-mining-lastbreath のロジック（純TS、描画なし、決定論）。
 * 船から真下の岩場へ潜り、岩を掘って鉱石を重さの限られた袋に入れ、酸素が切れる前に水面へ戻って売る。
 * 掘った穴は次の潜りでも残る（自分の掘った縦坑が帰り道になる）。6回潜って、売れた額の合計を競う。
 */
import { mulberry32, randInt, type Rng } from './rng';
import {
  T,
  ORE,
  DX,
  DY,
  type Action,
  type Dir,
  type GameState,
  type BagItem,
  type DiveResult,
  type OreId,
  type UpgradeId,
  type Ev,
} from './types';

export const VERSION = '0.3.0';

/** 調整値（simulate の --tune と URL の ?tune= で上書きできる） */
export const TUNE = {
  W: 22,
  H: 58,
  dives: 6,
  /** 層の境目（行）: 砂→岩→硬い岩→玄武岩 */
  l1: 14,
  l2: 26,
  l3: 40,
  /** 硬さ（叩く回数×つるはしの力） */
  hSand: 1,
  hStone: 2,
  hHard: 4,
  hBasalt: 8,
  /** 鉱石の値段と重さ */
  vCopper: 3,
  wCopper: 2,
  vSilver: 8,
  wSilver: 2,
  vGold: 18,
  wGold: 3,
  vGem: 45,
  wGem: 3,
  /** 鉱石の多さ（層ごと、%） */
  oreSand: 7,
  oreStone: 8,
  oreHard: 7,
  oreBasalt: 7,
  /** 天然の洞（水の通り道）の数と長さ */
  caves: 3,
  caveLen: 45,
  /** 酸素 */
  o2: 450,
  o2Tank: 150,
  /** 1tick の減り = drain × (1 + 深さ×depthK) × (1 + 重さ×weightK) */
  drain: 1,
  depthK: 0.012,
  weightK: 0.03,
  /** 1回叩くごとに余分に減る */
  digO2: 2,
  /** 1回叩いた後に動けない tick */
  digCd: 3,
  /** 泳ぎ: 1マスごとの tick = swimCd + floor(重さ / (finsStep + 2×ひれの段)) */
  swimCd: 2,
  finsStep: 3,
  /** 袋の重さの上限と強化 */
  bag: 8,
  bagUp: 3,
  /** 強化の値段（段ごと） */
  price1: 30,
  price2: 70,
  price3: 130,
  /** 浮上の浮力（v2）: 上へ泳ぐ1マスの基本 tick・重さの罰の倍率 */
  upCd: 1,
  upWK: 0.5,
  /** 大きい袋の浮き（v2）: 袋の段ごとに重さの罰から引く kg */
  bagFloat: 1,
  /**
   * 落石（v2）: 叩くと岩が揺れる（揺れ +1、毎 tick ×quakeDecay で収まる）。毎 tick 揺れ×fallP/10000 の確率で、
   * 帰り道（今の所から水面まで）の水のマスに前触れが出て、fallDelay〜+fallDelayR tick 後に周りの岩が fallLen マス崩れ落ちる
   */
  fallP: 22,
  quakeDecay: 0.99,
  fallLen: 6,
  fallDelay: 15,
  fallDelayR: 20,
  fallHurt: 25,
  /** 落石が起きるのは何行目より深い所か */
  fallMinY: 12,
  /** 落石（v3）: 崩れ岩は層より何段硬いか（砂→岩、岩→硬い岩…） */
  rubbleUp: 1,
  /** 落石（v3）: 真下で当たると袋の上の物がいくつこぼれて沈むか（拾い直せる） */
  fallSpill: 1,
  /** 気絶した時の救助の船代（v3、売上から引く） */
  rescue: 30,
  /** 対照: 気絶しても袋を失わない（帰る判断の対照） */
  blackoutKeep: 0,
  /** 対照: 袋に上限が無い（捨てる判断の対照） */
  bagInf: 0,
  /** 対照: 重さで遅くならず酸素も食わない */
  noWeight: 0,
};

export const UPGRADES: Record<UpgradeId, { name: string; desc: string; max: number }> = {
  tank: { name: '大きいボンベ', desc: '酸素 +150（約15秒）', max: 3 },
  pick: { name: '重いつるはし', desc: '叩く力 +1（硬い岩が早く崩れる）', max: 3 },
  bag: { name: '浮き付きの大きい袋', desc: '袋の上限 +3・重さの罰 −1kg', max: 3 },
  fins: { name: '長いひれ', desc: '重い袋でも遅くなりにくい', max: 3 },
};

const TUNE_V3 = { ...TUNE };
/** v0.2.0 の規則（崩れ岩は層と同じ硬さ・こぼれない・救助代なし・重さの罰 0.06・落石は浅い所から小さく多く） */
const V2 = { rubbleUp: 0, fallSpill: 0, fallMinY: 7, quakeDecay: 0.985, weightK: 0.06, rescue: 0, fallP: 30, fallLen: 3 };
/** --preset v1 | v2: 前の版の規則（v1 は浮力・浮き・落石なし。帰りの見積もりはどちらも v2 の「掘る込みの一番安い道」） */
export function applyPreset(name: string | null): void {
  Object.assign(TUNE, TUNE_V3);
  if (name === 'v2' || name === 'v1') Object.assign(TUNE, V2);
  if (name === 'v1') Object.assign(TUNE, { upCd: TUNE.swimCd, upWK: 1, bagFloat: 0, fallP: 0, o2: 600, o2Tank: 200 });
}

export const priceOf = (lv: number): number => [TUNE.price1, TUNE.price2, TUNE.price3][Math.min(2, lv)];

export const oreInfo = (o: number): { v: number; w: number } =>
  o === ORE.COPPER
    ? { v: TUNE.vCopper, w: TUNE.wCopper }
    : o === ORE.SILVER
      ? { v: TUNE.vSilver, w: TUNE.wSilver }
      : o === ORE.GOLD
        ? { v: TUNE.vGold, w: TUNE.wGold }
        : { v: TUNE.vGem, w: TUNE.wGem };

export const hardOf = (tile: number): number =>
  tile === T.SAND ? TUNE.hSand : tile === T.STONE ? TUNE.hStone : tile === T.HARD ? TUNE.hHard : tile === T.BASALT ? TUNE.hBasalt : 1e9;

/** つるはしの力 p で、硬さ h の岩を崩すのに要る回数 */
export const hitsFor = (tile: number, p: number): number => Math.ceil(hardOf(tile) / p);

/** 重さの罰に効く重さ（大きい袋の浮きで軽くなる） */
export const effW = (w: number, bagLv: number): number => (TUNE.noWeight ? 0 : Math.max(0, w - TUNE.bagFloat * bagLv));

/** 1tick の酸素の減り（w は effW 済みの重さ） */
export const drainAt = (y: number, w: number): number => TUNE.drain * (1 + Math.max(0, y) * TUNE.depthK) * (1 + w * TUNE.weightK);

/** 1マス泳ぐ tick（w は effW 済み）。上へは浮力で速い */
export const swimCdOf = (w: number, fins: number, dir: number = 2): number =>
  dir === 0
    ? TUNE.upCd + Math.floor((w * TUNE.upWK) / (TUNE.finsStep + 2 * fins))
    : TUNE.swimCd + Math.floor(w / (TUNE.finsStep + 2 * fins));

/** 岩を崩す1回ぶんの酸素（その場の減り×叩いた後の待ち＋叩く分） */
export const digO2At = (y: number, w: number): number => TUNE.digCd * drainAt(y, w) + TUNE.digO2;

/** 重さ w の袋で帰った時の見積もりを、重さ w2 に置き換えた目安（ボット・予告の点線用） */
export const estScale = (w: number, w2: number, fins: number): number =>
  (drainAt(0, w2) / drainAt(0, w)) * (swimCdOf(w2, fins, 0) / swimCdOf(w, fins, 0));

export class Game {
  readonly seed: number;
  private s: GameState;
  private rng: Rng;
  private dirty = true;
  private res!: DiveResult;
  private lastDid: 'dig' | 'down' | 'up' | 'side' | 'idle' = 'idle';
  /** 落石の乱数（地図・強化の並びとは別の列） */
  private frng!: Rng;
  /** 最初の地図（縦坑の口を数える用） */
  private orig: number[] = [];
  /** 重さを最後に測った時の値（変わったら道を測り直す） */
  private costW = -1;
  /** 一番深い所から上へ向かい始めたか（浮上の判断の記録） */
  private headingUp = false;

  constructor(seed: number) {
    this.seed = seed;
    this.rng = mulberry32(seed * 7919 + 13);
    const W = TUNE.W;
    const H = TUNE.H;
    this.s = {
      seed,
      tick: 0,
      W,
      H,
      surfaceY: 0,
      tiles: new Array(W * H).fill(T.WATER),
      ore: new Array(W * H).fill(0),
      dmg: new Array(W * H).fill(0),
      loose: new Array(W * H).fill(0),
      surfDist: new Array(W * H).fill(-1),
      surfCost: new Array(W * H).fill(1e9),
      surfNext: new Array(W * H).fill(-1),
      rubble: new Array(W * H).fill(0),
      falls: [],
      phase: 'dive',
      dive: 0,
      dives: TUNE.dives,
      dt: 0,
      player: {
        x: Math.floor(W / 2),
        y: 0,
        face: 2,
        o2: TUNE.o2,
        o2Max: TUNE.o2,
        cd: 0,
        bag: [],
        bagW: 0,
        bagCap: TUNE.bag,
        pick: 1,
        returnEst: 0,
        returnRisk: 0,
        quake: 0,
        drain: 0,
        left: false,
        maxDepth: 0,
      },
      deepest: 0,
      money: 0,
      upgrades: { tank: 0, pick: 0, bag: 0, fins: 0 },
      offers: [],
      results: [],
      events: [],
      over: false,
      metrics: { earned: 0, blackouts: 0, deepest: 0, perDive: [], dug: 0, shafts: 0 },
    };
    this.frng = mulberry32(seed * 104729 + 71);
    this.genMap();
    this.orig = s_tilesCopy(this.s.tiles);
    this.startDive();
  }

  get over(): boolean {
    return this.s.over;
  }

  /** 描画・ボット用（複製しない。書き換えないこと） */
  peek(): GameState {
    if (this.needRecalc()) this.recalcDist();
    return this.s;
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.peek()));
  }

  // ─────────────── 地図 ───────────────

  private genMap(): void {
    const s = this.s;
    const { W, H } = s;
    const r = this.rng;
    const at = (x: number, y: number) => y * W + x;
    // 岩の上面は 4〜6 行目で少しでこぼこ
    const top: number[] = [];
    let h = 5;
    for (let x = 0; x < W; x++) {
      if (r() < 0.35) h += r() < 0.5 ? -1 : 1;
      h = Math.max(4, Math.min(6, h));
      top.push(h);
    }
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        let t: number = T.WATER;
        if (x === 0 || x === W - 1 || y === H - 1) t = T.BEDROCK;
        else if (y >= top[x]) {
          // 層の境目を少し揺らす
          const j = Math.floor(r() * 3) - 1;
          const yy = y + j;
          t = yy < TUNE.l1 ? T.SAND : yy < TUNE.l2 ? T.STONE : yy < TUNE.l3 ? T.HARD : T.BASALT;
        }
        s.tiles[at(x, y)] = t;
      }
    // 天然の洞（ランダムウォーク）。深い所へ向かう細い水の通り道
    for (let c = 0; c < TUNE.caves; c++) {
      let x = 2 + randInt(r, W - 4);
      let y = 8 + randInt(r, 24);
      const len = TUNE.caveLen + randInt(r, 20);
      for (let k = 0; k < len; k++) {
        if (s.tiles[at(x, y)] !== T.BEDROCK) s.tiles[at(x, y)] = T.WATER;
        const d = r();
        if (d < 0.3) x += 1;
        else if (d < 0.6) x -= 1;
        else if (d < 0.85) y += 1;
        else y -= 1;
        x = Math.max(1, Math.min(W - 2, x));
        y = Math.max(7, Math.min(H - 3, y));
      }
    }
    // 鉱石: 層ごとに種を撒いて 1〜3 マスの脈に
    const pick = (t: number): number => {
      const q = r();
      if (t === T.SAND) return ORE.COPPER;
      if (t === T.STONE) return q < 0.4 ? ORE.COPPER : ORE.SILVER;
      if (t === T.HARD) return q < 0.4 ? ORE.SILVER : ORE.GOLD;
      return q < 0.4 ? ORE.GOLD : ORE.GEM;
    };
    const dens = (t: number) =>
      t === T.SAND ? TUNE.oreSand : t === T.STONE ? TUNE.oreStone : t === T.HARD ? TUNE.oreHard : t === T.BASALT ? TUNE.oreBasalt : 0;
    for (let y = 4; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++) {
        const i = at(x, y);
        const t = s.tiles[i];
        if (t === T.WATER || t === T.BEDROCK || s.ore[i]) continue;
        if (r() * 100 >= dens(t) / 2) continue;
        const o = pick(t);
        s.ore[i] = o;
        const n = randInt(r, 3);
        let cx = x;
        let cy = y;
        for (let k = 0; k < n; k++) {
          const d = randInt(r, 4);
          cx += DX[d];
          cy += DY[d];
          const j = at(cx, cy);
          if (cx < 1 || cx >= W - 1 || cy >= H - 1 || cy < 4) break;
          if (s.tiles[j] === T.WATER || s.tiles[j] === T.BEDROCK) continue;
          s.ore[j] = o;
        }
      }
    this.dirty = true;
  }

  /**
   * 水面までの一番安い帰り道（酸素）。今の袋の重さで、上へは浮力・岩は掘る手間込み。
   * 水面の行から外へ広げる Dijkstra。surfNext をたどると帰り道になる。
   */
  private recalcDist(): void {
    const s = this.s;
    const { W, H } = s;
    const p = s.player;
    const fins = s.upgrades.fins;
    const w = effW(p.bagW, s.upgrades.bag);
    const cost = s.surfCost;
    const nxt = s.surfNext;
    const dist = s.surfDist;
    cost.fill(1e9);
    nxt.fill(-1);
    dist.fill(-1);
    const done = new Uint8Array(W * H);
    const h = new MinHeap();
    for (let x = 0; x < W; x++)
      if (s.tiles[x] === T.WATER) {
        cost[x] = 0;
        dist[x] = 0;
        h.push(0, x);
      }
    const cdUp = swimCdOf(w, fins, 0);
    const cdDown = swimCdOf(w, fins, 2);
    while (h.size) {
      const i = h.pop();
      if (done[i]) continue;
      done[i] = 1;
      const x = i % W;
      const y = (i / W) | 0;
      const ti = s.tiles[i];
      // i に入るための掘る手間（i が岩なら）
      const hitsI = ti === T.WATER ? 0 : Math.max(1, Math.ceil(hardOf(ti) / p.pick) - s.dmg[i]);
      for (let k = 0; k < 4; k++) {
        const nx = x + DX[k];
        const ny = y + DY[k];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (done[j] || s.tiles[j] === T.BEDROCK) continue;
        // j から i へ動く向き（k の逆）
        const dirJI = (k + 2) % 4;
        const c = hitsI * digO2At(ny, w) + (dirJI === 0 ? cdUp : cdDown) * drainAt(y, w);
        const nc = cost[i] + c;
        if (nc < cost[j]) {
          cost[j] = nc;
          nxt[j] = i;
          dist[j] = dist[i] + 1;
          h.push(nc, j);
        }
      }
    }
    this.costW = p.bagW * 100 + p.pick * 10 + fins;
    this.dirty = false;
    this.updEst();
  }

  private updEst(): void {
    const s = this.s;
    const p = s.player;
    const i = p.y * s.W + p.x;
    p.returnEst = Math.round(s.surfCost[i] * 10) / 10;
    // 前触れの出ている落石のうち、帰り道（今の所より先）で自分が通る前に崩れる物の手間（間に合わない落石）
    let risk = 0;
    if (s.falls.length) {
      const w = effW(p.bagW, s.upgrades.bag);
      const fins = s.upgrades.fins;
      let at = i;
      let j = s.surfNext[i];
      let ticks = Math.max(0, p.cd);
      let n = 0;
      while (j >= 0 && n++ < 400) {
        const t = s.tiles[j];
        if (t !== T.WATER) ticks += Math.max(1, Math.ceil(hardOf(t) / p.pick) - s.dmg[j]) * TUNE.digCd;
        const dx = (j % s.W) - (at % s.W);
        const dy = ((j / s.W) | 0) - ((at / s.W) | 0);
        ticks += swimCdOf(w, fins, dy < 0 ? 0 : dy > 0 ? 2 : dx > 0 ? 1 : 3);
        for (const f of s.falls)
          if (f.y * s.W + f.x === j && f.t <= ticks) risk += Math.ceil(hardOf(f.tile) / p.pick) * digO2At(f.y + 1, w);
        at = j;
        j = s.surfNext[j];
      }
    }
    p.returnRisk = Math.round(risk * 10) / 10;
  }

  private needRecalc(): boolean {
    const p = this.s.player;
    return this.dirty || this.costW !== p.bagW * 100 + p.pick * 10 + this.s.upgrades.fins;
  }

  // ─────────────── 潜りの始まりと終わり ───────────────

  private startDive(): void {
    const s = this.s;
    const p = s.player;
    const u = s.upgrades;
    p.x = Math.floor(s.W / 2);
    p.y = 0;
    p.face = 2;
    p.o2Max = TUNE.o2 + TUNE.o2Tank * u.tank;
    p.o2 = p.o2Max;
    p.cd = 0;
    p.bag = [];
    p.bagW = 0;
    p.bagCap = TUNE.bagInf ? 9999 : TUNE.bag + TUNE.bagUp * u.bag;
    p.pick = 1 + u.pick;
    p.left = false;
    p.maxDepth = 0;
    p.quake = 0;
    s.phase = 'dive';
    s.dt = 0;
    s.falls = [];
    this.headingUp = false;
    this.dirty = true;
    this.res = {
      dive: s.dive,
      earned: 0,
      blackout: false,
      lost: 0,
      maxDepth: 0,
      o2Left: 0,
      bag: [0, 0, 0, 0],
      bagW: 0,
      bagCap: p.bagCap,
      drops: 0,
      dropValue: 0,
      leftFull: 0,
      pickups: 0,
      hits: 0,
      broke: 0,
      ticks: 0,
      t: { dig: 0, down: 0, up: 0, side: 0, idle: 0 },
      warned: false,
      falls: 0,
      fallsLanded: 0,
      fallsHome: 0,
      rubbleHits: 0,
      fallHits: 0,
      spilled: 0,
      spillValue: 0,
      slack: 9999,
    };
    this.ev({ kind: 'diveStart', x: p.x, y: p.y, v: s.dive + 1 });
    this.recalcDist();
  }

  private endDive(blackout: boolean): void {
    const s = this.s;
    const p = s.player;
    const val = p.bag.reduce((a, b) => a + b.v, 0);
    const r = this.res;
    for (const b of p.bag) r.bag[b.ore - 1]++;
    r.bagW = p.bagW;
    r.maxDepth = p.maxDepth;
    r.ticks = s.dt;
    r.o2Left = Math.max(0, p.o2) / p.o2Max;
    if (blackout && !TUNE.blackoutKeep) {
      r.blackout = true;
      r.lost = val;
      s.metrics.blackouts++;
      if (TUNE.rescue > 0) {
        r.earned = -TUNE.rescue;
        s.metrics.earned -= TUNE.rescue;
        s.money = Math.max(0, s.money - TUNE.rescue);
      }
      this.ev({ kind: 'blackout', x: p.x, y: p.y, v: val });
    } else {
      if (blackout) {
        r.blackout = true;
        s.metrics.blackouts++;
        this.ev({ kind: 'blackout', x: p.x, y: p.y, v: 0 });
      }
      r.earned = val;
      s.money += val;
      s.metrics.earned += val;
      this.ev({ kind: 'sell', x: Math.floor(s.W / 2), y: 0, v: val });
    }
    s.metrics.perDive.push(r.earned);
    s.results.push(r);
    s.falls = [];
    this.countShafts();
    p.bag = [];
    p.bagW = 0;
    p.x = Math.floor(s.W / 2);
    p.y = 0;
    s.dive++;
    if (s.dive >= s.dives) {
      s.over = true;
      s.phase = 'boat';
      s.offers = [];
      this.ev({ kind: 'over', x: p.x, y: 0, v: s.metrics.earned });
      return;
    }
    s.phase = 'boat';
    // 3つの強化を見せる（上限に届いた物は出さない）
    const all = (Object.keys(UPGRADES) as UpgradeId[]).filter((k) => s.upgrades[k] < UPGRADES[k].max);
    const offers: UpgradeId[] = [];
    while (offers.length < 3 && all.length) offers.push(all.splice(randInt(this.rng, all.length), 1)[0]);
    s.offers = offers;
  }

  /** 掘ったマスと、岩の上面（最初の地図で一番上の岩）から入った縦坑の口の数 */
  private countShafts(): void {
    const s = this.s;
    const { W, H } = s;
    let dug = 0;
    let shafts = 0;
    for (let x = 1; x < W - 1; x++) {
      let top = -1;
      for (let y = 0; y < H; y++)
        if (this.orig[y * W + x] !== T.WATER) {
          top = y;
          break;
        }
      if (top >= 0 && s.tiles[top * W + x] === T.WATER && (x === 1 || s.tiles[top * W + x - 1] !== T.WATER || this.orig[top * W + x - 1] === T.WATER)) shafts++;
    }
    for (let i = 0; i < W * H; i++) if (this.orig[i] !== T.WATER && s.tiles[i] === T.WATER) dug++;
    s.metrics.dug = dug;
    s.metrics.shafts = shafts;
  }

  private ev(e: Ev): void {
    this.s.events.push(e);
  }

  // ─────────────── 1 tick ───────────────

  step(a: Action): void {
    const s = this.s;
    if (s.over) return;
    if (this.needRecalc()) this.recalcDist();
    s.events = [];
    s.tick++;
    if (s.phase === 'boat') {
      if (a.type === 'buy' && s.offers.includes(a.id)) {
        const lv = s.upgrades[a.id];
        const pr = priceOf(lv);
        if (s.money >= pr && lv < UPGRADES[a.id].max) {
          s.money -= pr;
          s.upgrades[a.id]++;
          this.ev({ kind: 'buy', x: s.player.x, y: 0, v: pr, text: a.id });
          this.startDive();
        }
      } else if (a.type === 'skip') this.startDive();
      return;
    }
    this.diveTick(a);
  }

  private diveTick(a: Action): void {
    const s = this.s;
    const p = s.player;
    const W = s.W;
    s.dt++;
    const tt = this.res.t;
    let did: 'dig' | 'down' | 'up' | 'side' | 'idle' = 'idle';
    if (p.cd > 0) {
      p.cd--;
      // 動けない間も「今していること」に数える
      did = this.lastDid;
    } else if (a.type === 'move') {
      const nx = p.x + DX[a.dir];
      const ny = p.y + DY[a.dir];
      p.face = a.dir;
      if (nx >= 0 && nx < W && ny >= 0 && ny < s.H && s.tiles[ny * W + nx] === T.WATER) {
        p.x = nx;
        p.y = ny;
        p.cd = swimCdOf(effW(p.bagW, s.upgrades.bag), s.upgrades.fins, a.dir) - 1;
        did = a.dir === 2 ? 'down' : a.dir === 0 ? 'up' : 'side';
        if (ny > 0) p.left = true;
        if (ny > p.maxDepth) p.maxDepth = ny;
        if (ny > s.deepest) {
          // 10行ごとに「初めて届いた」
          if (Math.floor(ny / 10) > Math.floor(s.deepest / 10)) this.ev({ kind: 'deepest', x: nx, y: ny, v: ny });
          s.deepest = ny;
          s.metrics.deepest = ny;
        }
        // 落ちている鉱石を拾う
        const i = ny * W + nx;
        if (s.loose[i]) {
          const o = s.loose[i] as OreId;
          const inf = oreInfo(o);
          if (p.bagW + inf.w <= p.bagCap) {
            p.bag.push({ ore: o, w: inf.w, v: inf.v, y: ny });
            p.bagW += inf.w;
            s.loose[i] = 0;
            this.res.pickups++;
            this.ev({ kind: 'pickup', x: nx, y: ny, ore: o, v: inf.v });
          }
        }
      }
    } else if (a.type === 'dig') {
      const nx = p.x + DX[a.dir];
      const ny = p.y + DY[a.dir];
      p.face = a.dir;
      const i = ny * W + nx;
      const t = nx >= 0 && nx < W && ny >= 0 && ny < s.H ? s.tiles[i] : T.BEDROCK;
      if (t !== T.WATER && t !== T.BEDROCK) {
        s.dmg[i]++;
        p.cd = TUNE.digCd - 1;
        p.o2 -= TUNE.digO2;
        this.res.hits++;
        if (s.rubble[i]) this.res.rubbleHits++;
        did = 'dig';
        p.quake += 1;
        if (s.dmg[i] * p.pick >= hardOf(t)) {
          s.tiles[i] = T.WATER;
          s.dmg[i] = 0;
          s.rubble[i] = 0;
          this.res.broke++;
          this.dirty = true;
          this.ev({ kind: 'break', x: nx, y: ny, v: t });
          const o = s.ore[i];
          if (o) {
            s.ore[i] = 0;
            const inf = oreInfo(o);
            if (p.bagW + inf.w <= p.bagCap) {
              p.bag.push({ ore: o as OreId, w: inf.w, v: inf.v, y: ny });
              p.bagW += inf.w;
              this.ev({ kind: 'ore', x: nx, y: ny, ore: o, v: inf.v });
            } else {
              s.loose[i] = o;
              this.res.leftFull++;
              this.ev({ kind: 'oreFull', x: nx, y: ny, ore: o, v: inf.v });
            }
          }
        } else this.ev({ kind: 'hit', x: nx, y: ny, v: t });
      }
    } else if (a.type === 'drop') {
      const it = p.bag[a.slot];
      if (it) {
        p.bag.splice(a.slot, 1);
        p.bagW -= it.w;
        this.res.drops++;
        this.res.dropValue += it.v;
        this.ev({ kind: 'drop', x: p.x, y: p.y, ore: it.ore, v: it.v });
      }
    }
    this.lastDid = did;
    tt[did]++;
    p.quake *= TUNE.quakeDecay;
    if (p.quake < 0.01) p.quake = 0;
    if (p.y > 0 && this.frng() * 10000 < p.quake * TUNE.fallP) this.makeFall();
    this.tickFalls();
    if (this.needRecalc()) this.recalcDist();
    else this.updEst();
    // 一番深い所から上へ向かい始めたか（落石が帰り道を塞いだかの記録用）
    if (did === 'up' && !this.headingUp && p.y < p.maxDepth - 1) this.headingUp = true;
    if (did === 'down' && p.y >= p.maxDepth) this.headingUp = false;
    // 一番ぎりぎりだった時の「残り − 帰り分」（潜りの中の最小）
    if (p.left && p.y > 0) {
      const sl = Math.round(p.o2 - p.returnEst);
      if (this.res.slack === 9999 || sl < this.res.slack) this.res.slack = sl;
    }
    // 酸素
    p.drain = p.y > 0 ? drainAt(p.y, effW(p.bagW, s.upgrades.bag)) : 0;
    p.o2 -= p.drain;
    if (p.left && !this.res.warned && p.y > 0 && p.o2 < p.returnEst) {
      this.res.warned = true;
      this.ev({ kind: 'warn', x: p.x, y: p.y });
    }
    if (p.o2 <= 0) {
      p.o2 = 0;
      this.endDive(true);
      return;
    }
    if (p.left && p.y === 0) {
      this.ev({ kind: 'surface', x: p.x, y: 0 });
      this.endDive(false);
    }
  }

  // ─────────────── 落石 ───────────────

  /** 揺れから: 帰り道（今の所から水面まで）の水のマスに前触れを出す */
  private makeFall(): void {
    const s = this.s;
    if (TUNE.fallP <= 0) return;
    const W = s.W;
    const p = s.player;
    const cand: { i: number; tile: number }[] = [];
    let j = s.surfNext[p.y * W + p.x];
    let n = 0;
    while (j >= 0 && n++ < 400) {
      const x = j % W;
      const y = (j / W) | 0;
      if (y >= TUNE.fallMinY && s.tiles[j] === T.WATER && !s.falls.some((f) => f.y * W + f.x === j)) {
        // 崩れてくる岩: 上か左右の岩（上を優先）
        let tile = -1;
        for (const k of [0, 1, 3]) {
          const t = s.tiles[(y + DY[k]) * W + x + DX[k]];
          if (t !== T.WATER && t !== T.BEDROCK) {
            tile = t;
            break;
          }
        }
        if (tile >= 0) cand.push({ i: j, tile: Math.min(T.BASALT, tile + TUNE.rubbleUp) });
      }
      j = s.surfNext[j];
    }
    if (!cand.length) return;
    const c = cand[Math.floor(this.frng() * cand.length)];
    const t = TUNE.fallDelay + Math.floor(this.frng() * (TUNE.fallDelayR + 1));
    // 崩れるのは選んだマスから水面側へ fallLen マス（帰り道に沿って、水のマスだけ）
    let i = c.i;
    for (let k = 0; k < TUNE.fallLen && i >= 0; k++) {
      const y = (i / W) | 0;
      if (y < TUNE.fallMinY || s.tiles[i] !== T.WATER || s.falls.some((f) => f.y * W + f.x === i)) break;
      s.falls.push({ x: i % W, y, t, tile: c.tile });
      i = s.surfNext[i];
    }
    this.res.falls++;
    this.ev({ kind: 'fallWarn', x: c.i % W, y: (c.i / W) | 0, v: t });
  }

  /** 袋の i 番目がこぼれて、真下の水へ沈む（岩か落ちている物に当たるまで、最大4マス） */
  private spill(slot: number): void {
    const s = this.s;
    const p = s.player;
    const W = s.W;
    const it = p.bag[slot];
    p.bag.splice(slot, 1);
    p.bagW -= it.w;
    let y = p.y;
    for (let k = 0; k < 4; k++) {
      const j = (y + 1) * W + p.x;
      if (y + 1 >= s.H || s.tiles[j] !== T.WATER || s.loose[j] || s.falls.some((f) => f.x === p.x && f.y === y + 1)) break;
      y++;
    }
    // 自分のいるマスにしか置けない時は、1つ上か横の水を探す（同じマスでは拾えないので）
    if (y === p.y) {
      for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0]]) {
        const j = (p.y + dy) * W + p.x + dx;
        if (p.y + dy > 0 && s.tiles[j] === T.WATER && !s.loose[j]) {
          s.loose[j] = it.ore;
          this.res.spilled++;
          this.res.spillValue += it.v;
          this.ev({ kind: 'spill', x: p.x + dx, y: p.y + dy, ore: it.ore, v: it.v });
          return;
        }
      }
      // 置き場が無い: 沈んで無くなる
      this.res.spilled++;
      this.res.spillValue += it.v;
      this.ev({ kind: 'spill', x: p.x, y: p.y, ore: it.ore, v: it.v, text: 'lost' });
      return;
    }
    s.loose[y * W + p.x] = it.ore;
    this.res.spilled++;
    this.res.spillValue += it.v;
    this.ev({ kind: 'spill', x: p.x, y, ore: it.ore, v: it.v });
  }

  private tickFalls(): void {
    const s = this.s;
    if (!s.falls.length) return;
    const W = s.W;
    const p = s.player;
    const keep = [];
    for (const f of s.falls) {
      if (--f.t > 0) {
        keep.push(f);
        continue;
      }
      const i = f.y * W + f.x;
      if (p.x === f.x && p.y === f.y) {
        // 真下にいた: 当たって息が上がる（岩は砕けて散る）
        p.o2 -= TUNE.fallHurt;
        p.cd = Math.max(p.cd, 4);
        this.res.fallHits++;
        this.ev({ kind: 'fallHit', x: f.x, y: f.y, v: TUNE.fallHurt });
        // 袋の上の物がこぼれて、下の水へ沈む（拾い直せる）
        for (let k = 0; k < TUNE.fallSpill && p.bag.length; k++) this.spill(p.bag.length - 1);
        continue;
      }
      if (s.tiles[i] !== T.WATER) continue;
      // 帰り道（今の所より水面側）を塞いだか
      let onPath = false;
      let j = s.surfNext[p.y * W + p.x];
      let n = 0;
      while (j >= 0 && n++ < 400) {
        if (j === i) {
          onPath = true;
          break;
        }
        j = s.surfNext[j];
      }
      s.tiles[i] = f.tile;
      s.dmg[i] = 0;
      s.rubble[i] = 1;
      if (s.loose[i]) {
        s.ore[i] = s.loose[i];
        s.loose[i] = 0;
      }
      this.dirty = true;
      this.res.fallsLanded++;
      if (onPath && this.headingUp) this.res.fallsHome++;
      this.ev({ kind: 'fall', x: f.x, y: f.y, v: f.tile, text: onPath ? 'path' : '' });
    }
    s.falls = keep;
  }
}

/** 袋の物の値段の合計 */
export const bagValue = (bag: BagItem[]): number => bag.reduce((a, b) => a + b.v, 0);
export { type Dir };

function s_tilesCopy(a: number[]): number[] {
  return a.slice();
}

/** 小さなヒープ（Dijkstra 用） */
class MinHeap {
  k: number[] = [];
  v: number[] = [];
  push(key: number, val: number): void {
    const k = this.k;
    const v = this.v;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const q = (i - 1) >> 1;
      if (k[q] <= k[i]) break;
      [k[q], k[i]] = [k[i], k[q]];
      [v[q], v[i]] = [v[i], v[q]];
      i = q;
    }
  }
  pop(): number {
    const k = this.k;
    const v = this.v;
    const top = v[0];
    const lk = k.pop() as number;
    const lv = v.pop() as number;
    if (k.length) {
      k[0] = lk;
      v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < k.length && k[l] < k[m]) m = l;
        if (r < k.length && k[r] < k[m]) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i], k[m]];
        [v[m], v[i]] = [v[i], v[m]];
        i = m;
      }
    }
    return top;
  }
  get size(): number {
    return this.k.length;
  }
}
