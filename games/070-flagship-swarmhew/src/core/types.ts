/**
 * 070-flagship-swarmhew（群れ打ち）の型。069 の岩盤の同心円（打数が目に見えて減る採掘・重い袋と出張所）を土台に、
 * 体力が半分を過ぎると一番外の岩盤の割れ目から虫の群れが来る。晶（中身が見える岩）を割って拾った物は重なり（067 の「倒すと効く」）、
 * 火薬の実が重なるほど群れがまとめて溶ける。時計は無く、体力（1 打＝1・1 歩＝1＋袋の重さ・噛まれる）が尽きた時に預けた額が点。
 */

/** マスの種類: 0 床・1 壁・2 鉱石・3 岩盤・4 拠点・5 晶（拾い物が入った岩、中身が見える）・6 割れ目（群れの出口、通れない） */
export type Cell = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** 重なる拾い物: 0 火薬の実（倒すと爆ぜる）・1 研ぎ石（打つ強さ +）・2 吸い牙（倒すと体力が戻る） */
export type ItemId = 0 | 1 | 2;

export interface Bug {
  id: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  /** 0 小虫・1 甲殻（硬い） */
  kind: 0 | 1;
  /** v0.3.0: 甲殻の殻が手の 1 打で割れた（爆ぜが効く） */
  cracked?: boolean;
  /** 次に動ける・噛めるまでの tick */
  cd: number;
  /** 壁の中を掘り進んでいる */
  burrow: boolean;
  /** 出てきた波 */
  wave: number;
}

export interface Crack {
  x: number;
  y: number;
  /** 方角の名前（北・北東…） */
  dir: string;
}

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
  denied: { what: 'forge' | 'outpost' | 'brew'; why: 'far' | 'money' | 'max' | 'near' | 'close'; need: number } | null;
  /** その輪の鉱石を掘り尽くした（輪の番号、0 は無し） */
  ringDone: number;
  /** 群れの予告（体力が半分を切った） */
  hordeWarn: { inTicks: number; cracks: number[]; n: number } | null;
  /** 波が来た */
  wave: { k: number; n: number; cracks: number[] } | null;
  /** 倒した虫（場所・¥・倒し方） */
  kills: { x: number; y: number; yen: number; by: 'hit' | 'blast'; kind: number }[];
  /** 爆ぜ（場所・半径） */
  blasts: { x: number; y: number; r: number }[];
  /** 虫に当てた（場所・残り HP・強さ） */
  bugHits: { x: number; y: number; left: number; dmg: number; crack?: boolean }[];
  /** 噛まれた（合計の体力） */
  bitten: number;
  /** 吸い牙で戻った体力 */
  healed: number;
  /** 晶を割って拾った */
  item: { id: number; n: number; x: number; y: number; brewed?: number } | null;
  /** v0.2.0: 噛んだ虫の場所（叩く向きの印） */
  biters: { x: number; y: number }[];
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
  /** 群れ（070） */
  kills: number;
  killsHit: number;
  killsBlast: number;
  /** 1 tick に倒した数の最大 */
  maxChain: number;
  /** 倒して得た ¥ */
  bounty: number;
  /** 噛まれて減った体力 */
  bitten: number;
  /** 吸い牙で戻った体力 */
  healed: number;
  /** 拾い物 [火薬の実, 研ぎ石, 吸い牙] */
  items: number[];
  /** 来た波の数 */
  waves: number;
  /** 予告の tick */
  hordeTick: number;
  /** 群れが来てから預けた額（後半の稼ぎ） */
  lateYen: number;
  /** 1 tick に 10 体以上倒した回数（大きな帯） */
  bigChains: number;
  /** v0.2.0: 炉で練った火薬の実の数・払った額 */
  brewed: number;
  brewSpent: number;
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
  /** 群れ（070） */
  bugs: Bug[];
  cracks: Crack[];
  /** 晶の中身（cell が 5 のマスだけ意味がある、-1 は無し） */
  geode: number[];
  /** 重ねた拾い物の数 [火薬の実, 研ぎ石, 吸い牙] */
  items: number[];
  /** 群れが来る体力（これを切ると予告） */
  hordeAt: number;
  /** 予告した tick（0 はまだ） */
  hordeWarnTick: number;
  /** 次の波の tick・出る割れ目の番号・数（予告） */
  nextWaveTick: number;
  nextWaveCracks: number[];
  nextWaveN: number;
  /** v0.2.0: 次の波の甲殻の数・噛む強さ、次に練る火薬の実の値段（0 は練れない） */
  nextWaveShells: number;
  nextBite: number;
  nextBrewCost: number;
  /** 今の波の番号（0 は来ていない） */
  wave: number;
  /** 爆ぜの半径と 1 発の強さ（今の火薬の実の数で。無ければ 0） */
  blastR: number;
  blastDmg: number;
  /** 虫への 1 打の強さ */
  bugDmg: number;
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
  | { type: 'brew' }
  | { type: 'finish' };

export interface ActionSpecEntry {
  type: Action['type'];
  params?: Record<string, string>;
  description: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', description: '何もしない（体力は減らない）' },
  { type: 'move', params: { dx: '-1|0|1', dy: '-1|0|1（斜めは不可）' }, description: '隣へ歩く（体力 1 + 0.35×袋の数、2 tick）。壁・鉱石・晶に向かうと 1 打（体力 1、3 tick）。虫が居るマスに向かうと虫を 1 打（甲殻の 1 打目は殻割り ×3、割れた後は爆ぜが 70% 効く）。割れると床になり、鉱石は袋へ（袋がいっぱいなら割れない）、晶の中身は拾い物（重なる・失わない）。拠点・出張所の隣に立つと袋を預ける' },
  { type: 'forge', description: '拠点の隣で道具の段を上げる（預けた額から払う。¥20/¥60/¥180/¥900）' },
  { type: 'brew', description: '拠点の隣で火薬の実を 1 つ練る（預けた額から払う。¥60・¥120・¥180…と練るほど高い）' },
  { type: 'outpost', description: '今いる床に出張所を置く（¥20/¥60/¥180、3 つまで。拠点から 6 マス以上）。隣に立つと預けられる' },
  { type: 'finish', description: '今ここでランを終える（袋の中身は拠点・出張所の隣でなければ失う）' },
];
