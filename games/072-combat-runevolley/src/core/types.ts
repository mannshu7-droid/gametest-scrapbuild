/** 072-combat-runevolley（ルーンボレー／札の斉射）の型。core は純 TS（描画なし） */

export const TPS = 10;
export const HAND = 8;
export const MAX_PICK = 5;
export const SLOTS = 5;
export const ROW = 5;
/** 属性: 0 火・1 氷・2 雷 */
export const ELS = ['火', '氷', '雷'] as const;
export type El = 0 | 1 | 2;

export interface Card {
  id: number;
  el: El;
  /** 数字 1〜10 */
  v: number;
}

/** 部品の種類（加算は基礎か倍率に足す、乗算は倍率に掛ける、経済はお金） */
export type PartKind =
  | 'chipEl' // その属性の札 1 枚ごと 基礎 +12
  | 'chipFlat' // 基礎 +40
  | 'discardChip' // 残りの捨て札 1 回ごと 基礎 +25
  | 'multEl' // その属性の札 1 枚ごと 倍率 +3
  | 'multFlat' // 倍率 +5
  | 'growKill' // 倒すたびにこの部品が 倍率 +1 ずつ育つ（ランの間ずっと）
  | 'hoard' // v0.3.0: 受け取った利子 ¥1 ごとに ×0.1 育つ（貯めると強い、お金の型を乗算型へ）
  | 'xMono' // 撃ち始めの敵の苦手を突くなら ×2（v0.2.0: 「3 枚以上で全部同じ属性」から、苦手の柱と同じ向きへ）
  | 'xRun' // 数字が 3 つ以上続く（連番）なら ×2
  | 'xFew' // 出す札が 3 枚以下なら ×2
  | 'xFlat' // いつも ×1.5
  | 'growWave' // 買ってから波を 1 つ越えるごとに ×0.25 ずつ育つ（×1 から）
  | 'lastCast' // 波の最後の手数なら ×3（v0.3.0: 必ず満たせる条件なので段は足し算 ×3→×4→×5）
  | 'goldKill'; // 倒すたびに ¥1

export type PartCat = 'chip' | 'mult' | 'x' | 'eco';

export interface PartDef {
  kind: PartKind;
  name: string;
  cat: PartCat;
  cost: number;
  /** 店に並ぶ重み */
  weight: number;
  /** 属性つきか */
  el: boolean;
  text: string;
}

export const PART_DEFS: Record<PartKind, PartDef> = {
  chipEl: { kind: 'chipEl', name: '刻印', cat: 'chip', cost: 4, weight: 3, el: true, text: '{e}の札 1 枚ごと 基礎 +12' },
  chipFlat: { kind: 'chipFlat', name: '砥石', cat: 'chip', cost: 3, weight: 2, el: false, text: '基礎 +40' },
  discardChip: { kind: 'discardChip', name: '温存の石', cat: 'chip', cost: 4, weight: 2, el: false, text: '残りの捨て札 1 回ごと 基礎 +25' },
  multEl: { kind: 'multEl', name: '共鳴', cat: 'mult', cost: 5, weight: 3, el: true, text: '{e}の札 1 枚ごと 倍率 +3' },
  multFlat: { kind: 'multFlat', name: '焔の角', cat: 'mult', cost: 4, weight: 2, el: false, text: '倍率 +5' },
  growKill: { kind: 'growKill', name: '喰らう牙', cat: 'mult', cost: 6, weight: 2, el: false, text: '倒すたびに 倍率 +1 育つ（今 +{g}）' },
  hoard: { kind: 'hoard', name: '金の秤', cat: 'x', cost: 6, weight: 2, el: false, text: '利子 ¥1 ごとに ×0.1 育つ（今 ×{h}）' },
  xMono: { kind: 'xMono', name: '狩人の冠', cat: 'x', cost: 7, weight: 2, el: false, text: '撃ち始めの敵の苦手を突けば ×2' },
  xRun: { kind: 'xRun', name: '連なりの鎖', cat: 'x', cost: 7, weight: 2, el: false, text: '数字が 3 つ以上続けば ×2' },
  xFew: { kind: 'xFew', name: '一点の針', cat: 'x', cost: 6, weight: 2, el: false, text: '出す札が 3 枚以下なら ×2' },
  xFlat: { kind: 'xFlat', name: '増幅の瞳', cat: 'x', cost: 9, weight: 2, el: false, text: 'いつも ×1.5（段は足し算 +0.5）' },
  growWave: { kind: 'growWave', name: '年輪', cat: 'x', cost: 8, weight: 2, el: false, text: '波を越えるごとに ×0.25 育つ（今 ×{x}）' },
  lastCast: { kind: 'lastCast', name: '背水の印', cat: 'x', cost: 6, weight: 2, el: false, text: '波の最後の手数なら ×3（段は足し算 +1）' },
  goldKill: { kind: 'goldKill', name: '懸賞の札', cat: 'eco', cost: 5, weight: 2, el: false, text: '倒すたびに ¥1' },
};
export const PART_KINDS = Object.keys(PART_DEFS) as PartKind[];

