/**
 * ヘッドレスシミュレーション: ボットが自動プレイし、バランス指標をJSONで出力する。
 * 実行: npm run simulate [-- --seeds 1,2,3 --weather odds|sure|hidden|none --bet ev|strong|even --noTrough --strategies a,b --verbose]
 *
 * 048新規（oddshaft、046 v0.3.0 のフォーク）:
 * - 天気 --weather odds（既定、確率つきの予報: 明日 雨なら 西p・東1-p、p は 0.5〜0.9 の5段、較正済み）／sure（046 の確かな予報）／hidden／none
 * - 樋の1日の上限なし（¥20）。ボットは1日 BET_K（--betK、既定4）個まで、張り方 --bet ev（期待値で、見込みに比例して）|strong（強い方だけ）|even（両方に均等）
 * - 張り方の型: standard（ev）・strong・even（掘り方は standard と同じ）。--noTrough で樋を据えない対照（樋の直接の得を測る）
 * - --preset 046 で 046 v0.3.0（確かな予報・1日3つ・ボットも同じ）と全フィールド一致
 * - v0.3.0: 壁 3・2・2・1・1（troughDecay 0.5）、2帯目の樋は¥30（troughSplitCost、state の troughCostNext をボットも読む）。--preset 048v2 で v0.2.0 と一致
 * - v0.2.0: 同じ帯の樋は水を分け合う（troughDecay、壁3・2・1）。--bet greedy（数も期待値で）、prep は greedy。--preset 048v1 で v0.1.0（規則とボット）と一致
 *
 * 046新規（rainshaft）:
 * - 1ランは8日（2400tick）で必ず終わる（核石を持ち帰っても続く）。主指標は score（稼ぎ＋核石1000）
 * - 天気 --weather seen（既定、翌日の雨が昼に見える）／hidden（見えない）／none（雨なし）。--wetFrom yesterday|before|today（規則の対照）
 * - 全ボットが今日の雨を見て、雨の帯の泥（進むのに rainWalk tick・掘るのが ×rainDig）を経路の時間と揺れに入れる。濡れた鉱脈は map.wets の値で狙う
 * - prep: 明日の雨の帯（予報）の鉱石の点を ×(1+prep) で狙う（前の日に雨の帯へ坑道を伸ばす）。予報が見えなければ効かない
 * - chase: 今日の雨の帯の鉱石の点を ×(1+chase) で狙う（降り出してから寄る、045 の wet 読み）
 * - 戦略: bare（割れ目も雨も読まない）・cautious・standard・pusher・banker（prep 1）・prep（prep 3）・late（chase 2、prep 0）・P01・P02
 * - --jsonl: ランごとの結果を1行のJSONで出す（集計スクリプト用）
 *
 * 035新規（trodway）:
 * - 坑道の固め（踏み入ったマスが packSteps 回で固めた坑道になり、その上は揺れ×packRate、落盤で近くが崩れる）。
 *   ボットの計画（着くまでの揺れ・帰り道の揺れ）は固めた坑道を見て見積もる（帰り道は地上・足場からの逆向きダイクストラ）
 * - --tune key=value（--rule と同じ）。`--tune packSteps=0` が固めなしの対照（029 v0.3.0の規則）。`--preset 029` も同じ
 * - --delay N --delayMode reset|sum: reset=帰還条件が外れるたびに数え直す（029の数え方）／sum=1回の遠征で見送れる判断の合計N
 * - P02は帰るHP（hpRet、最大HPの割合）でも帰る。--sweepHp a,b,c で P02 の帰るHPを、--sweepP02 a,b,c で P02 の帰還閾値を掃引する
 * - RunResult に固めの指標（作った・崩れた・その上のtick・抑えた揺れ）と遠征の平均tickを足した
 *
 * 035 v0.2.0（v1レビュー重大#1・#2）:
 * - 走る（固めた坑道の上はdash付きで1tickに2マス）と固めの上限（揺れpackCap未満の間だけ効く）。ボットは計画の次の2マスが同じ向きの固めた坑道なら走り、
 *   地上へ上る巻き上げは走る。見積もりは固めた坑道の1歩を時間・揺れとも0.5、上限を越える所から先は固めなしの帰り道（capRet）
 * - --preset t2: v0.2.0の規則（割れ目帯の下限 riftBandFloor なし）。v0.3.0で `--tune deepHard=1.6`（深さ60以上の硬さ）・costMult の掃引も可
 * - --preset t1: v0.1.0の固め（4回・×0.2・上限なし・走れない）。RunResult に glides（走った回数）
 *
 * 029新規（riftseam）:
 * - 割れ目の鉱脈（揺れが注意線45を越えている間だけ開き、数秒で閉じる）を追う戦略と、対照群 line（割れ目を無視して
 *   自分の山で帰る）を並べる。割れ目を追う戦略は、割れ目に限って帰還閾値を riftSlack だけ越えて取りに行く
 * - --delay N: 反応遅延。帰還条件（揺れ）が成り立ってからN回の判断は気付かずに掘り続ける（028の型）
 * - --preset 025: 割れ目なし・楔を買わない（025と同じ規則とボット）。無回帰の確認と対照に使う
 * - --strategies a,b: 走らせる戦略を絞る（並列ジョブ用）。--horizon H: 稼ぎを比べる固定tick（既定1000。ほぼ全ランがクリア前）
 * - --sweep [--noWedge]: 固定閾値の掃引（standardの購入順）。投資（楔）の有無で最良の閾値が動くかを見る
 *
 * v0.2.0（029-v1レビュー対応）:
 * - 各戦略の帰還線を自分の山に揃えた（line・cautiousは80、standard・bankerは90、pusherは110）
 * - --preset v1: v0.1.0の規則（注意線45・売値は深さだけ・楔は寿命・満杯でも開く）
 * - --rule key=value: 規則の掃引（riftLine / riftValue=flat|height / riftSpan / wedge=life|max|chance|steep / riftNeedSpace）
 * - --ignoreRifts: ボットが割れ目を見ない（掃引で対照群lineの山を測る）
 *
 * v0.3.0（029-v2レビュー対応）:
 * - --preset v2: v0.2.0の規則（割れ目で揺れが抜けない・基本値×1・上限×3・強化は元の価格）。--preset 025 は強化の価格も025に戻す
 * - 地下で300判断のあいだ1つも掘れなければ地上へ帰る（ボットの計画の行き来で張り付くランの対策）
 *
 * 以下は025の説明:
 *
 * 025の核心は「揺れ（tremor）をどこまで粘るか」が連続的なリスクとリターンのカーブになっているか。
 * 017の崖（安全マージン0なら死亡0/20、−1で18/20）と同じ測り方をするため、戦略の差は主に
 * 「帰還を始める揺れの閾値 tRet（今の揺れ＋帰り道の見積もり揺れがこれを超えたら帰る）」に置く:
 * - cautious: tRet=40（落盤がほぼ起きない範囲だけで掘る）
 * - standard: tRet=70
 * - pusher:   tRet=110（揺れボーナス上限の先まで粘る）
 * - banker:   tRet=90。送り籠を優先購入し、積荷が満杯になったら帰らず籠で送って掘り続ける
 * --sweep で tRet を 20〜150 まで10刻みで掃引する（standardの購入順のまま閾値だけ動かす）
 *
 * v0.2.0: 全戦略が強化の最後に足場（scaffold）を買い、深さ placeAt に着いたら据える。
 * 「今の揺れ＋帰り道の見積もり揺れ」が閾値を超えたとき、足場の方が近ければ（見積もり揺れが小さければ）
 * 地上ではなく足場へ戻って休み、揺れが下がったら掘りに戻る。--noScaffold で足場を買わない対照群になる
 * --seeds は 1,2,3 と 1..40 の両方の書き方を受け付ける
 */
import { Game, WIDTH, DEPTH, CORE_TREMOR_MULT, digTicks, tremorRate, ORE_VALUE, isOre, caveInDamageAt, tremorBonus, UPGRADES, upgradeCost, setRules, RULES, RULES_V1, RULES_V2, RULES_029, RULES_T1, RULES_T2, RULES_046V1, RULES_046V2, RULES_046, RULES_048V1, RULES_048V2, DAYS, DAY_TICKS, bandOf } from '../src/core/game';
import { TILE, type Action, type Dir, type GameState, type UpgradeId } from '../src/core/types';

interface BotConfig {
  name: string;
  tRet: number;
  priority: UpgradeId[];
  useBasket: boolean;
  /** HPが「今の深さの落盤ダメージ×この倍率」以下なら帰る（0なら見ない） */
  hpGuard: number;
  /** 地上で掘りに行ける先が無い（閾値内に鉱石が無い）とき、閾値を5ずつ上げて粘るか。
   * 固定閾値のままだと強化を買い切った後に地上で待ち続ける（v1で確認）。人が実際に取る行動に合わせ、
   * 名前付き戦略は適応型にし、--sweepの掃引だけ固定閾値で測る */
  adaptive: boolean;
  /** 足場を据える深さ（買った順に、この深さ以上に着いたら据える） */
  placeAt: number[];
  /** 029: 割れ目を追うか（falseなら割れ目を見ない＝対照群） */
  rifts: boolean;
  /** 029: 割れ目に限って帰還閾値をこれだけ越えて取りに行く */
  riftSlack: number;
  /** 035: HPが最大HPのこの割合以下になったら帰る（0なら見ない） */
  hpRet: number;
  /** 046: 明日の雨の帯（予報）の鉱石の点の上乗せ（0なら予報を見ない） */
  prep?: number;
  /** 046: 今日の雨の帯の鉱石の点の上乗せ（降り出してから寄る） */
  chase?: number;
  /** 048: 確率つきの予報での張り方（無ければ BET の既定）。ev=期待値で張る／strong=見込みの強い方だけ／even=両方に均等 */
  bet?: BetMode;
}

