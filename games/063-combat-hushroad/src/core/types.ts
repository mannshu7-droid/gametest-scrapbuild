/**
 * 063-combat-hushroad の型。座標はマス単位の実数（x: 右へ進む距離、y: 道の幅 1〜5）。
 * 道は横に長い一本道。上の壁（y=0）と下の壁（y=6）に物置の扉（物資の箱）がある。
 */

/** 道の幅（歩ける y は YMIN〜YMAX） */
export const H = 7;
export const YMIN = 1;
export const YMAX = 5;

/** 指揮者（見えない強度）の段 */
export type Phase = 'build' | 'peak' | 'relax' | 'safe';

export type EnemyKind = 'common' | 'brute';
export type EnemyState = 'idle' | 'chase' | 'stun';

export interface Enemy {
  id: number;
  kind: EnemyKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  state: EnemyState;
  /** 攻撃の待ち（tick） */
  atkCd: number;
  /** 大男の振りかぶり（tick、0 で構えていない）。満ちると当たる */
  windup: number;
  /** 気絶の残り（押し返し） */
  stun: number;
  face: number;
  /** 群れ（mob）から出た敵か */
  mob: boolean;
  /** v0.3.0: 静けさに立ち止まっていた分、後ろから追いついた徘徊者（強度を上げない＝次の静けさを早めない） */
  tail?: boolean;
}

export type CacheKind = 'med' | 'ammo' | 'bomb';

/** 物置（壁の扉）。中身は扉の上に見えている。探すのに searchTicks かかる */
export interface Cache {
  id: number;
  x: number;
  /** 0（上の壁）か 6（下の壁） */
  y: number;
  kind: CacheKind;
  taken: boolean;
  /** 探した tick（searchTicks で開く） */
  prog: number;
  /** 最後に探した tick（続けて押しているかを見る） */
  last: number;
  /** 静けさの間だけ開いている物置（指揮者が置く。静けさが終わると閉まる） */
  relax: boolean;
}

/** 倒した敵が落とした弾（上を歩くと拾う、少しで消える） */
export interface Drop {
  id: number;
  x: number;
  y: number;
  ammo: number;
  life: number;
}

export interface LiveBomb {
  id: number;
  x: number;
  y: number;
  fuse: number;
}

export interface Player {
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  face: number;
  mag: number;
  magMax: number;
  reserve: number;
  reserveMax: number;
  bombs: number;
  kits: number;
  /** 弾込めの残り（tick） */
  reload: number;
  fireCd: number;
  shoveCd: number;
  /** 押し返しの疲れ（押すたびに +1、shoveRegen tick ごとに −1。shoveMax で押せない） */
  fatigue: number;
  /** 手当ての残り（tick、0 で手当てしていない） */
  healT: number;
  /** 最後に傷を受けた tick */
  hurtAt: number;
  /** この区間で一番右まで来た x（前進の判定） */
  maxX: number;
}

export interface Director {
  phase: Phase;
  /** 強度 0〜100（見えない指揮者が見る値。札で見せる） */
  intensity: number;
  /** 静けさの残り（tick） */
  relaxLeft: number;
  /** 静けさの長さ（tick、始まった時） */
  relaxLen: number;
  /** 次の群れまで（tick、build の間だけ減る） */
  mobIn: number;
  /** ピークの後、近くに敵がいない tick */
  calm: number;
  /** 籠もり: build で前へ進まない tick（貯まると群れが大きく早く） */
  camp: number;
  /** 次の群れの大きさの上乗せ（籠もり） */
  mobBonus: number;
  /** 徘徊者を足す待ち */
  wanderIn: number;
  /** 安全部屋の残り（tick） */
  safeLeft: number;
  /** 大男をこの区間でもう出したか */
  bruteOut: number;
  /** 対照（flat）の物置の時計 */
  flatSupply: number;
  /** 最後の大きな群れ（クレッシェンド）までの tick（-1 は予告していない）。予告は強度が crescAt を越えた時 */
  crescIn: number;
  /** 最後の大きな群れの赤い線の x（越えるとすぐ来る。-1 は無し） */
  crescX: number;
  /** この区間に入った tick（区間の時計: 長くいるほど群れが大きい） */
  chapterStart: number;
  /** 次の群れの向き（札で先に見せる） */
  nextSide: 'back' | 'front' | 'both';
  /** v0.3.0: 静けさに前へ進んだ分の貯え（次の最後の大きな群れの予告の時計に足す tick） */
  leadBank: number;
  /** v0.3.0: 静けさの間に立ち止まっていた tick（tune.relaxTail で、静けさの終わりに後ろから追いつく数が決まる） */
  relaxIdle: number;
}

export interface ShotFx {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  hits: number;
}

/** 描画が拾う出来事（その tick の分だけ） */
export interface Events {
  shots: ShotFx[];
  hits: { id: number; x: number; y: number; dmg: number }[];
  kills: { id: number; x: number; y: number; kind: EnemyKind; by: 'gun' | 'shove' | 'bomb' }[];
  hurt: { dmg: number; x: number; y: number; by: EnemyKind }[];
  booms: { x: number; y: number; kills: number }[];
  opened: { x: number; y: number; kind: CacheKind; gain: number }[];
  /** 落ちた弾を拾った */
  picked: { x: number; y: number; ammo: number }[];
  /** 静けさが終わって閉まった物置 */
  closed: { x: number; y: number; kind: CacheKind }[];
  healed: number;
  phase: Phase | null;
  mob: { size: number; side: 'back' | 'front' | 'both'; cresc: boolean; ambush: boolean } | null;
  /** 最後の大きな群れの予告（強度が crescAt を越えた） */
  crescWarn: boolean;
  /** 探している途中で手を離して、進み具合が消えた物置 */
  searchLost: boolean;
  mobWarn: boolean;
  shove: boolean;
  reload: boolean;
  chapter: number | null;
  /** ピークを凌いだ（peak→relax）。この山場の傷と撃破 */
  survived: { dmg: number; kills: number; secs: number; gun: number; shove: number; bomb: number } | null;
  /** v0.3.0: 赤い線を越えた（線の x） */
  crossed: { x: number } | null;
  /** v0.3.0: 静けさに立ち止まっていた分、後ろから追いついた徘徊者の数 */
  tail: number;
}

