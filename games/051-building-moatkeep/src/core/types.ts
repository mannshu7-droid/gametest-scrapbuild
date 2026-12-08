/** 051-building-moatkeep の型（JSON にできる物だけ。Map/Set/クラスは state に入れない） */

export type Dir = 'up' | 'down' | 'left' | 'right';
export type Side = 'N' | 'E' | 'S' | 'W';
export type EnemyKind = 'grunt' | 'runner' | 'brute';
export type TrapKind = 'spike' | 'barrel' | 'oil';
/** 0 草地 1 岩 2 壁 3 堀 4 拠点 */
export const T_GRASS = 0;
export const T_ROCK = 1;
export const T_WALL = 2;
export const T_MOAT = 3;
export const T_BASE = 4;

export type Action =
  | { type: 'wait' }
  /** work を付けると、歩いて離れたマスに掘る／積む（押しっぱなしの範囲の作業、v0.2.0） */
  | { type: 'move'; dir: Dir; work?: 'dig' | 'build' }
  | { type: 'face'; dir: Dir }
  /** 掘る: 草地→堀（土+1）、壁→解体（使った土を全部返す、草地に戻る）。x,y 省略で向いているマス（隣の4マスのみ） */
  | { type: 'dig'; x?: number; y?: number }
  /** 積む: 草地→土壁（土2）、土壁→厚壁（土3）、傷んだ壁→直す（土1）、堀→埋め戻す（土1、中の敵に大ダメージ＝生き埋め） */
  | { type: 'build'; x?: number; y?: number }
  /** 罠: トゲ（¥5、草地か堀）・樽（¥20、草地、まわりに敵が3体溜まると爆発）・油壺（¥20、堀だけ、つながった堀に3体沈むと燃える。v0.3.0） */
  | { type: 'trap'; kind: TrapKind; x?: number; y?: number };

export interface ActionSpecEntry {
  type: string;
  params?: Record<string, string>;
  description: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', description: '1tick 何もしない' },
  { type: 'move', params: { dir: 'up|down|left|right', work: 'dig|build?' }, description: '1マス歩く（0.2秒に1マス）。壁・堀は乗り越えられる。岩と拠点は通れない。向きも変わる。work を付けると離れたマスに掘る／積む（0.3秒、押しっぱなしの範囲の作業）' },
  { type: 'face', params: { dir: 'up|down|left|right' }, description: '向きだけ変える' },
  { type: 'dig', params: { x: 'number?', y: 'number?' }, description: '掘る（隣の4マス）。草地→堀で土+1、壁→解体で使った土を全部返す' },
  { type: 'build', params: { x: 'number?', y: 'number?' }, description: '積む。草地→土壁(土2)・土壁→厚壁(土3)・傷んだ壁を直す(土1)・堀を埋め戻す(土1、中の敵を生き埋め。崩れた土はつながった堀を3マス先まで流れ、その中の敵も生き埋め)' },
  { type: 'trap', params: { kind: 'spike|barrel|oil', x: 'number?', y: 'number?' }, description: 'トゲ ¥5（草地・堀、上の敵を0.5秒ごとに1傷つける）／樽 ¥20（草地、隣に敵3体で爆発し2マス以内に6）／油壺 ¥20（堀だけ、つながった堀3マス以内に沈んだ敵が3体で燃え、その堀の敵みな4）' },
];

export interface Enemy {
  id: number;
  kind: EnemyKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  /** 次に動ける（叩ける）までの tick */
  cd: number;
  /** 堀に落ちて登れない残り tick */
  stuck: number;
  side: Side;
  wave: number;
  /** 偵察（準備中に1体ずつ来る） */
  scout: boolean;
  /** 今叩いている壁（無ければ -1） */
  bashing: number;
  /** 歩いたマス数（回り込みの測り） */
  walked: number;
  sx: number;
  sy: number;
}

