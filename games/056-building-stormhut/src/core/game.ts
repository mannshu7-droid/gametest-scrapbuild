/**
 * 056-building-stormhut のゲームロジック（純TS、描画なし）。
 *
 * 見下ろしの小さな森（30×22）に降りて、木と岩で壁を建て、予告された嵐の前に「閉じた部屋」へ入る。
 * 嵐は予告の向きから吹き、風上に面した壁の面だけを削る（その面の隣が空いている壁）。壁の外に壁を重ねれば内側は削られない。
 * 部屋が割れる（外とつながる）と自分が削られる。嵐が止むと迎えの船が発着場に降り、乗れたら結晶を持ち帰れる。
 * 降下は5回。降下の間の野営で、持ち帰った結晶で強化を1つ買う（参考: geme-list Icarus §1 P2・P3、§3.3、§9.5、§9.6）。
 */
import { mulberry32, randInt, type Rng } from './rng';
import {
  T,
  MAT,
  DX,
  DY,
  UPGRADE_IDS,
  type Action,
  type Dir,
  type ExpResult,
  type GameEvent,
  type GameState,
  type UpgradeDef,
  type UpgradeId,
} from './types';

export const VERSION = '0.3.0';

/** 調整値（simulate の --tune k=v、ブラウザの ?tune=k=v で上書き） */
export const TUNE = {
  W: 30,
  H: 22,
  /** 降下の数 */
  exps: 5,
  /** 嵐の強さ（降下ごと）に掛ける */
  strMul: 1,
  /** 風上に晒された壁の面が1tickに受ける削り（×強さ） */
  wind: 0.5,
  /** 風上の隣が木なら削りをこれだけに */
  treeShield: 0.5,
  /** 突風: 間隔（tick、この幅で揺れる）と1発の削り（×強さ） */
  gustMin: 25,
  gustJit: 30,
  gust: 20,
  /** 部屋の外に居る時の1tickの削り（×強さ） */
  expose: 0.35,
  /** 屋根が届く部屋の広さ（これより広いと閉じていても晒される） */
  roomMax: 30,
  woodHp: 40,
  stoneHp: 120,
  /** 予告が出る時刻（tick）。noForecast=1 で予告なし（嵐が来て初めて向きが分かる） */
  forecastAt: 300,
  noForecast: 0,
  /** 嵐の強さの揺れ（目安 ×(1±strJit)、気象計で分かる） */
  strJit: 0.25,
  /** 予告の時刻の窓の幅（tick、v3 で 300→200）と、本当の時刻が分かる前触れ（tick） */
  window: 200,
  warn: 150,
  /** 嵐の始まり（tick）とずれ、長さ */
  stormAt: 900,
  stormJit: 300,
  stormLen: 500,
  /** 風向きが途中で90度回る確率 */
  veerP: 0.5,
  /** 嵐が止んでから迎えの船が飛び立つまで（tick、v3 で端の迎えに合わせて 150→80） */
  depart: 80,
  /** v2: 回る先（左か右）は嵐の中の「風見の前触れ」まで分からない（0 で v1＝予告で分かる） */
  veerHide: 1,
  /** v2: 回る何 tick 前に回る先が分かるか */
  veerWarn: 80,
  /** ボット: 向きを読まない型の各向きの見積もり（嵐の長さ×この値。全方位の対照では omniK に合わせる） */
  noreadK: 0.6,
  /** v2: 当て木で届く壁の列の深さ（1 で v1＝隣の壁だけ） */
  lineRepair: 1,
  /** v2: 降下ごとの嵐の強さ（v1 は 1.0・1.4・1.8・2.3・2.8、v2 の s1 は 1.8） */
  s1: 1.5,
  s2: 2.0,
  s3: 2.2,
  s4: 2.5,
  s5: 2.8,
  /** 対照: 全方位から吹く（各向き omniK 倍） */
  omni: 0,
  omniK: 0.35,
  /** 地図 */
  trees: 70,
  rocks: 10,
  boulders: 8,
  crystals: 16,
  /** 作業の手間（tick） */
  workTree: 10,
  workRock: 18,
  workCrystal: 30,
  /** 材料が取れる数 */
  yieldTree: 2,
  yieldRock: 2,
  wallCost: 2,
  buildTicks: 4,
  repairTicks: 5,
  repairHp: 30,
  /** 1回の降下で持ち帰りに付く基本の結晶（生還したら） */
  baseReward: 1,
  /** 対照: 強化を買えない */
  noUpgrades: 0,
  /** v3: 1回目の降下だけの「読める量」（-1 でほかの回と同じ）。回る確率・予告の時刻（tick）・大岩の塊の数 */
  veer1: -1,
  fc1: 750,
  bould1: -1,
  /** v3: 補強＝直すと壁の最大 HP のこの倍まで積める（1 で v2＝最大まで） */
  overMax: 1,
  /** v3: 迎えの船が降りる所を地図の端の3か所の候補から選ぶ（予告で候補・嵐が止むと本当の1か所。0 で v2＝発着場） */
  pickup: 1,
  /** ボット: 閉じた後に扉を開けて結晶へ出るか（1 出る・0 v2 のまま待つ）と、その見積もりの余裕（tick） */
  reopen: 0,
  reopenPad: 30,
};

