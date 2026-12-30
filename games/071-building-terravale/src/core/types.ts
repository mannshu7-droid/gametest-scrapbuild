/** 071-building-terravale の型（JSON にできる物だけ） */

/** 谷の置き場の数（横に並ぶ） */
export const SLOTS = 24;
/** 10 tick = 1 秒 */
export const TPS = 10;

/** 3 つの値 */
export type Stat = 'heat' | 'air' | 'water';
export const STATS: Stat[] = ['heat', 'air', 'water'];
export const STAT_NAME: Record<Stat, string> = { heat: '熱', air: '空気', water: '水' };

/**
 * 置く物。heater/airgen/icedrill は値を作る機械、solar/wind/fusion は電気、amp は隣を 2 倍、grove は育つ大樹。
 * 段ごとに 1 つずつ開く: 0 荒れ地＝heater・airgen・icedrill・solar、1 苔＝wind、2 草＝amp、3 木＝grove、4 水＝fusion
 */
export type Kind = 'heater' | 'airgen' | 'icedrill' | 'solar' | 'wind' | 'amp' | 'grove' | 'fusion';
export const KINDS: Kind[] = ['heater', 'airgen', 'icedrill', 'solar', 'wind', 'amp', 'grove', 'fusion'];
export const KIND_NAME: Record<Kind, string> = {
  heater: '発熱器',
  airgen: '空気塔',
  icedrill: '氷掘り',
  solar: '太陽板',
  wind: '風車',
  amp: '増幅塔',
  grove: '大樹',
  fusion: '核融合炉',
};
export const MACHINE_STAT: Partial<Record<Kind, Stat>> = { heater: 'heat', airgen: 'air', icedrill: 'water' };
export const GENERATORS: Kind[] = ['solar', 'wind', 'fusion'];
/** 型で強くなる物（amp だけは 1 種類） */
export const TIERED: Kind[] = ['heater', 'airgen', 'icedrill', 'solar', 'wind', 'grove', 'fusion'];

/** 置き場の地面。rock は置けない、hot は発熱器 ×2、ice は氷掘り ×2、ridge は風車 ×2・空気塔 ×1.5 */
export type Ground = 'soil' | 'rock' | 'hot' | 'ice' | 'ridge';

export interface Building {
  kind: Kind;
  /** 型 1〜5（tier のない物は 1） */
  tier: number;
  /** 建てた tick */
  built: number;
  /** 払った額（入れ替えで半分返る） */
  paid: number;
}

export interface SlotState {
  i: number;
  ground: Ground;
  /** 地表の高さ（描画用、0 = 谷底、大きいほど高い） */
  h: number;
  b: Building | null;
  /** この tick の働き（0〜1、電気の足りる割合。電気の要らない物は 1） */
  run: number;
  /** 電気が届いているか（電気の要る物だけ意味がある） */
  linked: boolean;
  /** 隣の増幅塔の倍率 */
  amp: number;
  /** この tick の毎秒の出力（値を作る物だけ） */
  out: number;
  /** 電気の網の番号（-1 = 届いていない） */
  net: number;
}

export interface NetState {
  id: number;
  from: number;
  to: number;
  supply: number;
  demand: number;
}

export interface StageInfo {
  /** 段の名前 */
  name: string;
  /** この段に入る指数 */
  at: number;
  /** この段で開く物（無ければ null） */
  unlock: Kind | null;
}

export interface GameEvent {
  t: number;
  kind: 'build' | 'replace' | 'stage' | 'gift' | 'deny' | 'done';
  slot?: number;
  what?: Kind;
  tier?: number;
  stage?: number;
  text?: string;
}

