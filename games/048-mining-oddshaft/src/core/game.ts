import { mulberry32, type Rng } from './rng';
import {
  TILE,
  type Action,
  type CargoItem,
  type CaveInEvent,
  type Digging,
  type Dir,
  type GameState,
  type Metrics,
  type Phase,
  type ShopItemState,
  type TileId,
  type UpgradeId,
} from './types';

/**
 * 048-mining-oddshaft のコアロジック（046-mining-rainshaft v0.3.0 のフォーク。予報を確率つきにし、樋の1日の上限を外した）。
 * 以下は 046 の説明: 046-mining-rainshaft のコアロジック（描画から完全分離・決定論）。035-mining-trodway v0.3.0 をそのまま土台にし、
 * **日と雨**を1つだけ足した（045-final提案(1)「先に知って構えた分だけ報われる雨」）:
 * - 1ランは DAYS=8日（1日 DAY_TICKS=300tick＝30秒）。核石を持ち帰ってもゲームは続き、+CORE_BONUS点（8日目の終わりで終了）
 * - 2日目から、日ごとに RULES.rainChance の確率で**西（x0〜3）か東（x5〜8）の帯に一日中雨**が降る。真ん中の縦坑（x4）は屋根があり濡れない
 * - 天気 RULES.weather: 0=雨なし／1=**翌日の雨の帯が昼に見える**／2=見えない（雨は同じに降る。予報の値打ちの対照）
 * - **雨が降り出した時（日の始め）、その帯で前の日に掘った坑道（前の日に掘った床がつながった塊、wetMinCells マス以上）の先（一番深いマス）に、
 *   濡れた鉱脈（WET）が wetPerTunnel 個出る**。上乗せは坑道1本ごと（掘った量に比例させない）、1日 wetTunnelMax 本まで。日の終わりに乾いて元に戻る
 * - 雨の帯は**掘るのが ×rainDig・床へ進むのに rainWalk tick（泥）・走れない・巻き上げは1段ずつ**（降り出してから寄る型の足止め）
 * - `setRules({ weather: 0 })`（`--weather none`）で雨なし（035 v0.3.0＋日の区切り）
 *
 * 以下は 035 の説明（土台）:
 *
 * 035-mining-trodway のコアロジック（描画から完全分離・決定論）。029-mining-riftseam v0.3.0 をそのまま土台にし、
 * **坑道の固め**を1つだけ足した（034-final提案(1)「掘った坑道が次の遠征を短くする」）:
 * - 掘った床のマスは、踏み入るたびに「踏み固め」が1たまり、RULES.packSteps 回で**固めた坑道**になる（地上で消えない＝遠征をまたいで残る地形）
 * - 固めた坑道の上で掘っていない間は、揺れのたまる速さが ×RULES.packRate（揺れずに歩ける）。帰り道の見積もり（帰着線）にもそのまま効く
 * - 落盤が起きると、プレイヤーからマンハッタン距離 RULES.packCollapse 以内の踏み固めが0に戻る（粘って崩した道は作り直し）
 * - `setRules({ packSteps: 0 })`（simulateの`--tune packSteps=0`）で029 v0.3.0と同じ規則（固めなしの対照）
 * v0.2.0（035-v1レビュー重大#1・#2）:
 * - 2回で固まり、その上は揺れ×0.1。**固めた坑道は走れる**（dash付きの移動・巻き上げで1tickに2マス＝往復の多い型の時間が浮く）
 * - **固めが効くのは揺れがpackCap=55未満の間だけ**（揺れ×0.1も走るのも）。線を越えて粘る型の帰り道は普通に揺れる＝帰着線が今の揺れに重ならない
 * - `setRules(RULES_T1)`（`--preset t1`）でv0.1.0の固め（4回・×0.2・上限なし・走れない）
 * v0.3.0（035-v2レビュー重大#1・中#3・軽微#5・#7）:
 * - **割れ目帯の下限**: 揺れがpackCap未満で開いた割れ目は、高さ倍率が最低RIFT_BAND_FLOOR=1.8（注意線45〜固め55の「道が守る割れ目帯」を深さで値付け）
 * - 固めの上限は「注意線+10」（PACK_CAP_OVER）。落盤で崩れた固めた坑道の数を CaveInEvent.packedLost で出す
 * - 掃引用に deepHard／deepFrom（深さ60以上の硬さの倍率、既定1）。`setRules(RULES_T2)`（`--preset t2`）でv0.2.0
 * 持ち越すのは数字（034の余熱）ではなく地形。短い遠征を重ねるほど同じ坑道を往復し、奥への道が先に固まる
 *
 * 以下は029の説明（土台）:
 *
 * 029-mining-riftseam のコアロジック（描画から完全分離・決定論）。025-tremorveinの揺れのダイヤルをそのまま土台にし、
 * 「注意線の向こうにだけある稼ぎ」を足した（028-final提案(1)）:
 * - 揺れが注意線（RULES.riftLine=45）を越えている間だけ、近くの壁に**割れ目の鉱脈**（RIFT）が開く。数秒（RIFT_LIFE）で閉じて元の岩に戻る。
 *   割れ目は1tickで掘れ、売値は深さで決まる（揺れボーナスは乗らない＝倍率の上乗せではなく「その時だけ掘れる物」）
 * - 生存投資の代わりに**楔（wedge）**: 割れ目が開いている時間を延ばす（上限の向こうの稼ぎに効く投資）
 * - `setRules({ rifts: false })`（simulateの`--preset 025`）で025の規則に戻る（同じコードで対照を取るため）
 *
 * v0.2.0（029-v1レビュー対応）:
 * - 割れ目の売値を「開いた瞬間の揺れが注意線からどれだけ上か」で決める（×0.5＋(揺れ−45)/30、上限×3）。線のすぐ上は安く、
 *   山を越えた先ほど高い（v1重大#1: 一様のボーナスで山が動かなかった）。注意線を55〜70へ上げる案は稼ぎが減るだけで山を動かさなかった
 * - 楔は「高さの伸び+50%/Lv」（v1重大#2: 寿命は制約になっていなかった。寿命・同時数・確率・高さの伸びの4案を掃引して選んだ）
 * - 積荷に空きがある間だけ開く（v1中#5: 満杯の帰り道に取れない割れ目が光る）
 * - `--preset v1`（RULES_V1）で v0.1.0 の規則に戻る
 *
 * v0.3.0（029-v2レビュー対応）:
 * - **割れ目を掘ると揺れが10抜ける**（割れ目は岩盤の圧の逃げ道）。v2では「線の向こうほど高い割れ目」が迷いを先へ誘い、
 *   割れ目を追う型の3秒の遅延の罰が−10〜−26%だった（v2重大#1）。値の側（上限×2・掘った瞬間の値・籠5割・上の線で崩れる）を
 *   掃引しても罰は−9〜−31%のまま動かず、獲物そのものを「取ると楽になる物」にした案だけが罰を−5〜−8%に縮めた
 * - 割れ目の基本値×0.7・高さ倍率の上限×2.5（割れ目の取り分 約5割→4割強、v2重大#2）
 * - 強化の価格×1.3（v2中#4: P01のクリア 1636→約1890tick）
 * - 掃引用の規則（`--rule`）: riftPriceAt / riftBasketRate / riftCeil / wedgeFrom / wedge=relief ほか。`--preset v2` で v0.2.0 の規則に戻る
 *
 * 以下は025の説明（土台）:
 *
 * 主題は「リスクとリターンの連続的なカーブ」。017-forkshaftの燃料（帰れるか帰れないかが確定的に決まる）を捨て、
 * 1本のダイヤル「揺れ（tremor）」に長所と短所を両方結びつけた:
 * - 揺れは地下にいる間たまり続け、深いほど速くたまる（地上で0に戻る）
 * - 揺れが高いほど、その瞬間に掘った鉱石の売値が上がる（最大+60%）
 * - 揺れが高いほど、毎tick落盤しやすくなる。落盤は「HPダメージ＋積荷の1/3を落とす＋揺れが少し収まる」で、
 *   即死ではない。HPが0になると地上へ引き上げられ、積荷全損＋所持金の15%を救助費として失う（ゲームは続く）
 * - 送り籠（basket）で積荷を8割の値で途中換金でき、粘る前に一部を確定させられる（部分的な回収点）。
 *   v0.2.0: 籠を下ろす振動で揺れ+10（v1で籠が代償なしに強すぎた）
 * - v0.2.0: 足場（scaffold）を買って地下に据えると、その上で掘らずにいる間は揺れが毎tick下がる
 *   （途中の回収点。休むほど安全になるが、売値ボーナスも下がり、時間も使う）。強化を買い切った後のお金の行き先
 * - v0.3.0: 核石を抱えている間は揺れのたまる速さが3倍（核石が岩盤を鳴らす）。最終目標の帰り道を揺れのダイヤルの
 *   山場にし、核石に届く閾値で潜る攻める遊び方にも「深い足場で一度下ろす」意味を作る（v2重大#1・#2）
 */

export const WIDTH = 9;
/** 046: 1日の長さ（tick）と日数、核石の点 */
export const DAY_TICKS = 300;
export const DAYS = 8;
export const CORE_BONUS = 1000;
/** 046: 雨の帯の列の範囲（0=西、1=東）。真ん中の列4は屋根 */
export const RAIN_BANDS: [number, number][] = [
  [0, 3],
  [5, 8],
];
export const BAND_NAMES = ['西', '東'];
export function bandOf(x: number): number {
  return x <= RAIN_BANDS[0][1] ? 0 : x >= RAIN_BANDS[1][0] ? 1 : -1;
}
export const DEPTH = 121; // y=0が地上、y=120が最深部
export const START_X = 4;
export const CORE_X = 4;
export const CORE_Y = DEPTH - 1;

