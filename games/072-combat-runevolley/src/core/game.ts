import { mulberry32, randInt, type Rng } from './rng';
import {
  HAND,
  MAX_PICK,
  PART_DEFS,
  PART_KINDS,
  ROW,
  SLOTS,
  type Action,
  type Card,
  type CastLog,
  type CastResult,
  type CastStep,
  type El,
  type Enemy,
  type EnemyShape,
  type GameEvent,
  type GameState,
  type Levels,
  type Metrics,
  type Offer,
  type Part,
} from './types';

/** 調整できる数（?tune=k=v,… と simulate --tune で変える） */
export const TUNE = {
  /** 波の数（最後の 1 つが大将） */
  waves: 9,
  /** 1 つ目の波の合計 HP（v0.3.0: 400 → 600、調整の組 1〜80 で選び直し） */
  hp0: 600,
  /** 波ごとに合計 HP を何倍に（v0.3.0: 2.4 → 1.95。背水の印を足し算にして終盤の伸びが下がった） */
  hpGrow: 1.95,
  /** 大将の波はさらに何倍 */
  bossMul: 1.1,
  casts: 4,
  discards: 3,
  gold0: 4,
  /** 波を越えた報酬 */
  reward: 6,
  /** 残った手数 1 つごとの報酬 */
  perCast: 1,
  /** v0.2.0: 残った捨て札 1 つごとの報酬。v0.3.0 で 0（貯めると品が増える規則と重なり、捨てない方が強くなった） */
  perDiscard: 0,
  /** v0.3.0: 火種＝捨てた札 1 枚ごとに次の 1 撃 ×(1 + stokeMul × 枚数)（撃つと 0 に） */
  stokeMul: 0.05,
  /** v0.3.0: 1 = 必ず満たせる条件の乗算型（背水の印・増幅の瞳）の段は足し算で重ねる */
  sureAdd: 1,
  /** v0.3.0: 金の秤が受け取った利子 ¥1 ごとに育つ倍率（0 = v0.2.0 の「手持ち ¥5 ごとに倍率 +2」） */
  hoardX: 0.1,
  /** 利子: 手持ち ¥intStep ごとに ¥1、上限 intCap */
  intStep: 5,
  intCap: 5,
  /** 1 = 利子あり */
  interest: 1,
  /** 1 = 苦手の属性で撃つと ×2 */
  weak: 1,
  weakMul: 2,
  /** 1 = 乗算型の部品が店に並ぶ */
  xParts: 1,
  /** 店の品の数 */
  offers: 3,
  reroll0: 2,
  /** 鍛えの値段 */
  boostCost: 3,
  /** 1 = 大将は左端の部品を眠らせる */
  bossSleep: 1,
  /** v0.2.0: 加算の部品の段 2 以降の伸び（1 = 段の数だけ、0.5 = 段ごとに半分ずつ） */
  addLv: 0.5,
  /** v0.2.0: 1 = 乗算型の段は掛け算で重なる（×2 → ×4 → ×8）、0 = 足し算（×2 → ×3 → ×4） */
  xGeo: 1,
  /** v0.2.0: 乗算型の店の重みに掛ける（型の表の重み 2 に対して） */
  xWeight: 1,
  /** v0.2.0: 店に来た時の手持ち ¥goldOffer ごとに店の品 +1（0 = なし、上限 maxOffers） */
  goldOffer: 10,
  maxOffers: 5,
};
export type Tune = typeof TUNE;
const TUNE0: Tune = { ...TUNE };

