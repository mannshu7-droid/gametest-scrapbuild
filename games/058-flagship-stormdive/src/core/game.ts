/**
 * 058-flagship-stormdive のロジック（純TS、描画なし、決定論）。
 * 水面の岩礁の上の小屋から真下の岩場へ潜り、鉱石を掘って酸素が切れる前に持ち帰る（057 の帰り分・落石・重さ）。
 * 持ち帰った ¥ は小屋の金庫に入り、そのまま壁（西・東・屋根）と強化の通貨（054 の 1個＝¥＝守り）。
 * 日ごとに嵐が来る: 予告（向き・時刻）→前触れ→嵐（風上の面の一番外の壁から削る、回ることがあり8秒前に風見の前触れ）→終わり（056）。
 * 壁が0枚の面に風が当たると金庫が吹き散らされる（読み違えた時に失う物）。3日＝3つの嵐を越えて残った ¥ がスコア。
 */
import { mulberry32, randInt, type Rng } from './rng';
import {
  T,
  ORE,
  DX,
  DY,
  FACES,
  type Action,
  type Dir,
  type Face,
  type GameState,
  type BagItem,
  type DiveResult,
  type StormResult,
  type OreId,
  type UpgradeId,
  type Ev,
} from './types';

export const VERSION = '0.3.0';

/** 調整値（simulate の --tune と URL の ?tune= で上書きできる） */
export const TUNE = {
  W: 24,
  H: 52,
  /** 日（＝嵐）の数 */
  days: 3,
  /** 層の境目（行）: 砂→岩→硬い岩→玄武岩 */
  l1: 14,
  l2: 26,
  l3: 40,
  hSand: 1,
  hStone: 2,
  hHard: 4,
  hBasalt: 8,
  vCopper: 3,
  wCopper: 2,
  vSilver: 8,
  wSilver: 2,
  vGold: 18,
  wGold: 3,
  vGem: 45,
  wGem: 3,
  oreSand: 7,
  oreStone: 8,
  oreHard: 7,
  oreBasalt: 7,
  caves: 3,
  caveLen: 45,
  /** 酸素 */
  o2: 480,
  o2Tank: 120,
  drain: 1,
  depthK: 0.012,
  weightK: 0.03,
  digO2: 2,
  digCd: 3,
  swimCd: 2,
  finsStep: 3,
  bag: 12,
  bagUp: 3,
  bagFloat: 1,
  price1: 30,
  price2: 70,
  price3: 130,
  upCd: 1,
  upWK: 0.5,
  /** 落石（057 v3） */
  fallP: 22,
  quakeDecay: 0.99,
  fallLen: 6,
  fallDelay: 15,
  fallDelayR: 20,
  fallHurt: 25,
  fallMinY: 12,
  rubbleUp: 1,
  fallSpill: 1,
  rescue: 20,
  /** 水圧の鍵: ボンベの段ごとに降りられる層が1つ増える（0 段は硬い岩の手前まで） */
  pressureKey: 1,
  // ─── 嵐（056） ───
  /** 0 で嵐なし（対照: 予告も締め切りも無い） */
  storm: 1,
  /** 嵐が来る時刻（日の始まりから tick）の下限と幅 */
  arr1: 330,
  arr2: 420,
  arr3: 500,
  arrR: 200,
  /** 予告は来る何 tick 前に出るか・前触れは何 tick 前か */
  fcLead: 300,
  omenLead: 100,
  dur: 250,
  /** 強さ（1 tick に削る HP） */
  rate1: 1.25,
  rate2: 1.4,
  rate3: 1.8,
  /** 回る確率・回る時刻（来てから）・風見の前触れ（回る何 tick 前） */
  pVeer: 0.5,
  veerMin: 60,
  veerMax: 160,
  veerWarn: 80,
  /** 対照: 0 で予告に向きを出さない（嵐が来るまで向きが分からない） */
  fcDir: 1,
  /** 嵐の間に潜っていると酸素の減り ×stormDrain（荒れた海） */
  stormDrain: 2.2,
  /** 壁が0枚の面に風が当たる間、金庫が 1 tick に breachRate ずつ吹き散らされる */
  breachRate: 0.008,
  /** 壁 */
  layerHp: 50,
  mortarK: 0.35,
  costSide: 3,
  costRoof: 5,
  cdSide: 25,
  cdRoof: 40,
  /** 嵐の中で壁を重ねると時間が何倍かかるか（風で板が押さえにくい） */
  stormBuildK: 2.5,
  repairHp: 10,
  repairCost: 0,
  repairCd: 10,
  /** 1日に潜れる回数（ボンベの本数。嵐が過ぎると詰め直す） */
  tanksPerDay: 2,
  /** 小屋の最初の壁（各面） */
  startLayers: 1,
  /** 対照: 酸素が減らない */
  o2Inf: 0,
  // ─── v0.2.0（v1 レビューの重大2つ） ───
  /** 嵐が来てからこの tick の間は水面が荒れて小屋に上がれない（潜っていたら荒れた海で待つ）。その間は潜れない。0 で v1 と同じ */
  stormLock: 60,
  /** 嵐の間に小屋が無人（潜っている）なら、風が壁を削る速さ ×unattendK（誰も押さえていない） */
  unattendK: 1.6,
  /** ボンベ2本の後の「素潜り」（短いボンベ）の本数と、酸素の割合 */
  shortTanks: 1,
  shortFrac: 0.5,
  // ─── v0.3.0（v2 レビューの重大と中） ───
  /** 予告で見せる到着時刻の幅（tick）。本当の到着はこの幅のどこか（一様）で、前触れ（omenLead 前）で確定する。0 で v2 と同じ（ぴったり分かる） */
  fcErr: 120,
  /** 前触れでも残す幅（tick）。前触れが出る時刻もずらす（前触れで確定させない）。0 で前触れで到着がぴったり分かる */
  omenErr: 100,
  /** 嵐が海底をかき回して、2日目からの朝に新しい鉱石が出る数（掘った穴の壁・洞窟の壁など水に面した岩に、深いほど多く良い物） */
  regrow: 6,
  /** 新しい鉱石が出る一番浅い行 */
  regrowMinY: 10,
  /** 嵐に捕まった時（潜っている間に嵐が来た）、荒れた波が袋の物をこの割合（切り上げ）さらう。0 で無し */
  lateLoss: 0,
};

