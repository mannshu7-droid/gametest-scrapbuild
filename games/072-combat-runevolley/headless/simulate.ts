/**
 * ヘッドレスのボットと集計。
 * `npm run simulate -- --seeds 81-240 --strategies hint,p01 [--preset nox] [--tune k=v,...] [--bot k=v,...] [--rows]`（結果は標準出力の JSON）
 * 条件は `bot@preset` とも書ける（例: hint@nox）。最初の条件と同じシードの対の差（diff ± se・勝ち負け）も出す。
 * ブラウザでも同じ Bot を使う（esbuild で __BOTLIB__ にまとめる）。CLI 部分は process がある時だけ動く。
 */
import { Game, TUNE, applyDamage, applyPreset, evalCast, offerCount, type CastCtx, type Tune } from '../src/core/game';
import { mulberry32, type Rng } from '../src/core/rng';
import { PART_DEFS, SLOTS, type Action, type Card, type El, type Enemy, type GameState, type Levels, type Part } from '../src/core/types';

export const STRATEGIES = [
  'hint', // おすすめ: 撃つ札と狙いを全部試して一番削れる手、店は見本の手札で伸びを測って買う、利子の段を守って貯める、加算→乗算に並べる
  'p01', // 野望型: 乗算型が大好き（伸びの見積もりを ×1.3）、引き直しを多く、利子より今の強さ
  'p02', // あき型: 並べ替えない（買った順）、引き直さない、貯めない、捨て札は手が弱い時だけ
  'noorder', // hint から並べ替えない（買った順のまま）
  'nosave', // hint から利子を気にしない（良い物があれば全部使う）
  'noweakr', // hint から苦手を読まない（撃つ札と狙いを苦手なしで選ぶ）
  'nodisc', // hint から捨て札を使わない
  'random',
] as const;
export type Strat = (typeof STRATEGIES)[number];

export interface BotOpts {
  /** 1 = 部品を 加算→乗算 に並べ替える（大将の波は一番要らない物を左端へ） */
  order: number;
  /** 利子を失う分の重み（¥1 あたりの伸びの割合） */
  intW: number;
  /** 買う伸びの下限（割合） */
  minGain: number;
  /** 乗算型の伸びの見積もりに掛ける */
  xBias: number;
  /** 1 つの店で引き直す回数の上限 */
  rerolls: number;
  /** 1 = 苦手を読む */
  weak: number;
  /** 捨て札: 一番よい手が「必要な 1 手分 × discK」より弱い時に捨てる（0 = 捨てない） */
  discK: number;
  /** 見本の手札の数 */
  samples: number;
  /** 次の店の品 1 つを ¥何分と見るか（貯めると品が増える規則） */
  offerW: number;
  /** v0.3.0: 1 = 火種を読む（捨てた後に残す札だけで撃っても今より強いなら捨てる） */
  stoke: number;
}

const BASE: BotOpts = { order: 1, intW: 0.012, minGain: 0.06, xBias: 1, rerolls: 2, weak: 1, discK: 0.3, samples: 8, offerW: 4, stoke: 1 };

export function botOpts(st: Strat): BotOpts {
  switch (st) {
    case 'p01':
      return { ...BASE, xBias: 1.3, rerolls: 4, intW: 0.004 };
    case 'p02':
      return { ...BASE, order: 0, rerolls: 0, intW: 0, discK: 0.5, stoke: 0 };
    case 'noorder':
      return { ...BASE, order: 0 };
    case 'nosave':
      return { ...BASE, intW: 0 };
    case 'noweakr':
      return { ...BASE, weak: 0 };
    case 'nodisc':
      return { ...BASE, discK: 0, stoke: 0 };
    default:
      return { ...BASE };
  }
}

/** 手札の部分集合（1〜5 枚）の位置の一覧を手札の枚数ごとに作っておく */
const SUBS: number[][][] = [];
function subsets(n: number): number[][] {
  if (SUBS[n]) return SUBS[n];
  const out: number[][] = [];
  for (let m = 1; m < 1 << n; m++) {
    let c = 0;
    for (let b = m; b; b >>= 1) c += b & 1;
    if (c > 5) continue;
    const ix: number[] = [];
    for (let i = 0; i < n; i++) if (m & (1 << i)) ix.push(i);
    out.push(ix);
  }
  SUBS[n] = out;
  return out;
}

