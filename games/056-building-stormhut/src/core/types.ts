/** 056-building-stormhut の型。GameState は JSON にできる形だけ（docs/ai-interface.md） */

/** 地面の種類 */
export const T = {
  GRASS: 0,
  TREE: 1,
  ROCK: 2,
  BOULDER: 3,
  CRYSTAL: 4,
  WALL: 5,
  PAD: 6,
} as const;
export type TileKind = (typeof T)[keyof typeof T];

/** 壁の材料（mat）: 0 なし / 1 木 / 2 石 */
export const MAT = { NONE: 0, WOOD: 1, STONE: 2 } as const;

/** 向き: 0 北 / 1 東 / 2 南 / 3 西（風は「その向きから吹く」） */
export type Dir = 0 | 1 | 2 | 3;
export const DX = [0, 1, 0, -1];
export const DY = [-1, 0, 1, 0];
export const DIR_NAME = ['北', '東', '南', '西'];

export type UpgradeId = 'axe' | 'frame' | 'pack' | 'baro' | 'cloak' | 'lens' | 'kit';
export const UPGRADE_IDS: UpgradeId[] = ['axe', 'frame', 'pack', 'baro', 'cloak', 'lens', 'kit'];

export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  cost: number;
  desc: string;
}

export type Phase = 'expedition' | 'camp' | 'over';

export type EvKind =
  | 'chop'
  | 'mine'
  | 'crystal'
  | 'work'
  | 'build'
  | 'dismantle'
  | 'repair'
  | 'wallhit'
  | 'break'
  | 'gust'
  | 'hurt'
  | 'forecast'
  | 'warn'
  | 'storm'
  | 'veer'
  | 'veerwarn'
  | 'calm'
  | 'sealed'
  | 'breach'
  | 'podland'
  | 'board'
  | 'die'
  | 'strand'
  | 'upgrade'
  | 'expstart'
  | 'over';

export interface GameEvent {
  kind: EvKind;
  x: number;
  y: number;
  v?: number;
  text?: string;
}

export interface Player {
  x: number;
  y: number;
  face: Dir;
  hp: number;
  maxHp: number;
  wood: number;
  stone: number;
  /** この降下で拾った結晶（持ち帰れたら bank へ） */
  crystals: number;
  /** 動けない残り tick（建てる・直す・壊す） */
  busy: number;
  moveCd: number;
  /** 作業中のマス（index）と進み */
  workAt: number;
  work: number;
  /** 嵐に晒されているか（閉じた部屋の外） */
  exposed: boolean;
  /** 閉じた部屋の広さ（閉じていなければ 0） */
  room: number;
}

export interface Storm {
  /** 予告が出る tick（降下の中の時刻） */
  forecastAt: number;
  /** 予告が出たか（出るまで dir1/dir2/窓は -1 で隠す） */
  known: boolean;
  /** 予告の時刻の窓（この間のどこかで来る）。気象計があれば窓の幅は0 */
  startMin: number;
  startMax: number;
  /** 本当の始まり（嵐の前触れ＝始まりの warn tick 前に分かる。それまで -1） */
  start: number;
  end: number;
  /** 途中で風向きが回るか（予告で分かる）と、回る tick（前触れで分かる）。v2: 回る先 dir2 は嵐の中の「風見の前触れ」まで -1 */
  veer: boolean;
  veerAt: number;
  dir1: Dir | -1;
  dir2: Dir | -1;
  /** 強さ。予告では降下ごとの目安（strKnown=false）、気象計か嵐が来ると本当の値 */
  str: number;
  strKnown: boolean;
  /** 今吹いているか、今の風向き（全方位の対照では -1） */
  active: boolean;
  cur: Dir | -1;
  /** 対照: 全方位から吹く（読みの値打ちが消えるはず） */
  omni: boolean;
}