/** 比べる環境（?preset= と simulate の bot@preset） */
export function applyPreset(p: string | null | undefined): void {
  Object.assign(TUNE, TUNE0);
  for (const name of (p ?? '').split('+').filter(Boolean)) {
    if (name === 'nox') TUNE.xParts = 0; // 乗算型の部品が出ない
    else if (name === 'noint') {
      TUNE.interest = 0; // 利子なし（v0.2.0: 貯めると品が増える規則も消す）
      TUNE.goldOffer = 0;
    } else if (name === 'v1') {
      // v0.1.0 の規則に戻す（比べる用）
      Object.assign(TUNE, { hp0: 150, hpGrow: 2.15, bossMul: 1.4, intCap: 5, addLv: 1, xGeo: 0, xWeight: 0.5, goldOffer: 0, perDiscard: 0, stokeMul: 0, sureAdd: 0, hoardX: 0 });
    }
    else if (name === 'noweak') TUNE.weak = 0; // 苦手なし
    else if (name === 'nosleep') TUNE.bossSleep = 0; // 大将が部品を眠らせない
    else if (name === 'nostoke') TUNE.stokeMul = 0; // v0.3.0: 火種なし
    else if (name === 'v2') Object.assign(TUNE, { hp0: 400, hpGrow: 2.4, perDiscard: 1, stokeMul: 0, sureAdd: 0, hoardX: 0 }); // v0.2.0 の規則に戻す（比べる用）
  }
}

export interface CastCtx {
  castsLeft: number;
  discardsLeft: number;
  gold: number;
  boss: boolean;
  lv?: Levels;
  /** 撃ち始めの敵の苦手（undefined = 店の見積もり用に「突ける」と見なす） */
  aimWeak?: El;
  /** v0.3.0: 火種（捨てた札の枚数） */
  stoke?: number;
}

/** 選んだ札の主な属性（一番多い属性。同じ数なら一番大きい数字の札の属性） */
export function mainEl(cards: Card[]): El {
  const n = [0, 0, 0];
  const top = [0, 0, 0];
  for (const c of cards) {
    n[c.el]++;
    top[c.el] = Math.max(top[c.el], c.v);
  }
  let best: El = 0;
  for (const e of [1, 2] as El[]) if (n[e] > n[best] || (n[e] === n[best] && top[e] > top[best])) best = e;
  return best;
}

/** v0.3.0: 火種 n 枚の倍率 */
export function stokeX(n: number): number {
  return 1 + TUNE.stokeMul * Math.max(0, n);
}

/** 数字の連なり（違う数字が 1 ずつ続く一番長い長さ） */
export function runLen(cards: Card[]): number {
  const vs = [...new Set(cards.map((c) => c.v))].sort((a, b) => a - b);
  let best = vs.length ? 1 : 0;
  let cur = 1;
  for (let i = 1; i < vs.length; i++) {
    cur = vs[i] === vs[i - 1] + 1 ? cur + 1 : 1;
    best = Math.max(best, cur);
  }
  return best;
}

export function sameCount(cards: Card[]): number {
  const n = [0, 0, 0];
  for (const c of cards) n[c.el]++;
  return Math.max(n[0], n[1], n[2]);
}

export function partText(p: { kind: Part['kind']; el: El; g?: number }): string {
  const d = PART_DEFS[p.kind];
  return d.text
    .replace('{e}', ['火', '氷', '雷'][p.el])
    .replace('{g}', String(p.g ?? 0))
    .replace('{x}', (1 + 0.25 * (p.g ?? 0)).toFixed(2))
    .replace('{h}', (1 + TUNE.hoardX * (p.g ?? 0)).toFixed(2));
}

/**
 * 1 回の攻撃 =（札の数字の和 ＋ Σ 基礎の加算）×（札の倍率 ＋ Σ 倍率の加算）× Π 乗算。
 * 部品は左の枠から順に効く（乗算は「その時の倍率」に掛かる＝加算を左・乗算を右に並べるほど大きい）
 */
