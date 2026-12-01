/**
 * 044-building-rainring のヘッドレス自動プレイ（042-building-shiftring v0.3.0 の simulate をフォーク）。描画なしで core を回し、バランス指標を出す。
 *
 * 使い方（games/044-building-rainring で）:
 *   npm run simulate                                  … 15戦略×4セル（向き 固定・見える × 天気 still・rain、地盤はいつも辺ごとに違う mixed）×20シードの要約
 *   npm run simulate -- --weather rainHidden          … 雨が夜まで見えない対照
 *   npm run simulate -- --weather still --ground rock … 042 と同じ条件（weather=still は 042 と全く同じ結果）
 *   npm run simulate -- --p02Cover 1                  … p02 も来る辺の2本の後で雨の辺を支える（v0.2.0 の比較）
 *   npm run simulate -- --p02Mid 1                    … p02 に「来る辺の真ん中だけは上限まで」を足す（v0.3.0 の比較）
 *   npm run simulate -- --seeds 80 --seedFrom 81      … シード81〜160
 *   npm run simulate -- --mode seen --ground marsh    … 条件を絞る（カンマ区切りで複数可）
 *   npm run simulate -- --strat shift,weaveAlt        … 戦略を絞る
 *   npm run simulate -- --tune beamMax=3              … TUNE を上書き
 *   npm run simulate -- --runs > a.jsonl              … 各ランを JSON 行で出す（並列に回して後でまとめる用）
 *   npm run simulate -- --fromRuns a.jsonl,b.jsonl    … 保存したランを読んで要約だけ出す（シードの組ごとに --label で分けられる）
 *   npm run simulate -- --json                        … 要約を JSON で出す
 *   npm run simulate -- --brief                       … セルごとに1行の要約
 *   npm run simulate -- --removal never               … 全戦略で梁を外さない（架け替えの得を測る対照。v0.2.0 から梁の無い塔は上限で止める）
 *   npm run simulate -- --holdOver                    … 全戦略で上限を超える段を積まない（比較用）
 *
 * 判定（仕様書「AI評価の観点」、040/041 の cells 集計を移植）: セルごとに総当たり（同じシードで score が上なら勝ち、過半数のシードで勝てば「勝ち越し」）。
 * 全勝 = 他の全戦略に勝ち越し。僅差の全勝 = 全勝で1〜2位の差1%未満、大差の全勝 = 全勝で差3%以上。差3%以内のセルも数える。
 * 同じシードで全く同じ score の並びになる戦略（例: fixed では shift と weaveFirst）はセルの中で先の1つだけ残す。
 * 042 新規: 「向きを見て架け替える型」（shift）と「向きを動かさない型」（weaveFirst・weaveAlt・spireAll・tall）の最良との差、架け替えた梁の数。
 */
import { Game, PLOTS, TUNE, setTune, MODES, WEATHERS, slenderOf, sidePlots, sideEdges, type Tune } from '../src/core/game';
import type { Action, GameState, Ground, ShiftMode, Weather } from '../src/core/types';

type Task = { k: 'raise'; plot: number; to: number } | { k: 'beam'; edge: number; h: number };

/** 梁の材が足りない時に、どの梁を外してよいか: any=どれでも（折れない梁を先に）、safe=外しても上限を超える塔が出ない梁だけ、never=外さない */
type Removal = 'any' | 'safe' | 'never';
/** 計画に渡す辺: live=いま分かっている一番新しい向き（昼は次の夜の辺、見えなければ前の夜の辺）、first=最初に分かった辺のまま、none=向きを見ない */
type Look = 'live' | 'first' | 'none';

export interface Persona {
  name: string;
  look: Look;
  removal: Removal;
  /** 辺 k（-1=まだ分からない）と台座ごとの自由長の上限 Ls（長さ8、v0.3.0）から建てる順番を作る */
  plan: (k: number, Ls: number[]) => Task[];
  /** 梁の耐久がこの割合を下回ったら架け直す（修理） */
  repair: number;
  /** v0.2.0: 積むと自由長の上限を超える段は積まない（梁が架かるまで上限で止める）。p02 と `--removal never` の対照で使う */
  holdOver?: boolean;
  /** 044: 雨を見る（計画・上限で止める・外す梁の判定に次の夜の上限 nextLimit を使う。見ない型は雨の無い上限 base を使う） */
  rain?: boolean;
  /** 044: 雨の辺を梁で支える（次の夜に上限を超える塔があれば、その塔の梁を先に架ける） */
  cover?: boolean;
  /** 044: 支えは計画の最初の梁 coverAfter 本が架かってから（0=いつでも先に） */
  coverAfter?: number;
}

const ALL = [0, 1, 2, 3, 4, 5, 6, 7];
const ALT = [0, 2, 4, 6];
const cap = (h: number) => Math.min(TUNE.maxH, h);
/**
 * v0.3.0: 計画は台座ごとの上限 Ls（長さ8）を受け取る。高さは「上限の何倍」の関数 (L) => 高さ で書き、台座ごとに評価する
 * （地盤が一様なら v0.2.0 と同じタスク列になる）
 */