export const TREMOR_CAP = 150;
export const TREMOR_BONUS_MAX = 0.6;
export const TREMOR_BONUS_FULL_AT = 100;
export const CAVEIN_THRESHOLD = 20;
export const CAVEIN_COEF = 0.00035;
export const CAVEIN_RELIEF = 20;
export const DIG_TREMOR_MULT = 1.5;
export const BRACE_REDUCTION = 0.12;
export const BASKET_RATE = 0.8;
/** 送り籠を下ろす振動で上がる揺れ */
export const BASKET_TREMOR = 10;
/** 足場の上で掘らずにいる間、1tickに下がる揺れ */
export const SCAFFOLD_RELIEF = 1.5;
/** 足場を据えられる最も浅い深さ */
export const SCAFFOLD_MIN_Y = 10;
/** 核石を抱えている間の揺れのたまる速さの倍率 */
export const CORE_TREMOR_MULT = 3;
export const RESCUE_FEE_RATE = 0.15;
export const BASE_HP = 60;
export const HP_PER_LEVEL = 20;
export const BASE_CAPACITY = 6;

/** 029: 割れ目が開く注意線（今の揺れ）。v0.2.0の既定はRULES.riftLine（v0.1.0は45） */
export const RIFT_LINE_V1 = 45;
/** 注意線の上で1tickに割れ目が開く確率＝BASE＋PER×（揺れ−注意線） */
export const RIFT_CHANCE_BASE = 0.04;
export const RIFT_CHANCE_PER = 0.002;
/** 同時に開いていられる割れ目の数 */
export const RIFT_MAX = 2;
/** 割れ目が開いている時間（tick）と、楔1Lvごとの延長（v0.1.0の楔） */
export const RIFT_LIFE = 40;
export const WEDGE_LIFE = 20;
/** 割れ目が開く範囲（プレイヤーからのマンハッタン距離） */
export const RIFT_RANGE = 4;
/** v0.2.0: 割れ目の売値の「線からの高さ」倍率＝MIN＋（揺れ−注意線）/SPAN（上限MAX）。線のすぐ上は安く、山を越えた先ほど高い */
export const RIFT_HEIGHT_MIN = 0.5;
export const RIFT_HEIGHT_SPAN = 30;
export const RIFT_HEIGHT_MAX = 3;
/** v0.3.0: 割れ目を掘ると抜ける揺れ（割れ目は岩盤の圧の逃げ道） */
export const RIFT_RELIEF = 10;
/** 035: 固めた坑道になるまでに踏み入る回数・その上の揺れの倍率・落盤で崩れる範囲（v0.2.0: 4→2回、×0.2→×0.1） */
export const PACK_STEPS = 2;
export const PACK_RATE = 0.1;
export const PACK_COLLAPSE = 3;
/** 035 v0.2.0: 固めた坑道から掘る揺れの倍率（掃引用、既定1＝掘りには効かない）・固めが効く揺れの上限（v1レビュー重大#1・#2） */
export const PACK_DIG = 1;
/** v0.3.0: 固めの上限は「注意線（45）+10」（v2軽微#5: P02の帰還閾値に合わせた数字ではなく、注意線から決まる値） */
export const PACK_CAP_OVER = 10;
export const PACK_CAP = 45 + PACK_CAP_OVER;
/** 035 v0.3.0: 固めの上限の下で開いた割れ目の高さ倍率の下限（v2重大#1・中#3: 注意線〜固め55の割れ目帯を深さで値付け） */
export const RIFT_BAND_FLOOR = 1.8;

/**
 * 規則の切り替え（対照用・掃引用）。
 * - rifts=false で025と同じ規則になる（`--preset 025`）
 * - riftLine: 割れ目が開く注意線（今の揺れ）
 * - riftValue: 'flat'=深さだけ（v0.1.0）／'height'=深さ×線からの高さ倍率（v0.2.0）
 * - wedge: 楔の効き方。'life'=寿命+2秒/Lv（v0.1.0）／'max'=同時に開く数+1/Lv／'chance'=開く確率×(1+0.5Lv)／'steep'=高さ倍率の伸び+50%/Lv
 * - riftSpan: 高さ倍率が+1になる揺れの幅（小さいほど急）
 * - riftNeedSpace: 積荷に空きがある間だけ割れ目が開く（v0.2.0、帰り道のノイズを減らす）
 */
export const RULES: {
  rifts: boolean;
  riftLine: number;
  riftValue: 'flat' | 'height';
  wedge: 'life' | 'max' | 'chance' | 'steep' | 'relief';
  riftNeedSpace: boolean;
  riftSpan: number;
  /** v0.3.0: 高さ倍率の下限（線のすぐ上）と上限 */
  riftHeightMin: number;
  riftHeightMax: number;
  /** v0.3.0: 売値を決める揺れ。'open'=開いた瞬間（v0.2.0）／'dig'=掘った瞬間 */
  riftPriceAt: 'open' | 'dig';
  /** v0.3.0: 送り籠で送った割れ目の換金率（鉱石は0.8のまま） */
  riftBasketRate: number;
  /** v0.3.0: 割れ目の基本売値の倍率 */
  riftBaseMult: number;
  /** v0.3.0: 楔（steep）の伸びが効き始める揺れ（0なら注意線から） */
  wedgeFrom: number;
  /** v0.3.0: 強化の価格の倍率 */
  costMult: number;
  /** v0.3.0: 割れ目を掘ると抜ける揺れ（割れ目は岩盤の圧の逃げ道） */
  riftRelief: number;
  /** v0.3.0: 楔（relief）1Lvごとに、割れ目を掘ると抜ける揺れに足す量 */
  wedgeRelief: number;
  /** v0.3.0: 揺れがこれを越えると割れ目は開かず、開いている割れ目も崩れて閉じる（0なら無し） */
  riftCeil: number;
  /** 035: 何回踏み入ると固めた坑道になるか（0なら固めなし＝029と同じ） */
  packSteps: number;
  /** 035: 固めた坑道の上で掘っていない間の揺れのたまる速さの倍率 */
  packRate: number;
  /** 035: 落盤で踏み固めが0に戻る範囲（プレイヤーからのマンハッタン距離） */
  packCollapse: number;
  /** 035掃引用: 揺れがこれ以上の間に踏み入っても踏み固めがたまらない（0なら無し） */
  packCalm: number;
  /** 035 v0.2.0: 固めた坑道の上に立って面した壁を掘る間の揺れの倍率（1なら掘りには効かない＝v0.1.0） */
  packDig: number;
  /** 035 v0.2.0: 揺れがこれ未満の間だけ固めが効く（0なら上限なし＝v0.1.0）。線の外では固めた坑道も普通に揺れる */
  packCap: number;
  /** 035 v0.2.0: 固めた坑道の上は走れる（dash付きの移動・巻き上げで1tickに2マス。足場では止まる） */
  packGlide: boolean;
  /** 035 v0.3.0: 揺れがpackCap未満で開いた割れ目の高さ倍率の下限（0なら無し）。線の下の道が守る割れ目帯を深さで値付けする */
  riftBandFloor: number;
  /** 035 v0.3.0: 深さdeepFrom以上の岩・鉱石・核石の硬さの倍率（1なら無し）。道が速くなって短くなりすぎたセッションを戻す */
  deepHard: number;
  deepFrom: number;
  /** 046: 0=雨なし／1=翌日の雨が昼に見える／2=見えない。048: 3=**確率つきの予報**（翌日の帯ごとの見込み % が見える。はずれる日がある、既定） */
  weather: number;
  /** 048: 確率つきの予報の見込みの段（予報が当たる確率）。日ごとにこの中から1つ（シードのハッシュで決まる） */
  oddsLevels: number[];
  /** 046: 2日目以降、ある日に雨が降る確率 */
  rainChance: number;
  /** 046: 濡れた鉱脈の元になる床。'yesterday'=前の日に掘った床／'before'=降り出す前に掘った全ての床（対照）／'today'=雨の間に掘った床の先にその場で出る（045型の対照） */
  wetFrom: 'trough' | 'yesterday' | 'before' | 'today';
  /** 046: 樋の1日の上限・値段・据えられる最も浅い深さ */
  troughMax: number;
  troughCost: number;
  troughMinY: number;
  /** 046: 坑道1本あたりの濡れた鉱石の数・1日に濡れる坑道の上限・坑道と数える最小マス数 */
  wetPerTunnel: number;
  wetTunnelMax: number;
  wetMinCells: number;
  /** 046: 濡れた鉱石の売値＝wetBase＋wetPerY×深さ（元が鉱石ならその売値も足す） */
  wetBase: number;
  wetPerY: number;
  /** 046: 雨の帯で掘るtickの倍率・床へ進むのにかかるtick */
  rainDig: number;
  rainWalk: number;
  /** 046 v0.2.0: 濡れた鉱脈の売値の倍率（元の鉱石の値には掛けない） */
  wetMult: number;
  /** 046 v0.2.0: 当たった樋のまわり（マンハッタン距離 troughDry 以内）は雨の日でも泥にならない（0なら無し） */
  troughDry: number;
  /** 048 v0.2.0: 同じ帯の樋は水を分け合う。その日その帯の k 本目（据えた順、0始まり）の樋が出す壁＝floor(wetPerTunnel − k×troughDecay)（0以下なら壁なし）。0 で v0.1.0（線形） */
  troughDecay: number;
  /** 048 v0.3.0: 2帯目の樋の値段。その日もう片方の帯に樋があると、この帯の樋はこの値段（0 なら troughCost のまま＝v0.2.0） */
  troughSplitCost: number;
  /** 046 v0.2.0: 雨の帯で送り籠を下ろすと揺れがさらにこれだけ増える（雨の日の送り籠を重く） */
  rainBasketTremor: number;
  /** 046 v0.3.0: 送り籠の値（割れ目以外の鉱石。割れ目の鉱石は riftBasketRate と小さい方） */
  basketRate: number;
} = {
  rifts: true,
  riftLine: 45,
  riftValue: 'height',
  wedge: 'steep',
  riftNeedSpace: true,
  riftSpan: RIFT_HEIGHT_SPAN,
  riftHeightMin: RIFT_HEIGHT_MIN,
  // v0.3.0（029-v2レビュー対応）: 上限×3→×2.5、基本値×0.7（割れ目の取り分を約半分→4割前後へ）
  riftHeightMax: 2.5,
  riftPriceAt: 'open',
  riftBasketRate: BASKET_RATE,
  riftBaseMult: 0.7,
  wedgeFrom: 0,
  // v0.3.0: 強化の価格×1.3（割れ目の稼ぎで強化が早く揃いセッションが短すぎた）
  costMult: 1.3,
  // v0.3.0: 割れ目を掘ると揺れが10抜ける（迷いの罰が割れ目を追う型に乗った v2重大#1 への対策）
  riftRelief: RIFT_RELIEF,
  wedgeRelief: 5,
  riftCeil: 0,
  packSteps: PACK_STEPS,
  packRate: PACK_RATE,
  packCollapse: PACK_COLLAPSE,
  packCalm: 0,
  packDig: PACK_DIG,
  packCap: PACK_CAP,
  packGlide: true,
  riftBandFloor: RIFT_BAND_FLOOR,
  deepHard: 1,
  deepFrom: 60,
  // 048: 確率つきの予報が既定（--weather sure で 046 の確かな予報）
  weather: 3,
  oddsLevels: [0.5, 0.6, 0.7, 0.8, 0.9],
  rainChance: 0.7,
  wetFrom: 'trough',
  // v0.2.0（v1重大#1・#2、20シードで8案を選別）: 樋1つで壁3つ・1日3つ・当たった樋のまわり2マスは泥にならない・雨の帯の送り籠は揺れ+20
  // 048: 1日の上限を外す（置ける数は所持金と時間だけ）。--preset 046 で3に戻る
  troughMax: 99,
  troughCost: 20,
  troughMinY: 5,
  wetPerTunnel: 3,
  wetTunnelMax: 3,
  wetMinCells: 2,
  wetBase: 15,
  wetPerY: 0.5,
  rainDig: 1.5,
  rainWalk: 2,
  wetMult: 1,
  troughDry: 2,
  // v0.3.0（v2重大#1、40シード×6案→80シード×4組×2案で選別）: 同じ帯の樋の壁は 3・2・2・1・1（decay 0.5）、
  // その日もう片方の帯に樋があると2帯目の樋は¥30（予報を見ずに両方へ分ける保険を損にして、予報の値打ちを戻す）
  troughDecay: 0.5,
  troughSplitCost: 30,
  rainBasketTremor: 20,
  // v0.3.0（v2重大#1・#2）: 送り籠の値 8割→6.5割。ボットが「雨の泥の中では籠を下ろさず晴れの床へ出てから下ろす」を読むと送り籠の2型が
  // 全勝に戻ったので（80シード×4組で 2/4、3位との差 7〜15%）、0.8/0.75/0.7/0.65 を 80シード×4組で比べて、全勝 2/4・1位が送り籠なしの型の組 2/4 の 0.65 を採った
  basketRate: 0.65,
};
/** 046 v0.1.0 の樋（`--preset 046v1`）: 壁2つ・1日2つ・泥は軽くならない・送り籠は雨でも同じ */
export const RULES_046V1: Partial<typeof RULES> = { wetPerTunnel: 2, troughMax: 2, troughDry: 0, rainBasketTremor: 0, basketRate: BASKET_RATE };
/** 046 v0.2.0 の規則（`--preset 046v2`、ボットは雨の中でもその場で籠を下ろす `--rainSend naive` も一緒に） */
export const RULES_046V2: Partial<typeof RULES> = { basketRate: BASKET_RATE };
/** 048: 046 v0.3.0 と同じ規則（`--preset 046`。確かな予報・樋は1日3つ） */
export const RULES_046: Partial<typeof RULES> = { weather: 1, troughMax: 3, troughDecay: 0, troughSplitCost: 0 };
/** 048 v0.2.0: v0.1.0 の規則（`--preset 048v1`、ページは `?preset=048v1`）。同じ帯の樋も1つずつ壁3つ（線形） */
export const RULES_048V1: Partial<typeof RULES> = { troughDecay: 0, troughSplitCost: 0 };
/** 048 v0.3.0: v0.2.0 の規則（`--preset 048v2`、ページは `?preset=048v2`）。壁3・2・1、2帯目も¥20 */
export const RULES_048V2: Partial<typeof RULES> = { troughDecay: 1, troughSplitCost: 0 };
export function setRules(r: Partial<typeof RULES>): void {
  Object.assign(RULES, r);
}
/** v0.2.0の規則（`--preset v2`） */
export const RULES_V2: typeof RULES = {
  ...RULES,
  riftHeightMax: RIFT_HEIGHT_MAX,
  riftBaseMult: 1,
  costMult: 1,
  riftRelief: 0,
  packSteps: 0,
};
/** v0.1.0の規則（`--preset v1`） */
export const RULES_V1 = { ...RULES_V2, riftValue: 'flat' as const, wedge: 'life' as const, riftNeedSpace: false };

