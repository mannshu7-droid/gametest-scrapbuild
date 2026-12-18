/**
 * 059-combat-doorboon の型。GameState は JSON にできる（Map/Set/クラス無し）。
 * 盤面は 16×12 マス（外周は壁）。位置はマス単位の小数（1マス＝1.0）。10tps。
 */

export const W = 16;
export const H = 12;

/** 4つの属性（神の代わり。名前は借りない） */
export type Elem = 'thunder' | 'fire' | 'ice' | 'wind';
export const ELEMS: Elem[] = ['thunder', 'fire', 'ice', 'wind'];
export const ELEM_JA: Record<Elem, string> = { thunder: '雷', fire: '炎', ice: '氷', wind: '風' };

/** 4つの枠。同じ枠に別の属性を取ると上書き */
export type Slot = 'attack' | 'dash' | 'cast' | 'body';
export const SLOTS: Slot[] = ['attack', 'dash', 'cast', 'body'];
export const SLOT_JA: Record<Slot, string> = { attack: '斬る', dash: 'ダッシュ', cast: '投げ', body: '体' };

export interface SlotBoon {
  elem: Elem;
  lv: number;
}

/** 2属性がそろうと自動で効く組み合わせ（6通り） */
export type Duo = 'thunder+ice' | 'fire+wind' | 'ice+wind' | 'thunder+fire' | 'thunder+wind' | 'fire+ice';
export const DUOS: { id: Duo; a: Elem; b: Elem; ja: string; desc: string }[] = [
  { id: 'thunder+ice', a: 'thunder', b: 'ice', ja: '凍雷', desc: '冷えた・凍った敵に雷が2倍' },
  { id: 'fire+wind', a: 'fire', b: 'wind', ja: '火の旋風', desc: '燃える敵を飛ばすと、落ちた所の周りに火が移る' },
  { id: 'ice+wind', a: 'ice', b: 'wind', ja: '砕氷', desc: '凍った敵を柱・壁・棘へ飛ばすと砕ける（大ダメージ＋周り）' },
  { id: 'thunder+fire', a: 'thunder', b: 'fire', ja: '過熱', desc: '雷が火をつけ、燃える敵に落ちると小さく爆ぜる' },
  { id: 'thunder+wind', a: 'thunder', b: 'wind', ja: '嵐', desc: '飛ばした敵が落ちた所に雷' },
  { id: 'fire+ice', a: 'fire', b: 'ice', ja: '蒸気', desc: '燃える敵を凍らせると蒸気で爆ぜる' },
];

export type RewardKind = 'boon' | 'heal' | 'forge' | 'shards';
export const REWARD_JA: Record<RewardKind, string> = { boon: '強化', heal: '泉（回復）', forge: '鍛錬（攻撃+）', shards: '欠片（持ち越し）' };

export interface Door {
  /** 扉のマスの x（上の壁、y=0） */
  x: number;
  reward: RewardKind;
  elem: Elem | null;
  /** 強い部屋（髑髏）: 敵が増え硬いが報酬が一段上 */
  elite: boolean;
  boss: boolean;
}

export interface Offer {
  slot: Slot;
  elem: Elem;
  lv: number;
  prev: SlotBoon | null;
  /** これを取ると新しくそろう組み合わせ */
  newDuo: Duo | null;
}

export type EnemyKind = 'grunt' | 'archer' | 'brute' | 'caster' | 'boss';
export const ENEMY_JA: Record<EnemyKind, string> = { grunt: '雑兵', archer: '射手', brute: '重兵', caster: '呪い師', boss: '門番' };

export type EnemyState = 'spawn' | 'move' | 'windup' | 'recover' | 'charge';

export interface Enemy {
  id: number;
  kind: EnemyKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  state: EnemyState;
  /** 今の状態の残り tick */
  t: number;
  /** 振りかぶりで固めた向き */
  ax: number;
  ay: number;
  cd: number;
  /** 燃える残り tick と 1秒あたりのダメージ */
  burn: number;
  burnDps: number;
  /** 冷え（重ねて3で凍る）と冷えの残り tick */
  chill: number;
  chillT: number;
  frozen: number;
  /** 飛ばされている向き（1tick あたり）と残り tick */
  pvx: number;
  pvy: number;
  pt: number;
  /** 飛ばした時に燃えていたか（火の旋風） */
  pburn: boolean;
  elite: boolean;
  /** 門番の行動の順番 */
  seq: number;
  /** 棘に当たった周期（1周期1回） */
  spikeHit: number;
  /** 今の振りかぶりの危険の id（凍る・飛ぶと消す） */
  hz: number;
  /** 門番の慣れ: 今通りにくい属性（'plain' は素の斬り）と、選び直すまでに受けた量 */
  resist: string | null;
  adapt: Record<string, number>;
}