type HF = (L: number) => number;
const c = (n: number): HF => () => n;
const x1: HF = (L) => L;
const x2: HF = (L) => 2 * L;
/** plots を下から1段ずつ順に積む（段 h ごとに plots を回る）。各台座は from(L) より上、to(L) まで */
function rr(Ls: number[], plots: number[], from: HF, to: HF): Task[] {
  const out: Task[] = [];
  const hi = Math.max(...plots.map((p) => cap(to(Ls[p]))));
  for (let h = 1; h <= hi; h++) for (const p of plots) if (h > from(Ls[p]) && h <= cap(to(Ls[p]))) out.push({ k: 'raise', plot: p, to: h });
  return out;
}
/** 梁の高さ = 両端の台座の hf(L) の小さい方 */
function beams(Ls: number[], edges: number[], hf: HF): Task[] {
  return edges.map((e) => ({ k: 'beam', edge: e, h: cap(Math.min(hf(Ls[e]), hf(Ls[(e + 1) % 8]))) }) as Task);
}
/** 来る辺を編む計画（shift・weaveFirst・towerFirst の芯）: 来る辺の3台座を上限→2辺に梁→上限の2倍→梁→残りを上限→来る辺を最高まで */
function weaveSide(k: number, Ls: number[]): Task[] {
  if (k < 0) return rr(Ls, ALL, c(0), x1);
  const F = sidePlots(k);
  const E = sideEdges(k);
  return [...rr(Ls, F, c(0), x1), ...beams(Ls, E, x1), ...rr(Ls, F, x1, x2), ...beams(Ls, E, x2), ...rr(Ls, ALL, c(0), x1), ...rr(Ls, F, x2, c(12))];
}
const weaveAltPlan = (Ls: number[]): Task[] => [
  ...rr(Ls, ALL, c(0), x1),
  ...beams(Ls, ALT, x1),
  ...rr(Ls, ALL, x1, x2),
  ...beams(Ls, ALT, x2),
  ...rr(Ls, ALL, x2, c(12)),
];

/** 044 v0.3.0: p01Dodge の計画（大塔の台座 c を上限の高い方へ寄せる。c が来る辺の真ん中なら p01 と同じタスク列） */
function p01DodgePlan(k: number, Ls: number[]): Task[] {
  if (k < 0) return rr(Ls, ALL, c(0), x1);
  const [a, m, b] = sidePlots(k);
  let big = m;
  // 来る辺の真ん中が雨か湿地（上限3以下）の時だけ寄せる
  if (Ls[m] <= TUNE.rainLimit) for (const p of [a, b, (a + 7) % 8, (b + 1) % 8]) if (Ls[p] > Ls[big]) big = p;
  const nb = [(big + 7) % 8, (big + 1) % 8];
  const ce = [(big + 7) % 8, big];
  const E = sideEdges(k);
  return [
    ...rr(Ls, [...nb, big], c(0), x1),
    ...beams(Ls, ce, x1),
    ...rr(Ls, [a, m, b], c(0), x1),
    ...beams(Ls, E, x1),
    ...rr(Ls, [big], x1, x2),
    ...rr(Ls, ALL, c(0), x1),
    ...rr(Ls, nb, x1, x2),
    ...beams(Ls, ce, x2),
    ...rr(Ls, [big], x2, c(12)),
  ];
}

/** v0.3.0: p02 の「来る辺の真ん中だけは上限まで積む」（--p02Mid 1 で比較） */
let P02_MID = 0;

