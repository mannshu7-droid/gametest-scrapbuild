/**
 * ヘッドレスのボットと集計。
 * `npm run simulate -- --seeds 81-240 --strategies hint,p01 [--tune k=v,...] [--bot k=v,...] [--vs k=v,...] [--preset v01|v02]`（結果は標準出力の JSON。--preset v01・v02 で v0.1.0・v0.2.0 の数を完全に再現）
 * --vs: 同じシード・同じボットで、tune を変えた環境（例 flat=1）と対にした差を出す。
 * ブラウザでも同じ Bot を使う（esbuild で __BOTLIB__ にまとめる）。CLI 部分は process がある時だけ動く。
 */
import { Game, TUNE, applyPreset, type Tune } from '../src/core/game';
import type { Action, Cache, Enemy, GameState } from '../src/core/types';

export const STRATEGIES = [
  'hint', // おすすめ: 札を読む（静けさの残りで拾えるだけ拾う・ピーク間近は前へ出ない）・要る物だけ拾う
  'p01', // 効率: 後ろの敵は振り切って前へ・拾うのは足りない時だけ・キットはぎりぎり
  'p02', // 慎重: 静けさに全部拾う・キットは早め・ピーク間近は待つ
  'advance', // 進む一択: 物置を探さない（安全部屋の補給だけ）
  'pickall', // 拾う一択: 静けさの残りに関係なく、見えた物置は全部探す
  'noread', // 札を見ない: 敵が見えない時に探す（build の中でも）、ピーク間近を読まない
  'hold', // hint にピーク間近（強度が 8 割）は前へ出ず待つを足す
  'nobomb', // 鳴り玉を使わない
  'random',
] as const;
export type Strat = (typeof STRATEGIES)[number];

export interface BotOpts {
  /** 札（指揮者の段・強度・静けさの残り）を読む */
  read: number;
  /** 拾い方 0=拾わない 1=要る物だけ 2=全部 */
  pick: number;
  /** キットを使う HP */
  healAt: number;
  /** 静けさの間ならこの HP でもキットを使う */
  healCalm: number;
  /** 鳴り玉を投げる群れの数（0 で使わない） */
  bombAt: number;
  /** ピーク間近（強度がピークのこの割合以上）は前へ出ず待つ（0 で待たない） */
  holdAt: number;
  /** 弾（弾倉＋予備）がこれ未満なら弾の物置が要る */
  ammoNeed: number;
  /** 後ろの敵がこのマス以上離れていれば振り切って前へ（0 で振り切らない） */
  outrun: number;
  /** 物置を見る先（マス） */
  look: number;
  /** 群れまでの余裕（tick）。build で探すのは群れが来る前に探し切れる時だけ（札を読む型） */
  mobMargin: number;
  /** 見落とし（1tick 何もしない割合、人の遅れ） */
  miss: number;
  /** 札の「最後の大きな群れ」の予告を読んで備える（弾込め・手当て・鳴り玉を取っておく） */
  prep: number;
  /** 静けさの間、拾い終わったら前へ歩く（1）／静けさが終わるまで待つ（0） */
  relaxWalk: number;
}

const BASE: BotOpts = { read: 1, pick: 1, healAt: 45, healCalm: 62, bombAt: 6, holdAt: 0, ammoNeed: 110, mobMargin: 0, outrun: 0, look: 14, miss: 0.08, prep: 1, relaxWalk: 1 };
const DEF: Record<Strat, Partial<BotOpts>> = {
  hint: {},
  p01: { healAt: 30, healCalm: 40, ammoNeed: 60, outrun: 4, bombAt: 5, holdAt: 0 },
  p02: { pick: 2, healAt: 60, healCalm: 75, bombAt: 7, holdAt: 0 },
  advance: { pick: 0 },
  pickall: { pick: 2 },
  noread: { read: 0, holdAt: 0, prep: 0 },
  hold: { holdAt: 0.8 },
  nobomb: { bombAt: 0 },
  random: {},
};

function brng(seed: number) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

export class Bot {
  readonly strat: Strat;
  o: BotOpts;
  private r: () => number;
  private tune: Tune;
  constructor(strat: Strat, seed = 1, over: Partial<BotOpts> = {}, tune: Partial<Tune> = {}) {
    this.strat = strat;
    this.o = { ...BASE, ...(DEF[strat] ?? {}), ...over };
    this.r = brng(seed + 99);
    this.tune = { ...TUNE, ...tune };
  }

