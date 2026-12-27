/**
 * 068-building-fumewarren（フュームウォーレン）の状態と操作の型。
 * 横から見た地中の居住区（24×17 マス、4 つの段を 2 本の縦穴の梯子がつなぐ）。マスごとに酸素・二酸化炭素・温度を持つ。
 * 住民は直接動かさない。設備を置き、管でつなぎ、優先度（0〜9）を付けると、住民が自分で仕事を拾う。
 */
export const W = 24;
export const H = 17;
export const TIERS = 4;
/** 1 日 = 600 tick = 60 秒（10tps）。480 tick から夜（みんな眠る・食事） */
export const DAY = 600;
export const NIGHT_AT = 480;
export const DAYS = 12;

/** 段 t の住民が立つ行（床の 1 つ上） */
export const standRow = (t: number): number => 4 * t + 3;
/** 行 y が属する段（床の行は下の段の天井とみなさず、上の段の床） */
export const tierOf = (y: number): number => Math.max(0, Math.min(TIERS - 1, Math.floor((y - 1) / 4)));
export const idx = (x: number, y: number): number => y * W + x;

export type Kind = 'o2' | 'gen' | 'farm' | 'cool' | 'puri' | 'scrub' | 'vent' | 'spring';
export const BUILD_KINDS: Exclude<Kind, 'spring'>[] = ['o2', 'gen', 'farm', 'cool', 'puri', 'scrub', 'vent'];

export const KIND_NAME: Record<Kind, string> = {
  o2: '酸素機',
  gen: '踏み車',
  farm: '菜園',
  cool: '冷却器',
  puri: '浄水器',
  scrub: '吸い取り機',
  vent: '換気口',
  spring: '湧き水',
};

/** 設備が止まっている理由（詰まり）。'ok' は動いている */
export type Status =
  | 'ok'
  | 'build' // 建設中
  | 'noPipe' // 管が湧き水につながっていない
  | 'noWater' // 水が足りない
  | 'noPower' // 電気が足りない
  | 'hot' // 暑すぎる（菜園）
  | 'pressure' // 空気がいっぱい（酸素機）
  | 'dirtyFull' // 汚水の槽がいっぱい
  | 'noWorker' // 人が来ない（踏み車・菜園の世話）
  | 'idle' // 仕事が無い（冷やす要が無い・汚水が無い・CO2 が無い・電池が満杯）
  | 'off' // 優先度 0 で止めている
  | 'night'; // 夜で人が眠っている

export const STATUS_NAME: Record<Status, string> = {
  ok: '動いている',
  build: '建設中',
  noPipe: '管がつながっていない',
  noWater: '水が足りない',
  noPower: '電気が足りない',
  hot: '暑すぎる',
  pressure: '空気がいっぱい',
  dirtyFull: '汚水の槽がいっぱい',
  noWorker: '人が来ない',
  idle: '待機',
  off: '止めている',
  night: '夜（眠っている）',
};

export interface Building {
  id: number;
  kind: Kind;
  x: number;
  y: number;
  tier: number;
  /** 0（止める）〜9。住民が仕事を拾う順と、水・電気を配る順 */
  prio: number;
  built: boolean;
  /** 建設の残りの手間（tick） */
  work: number;
  status: Status;
  /** 菜園: 実りの進み 0〜1 */
  grow: number;
  /** 菜園: 世話の残り 0〜1（0 で育たない） */
  tend: number;
  /** この設備が作った量の合計（酸素・電気・食料・冷やした度・汚水を水へ・吸った CO2） */
  made: number;
  /** 踏み車: 最後に人が回した tick */
  worked: number;
  /** 今の止まった理由が続いている tick（表示用、v0.3.0） */
  stopRun?: number;
  /** 止まっていた tick の合計（表示用、v0.3.0） */
  stopTotal?: number;
}

export type Trait = '早足' | '暑がり' | '大食い' | '肺が強い' | '働き者';
export const TRAITS: Trait[] = ['早足', '暑がり', '大食い', '肺が強い', '働き者'];

export type JobKind = 'build' | 'gen' | 'tend' | 'deepen';
export interface Job {
  kind: JobKind;
  /** 建物の id（deepen は湧き水の id） */
  bid: number;
}

export interface Resident {
  id: number;
  name: string;
  trait: Trait;
  /** マスの中心を整数とする横の位置 */
  x: number;
  /** 縦の位置（立っている時は standRow(tier)） */
  y: number;
  tier: number;
  climbing: boolean;
  hp: number;
  /** 息 0〜100（酸素の薄いマスで減る） */
  breath: number;
  /** 食べ損ねた回数 */
  hunger: number;
  job: Job | null;
  /** 'work' 仕事中 / 'walk' 向かっている / 'flee' 息・暑さで逃げている / 'sleep' 眠る / 'idle' */
  state: 'work' | 'walk' | 'flee' | 'sleep' | 'idle';
  face: number;
  alive: boolean;
  /** 逃げる先 */
  fx: number;
  ft: number;
  /** 死んだ理由 */
  cause: '' | 'breath' | 'heat' | 'hunger';
}

export interface Offer {
  name: string;
  trait: Trait;
  /** この tick を過ぎると断ったことになる */
  until: number;
}

export interface Net {
  fresh: number;
  dirty: number;
  cap: number;
  pipes: number;
  /** 湧き水の深さの段（掘り下げるほど多く温かい） */
  level: number;
  springRate: number;
  /** 掘り下げの残りの手間（0 で無し） */
  deepenWork: number;
  /** 汚水が持っている熱（冷却器が汲んだ熱。浄水器で水に戻す時にそのマスへ出る＝熱は消えない） */
  heat: number;
  /** 管でつながっている建物の id */
  connected: number[];
}