/** 戦略の一覧（v0.1.0） */
export const PERSONAS: Persona[] = [
  /** 向きを見て架け替える: 次の夜の辺を編む。材が足りなければ前の辺の梁を外して架け替える（折れない梁を先に外す） */
  { name: 'shift', look: 'live', removal: 'any', repair: 0.5, plan: weaveSide },
  /** 塔が先で梁は後: 全台座を上限まで積んでから、次の夜の辺を編む（架け替えもする） */
  { name: 'towerFirst', look: 'live', removal: 'any', repair: 0.5, plan: (k, Ls) => [...rr(Ls, ALL, c(0), x1), ...weaveSide(k, Ls)] },
  /** 最初の辺だけを編む（固定の向きの最良の型の候補）: 最初に分かった辺を編み、梁は動かさない */
  { name: 'weaveFirst', look: 'first', removal: 'never', repair: 0.5, plan: weaveSide },
  /** 全部編む（材4本で全塔に1本ずつ）: 全台座を上限→1辺おきの4辺に梁→全部を上限の2倍→梁→最高まで。向きを見ない */
  { name: 'weaveAlt', look: 'none', removal: 'never', repair: 0.5, plan: (_k, Ls) => weaveAltPlan(Ls) },
  /**
   * 1本おきに編み、来る辺を先に・余った材で来る辺を塞ぐ（向きを見て架け替える型の2つ目）: 行き着く形は weaveAlt と同じだが、
   * 次の夜の辺の3台座を先に積み、材が beamMax−4 本余る分を来る辺のもう1辺に架ける。向きが変わればその梁を外して新しい辺へ（両端の塔は1本おきの梁で支えたまま）
   */
  {
    name: 'altShift',
    look: 'live',
    removal: 'any',
    repair: 0.5,
    plan: (k, Ls) => {
      if (k < 0) return weaveAltPlan(Ls);
      const F = sidePlots(k);
      const E = sideEdges(k);
      return [
        ...rr(Ls, F, c(0), x1),
        ...beams(Ls, E, x1),
        ...rr(Ls, ALL, c(0), x1),
        ...beams(Ls, ALT, x1),
        ...rr(Ls, F, x1, x2),
        ...beams(Ls, E, x2),
        ...rr(Ls, ALL, x1, x2),
        ...beams(Ls, ALT, x2),
        ...rr(Ls, F, x2, c(12)),
        ...rr(Ls, ALL, x2, c(12)),
      ];
    },
  },
  /** 梁なしの全基: 全台座を上限まで */
  { name: 'spireAll', look: 'none', removal: 'never', repair: 0.5, plan: (_k, Ls) => rr(Ls, ALL, c(0), x1) },
  /** 梁なしで上限を超える: 全台座を上限+2（突風で折れうる、折れたら積み直す） */
  { name: 'tall', look: 'none', removal: 'never', repair: 0.5, plan: (_k, Ls) => rr(Ls, ALL, c(0), (L) => L + 2) },
  /**
   * P01（野望型）: 来る辺の真ん中に1本の大塔。両隣を上限→梁→真ん中を上限の2倍→残りを上限→両隣も2倍→梁→真ん中を最高まで。
   * 向きが変わればそちらへ架け替える（折れてもよい）
   */
  {
    name: 'p01',
    look: 'live',
    removal: 'any',
    repair: 0.5,
    plan: (k, Ls) => {
      if (k < 0) return rr(Ls, ALL, c(0), x1);
      const [a, m, b] = sidePlots(k);
      const E = sideEdges(k);
      return [
        ...rr(Ls, [a, b, m], c(0), x1),
        ...beams(Ls, E, x1),
        ...rr(Ls, [m], x1, x2),
        ...rr(Ls, ALL, c(0), x1),
        ...rr(Ls, [a, b], x1, x2),
        ...beams(Ls, E, x2),
        ...rr(Ls, [m], x2, c(12)),
      ];
    },
  },
  /**
   * P02（あき型）: 上限の1段下（折れない）で全部→来る辺に梁→来る辺を少しずつ。修理は早め。
   * 架け替えは「外しても折れない梁」だけ。--p02Mid 1 で「来る辺の真ん中だけは上限まで」を先に足す（v0.3.0 の比較）
   */
  {
    name: 'p02',
    look: 'live',
    removal: 'safe',
    repair: 0.7,
    holdOver: true,
    /** 044: あき型は雨を見る（雨の夜に上限を超える段は積まない） */
    rain: true,
    plan: (k, Ls) => {
      const m: HF = (L) => L - 1;
      if (k < 0) return rr(Ls, ALL, c(0), m);
      const F = sidePlots(k);
      const E = sideEdges(k);
      // --p02Mid 1: 来る辺の真ん中だけは先に上限まで。--p02Mid 2: 来る辺の3台座は上限まで（他は1段下）
      const mid: Task[] = P02_MID === 1 ? rr(Ls, [F[1]], c(0), x1) : P02_MID === 2 ? rr(Ls, F, c(0), x1) : [];
      return [
        ...mid,
        ...rr(Ls, ALL, c(0), m),
        ...beams(Ls, E, m),
        ...rr(Ls, F, m, (L) => 2 * (L - 1)),
        ...beams(Ls, E, (L) => 2 * (L - 1)),
        ...rr(Ls, F, (L) => 2 * (L - 1), (L) => 3 * (L - 1)),
        ...beams(Ls, E, (L) => 3 * (L - 1)),
      ];
    },
  },
  /**
   * 地盤を見て型を替える（v0.3.0）: 来る辺の真ん中の台座の上限が湿地（3）以下なら altShift、岩・土なら p01 の計画。
   * 辺ごとに地盤が違う条件で「夜ごとに最良の手が変わる」を拾えるかを測る（一様な地盤では altShift か p01 と同じ動き）
   */
  {
    name: 'groundShift',
    look: 'live',
    removal: 'any',
    repair: 0.5,
    /** 044: 雨を見て型を選ぶ（来る辺に雨なら上限3＝altShift）。支えはしない＝早見表の検出器 */
    rain: true,
    plan: (k, Ls) => (k >= 0 && Ls[sidePlots(k)[1]] > TUNE.slenderMarsh ? PERSONAS_BY.p01 : PERSONAS_BY.altShift).plan(k, Ls),
  },
  /**
   * 044: その夜の辺と地盤で毎夜配り直す（雨を見る shift）。次の夜の上限（雨の辺は3）で計画し、
   * 雨で上限を超える塔があれば、その塔の梁を先に架けて支える（材が足りなければ要らない梁を外す）
   */
  { name: 'rainShift', look: 'live', removal: 'any', repair: 0.5, rain: true, cover: true, plan: weaveSide },
  /**
   * 044 v0.2.0 P01（野望型）の雨版: p01 の大塔の計画を次の夜の上限（雨を見る）で立て、来る辺の2本の後で雨の辺を支える
   */
  { name: 'p01Rain', look: 'live', removal: 'any', repair: 0.5, rain: true, cover: true, coverAfter: 2, plan: (k, Ls) => PERSONAS_BY.p01.plan(k, Ls) },
  /**
   * 044 v0.3.0 P01（野望型）の雨よけ: 大塔を来る辺の真ん中→両端の角→隣の辺の真ん中の順で、次の夜の上限が一番高い台座に置く
   * （来る辺の真ん中が雨か湿地＝上限3以下の時だけ、雨の来ない近くの台座へ寄せる）。大塔の両側の梁と来る辺の2本を架け、支えは来る辺の2本の後。
   * 来る辺の真ん中の上限が4以上なら p01Rain と同じ動き
   */
  { name: 'p01Dodge', look: 'live', removal: 'any', repair: 0.5, rain: true, cover: true, coverAfter: 2, plan: p01DodgePlan },
  /** 044: rainShift の支えを「来る辺の最初の2本の梁の後」にした型 */
  { name: 'rainLate', look: 'live', removal: 'any', repair: 0.5, rain: true, cover: true, coverAfter: 2, plan: weaveSide },
  /** 044: 雨を見る altShift（1本おきの4辺＋余った1本。雨の辺に上限を超える塔があれば余りの1本をそちらへ） */
  { name: 'rainAlt', look: 'live', removal: 'any', repair: 0.5, rain: true, cover: true, plan: (k, Ls) => PERSONAS_BY.altShift.plan(k, Ls) },
  /** 対照群: 何も建てない */
  { name: 'bare', look: 'none', removal: 'never', repair: 0.5, plan: () => [] },
];

