/**
 * ヘッドレスのボットと集計。
 * `npm run simulate -- --seeds 81-240 --strategies hint,p01 [--tune k=v,...] [--bot k=v,...] [--vs k=v,...]`（結果は標準出力の JSON）
 * --vs: 同じシード・同じボットで、tune を変えた環境（例 noItems=1）と対にした差を出す。
 * ブラウザでも同じ Bot を使う（esbuild で __BOTLIB__ にまとめる）。CLI 部分は process がある時だけ動く。
 */
import { datan2, dcos, dhypot, dsin } from '../src/core/dmath';
import { Game, KIND, TUNE, applyPreset, type Tune } from '../src/core/game';
import type { Action, Chest, GameState } from '../src/core/types';

export const STRATEGIES = [
  'hint', // おすすめ: 1 つの島で箱 12 個を開けたら環を起動（残りの高い箱は捨てる）
  'p01', // 野望型: 全部の箱（16）を開け切ってから起動、転がるのは遅め、敵の近くで撃ち続ける
  'p02', // 慎重型: 箱 8 個で起動、早めに転がる、敵から広く離れる
  'rush', // すぐ起動（箱を開けない）
  'early', // 箱 6 個で起動
  'clock', // 時計を読む: 面の始めの係数から +1.5 で起動（箱の数を見ない）
  'farm', // 全部開けた後も 60 秒稼いでから起動
  'nodash', // hint から転がらない
  'random',
] as const;
export type Strat = (typeof STRATEGIES)[number];

export interface BotOpts {
  /** 起動する前に開ける箱の数（99 で全部） */
  want: number;
  /** 面の始めの係数からこれだけ上がったら起動（99 で見ない） */
  goRise: number;
  /** 面に入ってからこの秒で起動（9999 で見ない） */
  maxWait: number;
  /** 全部の箱を開けた後に待つ秒 */
  farm: number;
  /** 危なさを見る半径（マス） */
  kiteR: number;
  /** 転がる危なさ（0 で転がらない） */
  dashAt: number;
  /** 見落とし（1tick 前と同じ手のまま、人の遅れ） */
  miss: number;
  /** 行き先の重み */
  wGoal: number;
  /** 時計を読む: 次の段まで tierBeat 秒以内で、箱を want−tierSlack 個以上開けていたら起動（0 で見ない） */
  tierBeat: number;
  tierSlack: number;
}

const BASE: BotOpts = { want: 12, goRise: 99, maxWait: 9999, farm: 0, kiteR: 2.6, dashAt: 2.5, miss: 0.08, wGoal: 1, tierBeat: 0, tierSlack: 4 };
const DEF: Record<Strat, Partial<BotOpts>> = {
  hint: {},
  p01: { want: 99, dashAt: 4, kiteR: 2.2 },
  p02: { want: 8, dashAt: 1.6, kiteR: 3.2 },
  rush: { want: 0 },
  early: { want: 6 },
  clock: { want: 99, goRise: 1.5 },
  farm: { want: 99, farm: 60 },
  nodash: { dashAt: 0 },
  random: {},
};

export function botOpts(st: Strat, over: Partial<BotOpts> = {}): BotOpts {
  return { ...BASE, ...DEF[st], ...over };
}

function brng(seed: number) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DIRS: [number, number][] = [[0, 0]];
for (let i = 0; i < 16; i++) DIRS.push([dcos((i / 16) * Math.PI * 2), dsin((i / 16) * Math.PI * 2)]);

function freeR(s: GameState, x: number, y: number, r = 0.32): boolean {
  return !solidT(s, x - r, y - r) && !solidT(s, x + r, y - r) && !solidT(s, x - r, y + r) && !solidT(s, x + r, y + r) && !solidT(s, x, y);
}

function solidT(s: GameState, x: number, y: number): boolean {
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= s.W || ty >= s.H) return true;
  const t = s.tiles[ty * s.W + tx];
  return t === 0 || t === 2 || t === 3;
}

export class Bot {
  readonly strat: Strat;
  o: BotOpts;
  private r: () => number;
  private last: Action = { type: 'wait' };
  private nav = new Map<number, Int16Array>();
  private navStage = -1;
  private stageStart = 0;
  private allOpenAt = -1;

  constructor(strat: Strat, seed: number, over: Partial<BotOpts> = {}) {
    this.strat = strat;
    this.o = botOpts(strat, over);
    this.r = brng(seed + 977);
  }

  /** mobile-html.mjs が呼ぶ名前 */
  decide(s: GameState): Action {
    return this.act(s);
  }

