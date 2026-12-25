/**
 * ヘッドレスのボットと集計（066-flagship-lurelight）。
 * `npm run simulate -- --seeds 1-40 --strategies hint,p01,p02 [--tune k=v,...] [--bot k=v,...]`（結果は標準出力の JSON）
 * ブラウザでも同じ Bot を使う（esbuild で __BOTLIB__ にまとめる）。CLI 部分は process がある時だけ動く。
 */
import { Game, TUNE, applyPreset, bagValue, bfs, hornForecast, strayNear, DIRS, type Tune } from '../src/core/game';
import { T, type Action, type GameState } from '../src/core/types';
import { mulberry32, type Rng } from '../src/core/rng';

export const STRATEGIES = [
  'hint', // おすすめ: 危険度 3（v0.1.0 は 2）・角笛は気配 65（v0.1.0 は 50） で光の中から・群れは焚き火で迎える・静けさに琥珀・採り機 2
  'p01', // 野望型: 危険度 2（v0.1.0 は 4）・角笛は呼べ次第・採り機 3・群れの間も掘り続ける・袋いっぱいまで
  'p02', // あき型: 危険度 3（v0.1.0 は 1）・角笛は焚き火のそばで気配 60・採り機 1・こまめに預ける・HP 6 割で戻る
  'nolamp', // 灯を置かない
  'noharv', // 採り機を置かない
  'nocall', // 角笛を吹かない（群れは勝手に来るのを待つ）
  'callnow', // 角笛を呼べ次第（気配 30）
  'noamber', // 静けさの琥珀を拾わない
  'nodefend', // 群れの予告でも焚き火へ戻らない（その場で戦う）
  'random',
] as const;
export type Strat = (typeof STRATEGIES)[number];

export interface BotOpts {
  hz: number;
  lamp: number;
  /** 暗い所で、半径 3 の中に鉱石がこれだけあれば灯を置く */
  lampOre: number;
  /** 近くにこれより近い灯があれば置かない */
  lampGap: number;
  /** 灯を置く時に残しておく額 */
  lampReserve: number;
  harvMax: number;
  /** 採り機を置く時に残しておく額 */
  reserve: number;
  /** 角笛: 0 吹かない・1 光の中ならどこでも・2 焚き火のそばだけ */
  horn: number;
  callAt: number;
  /** 角笛を吹く HP の下限（割合） */
  callHp: number;
  amber: number;
  /** 群れの予告・戦い中: 1 焚き火へ戻る・0 その場で戦う */
  defend: number;
  retreatHp: number;
  depositAt: number;
  /** 気配がこれ以上で袋に何か入っていれば預けに戻る */
  safeNoise: number;
  /** カードの「はぐれ虫 n 匹が近くに」がこれ以上なら袋を預けに戻る（0 で読まない） */
  strayBack: number;
}

/** 版ごとのボットの既定（v0.2.0 で危険度を型の山に合わせた）。runOne の preset で前の版に戻る */
export const BOT_PRESET: Record<string, Partial<Record<Strat, Partial<BotOpts>>>> = {
  v01: { hint: { hz: 2, callAt: 50 }, p01: { hz: 4 }, p02: { hz: 1 }, nolamp: { hz: 2 }, noharv: { hz: 2 }, nocall: { hz: 2 }, callnow: { hz: 2 }, noamber: { hz: 2 }, nodefend: { hz: 2 }, random: { hz: 2 } },
};
let botPreset: string | null = null;

export function botOpts(st: Strat, over: Partial<BotOpts> = {}): BotOpts {
  const base: BotOpts = {
    hz: 3,
    lamp: 1,
    lampOre: 3,
    lampGap: 3,
    lampReserve: 0,
    harvMax: 2,
    reserve: 0,
    horn: 1,
    callAt: 65,
    callHp: 0.7,
    amber: 1,
    defend: 1,
    retreatHp: 0.4,
    depositAt: 8,
    safeNoise: 88,
    strayBack: 0,
  };
  const o: Partial<BotOpts> = {};
  if (st === 'p01') Object.assign(o, { hz: 2, callAt: 30, callHp: 0.5, harvMax: 3, depositAt: 10, retreatHp: 0.3, defend: 0, safeNoise: 999 });
  if (st === 'p02') Object.assign(o, { hz: 3, horn: 2, callAt: 60, harvMax: 1, depositAt: 5, retreatHp: 0.6, lampOre: 2, reserve: 4 });
  if (st === 'nolamp') o.lamp = 0;
  if (st === 'noharv') o.harvMax = 0;
  if (st === 'nocall') o.horn = 0;
  if (st === 'callnow') o.callAt = TUNE.hornMin;
  if (st === 'noamber') o.amber = 0;
  if (st === 'nodefend') o.defend = 0;
  const pre = botPreset ? (BOT_PRESET[botPreset]?.[st] ?? {}) : {};
  return { ...base, ...o, ...pre, ...over };
}