export type HazardKind = 'arc' | 'ring' | 'line';
export interface Hazard {
  id: number;
  kind: HazardKind;
  /** 発生元（敵の id、輪の時は落ちる場所を決めた敵） */
  src: number;
  x: number;
  y: number;
  /** 向き（arc・line） */
  ax: number;
  ay: number;
  /** 半径（arc・ring）または長さ（line） */
  r: number;
  /** 幅（line）・半角（arc、ラジアン） */
  w: number;
  /** 当たるまでの残り tick と最初の長さ */
  t: number;
  total: number;
  dmg: number;
  /** 'arrow' なら当たり判定は無く、時間で矢を放つ（射手の狙い） */
  fire: 'hit' | 'arrow' | 'charge';
  /** 出た時に自分が範囲に居たか（かわした数を数える） */
  wasIn: boolean;
}

export interface Shot {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  dmg: number;
  owner: 'enemy' | 'player';
  life: number;
  elem: Elem | null;
  lv: number;
}

export interface FirePatch {
  x: number;
  y: number;
  t: number;
  lv: number;
}

export interface Player {
  x: number;
  y: number;
  fx: number;
  fy: number;
  hp: number;
  maxHp: number;
  atkCd: number;
  /** 振りの見た目の残り tick（描画用） */
  swingT: number;
  combo: number;
  comboT: number;
  atkBuf: number;
  bufX: number;
  bufY: number;
  dashCd: number;
  charges: number;
  maxCharges: number;
  dashT: number;
  dvx: number;
  dvy: number;
  iframes: number;
  castCd: number;
  hurtT: number;
  /** 体（雷）の数え */
  hitCount: number;
  revives: number;
  power: number;
}

export interface Meta {
  /** 体力（+6/段） */
  vigor: number;
  /** 鋭さ（攻撃 +8%/段） */
  edge: number;
  /** 再起（1回だけ 40% で立ち上がる） */
  revive: number;
}

export type Phase = 'fight' | 'pick' | 'doors' | 'over';

export interface GameEvent {
  k:
    | 'hit'
    | 'kill'
    | 'hurt'
    | 'dash'
    | 'swing'
    | 'bolt'
    | 'ignite'
    | 'freeze'
    | 'shatter'
    | 'slam'
    | 'steam'
    | 'blast'
    | 'duo'
    | 'clear'
    | 'enter'
    | 'pick'
    | 'spike'
    | 'cast'
    | 'heal'
    | 'forge'
    | 'shards'
    | 'dodge'
    | 'revive'
    | 'spawn'
    | 'wave'
    | 'interrupt'
    | 'gust'
    | 'nova'
    | 'resist';
  x: number;
  y: number;
  v?: number;
  x2?: number;
  y2?: number;
  text?: string;
  id?: number;
}

export interface Metrics {
  /** 片付けた部屋の数（門番を含めて 10 で勝ち） */
  cleared: number;
  win: boolean;
  /** 今の部屋の番号（1〜10） */
  room: number;
  ticks: number;
  /** 部屋ごとの片付けにかかった tick */
  roomTicks: number[];
  /** 部屋ごとの受けたダメージ */
  roomDmg: number[];
  kills: number;
  dmgTaken: number;
  dmgDealt: number;
  /** 属性による与ダメージ（基本の斬りを除く） */
  elemDmg: number;
  /** 何で与えたか（属性・'plain'＝素の斬り・'duo'＝組み合わせの爆ぜ） */
  dmgBy: Record<string, number>;
  hitsTaken: number;
  /** 範囲に居たのに当たらなかった予告 */
  dodges: number;
  dashes: number;
  casts: number;
  boons: number;
  overwrites: number;
  /** そろった組み合わせ（今） */
  duos: Duo[];
  /** 組み合わせが初めてそろった時刻（tick、無ければ -1） */
  firstDuo: number;
  /** 組み合わせが働いた回数 */
  duoProcs: number;
  /** 1秒の間に3体以上倒した回数と、最初の時刻 */
  multiKills: number;
  firstMulti: number;
  elites: number;
  heals: number;
  forges: number;
  shards: number;
  /** 終わった時の枠（例: attack:fire2） */
  build: string;
  /** 死んだ部屋（勝ちは 0） */
  diedRoom: number;
  /** 何に当たったか */
  hurtBy: Record<string, number>;
  interrupts: number;
  bossHpLeft: number;
  revived: boolean;
  /** 選んだ扉の報酬（順に） */
  doorLog: string[];
}

