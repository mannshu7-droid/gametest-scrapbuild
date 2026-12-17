/**
 * 058-flagship-stormdive の型。core は純TS（描画に依存しない）。
 * 横から見た海中の岩場と、水面の岩礁の上の小屋。小屋から潜って鉱石を掘り、酸素が切れる前に持ち帰って ¥ にする。
 * ¥ はそのまま小屋の壁（西・東・屋根）と強化の通貨。予告された嵐の向きを読んで風上だけ厚くし、嵐の中は手で直す。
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

/** 小屋の面: 西・東・屋根 */
export type Face = 'W' | 'E' | 'R';
export const FACES: Face[] = ['W', 'E', 'R'];
export const FACE_NAME: Record<Face, string> = { W: '西', E: '東', R: '屋根' };
/** 嵐の向き（風上の面）の言い方 */
export const WIND_NAME: Record<Face, string> = { W: '西から', E: '東から', R: '真上から（雹）' };

export type UpgradeId = 'tank' | 'pick' | 'bag' | 'mortar';

export type Action =
  | { type: 'wait' }
  | { type: 'move'; dir: Dir }
  | { type: 'dig'; dir: Dir }
  /** 袋の i 番目を捨てる（沈んで無くなる） */
  | { type: 'drop'; slot: number }
  /** 小屋の中: 面に壁を1枚重ねる（¥） */
  | { type: 'build'; face: Face }
  /** 小屋の中: 面の一番外の壁を直す（¥1） */
  | { type: 'repair'; face: Face }
  /** 野営: 強化を買う（何個でも） */
  | { type: 'buy'; id: UpgradeId }
  /** 野営: 次の日へ出発 */
  | { type: 'skip' };

export interface ActionSpecEntry {
  type: Action['type'];
  params: Record<string, string>;
  desc: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: {}, desc: '何もしない（潜っている間は酸素が減る）' },
  { type: 'move', params: { dir: '0上 1右 2下 3左' }, desc: '1マス泳ぐ。小屋の中（phase=base）で下（2）を押すと潜る（1日 3 回まで＝ボンベ2本＋素潜り1回（酸素半分）。嵐の間は潜れない）。嵐の間は水面が荒れて上がれない（嵐が終わるまで水の中で待つ）。袋が重いほど遅い。水圧の鍵（ボンベの段）より深くへは降りられない' },
  { type: 'dig', params: { dir: '0〜3' }, desc: '隣の岩を1回叩く。硬さ÷つるはしの力の回数で崩れる。鉱石は袋へ。叩くと酸素を余分に使い、岩が揺れる（落石の前触れ）' },
  { type: 'drop', params: { slot: '袋の番号（0〜）' }, desc: '袋の物を1つ捨てる（沈んで無くなる）' },
  { type: 'build', params: { face: 'W|E|R' }, desc: '小屋の中: その面に壁を1枚重ねる（西・東 ¥3・2.5秒、屋根 ¥5・4秒。嵐の中は 2.5 倍かかる）。嵐はその向きの面の一番外の壁から削る' },
  { type: 'repair', params: { face: 'W|E|R' }, desc: '小屋の中: その面の一番外の壁を +10 直す（1秒、¥ はかからない）。嵐の中の手' },
  { type: 'buy', params: { id: 'tank|pick|bag|mortar' }, desc: '野営（phase=camp）: offers の強化を買う（1回の野営で何個でも、同じ物は1回）' },
  { type: 'skip', params: {}, desc: '野営: 次の日へ出発' },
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
    | 'pressure'
    | 'build'
    | 'repair'
    | 'layerBreak'
    | 'breach'
    | 'forecast'
    | 'omen'
    | 'stormStart'
    | 'veerWarn'
    | 'veer'
    | 'stormEnd'
    | 'late'
    | 'rough'
    | 'regrow'
    | 'washed'
    | 'dayStart'
    | 'over';
  x: number;
  y: number;
  v?: number;
  ore?: number;
  text?: string;
}

export interface DiveResult {
  day: number;
  dive: number;
  /** 売れた額（気絶なら 0 か救助代の負） */
  earned: number;
  blackout: boolean;
  lost: number;
  maxDepth: number;
  o2Left: number;
  bag: number[];
  bagW: number;
  bagCap: number;
  drops: number;
  leftFull: number;
  hits: number;
  ticks: number;
  warned: boolean;
  falls: number;
  fallsHome: number;
  fallHits: number;
  spilled: number;
  /** 潜りの中で一番ぎりぎりだった時の「酸素の残り − 帰りの見積もり」 */
  slack: number;
  /** 浮上した時、嵐まで何 tick 残っていたか（予告が出ていなければ -1、嵐の後なら負） */
  toStorm: number;
  /** 予告が出た時に潜っていたか */
  fcWhileDiving: boolean;
  /** 嵐が来た時に潜っていたか（荒れた海） */
  inStorm: boolean;
}