/** 046: 整数のハッシュ（乱数の列を消費しない天気用） */
export function hash3(a: number, b: number, c: number): number {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h;
}
/** 046: d日目（0始まり）の雨の帯（無ければnull）。1日目（d=0）は降らない */
export function rainAt(seed: number, d: number, ru: typeof RULES = RULES): number | null {
  if (ru.weather <= 0 || d <= 0 || d >= DAYS) return null;
  if (hash3(seed, d, 11) % 10000 >= ru.rainChance * 10000) return null;
  return hash3(seed, d, 23) % 2;
}
/** 048: d日目（0始まり）の確率つきの予報。[西の見込み, 東の見込み]（雨が降るなら、どちらの帯か。足して1）。最終日の翌日・1日目はnull。
 * 実際の雨（rainAt）は 046 と同じハッシュで決まり、予報が見込みの帯を当てる確率がちょうど「見込み」になる（較正済み）。雨が降らない日にも同じ形の予報が出る */
export function oddsAt(seed: number, d: number, ru: typeof RULES = RULES): [number, number] | null {
  if (ru.weather <= 0 || d <= 0 || d >= DAYS) return null;
  const lv = ru.oddsLevels;
  const lean = lv[hash3(seed, d, 31) % lv.length];
  const actual = hash3(seed, d, 23) % 2;
  const right = hash3(seed, d, 37) % 10000 < lean * 10000;
  const fav = right ? actual : 1 - actual;
  return fav === 1 ? [Math.round((1 - lean) * 100) / 100, lean] : [lean, Math.round((1 - lean) * 100) / 100];
}
/** 048 v0.2.0: その日その帯の k 本目（0始まり、据えた順）の樋が当たった時に出す壁の数 */
/** 048 v0.3.0: その日、帯 b に次の樋を据える値段（もう片方の帯に今日の樋があれば troughSplitCost） */
export function troughCostAt(b: number, todayBand: [number, number], ru: typeof RULES = RULES): number {
  return ru.troughSplitCost > 0 && b >= 0 && todayBand[1 - b] > 0 ? ru.troughSplitCost : ru.troughCost;
}
export function troughWalls(k: number, ru: typeof RULES = RULES): number {
  return Math.max(0, Math.floor(ru.wetPerTunnel - k * ru.troughDecay + 1e-9));
}
/** 046: 深さyの濡れた鉱石の売値（元のタイルが鉱石ならその売値を足す） */
export function wetValue(y: number, prev: number, ru: typeof RULES = RULES): number {
  return Math.round((ru.wetBase + ru.wetPerY * y) * ru.wetMult + (isOre(prev) && prev !== TILE.CORE ? ORE_VALUE[prev] : 0));
}

/** 深さyの割れ目の基本売値（揺れボーナスは乗らない） */
export function riftBaseValue(y: number, baseMult = 1): number {
  return (12 + y * 0.5) * baseMult;
}

/** 029 v0.3.0と同じ規則（固めなし、`--preset 029`） */
export const RULES_029: typeof RULES = { ...RULES, packSteps: 0 };
/** 035 v0.1.0の規則（`--preset t1`: 掘りに効かず、揺れの上限もない） */
/** 035 v0.2.0の規則（`--preset t2`: 割れ目帯の下限なし） */
export const RULES_T2: typeof RULES = { ...RULES, riftBandFloor: 0 };
export const RULES_T1: typeof RULES = { ...RULES, packSteps: 4, packRate: 0.2, packDig: 1, packCap: 0, packGlide: false, riftBandFloor: 0 };

/** 揺れtの割れ目の「線からの高さ」倍率（flatなら1）。楔（steepLv）の伸びは揺れwedgeFromより上の分にだけ効く */
export function riftHeightMult(t: number, ru: typeof RULES, steepLv = 0): number {
  if (ru.riftValue === 'flat') return 1;
  const k = Math.max(0, t - ru.riftLine) / ru.riftSpan;
  const from = Math.max(ru.riftLine, ru.wedgeFrom);
  const kw = Math.max(0, t - from) / ru.riftSpan;
  // 楔は上限も同じだけ持ち上げる（上限で頭打ちのまま伸びが消えないように）
  const w = ru.wedgeFrom > 0 ? 0.5 * steepLv : 0;
  if (ru.riftBandFloor > 0 && ru.packSteps > 0 && ru.packCap > 0 && t < ru.packCap)
    return Math.max(ru.riftBandFloor, Math.min(ru.riftHeightMax + w, ru.riftHeightMin + k + kw * 0.5 * steepLv));
  return Math.min(ru.riftHeightMax + w, ru.riftHeightMin + k + kw * 0.5 * steepLv);
}

/** 深さy・揺れtの割れ目の売値 */
export function riftValue(y: number, t: number, ru: typeof RULES, steepLv = 0): number {
  return Math.round(riftBaseValue(y, ru.riftBaseMult) * riftHeightMult(t, ru, steepLv));
}

export function riftChance(t: number, line: number, chanceMult = 1): number {
  if (t < line) return 0;
  return (RIFT_CHANCE_BASE + RIFT_CHANCE_PER * (t - line)) * chanceMult;
}
export const CAPACITY_PER_LEVEL = 3;

export const ORE_VALUE: Record<number, number> = {
  [TILE.ORE_COPPER]: 4,
  [TILE.ORE_IRON]: 10,
  [TILE.ORE_GOLD]: 24,
  [TILE.ORE_CRYSTAL]: 55,
  [TILE.CORE]: 400,
};

export function isOre(t: number): boolean {
  return t === TILE.ORE_COPPER || t === TILE.ORE_IRON || t === TILE.ORE_GOLD || t === TILE.ORE_CRYSTAL || t === TILE.CORE || t === TILE.WET;
}