const CAT_ORDER = { eco: 0, chip: 1, mult: 2, x: 3 } as const;
/** 加算（基礎→倍率）を左、乗算を右に並べた順（同じ組なら乗算の小さい物を左） */
export function sortedParts(parts: Part[]): Part[] {
  return [...parts].sort((a, b) => CAT_ORDER[PART_DEFS[a.kind].cat] - CAT_ORDER[PART_DEFS[b.kind].cat]);
}

export class Bot {
  private rng: Rng;
  private q: Action[] = [];
  private rerolled = 0;
  private shopWave = -1;
  private bossArranged = -1;
  constructor(
    public st: Strat,
    seed: number,
    public o: BotOpts = botOpts(st),
  ) {
    this.rng = mulberry32(seed * 104729 + 7);
  }

  act(s: GameState): Action {
    if (this.q.length) return this.q.shift()!;
    if (s.over) return { type: 'wait' };
    if (this.st === 'random') return this.randomAct(s);
    if (s.phase === 'battle') return this.battle(s);
    return this.shop(s);
  }

  private randomAct(s: GameState): Action {
    if (s.phase === 'battle') {
      const n = 1 + Math.floor(this.rng() * Math.min(5, s.hand.length));
      const ix = [...s.hand.keys()].sort(() => this.rng() - 0.5).slice(0, n);
      if (s.discardsLeft > 0 && this.rng() < 0.25) return { type: 'toss', cards: ix };
      return { type: 'play', cards: ix };
    }
    const r = this.rng();
    if (r < 0.5) {
      const i = Math.floor(this.rng() * s.offers.length);
      const o = s.offers[i];
      if (o && !o.sold && s.gold >= o.cost && s.parts.length < SLOTS) return { type: 'buy', i };
    }
    return { type: 'leave' };
  }

  // ───────── 戦い ─────────

  /** 撃つ手と狙いの一番よい物（削る HP、倒した数で少し上乗せ） */
  bestPlay(s: GameState, weakOn = this.o.weak === 1, only?: number[], stokeAdd = 0, discUse = 0): { cards: number[]; aim: number; progress: number; dmg: number } {
    const ctx: CastCtx = { castsLeft: s.castsLeft, discardsLeft: s.discardsLeft - discUse, gold: s.gold, boss: s.boss, lv: s.lv, stoke: s.stoke + stokeAdd };
    const grow = s.parts.some((p) => p.kind === 'growKill' || p.kind === 'goldKill');
    const left = s.enemies.reduce((a, e) => a + e.hp, 0);
    let best = { cards: [0], aim: s.aim, progress: -1, dmg: 0 };
    const aims = s.enemies.map((e, i) => (e.hp > 0 ? i : -1)).filter((i) => i >= 0);
    const tw = TUNE.weak;
    if (!weakOn) TUNE.weak = 0;
    const needAim = s.parts.some((p) => p.kind === 'xMono');
    const subs = only ? subsets(only.length).map((ix) => ix.map((k) => only[k])) : subsets(s.hand.length);
    for (const ix of subs) {
      const cards = ix.map((i) => s.hand[i]);
      const byWeak: (ReturnType<typeof evalCast> | null)[] = [null, null, null];
      for (const aim of weakOn ? aims : [aims[0]]) {
        // 狩人の冠は撃ち始めの敵の苦手で効き目が変わる
        const w = needAim ? s.enemies[aim].weak : 0;
        const r = byWeak[w] ?? (byWeak[w] = evalCast(cards, s.parts, { ...ctx, aimWeak: s.enemies[aim].weak }, false));
        if (r.dmg <= 0) continue;
        const es: Enemy[] = s.enemies.map((e) => ({ ...e }));
        const hits = applyDamage(es, aim, r.dmg, r.el);
        let prog = 0;
        for (const h of hits) prog += h.dmg;
        prog = Math.min(prog, left);
        // 同じ削りなら、使う札が少ない（次に残る）方・倒す数が多い方
        const kills = hits.filter((h) => h.kill).length;
        const v = prog * (1 + (grow ? 0.02 * kills : 0.001 * kills)) - ix.length * 1e-6 * prog;
        if (v > best.progress) best = { cards: ix, aim, progress: v, dmg: r.dmg };
      }
    }
    TUNE.weak = tw;
    if (!weakOn) best.aim = aims[0];
    return best;
  }