const PERSONAS_BY: Record<string, Persona> = Object.fromEntries(PERSONAS.map((p) => [p.name, p]));

/** 計画の正規形: 前に同じタスクがある重複を除く（ボットは最初の未完了タスクを選ぶので、後ろの重複は決して先に選ばれない＝動きは同じ） */
export function normPlan(tasks: Task[]): Task[] {
  const seen = new Set<string>();
  return tasks.filter((t) => {
    const k = JSON.stringify(t);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** 梁 edge を外した後、両端の塔の上限超えの段数の合計（Ls=見ている上限） */
function overAfterRemoval(s: GameState, edge: number, Ls: number[]): number {
  const b = s.beams[edge];
  let over = 0;
  for (const ti of [b.a, b.b]) {
    let top = 0;
    for (const o of s.beams) if (o.edge !== edge && o.h > 0 && (o.a === ti || o.b === ti)) top = Math.max(top, o.h);
    over += Math.max(0, s.towers[ti].h - top - Ls[ti]);
  }
  return over;
}

type Step = { k: 'raise'; plot: number } | { k: 'beam'; edge: number } | { k: 'unbeam'; edge: number };

export class Bot {
  private cacheK = '';
  private tasks: Task[] = [];
  private firstSide = -1;
  constructor(readonly persona: Persona) {}

  private target(s: GameState): number {
    const known = s.night ? s.side : s.nextSide >= 0 ? s.nextSide : s.side;
    if (this.firstSide < 0 && known >= 0) this.firstSide = known;
    if (this.persona.look === 'none') return -1;
    if (this.persona.look === 'first') return this.firstSide;
    return known;
  }

  private done(s: GameState, t: Task): boolean {
    if (t.k === 'raise') return s.towers[t.plot].h >= t.to;
    const b = s.beams[t.edge];
    const bh = Math.min(s.towers[b.a].h, s.towers[b.b].h);
    if (bh < t.h) return true; // 前提の塔が足りない（前のタスクが先に来る）
    return b.h >= t.h && b.hp >= this.persona.repair * b.maxHp;
  }

  /** 材が足りない時に外す梁（無ければ -1） */
  /** 044: 見ている上限（雨を見る型は次の夜の上限、見ない型は雨の無い上限） */
  private lims(s: GameState): number[] {
    return s.towers.map((t) => (this.persona.rain ? t.nextLimit : t.base));
  }

  /** 044: 雨の辺を支える梁（次の夜に上限を超える塔の超えを一番減らす辺、無ければ -1） */
  private coverEdge(s: GameState, Ls: number[]): number {
    let best = -1;
    let bestGain = 0;
    for (const b of s.beams) {
      const bh = Math.min(s.towers[b.a].h, s.towers[b.b].h);
      if (bh <= b.h) continue;
      let gain = 0;
      for (const ti of [b.a, b.b]) {
        const t = s.towers[ti];
        // 雨で上限が下がる塔だけ（雨の無い夜の上限超えは計画どおりに積む途中）
        if (Ls[ti] >= t.base) continue;
        gain += Math.max(0, t.h - t.beamTop - Ls[ti]) - Math.max(0, t.h - Math.max(t.beamTop, bh) - Ls[ti]);
      }
      if (gain > bestGain) {
        bestGain = gain;
        best = b.edge;
      }
    }
    return best;
  }

  private pickRemoval(s: GameState, keep: Set<number>): number {
    if (this.persona.removal === 'never') return -1;
    let best = -1;
    let bestKey = Infinity;
    for (const b of s.beams) {
      if (b.h <= 0 || keep.has(b.edge)) continue;
      const over = overAfterRemoval(s, b.edge, this.lims(s));
      if (this.persona.removal === 'safe' && over > 0) continue;
      const key = over * 100 + b.h;
      if (key < bestKey) {
        bestKey = key;
        best = b.edge;
      }
    }
    return best;
  }

  /** 次にする作業（無ければ null） */
  private nextStep(s: GameState): Step | null {
    const k = this.target(s);
    const Ls = this.lims(s);
    const key = `${k}|${Ls.join(',')}`;
    if (key !== this.cacheK) {
      this.tasks = normPlan(this.persona.plan(k, Ls));
      this.cacheK = key;
    }
    const keep = new Set<number>();
    for (const t of this.tasks) if (t.k === 'beam') keep.add(t.edge);
    // 044: 雨の辺を支える梁（上限を超える塔の梁）。coverAfter 本の計画の梁より後
    let ci = 0;
    if (this.persona.cover && this.persona.coverAfter) {
      let nb = 0;
      ci = this.tasks.length;
      for (let i = 0; i < this.tasks.length; i++)
        if (this.tasks[i].k === 'beam' && ++nb >= this.persona.coverAfter) {
          ci = i + 1;
          break;
        }
    }
    let coverTried = !this.persona.cover;
    const tryCover = (): Step | null => {
      coverTried = true;
      const ce = this.coverEdge(s, Ls);
      if (ce < 0) return null;
      keep.add(ce);
      const b = s.beams[ce];
      if (b.h > 0 || s.beamsUp < s.beamMax) return { k: 'beam', edge: ce };
      const rm = this.pickRemoval(s, keep);
      return rm >= 0 ? { k: 'unbeam', edge: rm } : null;
    };
    for (let i = 0; i < this.tasks.length; i++) {
      const t = this.tasks[i];
      if (!coverTried && i >= ci) {
        const st = tryCover();
        if (st) return st;
      }
      if (this.done(s, t)) continue;
      if (t.k === 'raise') {
        const tw = s.towers[t.plot];
        if (this.persona.holdOver && tw.h + 1 - tw.beamTop > Ls[t.plot]) continue;
        return { k: 'raise', plot: t.plot };
      }
      const b = s.beams[t.edge];
      if (b.h > 0 || s.beamsUp < s.beamMax) return { k: 'beam', edge: t.edge };
      const rm = this.pickRemoval(s, keep);
      if (rm >= 0) return { k: 'unbeam', edge: rm };
      // 材が無く外せる梁も無い: このタスクは飛ばす
    }
    if (!coverTried) return tryCover();
    return null;
  }

  decide(s: GameState): Action {
    const p = s.player;
    const st = this.nextStep(s);
    if (p.busy > 0 || !st) return { type: 'wait' };
    let plot: number;
    let cost = 0;
    if (st.k === 'raise') {
      plot = st.plot;
      cost = TUNE.raiseBase + TUNE.raisePerH * (s.towers[st.plot].h + 1);
    } else {
      const b = s.beams[st.edge];
      plot = b.a;
      if (st.k === 'beam') cost = TUNE.beamBase + TUNE.beamPerH * Math.min(s.towers[b.a].h, s.towers[b.b].h);
    }
    const [px, py] = PLOTS[plot];
    const dx = px - p.x;
    const dy = py - p.y;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
      if (p.moveCd > 0) return { type: 'wait' };
      if (Math.abs(dx) > 1) return { type: 'move', dir: dx > 0 ? 'right' : 'left' };
      return { type: 'move', dir: dy > 0 ? 'down' : 'up' };
    }
    if (s.gold < cost) return { type: 'wait' };
    if (st.k === 'raise') return { type: 'raise' };
    return st.k === 'beam' ? { type: 'beam', side: 'cw' } : { type: 'unbeam', side: 'cw' };
  }
}

export interface RunResult {
  strat: string;
  seed: number;
  mode: ShiftMode;
  ground: Ground;
  weather: Weather;
  score: number;
  kills: number;
  leaks: number;
  fled: number;
  spent: number;
  plunder: number;
  arrowLoss: number;
  collapses: number;
  lostLevels: number;
  beamBreaks: number;
  beamsBuilt: number;
  unbeams: number;
  facedNights: number;
  shifts: number;
  heldTicks: number;
  maxH: number;
  sumH: number;
  chewed: number;
  innerTicks: number;
  rainNights: number;
  rainLost: number;
  dryNights: number;
  squeezeNights: number;
  rainBreaks: number;
  wallMissNights: number;
  coverMissNights: number;
  choseNights: number;
  label?: string;
}

export function runOne(persona: Persona, seed: number, mode: ShiftMode, ground: Ground, weather: Weather = 'still'): RunResult {
  const g = new Game(seed, { mode, ground, weather });
  const bot = new Bot(persona);
  while (!g.over) g.step(bot.decide(g.peek() as GameState));
  const m = g.peek().metrics;
  return {
    strat: persona.name,
    seed,
    mode,
    ground,
    weather,
    score: m.score,
    kills: m.kills,
    leaks: m.leaks,
    fled: m.fled,
    spent: Math.round(m.spent),
    plunder: Math.round(m.plunder),
    arrowLoss: Math.round(m.arrowLoss),
    collapses: m.collapses,
    lostLevels: m.lostLevels,
    beamBreaks: m.beamBreaks,
    beamsBuilt: m.beamsBuilt,
    unbeams: m.unbeams,
    facedNights: m.facedNights,
    shifts: m.shifts,
    heldTicks: m.heldTicks,
    maxH: m.maxH,
    sumH: m.sumH,
    chewed: m.chewed,
    innerTicks: m.innerTicks,
    rainNights: m.rainNights,
    rainLost: m.rainLost,
    dryNights: m.dryNights,
    squeezeNights: m.squeezeNights,
    rainBreaks: m.rainBreaks,
    wallMissNights: m.wallMissNights,
    coverMissNights: m.coverMissNights,
    choseNights: m.choseNights,
  };
}

/** 「大差」と「接戦」の境（3%）と「僅差」（1%） */
export const BIG_GAP = 0.03;
export const NARROW_GAP = 0.01;
/** 向きを動かさない型（「固定の向きの最良の型」の候補） */
export const FIXED_TYPES = ['weaveFirst', 'weaveAlt', 'spireAll', 'tall'];
/** 向きを見て架け替える型 */
export const LOOK_TYPES = ['shift', 'altShift', 'towerFirst', 'p01', 'p02', 'groundShift', 'rainShift', 'rainLate', 'rainAlt', 'p01Rain', 'p01Dodge'];
/** 044: 雨を見る型と見ない型 */
export const RAIN_TYPES = ['rainShift', 'rainLate', 'rainAlt', 'groundShift', 'p02', 'p01Rain', 'p01Dodge'];
export const BLIND_TYPES = ['shift', 'altShift', 'towerFirst', 'p01', 'weaveFirst', 'weaveAlt', 'spireAll', 'tall'];

export interface Row {
  strat: string;
  mean: number;
  kills: number;
  leaks: number;
  spent: number;
  collapses: number;
  lostLevels: number;
  beamBreaks: number;
  unbeams: number;
  facedNights: number;
  chewed: number;
  heldTicks: number;
  rainLost: number;
  squeezeNights: number;
  wallMissNights: number;
  coverMissNights: number;
  choseNights: number;
  wins: number;
  beatenBy: string[];
  /** 同じ score の並びで除いた戦略 */
  same: string[];
}
export interface CellSummary {
  label: string;
  mode: ShiftMode;
  ground: Ground;
  weather: Weather;
  L: number;
  n: number;
  rows: Row[];
  sweep: string | null;
  bareBeats: string[];
  gap: number;
  bigSweep: string | null;
  narrowSweep: string | null;
  /** 向きを見る型の最良と向きを動かさない型の最良の差（(look − fixed) ÷ |fixed|）と名前 */
  shiftVsFixed: { look: string; best: string; diff: number; shiftWins: boolean } | null;
  /** 044: 雨を見る型の最良と見ない型の最良の差 */
  rainVsBlind: { look: string; best: string; diff: number; shiftWins: boolean } | null;
}

export function summarize(results: RunResult[], strats: string[], mode: ShiftMode, ground: Ground, label = '', weather: Weather = 'still'): CellSummary {
  const by: Record<string, Map<number, RunResult>> = {};
  for (const n of strats) by[n] = new Map();
  for (const r of results) if (r.mode === mode && r.ground === ground && (r.weather ?? 'still') === weather && by[r.strat] && (r.label ?? '') === label) by[r.strat].set(r.seed, r);
  // 同じ score の並びの戦略を除く
  const sig = new Map<string, string>();
  const same: Record<string, string[]> = {};
  const kept: string[] = [];
  for (const n of strats) {
    if (by[n].size === 0) continue;
    const k = [...by[n].entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, r]) => r.score)
      .join(',');
    const prev = sig.get(k);
    if (prev) {
      same[prev].push(n);
      continue;
    }
    sig.set(k, n);
    same[n] = [];
    kept.push(n);
  }
  const mean = (n: string, f: (r: RunResult) => number) => {
    const v = [...by[n].values()];
    return v.length ? v.reduce((a, r) => a + f(r), 0) / v.length : 0;
  };
  const beats = (a: string, b: string) => {
    let w = 0;
    let n = 0;
    for (const [seed, ra] of by[a]) {
      const rb = by[b].get(seed);
      if (!rb) continue;
      n++;
      if (ra.score > rb.score) w++;
      else if (ra.score === rb.score) w += 0.5;
    }
    return n > 0 && w > n / 2;
  };
  const rows: Row[] = kept.map((n) => {
    const others = kept.filter((o) => o !== n);
    return {
      strat: n,
      mean: mean(n, (r) => r.score),
      kills: mean(n, (r) => r.kills),
      leaks: mean(n, (r) => r.leaks),
      spent: mean(n, (r) => r.spent),
      collapses: mean(n, (r) => r.collapses),
      lostLevels: mean(n, (r) => r.lostLevels),
      beamBreaks: mean(n, (r) => r.beamBreaks),
      unbeams: mean(n, (r) => r.unbeams),
      facedNights: mean(n, (r) => r.facedNights),
      chewed: mean(n, (r) => r.chewed ?? 0),
      heldTicks: mean(n, (r) => r.heldTicks),
      rainLost: mean(n, (r) => r.rainLost ?? 0),
      squeezeNights: mean(n, (r) => r.squeezeNights ?? 0),
      wallMissNights: mean(n, (r) => r.wallMissNights ?? 0),
      coverMissNights: mean(n, (r) => r.coverMissNights ?? 0),
      choseNights: mean(n, (r) => r.choseNights ?? 0),
      wins: others.filter((o) => beats(n, o)).length,
      beatenBy: others.filter((o) => beats(o, n)),
      same: same[n],
    };
  });
  rows.sort((a, b) => b.mean - a.mean);
  const sweep = rows.find((r) => r.wins === kept.length - 1)?.strat ?? null;
  const bareBeats = kept.includes('bare') ? kept.filter((o) => o !== 'bare' && beats('bare', o)) : [];
  const m1 = rows[0]?.mean ?? 0;
  const m2 = rows[1]?.mean ?? m1;
  const gap = (m1 - m2) / Math.max(Math.abs(m1), Math.abs(m2), 1);
  const bigSweep = sweep && sweep === rows[0].strat && gap >= BIG_GAP ? sweep : null;
  const narrowSweep = sweep && gap < NARROW_GAP ? sweep : null;
  const ranked = (names: string[]) => names.filter((n) => by[n]?.size).map((n) => ({ n, m: mean(n, (r) => r.score) })).sort((a, b) => b.m - a.m);
  const vs = (A: string[], B: string[]): CellSummary['shiftVsFixed'] => {
    const fixed = ranked(B);
    const look = ranked(A);
    if (!fixed.length || !look.length) return null;
    const f = fixed[0];
    const l = look[0];
    return { look: l.n, best: f.n, diff: (l.m - f.m) / Math.max(1, Math.abs(f.m)), shiftWins: l.m >= f.m || beats(l.n, f.n) };
  };
  const shiftVsFixed = vs(LOOK_TYPES, FIXED_TYPES);
  const rainVsBlind = vs(RAIN_TYPES, BLIND_TYPES);
  const n = Math.max(0, ...Object.values(by).map((m) => m.size));
  return { label, mode, ground, weather, L: slenderOf(ground), n, rows, sweep, bareBeats, gap, bigSweep, narrowSweep, shiftVsFixed, rainVsBlind };
}