/** 降下ごとの嵐の強さ */
/** 迎えの候補の乱数（地図の乱数と別） */
const seedPickup = (seed: number, e: number): Rng => mulberry32((seed * 4099 + e * 271 + 11) >>> 0);

export const strOf = (e: number): number => [TUNE.s1, TUNE.s2, TUNE.s3, TUNE.s4, TUNE.s5][Math.min(4, e)];

export const UPGRADES: Record<UpgradeId, UpgradeDef> = {
  axe: { id: 'axe', name: '斧の刃', cost: 3, desc: '木・岩・結晶の作業が ×1.6 速い' },
  frame: { id: 'frame', name: '石の型枠', cost: 4, desc: '石の壁の HP ×1.6（120→192）' },
  pack: { id: 'pack', name: '背負い籠', cost: 3, desc: '降下の時に木6・石6を持って降りる' },
  baro: { id: 'baro', name: '気象計', cost: 2, desc: '嵐の予告が降りてすぐ出る（本当の時刻と強さも）' },
  cloak: { id: 'cloak', name: '嵐の外套', cost: 3, desc: '晒された時の削り ×0.5・HP +30' },
  lens: { id: 'lens', name: '結晶の勘', cost: 3, desc: '結晶1つから2つ取れる' },
  kit: { id: 'kit', name: '補修の手', cost: 2, desc: '直す量 ×2（+60）・建てる手間 4→2' },
};

const TUNE_V3 = { ...TUNE };

/** --preset v2 で v0.2.0、--preset v1 で v0.1.0 の規則に戻す */
export function applyPreset(name: string | null): void {
  Object.assign(TUNE, TUNE_V3);
  if (name === 'v1' || name === 'v2') {
    Object.assign(TUNE, { veer1: -1, fc1: -1, bould1: -1, overMax: 1, pickup: 0, window: 300, depart: 150, reopen: 0, s1: 1.8 });
  }
  if (name === 'v1') {
    Object.assign(TUNE, { s1: 1.0, s2: 1.4, s3: 1.8, s4: 2.3, s5: 2.8 });
    TUNE.veerHide = 0;
    TUNE.lineRepair = 1;
    TUNE.depart = 250;
  }
}

/**
 * 当て木の先: 自分の隣の壁から向き d へ続く壁の列（TUNE.lineRepair 枚まで）のうち、HP の割合が一番低い壁。
 * 無ければ -1（v1 は lineRepair=1＝隣の壁だけ）。ボットと描画も使う
 */
export function repairTargetOf(s: GameState, d: Dir, frame: boolean): number {
  const p = s.player;
  let best = -1;
  let bestK = TUNE.overMax;
  let x = p.x;
  let y = p.y;
  for (let k = 0; k < Math.max(1, TUNE.lineRepair); k++) {
    x += DX[d];
    y += DY[d];
    if (x < 0 || y < 0 || x >= s.W || y >= s.H) break;
    const j = y * s.W + x;
    if (s.kind[j] !== T.WALL) break;
    const max = s.mat[j] === MAT.STONE ? TUNE.stoneHp * (frame ? 1.6 : 1) : TUNE.woodHp;
    const r = s.hp[j] / max;
    if (r < bestK) {
      bestK = r;
      best = j;
    }
  }
  return best;
}

const isOpen = (k: number) => k === T.GRASS || k === T.PAD;
const isSolid = (k: number) => k === T.WALL || k === T.BOULDER;

export class Game {
  readonly seed: number;
  private s: GameState;
  private mapRng: Rng = mulberry32(1);
  private gustRng: Rng = mulberry32(2);
  private gustNext = 0;
  private sealedBefore = -1;
  private wasExposed = true;
  private cur!: ExpResult;

