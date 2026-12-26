/**
 * 067-combat-ticktide（ティックタイド）の型。
 * 止まらない時計で難易度が上がり続ける島で、拾った物を重ねて強くなり、出口（転送の環）を起動する時を自分で選ぶ。
 * 座標はマス単位の実数（1 マス = 1.0）。1 tick = 0.1 秒（10tps）。
 */

/** 地形: 0 海（通れない）・1 草地・2 岩（通れない）・3 木（通れない）・4 砂浜 */
export type Tile = 0 | 1 | 2 | 3 | 4;

export type EnemyKind = 'mite' | 'spitter' | 'brute' | 'boss';

/** 拾える物（同じ物は重なる＝×n） */
export type ItemId =
  | 'powder' // 火薬の実: 倒すと爆ぜる（半径・威力が重なる）
  | 'whet' // 研ぎ石: 弾の威力 +20%
  | 'feather' // 速射の羽: 撃つ速さ +18%
  | 'bell' // 雷の鈴: 倒すと 30% で雷が近くの 3 体へ跳ぶ（重ねると確率・数・威力が上がる。v0.1.0 は当てると）
  | 'fang' // 吸血の牙: 当てるたびに HP +0.8
  | 'shell' // 鉄の殻: 最大 HP +25
  | 'pierce' // 貫きの矢じり: 弾が 1 体多く貫く
  | 'boots' // 風の靴: 歩く速さ +12%
  | 'fork' // 二股の弓（大箱）: 弾が 1 本増える
  | 'sand'; // 時の砂（大箱）: 時計の進みが 15% 遅くなる

export const COMMON_ITEMS: ItemId[] = ['powder', 'whet', 'feather', 'bell', 'fang', 'shell', 'pierce', 'boots'];
export const RARE_ITEMS: ItemId[] = ['fork', 'sand'];
export const ALL_ITEMS: ItemId[] = [...COMMON_ITEMS, ...RARE_ITEMS];

export const ITEM_NAME: Record<ItemId, string> = {
  powder: '火薬の実',
  whet: '研ぎ石',
  feather: '速射の羽',
  bell: '雷の鈴',
  fang: '吸血の牙',
  shell: '鉄の殻',
  pierce: '貫きの矢じり',
  boots: '風の靴',
  fork: '二股の弓',
  sand: '時の砂',
};

/** 1 個あたりの効果（拾った時の帯と凡例に出す） */
export const ITEM_DESC: Record<ItemId, string> = {
  powder: '倒すと爆ぜる（威力・半径は重ねた数の √）',
  whet: '弾の威力 +20%',
  feather: '撃つ速さ +18%',
  bell: '倒すと雷が 3 体へ跳ぶ（確率 30%・重ねると上がる）',
  fang: '当てるたび HP +0.8',
  shell: '最大 HP +25',
  pierce: '弾が 1 体多く貫く',
  boots: '歩く速さ +12%',
  fork: '弾が 1 本増える',
  sand: '時計の進み −15%',
};

export interface Enemy {
  id: number;
  kind: EnemyKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  /** 攻撃の待ち（tick） */
  cd: number;
  /** 予兆（tick、0 で予兆なし）。唾吐き＝撃つ前、甲虫＝振りかぶり、ぬし＝叩きつけ */
  wind: number;
  /** 叩きつけ・唾の狙い */
  tx: number;
  ty: number;
  /** 出てくるまでの tick（地面が光る予告。0 で動く） */
  spawnT: number;
  /** ぬしが手下を呼んだ段（0〜2） */
  phase: number;
}

export interface Bullet {
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  life: number;
  dmg: number;
  pierce: number;
  hit: number[];
}

export interface Spit {
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  life: number;
  dmg: number;
}

export interface Chest {
  id: number;
  x: number;
  y: number;
  big: boolean;
  opened: boolean;
  item: ItemId | null;
}

export interface Tele {
  x: number;
  y: number;
  state: 'idle' | 'charging' | 'done';
  /** 0〜1 */
  charge: number;
  bossId: number;
  /** ぬしが倒れた */
  bossDead: boolean;
  /** この起動の溜めの秒（起動した時の係数で決まる） */
  sec: number;
  /** この起動の溜めの間の敵の予算の倍率 */
  mul: number;
  /** 起動した時にこの島で上がっていた段 */
  rise: number;
}

export interface Player {
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  /** 狙いの向き（ラジアン） */
  aim: number;
  /** 撃つ溜め（1 で 1 発） */
  fireAcc: number;
  dashCd: number;
  dashT: number;
  dashDx: number;
  dashDy: number;
  iframes: number;
  gold: number;
  items: Record<ItemId, number>;
  /** 撃っている（描画の反動） */
  firing: boolean;
  moving: boolean;
}