const passP = (s: GameState) => (i: number) => s.grid[i] === T.GRASS || s.grid[i] === T.DEN;

export class Bot {
  o: BotOpts;
  private rng: Rng;
  /** 採り機の計画: 置くマス */
  private harvG = -1;
  private oreT = -1;
  constructor(
    public st: Strat,
    seed: number,
    over: Partial<BotOpts> = {},
  ) {
    this.o = botOpts(st, over);
    this.rng = mulberry32(seed * 31 + 7);
  }

  /** goals への最短の 1 歩（着いていれば null） */
  private nav(s: GameState, goals: number[]): Action | null {
    const p = s.player;
    const pi = p.y * s.W + p.x;
    if (goals.includes(pi)) return null;
    const d = bfs(s.W, s.H, goals, passP(s));
    let best: Action | null = null;
    let bv = d[pi] < 0 ? 9999 : d[pi];
    for (const [dx, dy] of DIRS) {
      const nx = p.x + dx;
      const ny = p.y + dy;
      if (nx < 0 || ny < 0 || nx >= s.W || ny >= s.H) continue;
      const v = d[ny * s.W + nx];
      if (v >= 0 && v < bv) ((bv = v), (best = { type: 'move', dx, dy }));
    }
    return best ?? { type: 'wait' };
  }

  private fireGoals(s: GameState): number[] {
    const g: number[] = [];
    for (let y = s.fire.y - 1; y <= s.fire.y + 1; y++) for (let x = s.fire.x - 1; x <= s.fire.x + 1; x++) if (s.grid[y * s.W + x] === T.GRASS) g.push(y * s.W + x);
    return g;
  }