  private field(s: GameState, gx: number, gy: number): Int16Array {
    if (this.navStage !== s.stage) {
      this.nav.clear();
      this.navStage = s.stage;
      this.stageStart = s.tick;
      this.allOpenAt = -1;
    }
    const gi = Math.floor(gy) * s.W + Math.floor(gx);
    let f = this.nav.get(gi);
    if (f) return f;
    const { W, H } = s;
    f = new Int16Array(W * H).fill(-1);
    const q = new Int32Array(W * H);
    let h = 0;
    let t = 0;
    f[gi] = 0;
    q[t++] = gi;
    while (h < t) {
      const i = q[h++];
      const x = i % W;
      const y = (i - x) / W;
      const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1];
      for (const j of nb) {
        if (j < 0 || f[j] >= 0) continue;
        const tt = s.tiles[j];
        if (tt === 0 || tt === 2 || tt === 3) continue;
        f[j] = f[i] + 1;
        q[t++] = j;
      }
    }
    this.nav.set(gi, f);
    return f;
  }

  private navDist(s: GameState, f: Int16Array, x: number, y: number, gx: number, gy: number): number {
    const v = f[Math.floor(y) * s.W + Math.floor(x)];
    if (v < 0) return 999;
    if (v <= 1) return dhypot(x - gx, y - gy);
    return v;
  }

  private danger(s: GameState, x: number, y: number): number {
    let d = 0;
    const R = this.o.kiteR;
    for (const e of s.enemies) {
      if (e.spawnT > 4) continue;
      const k = KIND[e.kind];
      const ex = e.x - x;
      const ey = e.y - y;
      if (Math.abs(ex) > 5 || Math.abs(ey) > 5) {
        if (e.kind !== 'boss') continue;
      }
      const dist = dhypot(ex, ey);
      const rr = R + k.r + (e.kind === 'brute' ? 0.6 : e.kind === 'boss' ? 1.2 : 0);
      const w = e.kind === 'mite' ? 1 : e.kind === 'spitter' ? 0.6 : e.kind === 'brute' ? 2.2 : 3;
      if (dist < rr) d += w * (rr - dist) * (rr - dist);
      if (e.kind === 'boss' && e.wind > 0 && dhypot(e.tx - x, e.ty - y) < 2.7) d += 40;
      if (e.kind === 'brute' && e.wind > 0 && dist < k.r + 1.1) d += 15;
    }
    for (const sp of s.spits) {
      for (let k = 1; k <= 5; k++) {
        if (dhypot(sp.x + sp.dx * k - x, sp.y + sp.dy * k - y) < 0.7) {
          d += 12;
          break;
        }
      }
    }
    return d;
  }

  act(s: GameState): Action {
    if (s.over || s.pause > 0) return { type: 'wait' };
    const o = this.o;
    if (this.r() < o.miss) return this.last;
    if (this.strat === 'random') {
      const a: Action = { type: 'play', mx: Math.round(this.r() * 2 - 1), my: Math.round(this.r() * 2 - 1), aim: this.r() * Math.PI * 2, dash: this.r() < 0.02, use: this.r() < 0.1 };
      this.last = a;
      return a;
    }
    const p = s.player;
    const t = s.tele;
    this.field(s, t.x, t.y); // 面の切り替えを拾う
    const unopened = s.chests.filter((c) => !c.opened);
    const opened = s.chests.length - unopened.length;
    if (!unopened.length && this.allOpenAt < 0) this.allOpenAt = s.tick;
    const waitSec = (s.tick - this.stageStart) / 10;
    let goal: { x: number; y: number } | null = null;
    let use = false;
    let ring = false;
    if (t.state === 'charging') {
      ring = true;
      const boss = s.enemies.find((e) => e.id === t.bossId);
      if (t.charge >= 1 && boss) goal = { x: boss.x, y: boss.y };
    } else if (t.state === 'idle') {
      const farmed = this.allOpenAt >= 0 && (s.tick - this.allOpenAt) / 10 >= o.farm;
      // 歩いて環に着くまでの秒（ざっと）を足して、段が上がる前に間に合うか
      const walk = dhypot(t.x - p.x, t.y - p.y) / 3.5;
      // 時計を読む: 段が上がる直前に、次の段の間に開けられる箱を見積もり、それで窓（want+tierSlack）を越えるなら今行く
      let beat = false;
      if (o.tierBeat > 0 && (s.est.tierCharge > 0 || s.est.mulNext > s.est.mulNow || s.est.tierCost > 0) && s.est.nextTierSec >= 0 && s.est.nextTierSec <= o.tierBeat + walk && opened >= o.want - o.tierSlack) {
        const perTier = 60 / Math.max(1e-6, TUNE.perMin * Math.pow(TUNE.stageMul, s.stage) * Math.pow(0.85, p.items.sand));
        const spb = waitSec / Math.max(1, opened);
        beat = opened + perTier / spb > o.want + o.tierSlack;
      }
      // 窓: want±tierSlack の中で、段が上がる直前で止める（段まで遠いなら want を越えて開ける）
      const target = o.tierBeat > 0 ? o.want + o.tierSlack : o.want;
      const go = opened >= target || beat || s.coef - s.stageCoef >= o.goRise || waitSec >= o.maxWait || (!unopened.length && farmed);
      if (go) {
        goal = t;
        if (dhypot(t.x - p.x, t.y - p.y) < 1.6) use = true;
      } else if (unopened.length) {
        // 一番近い箱（買えるなら近い順、買えないなら一番安い＝小箱の近い物へ向かいながら稼ぐ）
        let best: Chest | null = null;
        let bd = 1e9;
        for (const c of unopened) {
          const price = c.big ? s.est.bigPrice : s.est.chestPrice;
          const f = this.field(s, c.x, c.y);
          const d = this.navDist(s, f, p.x, p.y, c.x, c.y) + (p.gold >= price ? 0 : 40) + (c.big ? 6 : 0);
          if (d < bd) {
            bd = d;
            best = c;
          }
        }
        if (best) {
          goal = best;
          const price = best.big ? s.est.bigPrice : s.est.chestPrice;
          if (dhypot(best.x - p.x, best.y - p.y) < 1.4 && p.gold >= price) use = true;
        }
      } else goal = null; // 稼ぐ（その場で戦う）
    }
    // 歩く向き: 16 方向＋止まるのうち、行き先に近く危なくない物
    const spd = 0.42 * (1 + 0.12 * p.items.boots);
    const L = spd * 3;
    const f = goal ? this.field(s, goal.x, goal.y) : null;
    const base = f && goal ? this.navDist(s, f, p.x, p.y, goal.x, goal.y) : 0;
    let bestA = 0;
    let bestS = -1e9;
    const dNow = this.danger(s, p.x, p.y);
    for (let i = 0; i < DIRS.length; i++) {
      const [dx, dy] = DIRS[i];
      const x = p.x + dx * L;
      const y = p.y + dy * L;
      if (i && (!freeR(s, x, y) || !freeR(s, p.x + dx * spd, p.y + dy * spd))) continue;
      let sc = -this.danger(s, x, y) * 3;
      if (f && goal) sc -= (this.navDist(s, f, x, y, goal.x, goal.y) - base) * o.wGoal * 2;
      if (ring) {
        const dt = dhypot(x - t.x, y - t.y);
        const lim = (TUNE.teleR ?? 6) - 1.2;
        if (dt > lim) sc -= (dt - lim) * 8;
      }
      // 海辺・壁際は逃げ場が無い
      let walls = 0;
      for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (solidT(s, x + ax * 0.9, y + ay * 0.9)) walls++;
      sc -= walls * 0.6;
      if (sc > bestS) {
        bestS = sc;
        bestA = i;
      }
    }
    const [mx, my] = DIRS[bestA];
    // 狙い: 一番近い敵（少し先を読む）
    let aim: number | null = null;
    let td = 9.5;
    let tgt = null;
    for (const e of s.enemies) {
      if (e.spawnT > 0) continue;
      const d = dhypot(e.x - p.x, e.y - p.y) + (e.kind === 'boss' ? 2.5 : e.kind === 'spitter' ? -0.5 : 0);
      if (d < td) {
        td = d;
        tgt = e;
      }
    }
    if (tgt) {
      // 少し先を読む: 敵は自分へ向かって来る（弾は 1 tick に 2.1 マス）
      const d = dhypot(tgt.x - p.x, tgt.y - p.y) || 1;
      const lead = (d / 2.1) * KIND[tgt.kind].spd * (tgt.wind > 0 ? 0 : 1);
      const tx = tgt.x + ((p.x - tgt.x) / d) * lead;
      const ty = tgt.y + ((p.y - tgt.y) / d) * lead;
      aim = datan2(ty - p.y, tx - p.x);
    }
    const dash = o.dashAt > 0 && p.dashCd === 0 && dNow >= o.dashAt && bestA !== 0;
    const a: Action = { type: 'play', mx, my, aim, dash, use };
    this.last = a;
    return a;
  }
}