  private battle(s: GameState): Action {
    // 大将の波: 一番要らない部品を左端へ（左端が眠る）
    if (s.boss && this.o.order && this.bossArranged !== s.wave && s.parts.length > 1) {
      this.bossArranged = s.wave;
      const target = this.bossOrder(s);
      this.planOrder(s.parts, target);
      if (this.q.length) return this.q.shift()!;
    }
    const b = this.bestPlay(s);
    const left = s.enemies.reduce((a, e) => a + e.hp, 0);
    const need = left / Math.max(1, s.castsLeft);
    const canToss = b.progress < left * 0.999 && s.discardsLeft > 0 && s.castsLeft >= 1 && s.deckLeft > 0;
    if (canToss && this.o.discK > 0 && b.progress < need * this.o.discK) {
      const toss = this.tossPick(s, b.cards);
      if (toss.length) return { type: 'toss', cards: toss };
    }
    // v0.3.0 火種: 捨てた後に「残す札だけ」で撃っても今の一番より強いなら捨てる（引き直す札の分は数えない＝控えめ）。
    // 山札を残す: 捨てた後も残りの手数分（1 手 5 枚）の札があること
    if (canToss && this.o.stoke && TUNE.stokeMul > 0) {
      const toss = this.tossPick(s, b.cards);
      const keep = s.hand.map((_, i) => i).filter((i) => !toss.includes(i));
      const room = s.deckLeft + s.hand.length - toss.length >= s.castsLeft * 5;
      if (toss.length && room) {
        const lb = this.bestPlay(s, this.o.weak === 1, keep, toss.length, 1);
        if (lb.progress > b.progress * 1.02) return { type: 'toss', cards: toss };
      }
    }
    if (b.aim !== s.aim) this.q.push({ type: 'play', cards: b.cards });
    else return { type: 'play', cards: b.cards };
    return { type: 'aim', i: b.aim };
  }

  /** 捨てる札: 一番よい手に入らない札のうち、多い属性でなく数字の小さい物から最大 5 枚 */
  private tossPick(s: GameState, keep: number[]): number[] {
    const n = [0, 0, 0];
    for (const c of s.hand) n[c.el]++;
    const dom = n.indexOf(Math.max(...n));
    const cand = s.hand
      .map((c, i) => ({ i, v: c.v + (c.el === dom ? 6 : 0) }))
      .filter((x) => !keep.includes(x.i))
      .sort((a, b) => a.v - b.v);
    return cand.slice(0, Math.min(5, s.deckLeft)).map((x) => x.i);
  }

  // ───────── 店 ─────────

  private sampleHands(s: GameState): Card[][] {
    const r = mulberry32(s.seed * 31 + s.wave * 977 + 5);
    const deck: Card[] = [];
    for (const el of [0, 1, 2] as El[]) for (let v = 1; v <= 10; v++) deck.push({ id: el * 10 + v, el, v });
    const hands: Card[][] = [];
    for (let k = 0; k < this.o.samples; k++) {
      const d = [...deck];
      for (let i = d.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        [d[i], d[j]] = [d[j], d[i]];
      }
      hands.push(d.slice(0, 8));
    }
    return hands;
  }