export interface TierStat {
  o2: number;
  co2: number;
  t: number;
  maxT: number;
}

export interface Est {
  /** 1 秒あたり（10 tick） */
  o2Make: number;
  o2Breath: number;
  waterIn: number;
  waterOut: number;
  dirtyIn: number;
  dirtyOut: number;
  powerMake: number;
  powerUse: number;
  /** 1 日あたりの見込み */
  foodMake: number;
  foodNeed: number;
  tiers: TierStat[];
  /** 止まっている設備の数（理由ごと） */
  stalls: Partial<Record<Status, number>>;
  /** 掘り下げの値段 */
  deepenCost: number;
  /** 受け入れると増える 1 秒の酸素・1 日の食料（狭さを含む） */
  perO2: number;
  perFood: number;
  /** 狭さ: 1 人あたりの息と食事の倍率（今 / 1 人増えると） */
  crowd: number;
  crowdNext: number;
  /** 次に受け入れる時の入居の資材 */
  admitCost: number;
  /** 住民の仕事の割り振り（仕事の種類ごとの人数）と、設備ごとの人数 */
  jobs: Record<string, number>;
  workers: Record<number, number>;
}

export type GameEvent =
  | { type: 'built'; bid: number; kind: Kind; x: number; y: number }
  | { type: 'harvest'; bid: number; x: number; y: number }
  | { type: 'died'; rid: number; name: string; cause: string; x: number; y: number }
  | { type: 'arrived'; rid: number; name: string; trait: Trait }
  | { type: 'declined'; name: string }
  | { type: 'offer'; name: string; trait: Trait }
  | { type: 'dawn'; day: number; mats: number }
  | { type: 'dusk'; day: number; ate: number; short: number }
  | { type: 'deepened'; level: number }
  | { type: 'gasp'; rid: number; x: number; y: number }
  | { type: 'placed'; kind: Kind | 'pipe'; x: number; y: number }
  | { type: 'removed'; x: number; y: number }
  | { type: 'spill'; x: number; y: number }
  | { type: 'fail'; text: string }
  | { type: 'prio'; bid: number; x: number; y: number; p: number };

export interface Metrics {
  score: number;
  alive: number;
  deaths: number;
  deathsBy: { breath: number; heat: number; hunger: number };
  peakPop: number;
  accepted: number;
  declined: number;
  residentDays: number;
  built: Record<string, number>;
  pipes: number;
  foodMade: number;
  o2Made: number;
  maxT: number;
  /** 住民が息苦しくなった（息 50 未満）最初の tick（-1 で無し） */
  firstGasp: number;
  /** 菜園が暑さで止まった最初の tick */
  firstFarmHot: number;
  /** 設備が止まっていた tick の合計（理由ごと） */
  stallTicks: Partial<Record<Status, number>>;
  /** 夕方に食べ損ねた回数 */
  missedMeals: number;
  deepen: number;
  prioChanges: number;
  /** 住民の仕事の tick（種類ごと） */
  workTicks: Record<string, number>;
  /** 汚水があふれた tick */
  spillTicks: number;
  /** 入居に払った資材の合計 */
  admitPaid: number;
  /** 換気口が外へ出した CO2 */
  vented: number;
}

export interface GameState {
  seed: number;
  tick: number;
  day: number;
  night: boolean;
  over: boolean;
  won: boolean;
  /** 1 で岩 */
  solid: number[];
  /** 縦穴の列 */
  shafts: number[];
  o2: number[];
  co2: number[];
  temp: number[];
  /** 1 で管 */
  pipe: number[];
  buildings: Building[];
  residents: Resident[];
  nextId: number;
  offer: Offer | null;
  net: Net;
  power: { bat: number; cap: number };
  food: number;
  mats: number;
  est: Est;
  events: GameEvent[];
  metrics: Metrics;
  /** 地上への出入り口（新しい住民が降りて来る所） */
  hatch: { x: number; y: number };
}

export type Action =
  | { type: 'wait' }
  | { type: 'build'; kind: Exclude<Kind, 'spring'>; x: number; y: number }
  | { type: 'pipe'; x: number; y: number }
  | { type: 'remove'; x: number; y: number }
  | { type: 'prio'; x: number; y: number; p: number }
  | { type: 'accept' }
  | { type: 'decline' }
  | { type: 'deepen' };

export interface ActionSpecEntry {
  type: Action['type'];
  params: string;
  desc: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: '', desc: '何もしない（1 tick 進む）' },
  { type: 'build', params: 'kind: o2|gen|farm|cool|puri|scrub|vent, x: 1..22, y: standRow(段)=3|7|11|15', desc: '設備を置く（資材を払い、住民が建てる）。縦穴の列・湧き水・他の設備の上には置けない' },
  { type: 'pipe', params: 'x: 1..22, y: 1..15', desc: '管を 1 マス置く（資材 1、すぐできる、岩の中も通せる）。湧き水から管がつながった設備に水が届く' },
  { type: 'remove', params: 'x, y', desc: 'そのマスの設備（半分返る）か管を外す' },
  { type: 'prio', params: 'x, y, p: 0..9', desc: '設備の優先度。高いほど住民が先に仕事を拾い、水と電気も先に回る。0 で止める' },
  { type: 'accept', params: '', desc: '朝に来た新しい住民を受け入れる（入居の資材を払う。受け入れるたびに上がる。住民が多いほど 1 人あたりの息と食事が増える＝狭さ）' },
  { type: 'decline', params: '', desc: '断る（20 秒で自動的に断ったことになる）' },
  { type: 'deepen', params: '', desc: '湧き水を掘り下げる（資材、住民が掘る）。湧く量が増えるが温かい水になる' },
];
