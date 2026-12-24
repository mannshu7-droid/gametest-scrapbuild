/**
 * 065-mining-lampdelve の型。core は純TS（描画から完全分離）。GameState は JSON にできる物だけ。
 * 横から見た暗い洞窟の断面（W×H）。マスの種類・照明・掘り機・虫・群れの予告・帰りのポッド。
 */

/** マスの種類 */
export const T = {
  AIR: 0,
  DIRT: 1,
  ROCK: 2,
  /** 金鉱: 手で掘れる（¥3） */
  GOLD: 3,
  /** 硬い結晶: 手では掘れない。照らされた掘り機だけが掘る（¥6） */
  CRYS: 4,
  /** うなり鉱: 手で掘れる（¥12）が、掘ると群れを呼ぶ（騒ぎ +60） */
  HOWL: 5,
  /** 詰めた土: プレイヤーが塞いだマス。虫は噛み破るのが遅い */
  FILL: 6,
  /** 岩盤（外枠） */
  BED: 7,
  /** 巣穴: 群れが出てくる口 */
  NEST: 8,
  /** 巣の琥珀: 群れが去った巣穴のまわりに露出する（手で掘れる、¥8） */
  AMBER: 9,
} as const;
export type Tile = (typeof T)[keyof typeof T];

export const TILE_NAME: Record<number, string> = {
  0: '空洞',
  1: '土',
  2: '岩',
  3: '金鉱',
  4: '硬い結晶',
  5: 'うなり鉱',
  6: '詰めた土',
  7: '岩盤',
  8: '巣穴',
  9: '巣の琥珀',
};

export type OreKind = 'gold' | 'crys' | 'howl' | 'amber';

export interface Bag {
  gold: number;
  crys: number;
  howl: number;
  amber: number;
}

export interface Player {
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  /** 掘る・叩く・歩くの待ち（tick） */
  cd: number;
  face: number;
  bag: Bag;
  /** 掘った土（塞ぐのに使う） */
  soil: number;
  flares: number;
  /** 照明弾の補充までの tick */
  flareCd: number;
  /** 暗い所にいた長さ（溜まると闇から虫が出る） */
  dark: number;
  /** 被弾の後の短い無敵（tick） */
  hurt: number;
}

export interface Lamp {
  id: number;
  x: number;
  y: number;
  fuel: number;
}

export interface Flare {
  id: number;
  x: number;
  y: number;
  t: number;
}

export interface Drill {
  id: number;
  x: number;
  y: number;
  /** 掘った結晶（手で回収する） */
  buf: number;
  prog: number;
  /** 掘っている結晶の座標（無ければ -1） */
  tx: number;
  ty: number;
  /** 照らされて動いているか（表示用） */
  on: boolean;
}

export type BugKind = 'mite' | 'charger' | 'lurk';

export interface Bug {
  id: number;
  kind: BugKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  /** 次のマスへの進み（tick） */
  prog: number;
  /** 進もうとしているマス */
  nx: number;
  ny: number;
  acd: number;
  stun: number;
  /** 群れの虫か（終わると帰る） */
  swarm: boolean;
  face: number;
}

export type SwarmPhase = 'quiet' | 'warn' | 'spawn' | 'fight';

export interface Swarm {
  phase: SwarmPhase;
  /** 騒ぎ（100 で群れの予告） */
  noise: number;
  /** 次の群れの数（予告） */
  n: number;
  /** 出てくる巣穴の番号 */
  nest: number;
  /** 予告から出始めるまでの残り tick */
  timer: number;
  /** 出し残り */
  left: number;
  /** 何回目の群れか（0 始まり） */
  index: number;
  /** 最後の群れ（帰りのポッドの時）か */
  final: boolean;
  /** 自分で呼んだ群れ（うなり鉱）か */
  called: boolean;
}

export interface ReturnPod {
  /** 着く場所（予告の時点で分かる） */
  x: number;
  y: number;
  /** 'none' 予告前 / 'coming' 着く場所が見えた / 'landed' 着いた（乗れる） */
  state: 'none' | 'coming' | 'landed';
}