  decide(s: GameState): Action {
    const p = s.player;
    const d = s.director;
    const o = this.o;
    const T = this.tune;
    if (s.over || d.phase === 'safe') return { type: 'wait' };
    if (this.strat === 'random') return this.random();
    const awake = s.enemies.filter((e) => e.state !== 'idle');
    const near = (r: number) => awake.filter((e) => dist(e, p) <= r);
    const threats = near(10);
    // 前にいる眠った敵（道をふさぐ）
    const idleAhead = s.enemies.filter((e) => e.state === 'idle' && e.x > p.x && e.x - p.x <= 7.5);
    const close = near(2.6);

    // 手当ての途中は、敵が寄るまで続ける
    if (p.healT > 0 && close.length === 0) return { type: 'wait' };
    if (threats.length && this.r() < o.miss) return { type: 'wait' };

    // 札の「最後の大きな群れ」を読む: 予告の間に弾込め・手当て、鳴り玉はそれまで取っておく
    const crescSoon = o.read > 0 && o.prep > 0 && !s.flat && T.crescAt > 0 && d.phase === 'build' && (d.crescIn > 0 || d.intensity >= T.peakAt * T.crescAt * 0.7);
    if (o.read > 0 && o.prep > 0 && d.crescIn > 0 && threats.length === 0) {
      if (p.kits > 0 && p.hp <= 75 && p.healT === 0) return { type: 'heal' };
      if (p.reload === 0 && p.mag < p.magMax && p.reserve > 0) return { type: 'reload' };
    }

    // キット
    const calm = threats.length === 0;
    if (p.kits > 0 && near(5).length === 0 && (p.hp <= o.healAt || (calm && p.hp <= o.healCalm))) return { type: 'heal' };

    // 鳴り玉: 片側に群れが固まった時（最後の大きな群れが近い時は、それまで取っておく）
    if (o.bombAt > 0 && p.bombs > 0 && s.bombsLive.length === 0) {
      const need = crescSoon && p.bombs <= 1 ? o.bombAt + 5 : o.bombAt;
      for (const f of [1, -1]) {
        const side = awake.filter((e) => (e.x - p.x) * f > 2 && (e.x - p.x) * f < 9);
        if (side.length >= need) return { type: 'throw', face: f };
      }
    }

    if (threats.length) {
      // 振り切る（p01）: 敵が全部後ろで離れているなら前へ
      if (o.outrun > 0 && threats.every((e) => e.x < p.x - o.outrun) && idleAhead.length === 0) return this.advance(s);
      const tgt = threats.reduce((a, b) => (dist(a, p) <= dist(b, p) ? a : b));
      const f = Math.sign(tgt.x - p.x) || p.face;
      if (close.length >= 2 && (p.shoveCd === 0 && (T.shoveMax <= 0 || p.fatigue < T.shoveMax))) return { type: 'shove', face: Math.sign(close[0].x - p.x) || p.face };
      if (p.mag === 0 && p.reserve === 0) {
        if (close.length && (p.shoveCd === 0 && (T.shoveMax <= 0 || p.fatigue < T.shoveMax))) return { type: 'shove', face: f };
        return { type: 'move', dx: f > 0 ? -1 : 1, dy: 0 };
      }
      if (p.reload > 0) {
        if (close.length && (p.shoveCd === 0 && (T.shoveMax <= 0 || p.fatigue < T.shoveMax))) return { type: 'shove', face: f };
        // 弾込めの間は下がる
        if (dist(tgt, p) < 2) return { type: 'move', dx: -f, dy: 0 };
        return { type: 'wait' };
      }
      return this.aim(s, tgt, f);
    }
    if (idleAhead.length && p.reload === 0 && (p.mag > 0 || p.reserve > 0)) {
      const tgt = idleAhead.reduce((a, b) => (a.x <= b.x ? a : b));
      if (tgt.x - p.x <= T.range - 1) return this.aim(s, tgt, 1);
    }

    // 弾込め
    if (p.reload === 0 && p.mag < p.magMax * 0.5 && p.reserve > 0) return { type: 'reload' };

    // 物置
    const c = this.chooseCache(s);
    if (c) {
      const dy = c.y === 0 ? 1 : 5;
      const atDoor = Math.abs(c.x - p.x) <= 1.0 && Math.abs(dy - p.y) <= 0.5;
      if (atDoor) return { type: 'search' };
      return { type: 'move', dx: Math.abs(c.x - p.x) > 0.3 ? Math.sign(c.x - p.x) : 0, dy: Math.abs(dy - p.y) > 0.2 ? Math.sign(dy - p.y) : 0 };
    }

    if (!o.relaxWalk && d.phase === 'relax') return { type: 'wait' };
    // 赤い線の手前で備える（札を読む型）: 弾倉を満たし、傷を手当てしてから越える
    if (o.read > 0 && o.prep > 0 && d.crescIn > 0 && d.crescX > 0 && p.x >= d.crescX - 1.5) {
      if (p.kits > 0 && p.hp <= 70) return { type: 'heal' };
      if (p.reload === 0 && p.mag < p.magMax && p.reserve > 0) return { type: 'reload' };
      if (p.reload > 0 || p.healT > 0) return { type: 'wait' };
    }
    // ピーク間近は待つ（出すのが止まるのを待ってから進む）
    if (o.read && o.holdAt > 0 && d.phase === 'build' && d.intensity >= o.holdAt * T.peakAt) return { type: 'wait' };
    return this.advance(s);
  }

