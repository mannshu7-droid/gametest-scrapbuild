import { mulberry32, randInt, type Rng } from './rng';
import {
  DAY,
  DAYS,
  H,
  NIGHT_AT,
  TIERS,
  TRAITS,
  W,
  idx,
  standRow,
  tierOf,
  type Action,
  type Building,
  type Est,
  type GameState,
  type Job,
  type Kind,
  type Resident,
  type Status,
  type Trait,
} from './types';

/**
 * 調整のつまみ。simulate の --tune k=v と URL の ?tune= で変えられる。
 * 1 tick あたりの量（10 tick＝1 秒）。気体はマスの量（はじめ 1.0）、熱は ℃。
 */
export const TUNE = {
  // 気体と熱の広がり
  kGas: 0.14,
  kSink: 0.05, // 重い CO2 が下のマスの O2 と入れ替わる速さ
  kHeat: 0.1,
  kRise: 0.04, // 暖かい空気が上へ昇る
  kRock: 0.0001, // 岩へ逃げる熱（1 面あたり）
  rockT: 18,
  startT: 21,
  pMax: 1.8, // これより濃い所では酸素機が止まる
  // 住民
  breathUse: 0.006,
  breathLow: 0.35, // これより薄いと息が減る
  breathOk: 0.5,
  heatLimit: 38,
  heatHot: 5, // 暑がりは −5℃
  bodyHeat: 0.01,
  walk: 0.3,
  climb: 0.22,
  dirtyPer: 0.003, // 住民の排水（汚水）
  meal: 1,
  missDmg: 35,
  startPop: 3,
  // 設備（1 tick）
  o2Water: 0.04,
  o2Out: 0.024,
  o2Power: 0.8,
  o2Heat: 0.3,
  genPower: 2.4,
  genHeat: 0.15,
  farmWater: 0.015,
  farmGrow: 280, // 1 食に要る tick
  farmCo2: 0.002,
  farmHot: 30,
  farmStop: 36,
  tendDecay: 300, // 世話が切れるまでの tick
  coolWater: 0.04,
  coolRate: 0.5,
  coolTarget: 20,
  puriIn: 0.05,
  puriPower: 0.6,
  puriHeat: 0.15,
  scrubWater: 0.02,
  scrubCo2: 0.03,
  scrubPower: 0.5,
  scrubHeat: 0.03,
  // 換気口（v0.2.0）: 地上の空気とそのマスを入れ替える（電気も水も要らない。CO2 は出ていくが、昼は暑い空気・夜は冷たい空気が入る）
  ventRate: 0.06,
  outDayT: 30,
  outNightT: 12,
  /** 1: 冷却器が汲んだ熱は浄水器で出る（熱は消えない）。0: 汲んだ熱は消える（検証用） */
  heatKeep: 1,
  // 水と電気
  spring0: 0.06,
  springStep: 0.035,
  springHeat: 0.06, // 掘り下げ 1 段ごとの湧き水のマスの熱
  netCap: 30,
  netCapPipe: 0.5,
  batCap: 150,
  // 経済
  mats0: 45,
  matsDay: 12,
  matsPer: 2,
  deepen0: 15,
  deepenMul: 1.6,
  // 手間（tick）
  buildWork: 40,
  deepenWork: 60,
  offerSec: 20,
  // 受け入れる人数の山（v0.2.0）: 入居の資材は受け入れるたびに上がる。住民が crowd0 を越えると 1 人あたりの息と食事が増える（狭さ）
  admit0: 2,
  admitStep: 3,
  crowd0: 8,
  crowdK: 0.15,
  crowdHeat: 0, // 狭さ: crowd0 を越えた 1 人ごとに、みんなの暑さの上限が下がる（℃）
  // 点
  scoreDay: 10,
  scoreEnd: 30,
  scoreDeath: 30,
};
export type Tune = typeof TUNE;
const TUNE0 = { ...TUNE };

/** ?preset= で前の版の値に戻す（v01 = v0.1.0: 入居の資材・狭さなし。換気口は置けるがボットは使わない） */
export function applyPreset(p: string | null | undefined): void {
  Object.assign(TUNE, TUNE0);
  if (p === 'v01') Object.assign(TUNE, { admit0: 0, admitStep: 0, crowdK: 0 });
}

/** 狭さ: 住民 n 人の時の 1 人あたりの息と食事の倍率 */
export function crowdMul(n: number): number {
  return 1 + TUNE.crowdK * Math.max(0, n - TUNE.crowd0);
}

export const COST: Record<Exclude<Kind, 'spring'>, number> = { o2: 14, gen: 8, farm: 6, cool: 8, puri: 12, scrub: 10, vent: 10 };

const NAMES = ['ハル', 'ミナ', 'ソウ', 'リク', 'ユイ', 'カイ', 'ノア', 'メイ', 'タオ', 'レン', 'サキ', 'ジン', 'ナツ', 'コウ', 'ルイ', 'アオ', 'ヒナ', 'トキ', 'マオ', 'セナ'];

export class Game {
  readonly seed: number;
  private rng: Rng;
  private s: GameState;
  private netDirty = true;
  private nameI = 0;
  private genAcc = 0;
  private useAcc = 0;

  constructor(seed: number) {
    this.seed = seed;
    this.rng = mulberry32(seed * 2654435761 + 7);
    this.s = this.init();
  }