// ───────────── 集計 ─────────────

export interface RunResult {
  seed: number;
  score: number;
  won: boolean;
  died: boolean;
  stages: number;
  kills: number;
  timeSec: number;
  chests: number;
  extra: Record<string, number>;
  teleCoef: number[];
  teleSec: number[];
  stageChests: number[];
}

export function runOne(seed: number, st: Strat, tune: Partial<Tune> = {}, bot: Partial<BotOpts> = {}, preset?: string): RunResult {
  applyPreset(preset);
  Object.assign(TUNE, tune);
  const g = new Game(seed);
  const b = new Bot(st, seed, bot);
  let guard = 0;
  while (!g.over && guard++ < TUNE.maxSec * 10 + 5000) g.step(b.act(g.peek()));
  const m = g.peek().metrics;
  const tot = m.dmgBy.gun + m.dmgBy.blast + m.dmgBy.bolt + m.dmgBy.ring || 1;
  return {
    seed,
    score: m.score,
    won: m.won,
    died: m.died,
    stages: m.stagesCleared,
    kills: m.kills,
    timeSec: m.timeSec,
    chests: m.chests,
    teleCoef: m.teleCoef,
    teleSec: m.teleSec,
    stageChests: m.stageChests,
    extra: {
      blastShare: m.dmgBy.blast / tot,
      boltShare: m.dmgBy.bolt / tot,
      ringShare: m.dmgBy.ring / tot,
      bossEarly: m.bossTotal ? m.bossEarly / m.bossTotal : 0,
      ringKills: m.ringKills,
      chargeTook1: m.chargeTook[0] ?? -1,
      bell: g.peek().player.items.bell,
      killsBlast: m.killsBy.blast,
      bestChain: m.bestChain,
      bestTickKills: m.bestTickKills,
      maxAlive: m.maxAlive,
      firstMelt: m.firstMelt,
      finalCoef: m.finalCoef,
      dmgTaken: m.dmgTaken,
      goldEarned: m.goldEarned,
      powder: g.peek().player.items.powder,
      diedCharging: m.died && g.peek().tele.state === 'charging' ? 1 : 0,
      diedStage: m.died ? g.peek().stage + 1 : 0,
      vanished: m.vanished,
      carried: m.carried,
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
  const ex = (k: string) => avg(rs.map((r) => r.extra[k]));
  const byStage = [0, 1, 2, 3].map((i) => {
    const c = rs.filter((r) => r.teleCoef.length > i);
    return { n: c.length, coef: r2(avg(c.map((r) => r.teleCoef[i]))), sec: r2(avg(c.map((r) => r.teleSec[i]))), chests: r2(avg(c.map((r) => r.stageChests[i]))) };
  });
  const fm = rs.filter((r) => r.extra.firstMelt >= 0);
  return {
    n: rs.length,
    score: r2(f('score')),
    scoreSe: r2(se(rs.map((r) => r.score))),
    won: r3(avg(rs.map((r) => (r.won ? 1 : 0)))),
    died: r3(avg(rs.map((r) => (r.died ? 1 : 0)))),
    stages: r2(f('stages')),
    kills: r2(f('kills')),
    timeSec: r2(f('timeSec')),
    chests: r2(f('chests')),
    blastShare: r3(ex('blastShare')),
    boltShare: r3(ex('boltShare')),
    ringShare: r3(ex('ringShare')),
    bestChain: r2(ex('bestChain')),
    bestTickKills: r2(ex('bestTickKills')),
    maxAlive: r2(ex('maxAlive')),
    firstMelt: r2(avg(fm.map((r) => r.extra.firstMelt))),
    meltShare: r3(fm.length / rs.length),
    finalCoef: r2(ex('finalCoef')),
    dmgTaken: r2(ex('dmgTaken')),
    byStage,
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
  const preset = arg('preset');
  const [a, b] = (arg('seeds', '1-20') as string).split('-').map(Number);
  const seeds: number[] = [];
  for (let i = a; i <= (b ?? a); i++) seeds.push(i);
  const strats = (arg('strategies', STRATEGIES.join(',')) as string).split(',') as Strat[];
  const tune = parseKV(arg('tune')) as Partial<Tune>;
  const bot = parseKV(arg('bot')) as Partial<BotOpts>;
  const vs = arg('vs');
  const out: Record<string, unknown> = { seeds: `${a}-${b ?? a}`, tune, bot };
  const res: Record<string, RunResult[]> = {};
  for (const st of strats) res[st] = seeds.map((sd) => runOne(sd, st, tune, bot, preset));
  out.results = Object.fromEntries(strats.map((st) => [st, summarize(res[st])]));
  const base = strats[0];
  out.pairs = Object.fromEntries(strats.slice(1).map((st) => [`${base}-${st}`, pairDiff(res[base], res[st])]));
  if (vs) {
    const t2 = { ...tune, ...parseKV(vs) } as Partial<Tune>;
    const r2s: Record<string, unknown> = {};
    for (const st of strats) {
      const alt = seeds.map((sd) => runOne(sd, st, t2, bot, preset));
      r2s[st] = { alt: summarize(alt), diff: pairDiff(res[st], alt) };
    }
    out.vs = { tune: t2, byStrat: r2s };
  }
  applyPreset(preset);
  console.log(JSON.stringify(out, null, 1));
}

declare const process: { argv: string[] } | undefined;
if (typeof process !== 'undefined' && process?.argv && /simulate/.test(process.argv[1] ?? '')) main(process.argv.slice(2));