export const UPGRADES: Record<UpgradeId, { name: string; desc: string; max: number }> = {
  tank: { name: '耐圧ボンベ', desc: '酸素 +120・1つ深い層へ降りられる（水圧の鍵）', max: 3 },
  pick: { name: '重いつるはし', desc: '叩く力 +1（硬い岩が早く崩れる）', max: 3 },
  bag: { name: '浮き付きの大きい袋', desc: '袋の上限 +3kg・重さの罰 −1kg', max: 3 },
  mortar: { name: '漆喰', desc: '壁1枚の強さ +35%（今ある壁も）', max: 3 },
};

const TUNE_V2 = { ...TUNE };
/** v1 の調整（比べる用）: 嵐の間も浮上できる・無人でも同じ速さ・素潜りなし・1日目の強さ 1.0 */
const PRESETS: Record<string, Partial<typeof TUNE>> = {
  v1: { stormLock: 0, unattendK: 1, shortTanks: 0, rate1: 1.0, fcErr: 0, omenErr: 0, regrow: 0, lateLoss: 0 },
  v2: { fcErr: 0, omenErr: 0, regrow: 0, lateLoss: 0 },
};
export function applyPreset(name: string | null): void {
  Object.assign(TUNE, TUNE_V2, (name && PRESETS[name]) || {});
}

/** 1日に潜れる回数（ボンベ＋素潜り） */
export const divesPerDay = (): number => TUNE.tanksPerDay + TUNE.shortTanks;
/** 嵐の間で、水面に上がれない（潜れない）か */
export const locked = (s: GameState): boolean => s.storm.phase === 'storm' && s.dayT - s.storm.arrive < TUNE.stormLock;
/** 水面に上がれるようになる時刻（日の始まりから） */
export const unlockAt = (s: GameState): number => s.storm.arrive + Math.min(TUNE.stormLock, TUNE.dur);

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

export const hitsFor = (tile: number, p: number): number => Math.ceil(hardOf(tile) / p);

export const effW = (w: number, bagLv: number): number => Math.max(0, w - TUNE.bagFloat * bagLv);

export const drainAt = (y: number, w: number): number => TUNE.drain * (1 + Math.max(0, y) * TUNE.depthK) * (1 + w * TUNE.weightK);

export const swimCdOf = (w: number, dir: number = 2): number =>
  dir === 0 ? TUNE.upCd + Math.floor((w * TUNE.upWK) / TUNE.finsStep) : TUNE.swimCd + Math.floor(w / TUNE.finsStep);

export const digO2At = (y: number, w: number): number => TUNE.digCd * drainAt(y, w) + TUNE.digO2;

export const estScale = (w: number, w2: number): number => (drainAt(0, w2) / drainAt(0, w)) * (swimCdOf(w2, 0) / swimCdOf(w, 0));

/** 水圧の鍵: ボンベの段 lv で降りられる一番深い行 */
export const maxRowOf = (lv: number, H: number): number =>
  !TUNE.pressureKey ? H : lv <= 0 ? TUNE.l2 - 1 : lv === 1 ? TUNE.l3 - 1 : H;

export const layerMax = (mortar: number): number => Math.round(TUNE.layerHp * (1 + TUNE.mortarK * mortar));
export const buildCost = (f: Face): number => (f === 'R' ? TUNE.costRoof : TUNE.costSide);
export const buildCd = (f: Face): number => (f === 'R' ? TUNE.cdRoof : TUNE.cdSide);
export const rateOf = (day: number): number => [TUNE.rate1, TUNE.rate2, TUNE.rate3][Math.min(2, day)];
export const arrOf = (day: number): number => [TUNE.arr1, TUNE.arr2, TUNE.arr3][Math.min(2, day)];
/** スコア: 売上 − 壁に使った ¥ − 嵐に吹き散らされた ¥ − 救助代（強化に使った ¥ は引かない＝持ち帰った物は強化にしても値打ちのまま） */
export const scoreOf = (s: GameState): number =>
  Math.floor(s.metrics.earned - s.metrics.wallSpend - s.metrics.repairSpend - s.metrics.stormLost - s.metrics.rescueSpend);
