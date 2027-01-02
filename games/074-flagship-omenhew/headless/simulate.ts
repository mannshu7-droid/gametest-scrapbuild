/**
 * 074-flagship-omenhew のヘッドレスのボット（npm run simulate）。070 のボットに罠の買い方（trapMode: hint 予報を読む・nofc 読まない・now いつも今・wait いつも待つ・none 建てない）を足した。ブラウザの単一HTMLにも esbuild で埋め込んで __AIP__ 越しに同じ判断をする。
 * 使い方: tsx headless/simulate.ts [--bots hint,p01,…] [--seeds 81-240] [--tune k=v,…] [--rows]
 *   --rows で 1 シード 1 行（JSON）を出す（同じシードの対の差を外で数える）
 */
import { Game, TUNE, MAX_RING, applyPreset, hitsFor, oreYen, outpostCost, forgeCost, wallHp, nightBase } from '../src/core/game';
export { Game } from '../src/core/game';
import type { Action, GameState } from '../src/core/types';

export interface BotOpts {
  /** 段を上げるのは、残りの体力 ≥ 値段 × forgeK の時だけ */
  forgeK: number;
  /** 段 4（¥500）だけは残りの体力 ≥ 値段 × forgeK4 で（黒岩へ行く鍵） */
  forgeK4: number;
  /** 上げる段の上限 */
  maxTier: number;
  /** 掘りに行く一番外の輪 */
  capRing: number;
  /** 出張所の数の上限・置く輪・拠点からの歩数・置くのに要る残りの体力 */
  outMax: number;
  outRing: number;
  outDist: number;
  outMinSta: number;
  /** 帰り分に足す余裕（体力） */
  margin: number;
  /** 袋がこの数で帰る */
  bagReturn: number;
  /** 外の輪の好み（値段 ^ bias で選ぶ。1 で値段どおり） */
  bias: number;
  /** 出張所は道具がこの段になってから（鍛えるのを先に） */
  outAfterTier: number;
  /** 行ける鉱石が無くなったら一番外の輪を 1 つ広げる（HUD の「尽きた → 次は」の案内に従う） */
  extend: boolean;
  /** v0.3.0: HUD の「割」（体力 100 あたりの ¥）で次の輪が今の一番外の輪より良くなったら広げる */
  rateExtend: boolean;
  /** 黒岩（第 5 の輪）の鉱石は道具がこの段になってから狙う（札の「段 4 から」の案内） */
  deepTier: number;
  /** 袋の額で次の段が払えるなら（段 3 まで）袋が満ちる前に帰る */
  forgeReturn: boolean;
  /** でたらめ */
  random: boolean;
  /** 070: 晶 1 つを鉱石の何 ¥ と見るか（0 で晶を狙わない） */
  geoVal: number;
  /** 070: 隣の虫を叩く（false なら無視して掘り続ける） */
  fight: boolean;
  /** v0.2.0: 炉で火薬の実を練って、この数まで（0 で練らない） */
  brewTo: number;
  /** 練るのは体力が「群れの予告 + brewLead」を切ってから（予告の前に間に合わせる） */
  brewLead: number;
  /**
   * 074: 罠の買い方。hint＝朝に予報の下限まで（必ず使う分を安く）、夕に狭まった上限まで（向きが確かな分を高く）／
   * now＝朝に予報の上限まで（いつも今建てる、慎重）／wait＝夕に狭まった上限まで（いつも待つ）／nofc＝予報を見ず、朝に夜のめやす ÷ 4 を全部の向きへ／none＝建てない
   */
  trapMode: 'hint' | 'now' | 'wait' | 'nofc' | 'none';
  /** 上限・下限のどこまで建てるか（hint の夕・now・wait の目標＝lo + (hi − lo) × trapQ） */
  trapQ: number;
  /** hint の朝の目標＝lo + (hi − lo) × trapQ0 */
  trapQ0: number;
  /** 罠に使う額の上限（手持ちのうち、鍛える分を残す割合。0〜1） */
  trapShare: number;
  /** 夜の間は拠点に帰って炉を守る（隣の虫を叩くだけで掘らない） */
  guard: boolean;
  /** 罠を鍛えるより先に買う */
  trapFirst: boolean;
  /** v0.2.0: 穴を建てる目標との差（穴の大きさ × これ以上足りない時に建てる） */
  pitThr: number;
}

