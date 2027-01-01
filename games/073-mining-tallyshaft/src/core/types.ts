/**
 * 073-mining-tallyshaft の状態とアクション（AIP v1、JSON にできる形だけ）。
 * 横から見た地下の断面: 地上の小屋・倉庫・売り場と、浅い・中・深いの 3 本の縦坑。
 */

/** マス: 0 空き（掘った所・地上）・1 岩・2 鉱石・3 岩盤（掘れない）・4 はしご（縦坑） */
export type Cell = 0 | 1 | 2 | 3 | 4;

export type Phase = 'mine' | 'sell' | 'shop' | 'over';

export interface Player {
  x: number;
  y: number;
  face: { dx: number; dy: number };
  /** 次に動けるまでの tick（小数を持ち越す） */
  cd: number;
  /** 袋の中の鉱石の種類（1 銅・2 銀・3 金・4 宝石） */
  bag: number[];
}

export interface Upgrades {
  /** つるはしの段（1 打の強さ ×1.5/段） */
  pick: number;
  /** 袋の段（重さの上限 +4/段） */
  bag: number;
  /** 背負子の段（重さで遅くなる分 −35%/段） */
  frame: number;
  /** 倉庫の段（棚 +24/段） */
  shelf: number;
  /** 早起きの段（1 日 +10 秒/段） */
  early: number;
}

export interface ShopItem {
  id: keyof Upgrades;
  cost: number;
  /** 買うと何段になるか */
  lv: number;
}

export interface ShaftInfo {
  /** 縦坑の x（はしごの列） */
  x: number;
  /** はしごの底の y */
  bottom: number;
  /** 区画の左端・右端（含む） */
  x0: number;
  x1: number;
  /** 今日の豊かさ（★1〜3、鉱石の数に ×0.5/×1.0/×1.6） */
  rich: number;
  /** 残っている鉱石の額（¥、100% の値） */
  left: number;
  /** 地上の倉庫からはしごの底までの歩数 */
  steps: number;
}

export interface CycleLog {
  cycle: number;
  quota: number;
  sold: number;
  /** 締め切り前に（30〜77% で）売った額 */
  early: number;
  /** 持ち越した在庫の額（100% の値） */
  carry: number;
  /** 売る日の相場（売り値 100% に掛かる倍率） */
  market: number;
  passed: boolean;
  /** 毎日どの坑で一番稼いだか（1 浅い・2 中・3 深い、0 掘らなかった） */
  shafts: number[];
  credits: number;
  bought: string[];
}

export interface Metrics {
  /** 点＝越えたノルマの数＋（越えられなかったノルマへの売上の割合） */
  score: number;
  quotas: number;
  /** 掘った鉱石の額（100% の値）の合計 */
  dug: number;
  /** 売った額（売り値の率を掛けた後）の合計 */
  sold: number;
  /** 締め切りの前（30〜77%）に売った額と、そこで捨てた差額 */
  soldEarly: number;
  earlyLoss: number;
  /** 置いていかれた回数と失った袋の額 */
  leftBehind: number;
  lostBag: number;
  /** 坑ごとに掘った額（100%） */
  yenByShaft: number[];
  /** 倉庫が満ちて預けられなかった回数 */
  shelfFull: number;
  /** 3 日目までに売って確定させた後の、売る日の相場の得失（＋なら早く売って得をした） */
  hedgeGain: number;
  /** 終わった時の在庫（100% の値） */
  stockEnd: number;
  /** 使ったクレジット */
  spent: number;
  hits: number;
  steps: number;
  endTick: number;
  cycles: CycleLog[];
  /** 毎日の記録: [ノルマの回, 日, 一番稼いだ坑, その坑の ★, その日に掘った額] */
  days: number[][];
}