/** 面の残り HP の合計 */
export const faceHp = (layers: number[]): number => layers.reduce((a, b) => a + b, 0);

export class Game {
  readonly seed: number;
  private s: GameState;
  private rng: Rng;
  private dirty = true;
  private res!: DiveResult;
  /** 落石の乱数 */
  private frng!: Rng;
  /** 嵐の乱数 */
  private srng!: Rng;
  private orig: number[] = [];
  private costW = -1;
  private headingUp = false;
  /** 見せる前の嵐の中身（予告・風見の前触れで state に出す） */
  private secret = { dir: 'W' as Face, veerTo: 'E' as Face, veerAt: -1 };
  private sr: StormResult | null = null;
  private lostAcc = 0;

  constructor(seed: number) {
    this.seed = seed;
    this.rng = mulberry32(seed * 7919 + 13);
    this.frng = mulberry32(seed * 104729 + 71);
    this.srng = mulberry32(seed * 15485863 + 29);
    const W = TUNE.W;
    const H = TUNE.H;
    const L = () => new Array(TUNE.startLayers).fill(TUNE.layerHp);
    this.s = {
      seed,
      tick: 0,
      W,
      H,
      surfaceY: 0,
      hutX: Math.floor(W / 2),
      tiles: new Array(W * H).fill(T.WATER),
      ore: new Array(W * H).fill(0),
      dmg: new Array(W * H).fill(0),
      loose: new Array(W * H).fill(0),
      surfDist: new Array(W * H).fill(-1),
      surfCost: new Array(W * H).fill(1e9),
      surfTime: new Array(W * H).fill(1e9),
      surfNext: new Array(W * H).fill(-1),
      rubble: new Array(W * H).fill(0),
      falls: [],
      phase: 'base',
      day: 0,
      days: TUNE.days,
      dayT: 0,
      dive: 0,
      dives: 0,
      dt: 0,
      storm: {
        phase: 'calm',
        arrive: 0,
        arriveMin: 0,
        arriveMax: 0,
        fcAt: -1,
        fixed: false,
        dur: TUNE.dur,
        rate: 0,
        dir: '',
        veerTo: '',
        veerAt: -1,
        veerWarned: false,
        veered: false,
        veerCand: [],
      },
      hut: { W: L(), E: L(), R: L(), maxHp: TUNE.layerHp },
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
        maxRow: maxRowOf(0, H),
        returnEst: 0,
        returnTime: 0,
        returnRisk: 0,
        quake: 0,
        drain: 0,
        left: false,
        maxDepth: 0,
      },
      deepest: 0,
      money: 0,
      upgrades: { tank: 0, pick: 0, bag: 0, mortar: 0 },
      offers: [],
      bought: [],
      results: [],
      storms: [],
      fresh: [],
      events: [],
      over: false,
      metrics: { score: 0, earned: 0, blackouts: 0, deepest: 0, stormLost: 0, wallSpend: 0, repairSpend: 0, upSpend: 0, rescueSpend: 0, breachTicks: 0, dug: 0 },
    };
    this.genMap();
    this.orig = this.s.tiles.slice();
    this.startDay(0);
  }

  get over(): boolean {
    return this.s.over;
  }

  peek(): GameState {
    if (this.needRecalc()) this.recalcDist();
    return this.s;
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.peek()));
  }

  // ─────────────── 地図（057 と同じ） ───────────────

  private genMap(): void {
    const s = this.s;
    const { W, H } = s;
    const r = this.rng;
    const at = (x: number, y: number) => y * W + x;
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
          const j = Math.floor(r() * 3) - 1;
          const yy = y + j;
          t = yy < TUNE.l1 ? T.SAND : yy < TUNE.l2 ? T.STONE : yy < TUNE.l3 ? T.HARD : T.BASALT;
        }
        s.tiles[at(x, y)] = t;
      }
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

  /** 水面までの一番安い帰り道（酸素）と、その道の時間（tick） */
  private recalcDist(): void {
    const s = this.s;
    const { W, H } = s;
    const p = s.player;
    const w = effW(p.bagW, s.upgrades.bag);
    const cost = s.surfCost;
    const tim = s.surfTime;
    const nxt = s.surfNext;
    const dist = s.surfDist;
    cost.fill(1e9);
    tim.fill(1e9);
    nxt.fill(-1);
    dist.fill(-1);
    const done = new Uint8Array(W * H);
    const h = new MinHeap();
    for (let x = 0; x < W; x++)
      if (s.tiles[x] === T.WATER) {
        cost[x] = 0;
        tim[x] = 0;
        dist[x] = 0;
        h.push(0, x);
      }
    const cdUp = swimCdOf(w, 0);
    const cdDown = swimCdOf(w, 2);
    while (h.size) {
      const i = h.pop();
      if (done[i]) continue;
      done[i] = 1;
      const x = i % W;
      const y = (i / W) | 0;
      const ti = s.tiles[i];
      const hitsI = ti === T.WATER ? 0 : Math.max(1, Math.ceil(hardOf(ti) / p.pick) - s.dmg[i]);
      for (let k = 0; k < 4; k++) {
        const nx = x + DX[k];
        const ny = y + DY[k];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (done[j] || s.tiles[j] === T.BEDROCK) continue;
        const dirJI = (k + 2) % 4;
        const cd = dirJI === 0 ? cdUp : cdDown;
        const c = hitsI * digO2At(ny, w) + cd * drainAt(y, w);
        const nc = cost[i] + c;
        if (nc < cost[j]) {
          cost[j] = nc;
          tim[j] = tim[i] + hitsI * TUNE.digCd + cd;
          nxt[j] = i;
          dist[j] = dist[i] + 1;
          h.push(nc, j);
        }
      }
    }
    this.costW = p.bagW * 100 + p.pick * 10;
    this.dirty = false;
    this.updEst();
  }

  private updEst(): void {
    const s = this.s;
    const p = s.player;
    const i = p.y * s.W + p.x;
    const sd = this.stormMul();
    let est = s.surfCost[i] * sd;
    if (locked(s) && s.phase === 'dive') {
      // 嵐が終わるまで水面の下で待つ分（一番浅い所の減り）
      const rem = Math.max(0, unlockAt(s) - s.dayT);
      est = Math.max(est, rem * drainAt(1, effW(p.bagW, s.upgrades.bag)) * sd + s.surfCost[i]);
    }
    p.returnEst = Math.round(est * 10) / 10;
    p.returnTime = s.surfTime[i] + Math.max(0, p.cd);
    let risk = 0;
    if (s.falls.length) {
      const w = effW(p.bagW, s.upgrades.bag);
      let at = i;
      let j = s.surfNext[i];
      let ticks = Math.max(0, p.cd);
      let n = 0;
      while (j >= 0 && n++ < 400) {
        const t = s.tiles[j];
        if (t !== T.WATER) ticks += Math.max(1, Math.ceil(hardOf(t) / p.pick) - s.dmg[j]) * TUNE.digCd;
        const dy = ((j / s.W) | 0) - ((at / s.W) | 0);
        ticks += swimCdOf(w, dy < 0 ? 0 : 2);
        for (const f of s.falls)
          if (f.y * s.W + f.x === j && f.t <= ticks) risk += Math.ceil(hardOf(f.tile) / p.pick) * digO2At(f.y + 1, w);
        at = j;
        j = s.surfNext[j];
      }
    }
    p.returnRisk = Math.round(risk * sd * 10) / 10;
  }

  /** 嵐の間は海が荒れて酸素の減りが増える */
  private stormMul(): number {
    return this.s.storm.phase === 'storm' ? TUNE.stormDrain : 1;
  }

  private needRecalc(): boolean {
    const p = this.s.player;
    return this.dirty || this.costW !== p.bagW * 100 + p.pick * 10;
  }

  // ─────────────── 日・潜り ───────────────

  private startDay(d: number): void {
    const s = this.s;
    s.day = d;
    s.dayT = 0;
    s.dive = 0;
    s.phase = 'base';
    s.offers = [];
    s.bought = [];
    const r = this.srng;
    const st = s.storm;
    const arrive = arrOf(d) + Math.floor(r() * (TUNE.arrR + 1));
    const dirs: Face[] = FACES;
    const dir = dirs[randInt(r, 3)];
    const others = dirs.filter((f) => f !== dir);
    const veerTo = others[randInt(r, 2)];
    const veers = r() < TUNE.pVeer;
    const veerAt = veers ? arrive + TUNE.veerMin + Math.floor(r() * (TUNE.veerMax - TUNE.veerMin + 1)) : -1;
    this.secret = { dir, veerTo, veerAt };
    // 予告の時刻の誤差: 予告が出る時刻を u ずらし、見せる幅の中のどこに本当の到着があるかを読めなくする
    const u = TUNE.fcErr > 0 ? Math.floor(r() * (TUNE.fcErr + 1)) : 0;
    this.fcAtReal = arrive - TUNE.fcLead + u - Math.floor(TUNE.fcErr / 2);
    const v = TUNE.omenErr > 0 ? Math.floor(r() * (TUNE.omenErr + 1)) : 0;
    this.omenAtReal = arrive - TUNE.omenLead + v - Math.floor(TUNE.omenErr / 2);
    s.fresh = [];
    if (d > 0 && TUNE.regrow > 0) this.regrowOre(d);
    Object.assign(st, {
      phase: 'calm',
      arrive: -1,
      arriveMin: arrOf(d),
      arriveMax: arrOf(d) + TUNE.arrR,
      fcAt: -1,
      fixed: false,
      dur: TUNE.dur,
      rate: rateOf(d),
      dir: '',
      veerTo: '',
      veerAt: -1,
      veerWarned: false,
      veered: false,
      veerCand: [],
    });
    this.arriveReal = arrive;
    this.toBase();
    this.ev({ kind: 'dayStart', x: s.hutX, y: 0, v: d + 1 });
  }

  /** 本当の到着時刻（前触れが出るまで state には出さない） */
  private arriveReal = 0;
  /** 予告が出る時刻 */
  private fcAtReal = 0;
  /** 前触れが出る時刻 */
  private omenAtReal = 0;

  /** 嵐が海底をかき回す: 水に面した岩に新しい鉱石（深いほど多く、層に応じた物） */
  private regrowOre(d: number): void {
    const s = this.s;
    const { W, H } = s;
    const r = mulberry32(this.seed * 31337 + d * 977 + 5);
    const cand: { i: number; w: number }[] = [];
    let tot = 0;
    for (let y = TUNE.regrowMinY; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        const t = s.tiles[i];
        if (t === T.WATER || t === T.BEDROCK || s.ore[i]) continue;
        let open = false;
        for (let k = 0; k < 4; k++) if (s.tiles[(y + DY[k]) * W + x + DX[k]] === T.WATER) open = true;
        if (!open) continue;
        const w = 1 + (y - TUNE.regrowMinY) / 10;
        cand.push({ i, w });
        tot += w;
      }
    const fresh: number[] = [];
    for (let k = 0; k < TUNE.regrow && cand.length; k++) {
      let q = r() * tot;
      let c = 0;
      while (c < cand.length - 1 && q > cand[c].w) q -= cand[c++].w;
      const { i, w } = cand.splice(c, 1)[0];
      tot -= w;
      const t = s.tiles[i];
      const z = r();
      s.ore[i] =
        t === T.SAND ? ORE.COPPER : t === T.STONE ? (z < 0.4 ? ORE.COPPER : ORE.SILVER) : t === T.HARD ? (z < 0.4 ? ORE.SILVER : ORE.GOLD) : z < 0.4 ? ORE.GOLD : ORE.GEM;
      fresh.push(i);
    }
    s.fresh = fresh;
    this.dirty = true;
    if (fresh.length) this.ev({ kind: 'regrow', x: s.hutX, y: 0, v: fresh.length });
  }

  /** 小屋に入る（酸素は満タン） */
  private toBase(): void {
    const s = this.s;
    const p = s.player;
    const u = s.upgrades;
    s.phase = 'base';
    p.x = s.hutX;
    p.y = 0;
    p.face = 2;
    p.o2Max = TUNE.o2 + TUNE.o2Tank * u.tank;
    p.o2 = p.o2Max;
    p.cd = 0;
    p.bag = [];
    p.bagW = 0;
    p.bagCap = TUNE.bag + TUNE.bagUp * u.bag;
    p.pick = 1 + u.pick;
    p.maxRow = maxRowOf(u.tank, s.H);
    p.left = false;
    p.maxDepth = 0;
    p.quake = 0;
    p.drain = 0;
    s.falls = [];
    this.dirty = true;
  }

  private startDive(): void {
    const s = this.s;
    const p = s.player;
    this.toBase();
    if (s.dive >= TUNE.tanksPerDay) {
      // 素潜り（短いボンベ）
      p.o2Max = Math.round(p.o2Max * TUNE.shortFrac);
      p.o2 = p.o2Max;
    }
    s.phase = 'dive';
    s.dt = 0;
    this.headingUp = false;
    const st = s.storm;
    this.res = {
      day: s.day,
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
      leftFull: 0,
      hits: 0,
      ticks: 0,
      warned: false,
      falls: 0,
      fallsHome: 0,
      fallHits: 0,
      spilled: 0,
      slack: 9999,
      toStorm: -1,
      fcWhileDiving: false,
      inStorm: st.phase === 'storm',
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
    const st = s.storm;
    r.toStorm = st.phase === 'calm' ? -1 : st.phase === 'storm' || st.phase === 'done' ? -(s.dayT - st.arrive) : st.arrive - s.dayT;
    if (blackout) {
      r.blackout = true;
      r.lost = val;
      s.metrics.blackouts++;
      r.earned = -Math.min(s.money, TUNE.rescue);
      s.metrics.rescueSpend -= r.earned;
      s.money = Math.max(0, s.money - TUNE.rescue);
      this.ev({ kind: 'blackout', x: p.x, y: p.y, v: val });
    } else {
      r.earned = val;
      s.money += val;
      s.metrics.earned += val;
      this.ev({ kind: 'sell', x: s.hutX, y: 0, v: val });
    }
    s.results.push(r);
    s.dive++;
    s.dives++;
    this.toBase();
    this.countDug();
    if (st.phase === 'done') this.afterStorm();
  }

  private countDug(): void {
    const s = this.s;
    let dug = 0;
    for (let i = 0; i < s.W * s.H; i++) if (this.orig[i] !== T.WATER && s.tiles[i] === T.WATER) dug++;
    s.metrics.dug = dug;
  }

  /** 嵐が終わって小屋にいる: 野営（強化）か、おしまい */
  private afterStorm(): void {
    const s = this.s;
    if (s.day + 1 >= s.days) {
      s.over = true;
      s.phase = 'base';
      s.metrics.score = scoreOf(s);
      this.ev({ kind: 'over', x: s.hutX, y: 0, v: s.metrics.score });
      return;
    }
    s.phase = 'camp';
    const all = (Object.keys(UPGRADES) as UpgradeId[]).filter((k) => s.upgrades[k] < UPGRADES[k].max);
    const offers: UpgradeId[] = [];
    while (offers.length < 3 && all.length) offers.push(all.splice(randInt(this.rng, all.length), 1)[0]);
    s.offers = offers;
    s.bought = [];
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
    if (s.phase === 'camp') {
      if (a.type === 'buy' && s.offers.includes(a.id) && !s.bought.includes(a.id)) {
        const lv = s.upgrades[a.id];
        const pr = priceOf(lv);
        if (s.money >= pr && lv < UPGRADES[a.id].max) {
          s.money -= pr;
          s.metrics.upSpend += pr;
          s.upgrades[a.id]++;
          s.bought.push(a.id);
          if (a.id === 'mortar') this.applyMortar();
          this.ev({ kind: 'buy', x: s.hutX, y: 0, v: pr, text: a.id });
        }
      } else if (a.type === 'skip') this.startDay(s.day + 1);
      return;
    }
    s.dayT++;
    this.stormTick();
    if (s.over || (s.phase as string) === 'camp') return;
    if (s.phase === 'base') this.baseTick(a);
    else this.diveTick(a);
  }

  private applyMortar(): void {
    const h = this.s.hut;
    const m = layerMax(this.s.upgrades.mortar);
    const d = m - h.maxHp;
    for (const f of FACES) h[f] = h[f].map((v) => v + d);
    h.maxHp = m;
  }

  /** 小屋の中: 壁を重ねる・直す・潜る */
  private baseTick(a: Action): void {
    const s = this.s;
    const p = s.player;
    p.o2 = p.o2Max;
    if (p.cd > 0) {
      p.cd--;
      return;
    }
    const h = s.hut;
    if (a.type === 'build') {
      const c = buildCost(a.face);
      if (s.money >= c) {
        s.money -= c;
        s.metrics.wallSpend += c;
        h[a.face].push(h.maxHp);
        p.cd = Math.round(buildCd(a.face) * (s.storm.phase === 'storm' ? TUNE.stormBuildK : 1)) - 1;
        if (this.sr) {
          if (s.storm.phase === 'storm') this.sr.builds++;
          this.sr.wallSpend += c;
        } else if (s.storm.phase !== 'calm') this.preBuilds++;
        this.preSpend += s.storm.phase === 'storm' ? 0 : c;
        this.ev({ kind: 'build', x: s.hutX, y: 0, v: c, text: a.face });
      }
    } else if (a.type === 'repair') {
      const L = h[a.face];
      if (L.length && L[L.length - 1] < h.maxHp && s.money >= TUNE.repairCost) {
        s.money -= TUNE.repairCost;
        s.metrics.repairSpend += TUNE.repairCost;
        L[L.length - 1] = Math.min(h.maxHp, L[L.length - 1] + TUNE.repairHp);
        p.cd = TUNE.repairCd - 1;
        if (this.sr) this.sr.repairs++;
        this.ev({ kind: 'repair', x: s.hutX, y: 0, v: TUNE.repairHp, text: a.face });
      }
    } else if (a.type === 'move' && a.dir === 2 && s.dive < divesPerDay() && !locked(s)) {
      this.startDive();
      // 最初の一歩
      this.diveTick(a);
    }
  }

  private preBuilds = 0;
  private preSpend = 0;

  /** 嵐の時計: 予告→前触れ→嵐（壁を削る・回る）→終わり */
  private stormTick(): void {
    const s = this.s;
    const st = s.storm;
    const t = s.dayT;
    const A = this.arriveReal;
    if (!TUNE.storm) {
      if (st.phase !== 'done' && t >= A + TUNE.dur) {
        st.phase = 'done';
        if (s.phase === 'base') this.afterStorm();
      }
      return;
    }
    if (st.phase === 'calm' && t >= this.fcAtReal) {
      st.phase = 'forecast';
      st.fcAt = t;
      // 幅を見せる（本当の到着は幅のどこか）。arrive は幅の真ん中の見込み、前触れで確定
      st.arriveMin = t + TUNE.fcLead - Math.floor(TUNE.fcErr / 2);
      st.arriveMax = st.arriveMin + TUNE.fcErr;
      st.arrive = TUNE.fcErr > 0 ? Math.round((st.arriveMin + st.arriveMax) / 2) : A;
      st.fixed = TUNE.fcErr <= 0;
      st.dir = TUNE.fcDir ? this.secret.dir : '';
      st.veerCand = FACES.filter((f) => f !== this.secret.dir);
      this.preBuilds = 0;
      this.preSpend = 0;
      if (s.phase === 'dive') this.res.fcWhileDiving = true;
      this.ev({ kind: 'forecast', x: s.hutX, y: 0, v: A, text: this.secret.dir });
    }
    if (st.phase === 'forecast' && t >= this.omenAtReal) {
      st.phase = 'omen';
      // 前触れで幅を狭める（omenErr 0 ならぴったり確定）
      st.arriveMin = t + TUNE.omenLead - Math.floor(TUNE.omenErr / 2);
      st.arriveMax = st.arriveMin + TUNE.omenErr;
      st.arrive = TUNE.omenErr > 0 ? Math.round((st.arriveMin + st.arriveMax) / 2) : A;
      st.fixed = TUNE.omenErr <= 0;
      this.ev({ kind: 'omen', x: s.hutX, y: 0, text: this.secret.dir });
    }
    if (st.phase === 'omen' && t >= A) {
      st.phase = 'storm';
      st.arrive = A;
      st.arriveMin = A;
      st.arriveMax = A;
      st.fixed = true;
      st.dir = this.secret.dir;
      const h = s.hut;
      this.lostAcc = 0;
      this.sr = {
        day: s.day,
        dir: this.secret.dir,
        veerTo: '',
        layers: [h.W.length, h.E.length, h.R.length],
        windward: h[this.secret.dir].length,
        breachTicks: 0,
        lost: 0,
        repairs: 0,
        builds: 0,
        home: s.phase === 'base',
        preBuilds: this.preBuilds,
        wallSpend: this.preSpend,
        stash: Math.floor(s.money),
      };
      if (s.phase === 'dive') {
        this.res.inStorm = true;
        this.ev({ kind: 'late', x: s.player.x, y: s.player.y });
        const p = s.player;
        const n = Math.ceil(p.bag.length * TUNE.lateLoss);
        let lostV = 0;
        for (let k = 0; k < n && p.bag.length; k++) {
          const it = p.bag.pop()!;
          p.bagW -= it.w;
          lostV += it.v;
          this.res.spilled++;
        }
        if (n > 0) this.ev({ kind: 'washed', x: p.x, y: p.y, v: lostV, text: String(n) });
      }
      this.dirty = true;
      this.ev({ kind: 'stormStart', x: s.hutX, y: 0, text: st.dir });
    }
    if (st.phase !== 'storm') return;
    const V = this.secret.veerAt;
    if (V > 0 && !st.veerWarned && t >= V - TUNE.veerWarn) {
      st.veerWarned = true;
      st.veerTo = this.secret.veerTo;
      st.veerAt = V;
      this.ev({ kind: 'veerWarn', x: s.hutX, y: 0, text: st.veerTo });
    }
    if (V > 0 && !st.veered && t >= V) {
      st.veered = true;
      st.dir = this.secret.veerTo;
      if (this.sr) this.sr.veerTo = this.secret.veerTo;
      this.ev({ kind: 'veer', x: s.hutX, y: 0, text: st.dir });
    }
    // 風上の面の一番外の壁から削る
    const f = st.dir as Face;
    const L = s.hut[f];
    let dmg = st.rate * (s.phase === 'dive' ? TUNE.unattendK : 1);
    while (dmg > 0 && L.length) {
      const top = L[L.length - 1];
      if (top > dmg) {
        L[L.length - 1] = top - dmg;
        dmg = 0;
      } else {
        dmg -= top;
        L.pop();
        this.ev({ kind: 'layerBreak', x: s.hutX, y: 0, text: f, v: L.length });
        if (!L.length) this.ev({ kind: 'breach', x: s.hutX, y: 0, text: f });
      }
    }
    if (!L.length) {
      // 破られた: 金庫が吹き散らされる
      const loss = s.money * TUNE.breachRate;
      s.money -= loss;
      this.lostAcc += loss;
      s.metrics.stormLost += loss;
      s.metrics.breachTicks++;
      if (this.sr) this.sr.breachTicks++;
    }
    if (t >= A + TUNE.dur) {
      st.phase = 'done';
      if (this.sr) {
        this.sr.lost = Math.round(this.lostAcc);
        s.storms.push(this.sr);
        this.sr = null;
      }
      this.ev({ kind: 'stormEnd', x: s.hutX, y: 0, v: Math.round(this.lostAcc) });
      this.dirty = true;
      if (s.phase === 'base') this.afterStorm();
    }
  }

  private diveTick(a: Action): void {
    const s = this.s;
    const p = s.player;
    const W = s.W;
    s.dt++;
    let did: 'dig' | 'down' | 'up' | 'side' | 'idle' = 'idle';
    if (p.cd > 0) {
      p.cd--;
    } else if (a.type === 'move') {
      const nx = p.x + DX[a.dir];
      const ny = p.y + DY[a.dir];
      p.face = a.dir;
      if (ny > p.maxRow) {
        this.ev({ kind: 'pressure', x: p.x, y: p.y, v: p.maxRow });
      } else if (ny === 0 && locked(s)) {
        // 嵐の間は水面が荒れて上がれない
        p.cd = 2;
        this.ev({ kind: 'rough', x: p.x, y: p.y });
      } else if (nx >= 0 && nx < W && ny >= 0 && ny < s.H && s.tiles[ny * W + nx] === T.WATER) {
        p.x = nx;
        p.y = ny;
        p.cd = swimCdOf(effW(p.bagW, s.upgrades.bag), a.dir) - 1;
        did = a.dir === 2 ? 'down' : a.dir === 0 ? 'up' : 'side';
        if (ny > 0) p.left = true;
        if (ny > p.maxDepth) p.maxDepth = ny;
        if (ny > s.deepest) {
          if (Math.floor(ny / 10) > Math.floor(s.deepest / 10)) this.ev({ kind: 'deepest', x: nx, y: ny, v: ny });
          s.deepest = ny;
          s.metrics.deepest = ny;
        }
        const i = ny * W + nx;
        if (s.loose[i]) {
          const o = s.loose[i] as OreId;
          const inf = oreInfo(o);
          if (p.bagW + inf.w <= p.bagCap) {
            p.bag.push({ ore: o, w: inf.w, v: inf.v, y: ny });
            p.bagW += inf.w;
            s.loose[i] = 0;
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
      if (ny > p.maxRow && t !== T.WATER) {
        this.ev({ kind: 'pressure', x: p.x, y: p.y, v: p.maxRow });
      } else if (t !== T.WATER && t !== T.BEDROCK) {
        s.dmg[i]++;
        p.cd = TUNE.digCd - 1;
        if (!TUNE.o2Inf) p.o2 -= TUNE.digO2;
        this.res.hits++;
        did = 'dig';
        p.quake += 1;
        if (s.dmg[i] * p.pick >= hardOf(t)) {
          s.tiles[i] = T.WATER;
          s.dmg[i] = 0;
          s.rubble[i] = 0;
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
        this.ev({ kind: 'drop', x: p.x, y: p.y, ore: it.ore, v: it.v });
      }
    }
    p.quake *= TUNE.quakeDecay;
    if (p.quake < 0.01) p.quake = 0;
    if (p.y > 0 && this.frng() * 10000 < p.quake * TUNE.fallP) this.makeFall();
    this.tickFalls();
    if (this.needRecalc()) this.recalcDist();
    else this.updEst();
    if (did === 'up' && !this.headingUp && p.y < p.maxDepth - 1) this.headingUp = true;
    if (did === 'down' && p.y >= p.maxDepth) this.headingUp = false;
    if (p.left && p.y > 0) {
      const sl = Math.round(p.o2 - p.returnEst);
      if (this.res.slack === 9999 || sl < this.res.slack) this.res.slack = sl;
    }
    p.drain = p.y > 0 && !TUNE.o2Inf ? drainAt(p.y, effW(p.bagW, s.upgrades.bag)) * this.stormMul() : 0;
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

  // ─────────────── 落石（057 v3） ───────────────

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

  private spill(slot: number): void {
    const s = this.s;
    const p = s.player;
    const W = s.W;
    const it = p.bag[slot];
    p.bag.splice(slot, 1);
    p.bagW -= it.w;
    this.res.spilled++;
    let y = p.y;
    for (let k = 0; k < 4; k++) {
      const j = (y + 1) * W + p.x;
      if (y + 1 >= s.H || s.tiles[j] !== T.WATER || s.loose[j] || s.falls.some((f) => f.x === p.x && f.y === y + 1)) break;
      y++;
    }
    if (y === p.y) {
      for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0]]) {
        const j = (p.y + dy) * W + p.x + dx;
        if (p.y + dy > 0 && s.tiles[j] === T.WATER && !s.loose[j]) {
          s.loose[j] = it.ore;
          this.ev({ kind: 'spill', x: p.x + dx, y: p.y + dy, ore: it.ore, v: it.v });
          return;
        }
      }
      this.ev({ kind: 'spill', x: p.x, y: p.y, ore: it.ore, v: it.v, text: 'lost' });
      return;
    }
    s.loose[y * W + p.x] = it.ore;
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
        if (!TUNE.o2Inf) p.o2 -= TUNE.fallHurt;
        p.cd = Math.max(p.cd, 4);
        this.res.fallHits++;
        this.ev({ kind: 'fallHit', x: f.x, y: f.y, v: TUNE.fallHurt });
        for (let k = 0; k < TUNE.fallSpill && p.bag.length; k++) this.spill(p.bag.length - 1);
        continue;
      }
      if (s.tiles[i] !== T.WATER) continue;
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
      if (onPath && this.headingUp) this.res.fallsHome++;
      this.ev({ kind: 'fall', x: f.x, y: f.y, v: f.tile, text: onPath ? 'path' : '' });
    }
    s.falls = keep;
  }
}

export const bagValue = (bag: BagItem[]): number => bag.reduce((a, b) => a + b.v, 0);
export { type Dir };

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
