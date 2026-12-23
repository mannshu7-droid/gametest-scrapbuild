/** 064-building-driftrim の状態とアクション（JSON にできる形だけ） */

export type TileKind = 'floor' | 'net' | 'wall';
export type DebrisKind = 'wood' | 'cloth' | 'barrel';

export interface Tile {
  x: number;
  y: number;
  kind: TileKind;
  hp: number;
  maxHp: number;
  /** 置いた tick（建てた直後の弾みの演出用） */
  born: number;
  /** 網の張り直しの残り tick（網だけ、0 で拾える） */
  cd: number;
}

export interface Debris {
  id: number;
  kind: DebrisKind;
  x: number;
  y: number;
  /** 'drift' 流れている / 'stuck' 筏の風上の縁に引っかかっている / 'hooked' フックで引かれている */
  state: 'drift' | 'stuck' | 'hooked';
  /** stuck の残り tick */
  stuckT: number;
  /** v0.3.0: 早瀬に乗った物（速い・フックも手も届かない・縁で砕ける＝網だけが拾う） */
  fast?: boolean;
}

export type SharkPhase = 'circle' | 'stalk' | 'warn' | 'bite' | 'flee' | 'calm';

export interface Shark {
  phase: SharkPhase;
  /** 0〜100。縁が長いほど速く溜まる。100 でサメが自分で的を選ぶ */
  hunger: number;
  /** 今の 1 tick の溜まり方（札に出す） */
  rate: number;
  /** 段の残り tick（warn・flee・calm） */
  t: number;
  /** 狙っているマス（warn・bite）。無ければ -1 */
  tx: number;
  ty: number;
  /** 水の側（どの向きから噛むか） */
  sx: number;
  sy: number;
  /** 追い払うまでの残り（突くと 1 減る） */
  patience: number;
  /** 今の襲撃で食べるマスの上限 */
  appetite: number;
  /** 今の襲撃で食べたマス数 */
  eaten: number;
  /** 噛むまでの tick */
  biteT: number;
  /** 回っている角度（描画用、決定論） */
  ang: number;
  /** 自分で呼んだ（突いて引き寄せた）襲撃か */
  provoked: boolean;
  /** 襲撃の通し番号 */
  n: number;
  /** この襲撃の後の静けさの長さ（tick） */
  calmLen: number;
  /** 呼んだのに血の匂いで傷んだ所へ逸れた */
  blood: boolean;
}

export interface Player {
  x: number;
  y: number;
  face: number;
  hp: number;
  maxHp: number;
  /** 動けるまでの tick */
  moveCd: number;
  /** 作業中（建てる・直す）の残り tick */
  busy: number;
  /** 突く・作業のクールダウン */
  strikeCd: number;
  /** フックで引いている漂流物の id（-1 で無し） */
  hook: number;
  /** 水に落ちて泳いでいる残り tick */
  swim: number;
}

export interface Metrics {
  score: number;
  tiles: number;
  nets: number;
  walls: number;
  edge: number;
  cols: number;
  /** 拾った数（出どころ別） */
  byHook: number;
  byHand: number;
  byNet: number;
  /** 持てずに捨てた数 */
  wasted: number;
  /** 流れ去った（誰も拾わなかった）数 */
  lost: number;
  woodGot: number;
  clothGot: number;
  built: number;
  netsBuilt: number;
  wallsBuilt: number;
  repaired: number;
  attacks: number;
  provoked: number;
  /** 追い払った数（patience を 0 にした） */
  drivenOff: number;
  tilesLost: number;
  netsLost: number;
  falls: number;
  hpLost: number;
  /** 最初の襲撃（bite が始まった）tick。無ければ -1 */
  firstAttack: number;
  /** 襲撃ごとに失ったマスの合計の内訳（自分で呼んだ／サメが選んだ） */
  lostProvoked: number;
  lostChosen: number;
  /** 静けさの間に置いた・直した数 */
  calmBuilds: number;
  calmRepairs: number;
  /** 静けさの間に拾った数 */
  calmGot: number;
  /** 一番大きかった筏のマス数 */
  peakTiles: number;
  /** 静けさの終わりに水が染みて減った耐久の数 */
  rotted: number;
  /** 呼んだのに血の匂いで傷んだ所へ逸れた数 */
  blooded: number;
  /** v0.3.0: 早瀬の物を網で拾った数・縁で砕けた数 */
  fastGot: number;
  fastLost: number;
}

export interface GameState {
  seed: number;
  tick: number;
  maxTick: number;
  over: boolean;
  died: boolean;
  w: number;
  h: number;
  tiles: Tile[];
  debris: Debris[];
  shark: Shark;
  player: Player;
  wood: number;
  cloth: number;
  woodCap: number;
  clothCap: number;
  /** 流れの帯（漂流物が濃い列の中心、ゆっくり動く） */
  band: number;
  /** v0.3.0: 早瀬の列（動かない速い流れ。網だけが拾う） */
  rapids: number[];
  metrics: Metrics;
}

export type Action =
  | { type: 'wait' }
  | { type: 'move'; dx: number; dy: number }
  | { type: 'hook'; id?: number }
  | { type: 'build'; kind: TileKind; x: number; y: number }
  | { type: 'repair'; x: number; y: number }
  | { type: 'strike' };

export interface ActionSpecEntry {
  type: Action['type'];
  params: Record<string, string>;
  desc: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: {}, desc: '何もしない（1tick）。フックで引いている間は待つと引き続ける' },
  { type: 'move', params: { dx: '-1|0|1', dy: '-1|0|1（どちらか片方）' }, desc: '筏の上を 1 マス歩く（0.2 秒ごと）。筏の無い所へは歩けない。引いているフックは離す' },
  { type: 'hook', params: { id: '漂流物の id（省略で一番近い物）' }, desc: '半径 3.5 マスの漂流物にフックを掛けて引き寄せる（木・布は速く、樽は重くて遅い）。引いている間は他のことができない' },
  { type: 'build', params: { kind: "'floor'|'net'|'wall'", x: 'マス', y: 'マス' }, desc: "floor: 自分の上下左右の海に足場（木 2）。net: 隣か足元の足場を網に（布 2＋木 1、隣の列まで流れてきた物を自動で拾う）。wall: 隣か足元の足場を厚い縁に（木 2＋布 2、耐久 6、縁の長さに 0.3 しか数えない、サメが避ける）" },
  { type: 'repair', params: { x: 'マス', y: 'マス' }, desc: '隣か足元の傷んだマスを 1 直す（木 1、0.6 秒）' },
  { type: 'strike', params: {}, desc: '銛で突く: 噛んでいるサメが隣なら追い払いの残りを 1 減らす。うろつく（stalk）サメが筏の縁の自分の隣に来ていれば、ここへ呼び寄せる（自分で引き金を引く）' },
];
