/**
 * 057-mining-lastbreath の型。core は純TS（描画に依存しない）。
 * 横から見た海中の岩場。水面の船から潜り、岩を掘って鉱石を袋に入れ、酸素が切れる前に浮上する。
 */

/** マスの種類 */
export const T = {
  WATER: 0,
  /** 砂（浅い・柔らかい） */
  SAND: 1,
  /** 岩 */
  STONE: 2,
  /** 硬い岩 */
  HARD: 3,
  /** 玄武岩（深い・とても硬い） */
  BASALT: 4,
  /** 掘れない岩盤（左右の壁と底） */
  BEDROCK: 5,
} as const;
export type Tile = (typeof T)[keyof typeof T];

/** 鉱石（0 なし） */
export const ORE = { NONE: 0, COPPER: 1, SILVER: 2, GOLD: 3, GEM: 4 } as const;
export type OreId = 1 | 2 | 3 | 4;
export const ORE_NAME = ['', '銅', '銀', '金', '宝石'];

export type Dir = 0 | 1 | 2 | 3; // 上 右 下 左
export const DX = [0, 1, 0, -1];
export const DY = [-1, 0, 1, 0];
export const DIR_NAME = ['上', '右', '下', '左'];

export type UpgradeId = 'tank' | 'pick' | 'bag' | 'fins';

export type Action =
  | { type: 'wait' }
  | { type: 'move'; dir: Dir }
  | { type: 'dig'; dir: Dir }
  /** 袋の i 番目を捨てる（沈んで無くなる） */
  | { type: 'drop'; slot: number }
  /** 船の上: 強化を買う */
  | { type: 'buy'; id: UpgradeId }
  /** 船の上: 買わずに次の潜りへ */
  | { type: 'skip' };

export interface ActionSpecEntry {
  type: Action['type'];
  params: Record<string, string>;
  desc: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: {}, desc: '何もしない（酸素は減る）' },
  { type: 'move', params: { dir: '0上 1右 2下 3左' }, desc: '1マス泳ぐ。袋が重いほど次に動けるまでが長い。岩に向かうと何もしない（dig を使う）' },
  { type: 'dig', params: { dir: '0〜3' }, desc: '隣の岩を1回叩く。硬さ÷つるはしの力の回数で崩れ、水になる。鉱石は袋へ（入らなければその場に落ちる）。叩くと酸素を余分に使う' },
  { type: 'drop', params: { slot: '袋の番号（0〜）' }, desc: '袋の物を1つ捨てる（沈んで無くなる）。重い袋は泳ぎが遅く酸素を食う' },
  { type: 'buy', params: { id: 'tank|pick|bag|fins' }, desc: '船の上（phase=boat）: 強化を買う。offers の3つから1つ' },
  { type: 'skip', params: {}, desc: '船の上: 買わずに次の潜りへ' },
];

export interface BagItem {
  ore: OreId;
  w: number;
  v: number;
  /** 掘った深さ（行） */
  y: number;
}

export interface Ev {
  kind:
    | 'hit'
    | 'break'
    | 'ore'
    | 'oreFull'
    | 'pickup'
    | 'drop'
    | 'warn'
    | 'blackout'
    | 'surface'
    | 'sell'
    | 'deepest'
    | 'buy'
    | 'diveStart'
    | 'fallWarn'
    | 'fall'
    | 'fallHit'
    | 'spill'
    | 'over';
  x: number;
  y: number;
  v?: number;
  ore?: number;
  text?: string;
}

