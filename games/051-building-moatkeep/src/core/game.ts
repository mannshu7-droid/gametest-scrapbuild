import { mulberry32, randInt, type Rng } from './rng';
import {
  T_BASE,
  T_GRASS,
  T_MOAT,
  T_ROCK,
  T_WALL,
  type Action,
  type Dir,
  type Enemy,
  type EnemyKind,
  type GameEvent,
  type GameState,
  type Hint,
  type Metrics,
  type Side,
  type Trap,
  type TrapKind,
  type WaveReport,
  type WaveSpec,
} from './types';

/**
 * 051-building-moatkeep（建築単体）: 自由に掘って積める格子で、予告された大波から拠点を守る。
 * 敵は道を歩かない。7DTD の経路コスト（移動 + 壁の HP ÷ 破壊力、geme-list 7_Days_to_Die/詳細設計.md §9.1）で
 * 一番安い道を自分で探し、道の上の壁は殴って壊す。堀に落ちると登るまで動けない。
 *
 * 数値は TUNE にまとめる（?tune= と --tune で上書き、プリセットで前の版を再現）。
 */
export const VERSION = '0.3.0';

export const TUNE = {
  W: 24,
  H: 18,
  baseHp: 100,
  startSoil: 4,
  startMoney: 30,
  /** 壁: 土壁（段1）・厚壁（段2） */
  wall1Hp: 150,
  wall2Hp: 400,
  wall1Soil: 2,
  wall2Soil: 3,
  repairSoil: 1,
  buryCost: 1,
  buryDmg: 10,
  /** 堀に落ちてから登るまで（tick） */
  moatStuck: 30,
  /** 1枚の壁を同じ tick に叩ける敵の数 */
  bashCap: 3,
  spikeCost: 5,
  spikeDur: 30,
  spikeEvery: 5,
  barrelCost: 20,
  barrelTrigger: 3,
  barrelDmg: 6,
  barrelR: 2,
  /** 自分の動き・作業の待ち（tick） */
  moveCd: 2,
  digCd: 4,
  buildCd: 4,
  buryCd: 5,
  trapCd: 3,
  /** 波 */
  waves: 4,
  prep0: 500,
  prep1: 450,
  prep2: 450,
  prep3: 450,
  scoutEvery: 120,
  scouts: 1,
  clearBonus: 10,
  /** 経路の重みの再計算（壁の HP だけが変わった時、tick おき） */
  softRecalc: 5,
  /** 岩のかたまりの数 */
  rockClusters: 8,
  /** 拠点の弩: 射程（拠点の四角からのチェビシェフ）・間隔・ダメージ */
  baseRange: 4,
  baseShotEvery: 4,
  baseShotDmg: 1,
  /** 1: 敵は壁の HP を経路のコストに入れる（7DTD 型）。0: 対照（壁を数えず真っすぐ叩きに来る） */
  pathAware: 1,
  /** 偵察が拠点に届いた時の傷 */
  scoutBite: 1,
  /** v0.2.0: 1 なら「押しっぱなしで歩く」と離れたマスに作業する（掘る＝堀の筋・積む＝壁の列）。歩き＋作業で trailCd tick */
  trail: 1,
  trailCd: 3,
  /** v0.2.0: 埋め戻しの崩れが、つながった堀を何マス先まで伝わるか（0 で v0.1.0 と同じ1マス） */
  buryChain: 3,
  /** v0.2.0: 1 なら「次の1つ」がキルコリドーの順に勧める（0 で v0.1.0 の枠） */
  hintPlan: 1,
  /** 堀から隣の堀へ進むと、また沈んで登るまでの tick（2重の堀。v0.2.0 の選別で 20 は外堀を広く掘る型だけが得をしたので既定は 0＝v0.1.0 と同じ） */
  moatDeep: 0,
  /** v0.3.0: 油壺（堀に置く ¥。つながった堀 oilReach マス以内に沈んだ敵が oilTrigger 体で燃え、その堀の敵みなに oilDmg）。0 で置けない */
  oil: 1,
  oilCost: 20,
  oilTrigger: 3,
  oilReach: 3,
  oilDmg: 4,
  /** v0.3.0: 1 なら、外堀（拠点から5マス）を4マス以上掘った人には「次の1つ」が外堀・内壁の手順に切り替わる */
  hintKeep: 1,
};
export type Tune = typeof TUNE;
const DEFAULT_TUNE: Tune = { ...TUNE };

/** 波ごとの数（WAVE_* は TUNE の外。プリセットで差し替える） */
export const WAVES = {
  grunt: [10, 16, 24, 36],
  runner: [2, 5, 8, 12],
  brute: [0, 1, 3, 6],
  sides: [1, 1, 2, 3],
  spawnTicks: [10, 100, 120, 150],
  /** v0.2.0: 端のどれだけの幅から出るか（1 で端の全部、v0.1.0 は全部 1）。1波は真ん中から固まって来る */
  spread: [0.1, 1, 1, 1],
};
/** プリセット（前の版の再現） */
const PRESETS: Record<string, { tune: Partial<Tune>; waves?: Partial<typeof WAVES> }> = {
  '051v1': { tune: { trail: 0, buryChain: 0, hintPlan: 0, moatDeep: 0, prep0: 600, spikeCost: 8, oil: 0, hintKeep: 0 }, waves: { spawnTicks: [80, 100, 120, 150], spread: [1, 1, 1, 1] } },
  '051v2': { tune: { oil: 0, hintKeep: 0 } },
};
const DEFAULT_WAVES = JSON.parse(JSON.stringify(WAVES));

export const KINDS: Record<EnemyKind, { hp: number; speed: number; brk: number; hitTicks: number; bite: number; reward: number }> = {
  grunt: { hp: 3, speed: 5, brk: 2, hitTicks: 5, bite: 3, reward: 1 },
  runner: { hp: 2, speed: 3, brk: 1, hitTicks: 4, bite: 2, reward: 1 },
  brute: { hp: 12, speed: 7, brk: 8, hitTicks: 6, bite: 8, reward: 4 },
};
const KIND_LIST: EnemyKind[] = ['grunt', 'runner', 'brute'];

export function applyPreset(name: string | null | undefined): void {
  Object.assign(TUNE, DEFAULT_TUNE);
  Object.assign(WAVES, JSON.parse(JSON.stringify(DEFAULT_WAVES)));
  if (!name) return;
  const p = PRESETS[name];
  if (!p) throw new Error('unknown preset ' + name);
  Object.assign(TUNE, p.tune);
  if (p.waves) Object.assign(WAVES, JSON.parse(JSON.stringify(p.waves)));
}

const DIRS: [Dir, number, number][] = [
  ['up', 0, -1],
  ['right', 1, 0],
  ['down', 0, 1],
  ['left', -1, 0],
];
const SIDES: Side[] = ['N', 'E', 'S', 'W'];

function emptyReport(wave: number): WaveReport {
  return {
    wave,
    kills: { spike: 0, barrel: 0, bury: 0, base: 0, oil: 0 },
    perTrap: [],
    breaches: 0,
    baseDmg: 0,
    breachBySide: { N: 0, E: 0, S: 0, W: 0 },
    wallsBroken: 0,
    falls: 0,
    wallHits: [0, 0],
    enemies: 0,
  };
}