  private aim(s: GameState, tgt: Enemy, f: number): Action {
    const p = s.player;
    const T = this.tune;
    const dx = Math.abs(tgt.x - p.x);
    if (Math.abs(tgt.y - p.y) <= T.coneBase + T.coneK * dx - 0.1 && dx <= T.range) return { type: 'fire', face: f };
    if (dx < 0.6 && (p.shoveCd === 0 && (T.shoveMax <= 0 || p.fatigue < T.shoveMax))) return { type: 'shove', face: f };
    return { type: 'move', dx: 0, dy: Math.sign(tgt.y - p.y) };
  }

  private advance(s: GameState): Action {
    const p = s.player;
    return { type: 'move', dx: 1, dy: Math.abs(p.y - 3) > 0.3 ? Math.sign(3 - p.y) : 0 };
  }

  private wants(s: GameState, c: Cache): boolean {
    const p = s.player;
    const o = this.o;
    if (o.pick >= 2) return true;
    if (c.kind === 'ammo') return p.reserve + p.mag < o.ammoNeed;
    if (c.kind === 'med') return p.kits === 0 || (p.kits < 2 && p.hp < 70);
    return p.bombs < 2;
  }

  private chooseCache(s: GameState): Cache | null {
    const p = s.player;
    const d = s.director;
    const o = this.o;
    const T = this.tune;
    if (o.pick === 0) return null;
    let best: Cache | null = null;
    let bc = 1e9;
    for (const c of s.caches) {
      if (c.taken || c.x < p.x - 2 || c.x > p.x + o.look) continue;
      if (!this.wants(s, c)) continue;
      const doorY = c.y === 0 ? 1 : 5;
      // 寄り道の手間（上下の往復と探す時間。前へ歩く分は寄り道しなくても歩く）
      const cost = (2 * Math.abs(doorY - 3)) / T.pSpeed + (T.searchTicks - c.prog);
      const walk = Math.max(0, c.x - p.x) / T.pSpeed;
      if (o.read) {
        if (d.phase === 'relax') {
          // 静けさの残りで探し切れるか（前へ歩く分は 2 倍で減る）。拾う一択は残りを見ない
          if (o.pick === 1 && d.relaxLeft < cost * 1.2 + walk * T.relaxBurnMove) continue;
        } else if (d.phase === 'build') {
          // 札の「群れまで n 秒」と強度を読む: 群れが来る前に探し切れる時だけ
          if (d.mobIn < cost + walk + o.mobMargin) continue;
          if (!s.flat && T.crescAt <= 0 && d.intensity >= T.peakAt * 0.85) continue;
          // 最後の大きな群れの予告の間は探さない（探す途中で来ると進み具合が消える）
          if (!s.flat && d.crescIn > 0 && d.crescIn < cost + walk + o.mobMargin) continue;
        }
      }
      if (cost + walk < bc) {
        bc = cost + walk;
        best = c;
      }
    }
    return best;
  }