export interface DiveResult {
  dive: number;
  /** 売れた額（気絶なら 0） */
  earned: number;
  /** 気絶して袋を失ったか */
  blackout: boolean;
  /** 失った袋の値段 */
  lost: number;
  maxDepth: number;
  /** 浮上した時の酸素の残り（割合） */
  o2Left: number;
  /** 浮上した時の袋（鉱石ごとの数）[銅,銀,金,宝石] */
  bag: number[];
  bagW: number;
  bagCap: number;
  /** 捨てた数・満杯で置いてきた数・拾い直した数 */
  drops: number;
  dropValue: number;
  leftFull: number;
  pickups: number;
  /** 叩いた回数・崩した岩 */
  hits: number;
  broke: number;
  /** 帰りの見積もりを切ってから浮上を始めるまでの最大の超過（酸素） */
  ticks: number;
  /** 時間の内訳（tick）: 掘る・泳ぐ（下り/上り）・待つ */
  t: { dig: number; down: number; up: number; side: number; idle: number };
  /** 「帰り分を切った」警告が出たか */
  warned: boolean;
  /** 落石: 前触れの数・崩れた数・帰り道を塞いだ数（浮上を決めた後）・崩れた岩を叩いた回数・当たった数 */
  falls: number;
  fallsLanded: number;
  fallsHome: number;
  rubbleHits: number;
  fallHits: number;
  /** 落石に当たってこぼれた数・値段（v3） */
  spilled: number;
  spillValue: number;
  /** 潜りの中で一番ぎりぎりだった時の「酸素の残り − 帰りの見積もり」（負なら帰り分を切った） */
  slack: number;
}

/** 落石の前触れ（t tick 後に (x,y) の水のマスへ岩が崩れ落ちる） */
export interface Fall {
  x: number;
  y: number;
  t: number;
  /** 崩れてくる岩の種類 */
  tile: number;
}

export interface GameState {
  seed: number;
  tick: number;
  W: number;
  H: number;
  /** 水面の行（この行に戻ると浮上） */
  surfaceY: number;
  tiles: number[];
  ore: number[];
  /** 叩いた回数（崩れるまで） */
  dmg: number[];
  /** 落ちている鉱石（満杯で置いてきた物）。0 なし */
  loose: number[];
  /** 水面までの泳ぎのマス数（surfNext をたどった時の歩数。届かなければ -1） */
  surfDist: number[];
  /** 水面までの帰りに要る酸素（今の袋の重さ・岩は掘る手間込み、一番安い道） */
  surfCost: number[];
  /** 水面へ向かう一番安い道の次のマス（-1 は水面・届かない） */
  surfNext: number[];
  /** 落石で崩れてきた岩（1）。描き分け用 */
  rubble: number[];
  /** 落石の前触れ（砂がこぼれている所） */
  falls: Fall[];
  phase: 'dive' | 'boat';
  /** 何回目の潜り（0〜） */
  dive: number;
  dives: number;
  /** 潜ってからの tick */
  dt: number;
  player: {
    x: number;
    y: number;
    face: Dir;
    o2: number;
    o2Max: number;
    /** 次に動ける・叩けるまでの tick */
    cd: number;
    bag: BagItem[];
    bagW: number;
    bagCap: number;
    pick: number;
    /** 帰りに要る酸素の見積もり（今の重さ・今の位置から・今の道） */
    returnEst: number;
    /** 前触れの出ている落石のうち、帰り道で自分が通る前に崩れる物を掘り直す酸素（見積もりには入れない） */
    returnRisk: number;
    /** 岩の揺れ（叩くと +1、だんだん収まる）。揺れているほど落石の前触れが出やすい */
    quake: number;
    /** 今の1tickの酸素の減り */
    drain: number;
    /** 潜った（水面から下へ出た） */
    left: boolean;
    /** 今回の潜りで一番深い行 */
    maxDepth: number;
  };
  /** これまでに一番深く届いた行（全部の潜りで） */
  deepest: number;
  money: number;
  upgrades: Record<UpgradeId, number>;
  offers: UpgradeId[];
  results: DiveResult[];
  events: Ev[];
  over: boolean;
  metrics: {
    earned: number;
    blackouts: number;
    deepest: number;
    perDive: number[];
    /** 掘って水にしたマスの数（落石を除く）・岩の上面から入った縦坑の口の数 */
    dug: number;
    shafts: number;
  };
}