/** 小さな二分ヒープ（Dijkstra 用） */
class Heap {
  private k: number[] = [];
  private v: number[] = [];
  get size(): number {
    return this.k.length;
  }
  push(key: number, val: number): void {
    const k = this.k;
    const v = this.v;
    k.push(key);
    v.push(val);
    let i = k.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= k[i]) break;
      [k[p], k[i]] = [k[i], k[p]];
      [v[p], v[i]] = [v[i], v[p]];
      i = p;
    }
  }
  pop(): [number, number] {
    const k = this.k;
    const v = this.v;
    const top: [number, number] = [k[0], v[0]];
    const lk = k.pop()!;
    const lv = v.pop()!;
    if (k.length) {
      k[0] = lk;
      v[0] = lv;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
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
}

export class Game {
  readonly seed: number;
  private rng: Rng;
  W: number;
  H: number;
  tiles: number[];
  wallHp: number[];
  wallLvl: number[];
  traps: Trap[] = [];
  enemies: Enemy[] = [];
  player = { x: 0, y: 0, face: 'up' as Dir, cd: 0, work: 0 };
  base = { x: 0, y: 0, w: 2, h: 2, hp: 0, maxHp: 0 };
  soil: number;
  money: number;
  phase: GameState['phase'] = 'prep';
  wave = 0;
  countdown: number;
  waveSpecs: WaveSpec[] = [];
  tick = 0;
  over = false;
  won = false;
  reports: WaveReport[] = [];
  cur: WaveReport;
  events: GameEvent[] = [];
  private nextId = 1;
  private nextTrapId = 1;
  private fields: Record<EnemyKind, number[]> = { grunt: [], runner: [], brute: [] };
  private dirty = 2; // 2 = 形が変わった, 1 = 壁の HP だけ, 0 = そのまま
  private lastRecalc = -999;
  private spawnQueue: { at: number; kind: EnemyKind; side: Side }[] = [];
  private waveTick = 0;
  private bashCount = new Map<number, number>();
  private paths: { side: Side; cells: [number, number][] }[] = [];
  private pathsAt = -999;
  private prepSig = '';
  private detourSum = 0;
  private detourN = 0;
  m: Metrics;

  constructor(seed: number) {
    this.seed = seed;
    this.rng = mulberry32(seed * 2654435761 + 51);
    const W = (this.W = TUNE.W);
    const H = (this.H = TUNE.H);
    this.tiles = new Array(W * H).fill(T_GRASS);
    this.wallHp = new Array(W * H).fill(0);
    this.wallLvl = new Array(W * H).fill(0);
    this.base = { x: Math.floor(W / 2) - 1, y: Math.floor(H / 2) - 1, w: 2, h: 2, hp: TUNE.baseHp, maxHp: TUNE.baseHp };
    for (let y = this.base.y; y < this.base.y + 2; y++) for (let x = this.base.x; x < this.base.x + 2; x++) this.tiles[y * W + x] = T_BASE;
    this.genRocks();
    this.player = { x: this.base.x + 1, y: this.base.y + 3, face: 'up', cd: 0, work: 0 };
    this.soil = TUNE.startSoil;
    this.money = TUNE.startMoney;
    this.countdown = TUNE.prep0;
    this.genWaves();
    this.cur = emptyReport(0);
    this.m = {
      score: 0,
      baseHp: this.base.hp,
      wavesCleared: 0,
      kills: 0,
      killsBy: { spike: 0, barrel: 0, bury: 0, base: 0, oil: 0 },
      breaches: 0,
      wallsBuilt: 0,
      wallsUp: 0,
      repairs: 0,
      moatsDug: 0,
      buries: 0,
      trailWorks: 0,
      oils: 0,
      oilBurns: 0,
      climbs: 0,
      spikes: 0,
      barrels: 0,
      barrelBooms: 0,
      falls: 0,
      wallsBroken: 0,
      wallHits: [0, 0],
      detour: 0,
      pathChanged: 0,
      firstBigKillTick: -1,
      bigKills: 0,
      soilLeft: 0,
      money: 0,
      ticks: 0,
    };
    this.recalc();
    this.prepSig = this.medianSig();
    this.gap();
  }

  // ───────────── 盤面の生成 ─────────────

  /** 拠点からのチェビシェフ距離（拠点の四角の外側を 1 とする） */
  ringDist(x: number, y: number): number {
    const b = this.base;
    const dx = x < b.x ? b.x - x : x >= b.x + b.w ? x - (b.x + b.w - 1) : 0;
    const dy = y < b.y ? b.y - y : y >= b.y + b.h ? y - (b.y + b.h - 1) : 0;
    return Math.max(dx, dy);
  }

  private genRocks(): void {
    const { W, H } = this;
    for (let c = 0; c < TUNE.rockClusters; c++) {
      let tries = 0;
      for (;;) {
        tries++;
        const x = 2 + randInt(this.rng, W - 4);
        const y = 2 + randInt(this.rng, H - 4);
        if (this.ringDist(x, y) < 6 && tries < 50) continue;
        const n = 2 + randInt(this.rng, 4);
        let cx = x;
        let cy = y;
        for (let i = 0; i < n; i++) {
          if (cx >= 1 && cy >= 1 && cx < W - 1 && cy < H - 1 && this.ringDist(cx, cy) >= 6) this.tiles[cy * W + cx] = T_ROCK;
          const d = DIRS[randInt(this.rng, 4)];
          cx += d[1];
          cy += d[2];
        }
        break;
      }
    }
  }

  private genWaves(): void {
    let last: Side | null = null;
    for (let i = 0; i < TUNE.waves; i++) {
      const ns = WAVES.sides[Math.min(i, WAVES.sides.length - 1)];
      const pool = SIDES.slice();
      const sides: Side[] = [];
      // 1つ目は前の波と違う方角
      while (sides.length < ns && pool.length) {
        const j = randInt(this.rng, pool.length);
        const s = pool[j];
        if (sides.length === 0 && s === last && pool.length > 1 && ns < 4) continue;
        sides.push(s);
        pool.splice(j, 1);
      }
      last = sides[0];
      const g = (a: number[]) => a[Math.min(i, a.length - 1)];
      this.waveSpecs.push({ sides, grunt: g(WAVES.grunt), runner: g(WAVES.runner), brute: g(WAVES.brute) });
    }
  }

  // ───────────── 経路（7DTD 型のコスト） ─────────────

  idx(x: number, y: number): number {
    return y * this.W + x;
  }
  inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.W && y < this.H;
  }

  /** 敵の種類 k が マス i に入るコスト（tick）。岩は通れない */
  enterCost(i: number, k: EnemyKind): number {
    const t = this.tiles[i];
    const K = KINDS[k];
    if (t === T_ROCK) return Infinity;
    if (t === T_BASE) return 0;
    if (t === T_MOAT) return K.speed + TUNE.moatStuck;
    if (t === T_WALL) return TUNE.pathAware ? K.speed + Math.ceil(this.wallHp[i] / K.brk) * K.hitTicks : K.speed + K.hitTicks;
    return K.speed;
  }

  private recalc(): void {
    const N = this.W * this.H;
    for (const k of KIND_LIST) {
      const dist = new Array(N).fill(Infinity);
      const h = new Heap();
      for (let i = 0; i < N; i++)
        if (this.tiles[i] === T_BASE) {
          dist[i] = 0;
          h.push(0, i);
        }
      while (h.size) {
        const [d, c] = h.pop();
        if (d > dist[c]) continue;
        const cx = c % this.W;
        const cy = (c / this.W) | 0;
        const step = this.enterCost(c, k);
        for (const [, dx, dy] of DIRS) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (!this.inside(nx, ny)) continue;
          const m = this.idx(nx, ny);
          const t = this.tiles[m];
          if (t === T_ROCK || t === T_BASE) continue;
          const nd = d + step;
          if (nd < dist[m]) {
            dist[m] = nd;
            h.push(nd, m);
          }
        }
      }
      this.fields[k] = dist;
    }
    this.dirty = 0;
    this.lastRecalc = this.tick;
  }

  /** 敵の種類 k が (x,y) から次に入るマス。tieKey で同点の向きを散らす */
  private nextCell(x: number, y: number, k: EnemyKind, tieKey: number): number {
    const f = this.fields[k];
    let best = -1;
    let bestV = Infinity;
    for (let j = 0; j < 4; j++) {
      const [, dx, dy] = DIRS[(j + tieKey) % 4];
      const nx = x + dx;
      const ny = y + dy;
      if (!this.inside(nx, ny)) continue;
      const m = this.idx(nx, ny);
      const c = this.enterCost(m, k);
      if (c === Infinity) continue;
      const v = c + f[m];
      if (v < bestV) {
        bestV = v;
        best = m;
      }
    }
    return best;
  }

  /** 予想の道（雑兵が端の点からたどる道） */
  tracePath(x: number, y: number, k: EnemyKind = 'grunt'): [number, number][] {
    const out: [number, number][] = [[x, y]];
    let cx = x;
    let cy = y;
    for (let s = 0; s < this.W * this.H; s++) {
      if (this.touchesBase(cx, cy)) break;
      const n = this.nextCell(cx, cy, k, 0);
      if (n < 0) break;
      cx = n % this.W;
      cy = (n / this.W) | 0;
      out.push([cx, cy]);
      if (this.tiles[n] === T_BASE) break;
    }
    return out;
  }

  edgePoint(side: Side, frac: number): [number, number] {
    const { W, H } = this;
    if (side === 'N') return [Math.round(1 + frac * (W - 3)), 0];
    if (side === 'S') return [Math.round(1 + frac * (W - 3)), H - 1];
    if (side === 'W') return [0, Math.round(1 + frac * (H - 3))];
    return [W - 1, Math.round(1 + frac * (H - 3))];
  }

  private currentSides(): Side[] {
    if (this.phase === 'wave') return this.waveSpecs[this.wave].sides;
    if (this.phase === 'prep') return this.waveSpecs[this.wave].sides;
    return [];
  }

  private updatePaths(): void {
    const out: { side: Side; cells: [number, number][] }[] = [];
    for (const s of this.currentSides()) for (const fr of [0.25, 0.5, 0.75]) {
      const [x, y] = this.edgePoint(s, fr);
      out.push({ side: s, cells: this.tracePath(x, y) });
    }
    this.paths = out;
    this.pathsAt = this.tick;
  }

  private medianSig(): string {
    const s = this.currentSides()[0];
    if (!s) return '';
    const [x, y] = this.edgePoint(s, 0.5);
    return this.tracePath(x, y)
      .map(([a, b]) => a + ',' + b)
      .join(';');
  }

  touchesBase(x: number, y: number): boolean {
    for (const [, dx, dy] of DIRS) {
      const nx = x + dx;
      const ny = y + dy;
      if (this.inside(nx, ny) && this.tiles[this.idx(nx, ny)] === T_BASE) return true;
    }
    return false;
  }

  // ───────────── 1 tick ─────────────

  step(action: Action = { type: 'wait' }): void {
    if (this.over) return;
    this.events = [];
    this.tick++;
    this.bashCount.clear();
    this.doPlayer(action);
    if (this.dirty === 2 || (this.dirty === 1 && this.tick - this.lastRecalc >= TUNE.softRecalc)) this.recalc();
    this.doPhase();
    this.doEnemies();
    this.doTraps();
    this.doBase();
    this.enemies = this.enemies.filter((e) => e.hp > 0);
    if (this.dirty === 2) this.recalc();
    if (this.tick - this.pathsAt >= 5 || this.pathsAt < 0) this.updatePaths();
    this.endOfTick();
  }

  private kills0 = 0;
  /** v0.3.0: 外堀（r=5）を outerMoatN マス以上掘ったら「次の1つ」を外堀・内壁の手順へ（一度切り替えたら戻さない） */
  keepMode = false;
  /** 外堀の手順で土を貯めている途中（2未満で入り8で出る。soil だけで決まるので何度呼んでも同じ） */
  private keepDig = false;
  private endOfTick(): void {
    if (TUNE.hintKeep && TUNE.hintPlan && !this.keepMode) {
      let n = 0;
      for (let i = 0; i < this.tiles.length; i++) if (this.tiles[i] === T_MOAT && this.ringDist(i % this.W, (i / this.W) | 0) === 5) n++;
      if (n >= 4) {
        this.keepMode = true;
        this.events.push({ t: 'planKeep' });
      }
    }
    const killedNow = this.m.kills - this.kills0;
    this.kills0 = this.m.kills;
    if (killedNow >= 5) {
      this.m.bigKills++;
      if (this.m.firstBigKillTick < 0) this.m.firstBigKillTick = this.tick;
      this.events.push({ t: 'bigKill', n: killedNow });
    }
    if (this.base.hp <= 0 && !this.over) {
      this.base.hp = 0;
      this.over = true;
      this.won = false;
      this.phase = 'lost';
      this.events.push({ t: 'lost' });
    }
    this.m.baseHp = this.base.hp;
    this.m.soilLeft = this.soil;
    this.m.money = this.money;
    this.m.ticks = this.tick;
    this.m.detour = this.detourN ? Math.round((this.detourSum / this.detourN) * 100) / 100 : 0;
    this.m.score = this.base.hp * 10 + this.m.kills;
  }

  private doPlayer(a: Action): void {
    const p = this.player;
    if (p.cd > 0) p.cd--;
    if (p.work > 0) p.work--;
    if (a.type === 'wait') return;
    if (a.type === 'face') {
      p.face = a.dir;
      return;
    }
    if (p.cd > 0) return;
    if (a.type === 'move') {
      p.face = a.dir;
      const d = DIRS.find((q) => q[0] === a.dir)!;
      const nx = p.x + d[1];
      const ny = p.y + d[2];
      if (!this.inside(nx, ny)) return;
      const t = this.tiles[this.idx(nx, ny)];
      if (t === T_ROCK || t === T_BASE) return;
      const ox = p.x;
      const oy = p.y;
      p.x = nx;
      p.y = ny;
      p.cd = TUNE.moveCd;
      // v0.2.0: 押しっぱなしで歩くと、離れたマスに作業する（範囲の作業）
      if (a.work && TUNE.trail) {
        this.quiet = true;
        this.worked = false;
        this.workAt(a.work, ox, oy, 'spike');
        this.quiet = false;
        p.face = a.dir;
        if (this.worked) {
          p.cd = TUNE.trailCd;
          p.work = TUNE.trailCd;
          this.m.trailWorks++;
        }
      }
      return;
    }
    // 作業: 対象のマス（隣の4マス）
    let tx: number;
    let ty: number;
    if (a.x !== undefined && a.y !== undefined) {
      tx = a.x;
      ty = a.y;
      const dx = tx - p.x;
      const dy = ty - p.y;
      if (Math.abs(dx) + Math.abs(dy) !== 1) {
        this.refuse('隣のマスだけ');
        return;
      }
      p.face = dx > 0 ? 'right' : dx < 0 ? 'left' : dy > 0 ? 'down' : 'up';
    } else {
      const d = DIRS.find((q) => q[0] === p.face)!;
      tx = p.x + d[1];
      ty = p.y + d[2];
    }
    this.workAt(a.type, tx, ty, a.type === 'trap' ? a.kind : 'spike');
  }

  private quiet = false;
  private worked = false;

  /** マス (tx,ty) に作業する（隣かどうかは呼ぶ側で確かめる） */
  private workAt(type: 'dig' | 'build' | 'trap', tx: number, ty: number, trapKind: TrapKind): void {
    const p = this.player;
    const a = type === 'trap' ? { type, kind: trapKind } : { type };
    if (!this.inside(tx, ty)) return this.refuse('盤の外');
    const i = this.idx(tx, ty);
    const t = this.tiles[i];
    if (t === T_ROCK) return this.refuse('岩は掘れない');
    if (t === T_BASE) return this.refuse('拠点');
    const edge = tx === 0 || ty === 0 || tx === this.W - 1 || ty === this.H - 1;
    const trapHere = this.traps.find((q) => q.x === tx && q.y === ty);
    const enemiesHere = this.enemies.filter((e) => e.x === tx && e.y === ty && e.hp > 0);
    if (a.type === 'dig') {
      if (trapHere) return this.refuse('罠がある');
      if (t === T_WALL) {
        const back = this.wallLvl[i] === 2 ? TUNE.wall1Soil + TUNE.wall2Soil : TUNE.wall1Soil;
        this.soil += back;
        this.tiles[i] = T_GRASS;
        this.wallHp[i] = 0;
        this.wallLvl[i] = 0;
        this.dirty = 2;
        p.cd = TUNE.digCd;
        this.worked = true;
        p.work = TUNE.digCd;
        this.events.push({ t: 'unbuild', x: tx, y: ty, v: back });
        return;
      }
      if (t === T_MOAT) return this.refuse('もう堀');
      if (edge) return this.refuse('端は掘れない');
      this.tiles[i] = T_MOAT;
      this.soil += 1;
      this.m.moatsDug++;
      this.dirty = 2;
      p.cd = TUNE.digCd;
      this.worked = true;
      p.work = TUNE.digCd;
      this.events.push({ t: 'dig', x: tx, y: ty });
      for (const e of enemiesHere) this.fall(e);
      return;
    }
    if (a.type === 'build') {
      if (trapHere) return this.refuse('罠がある');
      if (t === T_MOAT) {
        if (this.soil < TUNE.buryCost) return this.refuse(`土が足りない（埋め戻し 土${TUNE.buryCost}）`);
        this.soil -= TUNE.buryCost;
        this.tiles[i] = T_GRASS;
        this.dirty = 2;
        p.cd = TUNE.buryCd;
        this.worked = true;
        p.work = TUNE.buryCd;
        this.m.buries++;
        let n = 0;
        for (const e of enemiesHere) {
          if (this.hurt(e, TUNE.buryDmg, 'bury', -1)) n++;
        }
        // v0.2.0: 崩れた土がつながった堀を buryChain マス先まで流れ込む（中の敵も生き埋め）
        for (const c of this.chainCells(tx, ty)) {
          let k = 0;
          for (const e of this.enemies) if (e.hp > 0 && e.x === c % this.W && e.y === ((c / this.W) | 0)) if (this.hurt(e, TUNE.buryDmg, 'bury', -1)) k++;
          n += k;
          this.events.push({ t: 'buryChain', x: c % this.W, y: (c / this.W) | 0, n: k });
        }
        this.events.push({ t: 'bury', x: tx, y: ty, n });
        return;
      }
      if (t === T_WALL) {
        const max = this.wallLvl[i] === 2 ? TUNE.wall2Hp : TUNE.wall1Hp;
        if (this.wallHp[i] < max) {
          if (this.soil < TUNE.repairSoil) return this.refuse(`土が足りない（直す 土${TUNE.repairSoil}）`);
          this.soil -= TUNE.repairSoil;
          this.wallHp[i] = max;
          this.dirty = Math.max(this.dirty, 1);
          this.m.repairs++;
          p.cd = TUNE.buildCd;
          this.worked = true;
          p.work = TUNE.buildCd;
          this.events.push({ t: 'repair', x: tx, y: ty });
          return;
        }
        if (this.wallLvl[i] >= 2) return this.refuse('もう厚壁');
        if (this.soil < TUNE.wall2Soil) return this.refuse(`土が足りない（厚壁 土${TUNE.wall2Soil}）`);
        this.soil -= TUNE.wall2Soil;
        this.wallLvl[i] = 2;
        this.wallHp[i] = TUNE.wall2Hp;
        this.dirty = 2;
        this.m.wallsUp++;
        p.cd = TUNE.buildCd;
        this.worked = true;
        p.work = TUNE.buildCd;
        this.events.push({ t: 'build', x: tx, y: ty, v: 2 });
        return;
      }
      if (edge) return this.refuse('端には積めない');
      if (enemiesHere.length) return this.refuse('敵がいる');
      if (tx === p.x && ty === p.y) return this.refuse('自分の足元');
      if (this.soil < TUNE.wall1Soil) return this.refuse(`土が足りない（土壁 土${TUNE.wall1Soil}）`);
      this.soil -= TUNE.wall1Soil;
      this.tiles[i] = T_WALL;
      this.wallLvl[i] = 1;
      this.wallHp[i] = TUNE.wall1Hp;
      this.dirty = 2;
      this.m.wallsBuilt++;
      p.cd = TUNE.buildCd;
      this.worked = true;
      p.work = TUNE.buildCd;
      this.events.push({ t: 'build', x: tx, y: ty, v: 1 });
      return;
    }
    if (a.type === 'trap') {
      if (trapHere) return this.refuse('もう罠がある');
      if (t === T_WALL) return this.refuse('壁の上には置けない');
      if (edge) return this.refuse('端には置けない');
      const kind: TrapKind = a.kind;
      if (kind === 'barrel' && t !== T_GRASS) return this.refuse('樽は草地だけ');
      if (kind === 'oil' && !TUNE.oil) return this.refuse('油壺は無い');
      if (kind === 'oil' && t !== T_MOAT) return this.refuse('油壺は堀だけ');
      const cost = trapCost(kind);
      if (this.money < cost) return this.refuse(`お金が足りない（¥${cost}）`);
      this.money -= cost;
      this.traps.push({ id: this.nextTrapId++, kind, x: tx, y: ty, dur: kind === 'spike' ? TUNE.spikeDur : 1, kills: 0 });
      if (kind === 'spike') this.m.spikes++;
      else if (kind === 'oil') this.m.oils++;
      else this.m.barrels++;
      p.cd = TUNE.trapCd;
      this.worked = true;
      p.work = TUNE.trapCd;
      this.events.push({ t: 'trap', x: tx, y: ty, kind });
    }
  }

  /** (x,y) から堀をたどって buryChain マス以内の堀（(x,y) 自身は含めない。埋め戻した後に呼ぶ） */
  chainCells(x: number, y: number, reach = TUNE.buryChain): number[] {
    const out: number[] = [];
    if (reach <= 0) return out;
    const seen = new Map<number, number>();
    const q: number[] = [this.idx(x, y)];
    seen.set(q[0], 0);
    for (let h = 0; h < q.length; h++) {
      const c = q[h];
      const d = seen.get(c)!;
      if (d >= reach) continue;
      const cx = c % this.W;
      const cy = (c / this.W) | 0;
      for (const [, dx, dy] of DIRS) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!this.inside(nx, ny)) continue;
        const m = this.idx(nx, ny);
        if (seen.has(m) || this.tiles[m] !== T_MOAT) continue;
        seen.set(m, d + 1);
        q.push(m);
        out.push(m);
      }
    }
    return out;
  }

  private refuse(why: string): void {
    if (this.quiet) return;
    this.events.push({ t: 'refuse', why });
  }

  // ───────────── 波 ─────────────

  private doPhase(): void {
    if (this.phase === 'prep') {
      this.countdown--;
      const spec = this.waveSpecs[this.wave];
      if (TUNE.scouts && this.countdown > 60 && (prepOf(this.wave) - this.countdown) % TUNE.scoutEvery === TUNE.scoutEvery - 1) {
        const s = spec.sides[randInt(this.rng, spec.sides.length)];
        this.spawn('grunt', s, true);
      }
      if (this.countdown <= 0) {
        this.phase = 'wave';
        this.countdown = 0;
        this.waveTick = 0;
        if (this.medianSig() !== this.prepSig) this.m.pathChanged++;
        const q: { kind: EnemyKind; side: Side }[] = [];
        const add = (k: EnemyKind, n: number) => {
          for (let j = 0; j < n; j++) q.push({ kind: k, side: spec.sides[j % spec.sides.length] });
        };
        add('grunt', spec.grunt);
        add('runner', spec.runner);
        add('brute', spec.brute);
        // 種類を混ぜる（決定論の並べ替え）
        for (let j = q.length - 1; j > 0; j--) {
          const r = randInt(this.rng, j + 1);
          [q[j], q[r]] = [q[r], q[j]];
        }
        const span = WAVES.spawnTicks[Math.min(this.wave, WAVES.spawnTicks.length - 1)];
        this.spawnQueue = q.map((e, j) => ({ ...e, at: Math.floor((j * span) / Math.max(1, q.length)) }));
        this.events.push({ t: 'waveStart', n: this.wave + 1, v: q.length });
      }
      return;
    }
    if (this.phase === 'wave') {
      while (this.spawnQueue.length && this.spawnQueue[0].at <= this.waveTick) {
        const s = this.spawnQueue.shift()!;
        this.spawn(s.kind, s.side, false);
      }
      this.waveTick++;
      if ((this.spawnQueue.length === 0 && this.enemies.length === 0) || this.waveTick > 1800) this.endWave();
    }
  }

  private endWave(): void {
    this.cur.perTrap = this.traps.filter((t) => t.kills > 0).map((t) => ({ id: t.id, kind: t.kind, x: t.x, y: t.y, kills: t.kills }));
    // 使い切った罠の分は cur に残してある（removedTrapKills）
    for (const r of this.spentTraps) this.cur.perTrap.push(r);
    this.spentTraps = [];
    for (const t of this.traps) t.kills = 0;
    this.reports.push(this.cur);
    this.events.push({ t: 'waveEnd', n: this.wave + 1 });
    this.m.wavesCleared++;
    const bonus = TUNE.clearBonus * (this.wave + 1);
    this.money += bonus;
    this.events.push({ t: 'bonus', v: bonus });
    this.wave++;
    if (this.wave >= TUNE.waves) {
      this.over = true;
      this.won = this.base.hp > 0;
      this.phase = 'won';
      this.events.push({ t: 'won' });
      return;
    }
    this.phase = 'prep';
    this.countdown = prepOf(this.wave);
    this.cur = emptyReport(this.wave);
    this.updatePaths();
    this.prepSig = this.medianSig();
  }
  private spentTraps: WaveReport['perTrap'] = [];

  private spawn(kind: EnemyKind, side: Side, scout: boolean): void {
    let x = 0;
    let y = 0;
    for (let tries = 0; tries < 20; tries++) {
      const sp = scout ? 1 : WAVES.spread[Math.min(this.wave, WAVES.spread.length - 1)];
      [x, y] = this.edgePoint(side, 0.5 + (this.rng() - 0.5) * sp);
      if (this.tiles[this.idx(x, y)] !== T_ROCK) break;
    }
    const K = KINDS[kind];
    const e: Enemy = { id: this.nextId++, kind, x, y, hp: K.hp, maxHp: K.hp, cd: 1 + randInt(this.rng, 3), stuck: 0, side, wave: this.wave, scout, bashing: -1, walked: 0, sx: x, sy: y };
    this.enemies.push(e);
    this.cur.enemies++;
    this.events.push({ t: 'spawn', x, y, id: e.id, kind });
  }

  // ───────────── 敵 ─────────────

  private doEnemies(): void {
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      const K = KINDS[e.kind];
      if (e.stuck > 0) {
        e.stuck--;
        if (e.stuck === 0) {
          this.m.climbs++;
          this.events.push({ t: 'climb', x: e.x, y: e.y, id: e.id, kind: e.kind });
        }
        continue;
      }
      if (this.touchesBase(e.x, e.y)) {
        // 拠点に届いた: 噛みついて消える（耐久＝点）
        const bite = e.scout ? TUNE.scoutBite : K.bite;
        this.base.hp -= bite;
        this.cur.breaches++;
        this.cur.baseDmg += bite;
        this.cur.breachBySide[e.side]++;
        this.m.breaches++;
        this.events.push({ t: 'base', x: e.x, y: e.y, id: e.id, v: bite, kind: e.kind });
        this.finish(e);
        e.hp = 0;
        continue;
      }
      if (e.cd > 0) {
        e.cd--;
        continue;
      }
      const n = this.nextCell(e.x, e.y, e.kind, e.id);
      if (n < 0) {
        e.cd = 5;
        continue;
      }
      const t = this.tiles[n];
      if (t === T_WALL) {
        const c = this.bashCount.get(n) ?? 0;
        if (c >= TUNE.bashCap) {
          e.cd = 1;
          continue;
        }
        this.bashCount.set(n, c + 1);
        e.bashing = n;
        const lvl = this.wallLvl[n];
        this.wallHp[n] -= K.brk;
        this.cur.wallHits[lvl - 1]++;
        this.m.wallHits[lvl - 1]++;
        e.cd = K.hitTicks;
        const nx = n % this.W;
        const ny = (n / this.W) | 0;
        if (this.wallHp[n] <= 0) {
          this.tiles[n] = T_GRASS;
          this.wallHp[n] = 0;
          this.wallLvl[n] = 0;
          this.dirty = 2;
          this.cur.wallsBroken++;
          this.m.wallsBroken++;
          this.events.push({ t: 'breakWall', x: nx, y: ny, v: lvl });
        } else {
          this.dirty = Math.max(this.dirty, 1);
          this.events.push({ t: 'hitWall', x: nx, y: ny, id: e.id, v: this.wallHp[n] });
        }
        continue;
      }
      e.bashing = -1;
      const wasMoat = this.tiles[this.idx(e.x, e.y)] === T_MOAT;
      e.x = n % this.W;
      e.y = (n / this.W) | 0;
      e.walked++;
      if (t === T_MOAT) {
        if (!wasMoat) this.fall(e);
        else if (TUNE.moatDeep > 0) {
          this.fall(e);
          e.stuck = TUNE.moatDeep;
        } else e.cd = K.speed * 2;
      } else e.cd = K.speed;
    }
  }

  private fall(e: Enemy): void {
    e.stuck = TUNE.moatStuck;
    e.cd = 0;
    this.cur.falls++;
    this.m.falls++;
    this.events.push({ t: 'fall', x: e.x, y: e.y, id: e.id });
  }

  private finish(e: Enemy): void {
    const b = this.base;
    const tx = Math.max(b.x, Math.min(b.x + b.w - 1, e.sx));
    const ty = Math.max(b.y, Math.min(b.y + b.h - 1, e.sy));
    const best = Math.max(1, Math.abs(tx - e.sx) + Math.abs(ty - e.sy) - 1);
    if (!e.scout) {
      this.detourSum += e.walked / best;
      this.detourN++;
    }
  }

  /** 傷つける。倒れたら true */
  private hurt(e: Enemy, dmg: number, src: 'spike' | 'barrel' | 'bury' | 'base' | 'oil', trapId: number): boolean {
    if (e.hp <= 0) return false;
    e.hp -= dmg;
    this.events.push({ t: 'hurt', x: e.x, y: e.y, id: e.id, v: dmg, src });
    if (e.hp > 0) return false;
    const K = KINDS[e.kind];
    this.money += K.reward;
    this.m.kills++;
    this.m.killsBy[src]++;
    this.cur.kills[src]++;
    const tr = trapId >= 0 ? this.traps.find((q) => q.id === trapId) : undefined;
    if (tr) tr.kills++;
    this.finish(e);
    this.events.push({ t: 'kill', x: e.x, y: e.y, id: e.id, kind: e.kind, src, v: K.reward });
    return true;
  }

  // ───────────── 拠点の弩 ─────────────

  /** 射程の中で一番拠点に近い敵（同じなら HP の少ない方）を撃つ */
  private doBase(): void {
    if (this.tick % TUNE.baseShotEvery !== 0) return;
    let best: Enemy | null = null;
    let bd = Infinity;
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      const d = this.ringDist(e.x, e.y);
      if (d > TUNE.baseRange) continue;
      const k = d * 100 + e.hp;
      if (k < bd) {
        bd = k;
        best = e;
      }
    }
    if (!best) return;
    this.events.push({ t: 'shot', x: best.x, y: best.y, id: best.id });
    this.hurt(best, TUNE.baseShotDmg, 'base', -1);
  }

  // ───────────── 罠 ─────────────

  private doTraps(): void {
    const gone = new Set<number>();
    for (const tr of this.traps) {
      if (tr.kind === 'spike') {
        if (this.tick % TUNE.spikeEvery !== 0) continue;
        for (const e of this.enemies) {
          if (e.hp <= 0 || e.x !== tr.x || e.y !== tr.y || tr.dur <= 0) continue;
          tr.dur--;
          this.hurt(e, 1, 'spike', tr.id);
          this.events.push({ t: 'spike', x: tr.x, y: tr.y, id: tr.id });
        }
        if (tr.dur <= 0) gone.add(tr.id);
      } else if (tr.kind === 'oil') {
        // v0.3.0: 油壺。つながった堀（oilReach マス以内）に沈んだ敵が oilTrigger 体で燃える
        if (this.tiles[this.idx(tr.x, tr.y)] !== T_MOAT) {
          gone.add(tr.id);
          continue;
        }
        const cells = new Set([this.idx(tr.x, tr.y), ...this.chainCells(tr.x, tr.y, TUNE.oilReach)]);
        let sunk = 0;
        for (const e of this.enemies) if (e.hp > 0 && e.stuck > 0 && cells.has(this.idx(e.x, e.y))) sunk++;
        if (sunk >= TUNE.oilTrigger) {
          let n = 0;
          for (const e of this.enemies) if (e.hp > 0 && cells.has(this.idx(e.x, e.y))) if (this.hurt(e, TUNE.oilDmg, 'oil', tr.id)) n++;
          for (const c of cells) this.events.push({ t: 'burnCell', x: c % this.W, y: (c / this.W) | 0 });
          this.m.oilBurns++;
          this.events.push({ t: 'burn', x: tr.x, y: tr.y, n, id: tr.id });
          gone.add(tr.id);
        }
      } else {
        let near = 0;
        for (const e of this.enemies) if (e.hp > 0 && Math.abs(e.x - tr.x) <= 1 && Math.abs(e.y - tr.y) <= 1) near++;
        if (near >= TUNE.barrelTrigger) {
          let n = 0;
          for (const e of this.enemies)
            if (e.hp > 0 && Math.abs(e.x - tr.x) <= TUNE.barrelR && Math.abs(e.y - tr.y) <= TUNE.barrelR) {
              if (this.hurt(e, TUNE.barrelDmg, 'barrel', tr.id)) n++;
            }
          this.m.barrelBooms++;
          this.events.push({ t: 'boom', x: tr.x, y: tr.y, n, id: tr.id });
          gone.add(tr.id);
        }
      }
    }
    if (gone.size) {
      for (const tr of this.traps)
        if (gone.has(tr.id)) {
          if (tr.kills > 0) this.spentTraps.push({ id: tr.id, kind: tr.kind, x: tr.x, y: tr.y, kills: tr.kills });
          this.events.push({ t: 'trapGone', x: tr.x, y: tr.y, kind: tr.kind, id: tr.id });
        }
      this.traps = this.traps.filter((t) => !gone.has(t.id));
    }
  }

  // ───────────── 「次の1つ」 ─────────────

  hint(): Hint | null {
    if (this.over) return null;
    if (!TUNE.hintPlan) return this.hintV1();
    const h = this.keepMode ? this.hintKeep() : this.hintPlan();
    if (h) h.plan = this.keepMode ? 'keep' : 'corridor';
    return h;
  }

  /** 波の中の共通の手順: 堀に2体以上→埋め戻す、叩かれた壁（半分以下）→直す */
  private hintWave(): Hint | null {
    const p = this.player;
    const near = (a: [number, number], b: [number, number]) => Math.abs(a[0] - p.x) + Math.abs(a[1] - p.y) - (Math.abs(b[0] - p.x) + Math.abs(b[1] - p.y));
    const free = (x: number, y: number) => !this.traps.some((t) => t.x === x && t.y === y);
    if (this.phase === 'wave' && this.soil >= TUNE.buryCost) {
      let best: [number, number] | null = null;
      let bn = 1;
      for (const e of this.enemies) {
        if (e.hp <= 0 || e.stuck <= 4 || this.tiles[this.idx(e.x, e.y)] !== T_MOAT || !free(e.x, e.y)) continue;
        const n = this.buryCount(e.x, e.y);
        if (n > bn || (n === bn && best && near([e.x, e.y], best) < 0)) {
          bn = n;
          best = [e.x, e.y];
        }
      }
      if (best) return { x: best[0], y: best[1], op: 'build', text: `堀に${bn}体 → 埋め戻して生き埋め（土1、つながった堀にも流れる）` };
    }
    for (const e of this.enemies) {
      if (e.bashing < 0 || this.tiles[e.bashing] !== T_WALL) continue;
      const max = this.wallLvl[e.bashing] === 2 ? TUNE.wall2Hp : TUNE.wall1Hp;
      if (this.wallHp[e.bashing] < max * 0.5 && this.soil >= TUNE.repairSoil)
        return { x: e.bashing % this.W, y: (e.bashing / this.W) | 0, op: 'repair', text: `叩かれている壁（${this.wallHp[e.bashing]}/${max}）→ 直す 土1` };
    }
    return null;
  }

  /**
   * v0.3.0 の「次の1つ」（外堀・内壁の手順、v2 レビュー中#3）。外堀（r=5）を4マス以上掘った人に切り替える。
   * 波の中は共通（生き埋め→直す）。準備: 次の波の赤い道が外堀を渡る所を掘る → 内壁の輪を閉じる（穴なし）→
   * 内壁の手前（r=4）の道に樽 → 外堀の道の所に油壺 → 道の当たる内壁を厚壁に → 外堀を1周つなぐ（土の取り場）
   */
  private hintKeep(): Hint | null {
    const w = this.hintWave();
    if (w) return w;
    const p = this.player;
    const near = (a: [number, number], b: [number, number]) => Math.abs(a[0] - p.x) + Math.abs(a[1] - p.y) - (Math.abs(b[0] - p.x) + Math.abs(b[1] - p.y));
    const free = (x: number, y: number) => !this.traps.some((t) => t.x === x && t.y === y);
    const tileAt = (x: number, y: number) => this.tiles[this.idx(x, y)];
    const noEnemy = (x: number, y: number) => !this.enemies.some((e) => e.x === x && e.y === y);
    const outer = (r: number, pred: (x: number, y: number) => boolean) => {
      const cs: [number, number][] = [];
      for (let y = 1; y < this.H - 1; y++) for (let x = 1; x < this.W - 1; x++) if (this.ringDist(x, y) === r && pred(x, y)) cs.push([x, y]);
      return cs.sort(near);
    };
    // 土の取り場: 外堀（r=5）、1周つながったらその外（r=6・7）
    const digOuter = (why: string): Hint | null => {
      for (const r of [5, 6, 7]) {
        const cs = outer(r, (x, y) => tileAt(x, y) === T_GRASS && free(x, y) && noEnemy(x, y) && !(x === p.x && y === p.y));
        if (cs.length) return { x: cs[0][0], y: cs[0][1], op: 'dig', text: `${why} → ${r === 5 ? '外堀を伸ばす' : '外堀の外を掘る'} 土+1` };
      }
      return null;
    };
    // 道が外堀・内壁を横切る所
    const cross = (r: number) => {
      const out: [number, number][] = [];
      for (const q of this.paths) for (const [x, y] of q.cells) if (this.ringDist(x, y) === r && !out.some((c) => c[0] === x && c[1] === y)) out.push([x, y]);
      return out.sort(near);
    };
    // K1. 赤い道が外堀を渡る所を掘る
    const k1 = cross(5).find(([x, y]) => tileAt(x, y) === T_GRASS && free(x, y) && noEnemy(x, y) && !(x === p.x && y === p.y));
    if (k1) return { x: k1[0], y: k1[1], op: 'dig', text: '外堀の作り方: 赤い道が外堀を渡る所を掘る（落ちて3秒止まる、土+1）' };
    // K1b. 1波の前: 内壁の手前（r=4）の真ん中の道に樽（1波は固まって来る）
    if (this.wave === 0 && this.phase === 'prep' && !this.traps.some((t) => t.kind === 'barrel') && this.money >= TUNE.barrelCost) {
      const mid = this.paths.find((_, j) => j % 3 === 1);
      const c4 = mid?.cells.find(([x, y]) => this.ringDist(x, y) === 4 && tileAt(x, y) === T_GRASS && free(x, y));
      if (c4) return { x: c4[0], y: c4[1], op: 'barrel', text: `赤い道の内壁の手前に樽 ¥${TUNE.barrelCost}（1波は固まって来る。3体寄ると爆発）` };
    }
    // 土の貯め方: 2を切ったら8まで外堀で掘る（1枚ごとに往復しない）
    if (this.soil < TUNE.wall1Soil) this.keepDig = true;
    else if (this.soil >= 8) this.keepDig = false;
    // K2. 内壁の輪を閉じる（穴なし）
    const ring: [number, number][] = [];
    for (let y = 0; y < this.H; y++)
      for (let x = 0; x < this.W; x++)
        if (this.ringDist(x, y) === 3 && tileAt(x, y) === T_GRASS && free(x, y) && !(x === p.x && y === p.y) && noEnemy(x, y)) ring.push([x, y]);
    if (ring.length) {
      ring.sort(near);
      const d = this.keepDig ? digOuter(`内壁の土を貯める（あと${ring.length}枚）`) : null;
      if (d) return d;
      if (this.soil >= TUNE.wall1Soil)
      return { x: ring[0][0], y: ring[0][1], op: 'build', text: `内壁の輪を閉じる（あと${ring.length}枚）→ 土壁 土${TUNE.wall1Soil}（K を押したまま歩くと1列）` };
    }
    // K4. 内壁の手前（r=4）の真ん中の道に樽を1つ（2つ目からは油壺。方角ごとの樽は v0.3.0 の選別で外堀の型が1位を独り占めした）
    if (this.money >= TUNE.barrelCost && !this.traps.some((t) => t.kind === 'barrel' && this.ringDist(t.x, t.y) === 4))
      for (const q of this.paths.filter((_, j) => j % 3 === 1)) {
        const c = q.cells.find(([x, y]) => this.ringDist(x, y) === 4 && tileAt(x, y) === T_GRASS && free(x, y));
        if (c && !this.traps.some((t) => t.kind === 'barrel' && Math.abs(t.x - c[0]) + Math.abs(t.y - c[1]) <= 2))
          return { x: c[0], y: c[1], op: 'barrel', text: `${SIDE_NAME[q.side]}の道の内壁の手前に樽 ¥${TUNE.barrelCost}（壁を叩く群れを一掃）` };
      }
    // K4b. 外堀の道の所に油壺（樽が置けた後。壁のある型では樽の方が得＝v0.3.0 の選別）（つながった堀に沈んだ群れを燃やす。手の届かない方角の見張り）
    if (TUNE.oil && this.money >= TUNE.oilCost) {
      const oils = this.traps.filter((t) => t.kind === 'oil');
      const c = cross(5).find(
        ([x, y]) => tileAt(x, y) === T_MOAT && free(x, y) && !oils.some((o) => Math.abs(o.x - x) + Math.abs(o.y - y) <= TUNE.oilReach),
      );
      if (c) return { x: c[0], y: c[1], op: 'oil', text: `外堀の道の所に油壺 ¥${TUNE.oilCost}（沈んだ敵が${TUNE.oilTrigger}体で燃える＝手の届かない方角の見張り）` };
    }
    // K5. 道の当たる内壁を厚壁に
    const up = cross(3).find(([x, y]) => tileAt(x, y) === T_WALL && this.wallLvl[this.idx(x, y)] === 1 && this.wallHp[this.idx(x, y)] >= TUNE.wall1Hp);
    if (up) {
      if (this.soil >= TUNE.wall2Soil) return { x: up[0], y: up[1], op: 'up', text: `道の当たる内壁を厚壁に 土${TUNE.wall2Soil}（敵は一番薄い所を叩く）` };
      return digOuter(`厚壁の土が足りない（土${TUNE.wall2Soil}）`);
    }
    // K6. 外堀を1周つなぐ（終わったら土を貯めておく＝埋め戻し・直す分）
    if (outer(5, (x, y) => tileAt(x, y) === T_GRASS && free(x, y)).length) return digOuter('外堀を1周つなぐ（崩れと油が流れる）');
    if (this.soil < 8) return digOuter(`埋め戻し・直す分の土を貯める（今 土${this.soil}）`);
    return null;
  }

  /** キルコリドーの穴（最初の波の真ん中の道が輪 r=3 を横切る所。最初に決めて動かさない） */
  private gapCell: [number, number] | null = null;
  gap(): [number, number] {
    if (this.gapCell) return this.gapCell;
    const s = this.waveSpecs[0].sides[0];
    const [x, y] = this.edgePoint(s, 0.5);
    const c = this.tracePath(x, y).find(([a, b]) => this.ringDist(a, b) === 3);
    this.gapCell = c ? [c[0], c[1]] : [this.base.x, this.base.y - 3];
    return this.gapCell;
  }

  /** 埋め戻すと何体が生き埋めになるか（つながった堀も数える） */
  buryCount(x: number, y: number): number {
    const i = this.idx(x, y);
    if (this.tiles[i] !== T_MOAT) return 0;
    this.tiles[i] = T_GRASS;
    const cells = new Set([i, ...this.chainCells(x, y)]);
    this.tiles[i] = T_MOAT;
    let n = 0;
    for (const e of this.enemies) if (e.hp > 0 && e.stuck > 4 && cells.has(this.idx(e.x, e.y))) n++;
    return n;
  }

  /**
   * v0.2.0 の「次の1つ」: キルコリドーの手順を1つずつ勧める（v1 レビュー重大#2）。
   * 波の中: 生き埋め（2体以上）→ 叩かれた壁を直す。準備: 穴に堀 → 輪を壁で閉じる（穴だけ残す）→ 穴の外に樽 → 穴の堀にトゲ → 穴の脇を厚壁。
   * 土が足りなければ外（r=7）に堀を掘って土を取るよう勧める。
   */
  private hintPlan(): Hint | null {
    const p = this.player;
    const near = (a: [number, number], b: [number, number]) => Math.abs(a[0] - p.x) + Math.abs(a[1] - p.y) - (Math.abs(b[0] - p.x) + Math.abs(b[1] - p.y));
    const free = (x: number, y: number) => !this.traps.some((t) => t.x === x && t.y === y);
    const w = this.hintWave();
    if (w) return w;
    const [gx, gy] = this.gap();
    const out4 = DIRS.map(([, dx, dy]) => [gx + dx, gy + dy] as [number, number]).find(([x, y]) => this.inside(x, y) && this.ringDist(x, y) === 4) ?? [gx, gy - 1];
    const quarry = (need: string): Hint | null => {
      for (const r of [7, 8, 6]) {
        const cs: [number, number][] = [];
        for (let y = 1; y < this.H - 1; y++)
          for (let x = 1; x < this.W - 1; x++) if (this.ringDist(x, y) === r && this.tiles[this.idx(x, y)] === T_GRASS && free(x, y)) cs.push([x, y]);
        if (cs.length) {
          cs.sort(near);
          return { x: cs[0][0], y: cs[0][1], op: 'dig', text: `土が足りない（${need}）→ 外に堀を掘って土+1（J を押したまま歩くと1列）` };
        }
      }
      return null;
    };
    const tileAt = (x: number, y: number) => this.tiles[this.idx(x, y)];
    // 1. 穴に堀（敵の通り道で、落ちて止まる）
    for (const c of [[gx, gy], out4] as [number, number][])
      if (tileAt(c[0], c[1]) === T_GRASS && free(c[0], c[1]) && !this.enemies.some((e) => e.x === c[0] && e.y === c[1]))
        return { x: c[0], y: c[1], op: 'dig', text: 'ここが穴: 堀を掘る（敵は全部ここへ来て落ちる、土+1）' };
    // 1b. 1波の前: 予想の道の上（r=5）に樽（1波は真ん中から固まって来る）
    if (this.wave === 0 && this.phase === 'prep' && !this.traps.some((t) => t.kind === 'barrel') && this.money >= TUNE.barrelCost) {
      const mid = this.paths.find((_, j) => j % 3 === 1);
      const c5 = mid?.cells.find(([x, y]) => this.ringDist(x, y) === 5 && tileAt(x, y) === T_GRASS && free(x, y));
      if (c5) return { x: c5[0], y: c5[1], op: 'barrel', text: `赤い道の上に樽 ¥${TUNE.barrelCost}（1波は固まって来る。3体寄ると爆発）` };
    }
    // 2. 輪（r=3）を壁で閉じる（穴だけ残す）
    const ring: [number, number][] = [];
    for (let y = 0; y < this.H; y++)
      for (let x = 0; x < this.W; x++)
        if (this.ringDist(x, y) === 3 && !(x === gx && y === gy) && tileAt(x, y) === T_GRASS && free(x, y) && !(x === p.x && y === p.y) && !this.enemies.some((e) => e.x === x && e.y === y))
          ring.push([x, y]);
    if (ring.length) {
      ring.sort(near);
      if (this.soil < TUNE.wall1Soil) return quarry(`輪の壁 土${TUNE.wall1Soil}`);
      return { x: ring[0][0], y: ring[0][1], op: 'build', text: `輪を壁で閉じる（あと${ring.length}枚、穴だけ残す）→ 土壁 土${TUNE.wall1Soil}（K を押したまま歩くと1列）` };
    }
    // 3. 穴の外の横に樽
    const side4 = DIRS.map(([, dx, dy]) => [out4[0] + dx, out4[1] + dy] as [number, number]).filter(
      ([x, y]) => this.inside(x, y) && this.ringDist(x, y) === 4 && tileAt(x, y) === T_GRASS && free(x, y),
    );
    if (side4.length && !this.traps.some((t) => t.kind === 'barrel' && Math.abs(t.x - out4[0]) + Math.abs(t.y - out4[1]) <= 1)) {
      if (this.money >= TUNE.barrelCost) return { x: side4[0][0], y: side4[0][1], op: 'barrel', text: `穴の外に樽 ¥${TUNE.barrelCost}（溜まった群れを一掃）` };
    }
    // 4. 穴の堀にトゲ
    for (const c of [[gx, gy], out4] as [number, number][])
      if (tileAt(c[0], c[1]) === T_MOAT && free(c[0], c[1]) && this.money >= TUNE.spikeCost) return { x: c[0], y: c[1], op: 'spike', text: `穴の堀にトゲ ¥${TUNE.spikeCost}（落ちた敵を刺す）` };
    // 5. 穴の脇を厚壁に
    for (let y = gy - 2; y <= gy + 2; y++)
      for (let x = gx - 2; x <= gx + 2; x++) {
        if (!this.inside(x, y) || Math.abs(x - gx) + Math.abs(y - gy) > 2 || this.ringDist(x, y) !== 3 || tileAt(x, y) !== T_WALL) continue;
        const i = this.idx(x, y);
        if (this.wallLvl[i] !== 1 || this.wallHp[i] < TUNE.wall1Hp) continue;
        if (this.soil < TUNE.wall2Soil) return quarry(`厚壁 土${TUNE.wall2Soil}`);
        return { x, y, op: 'up', text: `穴の脇を厚壁に 土${TUNE.wall2Soil}（壊し屋は脇を叩く）` };
      }
    // 6. 樽をもう1つ（穴の外の横、空いていれば）
    if (side4.length && this.money >= TUNE.barrelCost) return { x: side4[0][0], y: side4[0][1], op: 'barrel', text: `穴の外に樽をもう1つ ¥${TUNE.barrelCost}` };
    return null;
  }

  private hintV1(): Hint | null {
    const mids = this.paths.filter((_, j) => j % 3 === 1);
    // 一番多く通られるマス（真ん中の線どうしの重なり）を見る
    for (const p of mids) {
      const cells = p.cells;
      // 拠点に近い側から外へ: 道の上の壁
      for (let j = cells.length - 1; j >= 0; j--) {
        const [x, y] = cells[j];
        const i = this.idx(x, y);
        if (this.tiles[i] !== T_WALL) continue;
        const max = this.wallLvl[i] === 2 ? TUNE.wall2Hp : TUNE.wall1Hp;
        const name = SIDE_NAME[p.side];
        if (this.wallHp[i] < max && this.soil >= TUNE.repairSoil) return { x, y, op: 'repair', text: `${name}の道: この壁が叩かれる（${this.wallHp[i]}/${max}）→ 直す 土1` };
        if (this.wallLvl[i] === 1 && this.soil >= TUNE.wall2Soil) return { x, y, op: 'up', text: `${name}の道: ここが一番薄い → 厚壁 土${TUNE.wall2Soil}` };
        break;
      }
    }
    for (const p of mids) {
      const cells = p.cells;
      const hasMoat = cells.some(([x, y]) => this.tiles[this.idx(x, y)] === T_MOAT);
      const name = SIDE_NAME[p.side];
      if (hasMoat) {
        const mc = cells.find(([x, y]) => this.tiles[this.idx(x, y)] === T_MOAT && !this.traps.some((t) => t.x === x && t.y === y));
        if (mc && this.money >= TUNE.spikeCost) return { x: mc[0], y: mc[1], op: 'spike', text: `${name}の道: 堀にトゲ ¥${TUNE.spikeCost}（落ちた敵を刺す）` };
        continue;
      }
      const c = cells.find(([x, y]) => this.ringDist(x, y) === 3 && this.tiles[this.idx(x, y)] === T_GRASS);
      const hasWall = cells.some(([x, y]) => this.tiles[this.idx(x, y)] === T_WALL);
      if (c && !hasWall && this.soil >= TUNE.wall1Soil && !this.enemies.some((e) => e.x === c[0] && e.y === c[1]))
        return { x: c[0], y: c[1], op: 'build', text: `${name}の道: ここに土壁 土${TUNE.wall1Soil}（敵は回り込むか叩く）` };
      const c4 = cells.find(([x, y]) => this.ringDist(x, y) === 4 && this.tiles[this.idx(x, y)] === T_GRASS);
      if (c4) return { x: c4[0], y: c4[1], op: 'dig', text: `${name}の道: ここに堀（落ちて${TUNE.moatStuck / 10}秒止まる、土+1）` };
    }
    return null;
  }

  // ───────────── state ─────────────

  getState(): GameState {
    if (this.pathsAt < 0) this.updatePaths();
    return {
      version: VERSION,
      seed: this.seed,
      tick: this.tick,
      W: this.W,
      H: this.H,
      tiles: this.tiles.slice(),
      wallHp: this.wallHp.slice(),
      wallLvl: this.wallLvl.slice(),
      traps: this.traps.map((t) => ({ ...t })),
      enemies: this.enemies.map((e) => ({ ...e })),
      player: { ...this.player },
      base: { ...this.base },
      soil: this.soil,
      money: this.money,
      phase: this.phase,
      wave: this.wave,
      waves: TUNE.waves,
      countdown: this.countdown,
      nextWave: this.wave < this.waveSpecs.length ? { ...this.waveSpecs[this.wave], sides: this.waveSpecs[this.wave].sides.slice() } : null,
      paths: this.paths.map((p) => ({ side: p.side, cells: p.cells.map((c) => [c[0], c[1]] as [number, number]) })),
      hint: this.hint(),
      reports: JSON.parse(JSON.stringify(this.reports)),
      cur: JSON.parse(JSON.stringify(this.cur)),
      over: this.over,
      won: this.won,
      score: this.m.score,
      events: this.events.slice(),
      metrics: JSON.parse(JSON.stringify(this.m)),
    };
  }

  /** 敵の種類ごとの距離の場（ボット・描画の参考。コピーを返す） */
  field(k: EnemyKind): number[] {
    return this.fields[k].slice();
  }
}

export const SIDE_NAME: Record<Side, string> = { N: '北', E: '東', S: '南', W: '西' };

export function trapCost(k: TrapKind): number {
  return k === 'spike' ? TUNE.spikeCost : k === 'oil' ? TUNE.oilCost : TUNE.barrelCost;
}

/** 準備の長さ（tick）。TUNE に関数を持たせない */
export function prepOf(w: number): number {
  return [TUNE.prep0, TUNE.prep1, TUNE.prep2, TUNE.prep3][Math.min(w, 3)];
}