export interface ExpResult {
  exp: number;
  survived: boolean;
  cause: 'ok' | 'hp' | 'strand';
  crystals: number;
  wallsBuilt: number;
  wallsBroken: number;
  repairs: number;
  minHp: number;
  /** 嵐の前に閉じた部屋に入っていた tick 数（入れなかったら負） */
  margin: number;
  /** 嵐の間に晒された tick */
  exposedTicks: number;
  /** 時間の使い方（tick） */
  t: { gather: number; crystal: number; build: number; walk: number; idle: number };
  /** v2: 嵐の間に建てる・直す手を動かした tick と回数 */
  stormBusy: number;
  stormRepairs: number;
  stormRebuilds: number;
  str: number;
  veer: boolean;
}

export interface GameState {
  version: string;
  seed: number;
  tick: number;
  phase: Phase;
  /** 何回目の降下か（0〜4） */
  exp: number;
  /** 降下の中の時刻（tick、10tps） */
  et: number;
  W: number;
  H: number;
  kind: number[];
  /** 壁・木・岩・結晶の残り（壁は HP） */
  hp: number[];
  mat: number[];
  /** 発着場 */
  pad: { x: number; y: number };
  /** 迎えの船: 嵐が止むと (x,y) に降りてきて、departAt に飛び立つ。v3: cands＝予告で見せる候補（端の3か所。空なら発着場）、x,y は降りるまで発着場 */
  pod: { landed: boolean; departAt: number; x: number; y: number; cands: { x: number; y: number }[] };
  player: Player;
  storm: Storm;
  /** 持ち帰った結晶の蓄え */
  bank: number;
  upgrades: UpgradeId[];
  /** 野営（降下の間）の3択 */
  offers: UpgradeId[];
  results: ExpResult[];
  events: GameEvent[];
  over: boolean;
  metrics: Metrics;
}

export interface Metrics {
  survived: number;
  survivedFlags: boolean[];
  bankTotal: number;
  upgrades: number;
  wallsBuilt: number;
  wallsBroken: number;
}

export type Action =
  | { type: 'wait' }
  | { type: 'move'; dir: Dir }
  /** 向いているマスで作業（木を切る・岩を割る・結晶を掘る） */
  | { type: 'work'; dir: Dir }
  /** 隣のマスに壁を建てる（木 2 / 石 2） */
  | { type: 'build'; dir: Dir; mat: 1 | 2 }
  /** 隣の壁を直す（その材料を1つ使う） */
  | { type: 'repair'; dir: Dir }
  /** 隣の壁を壊す（材料が1つ戻る） */
  | { type: 'dismantle'; dir: Dir }
  /** 野営: 強化を1つ買う */
  | { type: 'upgrade'; id: UpgradeId }
  /** 野営: 買わずに次の降下へ */
  | { type: 'skip' };

export interface ActionSpecEntry {
  type: Action['type'];
  params: Record<string, string>;
  desc: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: {}, desc: '何もしない（1tick）' },
  { type: 'move', params: { dir: '0北 1東 2南 3西' }, desc: '1マス歩く（2tickに1歩）。向きも変わる' },
  { type: 'work', params: { dir: '0〜3' }, desc: '隣の木（10）・岩（18）・結晶（30 tick）を続けて作業すると取れる' },
  { type: 'build', params: { dir: '0〜3', mat: '1 木 / 2 石' }, desc: '隣の草地に壁を建てる（材料2、4tick）' },
  { type: 'repair', params: { dir: '0〜3' }, desc: '隣の壁を +30 直す（その材料1、5tick）' },
  { type: 'dismantle', params: { dir: '0〜3' }, desc: '隣の壁を壊す（材料1が戻る、4tick）' },
  { type: 'upgrade', params: { id: UPGRADE_IDS.join('|') }, desc: '野営: 結晶で強化を1つ買って次の降下へ' },
  { type: 'skip', params: {}, desc: '野営: 買わずに次の降下へ' },
];