export interface GameEvent {
  kind:
    | 'hit'
    | 'break'
    | 'ore'
    | 'bagFull'
    | 'bank'
    | 'lamp'
    | 'lampOut'
    | 'fill'
    | 'flare'
    | 'drill'
    | 'drillOre'
    | 'collect'
    | 'bugHit'
    | 'bugDie'
    | 'bite'
    | 'chew'
    | 'lurk'
    | 'warn'
    | 'swarm'
    | 'swarmEnd'
    | 'howl'
    | 'podWarn'
    | 'podLand'
    | 'board'
    | 'down'
    | 'left'
    | 'burn'
    | 'steal'
    | 'amber'
    | 'gnaw';
  x: number;
  y: number;
  v?: number;
  s?: string;
}

export interface Metrics {
  /** 点＝持ち帰った額 × 倍率 */
  score: number;
  /** ポッドの受け皿に入れた額 */
  banked: number;
  mult: number;
  hazard: number;
  boarded: boolean;
  died: boolean;
  swarms: number;
  firstSwarmTick: number;
  bugsKilled: number;
  lamps: number;
  fills: number;
  flaresUsed: number;
  drills: number;
  /** 掘り機が掘った結晶の額 */
  drillYen: number;
  /** 手で掘った鉱石の額 */
  handYen: number;
  howlMined: number;
  dmgTaken: number;
  lurkers: number;
  chewed: number;
  /** 群れの虫が詰めた土を噛み破った回数 */
  fillsChewed: number;
  /** 照明の光で焼けて死んだ虫 */
  burned: number;
  /** 暗い所にいた秒 */
  darkSec: number;
  /** 照らされた所で受けた噛みつき／暗い所で受けた噛みつき */
  bitesLit: number;
  bitesDark: number;
  /** 闇の虫に袋から奪われた額 */
  stolen: number;
  /** 掘った巣の琥珀の額 */
  amberYen: number;
  /** 露出した巣の琥珀のマス */
  amberShown: number;
  /** 群れの虫に受け皿をかじられた額（v0.3.0） */
  gnawed: number;
}

export interface GameState {
  seed: number;
  tick: number;
  W: number;
  H: number;
  /** 行優先の W×H のマス */
  grid: number[];
  /** マスの傷み（掘った回数） */
  dmg: number[];
  /** 照らされているか（照明・受け皿・照明弾。ヘルメットは数えない） */
  lit: number[];
  player: Player;
  lamps: Lamp[];
  flares: Flare[];
  drills: Drill[];
  bugs: Bug[];
  nests: { x: number; y: number }[];
  /** 受け皿（降りたポッド）: ここに立つと袋の中身が預けられる */
  depot: { x: number; y: number };
  swarm: Swarm;
  pod: ReturnPod;
  hazard: number;
  over: boolean;
  died: boolean;
  events: GameEvent[];
  metrics: Metrics;
}

export type Action =
  | { type: 'wait' }
  | { type: 'move'; dx: number; dy: number }
  | { type: 'lamp' }
  | { type: 'fill'; dx: number; dy: number }
  | { type: 'flare' }
  | { type: 'drill' };

export interface ActionSpecEntry {
  type: Action['type'];
  params: string;
  desc: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: '', desc: '何もしない（1 tick）' },
  { type: 'move', params: 'dx,dy（上下左右の1マス）', desc: '空洞なら歩く。土・岩・金鉱・うなり鉱・巣の琥珀・詰めた土なら掘る（1回で傷み+1）。虫がいれば叩く（照らされた所なら2倍）' },
  { type: 'lamp', params: '', desc: '足元に照明を置く（金鉱 2 個）。半径の中は虫が遅く、焼ける。虫が焼けるほど燃料が減る' },
  { type: 'fill', params: 'dx,dy', desc: '隣の空洞を土で塞ぐ（掘った土 1）。虫は噛み破るのに時間がかかる' },
  { type: 'flare', params: '', desc: '照明弾（3 本、60 秒で 1 本戻る）。半径 4.5 を 10 秒照らし、中の虫を 3 秒止める' },
  { type: 'drill', params: '', desc: '足元に掘り機を置く（金鉱 4 個）。隣の硬い結晶を、照らされている間だけ自動で掘る。溜まった結晶は隣に立つと回収' },
];
