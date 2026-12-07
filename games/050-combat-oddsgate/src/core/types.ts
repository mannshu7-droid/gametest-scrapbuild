/** 050-combat-oddsgate の型。state は JSON にできる値だけ（docs/ai-interface.md） */

export type Dir = 'up' | 'down' | 'left' | 'right';
/** 0＝北・1＝東・2＝南 */
export type LaneId = 0 | 1 | 2;
export const LANE_NAMES = ['北', '東', '南'] as const;

export type Action =
  | { type: 'wait' }
  | { type: 'move'; dir: Dir }
  | { type: 'attack' }
  /** 隣（8近傍）か上に立っている門に柵を1枚足す（昼だけ） */
  | { type: 'build' };

export interface ActionSpecEntry {
  type: string;
  params?: Record<string, string>;
  description: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', description: '何もしない（1tick）' },
  { type: 'move', params: { dir: "'up'|'down'|'left'|'right'" }, description: '1マス歩く（2tickに1マス。歩けない tick は向きだけ変わる）' },
  { type: 'attack', description: '手の届く（1.5マス以内）敵のうち拠点に一番近い敵を斬る（2ダメージ、4tickに1回）' },
  { type: 'build', description: '昼、門（北・東・南の道の柵の位置）の上か隣で柵を1枚足す。費用は state.fenceNext[lane].cost（その日最初に柵を張った道は¥fenceCost、ほかの道は¥splitCost）。同じ門に重ねるほど1枚の耐久が減る（fenceNext[lane].hp）' },
];

export type EnemyKind = 'grunt' | 'brute';

export interface EnemyState {
  id: number;
  kind: EnemyKind;
  lane: LaneId;
  /** 拠点の中心からの道のりの距離（マス）。7で湧き、1.2 で拠点に着く */
  d: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  /** 柵の前で止まって柵を叩いている */
  blocked: boolean;
  /** 今夜の本隊（予報の道から来る群れ）か、ほかの道の小勢か */
  raid: boolean;
}

export interface FenceState {
  lane: LaneId;
  /** 今夜の柵の枚数（重ねた数） */
  layers: number;
  hp: number;
  maxHp: number;
  /** 今日この道の柵に払った額 */
  spent: number;
}

/** 「次の1つ」: この門に次の柵を1枚足すと、いくらで、耐久がいくつ増えるか */
export interface FenceNext {
  lane: LaneId;
  cost: number;
  hp: number;
  /** 2本目以降の道の値段か */
  split: boolean;
  /** 足せない理由（足せるなら null） */
  why: string | null;
}

export interface PlayerState {
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  face: Dir;
  moveCd: number;
  atkCd: number;
  /** 倒れて拠点で起き上がるまでの残り tick（0＝動ける） */
  down: number;
}

export type GameEvent =
  | { k: 'hit'; id: number; x: number; y: number; dmg: number; kill: boolean; reward: number; by: 'player' | 'thorn' }
  | { k: 'swing'; x: number; y: number }
  | { k: 'leak'; x: number; y: number; dmg: number; kind: EnemyKind }
  | { k: 'fenceHit'; lane: LaneId; dmg: number }
  | { k: 'fenceBreak'; lane: LaneId }
  | { k: 'build'; lane: LaneId; cost: number; hp: number }
  | { k: 'playerHit'; dmg: number }
  | { k: 'down' }
  | { k: 'dusk'; raidLane: LaneId; prob: number | null }
  | { k: 'dawn'; night: number; fenced: boolean; leaked: number }
  | { k: 'spawn'; lane: LaneId; raid: boolean };

export interface Metrics {
  score: number;
  money: number;
  earned: number;
  kills: number;
  thornKills: number;
  leaks: number;
  baseDamage: number;
  fencesBuilt: number;
  fenceSpent: number;
  /** 本隊の道に張った柵の枚数（当たり） */
  fencesHit: number;
  /** 本隊の来なかった道に張った柵の枚数（外れ） */
  fencesWasted: number;
  /** 2本目以降の道に張った柵の枚数 */
  fencesSplit: number;
  /** 本隊の道に柵があった夜 */
  raidFencedNights: number;
  /** 柵を1枚でも張った夜 */
  fencedNights: number;
  /** 柵の無い道を本隊に抜かれた夜（1体でも拠点に着いた） */
  openLeakNights: number;
  /** 本隊の道に立っていた夜（日暮れの時点で門から3マス以内） */
  posHitNights: number;
  downs: number;
  /** 拠点が尽きた後に荒らされた額 */
  stolen: number;
  /** 拠点が残っていた夜明けの数 */
  nightsSurvived: number;
}

export interface GameState {
  seed: number;
  tick: number;
  /** 今の夜（昼はこれから来る夜）の番号 1〜nights */
  night: number;
  nights: number;
  phase: 'day' | 'night';
  phaseTick: number;
  phaseLen: number;
  money: number;
  baseHp: number;
  baseMax: number;
  player: PlayerState;
  enemies: EnemyState[];
  fences: FenceState[];
  fenceNext: FenceNext[];
  /** 見える予報（今夜の本隊の道の見込み、%）。見えない条件では null。確かな予報は来る道だけ 100 */
  forecast: number[] | null;
  forecastMode: 'odds' | 'hidden' | 'sure';
  /** v2: 今夜の本隊の大きさ（倍、予報が見える時だけ。見えない条件では null。大きさの予報が無い版は常に 1） */
  raidSize: number | null;
  /** v2: 本隊のうち分隊として別の道へ回る割合（規則。0＝分隊なし） */
  detachFrac: number;
  /** 夜（本隊が湧いた後）だけ、今夜の本隊の道 */
  raidLane: LaneId | null;
  /** 門のマス（道ごと） */
  gates: { x: number; y: number }[];
  /** 道の湧く所（道ごと） */
  spawns: { x: number; y: number }[];
  center: { x: number; y: number };
  w: number;
  h: number;
  /** 柵が使える条件か（--noFence の対照では false） */
  fenceOn: boolean;
  events: GameEvent[];
  over: boolean;
  metrics: Metrics;
}
