/** 054-flagship-liftwall の型（JSON にできる物だけ） */

/** 地形の種類（横から見た地下。y=0 は地上の通り道、y=1 から下が地面） */
export const T = {
  AIR: 0, // 地上の通り道（歩ける）
  TUN: 1, // 掘った坑道・堀（歩ける・梯子）
  DIRT: 2, // 土（すぐ掘れる）
  STONE: 3, // 石
  HARD: 4, // 硬い岩（深い所）
  ORE: 5, // 鉱石（1マスに何個も入っている）
  SHAFT: 6, // 巻き上げ機の縦坑（入れた鉱石が地上へ上がる＝拠点）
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
  /** はじめの総量（値打ち） */
  total: number;
}

export interface BeltItem {
  id: number;
  t: number;
  tier: number;
}

export interface Machine {
  id: number;
  kind: 'drill' | 'belt';
  x: number;
  y: number;
  dir: Dir;
  cd: number;
  buf: number;
  bufT: number[];
  mined: number;
  item: BeltItem | null;
  jam: number;
  paid: number;
}

/** 武器（052 の4種）と受け身（4種） */
export const WEAPONS = ['whip', 'wand', 'pot', 'aura'] as const;
export type WeaponId = (typeof WEAPONS)[number];
export const PASSIVES = ['might', 'mason', 'miner', 'oil'] as const;
export type PassiveId = (typeof PASSIVES)[number];
/** 進化の組（武器 Lv5 ＋この受け身） */
export const EVO_PAIR: Record<WeaponId, PassiveId> = { whip: 'might', wand: 'miner', pot: 'oil', aura: 'mason' };
export const NAMES: Record<string, string> = {
  whip: '鞭',
  wand: '杖',
  pot: '壺',
  aura: '香炉',
  might: '腕力',
  mason: '石工',
  miner: '鉱夫',
  oil: '油職人',
  whipE: '大鎌',
  wandE: '雷の杖',
  potE: '火炎壺',
  auraE: '城の香炉',
};

export interface Weapon {
  id: WeaponId;
  lv: number;
  evo: boolean;
  cd: number;
  /** 鞭: 次に振る向き（1 右・-1 左） */
  side: number;
  kills: number;
}

export interface Card {
  kind: 'weapon' | 'passive' | 'evo' | 'heal';
  id: string;
  /** 取った後の段 */
  lv: number;
  text: string;
  /** v0.3.0: 宝箱の札（組がそろえばその場で進化） */
  chest?: boolean;
}

export interface Player {
  x: number;
  y: number;
  face: Dir;
  cd: number;
  bag: number;
  bagT: number[];
  bagCap: number;
  /** 敷きながら歩く（地下＝ベルト、地上＝壁） */
  lay: boolean;
  digCell: number;
  digProg: number;
  swung: boolean;
  lv: number;
  xp: number;
  /** 次の段までの経験 */
  next: number;
  weapons: Weapon[];
  passives: Record<string, number>;
}

export interface Lift {
  lv: number;
  queue: number;
  qT: number[];
  cap: number;
  cd: number;
  delivered: number;
  items: number;
  full: boolean;
}

export interface Enemy {
  id: number;
  kind: 'walker' | 'brute';
  /** 列（0〜W-1） */
  x: number;
  /** 0＝地上、1 以上＝堀の中の深さ */
  d: number;
  /** 進む向き（1 右へ・-1 左へ） */
  dir: number;
  hp: number;
  maxHp: number;
  /** 次の行動までの tick（歩く・登る） */
  cd: number;
  state: 'walk' | 'climb' | 'bash' | 'core' | 'fall';
  /** 直前の tick に当たった（描画の白フラッシュ） */
  hit: number;
  /** 西（左）から来たか */
  west: boolean;
}

export interface Jar {
  x: number;
  /** 置いた深さ（堀の底） */
  y: number;
  cd: number;
  fired: number;
  kills: number;
}

