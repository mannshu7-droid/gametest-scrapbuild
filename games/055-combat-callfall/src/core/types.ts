/**
 * 055-combat-callfall の型。GameState は JSON 化できる素の物だけ（docs/ai-interface.md）。
 * 座標はすべてマス単位の小数（1マス＝画面で32px）。
 */

export type StratId = 'orbital' | 'eagle' | 'sentry' | 'mines' | 'napalm' | 'resupply';
export const STRAT_IDS: StratId[] = ['orbital', 'eagle', 'sentry', 'mines', 'napalm', 'resupply'];

export type EnemyKind = 'mite' | 'leaper' | 'charger';
export type Phase = 'loadout' | 'mission' | 'over';

export interface Player {
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  /** 向き（最後に歩いた方向、単位ベクトル） */
  fx: number;
  fy: number;
  /** 銃の次の発射までの tick */
  fireCd: number;
  /** 無敵の残り tick（降下直後） */
  invuln: number;
  /** 倒れてから増援が降りるまでの残り tick（0＝生きている） */
  down: number;
  /** 残りの増援（倒れても戻れる回数） */
  lives: number;
  /** 銃が狙っている敵の id（描画用、-1 なし） */
  aim: number;
  /** 自分の爆撃に巻き込まれて転んでいる残り tick（ダメージは無い。動けず、呼べず、撃てない） */
  stun: number;
}

export interface Enemy {
  id: number;
  kind: EnemyKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  /** 直前の tick の動き（マス/tick）。読み（遅れて落ちる支援の着弾点の予測）に使える */
  vx: number;
  vy: number;
  atkCd: number;
  /** 'hunt' 追ってくる / 'idle' 持ち場をうろつく（自分を見つけると hunt） */
  mode: 'hunt' | 'idle';
  /** うろつく中心 */
  hx: number;
  hy: number;
  /** 炎に焼かれている残り tick（描画用） */
  burn: number;
  /** 悲鳴の群れなら、その巣の id（生きている間は巣が殻を閉じる） */
  swarm?: number;
}

export interface Nest {
  id: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  spawnCd: number;
  /** 悲鳴を上げたか（初めて当てた時に1回） */
  screamed: boolean;
  /** 殻を閉じているか（悲鳴の群れが生きている間、描画用） */
  shell: boolean;
  /** v0.3.0: 殻が割れた直後の残り tick（この間は受けるダメージ ×crackMul） */
  crack: number;
}

export interface Slot {
  id: StratId;
  /** 使えるまでの残り tick（0＝使える）。冷却は着弾してから始まる */
  cd: number;
  /** 残りの回数（空爆の2回など。ほかは 1） */
  charges: number;
  /** 呼んで、まだ落ちていない（呼び出し中） */
  pending: boolean;
}

/** 呼んだ支援（ビーコンが落ちて、着弾を待っている） */
export interface Call {
  id: number;
  strat: StratId;
  slot: number;
  x: number;
  y: number;
  /** 着弾までの残り tick */
  t: number;
  /** 呼んだ時の遅れ（tick、描画の輪の縮みに使う） */
  delay: number;
  /** 空爆の向き（単位ベクトル） */
  dx: number;
  dy: number;
}

export interface Turret {
  id: number;
  callId: number;
  x: number;
  y: number;
  life: number;
  cd: number;
  /** 狙っている向き（ラジアン） */
  aim: number;
  /** 撃った tick（描画の反動） */
  shotAt: number;
}

export interface Mine {
  id: number;
  callId: number;
  x: number;
  y: number;
}

export interface Fire {
  id: number;
  callId: number;
  x: number;
  y: number;
  r: number;
  life: number;
}

export interface Crate {
  id: number;
  x: number;
  y: number;
  life: number;
}

/** 巣穴（予告つきで開き、群れを吐き出す） */
export interface Breach {
  id: number;
  x: number;
  y: number;
  /** 開くまでの予告の残り tick */
  warn: number;
  /** これから吐き出す数 */
  left: number;
  /** 吐き出す中身 */
  mix: EnemyKind[];
  /** 悲鳴の群れなら巣の id */
  swarm?: number;
}

export interface Extract {
  x: number;
  y: number;
  /** 脱出艇を呼んだか */
  called: boolean;
  /** 着陸までの残り tick */
  eta: number;
  landed: boolean;
  /** 着陸した艇の上に立っている tick 数 */
  board: number;
}