  private adjGrass(s: GameState, i: number): number[] {
    const out: number[] = [];
    const x = i % s.W;
    const y = (i / s.W) | 0;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= s.W || ny >= s.H) continue;
      const t = s.grid[ny * s.W + nx];
      if (t === T.GRASS || t === T.DEN) out.push(ny * s.W + nx);
    }
    return out;
  }

  private structAt(s: GameState, i: number): boolean {
    return s.lamps.some((l) => l.y * s.W + l.x === i) || s.harvs.some((h) => h.y * s.W + h.x === i);
  }

  /** 隣の怪物に向かって叩く */
  private fight(s: GameState): Action | null {
    const p = s.player;
    let best: Action | null = null;
    let bs = -1;
    for (const m of s.mons) {
      if (m.hp <= 0 || m.flee > 0) continue;
      if (Math.abs(m.x - p.x) + Math.abs(m.y - p.y) !== 1) continue;
      const sc = (m.kind === 'lurk' ? 100 : 0) + (10 - m.hp);
      if (sc > bs) ((bs = sc), (best = { type: 'move', dx: m.x - p.x, dy: m.y - p.y }));
    }
    return best;
  }

  decide(s: GameState): Action {
    if (this.st === 'random') return this.randomAct();
    const o = this.o;
    const p = s.player;
    const W = s.W;
    const pi = p.y * W + p.x;
    const w = s.swarm;
    const nearFire = Math.max(Math.abs(p.x - s.fire.x), Math.abs(p.y - s.fire.y)) <= 1;
    // 角笛（動けない間でも吹ける）
    if (o.horn && w.phase === 'calm' && w.noise >= o.callAt && p.hp >= o.callHp * p.maxHp && hornForecast(s).ok) {
      if (o.horn === 1 && s.lit[pi] > 0 && p.bag.length < o.depositAt) return { type: 'horn' };
      if (o.horn === 2 && nearFire && !p.bag.length) return { type: 'horn' };
    }
    if (p.cd > 0) return { type: 'wait' };
    const f = this.fight(s);
    if (f) return f;
    // HP が少ない: 焚き火へ
    if (p.hp <= o.retreatHp * p.maxHp) return this.nav(s, this.fireGoals(s)) ?? { type: 'wait' };
    // 群れ: 焚き火で迎える
    if ((w.phase === 'warn' || w.phase === 'fight') && o.defend) return this.nav(s, this.fireGoals(s)) ?? { type: 'wait' };
    if (w.phase === 'fight' && !o.defend) {
      // その場で戦う: 近い群れの怪物へ寄る
      const near = s.mons.filter((m) => m.swarm && m.flee <= 0 && Math.abs(m.x - p.x) + Math.abs(m.y - p.y) <= 4);
      if (near.length) {
        const g = near.flatMap((m) => this.adjGrass(s, m.y * W + m.x));
        if (g.length) return this.nav(s, g) ?? { type: 'wait' };
      }
    }
    // 静けさ: 琥珀を拾う
    if (w.phase === 'hush' && o.amber && p.bag.length < TUNE.bagCap) {
      const goals: number[] = [];
      for (let i = 0; i < s.grid.length; i++) if (s.grid[i] === T.AMBER) goals.push(...this.adjGrass(s, i));
      if (goals.length) {
        const a = this.digAdj(s, T.AMBER);
        if (a) return a;
        const n = this.nav(s, goals);
        if (n && n.type === 'move') return n;
      }
    }
    // 預ける
    const autoSoon = w.phase === 'calm' && w.noise >= o.safeNoise && (o.horn === 0 || o.callAt > w.noise);
    const wantHorn2 = o.horn === 2 && w.phase === 'calm' && w.noise >= o.callAt;
    if (p.bag.length >= o.depositAt || p.bag.length >= TUNE.bagCap || (p.bag.length && (autoSoon || wantHorn2 || (p.dark >= 70 && !o.lamp)))) {
      return this.nav(s, this.fireGoals(s)) ?? { type: 'wait' };
    }
    if (o.strayBack && w.phase === 'calm' && !s.lit[pi] && strayNear(s) >= o.strayBack) return this.nav(s, this.fireGoals(s)) ?? { type: 'wait' };
    if (wantHorn2) return this.nav(s, this.fireGoals(s)) ?? { type: 'wait' };
    // 採り機
    const hv = this.harvPlan(s);
    if (hv) return hv;
    // 掘る
    const m = this.mine(s);
    if (m) return m;
    return this.nav(s, this.fireGoals(s)) ?? { type: 'wait' };
  }

  /** 隣の kind を掘る */
  private digAdj(s: GameState, kind: number): Action | null {
    const p = s.player;
    for (const [dx, dy] of DIRS) {
      const nx = p.x + dx;
      const ny = p.y + dy;
      if (nx < 0 || ny < 0 || nx >= s.W || ny >= s.H) continue;
      if (s.grid[ny * s.W + nx] === kind) return { type: 'move', dx, dy };
    }
    return null;
  }

  private lampHere(s: GameState): boolean {
    const p = s.player;
    return s.lamps.some((l) => Math.hypot(l.x - p.x, l.y - p.y) < this.o.lampGap);
  }

  private harvPlan(s: GameState): Action | null {
    const o = this.o;
    const p = s.player;
    const W = s.W;
    const pi = p.y * W + p.x;
    if (s.harvs.length >= o.harvMax) return (this.harvG = -1), null;
    if (this.harvG >= 0 && (this.structAt(s, this.harvG) || !this.adjGrass(s, this.harvG).length || !this.hasAdjCrys(s, this.harvG))) this.harvG = -1;
    const need = TUNE.harvCost + o.reserve;
    if (this.harvG < 0) {
      if (s.stash < need + (o.lamp ? TUNE.lampCost : 0)) return null;
      // 結晶の隣の草地（他の採り機が掘っていない結晶）
      const goals: number[] = [];
      for (let i = 0; i < s.grid.length; i++) {
        if (s.grid[i] !== T.CRYS) continue;
        if (s.harvs.some((h) => h.tx === i % W && h.ty === ((i / W) | 0))) continue;
        for (const g of this.adjGrass(s, i)) if (!this.structAt(s, g) && (o.lamp || s.lit[g] > 0) && s.grid[g] === T.GRASS) goals.push(g);
      }
      if (!goals.length) return null;
      const d = bfs(W, s.H, [pi], passP(s));
      let best = -1;
      let bd = 9999;
      for (const g of goals) if (d[g] >= 0 && d[g] < bd) ((bd = d[g]), (best = g));
      if (best < 0) return null;
      this.harvG = best;
    }
    const G = this.harvG;
    const gx = G % W;
    const gy = (G / W) | 0;
    if (!s.lit[G]) {
      if (!o.lamp) return (this.harvG = -1), null;
      // 隣のマスに灯を置いてから
      const dist = Math.abs(p.x - gx) + Math.abs(p.y - gy);
      if (dist >= 1 && dist <= 2 && !this.structAt(s, pi) && s.grid[pi] === T.GRASS && s.stash >= TUNE.lampCost) return { type: 'lamp' };
      const ng = this.adjGrass(s, G).filter((i) => !this.structAt(s, i) && s.grid[i] === T.GRASS);
      if (!ng.length) return (this.harvG = -1), null;
      return this.nav(s, ng) ?? { type: 'wait' };
    }
    if (pi === G) {
      if (s.stash >= TUNE.harvCost) return { type: 'harv' };
      return null;
    }
    return this.nav(s, [G]) ?? { type: 'wait' };
  }

  private hasAdjCrys(s: GameState, i: number): boolean {
    const x = i % s.W;
    const y = (i / s.W) | 0;
    return DIRS.some(([dx, dy]) => {
      const nx = x + dx;
      const ny = y + dy;
      return nx >= 0 && ny >= 0 && nx < s.W && ny < s.H && s.grid[ny * s.W + nx] === T.CRYS;
    });
  }

  private mine(s: GameState): Action | null {
    const o = this.o;
    const p = s.player;
    const W = s.W;
    const pi = p.y * W + p.x;
    const adj = this.digAdj(s, T.ORE);
    if (adj) {
      // 鉱脈で照らす
      if (o.lamp && !s.lit[pi] && !this.lampHere(s) && !this.structAt(s, pi) && s.grid[pi] === T.GRASS && s.stash >= TUNE.lampCost + o.lampReserve) {
        let n = 0;
        for (let y = p.y - 3; y <= p.y + 3; y++)
          for (let x = p.x - 3; x <= p.x + 3; x++) if (x >= 0 && y >= 0 && x < W && y < s.H && s.grid[y * W + x] === T.ORE && Math.hypot(x - p.x, y - p.y) <= TUNE.lampR) n++;
        if (n >= o.lampOre) return { type: 'lamp' };
      }
      return adj;
    }
    if (this.oreT < 0 || s.grid[this.oreT] !== T.ORE) {
      this.oreT = -1;
      const d = bfs(W, s.H, [pi], passP(s));
      let bd = 9999;
      for (let i = 0; i < s.grid.length; i++) {
        if (s.grid[i] !== T.ORE) continue;
        for (const g of this.adjGrass(s, i)) if (d[g] >= 0 && d[g] < bd) ((bd = d[g]), (this.oreT = i));
      }
      if (this.oreT < 0) return null;
    }
    return this.nav(s, this.adjGrass(s, this.oreT));
  }

  private randomAct(): Action {
    const r = this.rng();
    if (r < 0.01) return { type: 'lamp' };
    if (r < 0.015) return { type: 'harv' };
    if (r < 0.02) return { type: 'horn' };
    const [dx, dy] = DIRS[Math.floor(this.rng() * 4)];
    return { type: 'move', dx, dy };
  }
}