  private random(): Action {
    const r = this.r();
    if (r < 0.45) return { type: 'move', dx: this.r() < 0.7 ? 1 : -1, dy: Math.floor(this.r() * 3) - 1 };
    if (r < 0.8) return { type: 'fire', face: this.r() < 0.5 ? 1 : -1 };
    if (r < 0.88) return { type: 'shove' };
    if (r < 0.9) return { type: 'throw' };
    if (r < 0.95) return { type: 'search' };
    if (r < 0.97) return { type: 'heal' };
    return { type: 'wait' };
  }
}

export interface RunResult {
  seed: number;
  strat: string;
  score: number;
  won: boolean;
  died: boolean;
  progress: number;
  ticks: number;
  kills: number;
  dmg: number;
  peaks: number;
  survived: number;
  firstPeak: number;
  relaxTicks: number;
  relaxAdvance: number;
  relaxSearch: number;
  buildSearch: number;
  caches: number;
  wasted: number;
  kitsUsed: number;
  healed: number;
  dry: number;
  mobs: number;
  spawnPerMin: number;
  campMobs: number;
  bombKills: number;
  /** 10 秒ごとの傷のばらつき（標準偏差／平均） */
  cv: number;
  /** 一番傷の多い 30 秒の割合 */
  top30: number;
  quiet: number;
  hpEnd: number;
  /** v0.2.0 の指標 */
  extra: { peakDmgShare: number; preRelaxShare: number; crescs: number; ambush: number; lost: number; drop: number; peakTime: number; tail: number; mobClosed: number };
}

export function runOne(seed: number, strat: Strat, tune: Partial<Tune> = {}, bot: Partial<BotOpts> = {}): RunResult {
  const g = new Game(seed, tune);
  const b = new Bot(strat, seed, bot, tune);
  while (!g.over) g.step(b.decide(g.peek()));
  const s = g.peek();
  const m = s.metrics;
  const w = m.dmgWindows;
  const mean = w.length ? w.reduce((a, c) => a + c, 0) / w.length : 0;
  const sd = w.length ? Math.sqrt(w.reduce((a, c) => a + (c - mean) ** 2, 0) / w.length) : 0;
  let top = 0;
  for (let i = 0; i + 3 <= w.length; i++) top = Math.max(top, w[i] + w[i + 1] + w[i + 2]);
  const tot = w.reduce((a, c) => a + c, 0);
  return {
    seed,
    strat,
    score: m.score,
    won: m.won,
    died: m.died,
    progress: m.progress,
    ticks: m.ticks,
    kills: m.kills,
    dmg: m.dmgTaken,
    peaks: m.peaks,
    survived: m.survived,
    firstPeak: m.firstPeak,
    relaxTicks: m.relaxTicks,
    relaxAdvance: m.relaxAdvance,
    relaxSearch: m.relaxSearch,
    buildSearch: m.buildSearch,
    caches: m.cachesTaken,
    wasted: m.wasted,
    kitsUsed: m.kitsUsed,
    healed: m.healedHp,
    dry: m.dryTicks,
    mobs: m.mobs,
    spawnPerMin: m.spawned / Math.max(1, m.ticks / 600),
    campMobs: m.campMobs,
    bombKills: m.bombKills,
    cv: mean > 0 ? sd / mean : 0,
    top30: tot > 0 ? top / tot : 0,
    quiet: m.quietSpans,
    hpEnd: s.player.hp,
    extra: {
      peakDmgShare: m.dmgTaken > 0 ? m.peakDmg / m.dmgTaken : 0,
      preRelaxShare: m.dmgTaken > 0 ? m.preRelaxDmg / m.dmgTaken : 0,
      crescs: m.crescs,
      ambush: m.ambushes,
      lost: m.searchLost,
      drop: m.dropAmmo,
      peakTime: m.peakTicks / Math.max(1, m.ticks),
      tail: m.tailSpawned,
      mobClosed: m.mobClosed,
    },
  };
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const se = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = avg(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1) / xs.length);
};
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function summarize(rs: RunResult[]) {
  const f = (k: keyof RunResult) => avg(rs.map((r) => Number(r[k])));
  const fp = rs.map((r) => r.firstPeak).filter((v) => v >= 0);
  return {
    n: rs.length,
    score: r2(f('score')),
    scoreSe: r2(se(rs.map((r) => r.score))),
    won: r3(avg(rs.map((r) => (r.won ? 1 : 0)))),
    died: r3(avg(rs.map((r) => (r.died ? 1 : 0)))),
    progress: r2(f('progress')),
    mins: r2(f('ticks') / 600),
    kills: r2(f('kills')),
    dmg: r2(f('dmg')),
    peaks: r2(f('peaks')),
    survived: r2(f('survived')),
    firstPeakSec: fp.length ? Math.round(avg(fp) / 10) : -1,
    peakIn5min: r3(avg(rs.map((r) => (r.firstPeak >= 0 && r.firstPeak <= 3000 ? 1 : 0)))),
    relaxSec: r2(f('relaxTicks') / 10),
    relaxAdvance: r2(f('relaxAdvance')),
    relaxSearch: r2(f('relaxSearch')),
    buildSearch: r2(f('buildSearch')),
    caches: r2(f('caches')),
    wasted: r2(f('wasted')),
    kitsUsed: r2(f('kitsUsed')),
    healPerKit: r2(f('healed') / Math.max(0.01, f('kitsUsed'))),
    drySec: r2(f('dry') / 10),
    mobs: r2(f('mobs')),
    spawnPerMin: r2(f('spawnPerMin')),
    campMobs: r2(f('campMobs')),
    bombKills: r2(f('bombKills')),
    cv: r2(f('cv')),
    top30: r3(f('top30')),
    quiet: r2(f('quiet')),
    hpEnd: r2(f('hpEnd')),
    peakDmgShare: r3(avg(rs.map((r) => r.extra.peakDmgShare))),
    preRelaxShare: r3(avg(rs.map((r) => r.extra.preRelaxShare))),
    crescs: r2(avg(rs.map((r) => r.extra.crescs))),
    ambush: r2(avg(rs.map((r) => r.extra.ambush))),
    searchLost: r2(avg(rs.map((r) => r.extra.lost))),
    tail: r2(avg(rs.map((r) => r.extra.tail))),
    mobClosed: r2(avg(rs.map((r) => r.extra.mobClosed))),
  };
}