export const BOTS: Record<string, Partial<BotOpts>> = {
  /** おすすめ: 打数と値段で鉱石を選び、払い戻せる時だけ鍛え、遠い輪に出張所を 2 つ、晶は ¥40 と見る */
  hint: {},
  /** 柱の対照: 晶を狙わない（拾い物が重ならない） */
  nogeo: { geoVal: 0 },
  geo20: { geoVal: 20 },
  geo80: { geoVal: 80 },
  geo160: { geoVal: 160 },
  /** 虫を叩かない（逃げも戦いもしない） */
  nofight: { fight: false },
  /** 野望型: すぐ鍛える・一番外が好き・出張所 3・帰りの余裕が薄い */
  p01: { forgeK: 0, forgeK4: 0, deepTier: 0, bias: 1.6, outMax: 3, outRing: 2, outDist: 7, outMinSta: 0, margin: 2, outAfterTier: 0, geoVal: 100 },
  /** あき型: 石まで・段 3 まで・出張所なし・袋 4 で帰る・余裕を厚く。v0.3.0: HUD の割に従って外へ（割が下がったら次の輪） */
  p02: { forgeK: 5, maxTier: 3, capRing: 3, outMax: 0, margin: 50, bagReturn: 4, bias: 0.8, extend: true, rateExtend: true, geoVal: 25 },
  /** p02 で割を見ない（v0.2.0 の p02） */
  p02v2: { forgeK: 5, maxTier: 3, capRing: 3, outMax: 0, margin: 50, bagReturn: 4, bias: 0.8, extend: true },
  /** p02 で案内に従わない（v0.1.0 と同じ動き） */
  p02stay: { forgeK: 5, maxTier: 3, capRing: 3, outMax: 0, margin: 50, bagReturn: 4, bias: 0.8 },
  noforge: { maxTier: 0 },
  k40: { forgeK4: 0 },
  k4e: { forgeK4: 0.2 },
  k4a: { forgeK4: 0.4 },
  k4f: { forgeK4: 0.6 },
  /** v0.2.0 の hint の買い方 */
  k4g: { forgeK4: 0.8 },
  k4b: { forgeK4: 1.2 },
  k4c: { forgeK4: 1.6 },
  k4d: { forgeK4: 2.5 },
  tier1: { maxTier: 1 },
  tier2: { maxTier: 2 },
  tier3: { maxTier: 3 },
  cap1: { capRing: 1 },
  cap2: { capRing: 2 },
  cap3: { capRing: 3 },
  cap4: { capRing: 4 },
  noout: { outMax: 0 },
  out1: { outMax: 1 },
  out3: { outMax: 3 },
  outfirst: { outAfterTier: 0 },
  rushforge: { forgeK: 0, forgeK4: 0 },
  fk1: { forgeK: 1 },
  fk15: { forgeK: 1.5 },
  fk4: { forgeK: 4 },
  lateforge: { forgeK: 6 },
  outer: { bias: 1.6 },
  nofr: { forgeReturn: false },
  deep0: { deepTier: 0 },
  deep3: { deepTier: 3 },
  p02out: { forgeK: 5, maxTier: 3, capRing: 3, outMax: 1, outRing: 3, outDist: 9, margin: 50, bagReturn: 4, bias: 0.8, extend: true },
  p02far: { forgeK: 5, maxTier: 3, outMax: 0, margin: 50, bagReturn: 4, bias: 0.8 },
  random: { random: true },
  /** v0.2.0: 練る数の山 */
  brew0: { brewTo: 0 },
  brew2: { brewTo: 2 },
  brew3: { brewTo: 3 },
  brew5: { brewTo: 5 },
  brew8: { brewTo: 8 },
  nogeoBrew0: { geoVal: 0, brewTo: 0 },
  p01brew0: { forgeK: 0, forgeK4: 0, deepTier: 0, bias: 1.6, outMax: 3, outRing: 2, outDist: 7, outMinSta: 0, margin: 2, outAfterTier: 0, geoVal: 100, brewTo: 0 },
  p02brew0: { forgeK: 5, maxTier: 3, capRing: 3, outMax: 0, margin: 50, bagReturn: 4, bias: 0.8, extend: true, rateExtend: true, geoVal: 25, brewTo: 0 },
  /** 074: 罠の買い方の型 */
  nofc: { trapMode: 'nofc' },
  now: { trapMode: 'now' },
  wait: { trapMode: 'wait' },
  notrap: { trapMode: 'none' },
  guard: { guard: true },
  tf: { trapFirst: true },
  tfnofc: { trapFirst: true, trapMode: 'nofc' },
  tfnow: { trapFirst: true, trapMode: 'now' },
  tfwait: { trapFirst: true, trapMode: 'wait' },
  guardnt: { guard: true, trapMode: 'none' },
  q0: { trapQ: 0 },
  q50: { trapQ: 0.5 },
  /** p02 で罠を今建てない（予報を読む hint の買い方） */
  p02hint: { forgeK: 5, maxTier: 3, capRing: 3, outMax: 0, margin: 50, bagReturn: 4, bias: 0.8, extend: true, rateExtend: true, geoVal: 25, trapMode: 'hint' },
  p01hint: { forgeK: 0, forgeK4: 0, deepTier: 0, bias: 1.6, outMax: 3, outRing: 2, outDist: 7, outMinSta: 0, margin: 2, outAfterTier: 0, geoVal: 100, trapMode: 'hint' },
  p01none: { forgeK: 0, forgeK4: 0, deepTier: 0, bias: 1.6, outMax: 3, outRing: 2, outDist: 7, outMinSta: 0, margin: 2, outAfterTier: 0, geoVal: 100, trapMode: 'none' },
  p02none: { forgeK: 5, maxTier: 3, capRing: 3, outMax: 0, margin: 50, bagReturn: 4, bias: 0.8, extend: true, rateExtend: true, geoVal: 25, trapMode: 'none' },
};
// 074: 野望型は予報が狭まってから賭ける（いつも待つ）、あき型はいつも今建てる（慎重）
Object.assign(BOTS.p01, { trapMode: 'wait' });
Object.assign(BOTS.p02, { trapMode: 'now' });