/** 048: 確率つきの予報での樋の張り方（--bet ev|strong|even、既定 ev）。1日に張る数は BET_K（--betK、既定4） */
export type BetMode = 'ev' | 'strong' | 'even' | 'greedy';
export let BET: BetMode = 'ev';
export function setBet(m: BetMode): void {
  BET = m;
}
export let BET_K = 4;
export function setBetK(k: number): void {
  BET_K = k;
}
/** 048: 樋を据えない対照（--noTrough）。予報の帯へ寄る上乗せも切る。樋の直接の得＝同じ型の点 − この対照の点 */
export let NO_TROUGH = false;
export function setNoTrough(v: boolean): void {
  NO_TROUGH = v;
}
/** 048: ボットが1日に張る樋の数（ルールの上限と BET_K の小さい方。--preset 046 では 3） */
function botK(w: GameState['weather']): number {
  return Math.min(BET_K, w.troughMax);
}
/** 048 v0.2.0: その帯の k 本目（0始まり）の樋が当たった時の壁の数（core の troughWalls と同じ式。state から読む） */
function wallsAt(w: GameState['weather'], k: number): number {
  return Math.max(0, Math.floor(w.wetPerTunnel - k * w.troughDecay + 1e-9));
}
/** 048 v0.2.0: 壁が出る樋の数の上限（同じ帯にそれより多く据えても当たらない） */
function usefulSlots(w: GameState['weather']): number {
  let k = 0;
  while (k < 99 && wallsAt(w, k) > 0) k++;
  return k;
}
/** 048 v0.2.0: greedy（数も期待値で決める）の1日の上限 */
export let GREEDY_MAX = 8;
export function setGreedyMax(k: number): void {
  GREEDY_MAX = k;
}
/** 048: 確率つきの予報で、今日帯ごとに据えたい樋の数 [西, 東] */
export function betPlan(s: GameState, mode: BetMode): [number, number] {
  const w = s.weather;
  const o = w.oddsTomorrow;
  if (!o) return [0, 0];
  const K = botK(w);
  // 048 v0.2.0: 壁が出ない樋（同じ帯の上限より後）は据えない
  const cap = (n: number) => Math.min(n, usefulSlots(w));
  const y = Math.max(w.troughMinY, s.metrics.maxDepth * 0.8);
  const perWall = s.weather.troughCost > 0 ? 15 + 0.5 * y : 1;
  if (mode === 'even') return [cap(Math.ceil(K / 2)), cap(Math.ceil(K / 2))];
  if (mode === 'strong') {
    const fav = o[1] > o[0] ? 1 : o[0] > o[1] ? 0 : bandOf(s.player.x) === 1 ? 1 : 0;
    return fav === 1 ? [0, cap(K)] : [cap(K), 0];
  }
  if (mode === 'greedy') {
    // 048 v0.2.0: 1つずつ、次の1つの期待値（降る確率×見込み×その帯の次の樋の壁×壁1つの値）が一番大きい帯へ。値段を下回ったら止める
    const n: [number, number] = [0, 0];
    for (let i = 0; i < Math.min(GREEDY_MAX, w.troughMax); i++) {
      // 048 v0.3.0: 帯ごとの値段（もう片方に樋があれば2帯目の値段）を引いた得で比べる
      const cost = [0, 1].map((b) => (w.troughSplitCost > 0 && n[1 - b] + s.weather.troughsTodayBand[1 - b] > 0 ? w.troughSplitCost : w.troughCost));
      const ev = [0, 1].map((b) => w.rainChance * o[b] * wallsAt(w, n[b]) * perWall - cost[b]);
      const b = ev[1] > ev[0] ? 1 : 0;
      if (ev[b] <= 0) break;
      n[b]++;
    }
    return n;
  }
  // ev: 帯ごとに「降る確率 × 樋1つの濡れた鉱脈の見込み」が樋の値段を超える時だけ、見込みに比例した数（四捨五入）を張る
  const per = 3 * perWall;
  return [0, 1].map((b) => (w.rainChance * o[b] * per > w.troughCost ? cap(Math.round(K * o[b])) : 0)) as [number, number];
}

/** 046 v0.2.0: 予報が見えない時の樋の張り方（--hiddenBet split|none|double）。split=西と東に半分ずつ（v1）／none=張らない／double=片方に全部 */
export let HIDDEN_BET: 'split' | 'none' | 'double' = 'split';
export function setHiddenBet(m: 'split' | 'none' | 'double'): void {
  HIDDEN_BET = m;
}

/** 046 v0.3.0: 雨の帯で送り籠を下ろす時の読み（--rainSend aware|naive）。aware=泥の中なら、歩く揺れが雨の籠の揺れより小さい時は
 * 晴れの床（真ん中の縦坑・樋のまわり・反対側）まで出てから下ろす／naive=その場で下ろす（v0.2.0） */
export let RAIN_SEND: 'aware' | 'naive' = 'aware';
export function setRainSend(m: 'aware' | 'naive'): void {
  RAIN_SEND = m;
}
/** 046 v0.3.0: 晴れの床まで出る歩数の上限 */
const RAIN_SEND_MAX_STEPS = 8;

/** 046: (x,y)が今日の泥（雨の帯で、当たった樋のまわりでない）か */
function wetRainAt(s: GameState, x: number, y: number): boolean {
  const w = s.weather;
  return w.rainToday !== null && y >= 1 && bandOf(x) === w.rainToday && !(w.troughDry > 0 && w.dry.some((d) => Math.abs(d.x - x) + Math.abs(d.y - y) <= w.troughDry));
}

/** 029: 反応遅延（--delay N）。帰還条件が成り立ってからN回の判断は気付かずに掘り続ける */
export let RETURN_DELAY = 0;
export function setReturnDelay(n: number): void {
  RETURN_DELAY = n;
}
/** 035: 反応遅延の数え方。reset=帰還条件が外れるたびに数え直す／sum=1回の遠征で見送れる判断の合計 */
export let DELAY_MODE: 'reset' | 'sum' = 'reset';
export function setDelayMode(m: 'reset' | 'sum'): void {
  DELAY_MODE = m;
}

// 029: 割れ目を追う戦略は支保の後に楔を買う（--preset 025では楔を外す）
const BASE_PRIORITY: UpgradeId[] = ['drill', 'capacity', 'hp', 'brace', 'wedge', 'winch', 'basket', 'scaffold'];
const BANKER_PRIORITY: UpgradeId[] = ['basket', 'drill', 'capacity', 'hp', 'brace', 'wedge', 'winch', 'scaffold'];
const LINE_PRIORITY: UpgradeId[] = ['drill', 'capacity', 'hp', 'brace', 'winch', 'basket', 'scaffold'];
const PLACE_AT = [40, 75, 100];
const SLACK = 20;

export const STRATEGIES_035: BotConfig[] = [
  // v0.2.0（v1中#4）: 各戦略の帰還線を自分の山に揃える。掃引の山は「割れ目を見ないボット」で80（025と同じ）、「割れ目を追うボット」で90
  // 対照群: 割れ目を無視し、自分の山（帰着線の揺れ80）で帰る
  { name: 'line', tRet: 80, priority: LINE_PRIORITY, useBasket: false, hpGuard: 1, adaptive: true, placeAt: PLACE_AT, rifts: false, riftSlack: 0, hpRet: 0 },
  // 慎重: lineと同じ線（80）で帰るが、線の内側で拾える割れ目だけ拾う（越えるのは+5まで）
  { name: 'cautious', tRet: 80, priority: BASE_PRIORITY, useBasket: false, hpGuard: 1, adaptive: true, placeAt: PLACE_AT, rifts: true, riftSlack: 5, hpRet: 0 },
  // 標準: 割れ目を追うボットの山（90）で帰り、割れ目は+20まで追う
  { name: 'standard', tRet: 90, priority: BASE_PRIORITY, useBasket: false, hpGuard: 1, adaptive: true, placeAt: PLACE_AT, rifts: true, riftSlack: SLACK, hpRet: 0 },
  // 越えすぎ: 山の向こうの代表（v1と同じ110）
  { name: 'pusher', tRet: 110, priority: BASE_PRIORITY, useBasket: false, hpGuard: 0, adaptive: true, placeAt: PLACE_AT, rifts: true, riftSlack: SLACK, hpRet: 0 },
  { name: 'banker', tRet: 90, priority: BANKER_PRIORITY, useBasket: true, hpGuard: 1, adaptive: true, placeAt: PLACE_AT, rifts: true, riftSlack: SLACK, hpRet: 0 },
];

const by035 = (n: string) => STRATEGIES_035.find((c) => c.name === n)!;
/** 046: 戦略。bare は 035 の line（割れ目も雨も読まない）。予報を見る型は prep、降り出してから寄る型は chase */
export const STRATEGIES: BotConfig[] = [
  { ...by035('line'), name: 'bare', prep: 0, chase: 0 },
  { ...by035('cautious'), prep: 1 },
  { ...by035('standard'), prep: 1 },
  { ...by035('pusher'), prep: 1 },
  { ...by035('banker'), prep: 1 },
  // 048 v0.2.0: prep は数も期待値で決める（greedy）。standard は見込みに比例（ev）
  { ...by035('standard'), name: 'prep', prep: 3, bet: 'greedy' },
  { ...by035('standard'), name: 'late', prep: 0, chase: 2 },
  // 048: 張り方の型（standard と同じ掘り方で、確率つきの予報での張り方だけ固定）。standard 自身は既定の ev
  { ...by035('standard'), name: 'strong', prep: 1, bet: 'strong' },
  { ...by035('standard'), name: 'even', prep: 1, bet: 'even' },
];