export interface GameState {
  seed: number;
  tick: number;
  w: number;
  h: number;
  /** 地上の歩く列 */
  surfY: number;
  cell: Cell[];
  /** 鉱石の種類（鉱石のマスだけ 1〜4、他は 0） */
  ore: number[];
  /** 層（1 土・2 石・3 硬岩・4 深岩） */
  layer: number[];
  /** 残りの硬さ */
  hp: number[];
  /** マスの区画（0 地上・その他、1 浅い・2 中・3 深い） */
  zone: number[];
  shafts: ShaftInfo[];
  player: Player;
  phase: Phase;
  over: boolean;
  /** 何回目のノルマか（1 から） */
  cycle: number;
  /** 1〜3 掘る日、4 売る日 */
  day: number;
  dayTick: number;
  dayLen: number;
  /** 今日の売り値の率（30%・53%・77%・100%） */
  rate: number;
  quota: number;
  /** このノルマで売った額 */
  sold: number;
  /** 倉庫の在庫（種類ごとの数、添字 1〜4） */
  stock: number[];
  stockW: number;
  shelfCap: number;
  bagW: number;
  bagCap: number;
  /** 今の 1 歩の tick */
  stepTicks: number;
  /** 1 打の強さ */
  power: number;
  /** 地上までの歩数（掘った道を通って）と、今の袋での tick */
  homeSteps: number;
  homeTicks: number;
  credits: number;
  upgrades: Upgrades;
  shop: ShopItem[];
  /** 置いていかれた翌朝の遅れ（tick） */
  lateStart: number;
  /** 売る日の相場の予報（売る日の売り値 100% に掛かる倍率の幅。当たりは必ずこの中、日ごとに狭まる。売る日は当たりで lo=hi） */
  fcLo: number;
  fcHi: number;
  metrics: Metrics;
}

export type Action =
  | { type: 'wait' }
  | { type: 'move'; dx: number; dy: number }
  /** 売り場の前（地上の左端）で倉庫の鉱石を 1 つ売る（kind 1〜4） */
  | { type: 'sell'; kind: number }
  /** 売り場で、ノルマに届くまで重さあたり安い物から売る */
  | { type: 'sellTo' }
  /** 売り場で倉庫を全部売る */
  | { type: 'sellAll' }
  /** 売り場で、袋の残りが棚に入るまで重さあたり安い物から売って空ける（袋の物より安い物だけ） */
  | { type: 'sellRoom' }
  /** 店で品を買う（店の何番目か） */
  | { type: 'buy'; i: number }
  /** 地上で今日を終える（掘る日）／売る日を締める／店を出る */
  | { type: 'done' };

export interface ActionSpecEntry {
  type: string;
  params: Record<string, string>;
  desc: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', params: {}, desc: '何もしない（1 tick）' },
  { type: 'move', params: { dx: '-1|0|1', dy: '-1|0|1（どちらか一方だけ）' }, desc: '歩く。岩・鉱石に向かうと 1 打（硬さを 1 打の強さだけ削る）。重い袋ほど 1 歩が遅い' },
  { type: 'sell', params: { kind: '1 銅|2 銀|3 金|4 宝石' }, desc: '売り場の前（地上の x≤6）か売る日に、倉庫の鉱石を今日の率（30/53/77/100%）で 1 つ売る' },
  { type: 'sellTo', params: {}, desc: 'ノルマに届くまで、重さあたり安い物から売る' },
  { type: 'sellAll', params: {}, desc: '倉庫を全部売る' },
  { type: 'sellRoom', params: {}, desc: '袋の残りが棚に入るまで、在庫の重さあたり安い物（袋の物より安い物だけ）を売って空ける' },
  { type: 'buy', params: { i: '店の品の番号（0〜）' }, desc: 'ノルマを越えた後の店で品を買う' },
  { type: 'done', params: {}, desc: '地上で今日を終える／売る日を締めて判定へ／店を出て次のノルマへ' },
];

/** 1 tick の出来事（描画が演出に使う、状態には入れない） */
export interface GameEvents {
  hits: { x: number; y: number; broke: boolean; ore: number; layer: number; left: number }[];
  deposits: { n: number; yen: number; full: boolean }[];
  sold: { kind: number; base: number; got: number; rate: number }[];
  dayStart: { day: number; cycle: number; rich: number[]; late: number } | null;
  dayEnd: { day: number; left: boolean; lost: number } | null;
  judged: { passed: boolean; quota: number; sold: number; excess: number; credits: number; next: number; items: number } | null;
  bought: { id: string; lv: number; cost: number } | null;
  bagFull: boolean;
  denied: string | null;
  dusk: number;
}
