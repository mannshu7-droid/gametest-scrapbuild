/** 062-flagship-flowkeep の型。core は純TS（描画なし）で Node でも動く */

export const W = 30;
export const H = 14;

export type Ore = 'cu' | 'fe';
export const ORES: Ore[] = ['cu', 'fe'];
export const ORE_JA: Record<Ore, string> = { cu: '銅', fe: '鉄' };

/** 地面: 土（置ける）・岩（置けない、手で崩すと土）・鉱石（ドリルを置ける、手で掘れる）・コア・発射台 */
export type Terrain = 'floor' | 'rock' | 'ore' | 'core' | 'pad';

export interface Tile {
  t: Terrain;
  /** 鉱石の種類（t='ore' の時） */
  ore: Ore | null;
  /** 残り（0 で尽きた＝土と同じに置ける） */
  amt: number;
  amt0: number;
  /** 鉱脈の番号（-1 は無し） */
  vein: number;
}

/** 置く物: ベルト（向きつき）・ドリル（鉱石の上、十字の5マスから掘る）・倉庫（コアにつながると容量＋入り口） */
/** tur: 砲台（流れてきた鉱石を弾にして撃つ。銅は 1、鉄は 2.5 の傷。コアか倉庫の隣ならコアから弾を取る） */
export type Kind = 'belt' | 'drill' | 'box' | 'tur';

export interface Building {
  id: number;
  kind: Kind;
  x: number;
  y: number;
  /** ベルトの向き 0上 1右 2下 3左（ドリル・倉庫は 0） */
  dir: number;
  /** ベルトの上の鉱石（1マス1個） */
  item: Ore | null;
  /** ベルト: 載ってからの tick */
  prog: number;
  /** ドリル: 掘った物の溜まり（最大2） */
  buf: Ore[];
  /** ドリル: 次の1個までの tick */
  work: number;
  /** ドリル: 'run' 動いている・'full' 出口が詰まって止まった・'empty' 掘る所が尽きた／ベルト: 'run'・'full'（先が詰まった） */
  st: 'run' | 'full' | 'empty' | 'build' | 'nopow';
  /** ドリル: 掘った数／砲台: 倒した数（v0.3.0） */
  made: number;
  /** 倉庫: コアにつながっているか */
  linked: boolean;
  /** ドリルの出口の回し順 */
  out: number;
  /** 止まった理由（ドリル・ベルトが 'full' の時）: 'cap' コアが満杯・'line' 線の詰まり */
  why: 'cap' | 'line' | null;
  /** ドリル: 組み立ての tick（prog がこれに届くと掘り始める） */
  bt: number;
  /** 耐久（敵に叩かれると減り、0 で壊れる。返金なし） */
  hp: number;
  hpMax: number;
  /** 砲台: 弾（鉱石の列、先頭から撃つ） */
  ammo: Ore[];
  /** 砲台: 次に撃てるまでの tick */
  cd: number;
  /** 砲台: 狙った向き（ラジアン、描画用） */
  aim: number;
}

/** 敵: 右の端の口から谷を通ってコアへ歩く。行く手の建物は叩いて壊す */
export type EnemyKind = 'bug' | 'brute';
export interface Enemy {
  id: number;
  kind: EnemyKind;
  x: number;
  y: number;
  hp: number;
  hpMax: number;
  /** 次のマスへの歩きの進み（tick） */
  prog: number;
  /** 叩きの間隔 */
  cd: number;
  /** 今叩いている的（-1 無し、-2 コア） */
  hit: number;
}

/** 予告された波（先に見える） */
export interface WaveInfo {
  idx: number;
  /** 来る tick */
  at: number;
  /** 口: 0 上の口・1 下の口 */
  lane: number;
  /** 強さ＝表の基本 ＋ 熱（送った量で上がる） ＋ 延期の上乗せ */
  base: number;
  heat: number;
  pen: number;
  bugs: number;
  brutes: number;
  /** 敵の体力の合計（弾の見積もりと比べる） */
  hp: number;
}