  /** 部品の組の強さ: 見本の手札それぞれの一番大きい 1 撃の平均（半分は最後の手数として） */
  value(parts: Part[], s: GameState, hands: Card[][], gold: number, boss: boolean, lv: Levels = s.lv): number {
    // 育つ部品は少し先の値で見る（金の秤は今の手持ちの利子 × 残りの波の半分ぶん育つと見る）
    const wl = Math.max(0, s.waves - 2 - s.wave);
    const int = TUNE.interest ? Math.min(TUNE.intCap, Math.floor(Math.max(0, gold) / TUNE.intStep)) : 0;
    const ps = parts.map((p) =>
      p.kind === 'growWave' ? { ...p, g: p.g + 1 } : p.kind === 'growKill' ? { ...p, g: p.g + 2 } : p.kind === 'hoard' && TUNE.hoardX > 0 ? { ...p, g: p.g + Math.max(1, int) * p.lv * Math.ceil(wl / 2) } : p,
    );
    let tot = 0;
    hands.forEach((h, k) => {
      const ctx: CastCtx = { castsLeft: k % 2 ? 1 : 3, discardsLeft: 1, gold, boss, lv, stoke: k % 2 && this.o.stoke ? 4 : 0 };
      let best = 0;
      for (const ix of subsets(h.length)) {
        const d = evalCast(
          ix.map((i) => h[i]),
          ps,
          ctx,
          false,
        ).dmg;
        if (d > best) best = d;
      }
      tot += best;
    });
    void s;
    return tot / hands.length;
  }

  private arrange(parts: Part[]): Part[] {
    return this.o.order ? sortedParts(parts) : parts;
  }

  private shop(s: GameState): Action {
    if (this.shopWave !== s.wave) {
      this.shopWave = s.wave;
      this.rerolled = 0;
    }
    const hands = this.sampleHands(s);
    const boss = s.wave + 1 === s.waves - 1;
    const cur = Math.max(1, this.value(this.arrange(s.parts), s, hands, s.gold, boss));
    const wavesLeft = s.waves - 1 - s.wave;
    // 次の波に足りないなら利子より今の強さ（見本の一番大きい 1 撃 × 手数 3 で次の波の HP に届くか）
    const short = cur * 3 < s.nextHp * 1.2;
    const intLoss = (g: number, c: number) => {
      let loss = 0;
      if (TUNE.interest) {
        const st = TUNE.intStep;
        const a = Math.min(TUNE.intCap, Math.floor(g / st));
        const b = Math.min(TUNE.intCap, Math.floor(Math.max(0, g - c) / st));
        loss += (a - b) * Math.max(0, wavesLeft - 1);
      }
      // v0.2.0: 次の店で品が減る分（1 品 ≒ ¥offerW）
      if (TUNE.goldOffer && wavesLeft > 1) {
        const nx = TUNE.reward + 2 + TUNE.perDiscard;
        loss += (offerCount(g + nx) - offerCount(Math.max(0, g - c) + nx)) * this.o.offerW;
      }
      return loss;
    };
    let bestAct: Action[] | null = null;
    let bestScore = 0;
    s.offers.forEach((o, i) => {
      if (o.sold || s.gold < o.cost) return;
      const np: Part = { uid: -1, kind: o.kind, el: o.el, g: 0, paid: o.cost, lv: 1 };
      const bias = PART_DEFS[o.kind].cat === 'x' ? this.o.xBias : 1;
      const tryOne = (parts: Part[], refund: number, sellAt: number) => {
        const g = s.gold - o.cost + refund;
        const v = this.value(this.arrange(parts), s, hands, g, boss);
        let gain = (v / cur - 1) * bias;
        if (o.kind === 'goldKill') gain += 0.004 * wavesLeft * 3;
        const sc = gain - (short ? 0 : this.o.intW * intLoss(s.gold + refund, o.cost));
        if (sc > this.o.minGain && sc > bestScore) {
          bestScore = sc;
          bestAct = sellAt >= 0 ? [{ type: 'sell', i: sellAt }, { type: 'buy', i }] : [{ type: 'buy', i }];
        }
      };
      const same = s.parts.findIndex((p) => p.kind === o.kind && p.el === o.el);
      if (same >= 0) tryOne(s.parts.map((p, k) => (k === same ? { ...p, lv: p.lv + 1 } : p)), 0, -1);
      else if (s.parts.length < SLOTS) tryOne([...s.parts, np], 0, -1);
      else
        s.parts.forEach((p, j) => {
          const rest = s.parts.filter((_, k) => k !== j);
          tryOne([...rest, np], Math.floor(p.paid / 2), j);
        });
    });
    const bo = s.boost;
    if (bo && !bo.sold && s.gold >= bo.cost) {
      const lv: Levels = { el: [...s.lv.el] as [number, number, number], same: s.lv.same, run: s.lv.run };
      if (bo.kind === 'el') lv.el[bo.el]++;
      else if (bo.kind === 'same') lv.same++;
      else lv.run++;
      const v = this.value(this.arrange(s.parts), s, hands, s.gold - bo.cost, boss, lv);
      const sc = v / cur - 1 - (short ? 0 : this.o.intW * intLoss(s.gold, bo.cost));
      if (sc > this.o.minGain && sc > bestScore) {
        bestScore = sc;
        bestAct = [{ type: 'boost' }];
      }
    }
    if (bestAct) {
      const acts = bestAct as Action[];
      this.q.push(...acts.slice(1));
      return acts[0];
    }
    // 引き直し: 余裕がある時だけ（利子の段を割らない）
    if (this.rerolled < this.o.rerolls && s.gold >= s.rerollCost && (short || this.o.intW === 0 || intLoss(s.gold, s.rerollCost) === 0 || s.gold - s.rerollCost >= 25)) {
      this.rerolled++;
      return { type: 'reroll' };
    }
    // 並べ替えてから出る
    if (this.o.order) {
      this.planOrder(s.parts, sortedParts(s.parts));
      if (this.q.length) {
        this.q.push({ type: 'leave' });
        return this.q.shift()!;
      }
    }
    return { type: 'leave' };
  }