/** ペルソナの方針（レビューのP01/P02実プレイ。ブラウザではこのBotをバンドルして__AIP__越しに動かす）。
 * 046: P01 は予報で坑道を伸ばし（prep 1.5）降り出しにも寄る（chase 0.5）、P02 は予報を少しだけ見る（prep 0.5） */
export const PERSONAS: BotConfig[] = [
  // P01（野望型）: 効率型。ドリル→巻き上げ機→背負子→楔→支保→防護服→送り籠→足場。ボーナス上限の手前（85）まで粘り、割れ目は+25まで追う
  { name: 'P01', tRet: 85, priority: ['drill', 'winch', 'capacity', 'wedge', 'brace', 'hp', 'basket', 'scaffold'], useBasket: true, hpGuard: 1, adaptive: true, placeAt: [60, 95, 105], rifts: true, riftSlack: 25, hpRet: 0, prep: 1.5, chase: 0.5 },
  // P02（あき型）: 安全型。防護服→支保→ドリル→背負子→楔→巻き上げ機→足場（送り籠は買わない）。閾値55、割れ目は+15まで。
  // 035: HPが6割を切ったら帰る（落盤1回で引く＝HPで早めに引く型）
  { name: 'P02', tRet: 55, priority: ['hp', 'brace', 'drill', 'capacity', 'wedge', 'winch', 'scaffold'], useBasket: false, hpGuard: 1.5, adaptive: true, placeAt: [40, 75, 100], rifts: true, riftSlack: 15, hpRet: 0.6, prep: 0.5 },
];

function tileAt(s: GameState, x: number, y: number): number {
  if (x < 0 || x >= s.map.width || y < 0 || y >= s.map.depth) return -1;
  return s.map.tiles[y * s.map.width + x];
}

/** まっすぐな縦穴を深さtoまで戻る場合の見積もり揺れ（計画用の近似。toに着いたtickの分は数えない） */
function approxReturnTremor(y: number, braceLv: number, winchLv: number, to = 0): number {
  let sum = 0;
  for (let k = y - (1 + winchLv); k > to; k -= 1 + winchLv) sum += tremorRate(k, braceLv);
  return sum;
}

class MinHeap {
  private a: number[] = [];
  private p: number[] = [];
  push(item: number, pri: number) {
    this.a.push(item);
    this.p.push(pri);
    let i = this.a.length - 1;
    while (i > 0) {
      const par = (i - 1) >> 1;
      if (this.p[par] <= this.p[i]) break;
      [this.a[par], this.a[i]] = [this.a[i], this.a[par]];
      [this.p[par], this.p[i]] = [this.p[i], this.p[par]];
      i = par;
    }
  }
  pop(): [number, number] | null {
    if (this.a.length === 0) return null;
    const top: [number, number] = [this.a[0], this.p[0]];
    const la = this.a.pop()!;
    const lp = this.p.pop()!;
    if (this.a.length > 0) {
      this.a[0] = la;
      this.p[0] = lp;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < this.a.length && this.p[l] < this.p[m]) m = l;
        if (r < this.a.length && this.p[r] < this.p[m]) m = r;
        if (m === i) break;
        [this.a[m], this.a[i]] = [this.a[i], this.a[m]];
        [this.p[m], this.p[i]] = [this.p[i], this.p[m]];
        i = m;
      }
    }
    return top;
  }
}

export class Bot {
  private plan: { x: number; y: number }[] = [];
  private lastCaveInTick = -1;
  /** 実際に使う帰還閾値（adaptiveなら停滞のたびに上がる） */
  tRet: number;
  /** 閾値を上げた回数（条件が実際に行動を変えたかの確認用） */
  raises = 0;
  /** 地上で行き先が無く待った連続tick数（地上では何も変化しないので、続けば永久の停滞） */
  surfaceWaits = 0;
  /** 収穫ゼロで帰ってきた潜行の連続回数（固定閾値のボットが閾値内の行き先を失った＝停滞） */
  zeroTrips = 0;
  constructor(private cfg: BotConfig) {
    this.tRet = cfg.tRet;
  }

  private braceLv(s: GameState): number {
    return s.shop.find((i) => i.id === 'brace')!.level;
  }

  /** プレイヤー位置からのダイクストラ（コスト=tick数）で、価値/コストが最大の鉱石への経路を作る */
  private makePlan(s: GameState, extra = 0, noCore = false): { x: number; y: number }[] {
    const p = s.player;
    const riftAt = new Map<number, { closesAt: number; value: number }>();
    for (const r of s.map.rifts) riftAt.set(r.y * WIDTH + r.x, r);
    const n = WIDTH * DEPTH;
    const dist = new Float64Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const start = p.y * WIDTH + p.x;
    dist[start] = 0;
    // 経路に沿ってたまる揺れの見積もり（掘る区間は×1.5）。足場を通るなら、そこで休んで0に戻す前提
    const tr = new Float64Array(n).fill(0);
    tr[start] = p.tremor;
    const isSc = new Uint8Array(n);
    for (const sc of s.map.scaffolds) isSc[sc.y * WIDTH + sc.x] = 1;
    const heap = new MinHeap();
    heap.push(start, 0);
    const brace = this.braceLv(s);
    const winch = s.shop.find((i) => i.id === 'winch')!.level;
    // 035: 固めた坑道の上は揺れ×packRate。帰り道の揺れは床だけを通る逆向きダイクストラ（地上と足場が出口）
    const pk = p.packSteps;
    const pm = new Float64Array(n).fill(1);
    if (pk > 0) for (let i = WIDTH; i < n; i++) if (s.map.trod[i] >= pk) pm[i] = p.packRate;
    // v0.2.0: 固めた一本道（滑れるマス）は時間も揺れも半分で見積もる
    const gl = this.glideField(s);
    const retFloor = this.returnField(s, pm, brace, winch, gl);
    const retAt = new Float64Array(n).fill(Infinity);
    retAt[start] = retFloor[start];
    // v0.2.0: 固めが揺れpackCapまでしか効かないなら、固めなしの帰り道も並べて混ぜる
    const cap = p.packCap;
    const raw = cap > 0 && pk > 0 ? this.returnField(s, new Float64Array(n).fill(1), brace, winch, new Float64Array(n).fill(1)) : retFloor;
    const rawAt = cap > 0 && pk > 0 ? new Float64Array(n).fill(Infinity) : retAt;
    rawAt[start] = raw[start];
    const capRet = (t0: number, i: number, cy: number): number => {
      const rp = this.retOf(retAt[i], cy, brace, winch, s);
      if (raw === retFloor) return rp;
      const rr = this.retOf(rawAt[i], cy, brace, winch, s);
      if (t0 >= cap) return rr;
      if (t0 + rp <= cap || rp <= 0) return rp;
      // 線まで固めの見積もりで歩き、残りの道のりを固めなしの揺れで見積もる
      const f = (cap - t0) / rp;
      return cap - t0 + rr * (1 - f);
    };
    const on = (i: number, t: number) => pm[i] < 1 && !(cap > 0 && t >= cap);
    const full = p.cargoUnits >= p.maxCapacity;
    // 046: 今日の雨の帯（泥）・濡れた鉱脈の値・予報（prep）と降り出し（chase）の上乗せ
    const w = s.weather;
    const wetRain = (x: number, y: number) =>
      w.rainToday !== null && y >= 1 && bandOf(x) === w.rainToday && !(w.troughDry > 0 && w.dry.some((d) => Math.abs(d.x - x) + Math.abs(d.y - y) <= w.troughDry));
    const wetVal = new Map<number, number>();
    for (const e of s.map.wets) wetVal.set(e.y * WIDTH + e.x, e.value);
    // 046: 予報の帯に樋を据えきっていない間だけ、その帯の鉱石に寄る（夕方の残り200tick）
    const prepOn = !NO_TROUGH && (w.wetFrom !== 'trough' || (w.troughsToday < botK(w) && w.dayTicksLeft < 200 && p.money >= w.troughCost));
    // 048: 確率つきの予報では、張り方の計画でまだ足りない帯へ寄る
    const plan = w.oddsTomorrow ? betPlan(s, this.cfg.bet ?? BET) : null;
    const oddsOn = !NO_TROUGH && w.dayTicksLeft < 200 && p.money >= w.troughCost;
    const bias = (x: number): number => {
      const b = bandOf(x);
      let k = 1;
      if (b >= 0 && w.rainTomorrow === b && (this.cfg.prep ?? 0) > 0 && prepOn) k *= 1 + this.cfg.prep!;
      if (b >= 0 && plan && (this.cfg.prep ?? 0) > 0 && oddsOn && w.troughsTodayBand[b] < plan[b]) k *= 1 + this.cfg.prep!;
      if (b >= 0 && w.rainToday === b && (this.cfg.chase ?? 0) > 0) k *= 1 + this.cfg.chase!;
      return k;
    };
    let best = -1;
    let bestScore = 0;
    for (;;) {
      const top = heap.pop();
      if (!top) break;
      const [cur, d] = top;
      if (d > dist[cur]) continue;
      const cx = cur % WIDTH;
      const cy = Math.floor(cur / WIDTH);
      const t = s.map.tiles[cur];
      // 029: 割れ目は閉じる前に着ける時だけ狙う。閾値は riftSlack だけ緩める
      const rift = t === TILE.RIFT && this.cfg.rifts ? riftAt.get(cur) : undefined;
      if (rift && cur !== start && !full && d + 1 < rift.closesAt - s.tick) {
        const projT = tr[cur];
        let ret = capRet(projT, cur, cy);
        if (p.hasCore) ret *= CORE_TREMOR_MULT;
        if (projT + ret < this.tRet + this.cfg.riftSlack + extra) {
          const score = rift.value / (d + 4);
          if (score > bestScore) {
            bestScore = score;
            best = cur;
          }
        }
      }
      if (cur !== start && isOre(t) && (!full || t === TILE.CORE) && !(noCore && t === TILE.CORE)) {
        // 着くまでにたまる揺れ（掘削中は1.5倍で近似）＋そこから帰る揺れが閾値内か
        const projT = tr[cur];
        // 帰り道は地上か、鉱石より浅い足場（そこで休めば揺れが下がる）の近い方
        let ret = capRet(projT, cur, cy);
        // v0.3.0: 核石を抱えた帰り道は揺れがCORE_TREMOR_MULT倍でたまる
        if (t === TILE.CORE) ret *= CORE_TREMOR_MULT;
        if (projT + ret < this.tRet + extra) {
          const value = t === TILE.WET ? wetVal.get(cur) ?? 0 : ORE_VALUE[t] * (1 + tremorBonus(projT));
          const score = (value * (t === TILE.CORE ? 1 : bias(cx))) / (d + 4);
          if (score > bestScore) {
            bestScore = score;
            best = cur;
          }
        }
      }
      const ns = [
        [cx, cy - 1],
        [cx - 1, cy],
        [cx + 1, cy],
        [cx, cy + 1],
      ];
      for (const [nx, ny] of ns) {
        if (nx < 0 || nx >= WIDTH || ny < 0 || ny >= DEPTH) continue;
        const ni = ny * WIDTH + nx;
        const nt = s.map.tiles[ni];
        const rainy = wetRain(nx, ny);
        const c =
          nt === TILE.FLOOR
            ? rainy
              ? RULES.rainWalk
              : on(ni, tr[cur]) ? gl[ni] : 1
            : rainy
              ? Math.ceil(digTicks(nt, ny, p.drillPower) * RULES.rainDig)
              : digTicks(nt, ny, p.drillPower);
        const nd = d + c;
        if (nd < dist[ni]) {
          dist[ni] = nd;
          // v0.2.0: 固めた坑道から掘る間は×packDig、揺れがpackCap以上なら固めは効かない
          tr[ni] = isSc[ni]
            ? 0
            : tr[cur] +
              tremorRate(ny, brace) *
                (nt === TILE.FLOOR ? (rainy ? c : on(ni, tr[cur]) ? pm[ni] * gl[ni] : 1) : c * 1.5 * (on(cur, tr[cur]) ? p.packDig : 1));
          // 帰り道: 床なら床の場、掘って進んだマスは来た道（cur）へ1歩戻ってからcurの帰り道
          retAt[ni] = nt === TILE.FLOOR ? retFloor[ni] : retAt[cur] + tremorRate(cy, brace) * pm[cur];
          if (rawAt !== retAt) rawAt[ni] = nt === TILE.FLOOR ? raw[ni] : rawAt[cur] + tremorRate(cy, brace);
          prev[ni] = cur;
          heap.push(ni, nd);
        }
      }
    }
    if (best < 0) return [];
    this.lastPlanTremor = tr[best];
    const path: { x: number; y: number }[] = [];
    for (let c = best; c !== start; c = prev[c]) path.push({ x: c % WIDTH, y: Math.floor(c / WIDTH) });
    return path.reverse();
  }