const DEF: BotOpts = {
  forgeK: 2.5,
  forgeK4: 0.4,
  maxTier: 4,
  capRing: 5,
  outMax: 2,
  outRing: 3,
  outDist: 11,
  outMinSta: 350,
  margin: 8,
  bagReturn: 6,
  bias: 1,
  outAfterTier: 3,
  extend: false,
  rateExtend: false,
  deepTier: 4,
  forgeReturn: true,
  random: false,
  geoVal: 40,
  fight: true,
  brewTo: 1,
  brewLead: 150,
  trapMode: 'hint',
  trapQ: 1,
  trapQ0: 0.33,
  trapShare: 1,
  guard: false,
  trapFirst: false,
  pitThr: 1,
};

export function botOpts(name: string): BotOpts {
  return { ...DEF, ...(BOTS[name] ?? {}) };
}

const DIRS: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** 小さな二分ヒープ（距離, マス） */
class Heap {
  k: number[] = [];
  v: number[] = [];
  push(key: number, val: number): void {
    const k = this.k;
    const v = this.v;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p];
      v[i] = v[p];
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }
  pop(): number {
    const k = this.k;
    const v = this.v;
    const top = v[0];
    const lk = k.pop()!;
    const lv = v.pop()!;
    const n = k.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c];
        v[i] = v[c];
        i = c;
      }
      k[i] = lk;
      v[i] = lv;
    }
    return top;
  }
  get size(): number {
    return this.k.length;
  }
}

export class Bot {
  o: BotOpts;
  private r: number;
  constructor(public name = 'hint', seed = 1) {
    this.o = botOpts(name);
    this.capRing = this.o.capRing;
    this.r = (seed * 9301 + 49297) % 233280;
  }
  private rand(): number {
    this.r = (this.r * 9301 + 49297) % 233280;
    return this.r / 233280;
  }