export function pairDiff(a: RunResult[], b: RunResult[]) {
  const ds = a.map((r, i) => r.score - b[i].score);
  return { diff: r2(avg(ds)), se: r2(se(ds)), win: ds.filter((d) => d > 0.001).length, lose: ds.filter((d) => d < -0.001).length, wonDiff: r3(avg(a.map((r, i) => (r.won ? 1 : 0) - (b[i].won ? 1 : 0)))) };
}

function parseKV(s: string | undefined): Record<string, number> {
  const o: Record<string, number> = {};
  for (const kv of (s ?? '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    o[k] = Number(v);
  }
  return o;
}

function main(argv: string[]) {
  const arg = (k: string, d?: string) => {
    const i = argv.indexOf('--' + k);
    return i >= 0 ? argv[i + 1] : d;
  };
  applyPreset(arg('preset'));
  const [a, b] = (arg('seeds', '1-40') as string).split('-').map(Number);
  const seeds: number[] = [];
  for (let i = a; i <= (b ?? a); i++) seeds.push(i);
  const strats = (arg('strategies', 'hint,p01,p02,advance,pickall,noread,hold,nobomb,random') as string).split(',') as Strat[];
  const tune = parseKV(arg('tune')) as Partial<Tune>;
  const bot = parseKV(arg('bot')) as Partial<BotOpts>;
  const vs = arg('vs');
  const out: Record<string, unknown> = { seeds: `${a}-${b ?? a}`, tune, bot };
  const res: Record<string, RunResult[]> = {};
  for (const st of strats) res[st] = seeds.map((sd) => runOne(sd, st, tune, bot));
  out.results = Object.fromEntries(strats.map((st) => [st, summarize(res[st])]));
  const base = strats[0];
  out.pairs = Object.fromEntries(strats.slice(1).map((st) => [`${base}-${st}`, pairDiff(res[base], res[st])]));
  if (vs) {
    const t2 = { ...tune, ...parseKV(vs) } as Partial<Tune>;
    const r2s: Record<string, unknown> = {};
    for (const st of strats) {
      const alt = seeds.map((sd) => runOne(sd, st, t2, bot));
      r2s[st] = { alt: summarize(alt), diff: pairDiff(res[st], alt) };
    }
    out.vs = { tune: t2, byStrat: r2s };
  }
  const json = JSON.stringify(out, null, 1);
  console.log(json);
}

declare const process: { argv: string[] } | undefined;
if (typeof process !== 'undefined' && process?.argv && /simulate/.test(process.argv[1] ?? '')) main(process.argv.slice(2));