export interface RunResult {
  seed: number;
  st: string;
  hz: number;
  score: number;
  stash: number;
  died: number;
  ticks: number;
  oreYen: number;
  crysYen: number;
  amberYen: number;
  amberLeft: number;
  stolen: number;
  swarms: number;
  called: number;
  calledN: number;
  autoN: number;
  kills: number;
  burned: number;
  lamps: number;
  harvs: number;
  lampsLost: number;
  harvsLost: number;
  hpLost: number;
  firstSwarm: number;
  strays: number;
  callHeat: number;
  byMin: number[];
}

export function runOne(seed: number, st: Strat, tune: Partial<Tune> = {}, bot: Partial<BotOpts> = {}, preset: string | null = null): RunResult {
  applyPreset(preset);
  botPreset = preset;
  Object.assign(TUNE, tune);
  const b = new Bot(st, seed, bot);
  const g = new Game(seed, b.o.hz);
  const s = g.peek();
  while (!g.over && s.tick < TUNE.endTick + 10) g.step(b.decide(s));
  const m = s.metrics;
  return {
    seed,
    st,
    hz: s.hazard,
    score: Math.round(m.score * 10) / 10,
    stash: s.stash,
    died: m.died,
    ticks: s.tick,
    oreYen: m.oreYen,
    crysYen: m.crysYen,
    amberYen: m.amberYen,
    amberLeft: m.amberLeft,
    stolen: m.stolen,
    swarms: m.swarms,
    called: m.called,
    calledN: m.calledN,
    autoN: m.autoN,
    kills: m.kills,
    burned: m.burned,
    lamps: m.lamps,
    harvs: m.harvs,
    lampsLost: m.lampsLost,
    harvsLost: m.harvsLost,
    hpLost: Math.round(m.hpLost * 10) / 10,
    firstSwarm: m.firstSwarm,
    strays: m.strays,
    callHeat: m.called ? Math.round(m.callHeat / m.called) : 0,
    byMin: m.byMin,
  };
}