export interface WaveDef {
  at: number;
  walkers: number;
  brutes: number;
  /** 出てくるのにかかる tick */
  span: number;
  hpMul: number;
  name: string;
  big: boolean;
}

export type KillBy = WeaponId | 'oil' | 'fall';

export type Ev =
  | { k: 'dig'; x: number; y: number; tile: TileKind }
  | { k: 'chip'; x: number; y: number; tile: TileKind }
  | { k: 'ore'; x: number; y: number; by: 'hand' | 'drill'; mx?: number; my?: number }
  | { k: 'deplete'; x: number; y: number; pocket: number; pocketDone: boolean }
  | { k: 'deliver'; n: number; by: 'hand' | 'lift' }
  | { k: 'up'; n: number; tier: number }
  | { k: 'place'; kind: 'drill' | 'belt' | 'wall' | 'jar'; x: number; y: number; cost: number }
  | { k: 'remove'; kind: 'drill' | 'belt' | 'wall' | 'jar'; x: number; y: number; refund: number }
  | { k: 'upgrade'; lv: number; cost: number; what: 'lift' | 'belt' | 'drill' | 'wall' | 'oil' }
  | { k: 'pickup'; x: number; y: number; n: number }
  | { k: 'deny'; x: number; y: number; why: string }
  | { k: 'banner'; text: string; color?: string; key?: string }
  | { k: 'spawn'; id: number; x: number; kind: string }
  | { k: 'hit'; id: number; x: number; d: number; dmg: number; by: KillBy }
  | { k: 'kill'; id: number; x: number; d: number; by: KillBy; kind: string; xp: number }
  | { k: 'swing'; w: WeaponId; x: number; side: number; r: number; evo: boolean }
  | { k: 'bolt'; tx: number; td: number; evo: boolean }
  | { k: 'boom'; x: number; d: number; r: number; evo: boolean }
  | { k: 'burn'; x0: number; x1: number; n: number }
  | { k: 'fall'; id: number; x: number; d: number }
  | { k: 'bash'; x: number; dmg: number; broke: boolean }
  | { k: 'core'; dmg: number }
  | { k: 'levelup'; lv: number }
  | { k: 'pick'; card: Card }
  | { k: 'wave'; i: number; name: string }
  | { k: 'reveal'; x0: number; x1: number; y: number }
  | { k: 'chest'; i: number }
  | { k: 'waveEnd'; i: number; kills: number; coreLost: number };

export interface WaveStat {
  name: string;
  kills: number;
  coreLost: number;
  /** 西（左）から来た数 */
  west: number;
  /** 堀に落ちた数 */
  fell: number;
  by: Record<string, number>;
  /** 壁が受けたダメージ */
  wallDmg: number;
  spawned: number;
  endTick: number;
}

export interface Metrics {
  upPerMin: number[];
  firstDrillTick: number;
  firstFlowTick: number;
  handMined: number;
  drillMined: number;
  handIn: number;
  liftFullTicks: number;
  beltJamTicks: number;
  spent: { drill: number; belt: number; lift: number; beltUp: number; blade: number; wall: number; jar: number; wallUp: number; oilUp: number; fuel: number };
  drillsPlaced: number;
  beltsPlaced: number;
  wallsPlaced: number;
  jarsPlaced: number;
  maxDrills: number;
  bottleneck: string[];
  walked: number;
  maxEntries: number;
  /** 波ごとの戦績 */
  waves: WaveStat[];
  /** 拠点が受けたダメージの合計 */
  coreLost: number;
  /** 敵が最初に倒れた tick */
  firstKillTick: number;
  /** 進化した tick（武器ごと） */
  evoTick: Record<string, number>;
  picks: string[];
  /** 地上（y≤1）にいた tick・波の間に地上にいた tick */
  surfaceTicks: number;
  waveTicks: number;
  waveSurface: number;
  /** 掘った値打ちの段ごとの合計（銅・銀・金） */
  upByTier: number[];
  /** 波の開始時点の所持金と自動化の能力 */
  atWave: { money: number; drill: number; walls: number; jars: number; moat: number; lv: number }[];
}