export function evalCast(cards: Card[], parts: Part[], ctx: CastCtx, detail = true): CastResult {
  const el = mainEl(cards);
  const same = sameCount(cards);
  const run = runLen(cards);
  const lv = ctx.lv ?? { el: [0, 0, 0], same: 0, run: 0 };
  let chips = cards.reduce((a, c) => a + c.v + 3 * lv.el[c.el], 0);
  let mult = 1;
  const steps: CastStep[] = detail ? [{ label: `数字の和 ${chips}`, slot: -1, chips, mult, on: true }] : [];
  if (same >= 2) {
    const k = (same - 1) * (1 + lv.same);
    mult += k;
    if (detail) steps.push({ label: `同じ属性 ${same} 枚 +${k}`, slot: -2, chips, mult, on: true });
  }
  if (run >= 2) {
    const k = (run - 1) * (1 + lv.run);
    mult += k;
    if (detail) steps.push({ label: `${run} 連 +${k}`, slot: -2, chips, mult, on: true });
  }
  // v0.3.0 火種: 捨てた札 1 枚ごとに ×(1+stokeMul)ずつ（足し算で）。加算にすると序盤だけ強すぎた（波 1〜5 の 1 撃 34% → 84%）ので、桁に依らない乗算
  const stoke = stokeX(ctx.stoke ?? 0);
  if (stoke > 1) {
    mult *= stoke;
    if (detail) steps.push({ label: `火種 ×${stoke.toFixed(2)}`, slot: -2, chips, mult, on: true });
  }
  const nEl = (e: El) => cards.filter((c) => c.el === e).length;
  const EN = ['火', '氷', '雷'];
  parts.forEach((p, i) => {
    const d = PART_DEFS[p.kind];
    // 加算の段は飽きる（段 2 以降は addLv ずつ）、乗算の段は掛け算で重なる（xGeo）
    const L = 1 + TUNE.addLv * (p.lv - 1);
    const X = (f: number) => (TUNE.xGeo ? Math.pow(f, p.lv) : 1 + (f - 1) * p.lv);
    // v0.3.0: 必ず満たせる条件の乗算型は掛け算で重ねない（背水の印が 44/50 ランを独り占めした）
    const XA = (f: number) => (TUNE.sureAdd ? 1 + (f - 1) * p.lv : X(f));
    let on = true;
    let need: string | undefined;
    if (ctx.boss && TUNE.bossSleep && i === 0) {
      on = false;
      need = '大将が眠らせた';
    } else
      switch (p.kind) {
        case 'chipEl':
          on = nEl(p.el) > 0;
          if (!on) need = `${EN[p.el]}の札が要る`;
          chips += 12 * L * nEl(p.el);
          break;
        case 'chipFlat':
          chips += 40 * L;
          break;
        case 'discardChip':
          on = ctx.discardsLeft > 0;
          if (!on) need = '捨て札が 0';
          chips += 25 * L * ctx.discardsLeft;
          break;
        case 'multEl':
          on = nEl(p.el) > 0;
          if (!on) need = `${EN[p.el]}の札が要る`;
          mult += 3 * L * nEl(p.el);
          break;
        case 'multFlat':
          mult += 5 * L;
          break;
        case 'growKill':
          on = p.g > 0;
          mult += p.g;
          break;
        case 'hoard': {
          if (TUNE.hoardX > 0) {
            // v0.3.0: 受け取った利子で育つ乗算（手持ちで効くと、買った瞬間に手持ちが減って 0 になり誰も買わなかった）
            on = p.g > 0;
            if (!on) need = '利子を受け取ると育つ';
            mult *= 1 + TUNE.hoardX * p.g;
          } else {
            // v0.2.0 以前: 手持ち ¥5 ごとに倍率 +2
            const n5 = Math.floor(Math.max(0, ctx.gold) / 5);
            on = n5 > 0;
            if (!on) need = `あと ¥${5 - (Math.max(0, ctx.gold) % 5)}`;
            mult += Math.floor(n5 * 2 * L);
          }
          break;
        }
        case 'xMono':
          on = ctx.aimWeak === undefined || ctx.aimWeak === el;
          if (!on) need = `狙いの苦手は ${EN[ctx.aimWeak!]}`;
          if (on) mult *= X(2);
          break;
        case 'xRun':
          on = run >= 3;
          if (!on) need = `あと ${3 - run} 連`;
          if (on) mult *= X(2);
          break;
        case 'xFew':
          on = cards.length <= 3;
          if (!on) need = `${cards.length - 3} 枚多い`;
          if (on) mult *= X(2);
          break;
        case 'xFlat':
          mult *= XA(1.5);
          break;
        case 'growWave':
          on = p.g > 0;
          if (!on) need = '波を越えると育つ';
          mult *= 1 + 0.25 * p.g;
          break;
        case 'lastCast':
          on = ctx.castsLeft === 1;
          if (!on) need = `あと ${ctx.castsLeft - 1} 手後`;
          if (on) mult *= XA(3);
          break;
        case 'goldKill':
          on = false;
          need = '倒すと ¥';
          break;
      }
    if (detail) steps.push({ label: p.lv > 1 ? `${d.name} 段${p.lv}` : d.name, slot: i, chips, mult, on, need });
  });
  return { el, chips, mult, dmg: Math.floor(chips * mult), steps };
}