  /** 大将の波の並び: 外しても一番困らない物を左端に、残りは加算→乗算 */
  private bossOrder(s: GameState): Part[] {
    const hands = this.sampleHands(s);
    let bestJ = 0;
    let bestV = -1;
    s.parts.forEach((_, j) => {
      const rest = s.parts.filter((__, k) => k !== j);
      const v = this.value(sortedParts(rest), s, hands, s.gold, false);
      if (v > bestV) {
        bestV = v;
        bestJ = j;
      }
    });
    return [s.parts[bestJ], ...sortedParts(s.parts.filter((_, k) => k !== bestJ))];
  }

  /** 今の並びを target の並びにする moveLeft の列（泡のように 1 つずつ） */
  private planOrder(cur: Part[], target: Part[]): void {
    const a = cur.map((p) => p.uid);
    const t = target.map((p) => p.uid);
    for (let i = 0; i < t.length; i++) {
      let j = a.indexOf(t[i]);
      while (j > i) {
        this.q.push({ type: 'moveLeft', i: j });
        [a[j - 1], a[j]] = [a[j], a[j - 1]];
        j--;
      }
    }
  }
}

export interface RunResult {
  seed: number;
  score: number;
  won: boolean;
  extra: Record<string, number>;
}

export function runOne(seed: number, st: Strat, tune: Partial<Tune> = {}, bot: Partial<BotOpts> = {}, preset?: string): RunResult {
  applyPreset(preset);
  Object.assign(TUNE, tune);
  const g = new Game(seed);
  const b = new Bot(st, seed, { ...botOpts(st), ...bot });
  let guard = 0;
  while (!g.over && guard++ < 5000) g.step(b.act(g.peek()));
  const s = g.peek();
  const m = s.metrics;
  const xs = s.parts.filter((p) => PART_DEFS[p.kind].cat === 'x').length;
  const lg = (v: number) => (v > 0 ? Math.log10(v) : 0);
  const res: RunResult = {
    seed,
    score: m.score,
    won: s.won,
    extra: {
      waves: m.wavesCleared,
      maxHitLog: lg(m.maxHit),
      hit4Log: lg(m.maxHitByWave[3]),
      hit8Log: lg(m.maxHitByWave[7]),
      // 最後の手数で越えた波の数・大将を最後の手数で倒したか（背水の独り占めを見る）
      lastKill: m.castsLeftByWave.filter((v) => v === 0).length,
      bossLastKill: s.won && m.castsLeftByWave[TUNE.waves - 1] === 0 ? 1 : 0,
      ...Object.fromEntries(['lastCast', 'xFlat', 'hoard', 'goldKill', 'growWave', 'xMono', 'xRun', 'xFew'].map((k) => [`has_${k}`, s.parts.some((p) => p.kind === k) ? 1 : 0])),
      kills: m.kills,
      casts: m.casts,
      discards: m.discards,
      interest: m.interest,
      spent: m.spent,
      bought: m.bought,
      merges: m.merges,
      boosts: m.boosts,
      maxLv: Math.max(0, ...s.parts.map((p) => p.lv)),
      sold: m.sold,
      rerolls: m.rerolls,
      moves: m.moves,
      firstX: m.firstXWave,
      xEnd: xs,
      partsEnd: s.parts.length,
      weakRate: m.hits ? m.weakHits / m.hits : 0,
      left0: m.castsLeftByWave[0],
      left3: m.castsLeftByWave[3],
      left6: m.castsLeftByWave[6],
      left8: m.castsLeftByWave[8],
      xLv: s.parts.filter((p) => PART_DEFS[p.kind].cat === 'x').reduce((a, p) => a + p.lv, 0),
      reach8: m.wavesCleared >= 8 ? 1 : 0,
      goldEnd: s.gold,
      ticks: s.tick,
      // 波 1〜5 で 1 撃で溶けた割合（越えた波のうち）
      oneShot1to5: (() => {
        const ls = m.castsLeftByWave.slice(0, 5).filter((v) => v >= 0);
        return ls.length ? ls.filter((v) => v === TUNE.casts - 1).length / ls.length : 0;
      })(),
      ...Object.fromEntries(m.castsLeftByWave.map((v, w) => [`l${w}`, v])),
      ...Object.fromEntries(m.maxHitByWave.map((v, w) => [`h${w}`, v])),
    },
  };
  applyPreset(undefined);
  return res;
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
  const ex: Record<string, number> = {};
  for (const k of Object.keys(rs[0]?.extra ?? {})) ex[k] = r2(avg(rs.map((r) => r.extra[k])));
  const reach = Array.from({ length: TUNE.waves + 1 }, (_, w) => r3(avg(rs.map((r) => (r.extra.waves >= w ? 1 : 0)))));
  return {
    n: rs.length,
    score: r2(avg(rs.map((r) => r.score))),
    scoreSe: r2(se(rs.map((r) => r.score))),
    won: r3(avg(rs.map((r) => (r.won ? 1 : 0)))),
    reach,
    ...ex,
  };
}

