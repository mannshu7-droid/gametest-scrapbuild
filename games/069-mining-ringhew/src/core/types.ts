/**
 * 069-mining-ringhew（輪打ち）の型。真上から見た岩盤の同心円。真ん中に拠点（炉と預け場）、外の輪ほど硬い壁と高い鉱石。
 * 掘る（壁に向かって押す＝1打）ほど腕前が伸び、同じ壁の打数が目に見えて減る。炉で道具の段を上げる。
 * 時計は無い。体力（1打＝1、1歩＝1）が尽きた時に拠点か出張所に預けた額が点（袋の中身は失う）。
 */

/** マスの種類: 0 床（掘った跡）・1 壁（輪の硬さ）・2 鉱石（輪の値段）・3 岩盤（掘れない外周）・4 拠点。輪は 1 土〜5 黒岩、6 岩盤 */
export type Cell = 0 | 1 | 2 | 3 | 4;

export interface Outpost {
  id: number;
  x: number;
  y: number;
  /** 預けた額の合計 */
  got: number;
}

export interface Player {
  x: number;
  y: number;
  /** 次に動けるまでの tick（歩き 2・振り 3） */
  cd: number;
  face: { dx: number; dy: number };
  /** 袋の中の鉱石（輪の番号 1〜4 の列） */
  bag: number[];
  /** 体力の残り */
  stamina: number;
  /** 道具の段 0〜4 */
  tier: number;
  /** 腕前の経験（打った回数） */
  xp: number;
  /** 腕前の段（xp から決まる） */
  skill: number;
  /** 今叩いている壁（打数を見せる） */
  target: { x: number; y: number } | null;
}

export interface GameEvents {
  /** 叩いた（壁のマス・残りの硬さ・割れたか・輪） */
  hits: { x: number; y: number; left: number; broke: boolean; ring: number; ore: boolean; dmg: number }[];
  /** 預けた（場所・額・個数） */
  deposits: { x: number; y: number; yen: number; n: number; outpost: boolean }[];
  /** 腕前が上がった（新しい段・その時の打数の表） */
  skillUp: { skill: number; hitsBefore: number[]; hitsAfter: number[] } | null;
  /** 道具を鍛えた */
  forged: { tier: number; cost: number; hitsBefore: number[]; hitsAfter: number[] } | null;
  /** 出張所を置いた */
  placed: { x: number; y: number; cost: number } | null;
  /** 袋がいっぱい */
  bagFull: boolean;
  /** 初めてその輪に入った */
  enteredRing: number;
  /** 終わった（帰れずに袋を失った額） */
  ended: { lost: number } | null;
  /** 帰り分の体力を切った（はじめの1回） */
  lowStamina: boolean;
  /** F・O が効かなかった（理由: far 拠点の隣でない・money 足りない・max もう無い・near 拠点に近すぎ・close 出張所に近すぎ） */
  denied: { what: 'forge' | 'outpost'; why: 'far' | 'money' | 'max' | 'near' | 'close'; need: number } | null;
  /** その輪の鉱石を掘り尽くした（輪の番号、0 は無し） */
  ringDone: number;
}

export interface Metrics {
  /** 点＝預けた額 − 使った額（炉・出張所） */
  score: number;
  banked: number;
  spent: number;
  forgeSpent: number;
  outpostSpent: number;
  /** 終わった時に袋に残って失った額 */
  lostBag: number;
  hits: number;
  steps: number;
  /** 輪ごとの掘った鉱石の数 [1..4] */
  oreByRing: number[];
  /** 輪ごとの預けた額 */
  yenByRing: number[];
  /** 輪ごとの壁の打数の合計（鉱石を含む） */
  hitsByRing: number[];
  /** 割った壁の数（輪ごと） */
  wallsByRing: number[];
  /** 一番外の輪 */
  maxRing: number;
  tier: number;
  skill: number;
  outposts: number;
  deposits: number;
  /** 出張所に預けた額 */
  outpostYen: number;
  /** 預けた便の平均の片道（マス） */
  tripLen: number;
  /** 段を上げた時の体力の残り（段ごと、0 は未） */
  forgeAt: number[];
  /** はじめて輪 k に入った時の体力の使用量 */
  ringAt: number[];
  /** 終わりの tick */
  endTick: number;
}

export interface GameState {
  seed: number;
  tick: number;
  over: boolean;
  w: number;
  h: number;
  cx: number;
  cy: number;
  /** cell[y*w+x] */
  cell: Cell[];
  /** 残りの硬さ（壁・鉱石のみ意味がある） */
  hp: number[];
  /** 輪の番号（0 拠点の庭・1〜5・6 岩盤） */
  ring: number[];
  player: Player;
  outposts: Outpost[];
  /** 輪ごとの壁・鉱石の今の打数（見せる用、[0] は使わない） */
  hitsWall: number[];
  hitsOre: number[];
  /** 次の段に鍛えた時の打数（最高段なら今と同じ） */
  hitsWallNext: number[];
  hitsOreNext: number[];
  /** 輪ごとの残りの鉱石の数 */
  oreLeft: number[];
  /** 今の 1 歩の体力（1 + carry × 袋の数） */
  stepCost: number;
  /** 一番近い預け場までの体力（歩数 × 今の 1 歩） */
  homeCost: number;
  /** 次の出張所の値段（もう置けない時は 0） */
  nextOutpostCost: number;
  /** 次の段の値段（最高段なら 0） */
  nextForgeCost: number;
  /** 一番近い預け場までの歩数（床だけを通って）。帰り分の見積もり */
  homeDist: number;
  /** v0.3.0: 輪ごとの割＝体力 100 あたりの ¥ のめやす（今の段・次の段。尽きた輪は 0、[0] は使わない） */
  rate: number[];
  rateNext: number[];
  metrics: Metrics;
  ev: GameEvents;
}

export type Action =
  | { type: 'wait' }
  | { type: 'move'; dx: number; dy: number }
  | { type: 'forge' }
  | { type: 'outpost' }
  | { type: 'finish' };

export interface ActionSpecEntry {
  type: Action['type'];
  params?: Record<string, string>;
  description: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', description: '何もしない（体力は減らない）' },
  { type: 'move', params: { dx: '-1|0|1', dy: '-1|0|1（斜めは不可）' }, description: '隣へ歩く（体力 1 + 0.35×袋の数、2 tick）。壁・鉱石に向かうと 1 打（体力 1、3 tick）。割れると床になり、鉱石は袋へ（袋がいっぱいなら割れない）。拠点・出張所の隣に立つと袋を預ける' },
  { type: 'forge', description: '拠点の隣で道具の段を上げる（預けた額から払う。¥20/¥60/¥180/¥900）' },
  { type: 'outpost', description: '今いる床に出張所を置く（¥20/¥60/¥180、3 つまで。拠点から 6 マス以上）。隣に立つと預けられる' },
  { type: 'finish', description: '今ここでランを終える（袋の中身は拠点・出張所の隣でなければ失う）' },
];