export interface GameState {
  seed: number;
  tick: number;
  phase: Phase;
  room: number;
  /** この部屋が強い部屋か・門番か */
  elite: boolean;
  boss: boolean;
  /** この部屋で選んだ扉の報酬（片付けたらもらえる） */
  reward: { kind: RewardKind; elem: Elem | null } | null;
  wave: number;
  waves: number;
  /** 部屋に入ってからの tick */
  roomT: number;
  /** 柱（1）・棘（2）・床（0）。tiles[y][x] */
  tiles: number[][];
  /** 棘の周期の位置（0〜period-1）。warn から上がり始め、up の間は刺さる */
  spike: { phase: number; period: number; warn: number; up: number; cycle: number };
  player: Player;
  slots: Record<Slot, SlotBoon | null>;
  duos: Duo[];
  enemies: Enemy[];
  hazards: Hazard[];
  shots: Shot[];
  fires: FirePatch[];
  doors: Door[];
  /** 次の部屋の扉（doorsEarly のとき、入った時に決めて戦っている間も薄く見せる。片付けると doors へ移る） */
  nextDoors: Door[];
  offers: Offer[];
  /** 次の波の出る所（出る前の予告） */
  spawnMarks: { x: number; y: number; kind: EnemyKind; t: number }[];
  meta: Meta;
  shardsRun: number;
  events: GameEvent[];
  over: boolean;
  metrics: Metrics;
}

export type Action =
  | { type: 'wait' }
  | { type: 'move'; dx: number; dy: number }
  | { type: 'attack'; dx?: number; dy?: number }
  | { type: 'dash'; dx: number; dy: number }
  | { type: 'cast'; dx: number; dy: number }
  | { type: 'pick'; i: number };

export interface ActionSpecEntry {
  type: string;
  params: Record<string, string>;
  desc: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: {}, desc: '何もしない（1tick）' },
  { type: 'move', params: { dx: '-1〜1', dy: '-1〜1' }, desc: '歩く（4.5マス/秒）。扉が開いたら扉へ歩いて入る＝次の部屋を選ぶ' },
  { type: 'attack', params: { dx: '向き（省略で今の向き）', dy: '' }, desc: '斬る（前方120°・1.5マス、0.4秒ごと、3段目は1.5倍）。斬りの枠の属性が乗る' },
  { type: 'dash', params: { dx: '向き', dy: '' }, desc: 'ダッシュ（3マス、通り抜ける間は無敵、1.2秒で1回分戻る）。ダッシュの枠の属性が乗る' },
  { type: 'cast', params: { dx: '向き', dy: '' }, desc: '投げ（飛ぶ玉、3秒ごと）。投げの枠の属性が乗る' },
  { type: 'pick', params: { i: '0〜2' }, desc: '片付けた後の3択から1つ取る（同じ枠は上書き）' },
];

/** 属性ごとの段の合計（枠をまたいで足す） */
export function elemLevels(slots: Record<Slot, SlotBoon | null>): Record<Elem, number> {
  const out: Record<Elem, number> = { thunder: 0, fire: 0, ice: 0, wind: 0 };
  for (const k of SLOTS) {
    const b = slots[k];
    if (b) out[b.elem] += b.lv;
  }
  return out;
}

/** その枠の並びでそろっている組み合わせ（両方の属性の段の合計が need 以上） */
export function activeDuos(slots: Record<Slot, SlotBoon | null>, need: number): Duo[] {
  const lv = elemLevels(slots);
  return DUOS.filter((d) => lv[d.a] >= need && lv[d.b] >= need).map((d) => d.id);
}