  /** 預け場への床の歩数 */
  private home(s: GameState): Int32Array {
    const { w, h } = s;
    const home = new Int32Array(w * h).fill(-1);
    const q: number[] = [];
    const depot = (x: number, y: number) => {
      for (const [dx, dy] of [[0, 0], ...DIRS]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h && s.cell[ny * w + nx] === 4) return true;
      }
      return s.outposts.some((o) => Math.abs(o.x - x) + Math.abs(o.y - y) <= 1);
    };
    for (let i = 0; i < w * h; i++) {
      if (s.cell[i] === 0 && depot(i % w, Math.floor(i / w))) {
        home[i] = 0;
        q.push(i);
      }
    }
    for (let qi = 0; qi < q.length; qi++) {
      const i = q[qi];
      const x = i % w;
      const y = (i - x) / w;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (s.cell[j] !== 0 || home[j] >= 0) continue;
        home[j] = home[i] + 1;
        q.push(j);
      }
    }
    return home;
  }

  /** 拠点（炉）の隣までの床の歩数 */
  private coreDist(s: GameState): Int32Array {
    const { w, h } = s;
    const d = new Int32Array(w * h).fill(-1);
    const q: number[] = [];
    for (let i = 0; i < w * h; i++) {
      if (s.cell[i] !== 0) continue;
      const x = i % w;
      const y = (i - x) / w;
      if (Math.abs(x - s.cx) <= 2 && Math.abs(y - s.cy) <= 2 && DIRS.some(([dx, dy]) => s.cell[(y + dy) * w + x + dx] === 4)) {
        d[i] = 0;
        q.push(i);
      }
    }
    for (let qi = 0; qi < q.length; qi++) {
      const i = q[qi];
      const x = i % w;
      const y = (i - x) / w;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (s.cell[j] !== 0 || d[j] >= 0) continue;
        d[j] = d[i] + 1;
        q.push(j);
      }
    }
    return d;
  }

  act(s: GameState): Action {
    const p = s.player;
    const o = this.o;
    // v0.2.0: 穴は札で頼む（体は要らない）＝振りの間でも建てる
    if (!s.over && s.chain && !o.random) {
      const tw = this.trapWant(s);
      if (tw >= 0) return { type: 'trap', dir: tw };
    }
    if (s.over || p.cd > 0) return { type: 'wait' };
    if (o.random) {
      const d = DIRS[Math.floor(this.rand() * 4)];
      if (this.rand() < 0.01) return { type: 'forge' };
      return { type: 'move', dx: d[0], dy: d[1] };
    }
    const { w } = s;
    // 070: 隣の虫を叩く（一番多く居るマス、同じなら HP の少ない方）
    if (o.fight && s.bugs.length) {
      let bd: [number, number] | null = null;
      let bn = 0;
      let bh = Infinity;
      for (const [dx, dy] of DIRS) {
        let n = 0;
        let hp = Infinity;
        for (const b of s.bugs)
          if (b.x === p.x + dx && b.y === p.y + dy) {
            n++;
            hp = Math.min(hp, b.hp);
          }
        if (n > bn || (n === bn && n > 0 && hp < bh)) {
          bn = n;
          bh = hp;
          bd = [dx, dy];
        }
      }
      if (bd) return { type: 'move', dx: bd[0], dy: bd[1] };
    }
    const here = p.y * w + p.x;
    const home = this.home(s);
    const hd = home[here];
    // 074: 夜は炉へ帰って守る
    if (o.guard && s.nightPhase > 0) {
      const cd = this.coreDist(s);
      const ch = cd[here];
      if (ch > 0) {
        for (const [dx, dy] of DIRS) {
          const j = (p.y + dy) * w + p.x + dx;
          if (cd[j] === ch - 1 && s.cell[j] === 0) return { type: 'move', dx, dy };
        }
      }
      if (ch === 0) return { type: 'wait' };
    }
    const free = s.metrics.banked - s.metrics.spent - s.metrics.stolen;
    // 拠点で鍛える（出張所で預けていても、払えるようになったら袋を空にして炉へ戻る）
    const wantForge = p.tier < o.maxTier && s.nextForgeCost && free >= s.nextForgeCost && p.stamina >= s.nextForgeCost * (p.tier === 3 ? o.forgeK4 : o.forgeK);
    if (wantForge) {
      const nearCore = Math.abs(p.x - s.cx) <= 2 && Math.abs(p.y - s.cy) <= 2;
      if (hd === 0 && nearCore) return { type: 'forge' };
      if (!p.bag.length) {
        const cd = this.coreDist(s);
        const ch = cd[here];
        if (ch > 0) {
          for (const [dx, dy] of DIRS) {
            const j = (p.y + dy) * w + p.x + dx;
            if (cd[j] === ch - 1 && s.cell[j] === 0) return { type: 'move', dx, dy };
          }
        }
      }
    }
    // v0.2.0: 群れの前に炉で火薬の実を練る（火薬が足りない時だけ。袋を空にしてから炉へ）
    const wantBrew = o.brewTo > 0 && s.nextBrewCost > 0 && s.items[0] < o.brewTo && free >= s.nextBrewCost && s.hordeAt > 0 && p.stamina <= s.hordeAt + o.brewLead && (s.nights === 0 || s.day >= s.nights || s.chain) && !wantForge;
    if (wantBrew) {
      const nearCore = Math.abs(p.x - s.cx) <= 2 && Math.abs(p.y - s.cy) <= 2;
      if (hd === 0 && nearCore) return { type: 'brew' };
      if (!p.bag.length) {
        const cd = this.coreDist(s);
        const ch = cd[here];
        if (ch > 0) {
          for (const [dx, dy] of DIRS) {
            const j = (p.y + dy) * w + p.x + dx;
            if (cd[j] === ch - 1 && s.cell[j] === 0) return { type: 'move', dx, dy };
          }
        }
      }
    }
    // 074: 罠を建てる（昼だけ、拠点の隣。袋は持ったまま戻る＝拠点で預ける）
    const want = (!wantForge || o.trapFirst) && !wantBrew ? this.trapWant(s) : -1;
    if (want >= 0) {
      const nearCore = Math.abs(p.x - s.cx) <= 2 && Math.abs(p.y - s.cy) <= 2;
      if (!TUNE.trapAtCore || (hd === 0 && nearCore)) return { type: 'trap', dir: want };
      const cd = this.coreDist(s);
      const ch = cd[here];
      if (ch > 0) {
        for (const [dx, dy] of DIRS) {
          const j = (p.y + dy) * w + p.x + dx;
          if (cd[j] === ch - 1 && s.cell[j] === 0) return { type: 'move', dx, dy };
        }
      }
    }
    // 出張所を置く
    if (
      s.outposts.length < o.outMax &&
      p.tier >= Math.min(o.outAfterTier, o.maxTier) &&
      s.nextOutpostCost &&
      free >= s.nextOutpostCost &&
      p.stamina >= o.outMinSta &&
      s.ring[here] >= o.outRing &&
      hd >= o.outDist &&
      Math.hypot(p.x - s.cx, p.y - s.cy) >= TUNE.outMinDist &&
      !s.outposts.some((q) => Math.abs(q.x - p.x) + Math.abs(q.y - p.y) < 3)
    )
      return { type: 'outpost' };
    const goHome = (): Action => {
      if (hd <= 0) return { type: 'wait' };
      for (const [dx, dy] of DIRS) {
        const j = (p.y + dy) * w + p.x + dx;
        if (home[j] === hd - 1 && s.cell[j] === 0) return { type: 'move', dx, dy };
      }
      return { type: 'wait' };
    };
    if (o.rateExtend && this.capRing < MAX_RING && s.rate[this.capRing + 1] > s.rate[this.capRing]) {
      this.capRing++;
      this.planKey = '';
    }
    if (p.bag.length >= Math.min(o.bagReturn, TUNE.bag)) return goHome();
    if (o.forgeReturn && p.tier < Math.min(3, o.maxTier) && s.nextForgeCost && free < s.nextForgeCost && free + p.bag.reduce((a, r) => a + oreYen(r), 0) >= s.nextForgeCost) return goHome();
    if (p.bag.length && hd >= 0 && p.stamina - hd * s.stepCost <= o.margin) return goHome();
    // 鉱石を選ぶ（打数＋歩数の道のり、帰りの見積もり、値段）。盤面が変わらない間は前の道を使う
    const key = `${s.metrics.wallsByRing.join(',')}|${s.outposts.length}|${p.tier}|${p.skill}|${p.bag.length}`;
    if (key === this.planKey && this.target >= 0 && (s.cell[this.target] === 2 || s.cell[this.target] === 5) && this.sinceplan++ < 40) {
      const a = this.stepToward(s, this.target);
      if (a.type !== 'wait') return a;
    }
    const t = this.pick(s, home);
    this.planKey = key;
    this.target = t;
    this.sinceplan = 0;
    if (t < 0) {
      if (p.bag.length) return goHome();
      if (o.extend && this.capRing < MAX_RING) {
        this.capRing++;
        this.planKey = '';
        return { type: 'wait' };
      }
      // 預けた後で、行ける鉱石が無い: 鍛えればまだ行けるかもしれないので拠点へ、もう無理なら終える
      if (hd === 0) return { type: 'finish' };
      return goHome();
    }
    return this.stepToward(s, t);
  }

  /** 074: 今建てたい罠の向き（-1 は無し） */
  private trapWant(s: GameState): number {
    const o = this.o;
    const fc = s.fc;
    if (o.trapMode === 'none' || !fc || !s.trapPrice || (s.nightPhase > 0 && !s.chain)) return -1;
    const free = s.metrics.banked - s.metrics.spent - s.metrics.stolen;
    if (free < s.trapPrice && !s.trapFreeLeft) return -1;
    const have = s.chain ? s.trapsNext : s.traps;
    // 鍛える分を残す（次の段の値段が払える見込みの時は罠に回さない）
    if (!s.trapFreeLeft && o.trapShare < 1 && s.nextForgeCost && free - s.trapPrice < s.nextForgeCost * (1 - o.trapShare)) return -1;
    const cap = TUNE.trapCap;
    let target: number[] | null = null;
    const q = (r: { lo: number; hi: number }, k: number) => r.lo + (r.hi - r.lo) * k;
    if (o.trapMode === 'hint') {
      if (s.stage === 0) target = fc.dirs.map((r) => q(r, o.trapQ0));
      else if (s.stage === 2) target = fc.dirs.map((r) => q(r, o.trapQ));
    } else if (o.trapMode === 'now') {
      if (s.stage === 0) target = fc.dirs.map((r) => q(r, o.trapQ));
    } else if (o.trapMode === 'wait') {
      if (s.stage === 2) target = fc.dirs.map((r) => q(r, o.trapQ));
    } else if (o.trapMode === 'nofc') {
      if (s.stage === 0) target = [0, 1, 2, 3].map(() => nightBase(s.day) / 4);
    }
    // 無料の穴（第 1 夜の 1 つ目）は予報を読まない型も一番ありそうな向きへ（nofc は北）
    if (!target && s.trapFreeLeft && s.stage === 0) target = o.trapMode === 'nofc' ? [nightBase(s.day) / 4, 0, 0, 0] : fc.dirs.map((r) => q(r, o.trapQ0));
    if (!target) return -1;
    let best = -1;
    let bestGap = 0;
    for (let d = 0; d < 4; d++) {
      // 1 つで cap 体。目標に cap の半分以上足りなければ 1 つ建てる
      const gap = target[d] - have[d];
      if (TUNE.trapMax > 0 && have[d] + cap > cap * TUNE.trapMax) continue;
      if (TUNE.trapTotal > 0 && have.reduce((a, c) => a + c, 0) + cap > cap * TUNE.trapTotal) continue;
      // 穴はいっぱいにならないと爆ぜない＝目標に穴 1 つ分（× pitThr）以上足りない時だけ
      const need = s.pit ? cap * o.pitThr : cap * 0.5;
      if (gap >= need && gap > bestGap) {
        bestGap = gap;
        best = d;
      }
    }
    return best;
  }

  private planKey = '';
  /** 掘りに行く一番外の輪（extend で広がる） */
  private capRing = 5;
  private target = -1;
  private sinceplan = 0;
  private dist: Float64Array | null = null;
  private prev: Int32Array | null = null;

  private dijkstra(s: GameState): void {
    const { w, h } = s;
    const n = w * h;
    if (!this.dist || this.dist.length !== n) {
      this.dist = new Float64Array(n);
      this.prev = new Int32Array(n);
    }
    const dist = this.dist;
    const prev = this.prev!;
    dist.fill(Infinity);
    prev.fill(-1);
    const p = s.player;
    const start = p.y * w + p.x;
    dist[start] = 0;
    const hp = new Heap();
    hp.push(0, start);
    const dmgOf = (i: number): number => {
      const c = s.cell[i];
      if (c === 0) return s.stepCost;
      if (c === 3 || c === 4 || c === 6) return Infinity;
      const r = s.ring[i];
      if (r > this.capRing) return Infinity;
      const hard = c === 2 || c === 5;
      const full = hitsFor(r, hard, p.tier, p.skill, s.items[1]);
      const hpFull = s.hp[i];
      const hpMax = (c === 2 ? TUNE.oreHp : c === 5 ? TUNE.geoHp : 1) * wallHp(r);
      const left = Math.max(1, Math.round((full * hpFull) / hpMax));
      return left + 1;
    };
    while (hp.size) {
      const kk = hp.k[0];
      const i = hp.pop();
      if (kk > dist[i]) continue;
      const x = i % w;
      const y = (i - x) / w;
      // 鉱石のマスは通り抜けない（そこで掘って袋へ）
      if (i !== start && (s.cell[i] === 2 || s.cell[i] === 5)) continue;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        const c = dmgOf(j);
        if (c === Infinity) continue;
        const nd = dist[i] + c;
        if (nd < dist[j]) {
          dist[j] = nd;
          prev[j] = i;
          hp.push(nd, j);
        }
      }
    }
  }

  private pick(s: GameState, home: Int32Array): number {
    this.dijkstra(s);
    const dist = this.dist!;
    const p = s.player;
    const o = this.o;
    const { w } = s;
    const depots: [number, number][] = [[s.cx, s.cy], ...s.outposts.map((q) => [q.x, q.y] as [number, number])];
    const bagLeft = TUNE.bag - p.bag.length;
    let best = -1;
    let bestV = 0;
    for (let i = 0; i < s.cell.length; i++) {
      const geo = s.cell[i] === 5;
      if (s.cell[i] !== 2 && !(geo && o.geoVal > 0)) continue;
      if (!geo && bagLeft <= 0) continue;
      const d = dist[i];
      if (d === Infinity) continue;
      const r = s.ring[i];
      if (r > this.capRing) continue;
      if (r === 5 && p.tier < o.deepTier) continue;
      const x = i % w;
      const y = (i - x) / w;
      let he = Infinity;
      for (const [dx, dy] of depots) he = Math.min(he, Math.abs(x - dx) + Math.abs(y - dy));
      // 帰りは掘った道を通る（来た道を引き返す）: 今の場所の帰りの歩数＋行きの道のり（掘る分を除く）を上限に。
      // 帰りの 1 歩は鉱石を 1 つ足した袋の重さ
      const backSteps = Math.min(he * 1.25 + 2, (home[p.y * w + p.x] >= 0 ? home[p.y * w + p.x] : he) + d / s.stepCost);
      const back = backSteps * (1 + TUNE.carry * (p.bag.length + (geo ? 0 : 1)));
      if (p.stamina - d - back - o.margin < 0) continue;
      const v = geo ? o.geoVal / (d + 0.5) : Math.pow(oreYen(r), o.bias) / (d + back / Math.max(1, bagLeft) + 0.5);
      if (v > bestV) {
        bestV = v;
        best = i;
      }
    }
    return best;
  }

  private stepToward(s: GameState, t: number): Action {
    const prev = this.prev!;
    const p = s.player;
    const start = p.y * s.w + p.x;
    let c = t;
    let guard = 0;
    while (prev[c] !== start && prev[c] >= 0 && guard++ < 5000) c = prev[c];
    if (prev[c] !== start) return { type: 'wait' };
    if (c === start) return { type: 'wait' };
    const x = c % s.w;
    const y = (c - x) / s.w;
    return { type: 'move', dx: x - p.x, dy: y - p.y };
  }
}