/** 線（コアか倉庫へ入るベルトの出口ごと） */
export interface LineInfo {
  /** 出口のベルトのマス */
  x: number;
  y: number;
  /** この線に出しているドリルの数（2本に出すドリルは半分） */
  drills: number;
  /** この 10 秒の流れ（個/秒） */
  rate: number;
  /** 1本の上限（個/秒） */
  cap: number;
  /** ドリルが全部動いた時の流れ（個/秒） */
  want: number;
  /** 線の上に止まったベルトがあるか、その理由 */
  jam: 'cap' | 'line' | null;
  /** 流れている鉱石（混ざっていれば 'mix'） */
  ore: 'cu' | 'fe' | 'mix' | null;
}

/** 掘れる残りと、残りの注文（「余分を送ると最後の便が足りなくなる」の見積もり） */
export interface Budget {
  /** 鉱脈に残っている量＋コア＋倉庫＋ベルトの上（置いたドリルの返る銅は数えない） */
  have: number;
  /** まだ積んでいない残りの注文（今の便の残り＋次から最後まで） */
  need: number;
}

/** 打ち上げの後の戦績（描画のカード用） */
export interface LaunchCard {
  idx: number;
  ok: boolean;
  pts: number;
  extra: number;
  /** この便の間（前の打ち上げから）に掘った数・積んだ数・満杯で止まった秒 */
  mined: number;
  loaded: number;
  capSec: number;
  /** 流れ（個/分）の前の便との比 */
  flow: number;
  flowPrev: number;
  tick: number;
}

export interface Player {
  x: number;
  y: number;
  /** 掘る的（鉱石のマス）。-1 で無し */
  mx: number;
  my: number;
  /** 崩す岩の列 */
  digQ: { x: number; y: number }[];
  /** 今していること */
  job: 'idle' | 'walk' | 'mine' | 'dig' | 'home' | 'wait';
  carry: Ore | null;
  n: number;
  work: number;
  /** 最後に向いた向き（描画用 -1/1） */
  face: number;
}

export interface Order {
  /** 何回目の打ち上げか（0 から） */
  idx: number;
  /** 打ち上げの tick */
  at: number;
  need: Record<Ore, number>;
  pts: number;
}

export interface Rocket {
  order: Order;
  loaded: Record<Ore, number>;
}

export interface VeinInfo {
  id: number;
  ore: Ore;
  /** 鉱脈の真ん中（マス） */
  cx: number;
  cy: number;
  tiles: number;
  amt: number;
  amt0: number;
  /** この鉱脈を掘っているドリルの数（止まっていない物） */
  drills: number;
  /** 今の掘る速さ（個/秒、手で掘るのを含む） */
  rate: number;
  /** 今の速さで尽きるまでの秒（掘っていなければ -1） */
  eta: number;
  /** コアからの道のり（マス、最短の土の道。岩は 4 と数える） */
  dist: number;
}

export type GameEvent =
  | { k: 'mine'; x: number; y: number; ore: Ore }
  | { k: 'drill'; x: number; y: number; ore: Ore }
  | { k: 'store'; x: number; y: number; ore: Ore }
  | { k: 'deposit'; ore: Ore; n: number }
  | { k: 'dig'; x: number; y: number; done: boolean }
  | { k: 'build'; x: number; y: number; kind: Kind }
  | { k: 'remove'; x: number; y: number; kind: Kind }
  | { k: 'deplete'; vein: number; ore: Ore; x: number; y: number }
  | { k: 'jam'; x: number; y: number }
  | { k: 'full'; ore: Ore }
  | { k: 'load'; ore: Ore; n: number }
  | { k: 'upgrade'; lv: number }
  | { k: 'delay'; idx: number; at: number }
  | { k: 'built'; x: number; y: number }
  | { k: 'launch'; idx: number; ok: boolean; pts: number; extra: number }
  | { k: 'wave'; idx: number; lane: number; n: number }
  | { k: 'spawn'; id: number; x: number; y: number }
  | { k: 'shot'; x: number; y: number; tx: number; ty: number; ore: Ore; id: number }
  | { k: 'hurt'; id: number; x: number; y: number; dmg: number }
  | { k: 'kill'; id: number; x: number; y: number; kind: EnemyKind }
  | { k: 'smash'; x: number; y: number; kind: Kind; dead: boolean }
  | { k: 'corehit'; dmg: number }
  | { k: 'feed'; x: number; y: number; ore: Ore }
  | { k: 'heat'; n: number }
  | { k: 'cleared'; idx: number; tur: number; core: number; dmg: number }
  | { k: 'lock'; n: number; delay: boolean }
  | { k: 'end'; win: boolean };