  /** 035: 床だけを通って地上（または足場）へ帰るときにたまる揺れを、全ての床マスについて求める（逆向きダイクストラ）。
   * 揺れはtickの終わりのマスで加算される。上への1歩は巻き上げで(1+Lv)マスまとめて上れる前提で1/(1+Lv)に割る */
  private returnField(s: GameState, pm: Float64Array, brace: number, winch: number, gl: Float64Array): Float64Array {
    const n = WIDTH * DEPTH;
    const d = new Float64Array(n).fill(Infinity);
    const heap = new MinHeap();
    for (let x = 0; x < WIDTH; x++) {
      d[x] = 0;
      heap.push(x, 0);
    }
    for (const sc of s.map.scaffolds) {
      const i = sc.y * WIDTH + sc.x;
      d[i] = 0;
      heap.push(i, 0);
    }
    for (;;) {
      const top = heap.pop();
      if (!top) break;
      const [u, du] = top;
      if (du > d[u]) continue;
      const ux = u % WIDTH;
      const uy = Math.floor(u / WIDTH);
      // u に着く1歩の揺れ（地上なら0）
      const at = uy === 0 ? 0 : tremorRate(uy, brace) * pm[u] * gl[u];
      for (const [vx, vy] of [
        [ux, uy + 1],
        [ux - 1, uy],
        [ux + 1, uy],
        [ux, uy - 1],
      ]) {
        if (vx < 0 || vx >= WIDTH || vy < 1 || vy >= DEPTH) continue;
        const v = vy * WIDTH + vx;
        if (s.map.tiles[v] !== TILE.FLOOR) continue;
        const cost = vy === uy + 1 ? at / (1 + winch) : at;
        if (du + cost < d[v]) {
          d[v] = du + cost;
          heap.push(v, d[v]);
        }
      }
    }
    return d;
  }

  /** 035 v0.2.0: マスごとの「踏み入る1歩の重さ」。走れるなら固めた坑道（足場以外）は0.5、他は1 */
  private glideField(s: GameState): Float64Array {
    const n = WIDTH * DEPTH;
    const g = new Float64Array(n).fill(1);
    const p = s.player;
    if (!p.packGlide || p.packSteps <= 0) return g;
    const sc = new Set(s.map.scaffolds.map((c) => c.y * WIDTH + c.x));
    for (let i = WIDTH; i < n; i++) if (s.map.tiles[i] === TILE.FLOOR && s.map.trod[i] >= p.packSteps && !sc.has(i)) g[i] = 0.5;
    return g;
  }

  /** 帰り道の揺れ（場が届かないマスはまっすぐな縦穴の近似） */
  private retOf(v: number, cy: number, brace: number, winch: number, s: GameState): number {
    if (Number.isFinite(v)) return v;
    let ret = approxReturnTremor(cy, brace, winch);
    for (const sc of s.map.scaffolds) if (sc.y <= cy) ret = Math.min(ret, approxReturnTremor(cy, brace, winch, sc.y));
    return ret;
  }

  /** 046 v0.3.0: 送り籠を下ろす。泥の中で、晴れの床まで歩く揺れが雨の籠の揺れより小さければ先にそこへ出る */
  sendsDeferred = 0;
  private sendAction(s: GameState): Action {
    const p = s.player;
    if (RAIN_SEND === 'aware' && p.sendRainTremor > 0) {
      const r = new GameView(s).routeTo((x, y) => y >= 1 && !wetRainAt(s, x, y), RAIN_SEND_MAX_STEPS);
      if (r) {
        const walk = r.steps * Math.max(1, RULES.rainWalk) * tremorRate(p.y, this.braceLv(s));
        if (walk < p.sendRainTremor) {
          this.sendsDeferred++;
          this.plan = [];
          return this.stepToward(s, r.first);
        }
      }
    }
    return { type: 'send' };
  }

  private stepToward(s: GameState, target: { x: number; y: number }): Action {
    const p = s.player;
    const dir: Dir = target.x > p.x ? 'right' : target.x < p.x ? 'left' : target.y > p.y ? 'down' : 'up';
    return { type: 'move', dir };
  }

  /** 一番近い足場へ向かう。着いていれば休む */
  private scaffoldAction(s: GameState): Action {
    this.plan = [];
    const p = s.player;
    if (p.onScaffold) {
      // 休みきっても帰り道の揺れが閾値を超える（足場が深すぎる）なら、地上へ帰るしかない
      if (p.tremor <= 1) return this.returnAction(s);
      return this.startRest(s);
    }
    const step = new GameView(s).firstStepTo((x, y) => s.map.scaffolds.some((sc) => sc.x === x && sc.y === y));
    if (step && step.y < p.y) return { type: 'hoist' };
    if (step) return this.stepToward(s, step);
    return this.returnAction(s);
  }

  /** 足場で休み始める。前回休んでから1つも掘れずにまた戻ってきた＝計画した鉱石に閾値内で届かないなら、
   * 粘りを上げる（adaptive）か地上へ帰る（固定閾値） */
  private startRest(s: GameState): Action {
    if (s.metrics.oreMined === this.oreAtLastRest) {
      if (this.cfg.adaptive && this.tRet < 150) {
        this.tRet += 5;
        this.raises++;
      } else {
        this.oreAtLastRest = -1;
        return this.returnAction(s);
      }
    }
    this.oreAtLastRest = s.metrics.oreMined;
    this.restCount++;
    this.restTarget = 5;
    return { type: 'wait' };
  }