/** 深さyで1tickあたりにたまる揺れ（支保Lv0） */
export function baseTremorRate(y: number): number {
  if (y <= 0) return 0;
  return 0.04 + 0.3 * (y / 40) * (y / 40);
}

export function tremorRate(y: number, braceLv: number): number {
  return baseTremorRate(y) * (1 - BRACE_REDUCTION * braceLv);
}

/** 揺れTのときの1tickあたりの落盤確率 */
export function caveInProb(t: number): number {
  if (t < CAVEIN_THRESHOLD) return 0;
  const k = (t - CAVEIN_THRESHOLD) / 10;
  return CAVEIN_COEF * k * k;
}

export function caveInChanceOver(t: number, ticks: number): number {
  return 1 - Math.pow(1 - caveInProb(t), ticks);
}

export function caveInDamageAt(y: number): number {
  return Math.round(12 + y * 0.3);
}

export function tremorBonus(t: number): number {
  return (Math.min(t, TREMOR_BONUS_FULL_AT) / TREMOR_BONUS_FULL_AT) * TREMOR_BONUS_MAX;
}

/** タイルの硬さ（深いほど硬い）。採掘tick = ceil(硬さ / ドリル威力) */
export function hardness(t: number, y: number, ru: typeof RULES = RULES): number {
  if (t === TILE.RIFT) return 0; // 割れ目は1tickで崩れる
  if (t === TILE.DIRT) return 1 + y / 30;
  return (2 + y / 14) * (y >= ru.deepFrom ? ru.deepHard : 1);
}

export function digTicks(t: number, y: number, drillPower: number, ru: typeof RULES = RULES): number {
  return Math.max(1, Math.ceil(hardness(t, y, ru) / drillPower));
}

interface UpgradeDef {
  id: UpgradeId;
  name: string;
  desc: string;
  maxLevel: number;
  baseCost: number;
  growth: number;
}

export const UPGRADES: UpgradeDef[] = [
  { id: 'drill', name: 'ドリル', desc: '威力+1（深い岩を速く掘れる＝揺れの中にいる時間が減る）', maxLevel: 7, baseCost: 15, growth: 1.6 },
  { id: 'hp', name: '防護服', desc: '最大HP+20（落盤に何回耐えられるか）', maxLevel: 6, baseCost: 12, growth: 1.55 },
  { id: 'brace', name: '支保', desc: '揺れのたまる速さ-12%（同じ揺れでより深く・長く）', maxLevel: 5, baseCost: 20, growth: 1.7 },
  { id: 'capacity', name: '背負子', desc: '積荷+3', maxLevel: 6, baseCost: 10, growth: 1.5 },
  { id: 'winch', name: '巻き上げ機', desc: '巻き上げ（H）で掘った縦穴を1tickに+1マス多く上れる（帰り道の揺れが減る）', maxLevel: 3, baseCost: 30, growth: 1.8 },
  { id: 'basket', name: '送り籠', desc: '潜行ごとの籠+1（6.5割で途中換金、揺れ+10・雨の泥の中は+30）', maxLevel: 3, baseCost: 25, growth: 1.8 },
  { id: 'scaffold', name: '足場', desc: '地下に据える（P）。上で休むと揺れが下がる', maxLevel: 3, baseCost: 260, growth: 1.85 },
  { id: 'wedge', name: '楔', desc: `割れ目が開いている時間+${WEDGE_LIFE / 10}秒（注意線の向こうの稼ぎを拾いやすく）`, maxLevel: 3, baseCost: 40, growth: 1.9 },
];

/** 楔の説明（RULES.wedgeの効き方に合わせる） */
export function wedgeDesc(mode: (typeof RULES)['wedge']): string {
  if (mode === 'life') return `割れ目が開いている時間+${WEDGE_LIFE / 10}秒`;
  if (mode === 'max') return '同時に開いていられる割れ目+1（線の上に長く居るほど多く拾える）';
  if (mode === 'chance') return '割れ目が開く確率+50%';
  if (mode === 'relief') return `割れ目を掘ると抜ける揺れ+${RULES.wedgeRelief}`;
  return '割れ目の売値の「線からの高さ」の伸び+50%（高く粘るほど得）';
}

export function upgradeCost(def: UpgradeDef, level: number, costMult = 1): number | null {
  if (level >= def.maxLevel) return null;
  return Math.round(def.baseCost * costMult * Math.pow(def.growth, level));
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function generateMap(rng: Rng): number[] {
  const tiles: number[] = new Array(WIDTH * DEPTH).fill(TILE.FLOOR);
  for (let y = 1; y < DEPTH; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const r = rng();
      const oreProb = 0.12 + y * 0.0012;
      let t: number;
      if (r < oreProb) {
        // 深さに応じて連続的に鉱石の質が上がる（バンドの段差を作らない）
        const w = [
          Math.max(0.15, 1 - y / 80),
          clamp01((y - 8) / 25),
          clamp01((y - 30) / 35) * 0.8,
          clamp01((y - 60) / 40) * 0.6,
        ];
        const sum = w[0] + w[1] + w[2] + w[3];
        let pick = rng() * sum;
        const ores = [TILE.ORE_COPPER, TILE.ORE_IRON, TILE.ORE_GOLD, TILE.ORE_CRYSTAL];
        t = ores[3];
        for (let i = 0; i < 4; i++) {
          if (pick < w[i]) {
            t = ores[i];
            break;
          }
          pick -= w[i];
        }
      } else {
        const rockProb = 0.2 + y * 0.005;
        t = rng() < rockProb ? TILE.ROCK : TILE.DIRT;
      }
      tiles[y * WIDTH + x] = t;
    }
  }
  tiles[CORE_Y * WIDTH + CORE_X] = TILE.CORE;
  return tiles;
}

function emptyMetrics(): Metrics {
  return {
    oreMined: 0,
    moneyEarned: 0,
    tremorBonusEarned: 0,
    maxDepth: 0,
    upgradesBought: 0,
    trips: 0,
    caveIns: 0,
    caveInDamage: 0,
    spilledValue: 0,
    rescues: 0,
    rescueFeesPaid: 0,
    rescueLostValue: 0,
    basketsSent: 0,
    basketValue: 0,
    basketTremor: 0,
    scaffoldsPlaced: 0,
    restTicks: 0,
    restRelief: 0,
    peakTremorBanked: 0,
    coreCarryTicks: 0,
    coreCaveIns: 0,
    coreLost: 0,
    riftsOpened: 0,
    riftsMined: 0,
    riftValueBanked: 0,
    riftsClosed: 0,
    riftRelief: 0,
    overLineTicks: 0,
    packedMade: 0,
    packedLost: 0,
    packedTicks: 0,
    packSaved: 0,
    glides: 0,
    clearedTick: null,
    rainDays: 0,
    wetTunnels: 0,
    wetSpawned: 0,
    wetMined: 0,
    wetValueBanked: 0,
    wetDried: 0,
    rainSlowTicks: 0,
    preppedCells: 0,
    troughsPlaced: 0,
    troughsHit: 0,
    troughSpend: 0,
    rainBasketTremor: 0,
    basketsInRain: 0,
    score: 0,
  };
}

interface CargoEntry extends CargoItem {
  /** 揺れボーナスで上乗せされた分 */
  bonus: number;
  /** 割れ目の鉱脈か */
  rift?: boolean;
  /** 046: 濡れた鉱脈か */
  wet?: boolean;
}

interface Rift {
  x: number;
  y: number;
  closesAt: number;
  value: number;
  /** 閉じたら戻るタイル */
  prev: number;
}

/**
 * 帰り道の経路を、巻き上げ（真上へ続く縦穴は1tickで(1+Lv)マス）を使う前提でtickに区切り、
 * 各tickの終わりにいるマスの列を返す（揺れはtickの終わりのマスで加算されるため。035: 固めた坑道かどうかもそのマスで決まる）
 */
export function returnTicksAlong(
  sx: number,
  sy: number,
  path: { x: number; y: number }[],
  winchLv: number,
  /** 巻き上げが止まるマス（足場） */
  stopAt: (x: number, y: number) => boolean = () => false,
  /** 035 v0.2.0: (x,y)に(dx,dy)向きで踏み入った直後にもう1マス走れるか（帰り道は走る前提で見積もる） */
  glide: (x: number, y: number, dx: number, dy: number) => boolean = () => false,
  /** 046: (x,y)へ踏み入るのにかかるtick（雨の泥は2） */
  wade: (x: number, y: number) => number = () => 1,
): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  let px = sx;
  let py = sy;
  let i = 0;
  const next = (dx: number, dy: number) => i < path.length && path[i].x === px + dx && path[i].y === py + dy;
  // 1マス進み、走れるならもう1マス
  const stepOnce = (dx: number, dy: number) => {
    for (let k = 1; k < wade(path[i].x, path[i].y); k++) out.push({ x: px, y: py });
    px = path[i].x;
    py = path[i].y;
    i++;
    if (py > 0 && glide(px, py, dx, dy) && next(dx, dy)) {
      px = path[i].x;
      py = path[i].y;
      i++;
    }
  };
  while (i < path.length) {
    const dx = path[i].x - px;
    const dy = path[i].y - py;
    if (dx === 0 && dy === -1) {
      // 巻き上げ: 最大(1+Lv)段（足場・地上で止まる）
      for (let k = 0; k < 1 + winchLv && next(0, -1); k++) {
        if (k > 0 && wade(path[i].x, path[i].y) > 1) break;
        stepOnce(0, -1);
        if (wade(px, py) > 1) break;
        if (py === 0 || stopAt(px, py)) break;
      }
    } else stepOnce(dx, dy);
    out.push({ x: px, y: py });
  }
  return out;
}