export function pairDiff(a: RunResult[], b: RunResult[]) {
  const ds = a.map((r, i) => r.score - b[i].score);
  const ws = a.map((r, i) => (r.won ? 1 : 0) - (b[i].won ? 1 : 0));
  return { diff: r2(avg(ds)), se: r2(se(ds)), win: ds.filter((d) => d > 0.001).length, lose: ds.filter((d) => d < -0.001).length, wonDiff: r3(avg(ws)), wonSe: r3(se(ws)) };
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
  const conds = (arg('strategies', STRATEGIES.join(',')) as string).split(',');
  const tune = parseKV(arg('tune')) as Partial<Tune>;
  const bot = parseKV(arg('bot')) as Partial<BotOpts>;
  const res: Record<string, RunResult[]> = {};
  for (const c of conds) {
    const [st, pr] = c.split('@');
    res[c] = seeds.map((sd) => runOne(sd, st as Strat, tune, bot, pr ?? preset));
  }
  const out: Record<string, unknown> = { seeds: `${a}-${b ?? a}`, preset, tune, bot };
  out.results = Object.fromEntries(conds.map((c) => [c, summarize(res[c])]));
  const base = conds[0];
  out.pairs = Object.fromEntries(conds.slice(1).map((c) => [`${base}-${c}`, pairDiff(res[base], res[c])]));
  if (argv.includes('--rows')) out.rows = Object.fromEntries(conds.map((c) => [c, res[c].map((r) => ({ seed: r.seed, score: r.score, won: r.won ? 1 : 0, ...r.extra }))]));
  console.log(JSON.stringify(out, null, 1));
}

declare const process: { argv: string[] } | undefined;
if (typeof process !== 'undefined' && process?.argv && /simulate/.test(process.argv[1] ?? '')) main(process.argv.slice(2));
