/**
 * 060-building-orderwood（注文の森）の状態とアクションの型。
 * すべて JSON にできる形（Map/Set/クラスは使わない）。
 */

export const W = 15;
export const H = 15;
/** 区画（3×3 マス）の数: 5×5。真ん中 (2,2) が最初の野営地 */
export const GS = 3;
export const GW = 5;
export const GH = 5;
export const HEARTH = { x: 7, y: 7 };

/** 地面の種類。森（霧の中）の区画は開くまで中身が分からない（ただし開ける区画の中身は先に見える） */
export type Terrain = 'ground' | 'tree' | 'clay' | 'bush' | 'ruin';

export type Good = 'wood' | 'clay' | 'berry' | 'plank' | 'brick' | 'pie';
export const GOODS: Good[] = ['wood', 'clay', 'berry', 'plank', 'brick', 'pie'];
export const GOOD_JA: Record<Good, string> = { wood: '木', clay: '粘土', berry: '木の実', plank: '板', brick: 'レンガ', pie: 'パイ' };

export type Kind = 'hearth' | 'road' | 'cutter' | 'pit' | 'gather' | 'saw' | 'kiln' | 'bake' | 'fire' | 'depot';
export const BUILD_KINDS: Kind[] = ['road', 'cutter', 'pit', 'gather', 'saw', 'kiln', 'bake', 'fire', 'depot'];
export const KIND_JA: Record<Kind, string> = {
  hearth: '焚き火（倉庫）',
  road: '道',
  cutter: '木こり小屋',
  pit: '粘土掘り',
  gather: '摘み小屋',
  saw: '製材所',
  kiln: 'レンガ窯',
  bake: 'パン窯',
  fire: '見張りの篝火',
  depot: '倉庫（運び先）',
};

export type Stock = Record<Good, number>;

export interface Tile {
  t: Terrain;
  /** その区画が開いているか（false＝霧の森） */
  open: boolean;
}

export type GladeKind = 'camp' | 'forest' | 'clay' | 'berry' | 'ruin' | 'meadow' | 'unknown';
export const GLADE_JA: Record<GladeKind, string> = { camp: '野営地', forest: '深い林', clay: '粘土の沢', berry: '木の実の藪', ruin: '古い遺跡（危険）', meadow: '草地', unknown: '？（中身が見えない）' };

export interface Glade {
  gx: number;
  gy: number;
  kind: GladeKind;
  open: boolean;
  /** 開いた区画に隣り合う＝中身が先に見えていて開けられる */
  seen: boolean;
  /** 危険な区画（開くと敵意が大きく上がる。遺跡の褒美つき） */
  danger: boolean;
  /** 中身の数（先に見せる: 木・粘土・藪） */
  trees: number;
  clay: number;
  bush: number;
}

export interface Building {
  id: number;
  kind: Kind;
  x: number;
  y: number;
  /** 建設の残り tick（0 で完成） */
  build: number;
  /** 仕事の進み（tick） */
  work: number;
  /** 'idle' 待ち / 'work' 作業中 / 'carry' 運搬中（作業者が焚き火へ往復している） */
  phase: 'idle' | 'work' | 'carry';
  /** 待っている理由（表示用） */
  why: '' | 'road' | 'folk' | 'input' | 'wither' | 'site' | 'paused';
  /** 森の影に枯らされた（直すまで止まる） */
  wither: boolean;
  /** この建物が作った数（戦績） */
  made: number;
  /** 作業者がいるか */
  staffed: boolean;
  /** 止めている（作業者を他へ回す） */
  paused: boolean;
}

export interface Carrier {
  id: number;
  bid: number;
  good: Good;
  n: number;
  /** 建物の隣の道 → 焚き火 までの道のりのマス（x,y の組） */
  path: number[];
  /** 進んだ tick */
  t: number;
  /** 片道の tick */
  len: number;
}

export interface Shadow {
  id: number;
  x: number;
  y: number;
  target: number;
  /** 建物の隣に着いてからの tick（満ちると枯らす） */
  gnaw: number;
  /** 出てからの tick（life で森へ帰る） */
  age: number;
}

export type Reward = 'folk' | 'crate' | 'calm';
export const REWARD_JA: Record<Reward, string> = { folk: '入植者 +2', crate: '木 +10・板 +4', calm: '森を鎮める（敵意 −60）' };

export interface Order {
  id: number;
  need: { g: Good; n: number }[];
  rep: number;
  reward: Reward;
  /** 出された tick */
  at: number;
}