/** ダメージを撃ち始めの敵から右へ流す（右の端の次は左の端）。苦手の敵には ×2。enemies を書き換える */
export function applyDamage(enemies: Enemy[], aim: number, dmg: number, el: El): { id: number; dmg: number; weak: boolean; kill: boolean }[] {
  const hits: { id: number; dmg: number; weak: boolean; kill: boolean }[] = [];
  let d = dmg;
  const n = enemies.length;
  for (let k = 0; k < n && d > 0; k++) {
    const e = enemies[(aim + k) % n];
    if (e.hp <= 0) continue;
    const weak = TUNE.weak === 1 && e.weak === el;
    const f = weak ? TUNE.weakMul : 1;
    if (d * f >= e.hp) {
      hits.push({ id: e.id, dmg: e.hp, weak, kill: true });
      d -= e.hp / f;
      e.hp = 0;
    } else {
      hits.push({ id: e.id, dmg: d * f, weak, kill: false });
      e.hp -= d * f;
      d = 0;
    }
  }
  return hits;
}

/** 店の品の数（v0.2.0: 店に来た時の手持ち ¥goldOffer ごとに +1）。引き直しは引き直した後の手持ちで数える */
export function offerCount(gold: number): number {
  if (!TUNE.goldOffer) return TUNE.offers;
  return Math.min(TUNE.maxOffers, TUNE.offers + Math.floor(Math.max(0, gold) / TUNE.goldOffer));
}

export function waveHp(w: number): number {
  const base = TUNE.hp0 * Math.pow(TUNE.hpGrow, w);
  return Math.round(w === TUNE.waves - 1 ? base * TUNE.bossMul : base);
}

const SHAPE_W: Record<Exclude<EnemyShape, 'boss'>, number> = { grunt: 1, runner: 0.7, archer: 0.9, brute: 1.6 };
const SHAPES = Object.keys(SHAPE_W) as Exclude<EnemyShape, 'boss'>[];

function emptyMetrics(waves: number): Metrics {
  return {
    score: 0,
    wavesCleared: 0,
    maxHit: 0,
    totalDmg: 0,
    kills: 0,
    casts: 0,
    discards: 0,
    interest: 0,
    spent: 0,
    bought: 0,
    merges: 0,
    boosts: 0,
    sold: 0,
    rerolls: 0,
    moves: 0,
    castsLeftByWave: Array(waves).fill(-1),
    maxHitByWave: Array(waves).fill(0),
    firstXWave: -1,
    weakHits: 0,
    hits: 0,
    slept: 0,
  };
}

export class Game {
  readonly seed: number;
  private rng: Rng;
  private s: GameState;
  private deck: Card[] = [];
  private uid = 1;

  constructor(seed: number) {
    this.seed = seed;
    this.rng = mulberry32(seed * 7919 + 13);
    this.s = {
      seed,
      tick: 0,
      phase: 'battle',
      wave: 0,
      waves: TUNE.waves,
      boss: false,
      hand: [],
      picked: [],
      deckLeft: 0,
      castsLeft: TUNE.casts,
      discardsLeft: TUNE.discards,
      stoke: 0,
      enemies: [],
      aim: 0,
      parts: [],
      gold: TUNE.gold0,
      offers: [],
      boost: null,
      lv: { el: [0, 0, 0], same: 0, run: 0 },
      rerollCost: TUNE.reroll0,
      nextHp: 0,
      waveHp: 0,
      last: null,
      preview: null,
      events: [],
      over: false,
      won: false,
      metrics: emptyMetrics(TUNE.waves),
    };
    this.startWave();
    this.s.events = [];
  }