  private returnAction(s: GameState): Action {
    this.plan = [];
    const step = s.player.y > 0 ? new GameView(s).firstStepTo((_x, y) => y === 0) : null;
    // v0.2.0: 地上へ上る巻き上げは、固めた縦坑なら走る
    if (step && step.y < s.player.y) return s.player.packGlide ? { type: 'hoist', dash: true } : { type: 'hoist' };
    if (step) return this.stepToward(s, step);
    return { type: 'move', dir: 'up' };
  }

  /** 計画の先頭から真上へ続く歩数が巻き上げ1回分以上あるなら巻き上げを使う */
  private planStep(s: GameState): Action {
    const p = s.player;
    const winch = s.shop.find((i) => i.id === 'winch')!.level;
    if (winch > 0) {
      let n = 0;
      let cy = p.y;
      while (n < this.plan.length && this.plan[n].x === p.x && this.plan[n].y === cy - 1 && s.map.tiles[this.plan[n].y * WIDTH + p.x] === TILE.FLOOR) {
        n++;
        cy--;
      }
      if (n >= 1 + winch) {
        // v0.2.0: 計画の真上が固めた縦坑で2×(1+Lv)マス続くなら走って上る（走りきっても計画を通り過ぎない時だけ）
        if (p.packGlide && n >= 2 * (1 + winch) && this.plan.slice(0, 2 * (1 + winch)).every((c) => this.packedFloor(s, c.x, c.y)))
          return { type: 'hoist', dash: true };
        return { type: 'hoist' };
      }
    }
    const a = this.stepToward(s, this.plan[0]);
    // v0.2.0: 計画の次の2マスが同じ向きの固めた坑道なら走る
    if (p.packGlide && a.type === 'move' && this.plan.length >= 2) {
      const [c0, c1] = this.plan;
      if (c1.x - c0.x === c0.x - p.x && c1.y - c0.y === c0.y - p.y && this.packedFloor(s, c0.x, c0.y) && this.packedFloor(s, c1.x, c1.y))
        return { ...a, dash: true };
    }
    return a;
  }

  /** 046: 樋を据える判断。prep>0 の型だけ。坑道の先（まわりに壁が2つ以上）で、今までの最深の6割より深い所 */
  private troughAction(s: GameState): Action | null {
    const w = s.weather;
    const p = s.player;
    if (NO_TROUGH || (this.cfg.prep ?? 0) <= 0 || w.wetFrom !== 'trough' || w.mode <= 0) return null;
    // 048 v0.2.0: 確率つきの予報では1日の数は張り方の計画で決める（greedy は BET_K を超えうる）
    if ((!w.oddsTomorrow && w.troughsToday >= botK(w)) || p.money < w.troughCost || p.y < w.troughMinY || p.hasCore) return null;
    if (p.y < s.metrics.maxDepth * 0.6) return null;
    const b = bandOf(p.x);
    if (b < 0 || w.day + 1 >= w.days) return null;
    // 048 v0.3.0: 2帯目の値段（troughCostNext）も state から読む（払えずに止まらないように）
    if (p.money < (w.troughCostNext?.[b] ?? w.troughCost)) return null;
    if (s.map.troughs.some((t) => t.x === p.x && t.y === p.y)) return null;
    let walls = 0;
    for (const [nx, ny] of [[p.x, p.y + 1], [p.x - 1, p.y], [p.x + 1, p.y], [p.x, p.y - 1]]) {
      const t = tileAt(s, nx, ny);
      if (t >= 0 && t !== TILE.FLOOR && t !== TILE.CORE && t !== TILE.RIFT && t !== TILE.WET) walls++;
    }
    if (walls < 2) return null;
    // 048 v0.2.0: その帯の次の樋が壁を出さない（水を分け合いきった）なら据えない（据えられず止まらないように）
    if (w.troughWallsNext[b] <= 0) return null;
    if (w.oddsTomorrow) {
      // 048: 確率つきの予報。張り方の計画の数まで
      if (w.troughsTodayBand[b] >= betPlan(s, this.cfg.bet ?? BET)[b]) return null;
    } else if (!w.forecastHidden) {
      if (w.rainTomorrow !== b) return null;
    } else if (HIDDEN_BET === 'none') {
      // 046 v0.2.0: 見えない時は張らない
      return null;
    } else if (HIDDEN_BET === 'double') {
      // 046 v0.2.0: 見えない時は片方（最初に据えた帯）に上限まで賭ける
      if (s.map.troughs.some((t) => t.day === w.day && bandOf(t.x) !== b)) return null;
    } else {
      // 見えない: 帯ごとに上限の半分まで（両方に張る）
      const mine = s.map.troughs.filter((t) => t.day === w.day && bandOf(t.x) === b).length;
      if (mine >= Math.ceil(botK(w) / 2)) return null;
    }
    return { type: 'trough' };
  }

  /** 035 v0.2.0: 固めた坑道の床（足場以外）か */
  private packedFloor(s: GameState, x: number, y: number): boolean {
    const i = y * WIDTH + x;
    const p = s.player;
    return y > 0 && p.packSteps > 0 && s.map.tiles[i] === TILE.FLOOR && s.map.trod[i] >= p.packSteps && !s.map.scaffolds.some((c) => c.x === x && c.y === y);
  }

  private oreAtDepart = 0;
  private wasHome = true;
  /** 足場で休んでいるなら、揺れをいくつまで下げるか（休んでいなければnull） */
  private restTarget: number | null = null;
  private oreAtLastRest = -1;
  /** 直近の計画で、目標の鉱石に着いたときの揺れの見積もり（デバッグ用） */
  lastPlanTremor = 0;
  /** 足場で休み始めた回数 */
  restCount = 0;

  /** 029: 帰還条件が連続で成り立っている判断回数（反応遅延用） */
  private returnSeen = 0;
  /** 029: 最後に見た割れ目の開いた数（新しい割れ目が開いたら計画を立て直す） */
  private riftsSeen = 0;
  /** 029: 反応遅延で帰還を見送った判断回数 */
  delayedTicks = 0;
  /** v0.3.0: 地下で掘れていない判断の連続回数（計画の行き来の検出） */
  private stuckTicks = 0;
  private oreAtStuck = -1;
  /** 029: 反応遅延で帰還条件に気付いていない判断中か */
  private unaware = false;
  /** 046: 最後に見た日 */
  private daySeen = 0;

  decide(s: GameState): Action {
    const a = this.decideInner(s);
    if (a.type !== 'wait') this.surfaceWaits = 0;
    return a;
  }