export interface Metrics {
  score: number;
  win: boolean;
  met: number;
  missed: number;
  launches: number;
  /** 余分に送った数 */
  extra: number;
  /** 掘った総数（手・ドリル） */
  handMined: number;
  drillMined: number;
  /** 最初のドリルの tick、ドリルが手より多く掘った最初の tick（手→自動の段） */
  firstDrill: number;
  autoOver: number;
  /** コアが満杯で止まったドリルの tick の合計（ドリル×tick） */
  fullTicks: number;
  /** 尽きて止まったドリルの tick の合計 */
  emptyTicks: number;
  /** 動いたドリルの tick の合計 */
  runTicks: number;
  /** 出口の先が詰まって止まったドリルの tick（コア満杯以外＝ベルトの詰まり） */
  beltJamTicks: number;
  /** コアのどれかの鉱石が満杯だった tick */
  capTicks: number;
  dug: number;
  built: number;
  removed: number;
  upgrades: number;
  boxes: number;
  maxDrills: number;
  /** 尽きた鉱脈の数・最初に尽きた tick */
  depleted: number;
  firstDeplete: number;
  /** 打ち上げ直前（30 秒）に積んだ数 */
  lateLoad: number;
  loaded: number;
  /** 5 分の時点でのドリルの数・コアへの流れ（個/分） */
  drills5: number;
  flow5: number;
  /** 打ち上げごとの結果（1 成功 0 失敗） */
  results: number[];
  /** 打ち上げごとの余裕（積み終わった時から打ち上げまでの秒、足りなければ -1） */
  slack: number[];
  /** 延期した便（-1 は使わず） */
  delayed: number;
  /** 波: 倒した数・コアの傷・壊された建物・撃った弾・熱の最高・砲台の数の最高 */
  kills: number;
  coreDmg: number;
  smashed: number;
  shots: number;
  heatMax: number;
  maxTurrets: number;
  /** 波ごとの強さ（基本＋熱＋延期）とコアが受けた傷 */
  waveStr: number[];
  waveLeak: number[];
  /** 送った量で上がった熱の合計 */
  heatAdded: number;
  /** v0.2.0: 余分で上がった熱・'fix' で置き直したベルトの数 */
  heatExtra: number;
  fixed: number;
  /** v0.2.0: 波 1・2 の間に踏み壊されたベルトの数（最初の 5 分の山場） */
  cut2: number;
  /** 何で終わったか: 'win' | 'strikes' | 'core' | 'time' */
  end: string;
}

export interface GameState {
  tick: number;
  seed: number;
  tiles: Tile[];
  buildings: Building[];
  player: Player;
  /** pow: ドリルを置ける台数（電力、v0.3.0） */
  core: { stock: Record<Ore, number>; cap: number; lv: number; x: number; y: number; pow: number };
  /** 延期した便の番号（-1 はまだ） */
  delayed: number;
  pad: { x: number; y: number };
  rocket: Rocket | null;
  /** 次の打ち上げの注文（先に見える） */
  next: Order | null;
  /** 10 秒の窓でコアに入った数（個/秒） */
  flow: Record<Ore, number>;
  veins: VeinInfo[];
  strikes: number;
  over: boolean;
  /** 線ごとの流れと上限（10 tick ごと） */
  lines: LineInfo[];
  /** 鉱石ごとの掘れる残りと残りの注文 */
  budget: Record<Ore, Budget>;
  /** 最後の打ち上げの戦績 */
  card: LaunchCard | null;
  /** 敵 */
  enemies: Enemy[];
  /** 熱（送ると上がり、毎秒少し冷める。次の波の強さに足される） */
  heat: number;
  /** コアの耐久（0 で負け） */
  coreHp: number;
  coreHpMax: number;
  /** 次の波（先に見える）。null は残り無し */
  wave: WaveInfo | null;
  /** 今の波が出し切るまでの残り（敵の列） */
  spawnQ: { kind: EnemyKind; at: number; lane: number; w1?: boolean }[];
  /** v0.2.0: 踏み壊されたベルトの跡（元の向き）。'fix' で 1 手でまとめて置き直す */
  ghosts: { x: number; y: number; dir: number }[];
  /** v0.2.0: コアの弾倉（打ち上げの時の在庫。コアの砲と給弾で減る。-1 は閉じていない＝在庫を全部使える） */
  gunPool: number;
  /** 弾の見積もり: 砲台の弾の傷の合計 ＋ コアから配れる弾の傷 */
  ammoPow: { tur: number; core: number };
  /** この tick の出来事（描画用） */
  events: GameEvent[];
  metrics: Metrics;
}