  constructor(seed: number) {
    this.seed = seed;
    this.s = {
      version: VERSION,
      seed,
      tick: 0,
      phase: 'expedition',
      exp: 0,
      et: 0,
      W: TUNE.W,
      H: TUNE.H,
      kind: [],
      hp: [],
      mat: [],
      pad: { x: 0, y: 0 },
      pod: { landed: false, departAt: 0, x: 0, y: 0, cands: [] },
      player: { x: 0, y: 0, face: 2, hp: 100, maxHp: 100, wood: 0, stone: 0, crystals: 0, busy: 0, moveCd: 0, workAt: -1, work: 0, exposed: true, room: 0 },
      storm: { forecastAt: 0, known: false, startMin: -1, startMax: -1, start: -1, end: -1, veer: false, veerAt: -1, dir1: -1, dir2: -1, str: 1, strKnown: false, active: false, cur: -1, omni: false },
      bank: 0,
      upgrades: [],
      offers: [],
      results: [],
      events: [],
      over: false,
      metrics: { survived: 0, survivedFlags: [], bankTotal: 0, upgrades: 0, wallsBuilt: 0, wallsBroken: 0 },
    };
    this.startExpedition();
  }

  get over(): boolean {
    return this.s.over;
  }

  /** 描画用（コピーしない） */
  peek(): GameState {
    return this.s;
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.s));
  }

  has(id: UpgradeId): boolean {
    return this.s.upgrades.includes(id);
  }

  /** 壁の最大 HP */
  wallMax(mat: number): number {
    return mat === MAT.STONE ? TUNE.stoneHp * (this.has('frame') ? 1.6 : 1) : TUNE.woodHp;
  }

  // ─────────────── 降下の始まり（地図と嵐） ───────────────

  private startExpedition(): void {
    const s = this.s;
    const W = TUNE.W;
    const H = TUNE.H;
    s.W = W;
    s.H = H;
    s.et = 0;
    s.phase = 'expedition';
    this.mapRng = mulberry32((this.seed * 7919 + s.exp * 104729 + 13) >>> 0);
    this.gustRng = mulberry32((this.seed * 31337 + s.exp * 7 + 5) >>> 0);
    const r = this.mapRng;
    const kind = new Array(W * H).fill(T.GRASS);
    const hp = new Array(W * H).fill(0);
    const mat = new Array(W * H).fill(0);
    const pad = { x: Math.floor(W / 2), y: Math.floor(H / 2) };
    const nearPad = (x: number, y: number, d: number) => Math.abs(x - pad.x) <= d && Math.abs(y - pad.y) <= d;
    const put = (x: number, y: number, k: number, h: number) => {
      if (x < 0 || y < 0 || x >= W || y >= H) return false;
      const i = y * W + x;
      if (kind[i] !== T.GRASS || nearPad(x, y, 1)) return false;
      kind[i] = k;
      hp[i] = h;
      return true;
    };
    // 大岩の塊（壊せない・風を止める＝自然の壁）
    const nB = s.exp === 0 && TUNE.bould1 >= 0 ? TUNE.bould1 : TUNE.boulders;
    for (let b = 0; b < nB; b++) {
      let x = 2 + randInt(r, W - 4);
      let y = 2 + randInt(r, H - 4);
      const n = 2 + randInt(r, 4);
      for (let k = 0; k < n; k++) {
        put(x, y, T.BOULDER, 0);
        const d = randInt(r, 4);
        x = Math.max(1, Math.min(W - 2, x + DX[d]));
        y = Math.max(1, Math.min(H - 2, y + DY[d]));
      }
    }
    // 木立（塊になって生える）
    let placed = 0;
    for (let guard = 0; placed < TUNE.trees && guard < 4000; guard++) {
      const cx = randInt(r, W);
      const cy = randInt(r, H);
      const n = 3 + randInt(r, 5);
      for (let k = 0; k < n && placed < TUNE.trees; k++) {
        if (put(cx + randInt(r, 5) - 2, cy + randInt(r, 5) - 2, T.TREE, TUNE.workTree)) placed++;
      }
    }
    // 岩（石の元、少ない）
    placed = 0;
    for (let guard = 0; placed < TUNE.rocks && guard < 4000; guard++) {
      if (put(randInt(r, W), randInt(r, H), T.ROCK, TUNE.workRock)) placed++;
    }
    // 結晶（発着場から遠いほど出やすい）
    placed = 0;
    for (let guard = 0; placed < TUNE.crystals && guard < 4000; guard++) {
      const x = randInt(r, W);
      const y = randInt(r, H);
      const d = Math.abs(x - pad.x) + Math.abs(y - pad.y);
      if (d < 7) continue;
      if (put(x, y, T.CRYSTAL, TUNE.workCrystal)) placed++;
    }
    kind[pad.y * W + pad.x] = T.PAD;
    s.kind = kind;
    s.hp = hp;
    s.mat = mat;
    s.pad = pad;
    // 嵐（地図と同じ乱数から＝自分の動きで変わらない）
    const base = strOf(s.exp) * TUNE.strMul;
    const str = base * (1 - TUNE.strJit + 2 * TUNE.strJit * r());
    const start = TUNE.stormAt + randInt(r, TUNE.stormJit + 1);
    const dir1 = randInt(r, 4) as Dir;
    const veer = r() < (s.exp === 0 && TUNE.veer1 >= 0 ? TUNE.veer1 : TUNE.veerP);
    const dir2 = (veer ? (dir1 + (r() < 0.5 ? 1 : 3)) % 4 : dir1) as Dir;
    const winLo = start - randInt(r, TUNE.window + 1);
    const baro = this.has('baro');
    s.storm = {
      forecastAt: TUNE.noForecast ? start : baro ? 1 : s.exp === 0 && TUNE.fc1 >= 0 ? TUNE.fc1 : TUNE.forecastAt,
      known: false,
      startMin: -1,
      startMax: -1,
      start: -1,
      end: -1,
      veer: false,
      veerAt: -1,
      dir1: -1,
      dir2: -1,
      str: base,
      strKnown: false,
      active: false,
      cur: -1,
      omni: !!TUNE.omni,
    };
    this.hiddenStorm = { start, dir1, dir2, veer, veerAt: veer ? start + Math.floor(TUNE.stormLen / 2) : -1, str, winLo: baro ? start : winLo, winHi: baro ? start : winLo + TUNE.window };
    s.pod = { landed: false, departAt: start + TUNE.stormLen + TUNE.depart, x: pad.x, y: pad.y, cands: [] };
    this.pickAt = { x: pad.x, y: pad.y };
    this.pickCands = TUNE.pickup ? this.makePickups(seedPickup(this.seed, s.exp)) : [];
    if (this.pickCands.length) this.pickAt = this.pickCands[seedPickup(this.seed, s.exp + 77)() * this.pickCands.length | 0];
    const p = s.player;
    p.x = pad.x;
    p.y = pad.y + 1;
    p.face = 2;
    p.maxHp = 100 + (this.has('cloak') ? 30 : 0);
    p.hp = p.maxHp;
    p.wood = this.has('pack') ? 6 : 0;
    p.stone = this.has('pack') ? 6 : 0;
    p.crystals = 0;
    p.busy = 0;
    p.moveCd = 0;
    p.workAt = -1;
    p.work = 0;
    p.exposed = true;
    p.room = 0;
    this.gustNext = 0;
    this.sealedBefore = -1;
    this.wasExposed = true;
    this.cur = {
      exp: s.exp,
      survived: false,
      cause: 'ok',
      crystals: 0,
      wallsBuilt: 0,
      wallsBroken: 0,
      repairs: 0,
      minHp: p.hp,
      margin: 0,
      exposedTicks: 0,
      t: { gather: 0, crystal: 0, build: 0, walk: 0, idle: 0 },
      stormBusy: 0,
      stormRepairs: 0,
      stormRebuilds: 0,
      str,
      veer,
    };
    this.ev('expstart', pad.x, pad.y, s.exp + 1);
  }

  /** v3: 迎えの船の候補（予告で見せる）と本当の1か所（嵐が止むと見せる） */
  private pickCands: { x: number; y: number }[] = [];
  private pickAt = { x: 0, y: 0 };

  /**
   * 迎えの候補: 地図の端の違う3辺に1か所ずつ。大岩に囲まれた所は避け、発着場から大岩と壁を通らずに行ける所だけ。
   * そのマスと内側の隣は草地（発着場の印）にする。地図の乱数とは別の乱数（v2 と同じ地図のまま）
   */
  private makePickups(r: Rng): { x: number; y: number }[] {
    const s = this.s;
    const W = s.W;
    const H = s.H;
    // 発着場から（大岩だけを壁として）行ける所
    const reach = new Uint8Array(W * H);
    const q = [s.pad.y * W + s.pad.x];
    reach[q[0]] = 1;
    for (let h = 0; h < q.length; h++) {
      const i = q[h];
      const x = i % W;
      const y = (i - x) / W;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (!this.inB(nx, ny)) continue;
        const j = ny * W + nx;
        if (reach[j] || s.kind[j] === T.BOULDER) continue;
        reach[j] = 1;
        q.push(j);
      }
    }
    const sides = [0, 1, 2, 3];
    const skip = randInt(r, 4);
    sides.splice(skip, 1);
    const out: { x: number; y: number }[] = [];
    for (const side of sides) {
      for (let guard = 0; guard < 40; guard++) {
        const along = side === 0 || side === 2 ? 3 + randInt(r, W - 6) : 3 + randInt(r, H - 6);
        const x = side === 1 ? W - 1 : side === 3 ? 0 : along;
        const y = side === 0 ? 0 : side === 2 ? H - 1 : along;
        const i = y * W + x;
        if (!reach[i]) continue;
        const ix = x - (side === 1 ? 1 : side === 3 ? -1 : 0);
        const iy = y - (side === 2 ? 1 : side === 0 ? -1 : 0);
        s.kind[i] = T.PAD;
        s.hp[i] = 0;
        const ii = iy * W + ix;
        if (s.kind[ii] !== T.BOULDER) {
          s.kind[ii] = T.GRASS;
          s.hp[ii] = 0;
        }
        out.push({ x, y });
        break;
      }
    }
    return out;
  }

  /** 予告が出るまで state から隠す嵐の中身 */
  private hiddenStorm = { start: 0, dir1: 0 as Dir, dir2: 0 as Dir, veer: false, veerAt: -1, str: 1, winLo: 0, winHi: 0 };

  private ev(kind: GameEvent['kind'], x: number, y: number, v?: number, text?: string): void {
    this.s.events.push({ kind, x, y, v, text });
  }

  private idx(x: number, y: number): number {
    return y * this.s.W + x;
  }

  private inB(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.s.W && y < this.s.H;
  }

  // ─────────────── 1tick ───────────────

  step(a: Action): void {
    const s = this.s;
    if (s.over) return;
    s.events = [];
    s.tick++;
    if (s.phase === 'camp') {
      this.stepCamp(a);
      return;
    }
    s.et++;
    this.stepStormClock();
    this.stepPlayer(a);
    this.stepWeather();
    this.stepEnd();
  }

  private stepCamp(a: Action): void {
    const s = this.s;
    if (a.type === 'upgrade' && s.offers.includes(a.id) && !TUNE.noUpgrades) {
      const def = UPGRADES[a.id];
      if (s.bank >= def.cost && !s.upgrades.includes(a.id)) {
        s.bank -= def.cost;
        s.upgrades.push(a.id);
        s.metrics.upgrades++;
        this.ev('upgrade', 0, 0, def.cost, def.name);
      } else return;
    } else if (a.type !== 'skip') return;
    s.exp++;
    this.startExpedition();
  }

  private stepStormClock(): void {
    const s = this.s;
    const st = s.storm;
    const h = this.hiddenStorm;
    if (!st.known && s.et >= st.forecastAt) {
      st.known = true;
      st.startMin = h.winLo;
      st.startMax = h.winHi;
      st.dir1 = h.dir1;
      st.dir2 = h.veer && TUNE.veerHide ? -1 : h.dir2;
      st.veer = h.veer && !st.omni;
      if (this.has('baro')) {
        st.str = h.str;
        st.strKnown = true;
      }
      s.pod.cands = this.pickCands.map((c) => ({ ...c }));
      this.ev('forecast', s.pad.x, s.pad.y, h.dir1);
    }
    // 前触れ: 始まりの warn tick 前に空が暗くなり、本当の時刻が分かる
    if (st.start < 0 && (s.et >= h.start - TUNE.warn || (st.known && this.has('baro')))) {
      st.start = h.start;
      st.end = h.start + TUNE.stormLen;
      st.veerAt = h.veerAt;
      if (s.et >= h.start - TUNE.warn) this.ev('warn', s.pad.x, s.pad.y);
    }
    if (s.et === h.start) {
      st.active = true;
      st.cur = st.omni ? -1 : h.dir1;
      st.dir1 = h.dir1;
      st.dir2 = h.veer && TUNE.veerHide ? -1 : h.dir2;
      st.veer = h.veer && !st.omni;
      st.str = h.str;
      st.strKnown = true;
      this.cur.margin = this.sealedBefore >= 0 ? h.start - this.sealedBefore : -1;
      this.ev('storm', s.pad.x, s.pad.y, h.dir1);
    }
    // 風見の前触れ: 回る veerWarn tick 前に回る先が分かる
    if (st.active && h.veerAt >= 0 && st.dir2 < 0 && s.et >= h.veerAt - TUNE.veerWarn && !st.omni) {
      st.dir2 = h.dir2;
      this.ev('veerwarn', s.pad.x, s.pad.y, h.dir2);
    }
    if (st.active && h.veerAt >= 0 && s.et === h.veerAt && !st.omni) {
      st.dir2 = h.dir2;
      st.cur = h.dir2;
      this.ev('veer', s.pad.x, s.pad.y, h.dir2);
    }
    if (st.active && s.et >= h.start + TUNE.stormLen) {
      st.active = false;
      st.cur = -1;
      s.pod.landed = true;
      s.pod.x = this.pickAt.x;
      s.pod.y = this.pickAt.y;
      s.pod.cands = this.pickCands.map((c) => ({ ...c }));
      this.ev('calm', s.pad.x, s.pad.y);
      this.ev('podland', s.pod.x, s.pod.y);
    }
  }

  private stepPlayer(a: Action): void {
    const s = this.s;
    const p = s.player;
    const tt = this.cur.t;
    if (p.moveCd > 0) p.moveCd--;
    if (p.busy > 0) {
      p.busy--;
      tt.build++;
      if (s.storm.active) this.cur.stormBusy++;
      return;
    }
    const tgt = (dir: Dir) => {
      const x = p.x + DX[dir];
      const y = p.y + DY[dir];
      return this.inB(x, y) ? this.idx(x, y) : -1;
    };
    switch (a.type) {
      case 'move': {
        p.face = a.dir;
        p.workAt = -1;
        if (p.moveCd > 0) {
          tt.walk++;
          return;
        }
        const i = tgt(a.dir);
        if (i >= 0 && isOpen(s.kind[i])) {
          p.x += DX[a.dir];
          p.y += DY[a.dir];
          p.moveCd = 2;
        }
        tt.walk++;
        return;
      }
      case 'work': {
        p.face = a.dir;
        const i = tgt(a.dir);
        if (i < 0) return;
        const k = s.kind[i];
        if (k !== T.TREE && k !== T.ROCK && k !== T.CRYSTAL) {
          tt.idle++;
          return;
        }
        if (k === T.CRYSTAL) tt.crystal++;
        else tt.gather++;
        if (p.workAt !== i) {
          p.workAt = i;
          p.work = 0;
        }
        p.work += this.has('axe') ? 1.6 : 1;
        const x = i % s.W;
        const y = Math.floor(i / s.W);
        this.ev('work', x, y, k);
        if (p.work >= s.hp[i]) {
          s.kind[i] = T.GRASS;
          s.hp[i] = 0;
          p.workAt = -1;
          p.work = 0;
          if (k === T.TREE) {
            p.wood += TUNE.yieldTree;
            this.ev('chop', x, y, TUNE.yieldTree);
          } else if (k === T.ROCK) {
            p.stone += TUNE.yieldRock;
            this.ev('mine', x, y, TUNE.yieldRock);
          } else {
            const n = this.has('lens') ? 2 : 1;
            p.crystals += n;
            this.ev('crystal', x, y, n);
          }
        }
        return;
      }
      case 'build': {
        p.face = a.dir;
        const i = tgt(a.dir);
        if (i < 0 || s.kind[i] !== T.GRASS) return;
        const x = i % s.W;
        const y = Math.floor(i / s.W);
        if (a.mat === MAT.WOOD) {
          if (p.wood < TUNE.wallCost) return;
          p.wood -= TUNE.wallCost;
        } else {
          if (p.stone < TUNE.wallCost) return;
          p.stone -= TUNE.wallCost;
        }
        s.kind[i] = T.WALL;
        s.mat[i] = a.mat;
        s.hp[i] = this.wallMax(a.mat);
        p.busy = this.has('kit') ? 2 : TUNE.buildTicks;
        p.workAt = -1;
        tt.build++;
        if (s.storm.active) {
          this.cur.stormBusy++;
          this.cur.stormRebuilds++;
        }
        this.cur.wallsBuilt++;
        s.metrics.wallsBuilt++;
        this.ev('build', x, y, a.mat);
        return;
      }
      case 'repair': {
        p.face = a.dir;
        // v2: 当て木＝向いている壁の列（外へ lineRepair 枚まで）の一番傷んだ壁を直す
        const i = repairTargetOf(s, a.dir, this.has('frame'));
        if (i < 0 || s.kind[i] !== T.WALL) return;
        const m = s.mat[i];
        // v3: 補強＝最大 HP の overMax 倍まで積める
        const max = this.wallMax(m) * TUNE.overMax;
        if (s.hp[i] >= max) return;
        if (m === MAT.WOOD) {
          if (p.wood < 1) return;
          p.wood--;
        } else {
          if (p.stone < 1) return;
          p.stone--;
        }
        const add = TUNE.repairHp * (this.has('kit') ? 2 : 1);
        s.hp[i] = Math.min(max, s.hp[i] + add);
        p.busy = TUNE.repairTicks;
        tt.build++;
        this.cur.repairs++;
        if (s.storm.active) {
          this.cur.stormBusy++;
          this.cur.stormRepairs++;
        }
        this.ev('repair', i % s.W, Math.floor(i / s.W), add);
        return;
      }
      case 'dismantle': {
        p.face = a.dir;
        const i = tgt(a.dir);
        if (i < 0 || s.kind[i] !== T.WALL) return;
        if (s.mat[i] === MAT.WOOD) p.wood++;
        else p.stone++;
        s.kind[i] = T.GRASS;
        s.mat[i] = 0;
        s.hp[i] = 0;
        p.busy = TUNE.buildTicks;
        tt.build++;
        this.ev('dismantle', i % s.W, Math.floor(i / s.W));
        return;
      }
      default:
        p.workAt = -1;
        tt.idle++;
    }
  }

  /** 自分の居るマスから、壁と大岩で囲まれた所の広さ（外とつながれば -1） */
  roomSize(x: number, y: number): number {
    const s = this.s;
    const W = s.W;
    const seen = new Uint8Array(W * s.H);
    const q = [this.idx(x, y)];
    seen[q[0]] = 1;
    let n = 0;
    while (q.length) {
      const i = q.pop()!;
      n++;
      if (n > TUNE.roomMax) return -1;
      const cx = i % W;
      const cy = (i - cx) / W;
      for (let d = 0; d < 4; d++) {
        const nx = cx + DX[d];
        const ny = cy + DY[d];
        if (!this.inB(nx, ny)) return -1;
        const j = ny * W + nx;
        if (seen[j] || isSolid(s.kind[j])) continue;
        seen[j] = 1;
        q.push(j);
      }
    }
    return n;
  }

  /** 風向き d から見て、壁 i の風上の面がどれだけ晒されているか（0〜1） */
  exposure(i: number, d: number): number {
    const s = this.s;
    const x = (i % s.W) + DX[d];
    const y = Math.floor(i / s.W) + DY[d];
    if (!this.inB(x, y)) return 1;
    const j = y * s.W + x;
    const k = s.kind[j];
    if (isSolid(k)) return 0;
    // 閉じた部屋の中の空気には風が無い
    if (this.outside && !this.outside[j]) return 0;
    if (k === T.TREE) return TUNE.treeShield;
    return 1;
  }

  private stepWeather(): void {
    const s = this.s;
    const p = s.player;
    const st = s.storm;
    const room = this.roomSize(p.x, p.y);
    p.room = room > 0 ? room : 0;
    p.exposed = room <= 0;
    if (!p.exposed && this.wasExposed && !st.active && s.et < this.hiddenStorm.start) {
      this.sealedBefore = s.et;
      this.ev('sealed', p.x, p.y, room);
    }
    if (p.exposed && !this.wasExposed && st.active) this.ev('breach', p.x, p.y);
    if (p.exposed && this.sealedBefore >= 0 && s.et < this.hiddenStorm.start) this.sealedBefore = -1;
    this.wasExposed = p.exposed;
    if (!st.active) return;
    this.outside = this.outsideAir();
    const dirs: { d: number; k: number }[] = st.omni ? [0, 1, 2, 3].map((d) => ({ d, k: TUNE.omniK })) : [{ d: st.cur as number, k: 1 }];
    // 壁の風上の面が削られる
    const dmg = TUNE.wind * this.hiddenStorm.str;
    const exposedWalls: number[] = [];
    for (let i = 0; i < s.kind.length; i++) {
      if (s.kind[i] !== T.WALL) continue;
      let e = 0;
      for (const w of dirs) e += this.exposure(i, w.d) * w.k;
      if (e <= 0) continue;
      exposedWalls.push(i);
      s.hp[i] -= dmg * e;
      if (s.hp[i] <= 0) this.breakWall(i);
    }
    // 突風: 晒された壁を1枚強く叩く／外に居れば自分も
    if (s.et >= this.gustNext) {
      this.gustNext = s.et + TUNE.gustMin + randInt(this.gustRng, TUNE.gustJit + 1);
      const live = exposedWalls.filter((i) => s.kind[i] === T.WALL);
      if (live.length) {
        const i = live[randInt(this.gustRng, live.length)];
        const g = TUNE.gust * this.hiddenStorm.str;
        s.hp[i] -= g;
        this.ev('gust', i % s.W, Math.floor(i / s.W), g);
        if (s.hp[i] <= 0) this.breakWall(i);
      } else this.ev('gust', p.x, p.y, 0);
    }
    // 外に居る（部屋が無い・割れた）と削られる
    const room2 = this.roomSize(p.x, p.y);
    p.exposed = room2 <= 0;
    p.room = room2 > 0 ? room2 : 0;
    if (p.exposed) {
      const d = TUNE.expose * this.hiddenStorm.str * (this.has('cloak') ? 0.5 : 1);
      p.hp -= d;
      this.cur.exposedTicks++;
      if (s.et % 5 === 0) this.ev('hurt', p.x, p.y, d * 5);
    }
    this.cur.minHp = Math.min(this.cur.minHp, p.hp);
  }

  /** 外の空気: 地図の縁から、壁と大岩を通らずにつながるマス */
  private outside: Uint8Array | null = null;
  outsideAir(): Uint8Array {
    const s = this.s;
    const W = s.W;
    const H = s.H;
    const o = new Uint8Array(W * H);
    const q: number[] = [];
    for (let x = 0; x < W; x++)
      for (const y of [0, H - 1]) {
        const i = y * W + x;
        if (!o[i] && !isSolid(s.kind[i])) {
          o[i] = 1;
          q.push(i);
        }
      }
    for (let y = 0; y < H; y++)
      for (const x of [0, W - 1]) {
        const i = y * W + x;
        if (!o[i] && !isSolid(s.kind[i])) {
          o[i] = 1;
          q.push(i);
        }
      }
    for (let h = 0; h < q.length; h++) {
      const i = q[h];
      const x = i % W;
      const y = (i - x) / W;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (o[j] || isSolid(s.kind[j])) continue;
        o[j] = 1;
        q.push(j);
      }
    }
    return o;
  }

  private breakWall(i: number): void {
    const s = this.s;
    s.kind[i] = T.GRASS;
    s.mat[i] = 0;
    s.hp[i] = 0;
    this.cur.wallsBroken++;
    s.metrics.wallsBroken++;
    this.ev('break', i % s.W, Math.floor(i / s.W));
  }

  private stepEnd(): void {
    const s = this.s;
    const p = s.player;
    if (p.hp <= 0) {
      p.hp = 0;
      this.finish(false, 'hp');
      return;
    }
    if (s.pod.landed && p.x === s.pod.x && p.y === s.pod.y) {
      this.finish(true, 'ok');
      return;
    }
    if (s.et >= s.pod.departAt) this.finish(false, 'strand');
  }

  private finish(ok: boolean, cause: ExpResult['cause']): void {
    const s = this.s;
    const p = s.player;
    const r = this.cur;
    r.survived = ok;
    r.cause = cause;
    r.crystals = ok ? p.crystals + TUNE.baseReward : 0;
    s.results.push(r);
    s.metrics.survivedFlags.push(ok);
    if (ok) {
      s.metrics.survived++;
      s.bank += r.crystals;
      s.metrics.bankTotal += r.crystals;
      this.ev('board', p.x, p.y, r.crystals);
    } else this.ev(cause === 'hp' ? 'die' : 'strand', p.x, p.y);
    s.storm.active = false;
    if (s.exp + 1 >= TUNE.exps) {
      s.phase = 'over';
      s.over = true;
      this.ev('over', 0, 0, s.metrics.survived);
      return;
    }
    s.phase = 'camp';
    // 野営の3択（まだ持っていない物から、シードで決まる）
    const rr = mulberry32((this.seed * 977 + s.exp * 61 + 3) >>> 0);
    const pool = UPGRADE_IDS.filter((u) => !s.upgrades.includes(u));
    const offers: UpgradeId[] = [];
    while (offers.length < 3 && pool.length) offers.push(pool.splice(randInt(rr, pool.length), 1)[0]);
    s.offers = offers;
  }
}
