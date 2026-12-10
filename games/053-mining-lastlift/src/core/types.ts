/** 053-mining-lastlift の型（JSON にできる物だけ） */

/** 地形の種類（横から見た地下。y=0 は地上の空、y=1 から下が地面） */
export const T = {
  AIR: 0, // 地上の空（歩ける）
  TUN: 1, // 掘った坑道（歩ける・梯子）
  DIRT: 2, // 土（すぐ掘れる）
  STONE: 3, // 石
  HARD: 4, // 硬い岩（深い所）
  ORE: 5, // 鉱石（1マスに何個も入っている）
  SHAFT: 6, // 巻き上げ機の縦坑（入れた鉱石が地上へ上がる）
} as const;
export type TileKind = (typeof T)[keyof typeof T];

export type Dir = 0 | 1 | 2 | 3; // 上・右・下・左
export const DX = [0, 1, 0, -1] as const;
export const DY = [-1, 0, 1, 0] as const;
export const DIR_NAMES = ['up', 'right', 'down', 'left'] as const;
export type DirName = (typeof DIR_NAMES)[number];

export interface Pocket {
  id: number;
  /** 鉱脈の深さの段（0 浅い・1 中・2 深い） */
  tier: 0 | 1 | 2;
  cells: number[];
  /** はじめの総量 */
  total: number;
}

export interface BeltItem {
  id: number;
  /** このマスに来てからの tick（beltTicks で次へ） */
  t: number;
  /** 鉱石の段（0 銅・1 銀・2 金）。値打ち＝TUNE.val0〜2 */
  tier: number;
}

export interface Machine {
  id: number;
  kind: 'drill' | 'belt';
  x: number;
  y: number;
  /** ベルトの向き（ドリルは未使用） */
  dir: Dir;
  /** ドリル: 次の1個までの残り tick */
  cd: number;
  /** ドリル: たまった鉱石（出す先が無い時、自分が拾える） */
  buf: number;
  /** ドリル: たまった鉱石の段（古い順、長さ＝buf） */
  bufT: number[];
  /** ドリル: 掘った数 */
  mined: number;
  /** ベルト: 上に乗っている鉱石 */
  item: BeltItem | null;
  /** ベルト: 先が詰まって動けなかった tick の連続（詰まりの見える化） */
  jam: number;
  /** 払った値段（片付けると全額返す） */
  paid: number;
}

export interface Player {
  x: number;
  y: number;
  face: Dir;
  /** 次に動けるまでの tick */
  cd: number;
  bag: number;
  /** 背負い袋の中の段（長さ＝bag） */
  bagT: number[];
  bagCap: number;
  /** ベルトを敷きながら歩く */
  lay: boolean;
  /** 掘っている最中のマス（-1 なし）と進み */
  digCell: number;
  digProg: number;
  /** 直前の tick に振った（描画の振り） */
  swung: boolean;
}

export interface Lift {
  lv: number;
  /** 縦坑に入って上がるのを待つ鉱石 */
  queue: number;
  /** 縦坑の溜まりの段（古い順、長さ＝queue） */
  qT: number[];
  cap: number;
  cd: number;
  /** 運び上げた値打ちの合計（＝ノルマの進み・¥） */
  delivered: number;
  /** 運び上げた個数 */
  items: number;
  /** 直前の tick に満杯だった */
  full: boolean;
}

export type Ev =
  | { k: 'dig'; x: number; y: number; tile: TileKind }
  | { k: 'chip'; x: number; y: number; tile: TileKind }
  | { k: 'ore'; x: number; y: number; by: 'hand' | 'drill'; mx?: number; my?: number }
  | { k: 'deplete'; x: number; y: number; pocket: number; pocketDone: boolean }
  | { k: 'deliver'; n: number; by: 'hand' | 'lift' }
  | { k: 'up'; n: number; tier: number }
  | { k: 'place'; kind: 'drill' | 'belt'; x: number; y: number; cost: number }
  | { k: 'remove'; kind: 'drill' | 'belt'; x: number; y: number; refund: number }
  | { k: 'upgrade'; lv: number; cost: number; what: 'lift' | 'belt' | 'drill' }
  | { k: 'pickup'; x: number; y: number; n: number }
  | { k: 'deny'; x: number; y: number; why: string }
  | { k: 'banner'; text: string; color?: string };