export class Game {
  readonly seed: number;
  private rng: Rng;
  /** 割れ目専用の乱数（落盤の乱数列を乱さない＝割れ目の有無で落盤の引きが変わらない） */
  private riftRng: Rng;
  private rifts: Rift[] = [];
  /** 生成時の規則（途中でsetRulesしても同じゲームの中では変わらない） */
  readonly rules: typeof RULES;
  tick = 0;
  over = false;
  private tiles: number[];
  private x = START_X;
  private y = 0;
  private hp = BASE_HP;
  private money = 0;
  private cargo: CargoEntry[] = [];
  private hasCore = false;
  private digging: Digging | null = null;
  private tremor = 0;
  private basketsLeft = 0;
  private levels: Record<UpgradeId, number> = { drill: 0, hp: 0, brace: 0, capacity: 0, winch: 0, basket: 0, scaffold: 0, wedge: 0 };
  private scaffoldsHeld = 0;
  private scaffolds: { x: number; y: number }[] = [];
  private lastCaveIn: CaveInEvent | null = null;
  private metrics: Metrics = emptyMetrics();
  /** 035: マスごとの踏み固め（踏み入った回数、上限255） */
  private trod = new Uint8Array(WIDTH * DEPTH);
  /** 046: マスごとに掘った日（-1=掘っていない） */
  private dugDay = new Int16Array(WIDTH * DEPTH).fill(-1);
  /** 046: 今日（0始まり）と今日の雨の帯 */
  private day = 0;
  private rainToday: number | null = null;
  /** 046: 今ある濡れた鉱脈 */
  private wets: { x: number; y: number; value: number; prev: number }[] = [];
  /** 046: 泥の中で踏み入ろうとしているマスと、踏んだ回数 */
  private wade: { x: number; y: number; n: number } | null = null;
  /** 046: 据えた樋 */
  private troughs: { x: number; y: number; day: number }[] = [];
  /** 046: wetFrom='today' の対照で、今日の雨の間に掘って濡れた鉱石の数 */
  private wetToday = 0;

  constructor(seed: number) {
    this.seed = seed;
    this.rng = mulberry32(seed);
    this.tiles = generateMap(this.rng);
    this.riftRng = mulberry32((seed ^ 0x9e3779b9) >>> 0);
    this.rules = { ...RULES };
  }

  get phase(): Phase {
    if (this.over) return 'cleared';
    return this.y === 0 ? 'shop' : 'mine';
  }

  /** 046: マス(x,y)に今日の雨が降っているか（地上と真ん中の列は降らない） */
  inRain(x: number, y: number): boolean {
    if (this.rainToday === null || y < 1 || bandOf(x) !== this.rainToday) return false;
    // 046 v0.2.0: 当たった樋のまわりは水が樋へ流れて泥にならない
    const r = this.rules.troughDry;
    if (r > 0) for (const d of this.dry) if (Math.abs(d.x - x) + Math.abs(d.y - y) <= r) return false;
    return true;
  }
  /** 046 v0.2.0: 今日当たった樋（そのまわりは泥にならない） */
  private dry: { x: number; y: number }[] = [];
  /** 046: (x,y)へ踏み入るのにかかるtick */
  private wadeTicks(x: number, y: number): number {
    return this.inRain(x, y) ? Math.max(1, this.rules.rainWalk) : 1;
  }
  /** 046: 泥の足踏み。踏み入れるならtrue（足踏みで終わったらfalse） */
  private wadeInto(x: number, y: number): boolean {
    const need = this.wadeTicks(x, y);
    if (need <= 1) return true;
    if (!this.wade || this.wade.x !== x || this.wade.y !== y) this.wade = { x, y, n: 0 };
    this.wade.n++;
    if (this.wade.n < need) {
      this.metrics.rainSlowTicks++;
      return false;
    }
    this.wade = null;
    return true;
  }
  /** 046: 今日・明日の雨 */
  rainOn(d: number): number | null {
    return rainAt(this.seed, d, this.rules);
  }

  /** 046: 新しい日。濡れた鉱脈が乾き、雨が降り出したら前の日の坑道の先に濡れた鉱脈が出る */
  private startDay(d: number): void {
    for (const w of this.wets) {
      const i = w.y * WIDTH + w.x;
      if (this.tiles[i] === TILE.WET) {
        this.tiles[i] = w.prev;
        this.metrics.wetDried++;
      }
      // v0.2.0 不具合修正: 濡れた鉱脈の上に割れ目が開いたまま日が変わると、割れ目が閉じた時に記録の無い濡れた鉱脈に戻って
      // 掘ると落ちていた（--wetFrom yesterday の対照で発生）。割れ目の戻り先を乾いた元の石にする
      else if (this.tiles[i] === TILE.RIFT) {
        for (const r of this.rifts) if (r.x === w.x && r.y === w.y && r.prev === TILE.WET) r.prev = w.prev;
      }
    }
    this.wets = [];
    this.wetToday = 0;
    this.dry = [];
    this.day = d;
    this.wade = null;
    this.rainToday = this.rainOn(d);
    // 046: 前の日に据えた樋は今日の雨にだけ効く（効いても効かなくても今日で外れる）
    const fresh = this.troughs.filter((t) => t.day === d - 1);
    this.troughs = this.troughs.filter((t) => t.day >= d);
    if (this.rainToday === null) return;
    this.metrics.rainDays++;
    if (this.rules.wetFrom === 'trough') {
      // 048 v0.2.0: 同じ帯の樋は据えた順に水を分け合う（k 本目は壁 troughWalls(k) 個）
      let k = 0;
      for (const t of fresh) {
        if (bandOf(t.x) !== this.rainToday) continue;
        this.dry.push({ x: t.x, y: t.y });
        const walls = troughWalls(k++, this.rules);
        if (walls > 0 && this.wetAround(t.x, t.y, walls)) this.metrics.troughsHit++;
      }
      return;
    }
    if (this.rules.wetFrom !== 'today') this.spawnWets(this.rainToday, (dd) => (this.rules.wetFrom === 'yesterday' ? dd === d - 1 : dd >= 0 && dd <= d - 1));
  }