/** 描画とログのための出来事（その tick の分だけ） */
export type GEvent =
  | { k: 'hit'; x: number; y: number; v: number; src: DmgSrc; id: number }
  | { k: 'kill'; x: number; y: number; kind: EnemyKind; src: DmgSrc; gold: number }
  | { k: 'blast'; x: number; y: number; r: number }
  | { k: 'bolt'; pts: number[] }
  | { k: 'shot'; x: number; y: number; a: number }
  | { k: 'hurt'; v: number; x: number; y: number }
  | { k: 'open'; item: ItemId; x: number; y: number; big: boolean; n: number; price: number }
  | { k: 'tier'; tier: number; name: string }
  | { k: 'spawn'; x: number; y: number; kind: EnemyKind; n: number }
  | { k: 'slam'; x: number; y: number; r: number }
  | { k: 'spitShot'; x: number; y: number }
  | { k: 'teleOn' }
  | { k: 'charged' }
  | { k: 'clear'; stage: number; melt: number }
  | { k: 'dash'; x: number; y: number }
  | { k: 'poor'; x: number; y: number; price: number }
  | { k: 'heal'; v: number }
  | { k: 'pulse'; x: number; y: number; r: number }
  | { k: 'vanish'; x: number; y: number; big: boolean };

export type DmgSrc = 'gun' | 'blast' | 'bolt' | 'ring' | 'clear';

/** 島を抜けた時の戦績カード */
export interface StageCard {
  stage: number;
  chests: number;
  teleSec: number;
  teleCoef: number;
  chargeSec: number;
  kills: number;
  gun: number;
  blast: number;
  bolt: number;
  ring: number;
  ringKills: number;
  melt: number;
  coef: number;
  /** 次の島へ持ち越したお金 */
  carry?: number;
}

export interface Metrics {
  score: number;
  stagesCleared: number;
  won: boolean;
  died: boolean;
  kills: number;
  killsBy: Record<DmgSrc, number>;
  dmgBy: Record<DmgSrc, number>;
  goldEarned: number;
  goldLeft: number;
  chests: number;
  items: number;
  /** 面ごとの「起動した時の難易度係数」「起動までの秒」「その面で開けた箱」 */
  teleCoef: number[];
  teleSec: number[];
  stageChests: number[];
  /** 1 回の爆ぜで倒れた数の最大（連鎖を含む同じ tick） */
  bestChain: number;
  /** 1 tick に倒れた数の最大 */
  bestTickKills: number;
  timeSec: number;
  dmgTaken: number;
  maxAlive: number;
  /** 最初に 10 体以上が 1 秒で溶けた時刻（秒、無ければ -1） */
  firstMelt: number;
  finalCoef: number;
  /** ぬしが溜め切る前に倒れた回数・ぬしを倒して抜けた回数 */
  bossEarly: number;
  bossTotal: number;
  /** 輪の中で倒して溜めを進めた数 */
  ringKills: number;
  /** 起動から抜けるまでの秒（島ごと） */
  chargeTook: number[];
  stageCards: StageCard[];
  /** 段が上がって消えた箱・持ち越したお金 */
  vanished: number;
  carried: number;
}

export interface GameState {
  seed: number;
  tick: number;
  /** 0 始まりの面（4 面で勝ち） */
  stage: number;
  stages: number;
  /** この面に入ってからの tick */
  stageT: number;
  /** 難易度の時計（分、時の砂で遅くなる） */
  clockMin: number;
  coef: number;
  /** この面に入った時の係数 */
  stageCoef: number;
  tier: number;
  tierName: string;
  W: number;
  H: number;
  tiles: Tile[];
  player: Player;
  enemies: Enemy[];
  bullets: Bullet[];
  spits: Spit[];
  chests: Chest[];
  tele: Tele;
  credits: number;
  /** 今起動した時の見積もり（カードに出す） */
  est: {
    bossHp: number;
    perMin: number;
    chestPrice: number;
    bigPrice: number;
    nextTierSec: number;
    /** 今起動した時・次の段で起動した時の溜めの敵の予算の倍率 */
    mulNow: number;
    mulNext: number;
    /** 今起動した時の溜めの秒 */
    chargeNow: number;
    /** 1 分待つと: 溜め +秒・ぬし HP +n・箱 +% */
    wait1Charge: number;
    /** 次の段に上がった後に起動すると溜め +秒 */
    tierCharge: number;
    wait1Boss: number;
    wait1Chest: number;
    /** 次の段をまたぐと時計でしか分からない損がある（箱が消える・持ち越しが無くなる） */
    tierCost: number;
    /** 今起動すると次の島へ持ち越せるお金 */
    carryNow: number;
  };
  over: boolean;
  won: boolean;
  /** 面を抜けた直後の間（tick、0 で動く） */
  pause: number;
  events: GEvent[];
  metrics: Metrics;
}

export type Action =
  | { type: 'wait' }
  | {
      type: 'play';
      /** 歩く向き（-1〜1） */
      mx: number;
      my: number;
      /** 撃つ向き（ラジアン）。null・省略で撃たない */
      aim?: number | null;
      /** 転がる（無敵 0.4 秒） */
      dash?: boolean;
      /** 箱を開ける・環を起動する（近い物） */
      use?: boolean;
    };

export interface ActionSpecEntry {
  type: string;
  params: Record<string, string>;
  desc: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: {}, desc: '何もしない（1 tick）' },
  {
    type: 'play',
    params: { mx: '-1..1 歩く x', my: '-1..1 歩く y', aim: 'ラジアン|null 撃つ向き（撃ち続ける）', dash: 'bool 転がる（1.5 秒に 1 回、0.4 秒無敵）', use: 'bool 近くの箱を開ける／転送の環を起動する' },
    desc: '歩く・撃つ・転がる・使うを 1 tick 分まとめて',
  },
];