export interface GameState {
  version: string;
  seed: number;
  tick: number;
  W: number;
  H: number;
  shaftX: number;
  tiles: number[];
  hp: number[];
  ore: number[];
  tier: number[];
  pockets: Pocket[];
  machines: Machine[];
  player: Player;
  lift: Lift;
  money: number;
  /** 拠点（巻き上げ機の櫓）の HP */
  core: number;
  coreMax: number;
  /** 地上の壁の HP（列ごと、0 は無し） */
  wall: number[];
  wallMax: number;
  /** 壁の段（全部の壁）と次の値段（-1 は最大） */
  wallLv: number;
  wallUpCost: number;
  /** 油の段（全部の油壺）と次の値段 */
  oilLv: number;
  oilUpCost: number;
  jars: Jar[];
  enemies: Enemy[];
  waves: WaveDef[];
  /** 次の波（0 始まり、waves.length で全部来た） */
  waveIdx: number;
  /** 今出てきている波（-1 なし）と出した数 */
  active: number;
  spawned: number;
  /** 西から来ると見込む割合（今の守りで、0〜1） */
  westShare: number;
  /** v0.2.0: 主脈のマス（第2波を凌ぐまで硬い岩）と見えたか */
  mother: number[];
  motherShown: boolean;
  /** レベルアップの3択（空なら無し。ある間は時間が止まる） */
  choices: Card[];
  over: boolean;
  won: boolean;
  drillCost: number;
  liftCost: number;
  beltLv: number;
  beltCost: number;
  bladeLv: number;
  bladeCost: number;
  rates: { drill: number; lift: number; inflow: number; lane: number; entries: number };
  bottleneck: string;
  events: Ev[];
  metrics: Metrics;
}

export type Action =
  | { type: 'wait' }
  | { type: 'move'; dir: DirName }
  | { type: 'place'; kind: 'drill' | 'wall' | 'jar' }
  | { type: 'remove' }
  | { type: 'lay'; on: boolean }
  | { type: 'upgrade'; what?: 'lift' | 'belt' | 'drill' | 'wall' | 'oil' }
  | { type: 'pick'; i: number };

export interface ActionSpecEntry {
  type: Action['type'];
  params: Record<string, string>;
  description: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: {}, description: '何もしない（1tick）。レベルアップの3択が出ている間は時間が止まる' },
  { type: 'move', params: { dir: 'up|right|down|left' }, description: '歩く。土・石に向かうと掘る（地上から下へ掘ると堀になる）、鉱石に向かうと手で掘って背負い袋へ。縦坑（拠点）に入ると背負い袋を巻き上げ機に入れる' },
  { type: 'place', params: { kind: 'drill|wall|jar' }, description: 'drill: 坑道にドリル（周り5×5に鉱石）。wall: 地上の足元に壁（¥10、自分は通れる・敵は壊す）。jar: 堀の底に油壺（¥40、堀に3体沈むと燃える・15秒で詰め直し）' },
  { type: 'remove', params: {}, description: '足元のドリル・ベルト・壁・油壺を片付ける（値段を全額返す）' },
  { type: 'lay', params: { on: 'boolean' }, description: '敷きながら歩く: 地下ではベルト（¥1/マス）、地上では壁（¥10/マス）＝範囲の作業' },
  { type: 'upgrade', params: { what: 'lift|belt|drill|wall|oil（省略で lift）' }, description: '巻き上げ機・全部のベルト・全部のドリルの刃・全部の壁（HP）・全部の油壺（ダメージ）を強化する（どこからでも）' },
  { type: 'pick', params: { i: '0|1|2' }, description: 'レベルアップの3択から1枚取る' },
];