export interface Metrics {
  /** 全部運び上げた tick（-1 まだ） */
  clearTick: number;
  /** 分ごとの運び上げた数 */
  upPerMin: number[];
  /** 最初のドリルを置いた tick */
  firstDrillTick: number;
  /** ベルトで初めて縦坑に入った tick */
  firstFlowTick: number;
  /** 手で掘った数・ドリルが掘った数 */
  handMined: number;
  drillMined: number;
  /** 手で縦坑に入れた数 */
  handIn: number;
  /** 巻き上げ機が満杯だった tick */
  liftFullTicks: number;
  /** 詰まっていたベルト×tick の合計 */
  beltJamTicks: number;
  /** 使ったお金 */
  spent: { drill: number; belt: number; lift: number; beltUp: number; blade: number };
  drillsPlaced: number;
  beltsPlaced: number;
  maxDrills: number;
  /** 分ごとの律速（'lift' | 'belt' | 'drill' | 'hand'） */
  bottleneck: string[];
  /** 半分・4分の3を運び上げた tick */
  halfTick: number;
  q3Tick: number;
  /** 歩いたマス */
  walked: number;
  /** 縦坑への入口（ベルトが縦坑に入るマス）の最大数 */
  maxEntries: number;
  /** ベルトの強化をした tick（-1 まだ） */
  beltUpTick: number[];
}

export interface GameState {
  version: string;
  seed: number;
  tick: number;
  W: number;
  H: number;
  shaftX: number;
  tiles: number[];
  /** 掘るのに残った tick（固い所） */
  hp: number[];
  /** 鉱石の残り（ORE のマスだけ） */
  ore: number[];
  /** 鉱石の段（0〜2、ORE のマスだけ意味がある） */
  tier: number[];
  pockets: Pocket[];
  machines: Machine[];
  player: Player;
  lift: Lift;
  money: number;
  /** 鉱脈の総量＝ノルマ */
  quota: number;
  /** 締め切り（tick） */
  limit: number;
  over: boolean;
  won: boolean;
  /** 次のドリルの値段・巻き上げ機の次の値段（-1 は最大） */
  drillCost: number;
  liftCost: number;
  /** ベルトの段（1〜3）と次の値段（-1 は最大） */
  beltLv: number;
  beltCost: number;
  /** ドリルの刃の段（1〜3、全部のドリルが速くなる）と次の値段（-1 は最大） */
  bladeLv: number;
  bladeCost: number;
  /** 毎分の能力（掘る・巻き上げる・ベルト1本・縦坑への入口の数） */
  rates: { drill: number; lift: number; inflow: number; lane: number; entries: number };
  /** 今の律速 */
  bottleneck: string;
  events: Ev[];
  metrics: Metrics;
}

export type Action =
  | { type: 'wait' }
  | { type: 'move'; dir: DirName }
  | { type: 'place'; kind: 'drill' }
  | { type: 'remove' }
  | { type: 'lay'; on: boolean }
  | { type: 'upgrade'; what?: 'lift' | 'belt' | 'drill' };

export interface ActionSpecEntry {
  type: Action['type'];
  params: Record<string, string>;
  description: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: {}, description: '何もしない（1tick）' },
  { type: 'move', params: { dir: 'up|right|down|left' }, description: '歩く。土・石に向かうと掘る（数tick押し続ける）、鉱石に向かうと1個ずつ手で掘って背負い袋へ。縦坑に入ると背負い袋を巻き上げ機に入れる' },
  { type: 'place', params: { kind: 'drill' }, description: '今いるマスにドリルを置く（周り5×5に鉱石が要る）。値段は最初の1台 ¥35、2台目から ¥50＋置いている台数×¥30' },
  { type: 'remove', params: {}, description: '今いるマスのドリル・ベルトを片付ける（値段を全額返す）' },
  { type: 'lay', params: { on: 'boolean' }, description: 'ベルトを敷きながら歩く（離れたマスに、歩いた向きのベルトを1マス ¥1 で置く）' },
  { type: 'upgrade', params: { what: 'lift|belt|drill（省略で lift）' }, description: '巻き上げ機（lift）・全部のベルト（belt、1本の流れの上限が上がる）・全部のドリルの刃（drill、掘る速さ）を強化する（どこからでも）' },
];