export function runOne(seed: number, bot: string): GameState {
  const g = new Game(seed);
  const b = new Bot(bot, seed);
  while (!g.over) g.step(b.act(g.peek()));
  return g.getState();
}

function parseSeeds(s: string): number[] {
  const out: number[] = [];
  for (const part of s.split(',')) {
    const [a, b] = part.split('-').map(Number);
    if (b === undefined) out.push(a);
    else for (let i = a; i <= b; i++) out.push(i);
  }
  return out;
}

export function summary(st: GameState): Record<string, number> {
  const m = st.metrics;
  return {
    score: m.score,
    banked: m.banked,
    spent: m.spent,
    lost: m.lostBag,
    tier: m.tier,
    skill: m.skill,
    maxRing: m.maxRing,
    outposts: m.outposts,
    trip: +m.tripLen.toFixed(2),
    hits: m.hits,
    steps: m.steps,
    y1: m.yenByRing[1],
    y2: m.yenByRing[2],
    y3: m.yenByRing[3],
    y4: m.yenByRing[4],
    y5: m.yenByRing[5],
    ring3At: m.ringAt[3],
    ring4At: m.ringAt[4],
    ring5At: m.ringAt[5],
    outYen: m.outpostYen,
    endTick: m.endTick,
    kills: m.kills,
    killsBlast: m.killsBlast,
    maxChain: m.maxChain,
    bigChains: m.bigChains,
    bounty: m.bounty,
    bitten: m.bitten,
    healed: +m.healed.toFixed(1),
    powder: m.items[0],
    whet: m.items[1],
    fang: m.items[2],
    waves: m.waves,
    lateYen: m.lateYen,
    hordeTick: m.hordeTick,
    bought: m.brewed,
    brewSpent: m.brewSpent,
    trapSpent: m.trapSpent,
    traps: m.trapsBought,
    trapKills: m.trapKills,
    trapCracks: m.trapCracks,
    trapWaste: m.trapWaste,
    stolen: m.stolen,
    raiders: m.raiders,
    pitBursts: m.pitBursts,
    pitKills: m.pitKills,
    pitFreed: m.pitFreed,
    pitChain: m.pitChainMax ?? 0,
    buy0: m.buysByStage[0],
    buy1: m.buysByStage[1],
    buy2: m.buysByStage[2],
    nightsDone: m.nightLog.length,
    bit1: m.nightLog[0]?.bitten ?? 0,
    bit2: m.nightLog[1]?.bitten ?? 0,
    bit3: m.nightLog[2]?.bitten ?? 0,
  };
}