export interface Metrics {
  score: number;
  /** 段 1〜5 に入った秒（-1 = まだ） */
  stageSec: number[];
  completeSec: number;
  indexLog10: number;
  builds: number;
  replaces: number;
  /** 段ごとに建てた物の種類の数 */
  kindsByStage: number[];
  /** 新しい物（初めての種類か型）が建たなかった一番長い秒 */
  longestFlat: number;
  /** 機械の働きの平均（電気の足り具合） */
  runAvg: number;
  /** 釣り合い（幾何平均／算術平均）の平均 */
  balanceAvg: number;
  /** 部材が溢れていた（使い道が無かった）秒 */
  idleSec: number;
  partsEarned: number;
  giftsUsed: number;
  /** 押した回数（建てる・まとめて型上げ・外す） */
  presses: number;
  /** まとめて型上げで上げた台数 */
  bulkUps: number;
  /** 「あと n 秒」の見積もりの外れ（実際の秒との比の log10 の絶対値の平均） */
  etaErr: number;
  built: Record<string, number>;
}

export interface GameState {
  seed: number;
  tick: number;
  over: boolean;
  won: boolean;
  stage: number;
  stages: StageInfo[];
  /** いま上げられる最高の型（段 × 2 + 3） */
  maxTier: number;
  /** 3 つの値（貯まった量） */
  stat: Record<Stat, number>;
  /** 3 つの値の毎秒 */
  rate: Record<Stat, number>;
  /** 次の段が求める 3 つの値の割合（合計 1。段ごとに違う） */
  want: Record<Stat, number>;
  /** その次の段が求める割合（先に備えるための予告。最後の段なら null） */
  wantNext: Record<Stat, number> | null;
  /** 指数 = 合計 × 釣り合い（釣り合い = 今の割合が求める割合にどれだけ近いか） */
  index: number;
  sum: number;
  balance: number;
  /** 指数の毎秒の伸び（直近） */
  indexRate: number;
  parts: number;
  partsRate: number;
  /** 無料で建てられる券（段が上がると新しい種類 1 つ） */
  gift: Kind | null;
  unlocked: Kind[];
  slots: SlotState[];
  nets: NetState[];
  builder: { x: number; busy: number; face: number; target: number };
  events: GameEvent[];
  metrics: Metrics;
  /** 見積もり（ボット・HUD 用） */
  est: {
    /** 型 1 の値段 */
    cost: Record<Kind, number>;
    /** 作業者のいる置き場に建てた時の型と値段（入れ替えで返る分を引いた額、置けなければ null） */
    here: Record<Kind, Quote | null>;
    /** 次の段まで今の伸びで何秒か（伸びていなければ -1） */
    nextSec: number;
    /** 求める割合に比べて一番足りない値 */
    low: Stat;
    /** まとめて型上げした時の数と値段（種類ごと。払える分だけ） */
    bulk: Record<Kind, { n: number; cost: number }>;
  };
}

export interface Quote {
  tier: number;
  /** 払う額（返る分を引いた後。負なら部材が増える） */
  cost: number;
  /** 入れ替えか */
  replace: boolean;
  /** 同じ種類の型上げか */
  upgrade: boolean;
  free: boolean;
}

export type Action =
  | { type: 'wait' }
  | { type: 'move'; dir: 'left' | 'right' }
  | { type: 'goto'; slot: number }
  | { type: 'build'; kind: Kind }
  | { type: 'scrap' }
  | { type: 'bulk'; kind: Kind };

export interface ActionSpecEntry {
  type: Action['type'];
  params: Record<string, string>;
  desc: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: {}, desc: '何もしない（1 tick）' },
  { type: 'move', params: { dir: 'left|right' }, desc: '作業者を 1 マス動かす（2 tick に 1 マス）' },
  { type: 'goto', params: { slot: '0..23' }, desc: '作業者をその置き場まで歩かせる（着くまで自動で歩く）' },
  { type: 'build', params: { kind: KINDS.join('|') }, desc: '作業者のいる置き場に建てる。空きなら型 1、同じ種類なら型を 1 つ上げる、別の種類なら同じ型で入れ替える（払った額の半分が返る）。0.5 秒かかる' },
  { type: 'scrap', params: {}, desc: '作業者のいる置き場の物を外す（払った額の半分が返る）' },
  { type: 'bulk', params: { kind: KINDS.join('|') }, desc: 'まとめて型上げ: その種類を型の低い物から払える分だけ 1 つずつ上げる（歩かない。1 台 0.3 秒）' },
];