export interface StormResult {
  day: number;
  /** 予告の向き・回った先（なければ空） */
  dir: Face;
  veerTo: Face | '';
  /** 嵐が来た時の厚さ（枚）[西,東,屋根] */
  layers: [number, number, number];
  /** 風上の面の枚数・他の面の合計 */
  windward: number;
  /** 嵐の間に破られた（壁が0枚だった）tick・失った ¥ */
  breachTicks: number;
  lost: number;
  /** 嵐の間に直した回数・重ねた枚数（手） */
  repairs: number;
  builds: number;
  /** 嵐が来た時に小屋にいたか */
  home: boolean;
  /** 嵐が来る前（予告から）に重ねた枚数・使った ¥ */
  preBuilds: number;
  wallSpend: number;
  /** 嵐の前のお金（守る物の大きさ） */
  stash: number;
}

/** 落石の前触れ（t tick 後に (x,y) の水のマスへ岩が崩れ落ちる） */
export interface Fall {
  x: number;
  y: number;
  t: number;
  tile: number;
}

export interface Storm {
  /** 'calm' 予告前 / 'forecast' 予告済み / 'omen' 前触れ / 'storm' 嵐 / 'done' 終わった */
  phase: 'calm' | 'forecast' | 'omen' | 'storm' | 'done';
  /** 日の始まりから何 tick で来るか（予告が出るまでは窓 [arriveMin, arriveMax] だけ見える） */
  arrive: number;
  arriveMin: number;
  arriveMax: number;
  /** 予告が出た時刻（出るまで -1） */
  fcAt: number;
  /** 到着時刻が確定したか（予告の間は arriveMin〜arriveMax のどこか、arrive はその真ん中の見込み。前触れで確定） */
  fixed: boolean;
  /** 嵐の長さ */
  dur: number;
  /** 強さ（1 tick に削る HP） */
  rate: number;
  /** 今の風上（予告が出るまでは見えない＝ '' ） */
  dir: Face | '';
  /** 回る（風見の前触れが出るまでは '' ） */
  veerTo: Face | '';
  /** 回る時刻（日の始まりから）。回らない日は -1。前触れが出るまでは -1 に見せる */
  veerAt: number;
  /** 風見の前触れ（回る veerWarn tick 前） */
  veerWarned: boolean;
  /** 回った後か */
  veered: boolean;
  /** 予告で見せる「回るかもしれない先」 */
  veerCand: Face[];
}

export interface GameState {
  seed: number;
  tick: number;
  W: number;
  H: number;
  surfaceY: number;
  /** 小屋（潜り口）の列 */
  hutX: number;
  tiles: number[];
  ore: number[];
  dmg: number[];
  loose: number[];
  surfDist: number[];
  /** 水面までの帰りに要る酸素（一番安い道） */
  surfCost: number[];
  /** 同じ道の tick（嵐の締め切りに使う） */
  surfTime: number[];
  surfNext: number[];
  rubble: number[];
  falls: Fall[];
  /** 'base' 小屋の中 / 'dive' 潜っている / 'camp' 嵐の後の野営（強化） */
  phase: 'base' | 'dive' | 'camp';
  /** 何日目（0〜）・全部で何日（＝嵐の数） */
  day: number;
  days: number;
  /** 日の始まりからの tick */
  dayT: number;
  /** 今日潜った回数（1日 tanksPerDay 回まで）・全部の潜りの数 */
  dive: number;
  dives: number;
  /** 潜ってからの tick */
  dt: number;
  storm: Storm;
  hut: {
    /** 面ごとの壁（内→外の順の HP。最後が一番外） */
    W: number[];
    E: number[];
    R: number[];
    /** 1枚の最大 HP（モルタルで上がる） */
    maxHp: number;
  };
  player: {
    x: number;
    y: number;
    face: Dir;
    o2: number;
    o2Max: number;
    cd: number;
    bag: BagItem[];
    bagW: number;
    bagCap: number;
    pick: number;
    /** 水圧の鍵: この行より深くへは行けない */
    maxRow: number;
    /** 帰りに要る酸素の見積もり */
    returnEst: number;
    /** 帰りに要る時間の見積もり（tick、嵐の締め切り用） */
    returnTime: number;
    returnRisk: number;
    quake: number;
    drain: number;
    left: boolean;
    maxDepth: number;
  };
  deepest: number;
  /** 手持ち（小屋の金庫）。嵐が破ると減る */
  money: number;
  upgrades: Record<UpgradeId, number>;
  offers: UpgradeId[];
  /** 今の野営で買った物 */
  bought: UpgradeId[];
  results: DiveResult[];
  storms: StormResult[];
  /** 今日の朝に嵐がかき回して出た新しい鉱石のマス */
  fresh: number[];
  events: Ev[];
  over: boolean;
  metrics: {
    /** スコア＝売上 − 壁 − 嵐で失った ¥ − 救助代（強化に使った分は引かない） */
    score: number;
    earned: number;
    blackouts: number;
    deepest: number;
    /** 嵐で失った ¥・壁に使った ¥・直すに使った ¥・強化に使った ¥ */
    stormLost: number;
    wallSpend: number;
    repairSpend: number;
    upSpend: number;
    /** 救助代 */
    rescueSpend: number;
    /** 破られた tick の合計 */
    breachTicks: number;
    dug: number;
  };
}