export type Action =
  | { type: 'wait' }
  | { type: 'build'; kind: Kind; x: number; y: number; dir?: number }
  | { type: 'remove'; x: number; y: number }
  | { type: 'mine'; x: number; y: number }
  | { type: 'dig'; x: number; y: number }
  | { type: 'stop' }
  | { type: 'load'; ore: Ore; n?: number }
  | { type: 'upgrade' }
  | { type: 'delay' }
  | { type: 'fix' };

export interface ActionSpecEntry {
  type: string;
  params: Record<string, string>;
  desc: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: {}, desc: '何もしない（1tick）' },
  { type: 'build', params: { kind: "'belt'|'drill'|'box'|'tur'", x: '0..29', y: '0..13', dir: '0上 1右 2下 3左（ベルト）' }, desc: 'コアの銅を払って置く。ベルト 銅1・ドリル 銅6（鉱石の上。組み立てはコアからのマス数 −3 ×2 秒＝その間は電力を使わない。電力 10 台＋予備 2、強化で電力 +2。尽きたドリルは電力を使わない）・倉庫 銅10（コアか倉庫の隣でつながる。コアが満杯の鉱石を30個まで預かり、空くとコアへ戻す＝混ざった線が止まらない）・砲台 銅8（ベルトやドリルから流れてきた鉱石を弾にする。コアかつながった倉庫の隣ならコアから弾を取る。射程 3.5 マス、銅 1・鉄 2.5 の傷。コアから弾を取れるのは先に置いた 2 台まで）。同じマスのベルトに別の向きで置くと向きだけ変える' },
  { type: 'remove', params: { x: 'int', y: 'int' }, desc: '撤去（全額返す）' },
  { type: 'mine', params: { x: 'int', y: 'int' }, desc: '自分がその鉱石のマスへ歩いて手で掘り、10 個でコアへ運ぶのを繰り返す' },
  { type: 'dig', params: { x: 'int', y: 'int' }, desc: '岩を崩す列に足す（自分が隣へ歩いて崩す、1.5 秒）' },
  { type: 'stop', params: {}, desc: '手を止める（掘る・崩すの列を消す）' },
  { type: 'load', params: { ore: "'cu'|'fe'", n: '既定 10' }, desc: 'コアからロケットへ積む（積んだ物はもう使えない。注文より多い分は 1 個 0.03 点。積んだ 1 個ごとに熱＝次の波が強くなる: 注文の分は 1 個 +0.02、余分は 1 個 +0.15）' },
  { type: 'upgrade', params: {}, desc: 'コアを強くする（鉄 25、容量 +60・電力 +2、3 段まで）' },
  { type: 'delay', params: {}, desc: '今の便を 45 秒遅らせる（1 ランに 1 回。v0.3.0: その便の後の波も一緒に 45 秒遅れ（弾倉は打ち上げで閉じる）、強さ +8）' },
  { type: 'fix', params: {}, desc: '踏み壊されたベルトの跡を元の向きでまとめて置き直す（1 マス銅 1）' },
];