export interface Trap {
  id: number;
  kind: TrapKind;
  x: number;
  y: number;
  /** トゲ: 残りの刺せる回数、樽: 1 */
  dur: number;
  kills: number;
}

export interface WaveSpec {
  sides: Side[];
  grunt: number;
  runner: number;
  brute: number;
}

export interface WaveReport {
  wave: number;
  kills: { spike: number; barrel: number; bury: number; base: number; oil: number };
  /** 罠ごとの撃破（夜明けの「どの罠が何体」） */
  perTrap: { id: number; kind: TrapKind; x: number; y: number; kills: number }[];
  breaches: number;
  baseDmg: number;
  /** 抜かれた所（拠点に届いた敵の方角ごと） */
  breachBySide: Record<Side, number>;
  wallsBroken: number;
  falls: number;
  /** 壁を叩いた回数（土壁・厚壁） */
  wallHits: [number, number];
  enemies: number;
}

export interface GameEvent {
  t: string;
  x?: number;
  y?: number;
  id?: number;
  n?: number;
  kind?: string;
  src?: string;
  why?: string;
  v?: number;
}

export interface Hint {
  x: number;
  y: number;
  op: 'dig' | 'build' | 'up' | 'repair' | 'spike' | 'barrel' | 'oil';
  text: string;
  /** v0.3.0: 枠がどの作り方の手順か（corridor キルコリドー・keep 外堀と内壁） */
  plan?: 'corridor' | 'keep';
}

export interface GameState {
  version: string;
  seed: number;
  tick: number;
  W: number;
  H: number;
  /** W*H の地形（T_*） */
  tiles: number[];
  /** 壁の HP（壁以外は 0） */
  wallHp: number[];
  /** 壁の段（1 土壁・2 厚壁） */
  wallLvl: number[];
  traps: Trap[];
  enemies: Enemy[];
  player: { x: number; y: number; face: Dir; cd: number; work: number };
  base: { x: number; y: number; w: number; h: number; hp: number; maxHp: number };
  soil: number;
  money: number;
  phase: 'prep' | 'wave' | 'won' | 'lost';
  /** 0 始まり。prep の間は「次に来る波」、wave の間は「今の波」 */
  wave: number;
  waves: number;
  /** prep の残り tick（wave 中は 0） */
  countdown: number;
  nextWave: WaveSpec | null;
  /** 予想される敵の道（方角ごとに端の3点から拠点まで、雑兵の道） */
  paths: { side: Side; cells: [number, number][] }[];
  hint: Hint | null;
  reports: WaveReport[];
  /** 今の波の集計（途中） */
  cur: WaveReport;
  over: boolean;
  won: boolean;
  score: number;
  events: GameEvent[];
  metrics: Metrics;
}

export interface Metrics {
  score: number;
  baseHp: number;
  wavesCleared: number;
  kills: number;
  killsBy: { spike: number; barrel: number; bury: number; base: number; oil: number };
  breaches: number;
  wallsBuilt: number;
  wallsUp: number;
  repairs: number;
  moatsDug: number;
  buries: number;
  /** 押しっぱなしの範囲の作業の回数（v0.2.0） */
  trailWorks: number;
  /** v0.3.0: 置いた油壺・燃えた回数・堀から登った敵 */
  oils: number;
  oilBurns: number;
  climbs: number;
  spikes: number;
  barrels: number;
  barrelBooms: number;
  falls: number;
  wallsBroken: number;
  wallHits: [number, number];
  /** 拠点に届くか倒れた敵の「歩いたマス÷最短（マンハッタン）」の平均 */
  detour: number;
  /** 準備のあいだに予想の道（真ん中の線）が変わった波の数 */
  pathChanged: number;
  /** 最初の山場（1回に5体以上まとめて倒れた最初の tick、無ければ -1） */
  firstBigKillTick: number;
  bigKills: number;
  soilLeft: number;
  money: number;
  ticks: number;
}