/** 描画が拾う、この tick に起きた出来事 */
export type GameEvent =
  | { k: 'shot'; x: number; y: number; tx: number; ty: number; ap: number }
  | { k: 'hit'; id: number; x: number; y: number; dmg: number; weak: boolean }
  | { k: 'kill'; id: number; x: number; y: number; kind: EnemyKind; by: string }
  | { k: 'boom'; x: number; y: number; r: number; strat: StratId | 'pod'; callId: number }
  | { k: 'callKills'; callId: number; strat: StratId | 'pod'; x: number; y: number; n: number }
  | { k: 'call'; callId: number; strat: StratId; x: number; y: number }
  | { k: 'hurt'; dmg: number }
  | { k: 'stun'; x: number; y: number; strat: string }
  | { k: 'nest'; id: number; x: number; y: number; left: number }
  | { k: 'nestHit'; id: number; x: number; y: number; dmg: number }
  | { k: 'breach'; x: number; y: number; n: number }
  | { k: 'breachOpen'; x: number; y: number }
  | { k: 'scream'; id: number; x: number; y: number; nx: number; ny: number; n: number }
  | { k: 'swarmMelted'; id: number; x: number; y: number }
  | { k: 'refund'; slot: number; strat: StratId; x: number; y: number; sec: number }
  | { k: 'down'; x: number; y: number; lives: number }
  | { k: 'respawn'; x: number; y: number }
  | { k: 'pickup'; x: number; y: number }
  | { k: 'extractCalled'; x: number; y: number }
  | { k: 'shuttle'; x: number; y: number }
  | { k: 'ready'; slot: number; strat: StratId }
  | { k: 'turretShot'; x: number; y: number; tx: number; ty: number }
  | { k: 'mineBoom'; x: number; y: number }
  | { k: 'patrol'; x: number; y: number; n: number }
  | { k: 'end'; won: boolean; reason: string };

export interface StratInfo {
  id: StratId;
  name: string;
  /** 1行の説明（カードと凡例） */
  desc: string;
  /** 着弾までの遅れ（秒、遅れの倍率をかける前） */
  delaySec: number;
  /** 冷却（秒） */
  cdSec: number;
  /** 貫通（AP）。巣の装甲は4、甲殻は2 */
  ap: number;
}

export interface Metrics {
  kills: number;
  killsBy: Record<string, number>;
  /** 自分の爆撃で転んだ回数 */
  stuns: number;
  /** 1回の呼び出しで倒した最多（「砲撃 ×23」） */
  maxCall: number;
  /** その支援 */
  maxCallStrat: string;
  /** 1回で10体以上を初めて倒した時刻（tick、-1 なし） */
  firstBig: number;
  calls: number;
  callsBy: Record<string, number>;
  /** 1体も倒さず巣にも当たらなかった呼び出し（空振り） */
  misses: number;
  /** 呼び出しごとの撃破（10体以上を数える） */
  bigCalls: number;
  deaths: number;
  hpLost: number;
  nestTicks: number[];
  extractCalled: number;
  /** 巣の悲鳴の回数と、その群れを溶かして殻を開けた回数 */
  screams: number;
  swarmsMelted: number;
  endTick: number;
  won: boolean;
  reason: string;
}

export interface GameState {
  version: string;
  seed: number;
  tick: number;
  phase: Phase;
  over: boolean;
  won: boolean;
  W: number;
  H: number;
  /** 地図（0 地面 / 1 岩）。行優先 y*W+x */
  map: number[];
  /** 着弾までの遅れの倍率（対照 0） */
  delayMul: number;
  /** 締め切り（tick） */
  deadline: number;
  player: Player;
  enemies: Enemy[];
  nests: Nest[];
  slots: Slot[];
  calls: Call[];
  turrets: Turret[];
  mines: Mine[];
  fires: Fire[];
  crates: Crate[];
  breaches: Breach[];
  extract: Extract;
  /** 持ち込みの候補（loadout の時だけ意味がある）と、おすすめの4つ */
  offer: StratId[];
  recommend: StratId[];
  /** 今の段の一言（HUD） */
  note: string;
  events: GameEvent[];
  metrics: Metrics;
}

export type Action =
  | { type: 'wait' }
  | { type: 'move'; dx: -1 | 0 | 1; dy: -1 | 0 | 1 }
  /** 持ち込み4枠を決めて降下する（loadout の時だけ） */
  | { type: 'loadout'; ids: StratId[] }
  /** 枠 slot の支援を (x,y) へ呼ぶ。投げられる距離（7マス）より遠ければ、その向きの7マス先 */
  | { type: 'call'; slot: number; x: number; y: number };

export interface ActionSpecEntry {
  type: string;
  params: Record<string, string>;
  description: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: {}, description: '何もしない（持ち込みの画面では、おすすめの4つで降下する）' },
  { type: 'move', params: { dx: '-1|0|1', dy: '-1|0|1' }, description: '8方向に1tick歩く（銃は自動で一番近い敵を撃つ）' },
  { type: 'loadout', params: { ids: 'StratId[4]（orbital/eagle/sentry/mines/napalm/resupply から4つ）' }, description: '持ち込み4枠を決めて降下（phase=loadout の時だけ）' },
  { type: 'call', params: { slot: '0..3', x: 'number', y: 'number' }, description: '枠の支援を呼ぶ。ビーコンが (x,y)（7マスまで）に落ち、遅れて着弾。冷却は着弾してから' },
];