export function summarize(rs: RunResult[]): Record<string, number> {
  const n = rs.length || 1;
  const avg = (f: (r: RunResult) => number) => Math.round((rs.reduce((a, r) => a + f(r), 0) / n) * 10) / 10;
  const sd = Math.sqrt(rs.reduce((a, r) => a + (r.score - avg((x) => x.score)) ** 2, 0) / Math.max(1, n - 1));
  return {
    n: rs.length,
    score: avg((r) => r.score),
    se: Math.round((sd / Math.sqrt(n)) * 10) / 10,
    died: avg((r) => r.died),
    stash: avg((r) => r.stash),
    oreYen: avg((r) => r.oreYen),
    crysYen: avg((r) => r.crysYen),
    amberYen: avg((r) => r.amberYen),
    amberLeft: avg((r) => r.amberLeft),
    stolen: avg((r) => r.stolen),
    swarms: avg((r) => r.swarms),
    called: avg((r) => r.called),
    calledN: avg((r) => r.calledN),
    autoN: avg((r) => r.autoN),
    kills: avg((r) => r.kills),
    burned: avg((r) => r.burned),
    lamps: avg((r) => r.lamps),
    harvs: avg((r) => r.harvs),
    lampsLost: avg((r) => r.lampsLost),
    harvsLost: avg((r) => r.harvsLost),
    hpLost: avg((r) => r.hpLost),
    firstSwarm: avg((r) => (r.firstSwarm < 0 ? 9999 : r.firstSwarm)),
    strays: avg((r) => r.strays),
    callHeat: avg((r) => r.callHeat),
    within5min: avg((r) => (r.firstSwarm >= 0 && r.firstSwarm <= 3000 ? 1 : 0)),
  };
}

function parseKV(v: string | undefined): Record<string, number> {
  const o: Record<string, number> = {};
  for (const kv of (v ?? '').split(',').filter(Boolean)) {
    const [k, x] = kv.split('=');
    o[k] = Number(x);
  }
  return o;
}

function main(argv: string[]): void {
  const arg = (k: string) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const [a, b] = (arg('--seeds') ?? '1-40').split('-').map(Number);
  const sts = (arg('--strategies') ?? 'hint,p01,p02,nolamp,noharv,nocall,callnow,noamber,nodefend,random').split(',') as Strat[];
  const tune = parseKV(arg('--tune')) as Partial<Tune>;
  const bot = parseKV(arg('--bot')) as Partial<BotOpts>;
  const out: Record<string, unknown> = {};
  for (const st of sts) {
    const rs: RunResult[] = [];
    for (let sd = a; sd <= (b ?? a); sd++) rs.push(runOne(sd, st, tune, bot, arg('--preset') ?? null));
    const byMin = Array.from({ length: 8 }, (_, k) => Math.round(rs.reduce((acc, r) => acc + (r.byMin[k] ?? r.stash), 0) / rs.length));
    out[st] = { ...summarize(rs), byMin };
  }
  console.log(JSON.stringify(out, null, 1));
}

if (typeof process !== 'undefined' && process?.argv && /simulate/.test(process.argv[1] ?? '')) main(process.argv.slice(2));

export { bagValue };