function parseArgs(argv: string[]): Record<string, string> {
  const o: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
    o[k] = v;
  }
  return o;
}

const MODE_JA: Record<string, string> = { fixed: '固定', seen: '変わる・昼に見える', hidden: '変わる・見えない' };
const G_JA: Record<string, string> = { rock: '岩', soil: '土', marsh: '湿地', mixed: '辺ごとに違う' };
const W_JA: Record<string, string> = { still: '雨なし', rain: '夜ごとに雨・昼に見える', rainHidden: '夜ごとに雨・見えない' };
const cellName = (c: CellSummary) => `${c.label ? c.label + ':' : ''}${c.mode}/${c.weather}${c.ground !== 'mixed' ? '/' + c.ground : ''}`;
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function printCells(cells: CellSummary[], header: string, brief = false): void {
  console.log(header);
  for (const c of cells) {
    if (brief) {
      const sv = c.shiftVsFixed;
      console.log(
        `${cellName(c)}  ${c.rows.slice(0, 4).map((r) => `${r.strat} ${r.mean.toFixed(0)}(崩${r.chewed.toFixed(1)}雨折${r.rainLost.toFixed(1)}外${r.unbeams.toFixed(1)}選${r.choseNights.toFixed(1)})`).join(' > ')}  全勝=${c.sweep ?? 'なし'}${c.bigSweep ? '(大差)' : c.narrowSweep ? '(僅差)' : ''} 差${pct(c.gap)}${c.rainVsBlind ? ` 雨を見る${c.rainVsBlind.look}−見ない${c.rainVsBlind.best}=${pct(c.rainVsBlind.diff)}` : ''}${sv && c.mode !== 'fixed' ? ` 向きを見る${sv.look}−固定${sv.best}=${pct(sv.diff)}` : ''} bare${c.bareBeats.length}`,
      );
      continue;
    }
    const sv = c.shiftVsFixed;
    console.log(
      `\n■ ${c.label ? c.label + ' ' : ''}向き=${MODE_JA[c.mode]}・天気=${W_JA[c.weather]}・地盤=${G_JA[c.ground]}（上限${c.ground === 'mixed' ? '辺ごと3〜5' : c.L}、${c.n}シード）  全勝=${c.sweep ?? 'なし'}${c.bigSweep ? '（大差）' : c.narrowSweep ? '（僅差）' : ''}  1〜2位の差=${pct(c.gap)}  bareが勝ち越す相手=${c.bareBeats.length ? c.bareBeats.join(',') : '0'}${sv ? `  見る型の最良(${sv.look})−固定の最良(${sv.best})=${pct(sv.diff)}` : ''}`,
    );
    if (c.rainVsBlind) console.log(`  雨を見る型の最良(${c.rainVsBlind.look})−見ない型の最良(${c.rainVsBlind.best})=${pct(c.rainVsBlind.diff)}`);
    console.log('  順位 戦略        score   撃破  荒らし  建築費  折れ  失段 雨で失段 崩され 外した 編めた夜 選んだ夜 壁なし 支えなし 勝ち越し');
    c.rows.forEach((r, i) =>
      console.log(
        `  ${String(i + 1).padStart(2)}  ${r.strat.padEnd(11)} ${r.mean.toFixed(0).padStart(6)} ${r.kills.toFixed(1).padStart(6)} ${r.leaks.toFixed(1).padStart(6)} ${r.spent.toFixed(0).padStart(7)} ${r.collapses.toFixed(2).padStart(5)} ${r.lostLevels.toFixed(1).padStart(5)} ${r.rainLost.toFixed(1).padStart(6)} ${r.chewed.toFixed(1).padStart(6)} ${r.unbeams.toFixed(1).padStart(6)} ${r.facedNights.toFixed(1).padStart(7)} ${r.choseNights.toFixed(1).padStart(7)} ${r.wallMissNights.toFixed(1).padStart(6)} ${r.coverMissNights.toFixed(1).padStart(7)}   ${r.wins}/${c.rows.length - 1}${r.same.length ? `  （同じ動き: ${r.same.join(',')}）` : ''}`,
      ),
    );
  }
  const sweeps = cells.filter((c) => c.sweep);
  const narrows = cells.filter((c) => c.narrowSweep);
  const bigs = cells.filter((c) => c.bigSweep);
  const close = cells.filter((c) => c.gap < BIG_GAP);
  const firsts: Record<string, number> = {};
  for (const c of cells) firsts[c.rows[0].strat] = (firsts[c.rows[0].strat] ?? 0) + 1;
  const lab = cellName;
  console.log(`\n要約: 全勝の型がいるセル ${sweeps.length}/${cells.length}（${sweeps.map((c) => `${lab(c)}:${c.sweep}`).join(' ')}）`);
  console.log(`      僅差の全勝（差1%未満） ${narrows.length}/${cells.length}、大差の全勝（差3%以上） ${bigs.length}/${cells.length}、1〜2位の差3%以内 ${close.length}/${cells.length}`);
  console.log(`      1位の内訳 ${Object.entries(firsts).map(([k, v]) => `${k}×${v}`).join(' ')}`);
  console.log(`      bareが勝ち越す相手の合計 ${cells.reduce((a, c) => a + c.bareBeats.length, 0)}`);
  const sv = cells.filter((c) => c.shiftVsFixed && c.mode !== 'fixed');
  if (sv.length)
    console.log(
      `      向きが変わるセルで見る型の最良と固定の最良: ${sv.map((c) => `${lab(c)} ${c.shiftVsFixed!.look} ${pct(c.shiftVsFixed!.diff)}(対${c.shiftVsFixed!.best})`).join(' ')}、見る型が同等以上（平均で上か勝ち越し） ${sv.filter((c) => c.shiftVsFixed!.shiftWins).length}/${sv.length}`,
    );
  const rv = cells.filter((c) => c.rainVsBlind && c.weather !== 'still');
  if (rv.length)
    console.log(
      `      雨のセルで雨を見る型の最良と見ない型の最良: ${rv.map((c) => `${lab(c)} ${c.rainVsBlind!.look} ${pct(c.rainVsBlind!.diff)}(対${c.rainVsBlind!.best})`).join(' ')}、雨を見る型が同等以上 ${rv.filter((c) => c.rainVsBlind!.shiftWins).length}/${rv.length}`,
    );
  // 044: 組（label）で1位が入れ替わるか
  const labels = [...new Set(cells.map((c) => c.label))];
  if (labels.length > 1) {
    const keyOf = (c: CellSummary) => `${c.mode}/${c.weather}/${c.ground}`;
    const groups = new Map<string, CellSummary[]>();
    for (const c of cells) groups.set(keyOf(c), [...(groups.get(keyOf(c)) ?? []), c]);
    const swaps = [...groups.entries()].filter(([, cs]) => new Set(cs.map((c) => c.rows[0].strat)).size > 1);
    console.log(`      組で1位が入れ替わるセル ${swaps.length}/${groups.size}（${[...groups.entries()].map(([k, cs]) => `${k}:${cs.map((c) => c.rows[0].strat).join('｜')}`).join(' ')}）`);
  }
  // 044: 平均順位
  const rank: Record<string, number[]> = {};
  for (const c of cells) c.rows.forEach((r, i) => [r.strat, ...r.same].forEach((n) => (rank[n] ??= []).push(i + 1)));
  console.log(`      平均順位 ${Object.entries(rank).map(([k, v]) => [k, v.reduce((a, b) => a + b, 0) / v.length] as const).sort((a, b) => a[1] - b[1]).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(' / ')}`);
}