export interface Part {
  uid: number;
  kind: PartKind;
  /** 属性つきの部品の属性（それ以外は 0） */
  el: El;
  /** 育つ部品の今の値（growKill は倍率、growWave は越えた波の数、hoard は受け取った利子×段） */
  g: number;
  /** 買った値段の合計（売ると半分） */
  paid: number;
  /** 段（同じ部品をもう 1 つ買うと重なって +1。効き目が段の数だけ大きくなる） */
  lv: number;
}

/** 鍛え（店で 1 つ並ぶ。札と札の倍率を恒久に強くする） */
export type BoostKind = 'el' | 'same' | 'run';
export interface Boost {
  kind: BoostKind;
  el: El;
  cost: number;
  sold: boolean;
}
/** 鍛えの段: el[属性] = その属性の札の数字 +3 ずつ、same = 同じ属性の倍率 +1 ずつ、run = 連の倍率 +1 ずつ */
export interface Levels {
  el: [number, number, number];
  same: number;
  run: number;
}

export interface Offer {
  kind: PartKind;
  el: El;
  cost: number;
  sold: boolean;
}

export type EnemyShape = 'grunt' | 'runner' | 'brute' | 'archer' | 'boss';
export interface Enemy {
  id: number;
  shape: EnemyShape;
  hp: number;
  max: number;
  /** 苦手な属性（その属性で撃つと ×2） */
  weak: El;
}

/** 1 回の攻撃の計算の内訳（描画が左から順に見せる） */
export interface CastStep {
  label: string;
  /** 部品の枠（-1 = 札の基礎、-2 = 札の倍率） */
  slot: number;
  chips: number;
  mult: number;
  /** この段で効いたか（条件を満たさない・眠っている部品は false） */
  on: boolean;
  /** 条件を満たさない時に何が足りないか（「あと 1 連」等、描画用） */
  need?: string;
}
export interface CastResult {
  el: El;
  chips: number;
  mult: number;
  dmg: number;
  steps: CastStep[];
}

export interface CastLog extends CastResult {
  cards: Card[];
  /** v0.3.0: この 1 撃に乗った火種（捨てた札の枚数ぶんの倍率） */
  stoke: number;
  /** 当たった敵ごとのダメージ（苦手 ×2 を含む） */
  hits: { id: number; dmg: number; weak: boolean; kill: boolean }[];
  kills: number;
  wave: number;
  castNo: number;
}

export type GameEvent =
  | { t: 'cast'; log: CastLog }
  | { t: 'discard'; n: number }
  | { t: 'clear'; wave: number; reward: number; interest: number; castsLeft: number }
  | { t: 'wave'; wave: number; boss: boolean }
  | { t: 'buy'; kind: PartKind; slot: number; merged: boolean }
  | { t: 'boost'; kind: BoostKind; el: El }
  | { t: 'sell'; kind: PartKind; gold: number }
  | { t: 'move'; from: number; to: number }
  | { t: 'stoke'; n: number; total: number }
  | { t: 'reroll'; cost: number }
  | { t: 'gold'; n: number }
  | { t: 'over'; won: boolean };