export interface Metrics {
  score: number;
  chapters: number;
  /** 進んだ割合（0〜4、区間の数＋今の区間の割合） */
  progress: number;
  won: boolean;
  died: boolean;
  ticks: number;
  kills: number;
  bombKills: number;
  dmgTaken: number;
  peaks: number;
  survived: number;
  /** 最初のピーク（tick、-1 は無し） */
  firstPeak: number;
  relaxTicks: number;
  /** 静けさの間に進んだマス */
  relaxAdvance: number;
  /** 静けさの間に探した物置 */
  relaxSearch: number;
  /** 静けさの物置を開けずに閉まった数（置かれた数 relaxOffered） */
  relaxMissed: number;
  relaxOffered: number;
  /** build の間に探した物置 */
  buildSearch: number;
  cachesTaken: number;
  medTaken: number;
  ammoTaken: number;
  bombTaken: number;
  /** 上限で無駄になった分（弾・爆弾・キット） */
  wasted: number;
  kitsUsed: number;
  /** キットで戻した HP の合計 */
  healedHp: number;
  mobs: number;
  /** 出した敵の数 */
  spawned: number;
  /** 籠もりで大きくなった群れの数 */
  campMobs: number;
  /** 弾切れ（予備も 0）の tick */
  dryTicks: number;
  shots: number;
  /** 10 秒ごとの傷（山場の分布を見る） */
  dmgWindows: number[];
  /** 傷のない 15 秒以上の区切りの数 */
  quietSpans: number;
  /** ピークの間（最後の大きな群れを含む）に受けた傷 */
  peakDmg: number;
  /** 静けさが始まる前の 30 秒に受けた傷の合計（山場の頂上の傷） */
  preRelaxDmg: number;
  crescs: number;
  /** 探している途中に群れが来た（近くに出た）回数 */
  ambushes: number;
  /** 探す途中で離れて進み具合が消えた回数 */
  searchLost: number;
  /** ピークの tick 数 */
  peakTicks: number;
  /** 落ちた弾から拾った弾の数 */
  dropAmmo: number;
  /** v0.3.0: 静けさの終わりに後ろから追いついた徘徊者 */
  tailSpawned: number;
  /** v0.3.0: 探している途中に群れが来て閉まった扉 */
  mobClosed: number;
}

export interface GameState {
  seed: number;
  tick: number;
  chapter: number;
  chapters: number;
  /** 区間の長さ（マス）。安全部屋は x ≥ len - SAFE_W */
  len: number;
  player: Player;
  enemies: Enemy[];
  caches: Cache[];
  bombsLive: LiveBomb[];
  drops: Drop[];
  director: Director;
  /** 指揮者の気配の札を見せるか（tune.reveal） */
  reveal: boolean;
  /** 一定の量の対照（指揮者なし）か */
  flat: boolean;
  events: Events;
  metrics: Metrics;
  over: boolean;
  won: boolean;
  /** この山場（build/peak）の傷・撃破・始まり */
  wave: { dmg: number; kills: number; start: number; gun: number; shove: number; bomb: number };
}

export type Action =
  | { type: 'wait' }
  | { type: 'move'; dx: number; dy: number }
  | { type: 'fire'; face?: number; dx?: number; dy?: number }
  | { type: 'shove'; face?: number }
  | { type: 'throw'; face?: number }
  | { type: 'search' }
  | { type: 'heal' }
  | { type: 'reload' };

export interface ActionSpecEntry {
  type: Action['type'];
  params: Record<string, string>;
  desc: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: {}, desc: '何もしない（1tick）' },
  { type: 'move', params: { dx: '-1|0|1', dy: '-1|0|1' }, desc: '歩く（dx≠0 で向きも変わる）。手当て・探すは止まる' },
  { type: 'fire', params: { face: '-1|1（省略で今の向き）', dx: '-1|0|1（省略可。撃ちながら半分の速さで歩く。向きは変えない）', dy: '-1|0|1' }, desc: '向いている方へ撃つ（扇の中の一番近い敵と、その後ろの1体を貫く）。弾倉が空なら自動で弾込め' },
  { type: 'shove', params: { face: '-1|1' }, desc: '押し返し（弾を使わない）: 前の 1.6 マスの敵を 2 マス押して気絶、1 ダメージ' },
  { type: 'throw', params: { face: '-1|1' }, desc: '鳴り玉を 5 マス先へ投げる。1.5 秒の間に近くの群れを呼び寄せてから爆発（半径 3）' },
  { type: 'search', params: {}, desc: '物置の扉の前で探す（2.5 秒、続けて押す。v0.2.0: 途中で手を離すと進み具合は消える＝探す間は無防備）' },
  { type: 'heal', params: {}, desc: '救急キットを使う（3 秒、足りない HP の 80% を戻す）' },
  { type: 'reload', params: {}, desc: '弾込め（1.2 秒）' },
];