  private decideInner(s: GameState): Action {
    const p = s.player;
    const home = s.phase === 'shop';
    if (home && !this.wasHome) {
      // 収穫ゼロで帰ってきた潜行は停滞とみなし、adaptiveなら閾値を上げる
      // 買える物が尽きた（お金の使い道が無い）ときも、核石を狙って粘りを上げる（人が実際に取る行動）
      const maxed = this.cfg.priority.every((id) => (!this.cfg.useBasket && id === 'basket') || s.shop.find((i) => i.id === id)!.nextCost === null);
      this.zeroTrips = s.metrics.oreMined === this.oreAtDepart ? this.zeroTrips + 1 : 0;
      if ((s.metrics.oreMined === this.oreAtDepart || maxed) && this.cfg.adaptive && this.tRet < 150) {
        this.tRet += 5;
        this.raises++;
      }
    }
    if (!home && this.wasHome) {
      this.oreAtDepart = s.metrics.oreMined;
      // 035: sumは1回の遠征ごとに数え直す
      this.returnSeen = 0;
    }
    this.wasHome = home;
    if (s.lastCaveIn && s.lastCaveIn.tick !== this.lastCaveInTick) {
      this.lastCaveInTick = s.lastCaveIn.tick;
      this.plan = [];
    }
    // 029: 新しい割れ目が開いたら計画を立て直す（割れ目を追う戦略のみ）
    if (this.cfg.rifts && s.metrics.riftsOpened !== this.riftsSeen) {
      this.riftsSeen = s.metrics.riftsOpened;
      this.plan = s.phase === 'mine' && !p.hasCore ? this.makePlan(s) : [];
    }
    // 046: 日が変わった（雨が降り出した・濡れた鉱脈が出た・乾いた）ら計画を立て直す
    if (s.weather.day !== this.daySeen) {
      this.daySeen = s.weather.day;
      this.plan = s.phase === 'mine' && !p.hasCore ? this.makePlan(s) : [];
    }
    this.unaware = false;
    // v0.3.0: 地下で300判断のあいだ1つも掘れていなければ地上へ帰る（足場の前後で計画が行き来して
    // 3万tick地下に張り付くランがv2・v0.3.0とも80シード中1つあった。ボットの計画の不整合で、ゲームの規則の問題ではない）
    if (s.phase === 'mine' && s.metrics.oreMined === this.oreAtStuck) this.stuckTicks++;
    else {
      this.stuckTicks = 0;
      this.oreAtStuck = s.metrics.oreMined;
    }
    if (s.phase === 'mine' && this.stuckTicks > 300 && this.restTarget === null) return this.returnAction(s);
    if (s.phase === 'shop') {
      this.plan.length = 0;
      // 優先度リストのうち買えるものを最も安い順に買う（偏りすぎないように）
      const affordable = this.cfg.priority
        .map((id) => s.shop.find((i) => i.id === id)!)
        .filter((i) => i.nextCost !== null && p.money >= i.nextCost && (this.cfg.useBasket || i.id !== 'basket'));
      if (affordable.length > 0) {
        const pick = affordable.reduce((a, b) => (b.nextCost! < a.nextCost! * 0.8 ? b : a));
        return { type: 'buy', item: pick.id };
      }
    } else {
      const full = p.cargoUnits >= p.maxCapacity;
      const est = p.estReturnTremor ?? 0;
      // 足場で休んでいる: 帰り道の揺れ込みで閾値の半分を切るまで（または揺れがほぼ0まで）待つ
      if (this.restTarget !== null) {
        if (p.onScaffold && p.tremor > this.restTarget) return { type: 'wait' };
        this.restTarget = null;
      }
      // 足場を持っていて、据える深さに着いたら据える
      const placed = s.map.scaffolds.length;
      if (p.scaffoldsHeld > 0 && placed < this.cfg.placeAt.length && p.y >= this.cfg.placeAt[placed] && !p.onScaffold) {
        return { type: 'place' };
      }
      // 046: 樋を据える（予報が見えれば明日の雨の帯だけ、見えなければ西と東に1つずつ）
      const tro = this.troughAction(s);
      if (tro) return tro;
      // 掘りに行く途中で足場を通るなら、揺れを下げてから先へ進む（計画は足場で0に戻る前提で立てている）
      if (p.onScaffold && !full && !p.hasCore && p.tremor > 5) return this.startRest(s);
      if (full && this.cfg.useBasket && p.basketsLeft > 0) return this.sendAction(s);
      const hpLow = (this.cfg.hpGuard > 0 && p.hp <= caveInDamageAt(p.y) * this.cfg.hpGuard) || (this.cfg.hpRet > 0 && p.hp <= p.maxHp * this.cfg.hpRet);
      // 安全な場所（地上か足場の近い方）へ着くまでの揺れで閾値を判定する
      const level = p.tremor + Math.min(est, p.estScaffoldTremor ?? Infinity);
      let danger = level >= this.tRet;
      // 029: 割れ目へ向かっている途中は、閾値＋riftSlackまでは帰らない（計画の終点が割れ目のとき）
      const goal = this.plan.length > 0 ? this.plan[this.plan.length - 1] : null;
      const chasing = this.cfg.rifts && goal !== null && s.map.tiles[goal.y * WIDTH + goal.x] === TILE.RIFT;
      if (danger && chasing && level < this.tRet + this.cfg.riftSlack) danger = false;
      // 029: 反応遅延。帰還条件が成り立ってもRETURN_DELAY回の判断は気付かない（HP・満杯は遅らせない）
      this.returnSeen = danger ? this.returnSeen + 1 : DELAY_MODE === 'sum' ? this.returnSeen : 0;
      if (danger && this.returnSeen <= RETURN_DELAY) {
        danger = false;
        this.delayedTicks++;
        this.unaware = true;
      }
      if (danger && !hpLow && p.estScaffoldTremor !== null && p.estScaffoldTremor < est - 1) {
        return this.scaffoldAction(s);
      }
      if (p.hasCore || full || danger || hpLow) {
        // 帰る直前、籠が余っていて揺れが高いなら、落盤で落とす前に送っておく（bankerのみ）
        if (this.cfg.useBasket && p.basketsLeft > 0 && p.cargoValue > 0 && !p.hasCore && p.estReturnTicks! > 15 && p.caveInChance100 > 0.3) {
          return this.sendAction(s);
        }
        return this.returnAction(s);
      }
    }
    // 計画の先頭が今いる場所なら捨てる（移動完了）
    // 計画上の今いる場所までを捨てる（巻き上げ機で複数マス進むことがある）
    const here = this.plan.findIndex((c) => c.x === p.x && c.y === p.y);
    if (here >= 0) this.plan.splice(0, here + 1);
    // 反応遅延中は閾値に気付いていないので、閾値を緩めて近くを掘り続ける（新しく核石を狙いには行かない＝気付かないまま
    // 最終目標へ踏み出すのは「迷い」ではない。v1初版は+100で核石まで行き、遅延でクリアが早まる見かけの効果が出た）
    if (this.plan.length === 0) this.plan = this.makePlan(s, this.unaware ? 30 : 0, this.unaware);
    if (this.plan.length === 0 && s.phase === 'shop' && this.cfg.adaptive && this.tRet < 150) {
      this.tRet += 5;
      this.raises++;
      return { type: 'wait' };
    }
    if (this.plan.length === 0) {
      if (s.phase === 'shop') {
        this.surfaceWaits++;
        return { type: 'wait' };
      }
      return this.returnAction(s);
    }
    const next = this.plan[0];
    if (Math.abs(next.x - p.x) + Math.abs(next.y - p.y) !== 1) {
      this.plan = this.makePlan(s);
      if (this.plan.length === 0) return s.phase === 'shop' ? { type: 'wait' } : this.returnAction(s);
    }
    return this.planStep(s);
  }
}

/** GameStateだけから帰り道（掘った床のBFS）の最初の一歩を求める */
class GameView {
  constructor(private s: GameState) {}
  /** 046 v0.3.0: 掘った床を通って条件を満たすマスへの最初の一歩と歩数（maxSteps 以内、見つからなければnull） */
  routeTo(isGoal: (x: number, y: number) => boolean, maxSteps: number): { first: { x: number; y: number }; steps: number } | null {
    const s = this.s;
    const p = s.player;
    const start = p.y * WIDTH + p.x;
    const prev = new Int32Array(WIDTH * DEPTH).fill(-2);
    const d = new Int32Array(WIDTH * DEPTH);
    prev[start] = -1;
    const q = [start];
    let h = 0;
    while (h < q.length) {
      const cur = q[h++];
      const cx = cur % WIDTH;
      const cy = Math.floor(cur / WIDTH);
      if (cur !== start && isGoal(cx, cy)) {
        let c = cur;
        while (prev[c] !== start) c = prev[c];
        return { first: { x: c % WIDTH, y: Math.floor(c / WIDTH) }, steps: d[cur] };
      }
      if (d[cur] >= maxSteps) continue;
      for (const [nx, ny] of [
        [cx, cy - 1],
        [cx - 1, cy],
        [cx + 1, cy],
        [cx, cy + 1],
      ]) {
        if (tileAt(s, nx, ny) !== TILE.FLOOR) continue;
        const ni = ny * WIDTH + nx;
        if (prev[ni] !== -2) continue;
        prev[ni] = cur;
        d[ni] = d[cur] + 1;
        q.push(ni);
      }
    }
    return null;
  }
  firstStepTo(isGoal: (x: number, y: number) => boolean): { x: number; y: number } | null {
    const s = this.s;
    const p = s.player;
    const start = p.y * WIDTH + p.x;
    const prev = new Int32Array(WIDTH * DEPTH).fill(-2);
    prev[start] = -1;
    const q = [start];
    let h = 0;
    while (h < q.length) {
      const cur = q[h++];
      const cx = cur % WIDTH;
      const cy = Math.floor(cur / WIDTH);
      if (cur !== start && isGoal(cx, cy)) {
        let c = cur;
        while (prev[c] !== start) c = prev[c];
        return { x: c % WIDTH, y: Math.floor(c / WIDTH) };
      }
      for (const [nx, ny] of [
        [cx, cy - 1],
        [cx - 1, cy],
        [cx + 1, cy],
        [cx, cy + 1],
      ]) {
        if (tileAt(s, nx, ny) !== TILE.FLOOR) continue;
        const ni = ny * WIDTH + nx;
        if (prev[ni] !== -2) continue;
        prev[ni] = cur;
        q.push(ni);
      }
    }
    return null;
  }
}

function spentOn(id: UpgradeId, level: number): number {
  const def = UPGRADES.find((u) => u.id === id)!;
  let sum = 0;
  for (let l = 0; l < level; l++) sum += upgradeCost(def, l, RULES.costMult)!;
  return sum;
}

export interface RunResult {
  seed: number;
  strategy: string;
  tRet: number;
  ticks: number;
  cleared: boolean;
  clearedTick: number | null;
  moneyEarned: number;
  moneyAt10k: number;
  maxDepth: number;
  oreMined: number;
  upgradesBought: number;
  trips: number;
  caveIns: number;
  rescues: number;
  spilledValue: number;
  rescueLoss: number;
  tremorBonusEarned: number;
  basketsSent: number;
  basketTremor: number;
  scaffoldsPlaced: number;
  scaffoldSpend: number;
  restTicks: number;
  restRelief: number;
  restCount: number;
  peakTremorBanked: number;
  /** クリアした時点の所持金（使い道が尽きたかの指標） */
  moneyLeft: number;
  /** 核石の報酬（400）を除いた余り＝核石を取る前に使い道が無かったお金 */
  spareBeforeCore: number;
  coreCarryTicks: number;
  coreCaveIns: number;
  coreLost: number;
  finalTRet: number;
  raises: number;
  /** 地上で行き先が無くなり永久に待つ状態に入ったtick（無ければnull） */
  stalledTick: number | null;
  score: number;
  /** 029: 固定tick（HORIZON）時点の稼ぎ。対比較・遅延の罰・掃引の主指標 */
  moneyAtH: number;
  riftsOpened: number;
  riftsMined: number;
  riftValueBanked: number;
  riftsClosed: number;
  overLineTicks: number;
  delayedTicks: number;
  wedgeLv: number;
  /** 035: 固めた坑道（のべ作った・のべ崩れた・最後に残った）・その上で過ごしたtick・抑えた揺れ・遠征1回の平均tick（HORIZONまで） */
  packedMade: number;
  packedLost: number;
  packedEnd: number;
  packedTicks: number;
  packSaved: number;
  glides: number;
  tripTicksAtH: number;
  tripsAtH: number;
  rescuesAtH: number;
  hpRet: number;
  /** 046: 雨の指標 */
  weather: number;
  rainDays: number;
  wetTunnels: number;
  wetSpawned: number;
  wetMined: number;
  wetValueBanked: number;
  wetDried: number;
  rainSlowTicks: number;
  preppedCells: number;
  troughsPlaced: number;
  troughsHit: number;
  troughSpend: number;
  rainBasketTremor: number;
  /** 046 v0.3.0: 雨の帯で下ろした送り籠・晴れの床へ出てから下ろすために歩いた判断の数 */
  basketsInRain: number;
  sendsDeferred: number;
}