export interface Metrics {
  /** 点 = 越えた波の数 ＋ 最後の波で削った割合（0〜9） */
  score: number;
  wavesCleared: number;
  maxHit: number;
  totalDmg: number;
  kills: number;
  casts: number;
  discards: number;
  interest: number;
  spent: number;
  bought: number;
  merges: number;
  boosts: number;
  sold: number;
  rerolls: number;
  moves: number;
  /** 波ごとの、越えた時に残っていた手数（-1 = その波で負け／未到達） */
  castsLeftByWave: number[];
  /** 波ごとの一番大きい 1 撃 */
  maxHitByWave: number[];
  /** 最初に乗算型の部品を持った波（-1 = 持たない） */
  firstXWave: number;
  /** 苦手を突いた当たりの割合 */
  weakHits: number;
  hits: number;
  /** 眠った（大将の規則で効かない）部品の数 */
  slept: number;
}

export interface GameState {
  seed: number;
  tick: number;
  phase: 'battle' | 'shop' | 'over';
  wave: number; // 0〜8（8 = 大将）
  waves: number;
  boss: boolean;
  hand: Card[];
  /** 手札の選んでいる札の位置 */
  picked: number[];
  deckLeft: number;
  castsLeft: number;
  discardsLeft: number;
  /** v0.3.0: 火種＝この波で捨てた札の枚数（次の 1 撃の倍率に足し、撃つと 0 に） */
  stoke: number;
  enemies: Enemy[];
  /** 撃ち始める敵の位置（左から） */
  aim: number;
  parts: Part[];
  gold: number;
  offers: Offer[];
  /** 鍛えの品（店に 1 つ） */
  boost: Boost | null;
  lv: Levels;
  rerollCost: number;
  /** 次の波の合計 HP（店で見せる） */
  nextHp: number;
  /** 今の波のはじめの合計 HP */
  waveHp: number;
  last: CastLog | null;
  /** 選んでいる札で撃った時の見込み（描画の予告と AI 用） */
  preview: CastResult | null;
  events: GameEvent[];
  over: boolean;
  won: boolean;
  metrics: Metrics;
}

export type Action =
  | { type: 'wait' }
  | { type: 'toggle'; i: number }
  | { type: 'cast' }
  | { type: 'discard' }
  | { type: 'play'; cards: number[] }
  | { type: 'toss'; cards: number[] }
  | { type: 'aim'; i: number }
  | { type: 'buy'; i: number }
  | { type: 'boost' }
  | { type: 'sell'; i: number }
  | { type: 'moveLeft'; i: number }
  | { type: 'moveRight'; i: number }
  | { type: 'reroll' }
  | { type: 'leave' };

export interface ActionSpecEntry {
  type: Action['type'];
  params: Record<string, string>;
  desc: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: {}, desc: '何もしない' },
  { type: 'toggle', params: { i: '手札の位置 0〜7' }, desc: '札を選ぶ／外す（最大 5 枚）' },
  { type: 'cast', params: {}, desc: '選んだ札で撃つ（手数を 1 使う）' },
  { type: 'discard', params: {}, desc: '選んだ札を捨てて引き直す（捨て札を 1 使う。捨てた札 1 枚ごとに火種 +1＝次の 1 撃の倍率 +1）' },
  { type: 'play', params: { cards: '手札の位置の配列（1〜5）' }, desc: 'その札を選んで撃つ（AI 用、1 tick）' },
  { type: 'toss', params: { cards: '手札の位置の配列（1〜5）' }, desc: 'その札を捨てて引き直す（AI 用）' },
  { type: 'aim', params: { i: '敵の位置 0〜4' }, desc: '撃ち始める敵を選ぶ（余りは右の敵へ流れる）' },
  { type: 'buy', params: { i: '店の品 0〜2' }, desc: '部品を買って一番右の空き枠へ（同じ部品を持っていれば重なって段 +1、枠が埋まっていても買える）' },
  { type: 'boost', params: {}, desc: '鍛えを買う（その属性の札の数字 +3／同じ属性の倍率 +1／連の倍率 +1、ランの間ずっと）' },
  { type: 'sell', params: { i: '部品の枠 0〜4' }, desc: '部品を売る（払った額の半分）' },
  { type: 'moveLeft', params: { i: '部品の枠 1〜4' }, desc: '部品を 1 つ左へ（左から順に効く）' },
  { type: 'moveRight', params: { i: '部品の枠 0〜3' }, desc: '部品を 1 つ右へ（v0.3.0）' },
  { type: 'reroll', params: {}, desc: '店の品を引き直す（¥2 から 1 回ごとに +¥1）' },
  { type: 'leave', params: {}, desc: '店を出て次の波へ' },
];
