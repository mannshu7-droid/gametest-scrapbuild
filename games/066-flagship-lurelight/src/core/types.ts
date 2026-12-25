/**
 * 066-flagship-lurelight の型。core は純 TS（描画・DOM に触らない）。
 * 見下ろしの暗い森の空き地（30×20）。真ん中に焚き火（受け皿＝預けた額）、四方の縁に巣穴。
 */

/** マスの種類 */
export const T = {
  GRASS: 0, // 歩ける草地
  TREE: 1, // 木（通れない・掘れない）
  ROCK: 2, // 岩（通れない・掘れない）
  ORE: 3, // 銀の鉱石（手で掘れる、¥3）
  CRYS: 4, // 硬い結晶（手では掘れない。照らされた採り機だけが掘る）
  AMBER: 5, // 巣の琥珀（群れを凌いだ後の静けさの間だけ巣穴のまわりに出る、手で掘れる）
  DEN: 6, // 巣穴（群れが出てくる）
  FIRE: 7, // 焚き火（通れない、まわりが明るい・預ける所）
} as const;
export type Tile = (typeof T)[keyof typeof T];

export type Dir = { dx: number; dy: number };

export type Action =
  | { type: 'wait' }
  /** 歩く。その向きに鉱石・琥珀があれば掘り、怪物がいれば叩く */
  | { type: 'move'; dx: number; dy: number }
  /** 足元に灯（¥4） */
  | { type: 'lamp' }
  /** 足元に採り機（¥12、隣に硬い結晶がある時） */
  | { type: 'harv' }
  /** 角笛: 今の気配の分の群れを、自分に一番近い巣穴から呼ぶ */
  | { type: 'horn' };

export interface ActionSpecEntry {
  type: Action['type'];
  params?: Record<string, string>;
  desc: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', desc: '何もしない（1 tick）' },
  { type: 'move', params: { dx: '-1|0|1', dy: '-1|0|1' }, desc: '歩く。向いた先が鉱石・琥珀なら掘る、怪物なら叩く' },
  { type: 'lamp', desc: '足元に灯（¥4、焚き火の預け金から）。半径 3.2 が明るくなる' },
  { type: 'harv', desc: '足元に採り機（¥12）。隣の硬い結晶を、照らされている間だけ掘って焚き火へ送る' },
  { type: 'horn', desc: '角笛。気配 30 以上で、自分に一番近い巣穴から群れを呼ぶ（早く来て、琥珀が 1.5 倍）' },
];

export interface Player {
  x: number;
  y: number;
  /** 描画用の左右の向き */
  face: number;
  fdx: number;
  fdy: number;
  hp: number;
  maxHp: number;
  /** 次に動けるまでの tick */
  cd: number;
  /** 袋（持っている物の値段の列） */
  bag: number[];
  /** 暗さ（暗い所で溜まり、100 で闇の手） */
  dark: number;
}

export interface Lamp {
  id: number;
  x: number;
  y: number;
  hp: number;
}

export interface Harv {
  id: number;
  x: number;
  y: number;
  hp: number;
  /** 掘っている結晶（無ければ -1） */
  tx: number;
  ty: number;
  /** 照らされて動いている */
  on: boolean;
  prog: number;
}

export type MonKind = 'mite' | 'brute' | 'lurk';

export interface Mon {
  id: number;
  kind: MonKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  /** 次に動けるまで */
  cd: number;
  /** 次に噛めるまで */
  acd: number;
  /** 光で焼ける溜まり */
  burn: number;
  swarm: boolean;
  /** 前触れのはぐれ虫（気配が高い間に巣穴から 1 匹ずつ） */
  stray?: boolean;
  face: number;
  /** 逃げる残り（闇の手が奪った後・群れの引き上げ） */
  flee: number;
}

export type Phase = 'calm' | 'warn' | 'fight' | 'hush';

export interface Swarm {
  phase: Phase;
  /** warn: 来るまで・fight: 引き上げまで・hush: 静けさの残り */
  timer: number;
  /** 次の（今の）群れの数 */
  n: number;
  den: number;
  /** 角笛で呼んだ */
  called: boolean;
  /** これまでの群れの回数 */
  idx: number;
  /** まだ巣穴から出ていない数 */
  left: number;
  /** 気配（100 で勝手に来る） */
  noise: number;
  /** 今の静けさの琥珀 1 個の値段 */
  amberVal: number;
  /** 群れを呼んだ（来た）時の気配（琥珀の値段が比例する） */
  heat: number;
  /** はぐれ虫の間隔の計り */
  strayT: number;
}

export interface Metrics {
  score: number;
  mult: number;
  /** 焚き火に預けた額（使った分を含まない、今の額は state.stash） */
  banked: number;
  oreYen: number;
  crysYen: number;
  amberYen: number;
  stolen: number;
  swarms: number;
  called: number;
  kills: number;
  burned: number;
  died: number;
  dawn: number;
  lamps: number;
  harvs: number;
  lampsLost: number;
  harvsLost: number;
  hpLost: number;
  firstSwarm: number;
  /** 群れの間に失った HP の合計 */
  amberLeft: number;
  /** 1 分ごとの焚き火の額 */
  byMin: number[];
  /** 角笛で呼んだ群れ・勝手に来た群れの数の合計 */
  calledN: number;
  autoN: number;
  /** 前触れのはぐれ虫が出た数 */
  strays: number;
  /** 角笛を吹いた時の気配の合計（平均＝callHeat/called） */
  callHeat: number;
}

export interface GameEvent {
  kind: string;
  x: number;
  y: number;
  v?: number;
  s?: string;
}

export interface GameState {
  W: number;
  H: number;
  tick: number;
  seed: number;
  hazard: number;
  grid: number[];
  /** 掘った手数 */
  dmg: number[];
  /** 明るさ（0 暗い・1 灯・2 焚き火） */
  lit: number[];
  /** 結晶の残り（採り機の手数） */
  crysLeft: number[];
  fire: { x: number; y: number };
  player: Player;
  lamps: Lamp[];
  harvs: Harv[];
  mons: Mon[];
  dens: { x: number; y: number }[];
  swarm: Swarm;
  /** 焚き火の預け金（灯・採り機はここから払う） */
  stash: number;
  over: boolean;
  nextId: number;
  metrics: Metrics;
  events: GameEvent[];
}