if (typeof process !== 'undefined' && process.argv[1] && /simulate\.ts$/.test(process.argv[1])) {
  const args = process.argv.slice(2);
  const get = (k: string, d: string) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : d;
  };
  applyPreset(get('--preset', ''));
  for (const kv of get('--tune', '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    if (!(k in TUNE)) throw new Error('unknown tune ' + k);
    (TUNE as Record<string, number>)[k] = Number(v);
  }
  const bots = get('--bots', 'hint,p01,p02,nofc,now,wait,notrap,nogeo,noforge,random').split(',');
  const seeds = parseSeeds(get('--seeds', '1-10'));
  const rows = args.includes('--rows');
  const out: Record<string, unknown> = { seeds: `${seeds[0]}-${seeds[seeds.length - 1]}`, n: seeds.length, tune: get('--tune', ''), costs: { forge: [1, 2, 3, 4].map((t) => forgeCost(t - 1)), outpost: [0, 1, 2].map(outpostCost) } };
  for (const b of bots) {
    const acc: Record<string, number[]> = {};
    for (const sd of seeds) {
      const sm = summary(runOne(sd, b));
      if (rows) console.log(JSON.stringify({ bot: get('--label', b), seed: sd, ...sm }));
      for (const [k, v] of Object.entries(sm)) (acc[k] ??= []).push(v);
    }
    const res: Record<string, string> = {};
    for (const [k, vs] of Object.entries(acc)) {
      const mean = vs.reduce((a, c) => a + c, 0) / vs.length;
      const sd = Math.sqrt(vs.reduce((a, c) => a + (c - mean) ** 2, 0) / Math.max(1, vs.length - 1));
      res[k] = k === 'score' ? `${mean.toFixed(1)}±${(sd / Math.sqrt(vs.length)).toFixed(1)}` : mean.toFixed(1);
    }
    out[b] = res;
  }
  if (!rows) console.log(JSON.stringify(out, null, 1));
}