/** 文字列を変数にして esbuild に束ねさせない */
const NODE_FS = 'node:fs';

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.tune) {
    const patch: Partial<Tune> = {};
    for (const kv of args.tune.split(',')) {
      const [k, v] = kv.split('=');
      (patch as Record<string, number>)[k] = Number(v);
    }
    setTune(patch);
  }
  if (args.p02Mid) P02_MID = Number(args.p02Mid);
  // 044 v0.2.0 --p02Cover 1: p02 も来る辺の2本の後で雨の辺を支える
  if (args.p02Cover && Number(args.p02Cover) > 0) Object.assign(PERSONAS_BY.p02, { cover: true, coverAfter: 2 });
  const modes = (args.mode ? args.mode.split(',') : MODES) as ShiftMode[];
  const grounds = (args.ground ? args.ground.split(',') : ['mixed']) as Ground[];
  const weathers = (args.weather ? args.weather.split(',') : WEATHERS) as Weather[];
  let personas = args.strat ? PERSONAS.filter((p) => args.strat.split(',').includes(p.name)) : PERSONAS;
  // --removal never: 全戦略で梁を外さない（架け替えの得を測る対照。材が足りなければその梁は架けない）
  if (args.removal) personas = personas.map((p) => ({ ...p, removal: args.removal as Removal, holdOver: p.holdOver || args.removal === 'never' }));
  // --holdOver: 全戦略で上限を超える段を積まない（比較用）
  if (args.holdOver) personas = personas.map((p) => ({ ...p, holdOver: true }));
  const names = personas.map((p) => p.name);
  const t0 = Date.now();
  let results: RunResult[] = [];
  if (args.fromRuns) {
    // node:fs は動的に読む（ブラウザ用に esbuild でボットを束ねる時に node:fs を含めないため）
    const { readFileSync } = (await import(/* @vite-ignore */ NODE_FS)) as typeof import('node:fs');
    for (const f of args.fromRuns.split(','))
      for (const line of readFileSync(f, 'utf-8').split('\n')) if (line.startsWith('{')) results.push(JSON.parse(line) as RunResult);
  } else {
    const seeds = Number(args.seeds ?? 20);
    const from = Number(args.seedFrom ?? 1);
    for (const m of modes)
      for (const w of weathers)
      for (const g of grounds)
        for (const p of personas)
          for (let sd = from; sd < from + seeds; sd++) {
            const r = runOne(p, sd, m, g, w);
            if (args.label) r.label = args.label;
            results.push(r);
            if (args.runs) console.log(JSON.stringify(r));
          }
    if (args.runs) return;
  }
  const labels = [...new Set(results.map((r) => r.label ?? ''))];
  const cells: CellSummary[] = [];
  for (const lb of labels)
    for (const m of modes)
      for (const w of weathers)
      for (const g of grounds) {
        if (!results.some((r) => r.mode === m && r.ground === g && (r.weather ?? 'still') === w && (r.label ?? '') === lb)) continue;
        cells.push(summarize(results, names, m, g, lb, w));
      }
  if (args.json) {
    console.log(JSON.stringify({ cells }, null, 1));
    return;
  }
  printCells(cells, `044-building-rainring simulate: ${results.length}ラン、${((Date.now() - t0) / 1000).toFixed(1)}秒`, !!args.brief);
}

if (typeof process !== 'undefined' && process.argv?.[1]?.includes('simulate')) void main();