/** 029: 稼ぎを比べる固定tick（--horizon） */
let HORIZON = 1000;

export function runOne(seed: number, cfg: BotConfig, maxTicks: number): RunResult {
  const game = new Game(seed);
  const bot = new Bot(cfg);
  let ticks = 0;
  let moneyAt10k = -1;
  let moneyAtH = -1;
  let stalledTick: number | null = null;
  let mineTicksH = 0;
  let tripsH = -1;
  let rescuesH = -1;
  while (!game.over && ticks < maxTicks) {
    const st = game.getState();
    if (ticks < HORIZON && st.player.y > 0) mineTicksH++;
    game.step(bot.decide(st));
    ticks++;
    if (ticks === 10000) moneyAt10k = game.getState().metrics.moneyEarned;
    if (ticks === HORIZON) {
      const m = game.getState().metrics;
      moneyAtH = m.moneyEarned;
      tripsH = m.trips;
      rescuesH = m.rescues;
    }
    if (bot.surfaceWaits >= 20 || (!cfg.adaptive && bot.zeroTrips >= 3)) {
      stalledTick = ticks;
      break;
    }
  }
  const s = game.getState();
  const m = s.metrics;
  return {
    seed,
    strategy: cfg.name,
    tRet: cfg.tRet,
    ticks,
    cleared: s.over,
    clearedTick: m.clearedTick,
    moneyEarned: m.moneyEarned,
    moneyAt10k: moneyAt10k < 0 ? m.moneyEarned : moneyAt10k,
    maxDepth: m.maxDepth,
    oreMined: m.oreMined,
    upgradesBought: m.upgradesBought,
    trips: m.trips,
    caveIns: m.caveIns,
    rescues: m.rescues,
    spilledValue: m.spilledValue,
    rescueLoss: m.rescueLostValue + m.rescueFeesPaid,
    tremorBonusEarned: m.tremorBonusEarned,
    basketsSent: m.basketsSent,
    basketTremor: m.basketTremor,
    scaffoldsPlaced: m.scaffoldsPlaced,
    scaffoldSpend: spentOn('scaffold', s.shop.find((i) => i.id === 'scaffold')!.level),
    restTicks: m.restTicks,
    restRelief: m.restRelief,
    restCount: bot.restCount,
    moneyLeft: s.player.money,
    spareBeforeCore: s.player.money - (s.over ? ORE_VALUE[TILE.CORE] : 0),
    coreCarryTicks: m.coreCarryTicks,
    coreCaveIns: m.coreCaveIns,
    coreLost: m.coreLost,
    peakTremorBanked: m.peakTremorBanked,
    finalTRet: bot.tRet,
    raises: bot.raises,
    stalledTick,
    score: m.score,
    // クリア・停滞でHORIZONより前に終わったランは、その時点の稼ぎ（以後増えない）を使う
    moneyAtH: moneyAtH < 0 ? m.moneyEarned : moneyAtH,
    riftsOpened: m.riftsOpened,
    riftsMined: m.riftsMined,
    riftValueBanked: m.riftValueBanked,
    riftsClosed: m.riftsClosed,
    overLineTicks: m.overLineTicks,
    delayedTicks: bot.delayedTicks,
    wedgeLv: s.shop.find((i) => i.id === 'wedge')!.level,
    packedMade: m.packedMade,
    packedLost: m.packedLost,
    packedEnd: s.player.packedCells,
    packedTicks: m.packedTicks,
    packSaved: Math.round(m.packSaved * 10) / 10,
    glides: m.glides,
    tripsAtH: tripsH < 0 ? m.trips : tripsH,
    rescuesAtH: rescuesH < 0 ? m.rescues : rescuesH,
    tripTicksAtH: Math.round(mineTicksH / Math.max(1, tripsH < 0 ? m.trips : tripsH)),
    hpRet: cfg.hpRet,
    weather: RULES.weather,
    rainDays: m.rainDays,
    wetTunnels: m.wetTunnels,
    wetSpawned: m.wetSpawned,
    wetMined: m.wetMined,
    wetValueBanked: m.wetValueBanked,
    wetDried: m.wetDried,
    rainSlowTicks: m.rainSlowTicks,
    preppedCells: m.preppedCells,
    troughsPlaced: m.troughsPlaced,
    troughsHit: m.troughsHit,
    troughSpend: m.troughSpend,
    rainBasketTremor: m.rainBasketTremor,
    basketsInRain: m.basketsInRain,
    sendsDeferred: bot.sendsDeferred,
  };
}

export function summarize(label: string, results: RunResult[]): string {
  const avg = (f: (r: RunResult) => number) => (results.reduce((a, r) => a + f(r), 0) / results.length).toFixed(1);
  const cleared = results.filter((r) => r.cleared);
  const avgClear = cleared.length ? (cleared.reduce((a, r) => a + r.clearedTick!, 0) / cleared.length).toFixed(0) : '-';
  const withRescue = results.filter((r) => r.rescues > 0).length;
  const stalled = results.filter((r) => r.stalledTick !== null).length;
  return (
    `# ${label} summary: cleared=${cleared.length}/${results.length} stalled=${stalled}/${results.length} avgClearTick=${avgClear} avgMoneyAt10k=${avg((r) => r.moneyAt10k)} ` +
    `avgMoneyEarned=${avg((r) => r.moneyEarned)} avgMaxDepth=${avg((r) => r.maxDepth)} avgOre=${avg((r) => r.oreMined)} ` +
    `avgUpgrades=${avg((r) => r.upgradesBought)} avgTrips=${avg((r) => r.trips)} avgCaveIns=${avg((r) => r.caveIns)} ` +
    `avgRescues=${avg((r) => r.rescues)} seedsWithRescue=${withRescue}/${results.length} avgSpilled=${avg((r) => r.spilledValue)} ` +
    `avgRescueLoss=${avg((r) => r.rescueLoss)} avgTremorBonus=${avg((r) => r.tremorBonusEarned)} avgBaskets=${avg((r) => r.basketsSent)} ` +
    `avgPeakTremor=${avg((r) => r.peakTremorBanked)} avgFinalTRet=${avg((r) => r.finalTRet)} seedsRaised=${results.filter((r) => r.raises > 0).length}/${results.length} ` +
    `avgBasketTremor=${avg((r) => r.basketTremor)} avgScaffolds=${avg((r) => r.scaffoldsPlaced)} avgScaffoldSpend=${avg((r) => r.scaffoldSpend)} ` +
    `seedsRested=${results.filter((r) => r.restCount > 0).length}/${results.length} avgRests=${avg((r) => r.restCount)} avgRestTicks=${avg((r) => r.restTicks)} ` +
    `avgRestRelief=${avg((r) => r.restRelief)} avgMoneyLeft=${avg((r) => r.moneyLeft)} avgSpareBeforeCore=${avg((r) => r.spareBeforeCore)} ` +
    `avgCoreCarry=${avg((r) => r.coreCarryTicks)} avgCoreCaveIns=${avg((r) => r.coreCaveIns)} seedsCoreLost=${results.filter((r) => r.coreLost > 0).length}/${results.length} ` +
    `avgMoneyAtH=${avg((r) => r.moneyAtH)} avgRiftsOpened=${avg((r) => r.riftsOpened)} avgRiftsMined=${avg((r) => r.riftsMined)} ` +
    `avgRiftValue=${avg((r) => r.riftValueBanked)} avgOverLineSec=${avg((r) => r.overLineTicks / 10)} avgDelayed=${avg((r) => r.delayedTicks)} avgWedge=${avg((r) => r.wedgeLv)} ` +
    `avgTripsAtH=${avg((r) => r.tripsAtH)} avgTripTicksAtH=${avg((r) => r.tripTicksAtH)} avgRescuesAtH=${avg((r) => r.rescuesAtH)} ` +
    `avgPackedMade=${avg((r) => r.packedMade)} avgPackedLost=${avg((r) => r.packedLost)} avgPackedEnd=${avg((r) => r.packedEnd)} ` +
    `avgPackedSec=${avg((r) => r.packedTicks / 10)} avgPackSaved=${avg((r) => r.packSaved)} avgGlides=${avg((r) => r.glides)} ` +
    `avgRainDays=${avg((r) => r.rainDays)} avgWetTunnels=${avg((r) => r.wetTunnels)} avgWetSpawned=${avg((r) => r.wetSpawned)} avgWetMined=${avg((r) => r.wetMined)} ` +
    `avgWetValue=${avg((r) => r.wetValueBanked)} avgRainSlow=${avg((r) => r.rainSlowTicks)} avgPrepped=${avg((r) => r.preppedCells)} avgTroughs=${avg((r) => r.troughsPlaced)} avgTroughHit=${avg((r) => r.troughsHit)} avgBasketsInRain=${avg((r) => r.basketsInRain)} avgSendsDeferred=${avg((r) => r.sendsDeferred)} avgScore=${avg((r) => r.score)}`
  );
}

