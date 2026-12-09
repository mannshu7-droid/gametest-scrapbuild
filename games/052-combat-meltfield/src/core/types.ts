/**
 * 052-combat-meltfield の型。座標は「マス」（1マス＝画面で36px）の実数。ロジックは 10tps。
 * GameState は JSON にできる素の値だけ（docs/ai-interface.md）。
 */

export type WeaponId = 'whip' | 'wand' | 'knife' | 'orbit' | 'aura' | 'pot';
export type PassiveId = 'might' | 'area' | 'haste' | 'amount' | 'magnet' | 'heart';
export type EnemyKind = 'bat' | 'zombie' | 'skel' | 'ghoul' | 'brute' | 'elite';

export const WEAPON_IDS: WeaponId[] = ['whip', 'wand', 'knife', 'orbit', 'aura', 'pot'];
export const PASSIVE_IDS: PassiveId[] = ['might', 'area', 'haste', 'amount', 'magnet', 'heart'];

export interface Weapon {
  id: WeaponId;
  /** 1〜5 */
  lv: number;
  /** 進化した（Lv5＋組の力を持って宝箱を取った） */
  evo: boolean;
  /** 次に撃つまでの tick */
  cd: number;
  /** 回る札: 残りの回る時間（tick） */
  active: number;
  /** 極（Lv5 の後に何度でも取れる伸び）の段数。威力 +10%/段・範囲 +3%/段 */
  ex: number;
}

export interface Passive {
  id: PassiveId;
  lv: number;
}

export interface Enemy {
  id: number;
  kind: EnemyKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  /** 固定の向きで横切る群れ（0 なら自分へ向かう） */
  vx: number;
  vy: number;
  /** 横切る群れの残り寿命（tick、-1 で無し） */
  life: number;
  /** ノックバックで止まる残り tick */
  stun: number;
  /** 最後に当てた武器（撃破の手柄） */
  lastHit: WeaponId | null;
  /** 回る札・火の壺などの再ヒットを待つ tick（武器ごと、簡略のため札だけ） */
  orbitWait: number;
  /** 火の溜まりで焼かれた最後の tick（溜まりが重なっても焼くのは間隔ごとに1回） */
  burnAt?: number;
  /** 武器ごとに削った量（WEAPON_IDS の順）。撃破の手柄は一番削った武器 */
  dw?: number[];
}

export interface Gem {
  id: number;
  x: number;
  y: number;
  v: number;
  /** 吸い寄せ中 */
  pull: boolean;
}

export interface Chest {
  id: number;
  x: number;
  y: number;
}

export interface Shot {
  id: number;
  w: WeaponId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  pierce: number;
  dmg: number;
  /** 既に当てた敵（同じ弾は同じ敵に1回） */
  hit: number[];
  evo: boolean;
}

export interface Pool {
  id: number;
  x: number;
  y: number;
  r: number;
  life: number;
  dmg: number;
  evo: boolean;
}

export type ChoiceKind = 'weapon' | 'passive' | 'heal';
export interface Choice {
  kind: ChoiceKind;
  id: WeaponId | PassiveId | 'heal';
  /** 取った後の Lv（新規は 1。極は 6 以上＝5＋段数） */
  toLv: number;
  name: string;
  desc: string;
  /** 「何と組むと進化するか」の一文（次の1つ） */
  hint: string;
}

export interface GameEvent {
  type:
    | 'hit'
    | 'kill'
    | 'slash'
    | 'shoot'
    | 'throw'
    | 'aura'
    | 'gem'
    | 'level'
    | 'pick'
    | 'evolve'
    | 'chest'
    | 'chestDrop'
    | 'hurt'
    | 'heal'
    | 'combo'
    | 'limit'
    | 'push'
    | 'minute'
    | 'event'
    | 'record'
    | 'win'
    | 'dead';
  x?: number;
  y?: number;
  n?: number;
  w?: WeaponId;
  kind?: EnemyKind;
  text?: string;
  /** slash の向き（-1 左 / 1 右）と長さ・高さ */
  dir?: number;
  len?: number;
  h?: number;
  evo?: boolean;
  /** 当たった敵の id（hit） */
  id?: number;
}

export interface Metrics {
  kills: number;
  killsBy: Record<WeaponId, number>;
  dmgBy: Record<WeaponId, number>;
  level: number;
  survivedSec: number;
  won: boolean;
  evolutions: { w: WeaponId; sec: number }[];
  /** 1 tick で倒した最多（×n） */
  maxCombo: number;
  /** 3秒で20体以上を初めて倒した時刻（秒、-1 で無し）＝最初に「溶けた」山場 */
  firstMeltSec: number;
  /** 3秒で倒した数の最多 */
  maxMelt3s: number;
  killsPerMin: number[];
  dmgPerMin: number[];
  minHp: number;
  chests: number;
  picks: string[];
  hurtTaken: number;
  /** 武器の段数＋受け身の段数（強くなった量） */
  powerLv: number;
}

export interface GameState {
  version: string;
  seed: number;
  tick: number;
  /** ランの長さ（tick） */
  runTicks: number;
  minute: number;
  over: boolean;
  won: boolean;
  player: { x: number; y: number; face: number; dirX: number; dirY: number; hp: number; maxHp: number; iframe: number; pickup: number };
  level: number;
  xp: number;
  xpNext: number;
  weapons: Weapon[];
  passives: Passive[];
  enemies: Enemy[];
  gems: Gem[];
  chests: Chest[];
  shots: Shot[];
  pools: Pool[];
  /** 回る札の今の角度（ラジアン） */
  orbitAngle: number;
  /** レベルアップの選択肢（null なら選択中ではない）。選んでいる間は時間が止まる */
  choices: Choice[] | null;
  /** 次の1つ（choices の何番目を勧めるか） */
  recommend: number;
  /** 待っているレベルアップの数 */
  pendingLevels: number;
  /** 今の分の出来事の名前（「骨の群れ」など） */
  waveName: string;
  /** 次の宝箱を持つ強敵が出る時刻（秒、-1 で無し） */
  nextEliteSec: number;
  events: GameEvent[];
  metrics: Metrics;
}

export type Action =
  | { type: 'wait' }
  | { type: 'move'; dx: -1 | 0 | 1; dy: -1 | 0 | 1 }
  /** レベルアップの選択（index は choices の番号。-1 で見送り＝HP+15） */
  | { type: 'pick'; index: number };

export interface ActionSpecEntry {
  type: string;
  params: Record<string, string>;
  description: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: {}, description: '立ち止まる（攻撃は自動）' },
  { type: 'move', params: { dx: '-1|0|1', dy: '-1|0|1' }, description: '8方向に歩く（攻撃は自動。鞭は最後に左右へ向いた側、ナイフは最後に歩いた向き）' },
  { type: 'pick', params: { index: '0..n-1 または -1（見送り＝HP+15）' }, description: 'レベルアップの選択（choices がある間は時間が止まり、pick だけが効く）' },
];