  get over(): boolean {
    return this.s.over;
  }

  /** 内部の状態（写さない、読むだけに使う） */
  peek(): GameState {
    return this.s;
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.s));
  }

  // ───────────── 初期化 ─────────────

  private init(): GameState {
    const r = this.rng;
    const solid = new Array(W * H).fill(1);
    const shafts = [3 + randInt(r, 3), 17 + randInt(r, 3)];
    for (let t = 0; t < TIERS; t++) {
      for (let y = 4 * t + 1; y <= 4 * t + 3; y++) for (let x = 1; x < W - 1; x++) solid[idx(x, y)] = 0;
      // 天井の岩のこぶ（0〜2 個）
      const n = randInt(r, 3);
      for (let k = 0; k < n; k++) {
        const x = 2 + randInt(r, W - 4);
        if (shafts.includes(x)) continue;
        solid[idx(x, 4 * t + 1)] = 1;
      }
    }
    // 縦穴（床の行を抜く）
    for (const sx of shafts) for (let t = 0; t < TIERS - 1; t++) solid[idx(sx, 4 * t + 4)] = 0;
    // 縦穴の列の天井のこぶは除く
    for (const sx of shafts) for (let y = 1; y < H - 1; y++) if (y % 4 !== 0) solid[idx(sx, y)] = 0;
    const o2 = new Array(W * H).fill(0);
    const co2 = new Array(W * H).fill(0);
    const temp = new Array(W * H).fill(TUNE.rockT);
    for (let i = 0; i < W * H; i++) {
      if (solid[i]) continue;
      const y = Math.floor(i / W);
      const t = tierOf(y);
      o2[i] = 1.0 - 0.03 * t;
      co2[i] = 0.03 * t;
      temp[i] = TUNE.startT + (TIERS - 1 - t) * 0.6;
    }
    const springX = r() < 0.5 ? 1 : W - 2;
    const s: GameState = {
      seed: this.seed,
      tick: 0,
      day: 1,
      night: false,
      over: false,
      won: false,
      solid,
      shafts,
      o2,
      co2,
      temp,
      pipe: new Array(W * H).fill(0),
      buildings: [],
      residents: [],
      nextId: 1,
      offer: null,
      net: { fresh: 20, dirty: 0, cap: TUNE.netCap, pipes: 0, level: 0, springRate: TUNE.spring0, deepenWork: 0, heat: 0, connected: [] },
      power: { bat: 60, cap: TUNE.batCap },
      food: 8,
      mats: TUNE.mats0,
      est: emptyEst(),
      events: [],
      metrics: {
        score: 0,
        alive: 0,
        deaths: 0,
        deathsBy: { breath: 0, heat: 0, hunger: 0 },
        peakPop: 0,
        accepted: 0,
        declined: 0,
        residentDays: 0,
        built: {},
        pipes: 0,
        foodMade: 0,
        o2Made: 0,
        maxT: 0,
        firstGasp: -1,
        firstFarmHot: -1,
        stallTicks: {},
        missedMeals: 0,
        deepen: 0,
        prioChanges: 0,
        workTicks: {},
        spillTicks: 0,
        admitPaid: 0,
        vented: 0,
      },
      hatch: { x: Math.floor(W / 2), y: standRow(0) },
    };
    this.s = s;
    // 湧き水（いちばん下の段の端）
    const sp = this.addBuilding('spring', springX, standRow(TIERS - 1), true);
    s.pipe[idx(sp.x, sp.y)] = 1;
    // はじめの設備: 踏み車 1（下から 2 段目）と菜園 1（湧き水の隣）
    const farmX = springX === 1 ? 2 : W - 3;
    this.addBuilding('farm', farmX, standRow(TIERS - 1), true);
    s.pipe[idx(farmX, standRow(TIERS - 1))] = 1;
    const gx = this.freeX(TIERS - 2, springX === 1 ? 8 : W - 9);
    this.addBuilding('gen', gx, standRow(TIERS - 2), true);
    for (let k = 0; k < TUNE.startPop; k++) this.addResident(8 + k * 3, 1);
    s.metrics.peakPop = TUNE.startPop;
    this.recalcNet();
    this.updateEst();
    return s;
  }

  private freeX(tier: number, x0: number): number {
    for (let d = 0; d < W; d++) {
      for (const x of [x0 + d, x0 - d]) if (this.canPlace(x, standRow(tier))) return x;
    }
    return x0;
  }

  private nextName(): string {
    const n = NAMES[this.nameI % NAMES.length] + (this.nameI >= NAMES.length ? String(Math.floor(this.nameI / NAMES.length) + 1) : '');
    this.nameI++;
    return n;
  }

  private addResident(x: number, tier: number, trait?: Trait, name?: string): Resident {
    const s = this.s;
    const rr: Resident = {
      id: s.nextId++,
      name: name ?? this.nextName(),
      trait: trait ?? TRAITS[randInt(this.rng, TRAITS.length)],
      x,
      y: standRow(tier),
      tier,
      climbing: false,
      hp: 100,
      breath: 100,
      hunger: 0,
      job: null,
      state: 'idle',
      face: 1,
      alive: true,
      fx: x,
      ft: tier,
      cause: '',
    };
    s.residents.push(rr);
    return rr;
  }

  private addBuilding(kind: Kind, x: number, y: number, built: boolean): Building {
    const s = this.s;
    const b: Building = {
      id: s.nextId++,
      kind,
      x,
      y,
      tier: tierOf(y),
      prio: 5,
      built,
      work: built ? 0 : TUNE.buildWork,
      status: built ? 'ok' : 'build',
      grow: 0,
      tend: kind === 'farm' ? 1 : 0,
      made: 0,
      worked: -99,
    };
    s.buildings.push(b);
    this.netDirty = true;
    return b;
  }

  // ───────────── 置く・外す ─────────────

  buildingAt(x: number, y: number): Building | undefined {
    return this.s.buildings.find((b) => b.x === x && b.y === y);
  }

  canPlace(x: number, y: number): boolean {
    const s = this.s;
    if (x < 1 || x > W - 2) return false;
    if (y < 1 || y > H - 2) return false;
    if ((y + 1) % 4 !== 0) return false; // 立つ行だけ
    if (s.solid[idx(x, y)]) return false;
    if (s.shafts.includes(x)) return false;
    if (this.buildingAt(x, y)) return false;
    return true;
  }

  private apply(a: Action): void {
    const s = this.s;
    switch (a.type) {
      case 'build': {
        const c = COST[a.kind];
        if (c === undefined || !this.canPlace(a.x, a.y)) return;
        if (s.mats < c) {
          s.events.push({ type: 'fail', text: `資材が足りない（${c}）` });
          return;
        }
        s.mats -= c;
        this.addBuilding(a.kind, a.x, a.y, false);
        s.events.push({ type: 'placed', kind: a.kind, x: a.x, y: a.y });
        return;
      }
      case 'pipe': {
        if (a.x < 1 || a.x > W - 2 || a.y < 1 || a.y > H - 2) return;
        const i = idx(a.x, a.y);
        if (s.pipe[i]) return;
        if (s.mats < 1) return;
        s.mats -= 1;
        s.pipe[i] = 1;
        s.metrics.pipes++;
        this.netDirty = true;
        s.events.push({ type: 'placed', kind: 'pipe', x: a.x, y: a.y });
        return;
      }
      case 'remove': {
        const b = this.buildingAt(a.x, a.y);
        if (b && b.kind !== 'spring') {
          s.buildings = s.buildings.filter((q) => q !== b);
          s.mats += Math.floor(COST[b.kind as Exclude<Kind, 'spring'>] / 2);
          for (const r of s.residents) if (r.job?.bid === b.id) r.job = null;
          this.netDirty = true;
          s.events.push({ type: 'removed', x: a.x, y: a.y });
          return;
        }
        const i = idx(a.x, a.y);
        if (s.pipe[i] && !(b && b.kind === 'spring')) {
          s.pipe[i] = 0;
          this.netDirty = true;
          s.events.push({ type: 'removed', x: a.x, y: a.y });
        }
        return;
      }
      case 'prio': {
        const b = this.buildingAt(a.x, a.y);
        if (!b || b.kind === 'spring') return;
        const p = Math.max(0, Math.min(9, Math.round(a.p)));
        if (p !== b.prio) {
          s.metrics.prioChanges++;
          s.events.push({ type: 'prio', bid: b.id, x: b.x, y: b.y, p });
        }
        b.prio = p;
        return;
      }
      case 'accept': {
        if (!s.offer) return;
        const o = s.offer;
        const c = this.admitCost();
        if (s.mats < c) {
          s.events.push({ type: 'fail', text: `入居の資材が足りない（${c}）` });
          return;
        }
        s.mats -= c;
        s.metrics.admitPaid += c;
        s.offer = null;
        const r = this.addResident(s.hatch.x, 0, o.trait, o.name);
        s.metrics.accepted++;
        s.events.push({ type: 'arrived', rid: r.id, name: r.name, trait: r.trait });
        return;
      }
      case 'decline': {
        if (!s.offer) return;
        s.events.push({ type: 'declined', name: s.offer.name });
        s.offer = null;
        s.metrics.declined++;
        return;
      }
      case 'deepen': {
        if (s.net.deepenWork > 0) return;
        const c = this.deepenCost();
        if (s.mats < c) {
          s.events.push({ type: 'fail', text: `資材が足りない（${c}）` });
          return;
        }
        s.mats -= c;
        s.net.deepenWork = TUNE.deepenWork;
        return;
      }
      default:
        return;
    }
  }

  /** 次に受け入れる時の入居の資材（受け入れるたびに上がる） */
  admitCost(): number {
    return Math.round(TUNE.admit0 + TUNE.admitStep * this.s.metrics.accepted);
  }

  deepenCost(): number {
    return Math.round(TUNE.deepen0 * Math.pow(TUNE.deepenMul, this.s.net.level));
  }

  // ───────────── 管 ─────────────

  private recalcNet(): void {
    const s = this.s;
    const spring = s.buildings.find((b) => b.kind === 'spring')!;
    const seen = new Uint8Array(W * H);
    const q = [idx(spring.x, spring.y)];
    seen[q[0]] = 1;
    let n = 0;
    while (q.length) {
      const i = q.pop()!;
      n++;
      const x = i % W;
      const y = (i - x) / W;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = idx(nx, ny);
        if (seen[j] || !s.pipe[j]) continue;
        seen[j] = 1;
        q.push(j);
      }
    }
    const conn: number[] = [];
    for (const b of s.buildings) {
      if (b.kind === 'spring') {
        conn.push(b.id);
        continue;
      }
      // 設備のマスか上下左右に、つながった管があれば届く
      const ok = [
        [0, 0],
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ].some(([dx, dy]) => {
        const nx = b.x + dx;
        const ny = b.y + dy;
        return nx >= 0 && ny >= 0 && nx < W && ny < H && seen[idx(nx, ny)] === 1;
      });
      if (ok) conn.push(b.id);
    }
    s.net.connected = conn;
    s.net.pipes = n;
    s.net.cap = TUNE.netCap + TUNE.netCapPipe * n;
    this.netDirty = false;
  }

  // ───────────── 1 tick ─────────────

  step(a: Action = { type: 'wait' }): void {
    const s = this.s;
    if (s.over) return;
    s.events = [];
    this.apply(a);
    if (this.netDirty) this.recalcNet();
    const dt = s.tick % DAY;
    if (dt === 0 && s.tick > 0) this.dawn();
    if (s.over) return;
    s.night = dt >= NIGHT_AT;
    if (dt === NIGHT_AT) this.dusk();
    if (s.offer && s.tick >= s.offer.until) {
      s.events.push({ type: 'declined', name: s.offer.name });
      s.offer = null;
      s.metrics.declined++;
    }
    this.genAcc = 0;
    this.useAcc = 0;
    this.machines();
    this.residentsStep();
    this.gas();
    this.updateEst();
    s.tick++;
    if (s.tick >= DAYS * DAY) this.finish();
  }

  private alive(): Resident[] {
    return this.s.residents.filter((r) => r.alive);
  }

  private dawn(): void {
    const s = this.s;
    s.day = Math.floor(s.tick / DAY) + 1;
    const n = this.alive().length;
    const add = TUNE.matsDay + TUNE.matsPer * n;
    s.mats += add;
    s.metrics.residentDays += n;
    s.events.push({ type: 'dawn', day: s.day, mats: add });
    if (s.day >= 2 && n > 0) {
      const name = this.nextName();
      const trait = TRAITS[randInt(this.rng, TRAITS.length)];
      s.offer = { name, trait, until: s.tick + TUNE.offerSec * 10 };
      s.events.push({ type: 'offer', name, trait });
    }
  }

  private dusk(): void {
    const s = this.s;
    let ate = 0;
    let short = 0;
    const cm = crowdMul(this.alive().length);
    for (const r of this.alive()) {
      const need = TUNE.meal * (r.trait === '大食い' ? 1.6 : 1) * cm;
      if (s.food >= need) {
        s.food -= need;
        ate++;
        r.hunger = 0;
      } else {
        s.food = 0;
        short++;
        r.hunger++;
        r.hp -= TUNE.missDmg * r.hunger;
        s.metrics.missedMeals++;
        if (r.hp <= 0) this.kill(r, 'hunger');
      }
    }
    const n = this.alive().length;
    s.metrics.score += n * TUNE.scoreDay;
    s.events.push({ type: 'dusk', day: s.day, ate, short });
  }

  private finish(): void {
    const s = this.s;
    const n = this.alive().length;
    s.metrics.score += n * TUNE.scoreEnd;
    s.over = true;
    s.won = n >= TUNE.startPop;
  }

  private kill(r: Resident, cause: 'breath' | 'heat' | 'hunger'): void {
    const s = this.s;
    if (!r.alive) return;
    r.alive = false;
    r.cause = cause;
    r.job = null;
    s.metrics.deaths++;
    s.metrics.deathsBy[cause]++;
    s.metrics.score -= TUNE.scoreDeath;
    const label = cause === 'breath' ? '息ができず' : cause === 'heat' ? '暑さで' : '飢えて';
    s.events.push({ type: 'died', rid: r.id, name: r.name, cause: label, x: r.x, y: r.y });
    if (this.alive().length === 0) {
      s.over = true;
      s.won = false;
    }
  }

  // ───────────── 設備 ─────────────

  private machines(): void {
    const s = this.s;
    const T = TUNE;
    const net = s.net;
    const conn = new Set(net.connected);
    // 湧き水
    const spring = s.buildings.find((b) => b.kind === 'spring')!;
    const add = Math.min(net.springRate, Math.max(0, net.cap - net.fresh));
    net.fresh += add;
    spring.made += add;
    s.temp[idx(spring.x, spring.y)] += T.springHeat * net.level;
    spring.status = add > 0 ? 'ok' : 'idle';
    // 住民の排水
    const nA = this.alive().length;
    const dIn = nA * T.dirtyPer;
    if (net.dirty + dIn <= net.cap) net.dirty += dIn;
    else {
      net.dirty = net.cap;
      // あふれた汚水は湧き水のまわりで臭う（CO2 として出す）
      s.co2[idx(spring.x, spring.y)] += dIn;
      s.metrics.spillTicks++;
      if (s.tick % 50 === 0) s.events.push({ type: 'spill', x: spring.x, y: spring.y });
    }
    const list = s.buildings.filter((b) => b.kind !== 'spring').sort((a, b) => b.prio - a.prio || a.id - b.id);
    for (const b of list) {
      const i = idx(b.x, b.y);
      let st: Status = 'ok';
      if (!b.built) st = 'build';
      else if (b.prio === 0) st = 'off';
      else {
        const piped = conn.has(b.id);
        switch (b.kind) {
          case 'o2': {
            if (!piped) st = 'noPipe';
            else if (s.o2[i] + s.co2[i] > T.pMax) st = 'pressure';
            else if (net.fresh < T.o2Water) st = 'noWater';
            else if (s.power.bat < T.o2Power) st = 'noPower';
            else {
              net.fresh -= T.o2Water;
              s.power.bat -= T.o2Power;
              this.useAcc += T.o2Power;
              s.o2[i] += T.o2Out;
              s.temp[i] += T.o2Heat;
              b.made += T.o2Out;
              s.metrics.o2Made += T.o2Out;
            }
            break;
          }
          case 'farm': {
            const tt = s.temp[i];
            if (!piped) st = 'noPipe';
            else if (tt > T.farmStop) st = 'hot';
            else if (net.fresh < T.farmWater) st = 'noWater';
            else if (b.tend <= 0) st = 'noWorker';
            else {
              net.fresh -= T.farmWater;
              let g = 1 / T.farmGrow;
              if (tt > T.farmHot) g *= 0.5;
              if (s.co2[i] > 0.2) g *= 1.3;
              b.grow += g;
              const take = Math.min(s.co2[i], T.farmCo2);
              s.co2[i] -= take;
              s.o2[i] += take * 0.5;
              if (b.grow >= 1) {
                b.grow -= 1;
                s.food += 1;
                b.made += 1;
                s.metrics.foodMade++;
                s.events.push({ type: 'harvest', bid: b.id, x: b.x, y: b.y });
              }
              if (tt > T.farmHot) st = 'hot';
            }
            if (st === 'hot' && s.metrics.firstFarmHot < 0) s.metrics.firstFarmHot = s.tick;
            b.tend = Math.max(0, b.tend - 1 / T.tendDecay);
            break;
          }
          case 'cool': {
            if (!piped) st = 'noPipe';
            else if (s.temp[i] <= T.coolTarget) st = 'idle';
            else if (net.fresh < T.coolWater) st = 'noWater';
            else if (net.dirty + T.coolWater > net.cap) st = 'dirtyFull';
            else {
              net.fresh -= T.coolWater;
              net.dirty += T.coolWater;
              const d = Math.min(T.coolRate, s.temp[i] - 10);
              s.temp[i] -= d;
              net.heat += d;
              b.made += d;
            }
            break;
          }
          case 'puri': {
            if (!piped) st = 'noPipe';
            else if (net.dirty < T.puriIn) st = 'idle';
            else if (net.fresh + T.puriIn > net.cap) st = 'idle';
            else if (s.power.bat < T.puriPower) st = 'noPower';
            else {
              // 汚水の熱は浄水器のマスへ出る（汲んだ熱の行き先）
              const rel = net.dirty > 0 ? ((net.heat * T.puriIn) / net.dirty) * T.heatKeep : 0;
              net.heat = Math.max(0, net.heat - (net.dirty > 0 ? (net.heat * T.puriIn) / net.dirty : 0));
              net.dirty -= T.puriIn;
              net.fresh += T.puriIn;
              s.power.bat -= T.puriPower;
              this.useAcc += T.puriPower;
              s.temp[i] += T.puriHeat + rel;
              b.made += T.puriIn;
            }
            break;
          }
          case 'scrub': {
            if (!piped) st = 'noPipe';
            else if (s.co2[i] < 0.03) st = 'idle';
            else if (net.fresh < T.scrubWater) st = 'noWater';
            else if (net.dirty + T.scrubWater > net.cap) st = 'dirtyFull';
            else if (s.power.bat < T.scrubPower) st = 'noPower';
            else {
              net.fresh -= T.scrubWater;
              net.dirty += T.scrubWater;
              s.power.bat -= T.scrubPower;
              this.useAcc += T.scrubPower;
              const take = Math.min(s.co2[i], T.scrubCo2);
              s.co2[i] -= take;
              s.temp[i] += T.scrubHeat;
              b.made += take;
            }
            break;
          }
          case 'vent': {
            const outT = s.night ? T.outNightT : T.outDayT;
            const k = T.ventRate;
            const dc = (s.co2[i] - 0.03) * k;
            s.co2[i] -= dc;
            s.o2[i] += (1 - s.o2[i]) * k;
            s.temp[i] += (outT - s.temp[i]) * k;
            b.made += Math.max(0, dc);
            s.metrics.vented += Math.max(0, dc);
            if (s.co2[i] < 0.05) st = 'idle';
            break;
          }
          case 'gen': {
            if (s.night) st = 'night';
            else if (s.tick - b.worked > 1) st = s.power.bat >= s.power.cap * 0.9 ? 'idle' : 'noWorker';
            break;
          }
        }
      }
      b.stopRun = st !== 'ok' && st !== 'idle' && st === b.status ? (b.stopRun ?? 0) + 1 : st !== 'ok' && st !== 'idle' ? 1 : 0;
      b.status = st;
      if (st !== 'ok' && st !== 'idle') {
        s.metrics.stallTicks[st] = (s.metrics.stallTicks[st] ?? 0) + 1;
        b.stopTotal = (b.stopTotal ?? 0) + 1;
      }
    }
    // 掘り下げの仕事（湧き水）
    spring.prio = 5;
  }

  // ───────────── 住民 ─────────────

  private shaftFor(x: number, tx: number): number {
    const sh = this.s.shafts;
    let best = sh[0];
    let bd = Infinity;
    for (const c of sh) {
      const d = Math.abs(x - c) + Math.abs(tx - c);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  }

  private dist(r: Resident, x: number, t: number): number {
    if (r.tier === t && !r.climbing) return Math.abs(r.x - x);
    const c = this.shaftFor(r.x, x);
    return Math.abs(r.x - c) + Math.abs(x - c) + 4 * Math.abs(r.tier - t);
  }

  /** 目標へ 1 tick 近づける。着いたら true */
  private moveTo(r: Resident, tx: number, tt: number): boolean {
    const T = TUNE;
    const sp = T.walk * (r.trait === '早足' ? 1.4 : 1);
    if (!r.climbing && r.tier === tt) {
      const dx = tx - r.x;
      if (Math.abs(dx) < 0.05) {
        r.x = tx;
        return true;
      }
      const st = Math.min(Math.abs(dx), sp);
      r.x += Math.sign(dx) * st;
      r.face = Math.sign(dx);
      return false;
    }
    const c = this.shaftFor(r.x, tx);
    if (!r.climbing) {
      const dx = c - r.x;
      if (Math.abs(dx) < 0.05) {
        r.x = c;
        r.climbing = true;
      } else {
        r.x += Math.sign(dx) * Math.min(Math.abs(dx), sp);
        r.face = Math.sign(dx);
        return false;
      }
    }
    const ty = standRow(tt);
    const dy = ty - r.y;
    const cs = T.climb * (r.trait === '早足' ? 1.3 : 1);
    if (Math.abs(dy) <= cs) {
      r.y = ty;
      r.tier = tt;
      r.climbing = false;
    } else {
      r.y += Math.sign(dy) * cs;
      r.tier = tierOf(Math.round(r.y));
    }
    return false;
  }

  private jobValue(r: Resident, j: Job, prio: number, x: number, t: number): number {
    void j;
    return prio * 100 - this.dist(r, x, t);
  }

  private pickJob(r: Resident, taken: Map<string, number>): void {
    const s = this.s;
    let best: Job | null = null;
    let bv = -Infinity;
    const cap = (k: string) => taken.get(k) ?? 0;
    for (const b of s.buildings) {
      if (b.prio === 0) continue;
      let kind: Job['kind'] | null = null;
      let lim = 1;
      if (!b.built) {
        kind = 'build';
        lim = 2;
      } else if (b.kind === 'gen' && s.power.bat < s.power.cap * 0.9) kind = 'gen';
      else if (b.kind === 'farm' && b.tend < 0.55) kind = 'tend';
      else if (b.kind === 'spring' && s.net.deepenWork > 0) {
        kind = 'deepen';
        lim = 2;
      }
      if (!kind) continue;
      const key = kind + b.id;
      const mine = r.job && r.job.bid === b.id && r.job.kind === kind;
      if (!mine && cap(key) >= lim) continue;
      const v = this.jobValue(r, { kind, bid: b.id }, b.prio, b.x, b.tier) + (mine ? 30 : 0);
      if (v > bv) {
        bv = v;
        best = { kind, bid: b.id };
      }
    }
    if (best) {
      const key = best.kind + best.bid;
      if (!(r.job && r.job.bid === best.bid && r.job.kind === best.kind)) taken.set(key, cap(key) + 1);
    }
    r.job = best;
  }

  private residentsStep(): void {
    const s = this.s;
    const T = TUNE;
    const live = this.alive();
    const cm = crowdMul(live.length);
    // 仕事の取り合いの数
    const taken = new Map<string, number>();
    for (const r of live) if (r.job) taken.set(r.job.kind + r.job.bid, (taken.get(r.job.kind + r.job.bid) ?? 0) + 1);
    for (const r of live) {
      const cx = Math.round(r.x);
      const cy = Math.round(r.y);
      const ci = idx(cx, cy);
      // 息
      const need = T.breathUse * (r.trait === '肺が強い' ? 0.75 : 1) * cm;
      const take = Math.min(s.o2[ci], need);
      s.o2[ci] -= take;
      s.co2[ci] += take;
      s.temp[ci] += T.bodyHeat;
      const o = s.o2[ci];
      if (o < T.breathLow) r.breath -= 0.6 * (r.trait === '肺が強い' ? 0.7 : 1);
      else if (o >= T.breathOk) r.breath = Math.min(100, r.breath + 1);
      if (r.breath < 50 && s.metrics.firstGasp < 0) s.metrics.firstGasp = s.tick;
      if (r.breath <= 0) {
        r.breath = 0;
        r.hp -= 0.5;
        if (s.tick % 20 === 0) s.events.push({ type: 'gasp', rid: r.id, x: r.x, y: r.y });
      }
      // 暑さ
      const lim = T.heatLimit - (r.trait === '暑がり' ? T.heatHot : 0) - T.crowdHeat * Math.max(0, live.length - T.crowd0);
      const tt = s.temp[ci];
      if (tt > lim) r.hp -= 0.03 * (tt - lim);
      else if (r.breath > 60 && r.hunger === 0) r.hp = Math.min(100, r.hp + 0.05);
      if (r.hp <= 0) {
        this.kill(r, r.breath <= 0 ? 'breath' : 'heat');
        continue;
      }
      // 逃げる（息 45 未満・暑さの上限 +3）
      const fleeing = r.state === 'flee';
      if ((r.breath < 45 || tt > lim + 3) && !fleeing) {
        const dst = this.refuge(r, lim);
        r.fx = dst.x;
        r.ft = dst.t;
        r.state = 'flee';
        if (r.job) {
          taken.set(r.job.kind + r.job.bid, Math.max(0, (taken.get(r.job.kind + r.job.bid) ?? 1) - 1));
          r.job = null;
        }
      }
      if (r.state === 'flee') {
        const arrived = this.moveTo(r, r.fx, r.ft);
        const ok = r.breath > 85 && tt <= lim;
        if (ok) r.state = 'idle';
        else if (arrived && s.tick % 30 === 0) {
          const dst = this.refuge(r, lim);
          r.fx = dst.x;
          r.ft = dst.t;
        }
        continue;
      }
      // 夜は眠る
      if (s.night) {
        if (r.job) r.job = null;
        if (r.climbing) this.moveTo(r, r.x, r.tier);
        r.state = 'sleep';
        continue;
      }
      if (r.state === 'sleep') r.state = 'idle';
      // 仕事を選ぶ（暇なら毎 tick、仕事中も 20 tick ごとに見直す）
      if (!r.job || (s.tick + r.id) % 20 === 0) {
        const before = r.job ? r.job.kind + r.job.bid : '';
        if (r.job) taken.set(before, Math.max(0, (taken.get(before) ?? 1) - 1));
        this.pickJob(r, taken);
        if (r.job && before === r.job.kind + r.job.bid) {
          /* 続ける */
        }
      }
      const j = r.job;
      if (!j) {
        r.state = 'idle';
        continue;
      }
      const b = s.buildings.find((q) => q.id === j.bid);
      if (!b) {
        r.job = null;
        continue;
      }
      const at = this.moveTo(r, b.x, b.tier);
      if (!at) {
        r.state = 'walk';
        continue;
      }
      r.state = 'work';
      const rate = (r.trait === '働き者' ? 1.3 : 1) * (tt > lim - 4 ? 0.6 : 1);
      s.metrics.workTicks[j.kind] = (s.metrics.workTicks[j.kind] ?? 0) + 1;
      if (j.kind === 'build') {
        if (b.built) {
          r.job = null;
          continue;
        }
        b.work -= rate;
        if (b.work <= 0) {
          b.built = true;
          b.work = 0;
          b.status = 'ok';
          s.metrics.built[b.kind] = (s.metrics.built[b.kind] ?? 0) + 1;
          s.events.push({ type: 'built', bid: b.id, kind: b.kind, x: b.x, y: b.y });
          r.job = null;
          this.netDirty = true;
        }
      } else if (j.kind === 'gen') {
        const add = Math.min(T.genPower * rate, s.power.cap - s.power.bat);
        s.power.bat += add;
        this.genAcc += add;
        b.made += add;
        b.worked = s.tick;
        b.status = 'ok';
        s.temp[idx(b.x, b.y)] += T.genHeat;
        if (s.power.bat >= s.power.cap * 0.98) r.job = null;
      } else if (j.kind === 'tend') {
        b.tend = Math.min(1, b.tend + (1 / 30) * rate);
        if (b.tend >= 1) r.job = null;
      } else if (j.kind === 'deepen') {
        s.net.deepenWork -= rate;
        if (s.net.deepenWork <= 0) {
          s.net.deepenWork = 0;
          s.net.level++;
          s.net.springRate = T.spring0 + T.springStep * s.net.level;
          s.metrics.deepen++;
          s.events.push({ type: 'deepened', level: s.net.level });
          r.job = null;
        }
      }
    }
    if (this.netDirty) this.recalcNet();
    const n = this.alive().length;
    s.metrics.alive = n;
    if (n > s.metrics.peakPop) s.metrics.peakPop = n;
  }

  /** 息のできる・涼しい立ち位置（近い所を少し好む） */
  private refuge(r: Resident, lim: number): { x: number; t: number } {
    const s = this.s;
    let best = { x: r.x, t: r.tier };
    let bv = -Infinity;
    for (let t = 0; t < TIERS; t++) {
      const y = standRow(t);
      for (let x = 1; x < W - 1; x++) {
        const i = idx(x, y);
        if (s.solid[i]) continue;
        const v = s.o2[i] - Math.max(0, s.temp[i] - (lim - 3)) * 0.08 - this.dist(r, x, t) * 0.012;
        if (v > bv) {
          bv = v;
          best = { x, t };
        }
      }
    }
    return best;
  }

  // ───────────── 気体と熱 ─────────────

  private gas(): void {
    const s = this.s;
    const T = TUNE;
    const { o2, co2, temp, solid } = s;
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const i = idx(x, y);
        if (solid[i]) continue;
        // 右
        const j = i + 1;
        if (!solid[j]) {
          let d = T.kGas * (o2[i] - o2[j]);
          o2[i] -= d;
          o2[j] += d;
          d = T.kGas * (co2[i] - co2[j]);
          co2[i] -= d;
          co2[j] += d;
          d = T.kHeat * (temp[i] - temp[j]);
          temp[i] -= d;
          temp[j] += d;
        }
        // 下
        const k = i + W;
        if (!solid[k]) {
          let d = T.kGas * (o2[i] - o2[k]);
          o2[i] -= d;
          o2[k] += d;
          d = T.kGas * (co2[i] - co2[k]);
          co2[i] -= d;
          co2[k] += d;
          // 重い CO2 は下へ、O2 は上へ
          const sw = T.kSink * Math.min(co2[i], o2[k]);
          co2[i] -= sw;
          co2[k] += sw;
          o2[k] -= sw;
          o2[i] += sw;
          d = T.kHeat * (temp[i] - temp[k]);
          if (temp[k] > temp[i]) d -= T.kRise * (temp[k] - temp[i]);
          temp[i] -= d;
          temp[k] += d;
        }
      }
    }
    // 岩へ逃げる熱
    let mx = 0;
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const i = idx(x, y);
        if (solid[i]) continue;
        const n = solid[i - 1] + solid[i + 1] + solid[i - W] + solid[i + W];
        if (n) temp[i] -= T.kRock * n * (temp[i] - T.rockT);
        if (temp[i] > mx) mx = temp[i];
        if (o2[i] < 0) o2[i] = 0;
        if (co2[i] < 0) co2[i] = 0;
      }
    }
    if (mx > s.metrics.maxT) s.metrics.maxT = mx;
  }

  // ───────────── 見積もり（HUD とボット） ─────────────

  private updateEst(): void {
    const s = this.s;
    const T = TUNE;
    const e = s.est;
    const run = (k: Kind) => s.buildings.filter((b) => b.kind === k && b.status === 'ok').length;
    const n = this.alive();
    e.o2Make = run('o2') * T.o2Out * 10;
    const cm = crowdMul(n.length);
    e.o2Breath = n.reduce((a, r) => a + T.breathUse * (r.trait === '肺が強い' ? 0.75 : 1), 0) * 10 * cm;
    const farmsOk = s.buildings.filter((b) => b.kind === 'farm' && b.built && b.prio > 0 && b.status !== 'noPipe' && b.status !== 'hot').length;
    e.waterIn = s.net.springRate * 10 + run('puri') * T.puriIn * 10;
    e.waterOut = (run('o2') * T.o2Water + run('farm') * T.farmWater + run('cool') * T.coolWater + run('scrub') * T.scrubWater) * 10;
    e.dirtyIn = (n.length * T.dirtyPer + run('cool') * T.coolWater + run('scrub') * T.scrubWater) * 10;
    e.dirtyOut = run('puri') * T.puriIn * 10;
    // 電気は直近の平均（なめらかに）
    e.powerMake = e.powerMake * 0.95 + this.genAcc * 10 * 0.05;
    e.powerUse = e.powerUse * 0.95 + this.useAcc * 10 * 0.05;
    e.foodMake = farmsOk * (DAY / T.farmGrow) * 0.85;
    e.foodNeed = n.reduce((a, r) => a + T.meal * (r.trait === '大食い' ? 1.6 : 1), 0) * cm;
    const tiers = [];
    for (let t = 0; t < TIERS; t++) {
      let so = 0;
      let sc = 0;
      let st = 0;
      let m = 0;
      let c = 0;
      for (let y = 4 * t + 1; y <= 4 * t + 3; y++)
        for (let x = 1; x < W - 1; x++) {
          const i = idx(x, y);
          if (s.solid[i]) continue;
          so += s.o2[i];
          sc += s.co2[i];
          st += s.temp[i];
          if (s.temp[i] > m) m = s.temp[i];
          c++;
        }
      tiers.push({ o2: so / c, co2: sc / c, t: st / c, maxT: m });
    }
    e.tiers = tiers;
    const stalls: Partial<Record<Status, number>> = {};
    for (const b of s.buildings) if (b.kind !== 'spring' && b.status !== 'ok' && b.status !== 'idle') stalls[b.status] = (stalls[b.status] ?? 0) + 1;
    e.stalls = stalls;
    e.deepenCost = this.deepenCost();
    // 1 人増えると: その人の分＋みんなの狭さの上がり分
    const cn = crowdMul(n.length + 1);
    e.crowd = cm;
    e.crowdNext = cn;
    e.perO2 = T.breathUse * 10 * cn + (e.o2Breath / cm) * (cn - cm);
    e.perFood = T.meal * cn + (e.foodNeed / cm) * (cn - cm);
    e.admitCost = this.admitCost();
    const jobs: Record<string, number> = { build: 0, gen: 0, tend: 0, deepen: 0, idle: 0, flee: 0, sleep: 0 };
    const workers: Record<number, number> = {};
    for (const r of n) {
      if (r.state === 'flee' || r.state === 'sleep') jobs[r.state]++;
      else if (r.job) {
        jobs[r.job.kind]++;
        workers[r.job.bid] = (workers[r.job.bid] ?? 0) + 1;
      } else jobs.idle++;
    }
    e.jobs = jobs;
    e.workers = workers;
  }
}

function emptyEst(): Est {
  return {
    o2Make: 0,
    o2Breath: 0,
    waterIn: 0,
    waterOut: 0,
    dirtyIn: 0,
    dirtyOut: 0,
    powerMake: 0,
    powerUse: 0,
    foodMake: 0,
    foodNeed: 0,
    tiers: [],
    stalls: {},
    deepenCost: 0,
    perO2: 0,
    perFood: 0,
    crowd: 1,
    crowdNext: 1,
    admitCost: 0,
    jobs: {},
    workers: {},
  };
}

export { DAY, DAYS, NIGHT_AT };