/** 対比較（024-finalの学び: 同点＝同一のランを分けて数える）。クリア速度（未クリアは最遅扱い）と稼ぎ */
export function pairCompare(a: RunResult[], b: RunResult[]): string {
  let fast = 0, tieT = 0, slow = 0, more = 0, tieM = 0, less = 0;
  for (let i = 0; i < a.length; i++) {
    const ta = a[i].clearedTick ?? Infinity;
    const tb = b[i].clearedTick ?? Infinity;
    if (ta < tb) fast++;
    else if (ta === tb) tieT++;
    else slow++;
    if (a[i].moneyAtH > b[i].moneyAtH) more++;
    else if (a[i].moneyAtH === b[i].moneyAtH) tieM++;
    else less++;
  }
  return `# pair ${a[0].strategy} vs ${b[0].strategy}: clear faster/tie/slower=${fast}/${tieT}/${slow} earnedAtH more/tie/less=${more}/${tieM}/${less}`;
}

function parseSeeds(v: string): number[] {
  const m = v.match(/^(\d+)\.\.(\d+)$/);
  if (m) {
    const out: number[] = [];
    for (let i = Number(m[1]); i <= Number(m[2]); i++) out.push(i);
    return out;
  }
  return v.split(',').map(Number);
}

// ---- CLI ----
const isMain = typeof process !== 'undefined' && process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('headless/simulate.ts');
if (isMain) {
  const args = process.argv.slice(2);
  const argVal = (name: string): string | undefined => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const seeds = parseSeeds(argVal('seeds') ?? '1..10');
  const noScaffold = args.includes('--noScaffold');
  const preset = argVal('preset');
  // 029: --preset 025 は割れ目なし・楔を買わない・割れ目を追わない（025と同じ規則とボット）
  if (preset === '025') setRules({ rifts: false, costMult: 1 });
  // v0.2.0: --preset v1 は v0.1.0 の規則（注意線45・売値は深さだけ・楔は寿命・満杯でも開く）
  if (preset === 'v1') setRules(RULES_V1);
  // v0.3.0: --preset v2 は v0.2.0 の規則（高さ倍率の上限×3・開いた瞬間の値・籠8割・楔は線から・強化は元の価格）
  if (preset === 'v2') setRules(RULES_V2);
  // 035: --preset 029 は固めなし（029 v0.3.0の規則）
  if (preset === '029') setRules(RULES_029);
  // 035 v0.2.0: --preset t1 は v0.1.0 の固め（掘りに効かない・揺れの上限なし）
  if (preset === 't1') setRules(RULES_T1);
  // 035 v0.3.0: --preset t2 は v0.2.0（割れ目帯の下限なし）
  if (preset === 't2') setRules(RULES_T2);
  // 046 v0.2.0: --preset 046v1 は v0.1.0 の樋（壁2つ・1日2つ・泥は軽くならない・雨の送り籠も同じ）
  if (preset === '046v1') setRules(RULES_046V1);
  // 046 v0.3.0: --preset 046v2 は v0.2.0（送り籠8割・ボットは雨の中でもその場で籠を下ろす）。--rainSend aware を後に付ければ読む
  // 048 v0.2.0: --preset 048v1 は v0.1.0（同じ帯の樋も1つずつ壁3つ）。ボットの張り方も v0.1.0（prep は ev）
  // 048 v0.3.0: --preset 048v2 は v0.2.0（壁3・2・1、2帯目も¥20）
  if (preset === '048v2') setRules(RULES_048V2);
  if (preset === '048v1') {
    setRules(RULES_048V1);
    for (const c of STRATEGIES) if (c.name === 'prep') delete c.bet;
  }
  // 048: --preset 046 は 046 v0.3.0（確かな予報・樋は1日3つ）。--weather を付けなければ確かな予報
  if (preset === '046' || preset === '046v1' || preset === '046v2') setRules(RULES_046);
  if (preset === '046v1' || preset === '046v2') {
    if (preset === '046v2') setRules(RULES_046V2);
    setRainSend('naive');
  }
  // 掃引用: --rule key=value（riftLine=65, riftValue=flat|height, wedge=life|max|chance|steep, riftNeedSpace=true|false）
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== '--rule' && args[i] !== '--tune') continue;
    const [k, v] = args[i + 1].split('=');
    setRules({ [k]: v === 'true' ? true : v === 'false' ? false : isNaN(Number(v)) ? v : Number(v) } as never);
  }
  // 046: 天気と濡れた鉱脈の規則
  // 048: --weather odds（既定、確率つき）|sure（確かな予報、046 の seen）|hidden|none
  const weather = argVal('weather') ?? (preset?.startsWith('046') ? 'sure' : 'odds');
  setRules({ weather: weather === 'none' ? 0 : weather === 'hidden' ? 2 : weather === 'odds' ? 3 : 1 });
  const bet = argVal('bet');
  if (bet === 'ev' || bet === 'strong' || bet === 'even' || bet === 'greedy') setBet(bet);
  if (argVal('greedyMax')) setGreedyMax(Number(argVal('greedyMax')));
  if (argVal('betK')) setBetK(Number(argVal('betK')));
  if (preset?.startsWith('046')) setBetK(3);
  setNoTrough(args.includes('--noTrough'));
  const wf = argVal('wetFrom');
  if (wf === 'yesterday' || wf === 'before' || wf === 'today') setRules({ wetFrom: wf });
  const jsonl = args.includes('--jsonl');
  const rs = argVal('rainSend');
  if (rs === 'aware' || rs === 'naive') setRainSend(rs);
  const hb = argVal('hiddenBet');
  if (hb === 'none' || hb === 'double' || hb === 'split') setHiddenBet(hb);
  // --ignoreRifts: ボットが割れ目を見ない（対照群lineと同じ。掃引でlineの山を測る）
  const ignoreRifts = args.includes('--ignoreRifts');
  const noWedge = preset === '025' || args.includes('--noWedge');
  setReturnDelay(Number(argVal('delay') ?? 0));
  setDelayMode(argVal('delayMode') === 'sum' ? 'sum' : 'reset');
  HORIZON = Number(argVal('horizon') ?? 1000);
  const strip = (cfg: BotConfig): BotConfig => {
    let c = cfg;
    if (noScaffold) c = { ...c, name: `${c.name}-noScaffold`, priority: c.priority.filter((id) => id !== 'scaffold') };
    if (noWedge) c = { ...c, priority: c.priority.filter((id) => id !== 'wedge') };
    if (preset === '025' || ignoreRifts) c = { ...c, rifts: false, riftSlack: 0, hpRet: 0 };
    return c;
  };
  const maxTicks = Number(argVal('maxTicks') ?? DAYS * DAY_TICKS);
  const verbose = args.includes('--verbose');
  const only = argVal('strategies')?.split(',');
  console.log(
    `# Oddshaft headless simulation (weather=${weather}, days=${DAYS}x${DAY_TICKS})  (shaft ${WIDTH}x${DEPTH - 1}, maxTicks=${maxTicks}, seeds=${seeds.length}, horizon=${HORIZON}` +
      `, rules=${JSON.stringify(RULES)}${preset ? `, preset=${preset}` : ''}${RETURN_DELAY > 0 ? `, delay=${RETURN_DELAY} ${DELAY_MODE}` : ''}${noWedge ? ', noWedge' : ''})`,
  );
  const sweepHp = argVal('sweepHp');
  const sweepP02 = argVal('sweepP02');
  if (sweepHp || sweepP02) {
    // 035: P02の帰るHP（hpRet）または帰還閾値（tRet）の掃引
    const p02 = PERSONAS.find((c) => c.name === 'P02')!;
    for (const v of (sweepHp ?? sweepP02)!.split(',').map(Number)) {
      const cfg = strip(sweepHp ? { ...p02, name: `P02-hp${v}`, hpRet: v } : { ...p02, name: `P02-t${v}`, tRet: v });
      const results = seeds.map((seed) => runOne(seed, cfg, maxTicks));
      if (verbose) for (const r of results) console.log(JSON.stringify(r));
      console.log(summarize(cfg.name, results));
    }
  } else if (args.includes('--sweep')) {
    const std = STRATEGIES.find((s) => s.name === 'standard')!;
    for (let tRet = 20; tRet <= 150; tRet += 10) {
      const cfg = strip({ ...std, name: `sweep-tRet${tRet}`, tRet, hpGuard: 0, adaptive: false });
      const results = seeds.map((seed) => runOne(seed, cfg, maxTicks));
      if (verbose) for (const r of results) console.log(JSON.stringify(r));
      console.log(summarize(cfg.name, results));
    }
  } else {
    const all = new Map<string, RunResult[]>();
    const pool = args.includes('--personas') ? PERSONAS : args.includes('--only035') ? STRATEGIES : [...STRATEGIES, ...PERSONAS];
    for (const base of pool) {
      if (only && !only.includes(base.name)) continue;
      const cfg = strip(base);
      const results = seeds.map((seed) => runOne(seed, cfg, maxTicks));
      all.set(base.name, results);
      if (verbose || jsonl) for (const r of results) console.log(JSON.stringify(r));
      console.log(summarize(cfg.name, results));
    }
    // 029: 対照群（line）と各戦略の対比較
    if (all.has('bare')) for (const [name, rs] of all) if (name !== 'bare') console.log(pairCompare(all.get('bare')!, rs));
  }
}