  /** 046: 帯bandで、条件okの日に掘った床の塊（坑道）ごとに、その先に濡れた鉱脈を出す */
  private spawnWets(band: number, ok: (dd: number) => boolean): void {
    const ru = this.rules;
    const [x0, x1] = RAIN_BANDS[band];
    const inSet = (x: number, y: number) =>
      x >= x0 && x <= x1 && y >= 1 && y < DEPTH && this.tiles[y * WIDTH + x] === TILE.FLOOR && ok(this.dugDay[y * WIDTH + x]);
    const seen = new Uint8Array(WIDTH * DEPTH);
    const tips: { x: number; y: number; n: number }[] = [];
    let cells = 0;
    for (let y = 1; y < DEPTH; y++)
      for (let x = x0; x <= x1; x++) {
        if (seen[y * WIDTH + x] || !inSet(x, y)) continue;
        const q = [y * WIDTH + x];
        seen[q[0]] = 1;
        let tip = { x, y };
        for (let h = 0; h < q.length; h++) {
          const cx = q[h] % WIDTH;
          const cy = Math.floor(q[h] / WIDTH);
          if (cy > tip.y || (cy === tip.y && Math.abs(cx - 4) > Math.abs(tip.x - 4))) tip = { x: cx, y: cy };
          for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]]) {
            if (!inSet(nx, ny) || seen[ny * WIDTH + nx]) continue;
            seen[ny * WIDTH + nx] = 1;
            q.push(ny * WIDTH + nx);
          }
        }
        cells += q.length;
        if (q.length >= ru.wetMinCells) tips.push({ ...tip, n: q.length });
      }
    this.metrics.preppedCells += cells;
    tips.sort((a, b) => b.y - a.y || b.n - a.n);
    for (const t of tips.slice(0, ru.wetTunnelMax)) this.wetAround(t.x, t.y);
  }

  /** 046: 坑道の先(x,y)のまわりの壁（下・外側・内側・上の順）を最大 wetPerTunnel 個、濡れた鉱脈にする。1つでも出たらtrue */
  private wetAround(x: number, y: number, max = this.rules.wetPerTunnel): boolean {
    const ru = this.rules;
    const out = x < 4 ? -1 : 1;
    let made = 0;
    for (const [nx, ny] of [[x, y + 1], [x + out, y], [x - out, y], [x, y - 1]]) {
      if (made >= max) break;
      const v = this.tileAt(nx, ny);
      if (v < 0 || ny < 1 || v === TILE.FLOOR || v === TILE.CORE || v === TILE.RIFT || v === TILE.WET) continue;
      if (this.rifts.some((r) => r.x === nx && r.y === ny)) continue;
      this.wets.push({ x: nx, y: ny, value: wetValue(ny, v, ru), prev: v });
      this.tiles[ny * WIDTH + nx] = TILE.WET;
      made++;
    }
    if (made > 0) {
      this.metrics.wetTunnels++;
      this.metrics.wetSpawned += made;
    }
    return made > 0;
  }

  /** 046: 今いるマスに樋を据えられるか */
  canTrough(): boolean {
    const ru = this.rules;
    if (ru.wetFrom !== 'trough' || ru.weather <= 0) return false;
    if (this.y < ru.troughMinY || bandOf(this.x) < 0 || this.money < this.troughCostHere()) return false;
    if (this.troughs.filter((t) => t.day === this.day).length >= ru.troughMax) return false;
    // 048 v0.2.0: その帯の次の樋が壁を出さない（水を分け合いきった）なら据えられない
    if (troughWalls(this.troughs.filter((t) => t.day === this.day && bandOf(t.x) === bandOf(this.x)).length, ru) <= 0) return false;
    return !this.troughs.some((t) => t.x === this.x && t.y === this.y);
  }
  private todayBand(): [number, number] {
    return [0, 1].map((b) => this.troughs.filter((t) => t.day === this.day && bandOf(t.x) === b).length) as [number, number];
  }
  /** 048 v0.3.0: 今いるマスの帯に次の樋を据える値段 */
  private troughCostHere(): number {
    return troughCostAt(bandOf(this.x), this.todayBand(), this.rules);
  }
  private handleTrough(): void {
    this.digging = null;
    if (!this.canTrough()) return;
    const cost = this.troughCostHere();
    this.money -= cost;
    this.troughs.push({ x: this.x, y: this.y, day: this.day });
    this.metrics.troughsPlaced++;
    this.metrics.troughSpend += cost;
  }

  private get maxHp(): number {
    return BASE_HP + HP_PER_LEVEL * this.levels.hp;
  }
  private get drillPower(): number {
    return 1 + this.levels.drill;
  }
  private get maxCapacity(): number {
    return BASE_CAPACITY + CAPACITY_PER_LEVEL * this.levels.capacity;
  }
  /** 深さyで今1tickにたまる揺れ（支保Lv・核石の倍率込み、掘削の倍率は含まない） */
  private rateAt(y: number): number {
    return tremorRate(y, this.levels.brace) * (this.hasCore ? CORE_TREMOR_MULT : 1);
  }
  private get cargoValue(): number {
    return this.cargo.reduce((a, c) => a + c.value, 0);
  }
  /** 029: 楔の効き方（RULES.wedge）ごとの割れ目の寿命・同時数・開く確率の倍率 */
  private get riftLife(): number {
    return RIFT_LIFE + (this.rules.wedge === 'life' ? WEDGE_LIFE * this.levels.wedge : 0);
  }
  private get riftMax(): number {
    return RIFT_MAX + (this.rules.wedge === 'max' ? this.levels.wedge : 0);
  }
  private get riftChanceMult(): number {
    return this.rules.wedge === 'chance' ? 1 + 0.5 * this.levels.wedge : 1;
  }
  /** v0.3.0: 割れ目を掘ると抜ける揺れ（楔=reliefならLvごとに足す） */
  private get riftRelief(): number {
    return this.rules.riftRelief + (this.rules.wedge === 'relief' ? this.rules.wedgeRelief * this.levels.wedge : 0);
  }
  /** 035: マス(x,y)が固めた坑道か */
  isPacked(x: number, y: number): boolean {
    const k = this.rules.packSteps;
    return k > 0 && y > 0 && this.trod[y * WIDTH + x] >= k;
  }
  /** 035: 揺れtのときマス(x,y)に居て掘っていない（dig=falseの）／掘っている（dig=true）ときの固めの倍率。
   * v0.2.0: 揺れがpackCap以上なら効かない */
  private packMult(x: number, y: number, t = this.tremor, dig = false): number {
    if (!this.isPacked(x, y)) return 1;
    const cap = this.rules.packCap;
    if (cap > 0 && t >= cap) return 1;
    return dig ? this.rules.packDig : this.rules.packRate;
  }
  /**
   * 035 v0.2.0: (x,y)に(dx,dy)向きで踏み入った直後に、同じ向きへもう1マス走れるか。
   * (x,y)と次のマスがどちらも固めた坑道の床で、(x,y)が足場でなく、揺れがpackCap未満であること
   */
  dashOk(x: number, y: number, dx: number, dy: number): boolean {
    if (!this.rules.packGlide || !this.isPacked(x, y) || this.isScaffold(x, y)) return false;
    // 046: 雨の帯は走れない
    if (this.inRain(x, y) || this.inRain(x + dx, y + dy)) return false;
    // 揺れがpackCap以上の坑道は走れない（固めの効きは線の下の間だけ）
    if (this.rules.packCap > 0 && this.tremor >= this.rules.packCap) return false;
    const nx = x + dx;
    const ny = y + dy;
    return ny > 0 && this.tileAt(nx, ny) === TILE.FLOOR && this.isPacked(nx, ny);
  }
  /** 035 v0.2.0: 揺れtから経路ticksを歩いたときにたまる揺れ（固めはpackCapまで） */
  private walkTremor(ticks: { x: number; y: number }[]): number {
    let t = this.tremor;
    for (const c of ticks) t += this.rateAt(c.y) * this.packMult(c.x, c.y, t);
    return t - this.tremor;
  }
  private get packedCount(): number {
    const k = this.rules.packSteps;
    if (k <= 0) return 0;
    let n = 0;
    for (let i = WIDTH; i < this.trod.length; i++) if (this.trod[i] >= k) n++;
    return n;
  }
  /** 今の揺れのまま深さyに割れ目が開いたときの売値 */
  private riftValueHere(y: number): number {
    const ru = this.rules;
    return riftValue(y, this.tremor, ru, ru.wedge === 'steep' ? this.levels.wedge : 0);
  }

  tileAt(x: number, y: number): number {
    if (x < 0 || x >= WIDTH || y < 0 || y >= DEPTH) return -1;
    return this.tiles[y * WIDTH + x];
  }

  step(action: Action): void {
    if (this.over) return;
    this.tick++;

    if (action.type !== 'move' && action.type !== 'hoist') this.wade = null;
    switch (action.type) {
      case 'move':
        this.handleMove(action.dir, !!action.dash);
        break;
      case 'buy':
        this.handleBuy(action.item);
        break;
      case 'send':
        this.handleSend();
        break;
      case 'hoist':
        this.handleHoist(!!action.dash);
        break;
      case 'place':
        this.handlePlace();
        break;
      case 'trough':
        this.handleTrough();
        break;
      case 'wait':
        this.digging = null;
        break;
    }
    if (this.over) return;

    if (this.y > 0) {
      if (this.onScaffold() && !this.digging) {
        // 足場の上で掘らずにいる間は、揺れがたまらず下がっていく（途中の回収点）
        const before = this.tremor;
        this.tremor = Math.max(0, this.tremor - SCAFFOLD_RELIEF);
        if (before > this.tremor) {
          this.metrics.restTicks++;
          this.metrics.restRelief += before - this.tremor;
        }
      } else {
        const raw = this.rateAt(this.y) * (this.digging ? DIG_TREMOR_MULT : 1);
        // 035: 固めた坑道の上で掘っていない間は揺れずに歩ける（v0.2.0: 掘る間は×packDig、揺れがpackCap以上なら効かない）
        const mult = this.packMult(this.x, this.y, this.tremor, !!this.digging);
        const packed = mult < 1;
        const rate = raw * mult;
        if (packed) {
          this.metrics.packedTicks++;
          this.metrics.packSaved += raw - rate;
        }
        this.tremor = Math.min(TREMOR_CAP, this.tremor + rate);
      }
      if (this.hasCore) this.metrics.coreCarryTicks++;
      if (this.tremor >= this.rules.riftLine) this.metrics.overLineTicks++;
      this.updateRifts();
      // 乱数は地下にいる毎tick必ず1回引く（揺れに関わらず消費量を一定にして決定論の見通しを良くする）
      const roll = this.rng();
      if (roll < caveInProb(this.tremor)) this.caveIn();
    }
    this.closeRifts();
    // 046: 日の区切り（8日目の終わりで終了）
    if (this.tick % DAY_TICKS === 0) {
      if (this.tick >= DAYS * DAY_TICKS) this.over = true;
      else this.startDay(this.tick / DAY_TICKS);
    }
    this.updateScore();
  }

  /** 029: 注意線の上にいる間、近くの露出した壁に割れ目が開く */
  private updateRifts(): void {
    const ru = this.rules;
    if (!ru.rifts) return;
    if (ru.riftCeil > 0 && this.tremor > ru.riftCeil) {
      // v0.3.0: 揺れが上の線を越えると割れ目は崩れて閉じる
      for (const r of this.rifts) if (this.tiles[r.y * WIDTH + r.x] === TILE.RIFT) {
        this.tiles[r.y * WIDTH + r.x] = r.prev;
        this.metrics.riftsClosed++;
      }
      this.rifts = [];
      return;
    }
    // v0.2.0: 積荷に空きがある間だけ開く（満杯の帰り道に取れない割れ目が光らない）
    if (ru.riftNeedSpace && (this.cargo.length >= this.maxCapacity || this.hasCore)) return;
    const chance = riftChance(this.tremor, ru.riftLine, this.riftChanceMult);
    if (chance <= 0 || this.rifts.length >= this.riftMax) return;
    if (this.riftRng() >= chance) return;
    const cands: number[] = [];
    for (let y = Math.max(1, this.y - RIFT_RANGE); y <= Math.min(DEPTH - 1, this.y + RIFT_RANGE); y++) {
      for (let x = 0; x < WIDTH; x++) {
        if (Math.abs(x - this.x) + Math.abs(y - this.y) > RIFT_RANGE) continue;
        const t = this.tiles[y * WIDTH + x];
        if (t === TILE.FLOOR || t === TILE.CORE || t === TILE.RIFT) continue;
        if (this.digging && this.digging.x === x && this.digging.y === y) continue;
        // 掘った床に面した壁だけ（すぐ手が届く所に開く）
        const exposed = [[x, y - 1], [x, y + 1], [x - 1, y], [x + 1, y]].some(([ax, ay]) => this.tileAt(ax, ay) === TILE.FLOOR);
        if (exposed) cands.push(y * WIDTH + x);
      }
    }
    if (cands.length === 0) return;
    const i = cands[Math.floor(this.riftRng() * cands.length)];
    const x = i % WIDTH;
    const y = Math.floor(i / WIDTH);
    this.rifts.push({ x, y, closesAt: this.tick + this.riftLife, value: this.riftValueHere(y), prev: this.tiles[i] });
    this.tiles[i] = TILE.RIFT;
    this.metrics.riftsOpened++;
  }

  /** 時間切れの割れ目を閉じる（地上にいても時間は進む） */
  private closeRifts(): void {
    if (this.rifts.length === 0) return;
    this.rifts = this.rifts.filter((r) => {
      if (this.tick < r.closesAt) return true;
      if (this.tiles[r.y * WIDTH + r.x] === TILE.RIFT) {
        this.tiles[r.y * WIDTH + r.x] = r.prev;
        this.metrics.riftsClosed++;
      }
      return false;
    });
  }

  private handleMove(dir: Dir, dash = false): void {
    const [dx, dy] = dir === 'up' ? [0, -1] : dir === 'down' ? [0, 1] : dir === 'left' ? [-1, 0] : [1, 0];
    const nx = this.x + dx;
    const ny = this.y + dy;
    const t = this.tileAt(nx, ny);
    if (t < 0) {
      this.digging = null;
      return;
    }
    if (t === TILE.FLOOR) {
      this.digging = null;
      // 046: 雨の帯の床は泥（rainWalk tick かけて踏み入る）
      if (!this.wadeInto(nx, ny)) return;
      this.moveTo(nx, ny);
      // 035 v0.2.0: 固めた坑道の上は走れる（1tickで2マス）
      if (dash && this.dashOk(nx, ny, dx, dy)) {
        this.metrics.glides++;
        this.moveTo(nx + dx, ny + dy);
      }
      return;
    }
    this.wade = null;
    if (!this.digging || this.digging.x !== nx || this.digging.y !== ny) {
      const base = digTicks(t, ny, this.drillPower, this.rules);
      // 046: 雨の帯は掘るのも遅い
      const total = this.inRain(nx, ny) ? Math.ceil(base * this.rules.rainDig) : base;
      this.metrics.rainSlowTicks += total - base;
      this.digging = { x: nx, y: ny, remaining: total, total };
    }
    this.digging.remaining--;
    if (this.digging.remaining <= 0) {
      this.digging = null;
      this.finishDig(nx, ny, t);
      this.moveTo(nx, ny);
    }
  }

  /**
   * 巻き上げ機: 真上が掘った床なら、1tickで最大(1+Lv)マス上る（地上に着くか、真上が床でなくなったら止まる）。
   * v1初版は「縦の移動が自動で複数マス進む」方式だったが、縦穴の途中で横の鉱石へ曲がれず通り過ぎる
   * （人の操作でもボットでも同じ）問題があったため、明示的なアクションに分けた
   */
  private handleHoist(dash = false): void {
    this.digging = null;
    const steps = 1 + this.levels.winch;
    for (let i = 0; i < steps && this.y > 0; i++) {
      if (this.tileAt(this.x, this.y - 1) !== TILE.FLOOR) break;
      // 046: 雨の帯の縦穴は1段ずつ泥を踏む
      if (this.inRain(this.x, this.y - 1)) {
        if (i > 0 || !this.wadeInto(this.x, this.y - 1)) break;
        this.moveTo(this.x, this.y - 1);
        break;
      }
      this.moveTo(this.x, this.y - 1);
      if (this.onScaffold()) break; // 足場は踊り場: 巻き上げはそこで止まる
      // 035 v0.2.0: 固めた縦坑を走るなら1段ごとにもう1マス
      if (dash && this.y > 0 && this.dashOk(this.x, this.y, 0, -1)) {
        this.metrics.glides++;
        this.moveTo(this.x, this.y - 1);
        if (this.onScaffold()) break;
      }
    }
  }

  isScaffold(x: number, y: number): boolean {
    return this.scaffolds.some((sc) => sc.x === x && sc.y === y);
  }

  private onScaffold(): boolean {
    return this.y > 0 && this.isScaffold(this.x, this.y);
  }

  private handlePlace(): void {
    this.digging = null;
    if (this.y < SCAFFOLD_MIN_Y || this.scaffoldsHeld <= 0 || this.onScaffold()) return;
    this.scaffolds.push({ x: this.x, y: this.y });
    this.scaffoldsHeld--;
    this.metrics.scaffoldsPlaced++;
  }

  private finishDig(x: number, y: number, t: number): void {
    this.tiles[y * WIDTH + x] = TILE.FLOOR;
    this.dugDay[y * WIDTH + x] = this.day;
    if (t === TILE.WET) {
      // 046: 濡れた鉱脈（揺れボーナスは乗らない）
      const w = this.wets.find((e) => e.x === x && e.y === y)!;
      this.wets = this.wets.filter((e) => e !== w);
      this.metrics.wetMined++;
      if (this.cargo.length >= this.maxCapacity) return;
      this.cargo.push({ tile: TILE.WET, value: w.value, bonus: 0, wet: true });
      this.metrics.oreMined++;
      return;
    }
    if (t === TILE.RIFT) {
      const r = this.rifts.find((rf) => rf.x === x && rf.y === y)!;
      this.rifts = this.rifts.filter((rf) => rf !== r);
      if (this.cargo.length >= this.maxCapacity) return;
      // v0.3.0: 'dig'なら掘った瞬間の揺れで値が決まる（取りに行く間に落盤して揺れが下がれば安くなる）
      const value = this.rules.riftPriceAt === 'dig' ? this.riftValueHere(y) : r.value;
      this.cargo.push({ tile: TILE.RIFT, value, bonus: 0, rift: true });
      const relief = this.riftRelief;
      if (relief > 0) {
        const before = this.tremor;
        this.tremor = Math.max(0, this.tremor - relief);
        this.metrics.riftRelief += before - this.tremor;
      }
      this.metrics.riftsMined++;
      this.metrics.oreMined++;
      return;
    }
    if (!isOre(t)) return;
    if (t === TILE.CORE) {
      this.hasCore = true;
      this.metrics.oreMined++;
      return;
    }
    if (this.cargo.length >= this.maxCapacity) return; // 背負えない鉱石は砕けて失われる
    const base = ORE_VALUE[t];
    const bonus = Math.round(base * tremorBonus(this.tremor));
    // 046 対照（wetFrom='today'、045型）: 雨の間に雨の帯で掘った鉱石がその場で濡れた鉱脈になる（1日 wetTunnelMax×wetPerTunnel 個まで）
    const ru = this.rules;
    if (ru.wetFrom === 'today' && this.inRain(x, y) && this.wetToday < ru.wetTunnelMax * ru.wetPerTunnel) {
      this.wetToday++;
      this.metrics.wetSpawned++;
      this.metrics.wetMined++;
      this.cargo.push({ tile: t as TileId, value: base + bonus + wetValue(y, 0, ru), bonus, wet: true });
      this.metrics.oreMined++;
      return;
    }
    this.cargo.push({ tile: t as TileId, value: base + bonus, bonus });
    this.metrics.oreMined++;
  }

  private moveTo(x: number, y: number): void {
    const wasUnder = this.y > 0;
    this.x = x;
    this.y = y;
    if (y > 0) {
      // 035: 踏み入るたびに踏み固めがたまる
      const i = y * WIDTH + x;
      if (this.trod[i] < 255 && !(this.rules.packCalm > 0 && this.tremor >= this.rules.packCalm)) this.trod[i]++;
      if (this.rules.packSteps > 0 && this.trod[i] === this.rules.packSteps) this.metrics.packedMade++;
    }
    if (y > this.metrics.maxDepth) this.metrics.maxDepth = y;
    if (wasUnder && y === 0) this.arriveHome();
    if (!wasUnder && y > 0) this.basketsLeft = this.levels.basket;
  }

  private bank(entries: CargoEntry[], rate: number, riftRate = rate): number {
    let total = 0;
    let bonus = 0;
    for (const c of entries) {
      const r = c.rift ? riftRate : rate;
      total += Math.floor(c.value * r);
      bonus += Math.floor(c.bonus * r);
      if (c.rift) this.metrics.riftValueBanked += Math.floor(c.value * r);
      if (c.wet) this.metrics.wetValueBanked += Math.floor(c.value * r);
    }
    this.money += total;
    this.metrics.moneyEarned += total;
    this.metrics.tremorBonusEarned += bonus;
    return total;
  }

  private arriveHome(): void {
    this.metrics.trips++;
    if (this.cargo.length > 0) {
      this.bank(this.cargo, 1);
      this.metrics.peakTremorBanked = Math.max(this.metrics.peakTremorBanked, Math.round(this.tremor));
    }
    this.cargo = [];
    this.tremor = 0;
    this.hp = this.maxHp;
    if (this.hasCore) {
      // 046: 核石を持ち帰ってもゲームは続く（8日目の終わりまで。点は+CORE_BONUS）
      this.hasCore = false;
      this.money += ORE_VALUE[TILE.CORE];
      this.metrics.moneyEarned += ORE_VALUE[TILE.CORE];
      this.metrics.clearedTick = this.tick;
    }
  }

  private handleBuy(item: UpgradeId): void {
    this.digging = null;
    if (this.y !== 0) return;
    const def = UPGRADES.find((u) => u.id === item);
    if (!def) return;
    const cost = upgradeCost(def, this.levels[item], this.rules.costMult);
    if (cost === null || this.money < cost) return;
    this.money -= cost;
    this.levels[item]++;
    this.metrics.upgradesBought++;
    if (item === 'scaffold') this.scaffoldsHeld++;
    if (item === 'hp') this.hp = this.maxHp;
  }

  private handleSend(): void {
    this.digging = null;
    if (this.y === 0 || this.basketsLeft <= 0 || this.cargo.length === 0) return;
    const got = this.bank(this.cargo, this.rules.basketRate, Math.min(this.rules.riftBasketRate, this.rules.basketRate));
    this.metrics.basketsSent++;
    this.metrics.basketValue += got;
    this.metrics.peakTremorBanked = Math.max(this.metrics.peakTremorBanked, Math.round(this.tremor));
    this.cargo = [];
    this.basketsLeft--;
    // 籠を下ろす振動（v1で籠が代償なしに強すぎたため、揺れのダイヤルに代償を結びつけた）
    const before = this.tremor;
    // 046 v0.2.0: 雨の帯（泥の中）で籠を下ろすと揺れがさらに増える
    const extra = this.inRain(this.x, this.y) ? this.rules.rainBasketTremor : 0;
    if (extra > 0) {
      this.metrics.rainBasketTremor += extra;
      this.metrics.basketsInRain++;
    }
    this.tremor = Math.min(TREMOR_CAP, this.tremor + BASKET_TREMOR + extra);
    this.metrics.basketTremor += this.tremor - before;
  }

  private caveIn(): void {
    const damage = caveInDamageAt(this.y);
    const spillUnits = Math.floor(this.cargo.length / 3);
    const spilled = spillUnits > 0 ? this.cargo.splice(this.cargo.length - spillUnits, spillUnits) : [];
    const spilledValue = spilled.reduce((a, c) => a + c.value, 0);
    this.hp -= damage;
    this.tremor = Math.max(0, this.tremor - CAVEIN_RELIEF);
    this.digging = null;
    this.metrics.caveIns++;
    if (this.hasCore) this.metrics.coreCaveIns++;
    this.metrics.caveInDamage += damage;
    this.metrics.spilledValue += spilledValue;
    // 035: 落盤で近くの踏み固めが0に戻る（粘って崩した道は作り直し）
    const R = this.rules.packCollapse;
    let packedLost = 0;
    if (this.rules.packSteps > 0 && R >= 0) {
      for (let y = Math.max(1, this.y - R); y <= Math.min(DEPTH - 1, this.y + R); y++)
        for (let x = 0; x < WIDTH; x++) {
          if (Math.abs(x - this.x) + Math.abs(y - this.y) > R) continue;
          const i = y * WIDTH + x;
          if (this.trod[i] >= this.rules.packSteps) packedLost++;
          this.trod[i] = 0;
        }
    }
    this.metrics.packedLost += packedLost;
    let rescued = false;
    if (this.hp <= 0) {
      rescued = true;
      this.rescue();
    }
    this.lastCaveIn = { tick: this.tick, damage, spilledUnits: spillUnits, spilledValue, rescued, packedLost };
  }

  /** HP0: 地上へ引き上げられる。積荷（核石含む）は全損、所持金の15%を救助費として失う */
  private rescue(): void {
    this.metrics.rescues++;
    this.metrics.rescueLostValue += this.cargoValue;
    const fee = Math.floor(this.money * RESCUE_FEE_RATE);
    this.money -= fee;
    this.metrics.rescueFeesPaid += fee;
    this.cargo = [];
    if (this.hasCore) {
      this.metrics.coreLost++;
      this.hasCore = false;
      this.tiles[CORE_Y * WIDTH + CORE_X] = TILE.CORE; // 核石は元の場所へ落ちていく
    }
    this.x = START_X;
    this.y = 0;
    this.tremor = 0;
    this.hp = this.maxHp;
    this.metrics.trips++;
  }

  /** 掘った床だけを通って地上へ戻る最短経路（BFS） */
  returnPath(): { x: number; y: number }[] | null {
    if (this.y === 0) return [];
    return this.floorPath((_x, y) => y === 0);
  }

  /** 掘った床だけを通って一番近い足場へ行く最短経路（足場の上なら空配列、足場が無い・届かないならnull） */
  scaffoldPath(): { x: number; y: number }[] | null {
    if (this.scaffolds.length === 0) return null;
    if (this.onScaffold()) return [];
    return this.floorPath((x, y) => y > 0 && this.isScaffold(x, y));
  }

  private floorPath(isGoal: (x: number, y: number) => boolean): { x: number; y: number }[] | null {
    const start = this.y * WIDTH + this.x;
    const prev = new Int32Array(WIDTH * DEPTH).fill(-2);
    prev[start] = -1;
    const queue = [start];
    let head = 0;
    let goal = -1;
    while (head < queue.length) {
      const cur = queue[head++];
      const cx = cur % WIDTH;
      const cy = Math.floor(cur / WIDTH);
      if (cur !== start && isGoal(cx, cy)) {
        goal = cur;
        break;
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
        if (prev[ni] !== -2 || this.tiles[ni] !== TILE.FLOOR) continue;
        prev[ni] = cur;
        queue.push(ni);
      }
    }
    if (goal < 0) return null;
    const path: { x: number; y: number }[] = [];
    for (let c = goal; c !== start; c = prev[c]) path.push({ x: c % WIDTH, y: Math.floor(c / WIDTH) });
    return path.reverse();
  }

  private updateScore(): void {
    const m = this.metrics;
    m.score = m.moneyEarned + (m.clearedTick !== null ? CORE_BONUS : 0);
  }

  /** 046: 天気のHUD用 */
  private weatherState(): GameState['weather'] {
    const hidden = this.rules.weather === 2;
    const dugToday: [number, number] = [0, 0];
    for (let i = WIDTH; i < this.dugDay.length; i++) {
      if (this.dugDay[i] !== this.day || this.tiles[i] !== TILE.FLOOR) continue;
      const b = bandOf(i % WIDTH);
      if (b >= 0) dugToday[b]++;
    }
    return {
      mode: this.rules.weather,
      day: this.day,
      days: DAYS,
      dayTicksLeft: Math.max(0, (this.day + 1) * DAY_TICKS - this.tick),
      rainToday: this.rainToday,
      rainTomorrow: hidden || this.rules.weather === 3 ? null : this.rainOn(this.day + 1),
      forecastHidden: hidden,
      oddsTomorrow: this.rules.weather === 3 ? oddsAt(this.seed, this.day + 1, this.rules) : null,
      rainChance: this.rules.rainChance,
      bands: RAIN_BANDS.map((b) => [...b] as [number, number]),
      dugToday,
      wetFrom: this.rules.wetFrom,
      troughsToday: this.troughs.filter((t) => t.day === this.day).length,
      troughsTodayBand: [0, 1].map((b) => this.troughs.filter((t) => t.day === this.day && bandOf(t.x) === b).length) as [number, number],
      troughWallsNext: [0, 1].map((b) => troughWalls(this.troughs.filter((t) => t.day === this.day && bandOf(t.x) === b).length, this.rules)) as [number, number],
      troughDecay: this.rules.troughDecay,
      wetPerTunnel: this.rules.wetPerTunnel,
      troughMax: this.rules.troughMax,
      troughCost: this.rules.troughCost,
      troughCostNext: [0, 1].map((b) => troughCostAt(b, this.todayBand(), this.rules)) as [number, number],
      troughSplitCost: this.rules.troughSplitCost,
      troughMinY: this.rules.troughMinY,
      dry: this.dry.map((d) => ({ ...d })),
      troughDry: this.rules.troughDry,
    };
  }

  getState(): GameState {
    const path = this.returnPath();
    const stop = (x: number, y: number) => this.isScaffold(x, y);
    const glide = (x: number, y: number, dx: number, dy: number) => this.dashOk(x, y, dx, dy);
    const wade = (x: number, y: number) => this.wadeTicks(x, y);
    let estReturnTremor: number | null = null;
    let estReturnTicks: number | null = null;
    if (this.y > 0 && path) {
      // 1歩ごとに「今いるマスの深さ」の速さで揺れがたまる
      const ticks = returnTicksAlong(this.x, this.y, path, this.levels.winch, stop, glide, wade);
      estReturnTremor = Math.round(this.walkTremor(ticks) * 10) / 10;
      estReturnTicks = ticks.length;
    }
    let estScaffoldTremor: number | null = null;
    let nearestScaffoldY: number | null = null;
    const spath = this.y > 0 ? this.scaffoldPath() : null;
    if (spath) {
      const ticks = returnTicksAlong(this.x, this.y, spath, this.levels.winch, stop, glide, wade);
      estScaffoldTremor = Math.round(this.walkTremor(ticks) * 10) / 10;
      nearestScaffoldY = spath.length > 0 ? spath[spath.length - 1].y : this.y;
    }
    const shop: ShopItemState[] = UPGRADES.map((def) => ({
      id: def.id,
      name: def.name,
      desc: def.id === 'wedge' ? wedgeDesc(this.rules.wedge) : def.desc,
      level: this.levels[def.id],
      maxLevel: def.maxLevel,
      nextCost: upgradeCost(def, this.levels[def.id], this.rules.costMult),
    }));
    const r2 = (v: number) => Math.round(v * 100) / 100;
    return {
      tick: this.tick,
      phase: this.phase,
      over: this.over,
      player: {
        x: this.x,
        y: this.y,
        hp: this.hp,
        maxHp: this.maxHp,
        money: this.money,
        drillPower: this.drillPower,
        cargo: this.cargo.map((c) => ({ tile: c.tile, value: c.value })),
        cargoUnits: this.cargo.length,
        maxCapacity: this.maxCapacity,
        cargoValue: this.cargoValue,
        hasCore: this.hasCore,
        digging: this.digging ? { ...this.digging } : null,
        tremor: r2(this.tremor),
        tremorRate: r2(this.rateAt(this.y) * (this.digging ? DIG_TREMOR_MULT : 1) * this.packMult(this.x, this.y, this.tremor, !!this.digging)),
        onPacked: this.isPacked(this.x, this.y),
        packSteps: this.rules.packSteps,
        packRate: this.rules.packRate,
        packDig: this.rules.packDig,
        packCap: this.rules.packCap,
        packGlide: this.rules.packGlide,
        packedCells: this.packedCount,
        tremorBonus: r2(tremorBonus(this.tremor)),
        caveInChance100: r2(caveInChanceOver(this.tremor, 100)),
        caveInDamage: this.y > 0 ? caveInDamageAt(this.y) : 0,
        estReturnTremor,
        estReturnTicks,
        basketsLeft: this.y > 0 ? this.basketsLeft : this.levels.basket,
        sendRainTremor: this.inRain(this.x, this.y) ? this.rules.rainBasketTremor : 0,
        basketsMax: this.levels.basket,
        scaffoldsHeld: this.scaffoldsHeld,
        onScaffold: this.onScaffold(),
        estScaffoldTremor,
        nearestScaffoldY,
        overLine: this.y > 0 && this.tremor >= this.rules.riftLine,
        riftLine: this.rules.riftLine,
        riftChance: this.rules.rifts && this.y > 0 && !(this.rules.riftNeedSpace && (this.cargo.length >= this.maxCapacity || this.hasCore)) ? Math.round(riftChance(this.tremor, this.rules.riftLine, this.riftChanceMult) * 1000) / 1000 : 0,
        riftMax: this.rules.rifts ? this.riftMax : 0,
        riftRelief: this.rules.rifts ? this.riftRelief : 0,
        riftValueHere: this.rules.rifts && this.y > 0 && this.tremor >= this.rules.riftLine ? this.riftValueHere(this.y) : null,
      },
      map: {
        width: WIDTH,
        depth: DEPTH,
        tiles: this.tiles.slice(),
        trod: Array.from(this.trod),
        scaffolds: this.scaffolds.map((sc) => ({ ...sc })),
        rifts: this.rifts.map((r) => ({ x: r.x, y: r.y, closesAt: r.closesAt, value: this.rules.riftPriceAt === 'dig' ? this.riftValueHere(r.y) : r.value })),
        wets: this.wets.map((w) => ({ x: w.x, y: w.y, value: w.value })),
        dugDay: Array.from(this.dugDay),
        troughs: this.troughs.map((t) => ({ ...t })),
      },
      weather: this.weatherState(),
      lastCaveIn: this.lastCaveIn ? { ...this.lastCaveIn } : null,
      shop,
      metrics: { ...this.metrics },
    };
  }
}