  get over(): boolean {
    return this.s.over;
  }
  /** 描画用（複製しない。書き換えないこと） */
  peek(): GameState {
    return this.s;
  }
  getState(): GameState {
    return JSON.parse(JSON.stringify(this.s));
  }

  ctx(): CastCtx {
    const e = this.s.enemies[this.s.aim];
    return { castsLeft: this.s.castsLeft, discardsLeft: this.s.discardsLeft, gold: this.s.gold, boss: this.s.boss, lv: this.s.lv, aimWeak: e ? e.weak : 0, stoke: this.s.stoke };
  }

  private ev(e: GameEvent): void {
    this.s.events.push(e);
  }

  private startWave(): void {
    const s = this.s;
    s.phase = 'battle';
    s.boss = s.wave === TUNE.waves - 1;
    s.castsLeft = TUNE.casts;
    s.discardsLeft = TUNE.discards;
    s.stoke = 0;
    s.picked = [];
    s.last = null;
    const total = waveHp(s.wave);
    s.waveHp = total;
    const es: Enemy[] = [];
    if (s.boss) {
      const ws = [0.2, 0.6, 0.2];
      ws.forEach((w, i) => {
        const hp = Math.round(total * w);
        es.push({ id: s.wave * 10 + i, shape: i === 1 ? 'boss' : 'brute', hp, max: hp, weak: randInt(this.rng, 3) as El });
      });
    } else {
      const shapes = Array.from({ length: ROW }, () => SHAPES[randInt(this.rng, SHAPES.length)]);
      const jit = shapes.map((sh) => SHAPE_W[sh] * (0.8 + 0.4 * this.rng()));
      const sum = jit.reduce((a, b) => a + b, 0);
      shapes.forEach((sh, i) => {
        const hp = Math.max(1, Math.round((total * jit[i]) / sum));
        es.push({ id: s.wave * 10 + i, shape: sh, hp, max: hp, weak: randInt(this.rng, 3) as El });
      });
    }
    s.enemies = es;
    s.aim = 0;
    // 山札 30 枚（3 属性 × 1〜10）を混ぜて 8 枚引く
    const deck: Card[] = [];
    for (const el of [0, 1, 2] as El[]) for (let v = 1; v <= 10; v++) deck.push({ id: el * 10 + v, el, v });
    for (let i = deck.length - 1; i > 0; i--) {
      const j = randInt(this.rng, i + 1);
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    this.deck = deck;
    s.hand = [];
    this.draw();
    this.ev({ t: 'wave', wave: s.wave, boss: s.boss });
    this.updatePreview();
  }

  private draw(): void {
    const s = this.s;
    while (s.hand.length < HAND && this.deck.length) s.hand.push(this.deck.pop()!);
    s.deckLeft = this.deck.length;
  }

  private updatePreview(): void {
    const s = this.s;
    s.preview = s.phase === 'battle' && s.picked.length ? evalCast(s.picked.map((i) => s.hand[i]), s.parts, this.ctx()) : null;
  }

  private rollOffers(): void {
    const s = this.s;
    const kinds = PART_KINDS.filter((k) => TUNE.xParts === 1 || PART_DEFS[k].cat !== 'x');
    const wt = (k: (typeof kinds)[number]) => PART_DEFS[k].weight * (PART_DEFS[k].cat === 'x' ? TUNE.xWeight : 1);
    const tot = kinds.reduce((a, k) => a + wt(k), 0);
    s.offers = [];
    const n = offerCount(s.gold);
    for (let i = 0; i < n; i++) {
      let r = this.rng() * tot;
      let kind = kinds[0];
      for (const k of kinds) {
        r -= wt(k);
        if (r < 0) {
          kind = k;
          break;
        }
      }
      const el = randInt(this.rng, 3) as El;
      const o: Offer = { kind, el: PART_DEFS[kind].el ? el : 0, cost: PART_DEFS[kind].cost, sold: false };
      s.offers.push(o);
    }
    const bk = (['el', 'el', 'same', 'run'] as const)[randInt(this.rng, 4)];
    s.boost = { kind: bk, el: randInt(this.rng, 3) as El, cost: TUNE.boostCost, sold: false };
  }

  private finish(won: boolean): void {
    const s = this.s;
    s.over = true;
    s.won = won;
    s.phase = 'over';
    const m = s.metrics;
    if (won) m.score = TUNE.waves;
    else {
      const left = s.enemies.reduce((a, e) => a + e.hp, 0);
      m.score = m.wavesCleared + Math.max(0, Math.min(0.999, 1 - left / s.waveHp));
    }
    this.ev({ t: 'over', won });
  }

  private doCast(idx: number[]): void {
    const s = this.s;
    const pick = [...new Set(idx)].filter((i) => i >= 0 && i < s.hand.length).slice(0, MAX_PICK);
    if (!pick.length || s.castsLeft <= 0) return;
    const cards = pick.map((i) => s.hand[i]);
    const r = evalCast(cards, s.parts, this.ctx());
    const hits = applyDamage(s.enemies, s.aim, r.dmg, r.el);
    const kills = hits.filter((h) => h.kill).length;
    const m = s.metrics;
    m.casts++;
    m.maxHit = Math.max(m.maxHit, r.dmg);
    m.maxHitByWave[s.wave] = Math.max(m.maxHitByWave[s.wave], r.dmg);
    m.totalDmg += r.dmg;
    m.kills += kills;
    m.hits += hits.length;
    m.weakHits += hits.filter((h) => h.weak).length;
    if (s.boss && TUNE.bossSleep && s.parts.length) m.slept++;
    for (const p of s.parts) {
      if (p.kind === 'growKill') p.g += kills * p.lv;
      if (p.kind === 'goldKill' && kills) {
        s.gold += kills * p.lv;
        this.ev({ t: 'gold', n: kills * p.lv });
      }
    }
    const log: CastLog = { ...r, cards, hits, kills, wave: s.wave, castNo: TUNE.casts - s.castsLeft + 1, stoke: s.stoke };
    s.stoke = 0;
    s.last = log;
    s.castsLeft--;
    s.hand = s.hand.filter((_, i) => !pick.includes(i));
    s.picked = [];
    this.draw();
    // 撃ち始めが倒れていたら次の生きている敵へ
    if (s.enemies[s.aim]?.hp <= 0) {
      const n = s.enemies.length;
      for (let k = 1; k <= n; k++) if (s.enemies[(s.aim + k) % n].hp > 0) {
        s.aim = (s.aim + k) % n;
        break;
      }
    }
    this.ev({ t: 'cast', log });
    if (s.enemies.every((e) => e.hp <= 0)) this.clearWave();
    // 手数が尽きた・札が尽きた（山札も手札も空）なら負け
    else if (s.castsLeft <= 0 || s.hand.length === 0) this.finish(false);
  }

  private clearWave(): void {
    const s = this.s;
    const m = s.metrics;
    m.castsLeftByWave[s.wave] = s.castsLeft;
    m.wavesCleared++;
    if (s.wave >= TUNE.waves - 1) {
      this.finish(true);
      return;
    }
    const interest = TUNE.interest ? Math.min(TUNE.intCap, Math.floor(Math.max(0, s.gold) / TUNE.intStep)) : 0;
    const reward = TUNE.reward + TUNE.perCast * s.castsLeft + TUNE.perDiscard * s.discardsLeft;
    s.gold += interest + reward;
    m.interest += interest;
    if (TUNE.hoardX > 0) for (const p of s.parts) if (p.kind === 'hoard') p.g += interest * p.lv;
    this.ev({ t: 'clear', wave: s.wave, reward, interest, castsLeft: s.castsLeft });
    s.phase = 'shop';
    s.picked = [];
    s.preview = null;
    s.rerollCost = TUNE.reroll0;
    s.nextHp = waveHp(s.wave + 1);
    this.rollOffers();
  }

  private doDiscard(idx: number[]): void {
    const s = this.s;
    const pick = [...new Set(idx)].filter((i) => i >= 0 && i < s.hand.length).slice(0, MAX_PICK);
    if (!pick.length || s.discardsLeft <= 0 || !this.deck.length) return;
    s.discardsLeft--;
    s.metrics.discards++;
    s.hand = s.hand.filter((_, i) => !pick.includes(i));
    s.picked = [];
    this.draw();
    this.ev({ t: 'discard', n: pick.length });
    if (TUNE.stokeMul > 0) {
      s.stoke += pick.length;
      this.ev({ t: 'stoke', n: pick.length, total: s.stoke });
    }
  }

  step(a: Action): void {
    const s = this.s;
    s.events = [];
    if (s.over) return;
    s.tick++;
    if (s.phase === 'battle') {
      switch (a.type) {
        case 'toggle': {
          const at = s.picked.indexOf(a.i);
          if (at >= 0) s.picked.splice(at, 1);
          else if (a.i >= 0 && a.i < s.hand.length && s.picked.length < MAX_PICK) s.picked.push(a.i);
          break;
        }
        case 'cast':
          this.doCast(s.picked);
          break;
        case 'discard':
          this.doDiscard(s.picked);
          break;
        case 'play':
          this.doCast(a.cards);
          break;
        case 'toss':
          this.doDiscard(a.cards);
          break;
        case 'aim':
          if (s.enemies[a.i] && s.enemies[a.i].hp > 0) s.aim = a.i;
          break;
      }
    } else if (s.phase === 'shop') {
      const m = s.metrics;
      switch (a.type) {
        case 'buy': {
          const o = s.offers[a.i];
          if (!o || o.sold || s.gold < o.cost) break;
          const same = s.parts.findIndex((p) => p.kind === o.kind && p.el === o.el);
          if (same < 0 && s.parts.length >= SLOTS) break;
          s.gold -= o.cost;
          o.sold = true;
          if (same >= 0) {
            s.parts[same].lv++;
            s.parts[same].paid += o.cost;
            m.merges++;
          } else s.parts.push({ uid: this.uid++, kind: o.kind, el: o.el, g: 0, paid: o.cost, lv: 1 });
          m.spent += o.cost;
          m.bought++;
          if (PART_DEFS[o.kind].cat === 'x' && m.firstXWave < 0) m.firstXWave = s.wave + 1;
          this.ev({ t: 'buy', kind: o.kind, slot: same >= 0 ? same : s.parts.length - 1, merged: same >= 0 });
          break;
        }
        case 'boost': {
          const b = s.boost;
          if (!b || b.sold || s.gold < b.cost) break;
          s.gold -= b.cost;
          b.sold = true;
          if (b.kind === 'el') s.lv.el[b.el]++;
          else if (b.kind === 'same') s.lv.same++;
          else s.lv.run++;
          m.spent += b.cost;
          m.boosts++;
          this.ev({ t: 'boost', kind: b.kind, el: b.el });
          break;
        }
        case 'sell': {
          const p = s.parts[a.i];
          if (!p) break;
          const g = Math.floor(p.paid / 2);
          s.gold += g;
          s.parts.splice(a.i, 1);
          m.sold++;
          this.ev({ t: 'sell', kind: p.kind, gold: g });
          break;
        }
        case 'reroll':
          if (s.gold < s.rerollCost) break;
          s.gold -= s.rerollCost;
          m.spent += s.rerollCost;
          m.rerolls++;
          this.ev({ t: 'reroll', cost: s.rerollCost });
          s.rerollCost++;
          this.rollOffers();
          break;
        case 'leave':
          s.wave++;
          for (const p of s.parts) if (p.kind === 'growWave') p.g += p.lv;
          this.startWave();
          break;
      }
    }
    // 並べ替えは戦いの間でも店でもできる（撃つ前に並べ直す）
    if ((a.type === 'moveLeft' || a.type === 'moveRight') && s.phase !== 'over') {
      const i = a.type === 'moveLeft' ? a.i : a.i + 1;
      if (i >= 1 && i < s.parts.length) {
        [s.parts[i - 1], s.parts[i]] = [s.parts[i], s.parts[i - 1]];
        s.metrics.moves++;
        if (a.type === 'moveLeft') this.ev({ t: 'move', from: i, to: i - 1 });
        else this.ev({ t: 'move', from: i - 1, to: i });
      }
    }
    this.updatePreview();
  }
}