export interface GameEvent {
  type:
    | 'made'
    | 'arrive'
    | 'built'
    | 'place'
    | 'open'
    | 'deliver'
    | 'wither'
    | 'dispel'
    | 'spawn'
    | 'repair'
    | 'pause'
    | 'level'
    | 'ruin'
    | 'win'
    | 'lose'
    | 'fail';
  x?: number;
  y?: number;
  g?: Good;
  n?: number;
  text?: string;
  v?: number;
}

export interface Metrics {
  score: number;
  rep: number;
  win: boolean;
  /** 勝った（評判が満ちた）tick、負けは -1 */
  winTick: number;
  delivered: number;
  /** 注文が出てから提出するまでの tick の合計（平均の待ちを出す） */
  holdTicks: number;
  maxLevel: number;
  /** 敵意 Lv2 以上にいた tick */
  lv2Ticks: number;
  shadows: number;
  withered: number;
  dispelled: number;
  glades: number;
  dangerGlades: number;
  buildings: number;
  roads: number;
  made: Record<Good, number>;
  /** 苛立ちの最大 */
  maxImp: number;
  /** 提出の時の敵意 Lv が上がった回数（自分で上げた） */
  pushUps: number;
  /** 道のりの平均（作る建物の、焚き火までのマス） */
  meanDist: number;
  /** 最初の Lv2（影が出始める）の tick、無ければ -1 */
  firstLv2: number;
}

export interface GameState {
  seed: number;
  tick: number;
  over: boolean;
  win: boolean;
  tiles: Tile[];
  glades: Glade[];
  buildings: Building[];
  carriers: Carrier[];
  shadows: Shadow[];
  stock: Stock;
  folk: number;
  /** 作業者のいる建物の数 */
  busy: number;
  orders: (Order | null)[];
  /** 次に出る注文（先に見せる） */
  next: Order;
  /** 女王の苛立ち（0〜14、14 で負け） */
  imp: number;
  impMax: number;
  /** 評判（repWin で勝ち） */
  rep: number;
  repWin: number;
  /** 敵意 = 時間で上がる土台 + 熱（評判・開拓・伐採で上がり、ゆっくり冷める） */
  hostBase: number;
  /** 森の記憶（段を越えて土台が上がった回数） */
  scars?: number;
  heat: number;
  host: number;
  level: number;
  /** 次の区画を開く値段（木） */
  openCost: number;
  /** 提出で上がる敵意の熱（評判1点あたり、先に見せる） */
  repHeat: number;
  /** 森の影が出始める Lv */
  shadowLv: number;
  /** 篝火の半径 */
  fireR: number;
  /** 最後に届けた tick（続けて届けると熱が重なる、v0.3.0） */
  lastDeliver: number;
  /** 次に届けた時の熱の倍率（序盤の熱・続けて届けた熱を含む、先に見せる） */
  heatMul: number;
  /** 区画を開ける回数（ルール上の数ではなく表示用） */
  events: GameEvent[];
  metrics: Metrics;
}

export type Action =
  | { type: 'wait' }
  | { type: 'build'; kind: Kind; x: number; y: number }
  | { type: 'open'; gx: number; gy: number }
  | { type: 'deliver'; slot: number }
  | { type: 'repair'; x: number; y: number }
  | { type: 'pause'; x: number; y: number }
  | { type: 'demolish'; x: number; y: number };

export interface ActionSpecEntry {
  type: Action['type'];
  params: Record<string, string>;
  desc: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: {}, desc: '何もしない（1tick 進む）' },
  {
    type: 'build',
    params: { kind: BUILD_KINDS.join('|'), x: '0..14', y: '0..14' },
    desc: '開いた区画の空き地に建てる（値段は stock から引く）。道以外は隣に焚き火へつながる道が要る。木こり・摘みは近くの木・藪の数で速さが変わる。粘土掘りは粘土の上。倉庫（depot）は焚き火とつながると運び先になる（運搬は一番近い運び先へ）',
  },
  { type: 'open', params: { gx: '0..4', gy: '0..4' }, desc: '中身が見えている区画（seen）を木で切り開く。敵意の熱が上がる（危険な区画は大きく、遺跡の褒美つき）' },
  { type: 'deliver', params: { slot: '0|1' }, desc: '注文を提出する: 品物を引き、評判 +rep・苛立ち −rep・褒美。敵意の熱が rep×repHeat×heatMul 上がる（序盤と、直前の届けから 30 秒以内は熱が重い。いつ出すかが判断）' },
  { type: 'pause', params: { x: '0..14', y: '0..14' }, desc: '作る建物を止める／動かす（止めると作業者が空いて他の建物へ回る）' },
  { type: 'repair', params: { x: '0..14', y: '0..14' }, desc: '森の影に枯らされた建物を直す（木 3・板 1）' },
  { type: 'demolish', params: { x: '0..14', y: '0..14' }, desc: '建物・道を壊す（値段の半分が戻る）' },
];
