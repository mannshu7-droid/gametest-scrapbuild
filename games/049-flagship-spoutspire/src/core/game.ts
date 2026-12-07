import { mulberry32, randInt, type Rng } from './rng';
import {
  TILE,
  type Action,
  type Barricade,
  type Base,
  type Beam,
  type BeamWall,
  type BaseForecast,
  type DeathPhase,
  type Digging,
  type Dir,
  type Enemy,
  type EnemyType,
  type GameState,
  type Metrics,
  type Phase,
  type RiskEscalationBanner,
  type RescueReport,
  type RiskLevel,
  type ShopItemId,
  type ShopItemState,
  type TileId,
  type Turret,
} from './types';

// ---- ワールド定数（009/010/011と同一の横方向帯状フィールド構造を踏襲） ----
export const FIELD_WIDTH = 320;
export const LANE_COUNT = 5;
export const LENGTH = FIELD_WIDTH + 1;
export const BAND_SIZE = 40;
export const HOME_RADIUS = 3;
export const OUTPOST_RADIUS = 2;
export const OUTPOST_MIN_GAP = 50;
const SPAWN_Y = Math.floor(LANE_COUNT / 2);

// ---- 燃料・掘削（011を踏襲、数値も同一） ----
const PASSIVE_FUEL_DRAIN = 1;
const DIG_FUEL_COST = 1;
const FUEL_EMPTY_HP_DRAIN = 1.5;
const GAS_FUEL_DRAIN = 15;
const HAZARD_BASE_DMG = 12;
const HAZARD_DMG_PER_BAND = 2;
const UNSTABLE_TRIGGER_CHANCE = 0.35;
const TELEPORT_FUEL_COST = 25;

// ---- 揺れ（026新規、025-mining-tremorveinの「揺れ1本のダイヤル」を昼の遠征へ移植。resource='tremor'のときだけ使う） ----
// 024までの燃料は「帰れる／帰れない」の二値（燃料0でHP毎tick-1.5＝017と同じ崖）だった。揺れは拠点の外にいる間たまり続け、
// 高いほど掘った鉱石の売値が上がり（最大+60%）、同時に毎tick落盤しやすくなる。落盤はHPダメージ＋積荷の1/3を落とす部分損失で、
// HP0は即死ではなく救助（ホームへ運ばれ、積荷全損＋所持金の15%＋手当ての時間）。拠点に入ると揺れは0に戻る
export const TREMOR_CAP = 150;
export const TREMOR_BONUS_FULL_AT = 100;
/** 最寄りの拠点からの距離dで1tickにたまる揺れ = TREMOR_RATE_BASE + TREMOR_RATE_QUAD×(d/TREMOR_RATE_SCALE)² */
const TREMOR_RATE_BASE = 0.08;
const TREMOR_RATE_QUAD = 0.4;
const TREMOR_RATE_SCALE = 40;
/** 掘っているtickは揺れのたまる速さがこの倍率（025と同じ） */
const DIG_TREMOR_MULT = 1.5;
/** 支保（brace）1Lvあたりの揺れの減り（下限BRACE_MIN_MULT） */
const BRACE_REDUCTION = 0.1;
const BRACE_MIN_MULT = 0.4;
/** 落盤: 揺れがCAVEIN_THRESHOLDを超えた分に二乗で効く毎tickの確率（025と同じ式） */
const CAVEIN_THRESHOLD = 20;
const CAVEIN_COEF = 0.00035;
/** 落盤で揺れが収まる量・落とす積荷の割合・ダメージ（12＋距離×0.3、危険耐性が効く） */
const CAVEIN_RELIEF = 20;
const CAVEIN_DMG_BASE = 12;
const CAVEIN_DMG_PER_DIST = 0.3;
/** 毒ガスを掘ると揺れが上がる（燃料版の燃料-15の翻案） */
const GAS_TREMOR = 15;
/** 回廊の中で掘っている間・梁なしの塔のレーン（lane）の中では、揺れのたまる速さがこの倍率（燃料版の0.5/0.65と同じ） */
const WOVEN_TREMOR_MULT = 0.5;
const PATROL_TREMOR_MULT = 0.65;
export const RESCUE_DOWN_TICKS = 60;

/**
 * v2（サイクル32・2回目）の調整値。揺れ版だけに効く（燃料版＝024の対照群には一切触れない）。
 * 検証のためsimulateの`--tune key=value`で上書きできるよう1つのオブジェクトにまとめた。既定値は2回目の掃引で決めた値
 */
export const TUNE = {
  /**
   * v1重大#1: 救助費。v1は所持金の15%で、お金をすぐ使う遊び方には平均0〜13しか効かなかった。
   * v2は「その日（夜明けから）の稼ぎ×rescueDayRate＋その日の救助回数×rescueFeeStep」を取り、
   * 所持金が足りなければ借金（所持金が負）になる。借金の間は何も買えず、稼ぎはまず返済に回る。
   * 掃引の結果、お金はボットがすぐ使うので重さとしてはほぼ効かず（p01 score±5%）、段差は不採用（0）。
   * 「倒れるとその日の稼ぎの半分を失う」を見せるために率だけ残した
   */
  rescueDayRate: 0.5,
  rescueFeeStep: 0,
  /** 1なら救助費の段差を「その日（夜明けから）の救助回数」で数える（0なら通算。通算は借金が雪だるまになり p01 score −10794） */
  rescueStepDaily: 1,
  /**
   * v1重大#1(案D、2回目の掃引で追加): 救助隊はホームから出る。救助のたびにホームの耐久を
   * rescueHomeDmg×(その日の救助回数+1)削る（ホームの最大250、昼に最大60回復）。お金はボットがすぐ使うので効かず、
   * 唯一の敗北条件（ホーム陥落）に結びつけて「倒れ続けると負ける」を残す。0で無効。
   * 掃引の結果、ホームは昼に回復するため40でもp01の陥落2/40しか変わらず、不採用（0）
   */
  rescueHomeDmg: 0,
  /** v1重大#1(案B): 夜のフィールドで救助されたら、朝まで手当て（拠点の防衛に参加できない）。0なら昼と同じ60tick */
  rescueNightUntilDawn: 1,
  /**
   * v1重大#1(案E、2回目の掃引で採用候補): 救助の手当てを「次の夜明けまでの時間×rescueTimeLoss」にする（最低60tick）。
   * 1なら昼に倒れてもその日の残りと夜の防衛を失う。お金・ホームの耐久は使い切り・回復で吸収されたが、時間は取り戻せない
   */
  rescueTimeLoss: 1,
  /** v1重大#2: 揺れボーナスを拠点の外での撃破報酬にも乗せる（揺れが高い所の敵は報酬が高い）。0で鉱石だけ（v1） */
  killBonus: 1,
  /** v1重大#2: 揺れ100での最大ボーナス（v1は0.6） */
  bonusMax: 1.0,
  /** v1中#3: 梁なしの塔のレーン（lane）でも掘らずにいる間は揺れが毎tickこれだけ下がる（回廊1.5の弱い踊り場）。0でv1 */
  laneRelief: 0.3,
  /** v1中#4: 夕暮れ（夜の予告中）に積荷を抱えて拠点の外にいると揺れのたまる速さがこの倍率（v1は1.5） */
  duskMult: 2,
  /**
   * v2中#1（3回目）: 救助の手当て（次の夜明けまで）を「待たせる」のではなく、救助された同じstep()の中で
   * 夜明けまでの時間を一気に進めて「飛ばす」。失う時間・夜の防衛（塔だけで戦う）は待つ場合と1tickも違わない。
   * 人には待ち時間の代わりに「運ばれている間に起きたこと」の報告（rescueReport）を見せる。0なら2回目と同じ待ち
   */
  rescueSkip: 1,
  /**
   * v2中#2（3回目）: 帰着線の危険線・注意線（miningRisk=danger/caution、ゲージの赤線）。2回目は60/40。
   * 固定閾値の掃引で、慎重な5戦略（wall/p02/mason/spireAll/weave）の山は30、p01の山は45、60はどの戦略にも「損の側」だった。
   * 危険線＝攻める戦略の山（45）、注意線＝慎重な戦略の山（30）に揃え、ゲージの線が「ここから先は損」を指すようにした
   */
  dangerAt: 45,
  cautionAt: 30,
  /** v2中#2（3回目）: 落盤で落とす積荷の割合（1/3・1/6・0を掃引し、どの戦略もscore±3%で帰還点を動かさないので1/3のまま） */
  caveInSpill: 1 / 3,
  // ---- 028新規（027-emberstakeの「死の代わりに賭ける物」を昼の遠征へ）。`--preset 026`で全部026の値に戻る ----
  /**
   * 救助の形。1＝救助で失うのは「その遠征でまだ持ち帰っていない積荷」と揺れ（拠点に戻れば0になる倍率）だけ。
   * お金・時間（手当て）・ホームの耐久は失わない（027の形）。0＝026の救助（その日の稼ぎの半分＋次の夜明けまで手当て）
   */
  stakeRescue: 1,
  /** 揺れの凸の被ダメージ: 拠点の外で受けるダメージ×(1+(揺れ/dmgDiv)^dmgExp)。027の熱と同じ式。0で無効 */
  tremorDmg: 1,
  dmgDiv: 45,
  dmgExp: 2,
  /** 防具1Lvごとの被ダメージ係数（027の鎧と同じ0.88）。1なら防具を売らない */
  armorMult: 0.88,
  /**
   * 多芸は高くつく（027 v2）: 身体の強化（攻撃力・耐久・防具・機動力）は、その強化以外に持っている身体の強化の種類ごとに
   * 価格×typePenalty。道具（ドリル・支保・積載など）と拠点・塔の投資には掛からない。1で無効
   */
  typePenalty: 1.8,
  /**
   * 踏ん張り（027の火の加護）: 拠点の外でHPがgritFracを下回った瞬間、周り（半径2）の敵を押し返し、gritTicksの間は被ダメージ×gritDmgMult。
   * 027では1出撃に1度で上位の80〜95%の出撃で発動し、合図が希少でなかったため、回数を1日にgritPerDay回へ絞る（夜明けに戻る）。gritTicks=0で無効
   */
  gritFrac: 0.3,
  gritTicks: 30,
  gritDmgMult: 0.5,
  gritPerDay: 1,
  /** 塔の価値(1): 梁で編んだ回廊（踊り場）に入ると、使った踏ん張りを1日に1回だけ戻す。0で無効 */
  gritRefill: 1,
  /**
   * 塔の価値(2): 塔のパトロール圏（梁なしのレーン・梁の回廊）の中で倒れたら、抱えた積荷のこの割合は塔の見張りが拾って
   * ホームへ届ける（救助で失わない）。0で無効
   */
  coverKeep: 0.5,
  /**
   * v1重大#1(a)（2回目）: 塔の見張りが積荷を守る条件。0＝倒れた場所が圏内（v1）。1＝その遠征（拠点を出てから）で一度でも
   * 塔のパトロール圏（レーン・回廊）を通っていれば、どこで倒れても守る（見張りが遠征を見送った）。
   * v1では倒れる場所（遠い遠征先）と守る場所（拠点の近く）がずれ、守られた積荷は0〜16/ランだった
   */
  coverTrip: 1,
  /** v1重大#2（2回目）: 防具を多芸の代償の外に出す（1）。0ならv1と同じく身体の強化として×typePenalty */
  armorFree: 0,
  /** v1重大#2（2回目）: 防具の基本価格（v1・v2は20）。3回目: armorTower=1と組んで10（塔の無いbareは買えないので、安くしても支配が戻らない） */
  armorBase: 10,
  /**
   * v1重大#2（2回目）: 防具が減らすのは揺れの凸の部分だけ（1）。被ダメージ×(1+(揺れ/dmgDiv)^dmgExp×armorMult^Lv)。
   * 0ならv1と同じく被ダメージ全体×armorMult^Lv（揺れ0の拠点の近くでも効く＝ただの耐久強化）
   */
  armorConvex: 0,
  /**
   * v2重大#1（3回目）: 防具は塔の見張りの下でだけ効く（1）。拠点圏の中・塔のパトロール圏の中・その遠征で圏を通った後
   * （coverTripと同じ条件）でだけ被ダメージ×armorMult^Lv。塔が1本も無い間は防具を売らない。0ならv2と同じ（どこでも効く）。
   * v2の測定では、防具を安くして上限を動かすと恩恵が塔に払わないbareに集まり、全戦略に勝った
   */
  armorTower: 1,
  /**
   * v2重大#2（3回目）: 撃破の揺れボーナス（懸賞の上乗せ）は塔の見張りの下でだけ乗る（1）。条件はarmorTowerと同じ。
   * 0ならv2と同じ（どこでも乗る）。bareの稼ぎの中心は懸賞×揺れボーナス
   */
  killBonusTower: 1,
  /**
   * v1中#4（2回目）: 踏ん張りの受け止め。1なら、HP3割以上から一撃で3割を割る時、その一撃はHPをgritFrac/2より下げない
   * （凸の被ダメージで窓を飛び越えて倒れるのを防ぐ）。0ならv1
   */
  gritCatch: 1,
  /**
   * 拠点の外でプレイヤーが倒した敵の報酬（懸賞）を積荷に乗せる（027では撃破の残り火は奉納まで未確定だった）。
   * 0なら026と同じく即座にお金。026の撃破報酬が救助で失われなかったため、戦う遊び方には失う物がほぼ無かった（開発中の観察: bareの救助1回あたりの損失≒0）
   */
  killToCargo: 1,
  /** 安全地帯の上からは攻撃できない（027 v2）: 昼、拠点圏の中から拠点圏の外の敵は斬れない（夜のレイダーは今まで通り）。0で無効 */
  baseNoAttack: 1,
  // ---- 030新規（029-riftseamの「割れ目＝圧の逃げ道」）。`--preset 028`で全部0＝028 v0.3.0と同じ規則 ----
  /**
   * 割れ目: 昼の遠征中、帰着線（estTremorAtReturn）が注意線（cautionAt=30）を越えていて積荷に空きがある間だけ、
   * 近く（マンハッタン距離riftRange）の掘った道に面した壁に開き、riftLife tickで閉じて元の岩に戻る。1tickで掘れ（ドリル威力不要）、
   * 積荷に1つ乗り（売値は深さだけ＝riftBase×(1+バンド×0.12)、揺れボーナスなし）、**掘ると揺れがriftRelief抜ける**。0で無効
   */
  rifts: 1,
  /** 1tickに開く確率＝riftChanceBase＋riftChancePer×(帰着線−注意線)。029は0.04（本命の遠征は線の外に居る時間が短く、0.04では取り分15%） */
  riftChanceBase: 0.08,
  riftChancePer: 0.002,
  /** 同時に開いていられる数・開いている時間（tick）・開く範囲（029と同じ2・40・4） */
  riftMax: 2,
  riftLife: 40,
  riftRange: 4,
  /**
   * 割れ目の基本売値（バンド0）。v0.1〜0.2は35（取り分3〜4割の目安は山の手前で帰るボットで測っていた）。
   * 3回目（v2重大#3）: ボットの帰還線を山に揃えると慎重な型の取り分が49〜57%になったので20へ（34〜42%、160シード）。
   * 山（T35〜40）は動かず、慎重な型のscoreは−0〜3%（稼ぎの減りは強化を買う速さに出る）
   */
  riftBase: 20,
  /** 掘ると抜ける揺れ（029 v0.3.0と同じ10） */
  riftRelief: 10,
  /** 割れ目の売値のバンドごとの伸び（鉱石と同じ0.12）。0なら深さで変わらない */
  riftBandMult: 0.12,
  /**
   * 1なら割れ目は塔の見張りの下（拠点圏・塔の圏・その遠征で圏を通った後＝防具と同じ条件）でだけ開く。0ならどこでも。
   * 開発中の観察: どこでも開くと、線の外に長く居る攻勢（bare・pusher・p01）ほど割れ目を取り、遅延0でbareが5戦略に過半数で勝った（028は1〜2）
   */
  riftTower: 1,
  /**
   * 帰着線がこれ以上だと割れ目は開かない（開いている割れ目も閉じる）。0なら上限なし（v1）。
   * 2回目（v1重大#1）: 危険線45を既定に。割れ目は注意線と危険線の間（帰着線30〜45）だけの帯になり、帰還線45の攻勢も窓が慎重な型と同じ幅になる
   */
  riftCeil: 45,
  /**
   * 2回目（v1重大#1）: 1回の遠征で掘った割れ目の数kに応じて、抜ける揺れが riftRelief×riftReliefDecay^k に減る（拠点に戻るか救助で元に戻る）。
   * 1なら減らない（v1）。割れ目は「迷った時の逃げ道」で、「危険線まで粘り続ける燃料」にはしない
   */
  riftReliefDecay: 0.7,
  // ---- 032新規（031-propwayの支柱と「休み＝帰還の宣言」）。`--preset 030`で全部0＝030 v0.3.0と同じ規則 ----
  /**
   * 支柱: 拠点圏の外の掘った道に建て、その列の前後propSpan列（全レーン）を支える。支えの下では揺れのたまる速さ×propRateMult
   * （回廊・レーンの倍率とは小さい方を使う）。帰着線は同じ式で歩いた見積もりなので、支えた区間の帰り道は低く平らになる。0で無効
   */
  props: 1,
  propSpan: 2,
  propRateMult: 0.35,
  /**
   * 1なら支柱が軽くするのは拠点の方へ歩いている間（帰り道）の揺れだけ（031の帰り道のコストと同じ）。2は掘っていない間、0は常に。
   * 開発中の観察（20シード）: 0・2では戦っている間・割れ目の前の揺れまで下がり、揺れボーナス（撃破と鉱石の売値）と割れ目の窓が減って
   * 全戦略のscoreが−8〜−17%（無料・即時の支柱でも下がる）。支柱は「帰り道」だけに効かせる
   */
  propWalkOnly: 1,
  /** 費用＝propBase＋propStep×（立っている支柱の数）。完成時に払う。建てる時間はpropTicks */
  propBase: 8,
  propStep: 1,
  propTicks: 15,
  /** 支えの下で落盤すると、一番近い支柱がこの確率で折れる（031と同じ50%）。支柱専用の乱数を使う */
  propBreak: 0.5,
  /** 支えのない所（支柱・塔の圏の外）の落盤の確率の倍率（031 v2の×2）。1で無効（初版は1） */
  propCaveBare: 1,
  /**
   * 休み＝帰還の宣言（031 v2）: 回廊・塔のレーンで揺れが下がるのは**休んでいる（wait）時だけ**（030は歩いていても下がった）。
   * 休んで揺れが下がったら、その遠征ではもう掘れない（割れ目も開かない。拠点に戻るか救助で解ける）。
   * 帰着線は歩いて帰る見積もりなので、回廊で下がる分を先取りしない（031-final: 帰着線は上がる方向にだけ見積もる）。0で030と同じ
   */
  restCommit: 1,
  /** 割れ目を掘ったら帰還の宣言（その遠征ではもう鉱石を掘れない）。0で030と同じ */
  riftCommit: 0,
  /** 梁で編んだ回廊（woven）は足場: 中で休んでいる間、揺れが毎tickこれだけ下がる（025の足場と同じ1.5、v1までは定数）。2回目（v1中#6）で調整値に */
  corridorRelief: 1.5,
  /**
   * 2回目（v1重大#1・中#9）: 支えの下（支柱の5列）では、割れ目が帰着線≥注意線−propRiftFloorから開く（開く確率は注意線から測る）。
   * 0ならv1（どこでも注意線から）。浅く帰る型が自分で建てた区間にだけ割れ目の窓を下へ広げる
   */
  propRiftFloor: 8,
  /**
   * 2回目（v1重大#1）: 支柱の下で立ち止まる（wait、戦闘中でない）と1tickに最大HP×propHealだけ戻る（揺れは止まらずにたまる）。
   * 踊り場（回廊・レーン）の休みと違って帰還の宣言にならない。0なら無効（v1）
   */
  propHeal: 0,
  /**
   * 3回目（v2重大#1）: 無傷の帰還。拠点に積荷を入れた時のHPが最大HP×soundHp以上なら、その積荷の売値×(1+soundBonus)。
   * 下位の型（HP45%で早めに引くp02）の「早めに帰る」行動そのものに報酬を付ける（効き目を足すと上位の型の方が得をしたため）。0で無効（v2）
   */
  soundBonus: 0,
  soundHp: 0.4,
  /**
   * 3回目: 無傷の帰還1回ごとのscoreの直接加点（お金にしない＝強化に化けない）。0で無効。
   * 売値の上乗せ（soundBonus 0.1・0.2）は強化の購入に化け、攻勢の方が得をしてp02の順位を動かさなかった（40シード）。
   * 加点3でp02が遅延0の2位・reset 3秒の1位、5で全条件1位（40シード）。80シード×2組で2はp02が7勝（2位）、1.5は5〜7勝なので1.5
   */
  soundScore: 0,
  // ---- 034新規（033-spareglowの余熱・熱の盾・癒しは盾へ）。`--preset 032`で全部0＝032 v0.3.0と同じ規則（無傷の帰還1.5も戻る） ----
  /**
   * 余熱（揺れの持ち越し）: 拠点に入った瞬間、直前の揺れ×carryFrac×余力 を「余熱」として覚え、次に昼の遠征へ出た瞬間の揺れの初期値にする。
   * 余力＝clamp((入った時のHP割合−carryFloor)/(1−carryFloor), 0, 1)。揺れは報酬の倍率（鉱石・懸賞の揺れボーナス）と危険
   * （凸の被ダメージ・落盤・帰着線）の両方なので、持ち越すのは倍率と危険の両方。救助では0。点は足さない。carryFrac=0で032と同じ（毎回揺れ0から）
   */
  carryFrac: 0.8,
  carryFloor: 0.2,
  /**
   * 揺れの盾（033の熱の盾）: 踏ん張りの発動の瞬間に揺れのgritShed割を捨て、捨てた揺れ1につきgritShieldのHPを吸う盾に換える
   * （盾は拠点に入るか救助まで残る）。揺れが下がるので凸の被ダメージ・落盤も下がり、余熱と揺れボーナスは減る。0で無効（032の踏ん張りのまま）
   * 2回目（v1重大#2）: 既定で外した（v1は0.5・0.5・mendShield 1）。慎重な型の吸収は1ランに0〜4で、HPの割合で作る盾（shieldHp 0.15）もp01・pusherだけが使い罰を縮めなかった
   */
  gritShed: 0,
  gritShield: 0.5,
  /** 癒しは盾へ（033 v3）: その遠征で踏ん張りを使った後は、拠点の外の自然回復をHPでなく盾に足す（×mendShield）。0で無効 */
  mendShield: 0,
  /**
   * 034 2回目（v1重大#1(a)）: 割れ目の売値にも、持ち越した分（余熱で始めた揺れのうちまだ残っている分）の揺れボーナスを×riftGlowで乗せる。
   * 割れ目は稼ぎの3割で、v1の余熱は鉱石と塔の下の懸賞にしか乗らず上乗せが稼ぎの2%だった。既定1（v2）、0でv1
   */
  riftGlow: 1,
  /** 034 2回目（v1重大#2）: 揺れの盾を最大HPの割合で作る（踏ん張りの発動で最大HP×shieldHpの盾）。0ならv1（捨てた揺れ×gritShield） */
  shieldHp: 0,
  /** 034 2回目（v1中#3）: 余熱に使う揺れの上限。迷って注意線を越えて帰った分は持ち越さない。0で上限なし（v1） */
  glowCap: 0,
  /**
   * 034 2回目（v1重大#1、構造の案）: 1なら余熱は揺れを上げず、次の遠征の報酬（鉱石・懸賞・割れ目）すべてに
   * tremorBonusOf(余熱)×glowBonusMult の上乗せとして掛かる（倍率だけを持ち越し、危険は持ち越さない＝033の熱に近い）。0ならv1（揺れの初期値）
   */
  glowMode: 0,
  glowBonusMult: 1,
  /** 034 2回目: >0なら余熱を揺れに依らず glowHp×余力 にする（HPを残して帰ったこと自体を持ち越す）。0ならv1（揺れ×carryFrac×余力） */
  glowHp: 0,
  /**
   * 034 3回目（v2重大#2）: 0なら塔の下の懸賞（killBonus）には持ち越した分（余熱で始めた揺れのうちまだ残っている分）の揺れボーナスを乗せない
   * （懸賞の倍率は tremorBonusOf(揺れ)−tremorBonusOf(残っている余熱)）。1でv2（揺れ全体で倍率）
   */
  towerGlow: 1,
  /**
   * 034 3回目（v2重大#1）: >0なら余熱の余力をHPでなく遠征の短さで測る。余力＝clamp(1−この遠征で注意線の外で粘ったtick数/glowLinger, 0, 1)
   * （帰着線が注意線に届く前に帰れば1）。0ならv2（HPの余力）
   */
  glowLinger: 0,
  /**
   * 034 3回目（v2重大#1、もう1つの測り方）: >0なら余力＝clamp(glowTripLen/この遠征の長さ（拠点を出てからのtick数）, 0, 1)。
   * glowTripLenより短い遠征は余力1、長いほど小さい。glowLingerより優先。0ならv2（HPの余力）。
   * 3回目の既定150（15秒）: 80シード×2組×遅延0/reset 3秒で、reset 3秒の平均の罰 −3.0｜−2.7｜−2.6｜−3.1% → −2.1｜−1.6｜+0.1｜−1.3%、
   * pusherの罰が縮み、spireAllの遅延0の全勝が81〜160で崩れる（8｜6→5｜6）。p02は1勝のまま（救済にはならない）
   */
  glowTripLen: 150,
  /** 034 3回目（v2中#3）: 1なら割れ目への余熱（riftGlow）は余熱で始めた遠征の最初の割れ目だけ。0でv2（残っている間ずっと） */
  riftGlowFirst: 0,
  /** 3回目（v2中#5、spireAllの全勝の切り分け）: 1なら支えの下の割れ目の床は塔のパトロール圏の外だけ。0ならv2（どこでも） */
  propFloorOutside: 0,
  // ---- 036新規（035-trodwayの坑道の固め・走る・固めの上限を移植）。`--preset 034`で全部034 v0.3.0の値に戻る ----
  /** 掘った床のマスに踏み入った回数がこの値に届くと**固めた坑道**（拠点へ戻っても消えない＝遠征をまたぐ地形）。0で固めなし（034） */
  packSteps: 2,
  /** 固めた坑道の上で掘らずにいる間の揺れのたまる速さの倍率（帰着線の見積もりも同じ倍率） */
  packRate: 0.1,
  /** 落盤で、プレイヤーからマンハッタン距離この値以内の踏み固めが0に戻る（-1で崩れない） */
  packCollapse: 3,
  /** 固めの上限＝注意線（cautionAt）＋この値。揺れがそこ以上では固めも走るも効かない（035の「注意線+10」）。999で上限なし */
  packCapOver: 10,
  /** 1なら走る（move に run:true を付けると、固めた坑道から固めた坑道へ同じ向きにもう1マス＝1tickに2マス）。0で走れない */
  packRun: 1,
  /**
   * 036 1回目の1条件だけの試験（既定0）: 1なら割れ目の窓（帰着線が注意線以上）と危険線での閉じを、固めの割引を入れない帰着線で判定する。
   * 035の「割れ目帯の下限」の翻訳（034の割れ目は売値が深さで決まるので段差は無く、問題は固めで帰着線が下がり窓が閉じること）
   */
  riftRawEst: 0,
  /**
   * 036 1回目の対照（既定0）: 1なら固めの揺れ×packRateは拠点の方へ歩いている間（帰り道）だけ効く（032の propWalkOnly=1 と同じ形）。
   * 本命では揺れが報酬の倍率でもあるので、往きの揺れを割り引くと売値も割り引かれる。それを切り分ける
   */
  packHome: 0,
  /**
   * 036 2回目（v1致命#1）: 固めが何を割り引くか。0＝v1（固めた坑道の上で掘らずにいる間の揺れのたまる速さ×packRate＝売値の倍率・余熱の元・帰着線もまとめて下がる）、
   * 1＝落盤だけ（揺れも帰着線も普通にたまり、固めた坑道の上で掘らずにいる間の落盤の確率だけ×packCave＝「揺れずに歩ける」を「崩れずに歩ける」に読み替える）
   */
  packMode: 1,
  /** packMode=1 の落盤の確率の倍率（固めた坑道の上で掘らずにいる間） */
  packCave: 0.1,
  /**
   * 036 2回目（v1重大#2、上限の崖）: >0なら上限（packCap）から上限+packSlope までで割引を×packRate（packCave）→×1へ線形に戻す（坂）。
   * 走るは上限まで（坂の上では走れない）。0なら崖（v1）
   */
  packSlope: 0,
  /**
   * 036 3回目（v2重大#3 案(a)）: >0なら固めた坑道の上を拠点の方へ歩いている間（掘らずに）、揺れが packReliefBelow 未満なら毎tick −packRelief（弱い踊り場の帰り道）。
   * 帰着線の見積もりにも入る（帰り道で下がるのは本当なので）。0なら v2
   */
  packRelief: 0,
  /** 案(a)の効く上限（この揺れ未満で下がる）。0なら固めの上限（packCap＝注意線+packCapOver）と同じ */
  packReliefBelow: 0,
  /**
   * 036 3回目（v2重大#3 案(b)）: 1なら帰着線の見積もりに走りを入れる。固めた坑道が2マス続き、揺れが上限未満の所は1tickに2マス進む＝揺れのたまり半分。
   * v2までの見積もりは歩き前提で、走って帰れる慎重な型ほど早く帰りすぎていた。0なら v2
   */
  packRunEst: 0,
  /**
   * 036 3回目（v2重大#3 案(d)）: >0なら固めた坑道の上では割れ目の窓（帰着線≥注意線）が 注意線−packRiftFloor から開く。
   * 慎重な型はHPで早く帰り帰着線が注意線に届かない（窓の時間 p02 705tick、他の慎重な型 980〜1190）ので、育てた道の上で窓を下げる。0なら v2
   */
  packRiftFloor: 0,
  // ---- 038新規（037-tellstepの「大振りの予兆＋熱は振りを速める」を本命へ）。windupScale=0 で036 v0.3.0と同じ規則 ----
  /**
   * 038: 大振りの予兆（telegraph）。重兵（brute）だけ、プレイヤーに手が届いて攻撃できる時、すぐに打たずに足を止めて
   * windupBrute×windupScale tick 振りかぶる（揺れで短くなる、windupFor）。打つ瞬間にプレイヤーが「射程+strikeSlack」（チェビシェフ）の外にいるか
   * ダッシュの無敵中なら空振りになり、重兵は whiffStun tick 動かず打たない（隙）。点は足さない。0で036と同じ（手が届いた瞬間に当たる）
   */
  windupScale: 1,
  windupBrute: 16,
  /**
   * 打つ瞬間の判定の余裕（マス、チェビシェフ）。0＝隣の8マスから出れば空振り（v0.1.0）。
   * 2回目（v1重大#2）: 1＝5×5の外まで下がる（2歩）。格子は1歩1tickなので、1歩では打つ1tick前に気付けば必ずかわせた
   */
  strikeSlack: 1,
  whiffStun: 6,
  /**
   * 038: 揺れは振りを速める（037 v2の「熱は振りを速める」の翻訳）。予兆の長さ × (1 − heatHaste × min(1, 揺れ/hasteFull))。
   * 本命の揺れは注意線30・危険線45で帰るので、037の熱100に当たる「振りが最も速い揺れ」を hasteFull（既定60）に置く。
   * 2回目（v1重大#2）: hasteFull を危険線45へ（v0.1.0は60）。揺れ0で1.6秒、注意線30で0.9秒、危険線45以上で0.5秒。
   * 2マス下がるのに2tick要るので（予兆≧反応＋2tick）、反応0.3秒なら危険線まで、0.6秒なら揺れ約34まで、0.9秒なら約20までかわせる＝攻める揺れほど読めない
   * `--tune strikeSlack=0,hasteFull=60` で v0.1.0 と同じ規則
   */
  heatHaste: 0.7,
  hasteFull: 45,
  /**
   * 038 3回目（v2重大#2の候補）: 振りの速さを「この遠征でプレイヤーが倒した数」でも速める（037 の熱＝撃破で上がる、の翻訳）。
   * 0＝無効（v0.2.0）。>0 なら hasteKills 体で最速。揺れの割合 min(1, 揺れ/hasteFull) と撃破の割合 min(1, 撃破/hasteKills) の大きい方を使う。
   * 拠点圏に戻る・救助されると撃破数は0に戻る（攻めるほど次の振りが読みにくい＝読まずに殴る型にだけ時計がかかる）
   */
  hasteKills: 0,
  /**
   * 038 2回目（v1重大#3の候補）: 振りかぶりの間に寄る（037 v3 の windupCreep の翻訳）。0＝足を止める（v0.1.0）。
   * >0 なら振りかぶりの間も、手の外にいるプレイヤーへ moveCdMax/windupCreep tick ごとに1歩寄る
   */
  windupCreep: 0,
  /**
   * 038 2回目（v1重大#3の候補）: 振りかぶりの構え。振りかぶっている重兵へのプレイヤーの一撃 × windupGuard（1＝v0.1.0）。
   * 小さくすると「止まった重兵を先に殴り倒す」得が消え、下がって空振りさせてから隙（whiffStun）に殴るのが得になる
   */
  windupGuard: 1,
  /** 2回目: 空振りの隙の重兵へのプレイヤーの一撃 × stunPunish（1＝v0.1.0） */
  stunPunish: 1,
  // ---- 039新規（038-finalの提案(1)「HPを残して帰る」に価値を持たせる）。v0.1.0は既定で無効、
  // 2回目（v0.2.0）で D3＝(a)0.5＋(b)1.5＋(c)回復2・膝0.8・救助後HP5割 を既定に（v2レビュー）。`--preset 038`/`?preset=038` で038 v0.3.0と同じ規則 ----
  /** (a) 救助では抱えた積荷に加え、失った積荷×rescueBankMultを救助費として所持金から取る（払えなければ借金）。0で無効 */
  rescueBankMult: 0,
  /**
   * (b) HPが低いほど被ダメが増える: ×(1+hpDmgLow×(1−HP割合)^hpDmgExp)。0で無効。041 v1 では (a)(b) を外し (c) だけ残した（039-final の整理）。
   * 2回目（v1重大#1）: 外すと攻める型（pusher）が全勝したので、b だけ弱めて戻す（039 の 1.5 の半分の 0.75。039-final の「入れるなら弱めに」）。`--tune hpDmgLow=0` で v1
   */
  hpDmgLow: 0.75,
  hpDmgExp: 2,
  /** (c) 拠点での回復（1tickあたりHP）。038は4（100HPを2.5秒で全快＝ほぼ無料） */
  baseRegen: 2,
  /** (c) 傷が深いほど治りが遅い: HP割合がhealKnee未満なら回復×max(healFloor, HP割合/healKnee)。0で無効 */
  healKnee: 0.8,
  healFloor: 0.25,
  /** (c) 救助で運ばれた後のHP割合（038は1＝全快。救助が「無料の全快」にならないように下げる） */
  rescueHp: 0.5,
  /**
   * 039 3回目（v2重大#1の候補）: 傷が深いと積荷をこぼす。拠点の外でHP割合が woundBelow 未満の時に受けた被ダメージ1回ごとに、
   * 積荷の min(1, woundSpill × 被ダメージ/最大HP) を落とす（落盤のこぼれと同じく割れ目の取り分も同じ割合で減る）。
   * 救助以外で「低HPで粘る」に代償を付ける（点は足さない）。0で無効（v0.2.0）
   */
  woundSpill: 0,
  woundBelow: 0.3,
  // ---- 041新規（040-building-braidring の「地盤ごとの自由長の上限」と「梁の2役」を本命の塔へ）。`--preset 039` で 039 v0.3.0 と同じ規則 ----
  /**
   * 拠点の周りの区画（拠点ごと×レーンごと）の地盤。0＝全部土（上限4＝039と同じ）、1＝混在（拠点・レーンごとにシードで岩・土・湿地）、
   * 2＝全部岩、3＝全部湿地、4＝縞（レーン0,4 岩・1,3 土・2 湿地＝拠点の真ん中が柔らかい）
   */
  groundMode: 1,
  /** 地盤ごとの自由長の上限（040 と同じ 岩5・土4・湿地3） */
  slenderRock: 5,
  slenderSoil: 4,
  slenderMarsh: 3,
  /**
   * 梁の2役目（梁の柵）: 1なら、梁で編んだ塔群の回廊のレーン±beamWallReach では、夜のレイダーが拠点圏へ踏み込めず、
   * 拠点圏の外で止まってその群の最も高い梁を叩く（拠点は削られない）。0で039（梁は敵を止めない）
   */
  beamWall: 1,
  /** 梁の柵が回廊の外へ張り出すレーン数（1なら、レーン1〜3の塔を編むと0〜4の全レーンを塞ぐ） */
  beamWallReach: 1,
  /** 拠点に着いたレイダーの1打で所持金から失う額＝打撃×raidPlunder（040 の「荒らされた額」。梁の柵の値打ち）。0で039 */
  raidPlunder: 1,
  /**
   * 041 2回目: 荒らしの重さを、プレイヤーがその拠点圏にいない時だけ×raidAbsentMult にする（1で v1 と同じ）。
   * 拠点を空けて遠征に出る型ほど荒らされる＝塔を積まない攻める型への重し
   */
  raidAbsentMult: 1,
  /**
   * 041 3回目（v2重大#1の候補(ii)）: プレイヤーがその拠点圏にいる時の荒らしの重さ×raidHomeMult（1で v0.2.0 と同じ）。
   * 「拠点にいる（待つ）」ことに守りの値打ちを付ける。0なら拠点圏にいる間は荒らされない
   */
  raidHomeMult: 1,
  /**
   * 041 2回目: 1なら、柵で止められたレイダーは梁ではなく柵の杭（梁ごとの耐久、梁の耐久と同じ値）を叩き、杭が尽きるとその梁の柵だけ開く。
   * 梁は折れず塔は崩れない。杭は夜明けに戻る。0で v1（柵で止めた敵は梁を叩き、梁が折れると塔が崩れうる）。2回目（v1重大#2）で既定1
   */
  wallStakes: 1,
  /** 梁の耐久＝BEAM_HP＋beamHpPerLevel×梁の高さ（壁として叩かれるので高い梁ほど固い。0で039の12固定） */
  beamHpPerLevel: 3,
  /**
   * 043新規（042 の「夜ごとに来る辺が変わる」）: 夜のレイダーが湧くレーンの帯。0＝041（全レーン）、1＝固定（ラン中ずっと同じ帯）、
   * 2＝見える（夜ごとに sideChange の確率で帯が入れ替わり、昼の間に次の夜の帯が見える）。帯は 北＝レーン0〜1・南＝レーン3〜4
   */
  sideMode: 2,
  /** 043: 見える条件で、夜ごとに帯が入れ替わる確率（乱数の列は消費しないハッシュ） */
  sideChange: 0.5,
  /** 043（042 の梁の材）: 拠点ごとに梁を架けられる塔の組の数（同じ組の段違いの梁は1組と数える）。0＝無制限（041） */
  beamPairsPerBase: 1,
  /** 043: 梁で結べる塔のレーンの差の上限（0＝041 の BEAM_SPAN だけ）。1なら隣のレーンの塔どうしだけ */
  beamMaxDy: 1,
  /** 043（042 の梁を外す）: 外す作業の長さと、外した梁のお金の戻り（梁の費用×これ） */
  unbeamTicks: 20,
  unbeamRefund: 0.5,
  /**
   * 043（042 の内側の敵が塔を叩く）: 拠点圏に入ったレイダーの打撃は、その拠点で一番高い塔（高さ1以上）に当たり、
   * towerHits 回で1段崩す（拠点は削られず荒らしも無い）。塔が無ければ 041 と同じ。0で041
   */
  towerHits: 3,
  /**
   * 043: 帯を守る距離。夜のレイダーは目標の拠点圏の端から sideHold マス以内に来ると、今夜の帯の外にいれば先に帯のレーンへ寄る（床があれば）。
   * 掘った坑道の形でレーンがずれて、帯の外から拠点に入るのを減らす。0で寄らない
   */
  sideHold: 8,
  /**
   * 043 2回目（v1致命#1）: 梁を外した塔の「仮の支え」。外した梁の高さを unbeamGrace tick の間だけ支えとして残す
   * （その間に新しい梁を架ければ折れない、架けなければ猶予が切れた後に上限を超えた分が折れうる）。0で v0.1.0（すぐ支えが消える）。
   * 2回目の選別（20シード: 0・1700・3400・999999）で 999999（ラン中ずっと＝外しても足場は残り、柵だけが外れる）を既定にした
   */
  unbeamGrace: 999999,
  /**
   * 043 2回目（v1重大#2）: 1なら、塔を叩いたレイダーも 041 と同じく荒らす（打撃×raidPlunder を所持金から失う。拠点は削られない）。
   * 0で v0.1.0（塔を叩けば荒らしは無い＝塔が荒らしの盾）
   */
  towerHitPlunder: 1,
  /**
   * 043 2回目（v1重大#4）: 救助された日（夜明けから次の夜明けまで）は、拠点の荒らしが ×rescueRaidMult（運ばれる間は拠点を守れない）。1で v0.1.0。選別（1.5・2）で 1.5。
   * 3回目（v2重大#3）: 20シードで 2.5・3 を比べ pusher −0.8% だったが、80シード（1〜40）では 2.5 で pusher 4734→4804・p01 4411→4655 と
   * 逆に上がった（荒らしでお金が減るとボットの買い物が変わる、非単調）ので不採用。1.5 のまま
   */
  rescueRaidMult: 1.5,
  /**
   * 043 3回目（v2重大#1の候補(a)）: プレイヤーがその拠点圏にいる時に塔を叩いたレイダーの荒らし×towerHitHomePlunder（1で v0.2.0）。
   * 0なら「拠点で見張っていれば、塔が叩かれてもお金は取られない」
   */
  towerHitHomePlunder: 1,
  /**
   * 043 3回目（v2重大#1の候補(c)）: 叩かれた塔の高さ（叩かれる前）がこれ以下なら荒らさない（低い柵は人の手で守れる）。0で v0.2.0
   */
  towerHitLowFree: 0,
  /**
   * 045新規（044-building-rainring の昼に見える雨）: 天気。0＝雨なし（043 と同じ）、1＝雨が見える（昼に次の夜の雨の帯が見える）、
   * 2＝雨が見えない（対照: 雨は同じ夜に同じ帯へ降るが、降り出すまで予報が無い）。雨の列はシードのハッシュ（乱数の列は消費しない）
   */
  weather: 3,
  /** 045: 夜ごとに雨が降る確率（044 と同じ 0.75）。
   *  047 3回目（v2重大#2「全勝 3/4」）: 0.6。12戦略×80シード×2組（1〜80｜81〜160）で全勝 rain｜trough → なし｜rain（差 0.1%）、
   *  予報の値打ちは rain・trough・pusher・p01 が2組とも正のまま。上位5型が 1.6%（1〜80）・0.8%（81〜160）に並ぶ。
   *  同じ組で rainCheck 0.5・rainDrop 2 は rain の全勝が残った。`--preset 047v2`（rainChance 0.75）で v0.2.0 */
  rainChance: 0.6,
  /** 045: 雨の帯の数（帯は 北＝レーン0〜1・真ん中＝レーン2・南＝レーン3〜4 の3つ。044 の「4辺のうち2辺」に当たる） */
  rainSides: 2,
  /** 045: 雨の夜、雨の帯のレーンに立つ塔の自由長の上限（地盤の上限と小さい方。044 と同じ 3） */
  rainLimit: 3,
  /** 045: 雨で折れた塔が残す自由長（支えの高さ＋max(0, rainLimit−rainDrop)）。99＝支え（梁か足場）の高さまで崩れる（044 と同じ） */
  rainDrop: 99,
  /** 045: 日暮れ（夜の始まり）に、雨で上限を超えた塔が折れる確率＝min(1, rainCheck×超えた段)。1＝超えていれば必ず折れる（044 と同じ）。0＝判定なし */
  rainCheck: 1,
  /** 045: 雨は日暮れの rainRoadLead tick 前から遠征の道（雨の帯のレーン）に降り出す（夜の間も降る）。
   *  v0.1.0 の選別（20シード）: 300（×2）では雨の道で足止めされるのが 56〜133 tick/ラン と小さく道が効かないので 600 */
  rainRoadLead: 600,
  /** 045: 雨の降るレーンで積荷を抱えて床を歩くと、1マスに rainMoveTicks tick かかる（走れない）。1＝遅くならない。v0.1.0 の選別で 2→3 */
  rainMoveTicks: 1,
  /** 045 2回目（v1重大#2の候補）: 1＝拠点圏の中は雨でも歩く速さが落ちない（屋根の下）。0で v0.1.0。v0.2.0 の選別（20シード×4案）で 1 */
  rainHomeFree: 1,
  /** 045 2回目（v1重大#1の候補(a)）: 雨の降るレーンのタイルを掘ると、掘る1手に rainDigTicks tick かかる。1＝遅くならない（v0.1.0）。v0.2.0 で 3 */
  rainDigTicks: 1,
  /** 045 2回目（v1重大#1の候補(b)）: 雨の降るレーンで掘った鉱石・割れ目の売値に ×(1+rainOreBonus)（濡れた鉱脈）。0で v0.1.0。v0.2.0 で 0.5 */
  rainOreBonus: 0,
  /** 045 3回目（バグ修正の切り替え）: 1＝揺れ版（既定の遊び方）でも鉱石に濡れた鉱脈の上乗せが付く。
   *  v0.2.0 は揺れ版の鉱石の分岐に上乗せが無く、割れ目だけに付いていた（0＝v0.2.0 の動き）。v0.3.0 で 1 */
  rainOreTremor: 1,
  /** 045 3回目（v2重大#1の候補）: 1日に濡れた鉱脈の上乗せが付く数（鉱石＋割れ目）。0＝上限なし。掘る量でなく「雨の帯へ行ったか」に比例させる。
   *  v0.3.0 の選別（20シード×7案→80シード×3案、見える）: 修正＋上限なし（pusher 1位 4545・差0.2%）、掘る×4（pusher 全勝 差2.2%）に対し、修正＋上限4 は rain 4510・weave・shift・pusher が 1% に並ぶので 4 */
  rainOreCap: 4,
  // ---- 047新規（046-mining-rainshaft の樋を本命の遠征へ）。遠征の雨の道（rainMoveTicks 3・rainDigTicks 3・rainOreBonus 0.5）は外した＝上の3つを 1・1・0 に。
  //      `--preset 045`（PRESET_045）で 045 v0.3.0 と同じ規則 ----
  /** 047: 1＝樋あり。昼（今夜の雨が道に降り出すまで）に拠点圏の外の掘った道で T＝樋を据えると、今夜その帯に雨が降れば翌朝まわりの壁が濡れた鉱脈になる。0＝樋なし（045） */
  troughMode: 2,
  /** 049新規（048-mining-oddshaft の確率つきの予報）: 予報の見込みの段＝「乾く帯の当たる確率」oddsMin＋oddsStep×k（k＝0〜oddsCount−1、既定 0.4〜0.8 の5段）。夜ごとに1つ（シードのハッシュ）。
   *  見込み L の夜は、乾く（雨の降らない）帯の1番手に L、2番手に (1−L)×2/3、3番手に (1−L)/3（較正済み）。帯ごとの「雨なら降る%」は 1−それ */
  oddsMin: 0.4,
  oddsStep: 0.1,
  oddsCount: 5,
  /** 049新規: 塔の樋（troughMode 2）1つ目が雨の上限に足す段。同じ拠点・同じ帯の k 本目（0始まり）は floor(towerTroughLift − k×troughDecay)（0 なら据えられない） */
  towerTroughLift: 2,
  /** 049新規（048 v0.3.0 と同じ 0.5）: 同じ拠点・同じ帯の樋は水を分け合う（2・1・1・0） */
  troughDecay: 0.5,
  /** 049 v0.3.0新規: 今夜その塔の帯に雨が降り、塔に樋が据えてあれば（当たり）、その夜の塔の射程に足す（0＝なし＝v0.2.0）。
   *  当たりと外れの差（賭け金）を広げる。v0.3.0 の選別（30シード×4型）で lift 3（岩の上限5に lift 2 で届くので変化なし）・¥45＋lift 3（予報の値打ちが消える）・
   *  射程+2（rain・shift の予報の値打ちが負）・射程+2＋¥60 より、射程+1（ボットは1段¥30と見積もる）を採用。`--preset 049v2` で 0 */
  troughRange: 1,
  /** 049新規（048 v0.3.0 と同じ¥30）: その日、同じ拠点のもう1つの帯に樋があると、この帯の樋の値段（0 で troughCost のまま） */
  troughSplitCost: 60,
  /** 047: 1日に据えられる樋の数（046 v0.2.0 と同じ3） */
  troughMax: 3,
  /** 047: 樋1つの値段（046 と同じ¥20。お金から払う＝score から引かれる）。
   *  049 v0.2.0: ¥50（v1 の¥20 は守る段より安く「折れる塔には全部」が正解で予報が読まれなかった。30シード選別で ¥40・¥50・¥60 から、
   *  確率つき−見えない が rain・trough で正の¥50。見えない時の見込み40%では期待値が値段を下回り、確率つきの強い帯だけ超える）。`--preset 049v1` で¥20・¥30 */
  troughCost: 50,
  /** 047: 樋1つで濡れる壁の数（まわり2マス以内の掘れる壁を、坑道の先から順に最大N個。046 と同じ3） */
  wetPerTunnel: 3,
  /** 047: 樋を据えられる一番近い列（ホームから。拠点圏の中は据えられない） */
  troughMinX: 10,
  /** 047: 濡れた鉱脈の売値＝wetBase×(1+バンド×0.12)（元が鉱石ならその売値も足す。揺れのボーナスは乗らない）。
   *  v1 の選別（20シード）: 30 は見えない時の pusher が全勝・予報の値打ち pusher −213 で 20 のまま */
  wetBase: 20,
  /** 047（046 の rainBasketTremor 相当）: 雨の翌日、昨夜雨の降った帯のレーンは濡れていて揺れのたまる速さ×(1+rainTremor)。
   *  当たった樋のまわり troughDry マス以内は濡れない（水が樋へ流れる＝構えた場所が翌日の晴れた足場）。0＝無効。
   *  v1 の選別（20シード×4案→80シード×2案、見える・見えない split）: 0.3 は予報の値打ちが pusher −165（見えない時に樋を多く張る pusher が1位・全勝）、
   *  0.6 は pusher +305・rain +246・shift +127・p01 +47 で上位3型が正、pusher 平均2位 → 0.6 */
  rainTremor: 0.6,
  /** 047: 当たった樋のまわりで濡れない範囲（マンハッタン距離。046 と同じ2） */
  troughDry: 2,
  /** 047 2回目（v1重大#1の候補）: 1＝濡れた鉱脈は掘った瞬間にお金になる（積荷に乗らない＝持ち帰らなくてよい・積荷の空きを食わない）。0＝v0.1.0（積荷に1つ） */
  wetCash: 0,
  /** 047 3回目（v2重大#1の候補「樋が時間か道筋を返す」）: 当たった樋の乾いた足場（troughDry 以内）では揺れのたまる速さ×(1−dryTremor)（晴れの日より軽い）。0＝無効 */
  dryTremor: 0,
  /** 047 3回目（同）: 1＝当たった樋のレーンは拠点から樋の先 troughDry まで丸ごと乾く（水が樋へ流れる＝濡れた帯を抜ける帰り道）。0＝無効 */
  dryLane: 0,
  /** 047 3回目（同）: 濡れた鉱脈を掘ると揺れが wetCalm 下がる（水が揺れを鎮める）。0＝無効 */
  wetCalm: 0,
  /** 047 3回目（同）: 当たった樋のそば（troughRestR 以内）で掘らずにいる間、揺れが1tickに troughRest 下がる（回廊の踊り場と同じ形）。0＝無効 */
  troughRest: 0,
  troughRestR: 1,
};
/** 047: 樋のまわりで濡れる壁を探す順（坑道の先が先） */
const TROUGH_OFFSETS: [number, number][] = [[1, 0], [2, 0], [0, -1], [0, 1], [1, -1], [1, 1], [-1, 0], [0, -2], [0, 2], [-1, -1], [-1, 1], [-2, 0]];
/** 047新規: `--preset 045`（045-flagship-rainvent v0.3.0 と同じ規則＝樋なし・雨の道あり） */
export const PRESET_045: Partial<typeof TUNE> = {
  troughMode: 0,
  rainChance: 0.75,
  rainMoveTicks: 3,
  rainDigTicks: 3,
  rainOreBonus: 0.5,
  rainTremor: 0,
};
/** 049新規: `--preset 047`（047-flagship-troughvent v0.3.0 と同じ規則＝遠征の樋・雨が見える） */
export const PRESET_047: Partial<typeof TUNE> = {
  troughMode: 1,
  weather: 1,
  troughCost: 20,
  troughSplitCost: 30,
  troughRange: 0,
};
/** 049 3回目: `--preset 049v2`（049 v0.2.0 と同じ規則＝当たった樋の射程なし） */
export const PRESET_049V2: Partial<typeof TUNE> = {
  troughRange: 0,
};
/** 049 2回目: `--preset 049v1`（049 v0.1.0 と同じ規則＝樋¥20・2帯目¥30） */
export const PRESET_049V1: Partial<typeof TUNE> = {
  troughCost: 20,
  troughSplitCost: 30,
  troughRange: 0,
};
/** 047 3回目: `--preset 047v2`（047 v0.2.0 と同じ規則＝雨の確率 0.75） */
export const PRESET_047V2: Partial<typeof TUNE> = {
  rainChance: 0.75,
};
/** 045新規: `--preset 043`（043-flagship-shiftvent v0.3.0 と同じ規則＝雨なし） */
export const PRESET_043: Partial<typeof TUNE> = {
  weather: 0,
};
/** 045: 雨の帯（0＝北 レーン0〜1、1＝真ん中 レーン2、2＝南 レーン3〜4） */
export const RAIN_LANES: [number, number][] = [
  [0, 1],
  [2, 2],
  [3, 4],
];
export function rainZoneOfLane(y: number): number {
  return y <= 1 ? 0 : y === 2 ? 1 : 2;
}
/** 045: n 番目の夜（0始まり）の雨の帯（無ければ空）。乱数の列を消費しない（シードのハッシュ）。weather 0 では空 */
export function rainAt(seed: number, n: number): number[] {
  if (TUNE.weather <= 0) return [];
  const u = groundHash(seed, 5000, n) % 10000;
  if (u >= TUNE.rainChance * 10000) return [];
  const k = Math.max(1, Math.min(3, Math.round(TUNE.rainSides)));
  const first = groundHash(seed, 6000, n) % 3;
  if (k === 1) return [first];
  if (k === 3) return [0, 1, 2];
  const second = (first + 1 + (groundHash(seed, 7000, n) % 2)) % 3;
  return [first, second].sort((a, b) => a - b);
}
/**
 * 049新規: n 番目の夜の確率つきの予報。帯ごとの「雨なら降る確率」[北, 真ん中, 南]（3つの合計は2＝雨は2つの帯に降る）。
 * 実際の雨（rainAt）と同じハッシュの列を使い、乱数の列は消費しない。雨の降らない夜にも同じ形の予報が出る（降るかどうかは分からない）。
 * 較正: 乾く帯 d（雨の夜は実際の乾く帯、雨なしの夜はハッシュで一様に選んだ帯）を、見込み L の段の1〜3番手のどこに置くかを L・(1−L)×2/3・(1−L)/3 で選ぶ
 */
export function rainOddsAt(seed: number, n: number): [number, number, number] {
  const L = TUNE.oddsMin + TUNE.oddsStep * (groundHash(seed, 9100, n) % Math.max(1, TUNE.oddsCount));
  const zones = rainAt(seed, n);
  const d = zones.length === 2 ? [0, 1, 2].find((z) => !zones.includes(z))! : zones.length === 0 ? groundHash(seed, 9200, n) % 3 : -1;
  if (d < 0) return zones.length === 3 ? [1, 1, 1] : ([0, 1, 2].map((z) => (zones.includes(z) ? 1 : 0)) as [number, number, number]);
  const w = [L, ((1 - L) * 2) / 3, (1 - L) / 3];
  const u = (groundHash(seed, 9300, n) % 100000) / 100000;
  const rank = u < w[0] ? 0 : u < w[0] + w[1] ? 1 : 2;
  const others = [0, 1, 2].filter((z) => z !== d);
  if (groundHash(seed, 9400, n) % 2) others.reverse();
  const order: number[] = [];
  let oi = 0;
  for (let r = 0; r < 3; r++) order.push(r === rank ? d : others[oi++]);
  const out: [number, number, number] = [0, 0, 0];
  for (let r = 0; r < 3; r++) out[order[r]] = Math.round((1 - w[r]) * 1000) / 1000;
  return out;
}
/** 045: 日暮れの雨の折れの判定に使うハッシュの一様乱数（0〜1、乱数の列を消費しない） */
export function rainRoll(seed: number, n: number, id: number): number {
  return (groundHash(seed, 8000 + n, id) % 100000) / 100000;
}
/** 043新規: `--preset 041`（041-flagship-braidvent v0.3.0 と同じ規則＝帯なし・梁の組の上限なし・塔を叩かない） */
export const PRESET_041: Partial<typeof TUNE> = {
  sideMode: 0,
  beamPairsPerBase: 0,
  beamMaxDy: 0,
  towerHits: 0,
  sideHold: 0,
  unbeamGrace: 0,
  towerHitPlunder: 0,
  rescueRaidMult: 1,
  towerHitHomePlunder: 1,
  towerHitLowFree: 0,
  weather: 0,
};
/** 041新規: `--preset 039`（039-flagship-hpvent v0.3.0 と同じ規則＝(a)(b)あり・全部土・梁は壁にならない） */
export const PRESET_039: Partial<typeof TUNE> = {
  rescueBankMult: 0.5,
  hpDmgLow: 1.5,
  groundMode: 0,
  beamWall: 0,
  beamHpPerLevel: 0,
  raidPlunder: 0,
  raidAbsentMult: 1,
  raidHomeMult: 1,
  wallStakes: 0,
  sideMode: 0,
  beamPairsPerBase: 0,
  beamMaxDy: 0,
  towerHits: 0,
  unbeamGrace: 0,
  towerHitPlunder: 0,
  rescueRaidMult: 1,
  towerHitHomePlunder: 1,
  towerHitLowFree: 0,
  weather: 0,
};
export type Ground = 'rock' | 'soil' | 'marsh';
const GROUND_ORDER: Ground[] = ['rock', 'soil', 'marsh'];
export function slenderOfGround(g: Ground): number {
  return g === 'rock' ? TUNE.slenderRock : g === 'marsh' ? TUNE.slenderMarsh : TUNE.slenderSoil;
}
/** 乱数の列を消費しない地盤の抽選（シード・拠点のx・レーンのハッシュ）。同じシードなら毎回同じ */
function groundHash(seed: number, baseX: number, lane: number): number {
  let h = Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(baseX + 7, 0x85ebca77) ^ Math.imul(lane + 3, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}
export function groundOf(seed: number, baseX: number, lane: number): Ground {
  const m = TUNE.groundMode;
  if (m === 2) return 'rock';
  if (m === 3) return 'marsh';
  if (m === 4) return lane === 2 ? 'marsh' : lane === 1 || lane === 3 ? 'soil' : 'rock';
  if (m === 1) return GROUND_ORDER[groundHash(seed, baseX, lane) % 3];
  // 043: 辺ごと（北＝レーン0〜1・真ん中＝レーン2・南＝レーン3〜4 に岩・土・湿地を1つずつ、シードで並べ替え。全拠点で同じ）
  if (m === 5) return GROUND_ORDER[SIDE_PERMS[groundHash(seed, 3000, 0) % 6][lane <= 1 ? 0 : lane === 2 ? 1 : 2]];
  return 'soil';
}
const SIDE_PERMS = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];
/** 043: 帯（0＝北 レーン0〜1、1＝南 レーン3〜4）のレーン */
export const SIDE_LANES: [number, number][] = [
  [0, 1],
  [3, 4],
];
/** 043: n 番目の夜（0始まり）に来る帯。乱数の列を消費しない（シードのハッシュ）。sideMode 0 では -1 */
export function sideAt(seed: number, n: number): number {
  if (TUNE.sideMode <= 0) return -1;
  let side = groundHash(seed, 1000, 0) % 2;
  if (TUNE.sideMode === 1) return side;
  for (let i = 1; i <= n; i++) if (groundHash(seed, 2000, i) % 1000 < TUNE.sideChange * 1000) side = 1 - side;
  return side;
}
/** 039 2回目: `--preset 038`（038-tellvent v0.3.0と同じ回復と救助＝候補a/b/cを全部無効）。ボットは拠点で待たない（departHp 0） */
export const PRESET_038: Partial<typeof TUNE> = {
  rescueBankMult: 0,
  hpDmgLow: 0,
  hpDmgExp: 2,
  baseRegen: 4,
  healKnee: 0,
  healFloor: 0.25,
  rescueHp: 1,
  woundSpill: 0,
  woundBelow: 0.3,
};
/** 036 2回目: `--preset v1`（036 v0.1.0と同じ規則）。固めは揺れのたまる速さ×0.1、上限40の崖 */
export const PRESET_V1: Partial<typeof TUNE> = {
  packMode: 0,
  packCapOver: 10,
  packSlope: 0,
};
/** 036新規: `--preset 034`（034-glowvent v0.3.0と同じ規則）。固めと走るを外す */
export const PRESET_034: Partial<typeof TUNE> = {
  packSteps: 0,
  packRun: 0,
  riftRawEst: 0,
  packHome: 0,
  packMode: 0,
  packSlope: 0,
};
/** `--preset 026`（026-tremorspire v0.3.0と同じ規則）で上書きする値。対照群として同じコードに残す */
export const PRESET_026: Partial<typeof TUNE> = {
  carryFrac: 0,
  gritShed: 0,
  mendShield: 0,
  soundScore: 0,
  stakeRescue: 0,
  tremorDmg: 0,
  armorMult: 1,
  typePenalty: 1,
  gritTicks: 0,
  gritRefill: 0,
  coverKeep: 0,
  baseNoAttack: 0,
  killToCargo: 0,
  coverTrip: 0,
  armorFree: 0,
  armorBase: 20,
  armorConvex: 0,
  gritCatch: 0,
  armorTower: 0,
  killBonusTower: 0,
  rifts: 0,
  props: 0,
  restCommit: 0,
  riftCommit: 0,
};
/** `--preset 028`（028-haulward v0.3.0と同じ規則）で上書きする値。割れ目を閉じるだけ（割れ目の乱数は別系統なので028の乱数列を乱さない） */
export const PRESET_028: Partial<typeof TUNE> = {
  carryFrac: 0,
  gritShed: 0,
  mendShield: 0,
  soundScore: 0,
  rifts: 0,
  props: 0,
  restCommit: 0,
  riftCommit: 0,
};
/** 032新規: `--preset 030`（030-ventward v0.3.0と同じ規則）。支柱と休み＝帰還の宣言を外す（支柱の乱数は別系統なので030の乱数列を乱さない） */
export const PRESET_030: Partial<typeof TUNE> = {
  props: 0,
  restCommit: 0,
  riftCommit: 0,
  soundBonus: 0,
  soundScore: 0,
  carryFrac: 0,
  gritShed: 0,
  mendShield: 0,
};
/** 034新規: `--preset 032`（032-propvent v0.3.0と同じ規則）。余熱・揺れの盾・癒しは盾へを外し、無傷の帰還（score+1.5）を戻す */
export const PRESET_032: Partial<typeof TUNE> = {
  carryFrac: 0,
  gritShed: 0,
  mendShield: 0,
  soundScore: 1.5,
};
/** 多芸の代償が掛かる身体の強化 */
const BODY_ITEMS: ShopItemId[] = ['offense', 'vitality', 'armor', 'mobility'];
/** 踏ん張りの押し返し: この半径の敵を2マス下がらせ、攻撃をこのtickだけ遅らせる */
const GRIT_PUSH_RADIUS = 2;
const GRIT_STUN_TICKS = 10;
/** 揺れ版のテレポートは積荷の価値のこの割合を失う */
const TELEPORT_CARGO_LOSS = 0.25;
/** 帰還見積もり（estTremorAtReturn）に対する危険度ヒントの境界 */

export type Resource = 'tremor' | 'fuel';

export function tremorRateAt(d: number): number {
  if (d <= 0) return 0;
  const k = d / TREMOR_RATE_SCALE;
  return TREMOR_RATE_BASE + TREMOR_RATE_QUAD * k * k;
}
export function caveInProb(t: number): number {
  if (t < CAVEIN_THRESHOLD) return 0;
  const k = (t - CAVEIN_THRESHOLD) / 10;
  return CAVEIN_COEF * k * k;
}
export function tremorBonusOf(t: number): number {
  return (Math.min(t, TREMOR_BONUS_FULL_AT) / TREMOR_BONUS_FULL_AT) * TUNE.bonusMax;
}

// ---- 危険度ヒント2種（008パターン#11。combat=HP/推奨HP、mining=燃料/帰還推定燃料） ----
const RISK_DANGER_MARGIN = 15;
const RISK_CAUTION_MULT = 1.8;
const RISK_BANNER_TICKS = 90;

// ---- 戦闘（010の数値をmaxHp基準100（011準拠）へ合わせて約3倍にスケール） ----
const PLAYER_INIT_ATK = 18;
const ATK_CD_MAX = 5;
const ATK_RANGE = 1;
const DASH_RANGE_INIT = 4;
const DASH_CD_MAX_INIT = 30;
const DASH_INVULN_TICKS = 3;
const BASE_REGEN_PER_TICK = 4;

// ---- 詰みからの脱出手段（money版、008パターン#4。010/011と同一パターン）:
// 拠点で最安の未購入強化すら買えない間、少額の哨戒報酬が入る ----
const STUCK_INCOME_INTERVAL = 20;
const STUCK_INCOME_AMOUNT = 3;

// ---- 詰みからの脱出手段（HP版、010 v2を踏襲）: 拠点圏外・非戦闘中はごく僅かに自然回復する ----
const FIELD_REGEN_INTERVAL = 15;
const FIELD_REGEN_AMOUNT = 3;
const FIELD_REGEN_SAFE_RANGE = 5;

// ---- 建築コスト ----
const BARRICADE_BASE_COST = 8;
const BARRICADE_BAND_MULT = 0.15;
const BARRICADE_HP = 78;
const OUTPOST_BASE_COST = 70;
const OUTPOST_BAND_COST_MULT = 0.2;

// ---- 昼夜サイクル・拠点HP（013新規。012の空間構造・成長・経済はすべて継承しこの節のみ追加） ----
export const DAY_LENGTH = 1200;
export const NIGHT_LENGTH = 500;
const NIGHT_WARNING_TICKS = 150;
/**
 * v3 FIX（v2バグ#1・#3）: 400→250。BASE_DAY_REGENの引き下げとセット（下記）。
 * v2までは自宅HP400・昼の回復が実質フル（1.5×1200tick）で、夜ごとの拠点被害（1夜15〜65）が
 * 翌朝に必ず全快し、「拠点被害の少なさ」が生存にもscoreにも一切効かなかった（クラスタ配置の唯一の利点である
 * BDT低下が結果に繋がらず、45000tickでは分散配置rangerがscore・生存とも一方的に優位だった）。
 * 後半（15夜以降）の被害が蓄積して自宅を落とし得るように絞り、序盤〜中盤（〜20000tick）の挙動は変えない
 * （120シードでwall/mason/ranger/cautiousのavgScore・死亡数が旧設定と一致、p02/p01nも無回帰）
 */
const HOME_BASE_MAX_HP = 250;
const OUTPOST_BASE_MAX_HP = 200;
const OUTPOST_HP_BAND_MULT = 0.15;
/** v3 FIX: 1.5→0.05（1昼で最大60回復）。理由はHOME_BASE_MAX_HPの注釈を参照 */
const BASE_DAY_REGEN = 0.05;
/** 拠点からこの距離未満のタイルはレイダーのスポーン候補から除外する（拠点直下への湧きを防ぐ） */
const RAID_MIN_SPAWN_DIST = 10;
const RAID_BASE_COUNT = 3;
const RAID_PER_NIGHT_DIV = 2;
const RAID_MAX_COUNT = 12;
/** raidRiskLevelのcaution/danger境界（拠点からの距離） */
const RAID_CAUTION_DIST = 15;
const RAID_NIGHT_ATK_MULT = 0.08;
/**
 * 拠点の自動迎撃（014 v2 FIX、v1バグ#2対応）。拠点圏内のレイダーへ毎tickごく少量のダメージを与える。
 * 「safe予告＝完全放置してよい」わけではないのに、1体のレイダーに丸一晩張り付かれるとプレイヤー
 * 不在のまま拠点が一方的に全損しうる問題（Learnings案(b)）への対応。プレイヤー自身の迎撃
 * （atk18〜、attack毎5tick）に比べ十分弱く「不在でも即詰みにはならない下限」に留め、
 * 複数拠点の同時被弾時に「どの拠点を見捨てるか」という013由来のコアファン仮説は壊さない
 */
const BASE_AUTO_DEFENSE_DMG = 3;

/**
 * 拠点防衛への恒久投資（015新規、014-final提案(2)への対応）。014-finalが発見したバグ#4
 * 「際限なく上昇するレイダー攻撃力倍率(RAID_NIGHT_ATK_MULT)に対し固定値の拠点自動迎撃
 * (BASE_AUTO_DEFENSE_DMG)が長期的にはスケールせず、想定セッション時間の3倍以上（21夜以降）
 * でhomeDestroyedが再発しうる」を、単純な定数調整ではなく「プレイヤーが資金を投じて
 * 全拠点の自動迎撃力そのものを恒久強化できる」新規ショップ項目(basedefense)として解決する。
 * 既存のバリケード（都度消費される防具）とは別の、他の10項目と同じ拠点内購入フローに乗る
 * 恒久投資として実装し、013-final Learnings「症状への対症療法より根本原因への対処」を踏襲する
 */
const DEFENSE_LEVEL_DMG_BONUS = 2;

/**
 * 拠点防衛タレット（016新規、015-final提案(2)への対応）。015の`basedefense`は「資金を投じて
 * 既存のステータス（全拠点共通の自動迎撃ダメージ）を底上げする」抽象的な恒久投資だったが、
 * 016では007〜010で確立した「建築が実際に進行を可能にする」（バリケード＝身代わり、前線拠点＝
 * 目標を生む建築）というパターンを拠点防衛にも適用し、**プレイヤーが拠点保護半径内の特定タイルへ
 * 実際に配置する防衛設備**を新設する。basedefenseとの違い:
 * - 配置位置を選ぶ（どのタイルに置くか＝射程内に収める範囲を選ぶ）という空間的な意思決定がある
 * - バリケード同様にHPを持ち、レイダーに阻まれて攻撃され破壊されうる（恒久ステータスと違い"失いうる"）
 * - 拠点ごとに設置数上限（MAX_TURRETS_PER_BASE）があり、「どの拠点にどれだけ投資するか」も選べる
 *   （basedefenseは全拠点一括だったため、この拠点別配分はタレットで初めて可能になる）
 */
const TURRET_BASE_COST = 40;
const TURRET_BAND_COST_MULT = 0.18;
/**
 * v2 FIX 観察事項#1: v1では設置数に関わらず基礎コスト40のまま固定だったため、cautious/P02は
 * ほぼ毎ランMAX_TURRETS_PER_BASE付近まで到達し「予算が足りず設置を諦める」場面がほとんど
 * 観測できなかった。他のショップ項目（SHOP_DEFS、baseCost*growth^level）と同じ複利成長パターンを
 * 拠点ごとの設置数に適用し、1基目は安価なまま・2基目以降が段階的に高くなる構成にすることで、
 * 「この拠点にあと1基積むか、他の強化に回すか」という悩ましさを作る
 */
const TURRET_COST_GROWTH = 1.6;
const TURRET_HP = 60;
/**
 * 迎撃レイダーを探すチェビシェフ距離。
 * v2 FIX 観察事項#2: v1は2だったため、LANE_COUNT(5)の中央（y=2）に置けば|dy|<=2で全レーンを
 * カバーでき、仕様書のコアファン仮説「配置位置に応じて迎撃力が変わる」という空間トレードオフが
 * 実質的に検証できなかった。1に絞ることで中央配置でも隣接2レーン（y=1〜3）までしか届かず、
 * 両端レーン（y=0,4）を守るには別タイルへの追加配置が必要になる
 */
const TURRET_RANGE = 1;
const TURRET_DMG = 24;
const TURRET_ATK_CD_MAX = 8;
/** 拠点1つあたりのタレット設置上限。無制限にすると壁の代わりに並べるだけの物量ゲーになり
 * 015final提案の「配置位置に応じて迎撃力が変わる」という悩ましさが失われるため上限を設ける */
export const MAX_TURRETS_PER_BASE = 3;

// ---- 非対称の情報公開・共鳴チャージ（018新規、017-mining-forkshaftの採掘パターンを本命ゲームの
// mining側へ統合。017の「フォーク型分岐」は本ゲームの横方向帯状フィールド（どこでもレーン変更可能）
// と根本的に噛み合わないため対象外とし、「非対称の情報公開」「共鳴チャージ」の2点のみを移植する ----
/** バンド×レーンごとの豊富さ・危険度メタが定義される範囲。FIELD_WIDTH=320なので0〜7の8バンド */
const NUM_BANDS = Math.floor((FIELD_WIDTH - 1) / BAND_SIZE) + 1;
/** 豊富さ0〜3 → 鉱石出現重みへの倍率（017と同一表） */
const RICHNESS_MULT = [0.5, 1.0, 1.6, 2.4];
/** 危険度0〜2 → GAS/UNSTABLE出現重みへの倍率（017と同一表） */
const HAZARD_MULT = [0.4, 1.0, 2.0];
/**
 * 探査ドリル（scanner）Lvに応じて、まだ到達していないバンドのうち何バンド先まで実体を見通せるか。
 * Lv0でも危険度だけは1バンド先まで常に見える（017の「危険度は探査Lv0でも常に見える」原則を踏襲）が、
 * 豊富さ（＝鉱石の実体）はLv1以上でしか見えない。フォーク（分岐点）を持たない横方向帯状フィールドでは
 * 「既に到達したバンド」を境に情報公開の非対称を作る（既到達バンドは常に全公開、017の
 * 「既に採掘済みは常に見える」原則を面レベルに拡張した扱い）
 */
const SCANNER_HAZARD_PREVIEW_BANDS = 1;

/** 共鳴チャージのLv別上限（017と同一式。Lv0は機能自体が眠ったまま） */
function maxChargeOf(chargeLv: number): number {
  return chargeLv === 0 ? 0 : 2 + chargeLv * 2;
}
/** 鉱石種別ごとの共鳴チャージ増分。要求ドリル威力が高い（＝投資が必要な）鉱石ほど多く貯まり、
 * 「ドリル威力への投資→高価値鉱石へ到達→チャージがより速く満タンになる」というシナジーを強める（017と同一） */
const CHARGE_GAIN: Partial<Record<TileId, number>> = {
  [TILE.ORE_COPPER]: 2,
  [TILE.ORE_IRON]: 3,
  [TILE.ORE_GOLD]: 5,
};

// ---- 建材ロットの非対称品質公開・隣接連携共鳴（020新規、019-building-hallmarkのbuildingパターンを
// 本命ゲームの建築パート（バリケード・拠点防衛タレット）へ統合する）。019は単一の高さ指標が
// 構造的限界で鑑定投資の効果を見誤らせた（019-final）ため、020は最初から score・撃破数・
// obstacle喪失数・baseDamageTakenなど多面的な指標で評価する ----
/** 建材ロットキューの長さ。lotIndexは0〜LOT_QUEUE_SIZE-1 */
export const LOT_QUEUE_SIZE = 4;
/** ロット品質倍率の範囲（019 v2と同じ0.5〜1.5。ばらつきが小さいと鑑定のROIが成立しなかった学びを踏襲） */
const LOT_QUALITY_MIN = 0.5;
const LOT_QUALITY_RANGE = 1.0;
/** 連携（隣接チェビシェフ距離1に別のバリケード/タレット）中のobstacleが受ける被ダメージ倍率（019のbrace肩代わり率相当） */
const LINK_DAMAGE_MULT = 0.6;
/**
 * 盾持ち（隣接にバリケードがある）タレットの攻撃ダメージ倍率。v2 FIXで「隣接するobstacleなら何でも」から
 * 「隣接にバリケードがある」へ絞った（v1バグ#3: タレット3基の縦クラスタが5レーン全射程＋連携で
 * 支配的最適解になっていた）。タレットを並べるだけでは火力ボーナスが付かず、バリケードを前に
 * 置く維持コスト（バリケードは被弾で壊れる→建て直す）を払う必要がある
 */
const TURRET_LINK_DMG_MULT = 1.5;
/**
 * タレットの品質→攻撃ダメージの指数（v2 FIX、v1バグ#1）。v1は線形（品質×ダメージ）でタレットの撃破貢献自体が
 * 小さく（1セッションのtaretKills3〜9）、品質+42%が成果に跳ね返らなかった。凸にして選別の差を広げる
 * （期待値: 一様0.5〜1.5でE[q^1.5]≒1.03のため、鑑定なしプレイヤーの平均性能は据え置き）
 */
const TURRET_QUALITY_DMG_EXP = 2;
/**
 * バリケードへ効く品質の割合（v2 FIX）。バリケードのHPは 1+(品質-1)×BARRICADE_QUALITY_SPREAD 倍になる
 * （0.5〜1.5 → 0.8〜1.2）。v1は品質を素のままHPへ乗せて鑑定なしプレイヤーへ純損失（-13.6%）が出たため
 * ばらつきを1/5に抑え、それでも悪ロットの捨て先（＝良ロットをタレットへ温存する選別の後半）としては機能させる
 */
const BARRICADE_QUALITY_SPREAD = 0.4;
/**
 * 鑑定Lv1以上で`lotIndex`を明示指定して建てるたびにscoreへ直接加点する。019 v3で「money経由だと
 * 強い既存システムの複利に埋もれる」と判明したためmoney非依存のscore直接加点にし、最初から設計に含める
 */
const INFORMED_PLACEMENT_SCORE_BONUS = 1.5;

// ---- タレットのパトロール圏・鑑定による帰還危険度precision（022新規、020-final提案(1)・021の
// 「帰還マージン→撤退判断→生死」を既存の拠点防衛投資（タレット品質・連携、鑑定）から辿れる形へ
// 組み替える。020-finalが発見した「防衛系の死亡94%は夜のフィールド、拠点内は7.5%」という
// 構造課題への対応。新規ショップ項目は追加せず、既存投資（タレット・鑑定）の効能を拡張する ----
/** タレットのパトロール圏（同じレーン上、x方向のチェビシェフ距離）の基礎範囲。
 * v2 FIX（バグ#1）: 020-flagship-hearthline v1でpatroller戦略が標準20000tickで0/20死亡になり
 * 効果が強すぎたため、5→4へ縮小した */
const PATROL_RANGE_BASE = 4;
/** 品質(0.5〜1.5)がパトロール圏に与える倍率。品質が高いほど遠くまで帰路を支援できる。
 * v2 FIX（バグ#1）: 4→2へ縮小（旧: 最大+6、新: 最大+3） */
const PATROL_RANGE_QUALITY_MULT = 2;
/** 連携中（隣接obstacleあり）タレットへの追加パトロール範囲ボーナス。v2 FIX（バグ#1）: 3→2へ縮小 */
const PATROL_RANGE_LINK_BONUS = 2;
/** パトロール圏内での受動燃料消費倍率。021のdaylight投資（帰路への恒久投資）に相当する即時効果。
 * v2 FIX（バグ#1）: 0.5→0.65へ緩和（節約幅を50%→35%に縮小）。v1レビューの提案通り、
 * 範囲・燃料節約の両方を少しずつ弱め、危険を「事実上消す」ことのないよう調整した */
const PATROL_FUEL_DRAIN_MULT = 0.65;
// ---- 塔・梁・細長さ（024新規、023-building-rootweaveの「梁で編む塔」を022の拠点防衛タレットへ統合する）。
// 新規ショップ項目は増やさず、既存のタレットに「高さ」を与える。高さは射程・パトロール圏という塔の機能にだけ効き、
// 脚・段ごとの報酬は出さない（023-final「捨てる部分」#1）。023の細長さ（直下の梁からの自由長）をそのまま移植し、
// 単一塔には天井（SLENDER_LIMIT）があり、隣の塔と梁で編むと天井を越えられる。braceは独立アイテムにしない
// （023-final バグ#3/捨てる部分#3: brace必須の構造は知らない人を詰ませるため、梁だけで最低限の高さに届く設計にする） ----
/** 自由長（高さ−その塔に架かる最高の梁の高さ）の安全上限。超えた分（overstress）に比例して崩落しうる */
export const SLENDER_LIMIT = 4;
/** 塔の最大高さ（梁2段で到達できる高さ） */
export const TOWER_MAX_HEIGHT = 12;
/** 1段積み増すのに要する作業tick（023の梁の架設時間と同じ「時間で払う」コスト。資金が余る終盤の選択を保つ） */
export const RAISE_TICKS = 20;
/** 梁1本の架設に要する作業tick */
export const BEAM_TICKS = 16;
/** 梁を架けられる塔同士の距離（チェビシェフ）。拠点保護半径内の隣接〜1マス空けた塔まで */
export const BEAM_SPAN = 2;
/** 高さがこの段数ごとに迎撃射程+1（h4で射程2＝中央から全5レーン、h8で3、h12で4） */
export const TOWER_RANGE_STEP = 4;
/** 高さ1段あたりのパトロール圏（x方向）の延長 */
export const PATROL_HEIGHT_MULT = 2.5;
const RAISE_BASE_COST = 8;
const RAISE_COST_PER_LEVEL = 4;
const BEAM_BASE_COST = 10;
const BEAM_COST_PER_LEVEL = 2;
/** 梁で編まれた回廊内の受動燃料消費倍率（レーンだけのパトロール圏0.65より軽い、023の「梁の周りは揺れ半減」の翻案） */
const WOVEN_FUEL_DRAIN_MULT = 0.5;
/** 自由長超過1段あたり・1tickあたりの崩落確率（夜はOVERSTRESS_NIGHT_MULT倍） */
const OVERSTRESS_COLLAPSE_CHANCE = 0.002;
const OVERSTRESS_NIGHT_MULT = 2;
/** 自由長超過の塔が被弾した時、超過1段あたりの即時崩落確率 */
const OVERSTRESS_HIT_CHANCE = 0.25;
/** 崩落時に塔自身が受けるダメージ（最大HP比） */
const COLLAPSE_HP_FRAC = 0.25;
/** 崩落時、塔に隣接（チェビシェフ1）しているプレイヤーが受ける1段あたりの落下物ダメージ */
const FALL_DMG_PER_SEGMENT = 8;
// ---- v2 FIX（v1バグ#1・#2・#3）: 塔の効果を「死ぬ場面」へ届け、高い塔に代償を与える ----
// v1の診断: 夜のフィールド死はすべて拠点から3〜4マス（拠点圏のすぐ外、パトロール圏内）でレイダーに倒されていた。
// 燃料切れは0。塔の燃料軽減は死因に届いていなかった
/** 援護射撃（v2新規）: 夜、プレイヤーが高さ1以上の塔のパトロール圏（梁の回廊を含む）にいる間、その塔は
 * プレイヤーからこの半径＋高さ由来の射程延長（turretRange-1）以内にいる敵を、拠点の防衛より優先して撃つ。
 * 高さが援護の届く範囲に効く（h0は援護しない＝022のwall/masonは変わらない） */
const COVER_RADIUS_BASE = 1;
/** 誘引（v2新規）: 夜、高さ1以上の塔からx方向に「高さ×この倍率」以内に入ったレイダーは、拠点ではなく最も高い塔を
 * 襲いに行く（高い塔ほど遠くの敵を呼ぶ）。塔は修理できないため、高く積んだ投資が夜ごとに削られうる。
 * 梁で編んだ塔が壊されると梁が落ち、相方の塔が連鎖崩落しうる（v1バグ#3: 編むことのリスクが発生しない） */
const ATTRACT_PER_HEIGHT = 2;
/** 梁の耐久（v2新規、v3で20→12: 標準セッションでも梁が落ちる。掃引で12/20を比較）。引き付けられたレイダーは、塔に梁が架かっていれば射程内から塔本体ではなく最も高い梁を狙う
 * （梁は網の弱点）。梁が落ちると両塔の自由長が伸び、超過した塔はその場で折れうる（被弾時と同じ判定） */
export const BEAM_HP = 12;
/** 高い塔は遠くから見える（v2新規）: 拠点ごとに「その拠点の塔の高さの合計÷この値（切り捨て）」体だけ、夜の襲撃が増える。
 * 合計で数えるため、1本だけの低い塔（h4）は目立たず、編んだ網（3基×h12=36→+6体）は遠くから敵を呼ぶ。
 * 呼び寄せた敵も倒せば報酬になる（高さは「危険と稼ぎの両方を上げるダイヤル」）。掃引: 最高値で数える案(÷4)と
 * 合計÷4/6/8を40シードで比較し、weaveの夜のフィールド被害がspireAllと同水準になる÷6を採用（v2レビュー参照） */
const LURE_RAID_STEP = 6;
// ---- v3 FIX（v2バグ#1〜#3） ----
/** 見張り台（v3新規、v2バグ#1）: 梁の架かっていない塔（高さ1以上）は、援護射撃を自分のレーンの上下この数のレーンまで広げる。
 * 梁を架けると援護は回廊（繋がった塔のレーン）に沿う形へ変わり、燃料の軽い回廊を得る代わりに見張りの広さを失う。
 * spireAll（梁なし多塔）を「夜のフィールドで最も守られる網」にし、weave（拠点が最も守られる網）と性格を分ける */
const WATCH_LANES = 1;
/** 孤塔（v3新規、v2バグ#1）: 拠点圏内で高さ1以上の塔が自分1本だけ（梁なし）なら、援護半径をこの値だけ伸ばす。
 * 1本に絞ると誘引（高さ合計÷6）を呼ばず、作業も短い。spireAllを弱めずspire固有の長所を足す（掃引: +1/+2） */
const LONE_COVER_RADIUS_BONUS = 1;
/** 呼び寄せた敵の報酬倍率（v3新規、v2バグ#3）。誘引で増えた襲撃（lured）を倒した時の報酬をこの倍率にする。
 * 0にすると「呼ぶと損をするだけ」になるので避けた。掃引: 1/0.5/0.25（scoreの順位はほぼ変わらず、稼ぎの膨張だけ抑える） */
const LURED_REWARD_MULT = 0.5;

/** returnRiskLevel算出時、帰路付近の夜間レイダーを探索するx方向の距離 */
const RETURN_RISK_SCAN_RANGE = 20;
/**
 * 鑑定Lvに応じたreturnRiskLevel表示の「ずれ確率」。021-finalの注意点（マージン計算式が正確すぎると
 * 危険が消える）への対応として、ずれるのは表示（プレイヤーが知る情報）だけに留め、実際の危険
 * （敵の攻撃力・接近）自体は鑑定Lvに関係なく変わらない設計にする
 */
const RETURN_RISK_NOISE_CHANCE: Record<number, number> = { 0: 1, 1: 0.5, 2: 0.2, 3: 0 };

// ---- 拠点ごとの脅威予告(baseForecasts、014新規): 昼のうちに「今夜どの拠点が危ないか」を伝える ----
// spawnRaidWaveと同じ候補抽出・重み付け・最寄り拠点割り当てロジックを乱数を消費せずに再現し、
// 各拠点が受け取るであろうレイダー数の期待値を求める。「複数の危険度ヒントは発火頻度を横並び
// 比較する」（012-final Learnings）を踏まえ、combat/mining/raidと同じRiskLevel3段階・
// バナー・エスカレーションカウンタの型に合わせる
/** 昼の間、この間隔(tick)ごとにbaseForecastsを再計算する（毎tick計算はコスト不要に高いため） */
const FORECAST_UPDATE_INTERVAL = 40;
/** 期待レイダー数1体あたり、迎撃されない場合に想定する被弾回数（初期値。要調整） */
const FORECAST_ENGAGEMENT_HITS = 4;
/** 予告damage / 拠点現在HP の比率がこの値未満ならsafe */
const FORECAST_CAUTION_RATIO = 0.15;
/** 同、この値以上ならdanger */
const FORECAST_DANGER_RATIO = 0.4;

const DIGGABLE: TileId[] = [TILE.DIRT, TILE.ROCK, TILE.ORE_COPPER, TILE.ORE_IRON, TILE.ORE_GOLD, TILE.GAS, TILE.UNSTABLE];

/** タイルの硬さ階層（0=最も柔らかい）。003/011と同一 */
const TIER: Partial<Record<TileId, number>> = {
  [TILE.DIRT]: 0,
  [TILE.ORE_COPPER]: 0,
  [TILE.ROCK]: 1,
  [TILE.GAS]: 1,
  [TILE.ORE_IRON]: 2,
  [TILE.UNSTABLE]: 2,
  [TILE.ORE_GOLD]: 3,
};
const BASE_TICKS: Partial<Record<TileId, number>> = {
  [TILE.DIRT]: 2,
  [TILE.ORE_COPPER]: 3,
  [TILE.ROCK]: 4,
  [TILE.GAS]: 4,
  [TILE.ORE_IRON]: 5,
  [TILE.UNSTABLE]: 4,
  [TILE.ORE_GOLD]: 6,
};
const BASE_VALUE: Partial<Record<TileId, number>> = {
  [TILE.ORE_COPPER]: 7,
  [TILE.ORE_IRON]: 22,
  [TILE.ORE_GOLD]: 54,
};

/** band = floor((x-1)/40)。009/010/011と同一式 */
export function bandAt(x: number): number {
  return Math.floor((x - 1) / BAND_SIZE);
}
export function requiredDrillPower(type: TileId, band: number): number {
  const tier = type === TILE.ROCK || type === TILE.GAS ? 0 : (TIER[type] ?? 0);
  return 1 + tier + Math.floor(band / 2);
}
export function digTicksFor(type: TileId, band: number, drillPower: number, digspeedLevel: number): number {
  const req = requiredDrillPower(type, band);
  const base = BASE_TICKS[type] ?? 2;
  const bonus = 0.2 * (drillPower - req) + 0.15 * digspeedLevel;
  return Math.max(1, Math.round(base / (1 + bonus)));
}
export function oreValue(type: TileId, band: number): number {
  const base = BASE_VALUE[type] ?? 0;
  return Math.round(base * (1 + band * 0.12));
}
function recommendedHpForBand(band: number): number {
  // v1では66+band*12で、初期maxHp(100)が常に大幅に上回りcombatRiskLevelが機能しなかった。
  // band0でmaxHp(100)とほぼ等しくなるよう起点を引き上げ、vitality未投資のまま奥へ進むと
  // caution/dangerへ確実に遷移するようにした（v2 FIX）
  return 100 + Math.max(0, band) * 20;
}

interface LaneMeta {
  /** 豊富さ0〜3（018新規、017の「バンド×レーンの豊富さ」を移植） */
  richness: number;
  /** 危険度0〜2（018新規、同上） */
  hazardTier: number;
}

function pickTileType(band: number, meta: LaneMeta, rng: Rng): TileId {
  const b = Math.max(0, band);
  const richMult = RICHNESS_MULT[meta.richness];
  const hazMult = HAZARD_MULT[meta.hazardTier];
  const pHazard = Math.min(0.12, 0.02 + b * 0.015) * hazMult;
  const pGold = Math.min(0.05, b * 0.01) * richMult;
  const pIron = Math.min(0.18, 0.02 + b * 0.025) * richMult;
  const pCopper = Math.max(0.05, 0.2 - b * 0.01) * (1 + (richMult - 1) * 0.4);
  const pStone = Math.min(0.5, 0.15 + b * 0.03);
  const pDirt = Math.max(0, 1 - (pHazard + pGold + pIron + pCopper + pStone));
  const entries: [TileId, number][] = [
    [TILE.DIRT, pDirt],
    [TILE.ROCK, pStone],
    [TILE.ORE_COPPER, pCopper],
    [TILE.ORE_IRON, pIron],
    [TILE.ORE_GOLD, pGold],
    [TILE.GAS, pHazard / 2],
    [TILE.UNSTABLE, pHazard / 2],
  ];
  const total = entries.reduce((a, [, w]) => a + w, 0);
  let r = rng() * total;
  for (const [type, w] of entries) {
    r -= w;
    if (r <= 0) return type;
  }
  return TILE.DIRT;
}

/** left/right=進行方向(x)、up/down=レーン変更(y) */
const DELTA: Record<Dir, [number, number]> = {
  left: [-1, 0],
  right: [1, 0],
  up: [0, -1],
  down: [0, 1],
};

interface EnemyDef {
  hp: number;
  atk: number;
  range: number;
  atkCdMax: number;
  moveCdMax: number;
  value: number;
}
const ENEMY_DEFS: Record<EnemyType, EnemyDef> = {
  skirmisher: { hp: 27, atk: 9, range: 1, atkCdMax: 14, moveCdMax: 1, value: 5 },
  archer: { hp: 21, atk: 9, range: 3, atkCdMax: 18, moveCdMax: 2, value: 7 },
  brute: { hp: 72, atk: 15, range: 1, atkCdMax: 16, moveCdMax: 2, value: 14 },
};
const SPAWN_WEIGHTS: [EnemyType, number][] = [
  ['skirmisher', 0.5],
  ['archer', 0.3],
  ['brute', 0.2],
];
function pickEnemyType(rng: Rng): EnemyType {
  const r = rng();
  let acc = 0;
  for (const [t, w] of SPAWN_WEIGHTS) {
    acc += w;
    if (r < acc) return t;
  }
  return 'skirmisher';
}
/** SPAWN_WEIGHTSで重み付けした敵種の平均atk（乱数を消費しない期待値計算、baseForecasts用） */
const AVG_RAIDER_ATK = SPAWN_WEIGHTS.reduce((a, [t, w]) => a + ENEMY_DEFS[t].atk * w, 0);

function severityOf(level: RiskLevel): number {
  return level === 'safe' ? 0 : level === 'caution' ? 1 : 2;
}
function riskLevelForRatio(current: number, recommended: number): RiskLevel {
  const ratio = current / recommended;
  if (ratio >= 1) return 'safe';
  if (ratio >= 0.7) return 'caution';
  return 'danger';
}
function chebyshev(x1: number, y1: number, x2: number, y2: number): number {
  return Math.max(Math.abs(x1 - x2), Math.abs(y1 - y2));
}
function clampLane(y: number): number {
  return Math.max(0, Math.min(LANE_COUNT - 1, y));
}
function adjacentTile(x: number, y: number, dir: Dir): { nx: number; ny: number } {
  const [dx, dy] = DELTA[dir];
  return { nx: x + dx, ny: clampLane(y + dy) };
}

interface ShopDef {
  id: ShopItemId;
  name: string;
  desc: string;
  baseCost: number;
  growth: number;
  maxLevel: number;
}
const SHOP_DEFS: ShopDef[] = [
  { id: 'offense', name: '攻撃力', desc: '攻撃力+2', baseCost: 15, growth: 1.5, maxLevel: 10 },
  { id: 'mobility', name: '機動力', desc: 'ダッシュ再使用短縮', baseCost: 12, growth: 1.45, maxLevel: 8 },
  { id: 'vitality', name: '耐久強化', desc: '最大HP+20（即回復込み）。戦闘・危険タイル両方の被弾に効く', baseCost: 20, growth: 1.4, maxLevel: 10 },
  { id: 'drill', name: 'ドリル威力', desc: 'ドリル威力+1（硬いタイルを掘れるように）', baseCost: 30, growth: 1.6, maxLevel: 8 },
  { id: 'fuel', name: '燃料タンク', desc: '最大燃料+40', baseCost: 20, growth: 1.4, maxLevel: 6 },
  // 026新規: 揺れ版で燃料タンクの代わりに売る。価格・段数は燃料タンクと同じ（Lv6で揺れ0.4倍≒燃料Lv6の340/100の逆数に近い）
  { id: 'brace', name: '支保', desc: '揺れのたまる速さ-10%（下限-60%）', baseCost: 20, growth: 1.4, maxLevel: 6 },
  { id: 'digspeed', name: '採掘速度', desc: '掘削が速くなる', baseCost: 25, growth: 1.5, maxLevel: 5 },
  { id: 'lantern', name: 'ランタン強化', desc: '受動燃料消費-5%（下限-20%）', baseCost: 20, growth: 1.3, maxLevel: 4 },
  { id: 'hazardresist', name: '危険耐性', desc: '危険タイルの被ダメージ-15%（下限-45%）', baseCost: 30, growth: 1.5, maxLevel: 3 },
  { id: 'capacity', name: '積載拡張', desc: '最大積載+5', baseCost: 15, growth: 1.3, maxLevel: 8 },
  { id: 'teleport', name: 'ホームテレポート', desc: '採掘中いつでも燃料25で即時帰還できるようになる（1回のみ）', baseCost: 150, growth: 1, maxLevel: 1 },
  {
    id: 'basedefense',
    name: '拠点防衛投資',
    desc: `全拠点の自動迎撃ダメージ+${DEFENSE_LEVEL_DMG_BONUS}（毎tick、恒久・全拠点共通）。夜を重ねるほど強くなるレイダーに対抗する投資先`,
    baseCost: 45,
    growth: 1.32,
    maxLevel: 15,
  },
  {
    id: 'scanner',
    name: '探査ドリル',
    desc: 'まだ到達していない先のバンドを見通せる距離+1バンド（018新規、017の非対称の情報公開を移植）。危険度は探査Lv0でも1バンド先まで常に見えるが、豊富さ（実際の鉱石）はLv1以上でしか見えない',
    // v1(baseCost18)はdrill(30)と同格の価格帯でoffense/vitality/drill等の既存投資先と競合し
    // 機会費用が情報投資のリターンを上回っていた（v1レビュー#1）。018は017と違い多数の既存投資先が
    // あるため、017と同一の価格構造を移植するだけでは不十分と判明し、v2で単独では明確に安価な
    // 価格帯へ引き下げた
    baseCost: 11,
    growth: 1.6,
    maxLevel: 3,
  },
  {
    id: 'charge',
    name: '共鳴チャージ',
    desc: 'Lv1で解禁、以降チャージ上限+2（018新規、017の共鳴チャージを移植）。鉱石を採掘するたびに階層比例でチャージが溜まり、満タン時に次の採掘で同じx座標の他レーンも要求ドリル威力さえ満たせば同時に採掘する',
    // v1(baseCost22, growth1.7)からv2で引き下げ（理由は scanner と同様）
    baseCost: 12,
    growth: 1.5,
    maxLevel: 3,
  },
  {
    id: 'appraisal',
    name: '鑑定',
    desc: '建材ロット（次に使うバリケード/タレットの素材）の品質倍率0.5〜1.5が見える精度を上げる（020新規、019の非対称品質公開を移植）。Lv0=完全不明、Lv1=0.2刻み、Lv2=0.1刻み、Lv3=正確値。良いロットを前線・タレットへ、悪いロットは使い捨てへと選別配置できる。022新規: 夜フェーズ・拠点圏外でのreturnRiskLevel（帰還危険度）の表示精度にも同じLvが効く',
    // 019 v2の学び（コストを引き下げないと投資ROIが成立しない）を踏まえ、最初から安価に設定
    baseCost: 9,
    growth: 1.5,
    maxLevel: 3,
  },
  // 028新規: 027の鎧。揺れの凸の被ダメージに効き、「粘れる揺れの上限」を動かす。多芸の代償が掛かる
  { id: 'armor', name: '防具', desc: '被ダメージ×0.88（揺れが高いほど効く）', baseCost: 20, growth: 1.4, maxLevel: 8 },
];

interface PlayerState {
  x: number;
  y: number;
  hp: number;
  fuel: number;
  /** 026新規: 揺れ（揺れ版のみ） */
  tremor: number;
  braceLv: number;
  /** 救助後の手当て中の残りtick */
  rescueDownTicks: number;
  atk: number;
  atkCd: number;
  dashCd: number;
  dashCdMax: number;
  dashRange: number;
  dashInvulnTicks: number;
  money: number;
  cargoUnits: number;
  cargoValue: number;
  digging: Digging | null;
  offenseLv: number;
  mobilityLv: number;
  vitalityLv: number;
  drillLv: number;
  fuelLv: number;
  digspeedLv: number;
  lanternLv: number;
  hazardresistLv: number;
  capacityLv: number;
  teleportLv: number;
  basedefenseLv: number;
  scannerLv: number;
  chargeLv: number;
  charge: number;
  appraisalLv: number;
  /** 028新規: 防具Lv、踏ん張りの残り回数・発動中の残りtick、今日回廊で踏ん張りを戻したか */
  armorLv: number;
  gritLeft: number;
  gritTicks: number;
  gritRefilledToday: boolean;
  /** 034新規: 余熱（次の昼の遠征の揺れの初期値）、この遠征の始まりの揺れ、まだ冷めていない持ち越し分、揺れの盾、この遠征で踏ん張りを使ったか */
  glow: number;
  carryStart: number;
  carryLeft: number;
  /** 2回目（glowMode=1）: この遠征の報酬に上乗せする割合 */
  glowBonus: number;
  /** 2回目: この遠征を始めた時の余熱（鉱石なしの出入りで覚えたままにする分。carryStartはglowMode=1では0なので分けた） */
  glowKeep: number;
  /** 3回目（riftGlowFirst）: この遠征で余熱を割れ目に乗せたか */
  riftGlowUsed: boolean;
  shield: number;
  gritThisTrip: boolean;
}

function maxHpOf(vitalityLv: number): number {
  return 100 + 20 * vitalityLv;
}
function maxFuelOf(fuelLv: number): number {
  return 100 + 40 * fuelLv;
}
function maxCapacityOf(capacityLv: number): number {
  return 20 + 5 * capacityLv;
}
function drillPowerOf(drillLv: number): number {
  return 1 + drillLv;
}
function lanternMultOf(lanternLv: number): number {
  return Math.max(0.8, 1 - 0.05 * lanternLv);
}
function hazardMultOf(hazardresistLv: number): number {
  return Math.max(0.55, 1 - 0.15 * hazardresistLv);
}

/** バリケード or タレット（016新規、どちらも「敵の移動を塞ぎ攻撃を吸うobstacle」として同じ扱い） */
type Obstacle = { kind: 'barricade'; ref: Barricade } | { kind: 'turret'; ref: Turret };

export class Game {
  seed: number;
  /** 026新規: 遠征の制約（'tremor'=揺れ、'fuel'=024と同じ燃料の対照群） */
  readonly resource: Resource;
  /** 落盤判定専用PRNG（026新規）。燃料版では消費されず、024の乱数列を一切乱さない */
  private quakeRng: Rng;
  /** 030新規: 割れ目専用PRNG。rifts=0では消費されず、028の乱数列を一切乱さない */
  private riftRng: Rng;
  /** 030新規: 開いている割れ目と、積荷の中の割れ目の価値（換金時に riftValueBanked へ数える） */
  private rifts: { x: number; y: number; closesAt: number; value: number; prev: number }[] = [];
  private riftCargo = 0;
  /** 2回目: この遠征で掘った割れ目の数（抜ける揺れの減衰に使う。拠点・救助で0） */
  private riftTrip = 0;
  /** 032新規: 支柱専用PRNG（落盤で折れる判定）。支柱が無い間は消費されず、030の乱数列を乱さない */
  private propRng: Rng;
  /** 032新規: 立っている支柱・列ごとの支えの数（支柱の前後propSpan列）・建てかけの支柱の進捗（キー=列） */
  private props: { x: number; y: number }[] = [];
  private propCover = new Uint8Array(FIELD_WIDTH + 1);
  private propProgress = new Map<number, number>();
  private propWork: { x: number; progress: number; total: number } | null = null;
  /** 032新規: 帰還の宣言（この遠征ではもう掘れない）とその理由。拠点に戻るか救助で解ける */
  private returnOnly: 'rest' | 'rift' | null = null;
  /** 032新規: このtickに休んだか（wait）／拠点の方へ（左へ）動いたか（支柱が帰り道だけに効く） */
  private restedThisTick = false;
  private movedHomeward = false;
  /** v2: 夜明けからの稼ぎ（救助費の基準） */
  private todayEarned = 0;
  private rescuesToday = 0;
  /** 043 3回目: 前の夜の始まりから梁を外した拠点（x） */
  private unbeamedBases = new Set<number>();
  /** 045: 雨のレーンで歩いた手数（rainMoveTicks に届くと1マス進む） */
  private rainMud = 0;
  /** 045 2回目: 雨のレーンで掘った手数（rainDigTicks に届くと掘りが1進む） */
  private rainDigMud = 0;
  /** 045 3回目: 今日、濡れた鉱脈の上乗せが付いた数（rainOreCap） */
  private wetToday = 0;
  /** 045 3回目: 雨の夜、塔のある拠点ごとに「今夜の帯の柵があったか」（夜明けに空にする）。荒らし・崩された段を拠点ごとに分ける */
  private rainWallOf = new Map<Base, boolean>();
  /** 047: 樋（hit=null は今日据えた樋、true は昨夜当たった樋＝今日の濡れた鉱脈の元と濡れない足場）と、濡れた鉱脈（prev は乾いた時に戻る壁） */
  private troughs: { x: number; y: number; hit: boolean | null }[] = [];
  private wets: { x: number; y: number; value: number; prev: TileId }[] = [];
  private troughsToday = 0;
  private lastRescueCargoLost = 0;
  private lastRescueFee = 0;
  /** このtickに掘削を進めたか（026新規、回廊で揺れが下がるのは掘らずにいる時だけ） */
  private dugThisTick = false;
  /** 028: 拠点の外で最後に記録した揺れ（帰着の揺れの集計用） */
  private lastFieldTremor = 0;
  /** 034: いまの遠征を始めたtick（拠点圏から出た時）。-1なら拠点の中 */
  private tripStartTick = -1;
  /** 038 3回目: この遠征でプレイヤーが倒した数（hasteKills用。拠点圏に戻る・救助で0） */
  tripKills = 0;
  private keptBefore = 0;
  tick = 0;
  /**
   * v2中#1（3回目）: 救助の時間を飛ばす時に越えないtick（simulateが--maxTicksを入れる。nullなら上限なし）。
   * 飛ばした分だけランの最後がはみ出して待つ版と結果がずれないようにするため
   */
  tickLimit: number | null = null;
  /** v2中#1（3回目）: 最後に飛ばした救助の報告（HUD・AIPに見せる） */
  private rescueReport: RescueReport | null = null;
  over = false;
  won = false;
  loseReason: 'playerHp' | 'homeDestroyed' | null = null;
  private rng: Rng;
  private tiles: number[];
  /** バンド×レーンごとの豊富さ・危険度メタ（018新規、生成時に一度だけ決定） */
  private laneMeta: LaneMeta[][] = [];
  private nextEnemyId = 1;
  private nextBarricadeId = 1;
  private nextTurretId = 1;
  /** 建材ロット専用PRNG（020新規） */
  private lotRng: Rng;
  /** 帰還危険度ヒントの表示ずれ専用PRNG（022新規）。既存の世界生成・敵スポーン・ロット生成の乱数列を乱さない */
  private riskRng: Rng;
  /** 建材ロットキュー（真の品質倍率。プレイヤーには鑑定Lvに応じた精度でしか公開しない、020新規） */
  private buildLots: number[] = [];
  /** 連携判定のキャッシュ。obstacleの増減時のみ再計算する（毎回O(n²)のペアワイズ判定を避ける） */
  private linkedCache: Set<number> | null = null;
  /** 隣接にバリケードがある（盾持ち）タレットのキー集合（v2、linkedCacheと同時に無効化・再計算する） */
  private shieldedCache: Set<number> | null = null;
  private player: PlayerState;
  private enemies: Enemy[] = [];
  /** 038: 直近の空振りの位置（描画の「空振り」の文字用、10tickで消える） */
  private whiffMarks: { x: number; y: number; tick: number }[] = [];
  private barricades: Barricade[] = [];
  private turrets: Turret[] = [];
  /** 塔と塔を繋ぐ梁（024新規） */
  private beams: Beam[] = [];
  /** 041: 直前の移動で梁の下に阻まれた時、その梁 */
  private lastBeamBlock: Beam | null = null;
  private nextBeamId = 1;
  /** 架設中の梁の進捗（024新規、キー=小さいid-大きいid） */
  private beamProgress = new Map<string, { progress: number; level: number }>();
  /** 崩落判定専用PRNG（024新規）。overstressの塔が無い限り消費されず、022の乱数列を乱さない */
  private towerRng: Rng;
  /** このtickに行った塔作業（024新規、getState()公開用） */
  private towerWork: { kind: 'raise' | 'beam' | 'unbeam'; turretId: number; progress: number; total: number } | null = null;
  /** 043: 梁を外す作業（組のキーと進み） */
  private unbeamWork: { key: string; progress: number } | null = null;
  /** 043: 塔ごとの叩かれた回数（towerHits 回で1段崩れる） */
  private towerHitCount = new Map<number, number>();
  private homeBase: Base = { x: 0, isHome: true, hp: HOME_BASE_MAX_HP, maxHp: HOME_BASE_MAX_HP };
  private outposts: Base[] = [];
  private wasInBase = true;
  /** 2回目: この遠征（拠点を出てから）で塔のパトロール圏を通ったか（coverTrip） */
  private tripCovered = false;
  /** 3回目（v2中#3）: この遠征で注意線の外で粘ったtick数／前の遠征の値（見える損の表示用。規則には効かない） */
  private tripOverLine = 0;
  private lastTripOverLine = 0;
  private lastEst = 0;
  private prevCombatSeverity = 0;
  private combatRiskBannerTicks = 0;
  private lastMiningRisk: RiskLevel = 'safe';
  private miningBanner: RiskEscalationBanner | null = null;
  private lastRaidRisk: RiskLevel = 'safe';
  private raidBanner: RiskEscalationBanner | null = null;
  /** 帰還危険度ヒント（022新規）の直近値・バナー。既存3種のリスクヒントと同じキャッシュパターン */
  private lastReturnRisk: RiskLevel | null = null;
  private returnRiskBanner: RiskEscalationBanner | null = null;
  private baseForecasts: BaseForecast[] = [];
  private lastForecastRisk: RiskLevel = 'safe';
  private forecastBanner: RiskEscalationBanner | null = null;
  private phase: Phase = 'day';
  private phaseTicksLeft = DAY_LENGTH;
  private stuckIncomeTimer = 0;
  private fieldRegenTimer = 0;
  private maxXReached = 0;
  /** タイルごとの掘削進捗の永続化（011の「詰みからの脱出手段」対策と同一パターン） */
  private digProgress = new Map<number, number>();
  /** 036新規: マスごとの踏み固め（index = x * LANE_COUNT + y。packSteps以上で固めた坑道。落盤で近くが0に戻る） */
  private trod = new Uint8Array(LENGTH * LANE_COUNT);
  /** 036新規: 直近の落盤で崩れた固めた坑道（HUDの通知用） */
  private lastPackLost: { tick: number; n: number } | null = null;
  private metrics: Metrics = {
    distanceReached: 0,
    kills: 0,
    died: false,
    moneyEarned: 0,
    oreMined: 0,
    oreWasted: 0,
    upgradesBought: 0,
    dashUses: 0,
    barricadesBuilt: 0,
    barricadesLost: 0,
    turretsBuilt: 0,
    turretsLost: 0,
    turretKills: 0,
    outpostsBuilt: 0,
    tripsToHome: 0,
    hazardHits: 0,
    hazardDamage: 0,
    fuelEmptyTicks: 0,
    combatRiskEscalations: 0,
    miningRiskEscalations: 0,
    raidRiskEscalations: 0,
    forecastRiskEscalations: 0,
    stuckIncomeEarned: 0,
    nightsSurvived: 0,
    outpostsLost: 0,
    raidersKilled: 0,
    baseDamageTaken: 0,
    resonanceTriggers: 0,
    resonanceBonusOre: 0,
    obstaclesBuilt: 0,
    qualitySumBuilt: 0,
    turretQualitySumBuilt: 0,
    informedPlacements: 0,
    linkedPlacements: 0,
    linkSavedDamage: 0,
    turretShots: 0,
    turretShieldedShots: 0,
    turretDamageDealt: 0,
    deathPhase: 'none',
    returnRiskEscalations: 0,
    patrolFuelSavedTicks: 0,
    wovenCorridorTicks: 0,
    raiseLevels: 0,
    beamsBuilt: 0,
    firstBeamTick: -1,
    towerWorkTicks: 0,
    towerCollapses: 0,
    cascadeCollapses: 0,
    segmentsLost: 0,
    fallDamage: 0,
    maxTowerHeight: 0,
    tallShots: 0,
    coverShots: 0,
    coverKills: 0,
    lureHits: 0,
    beamsLost: 0,
    beamWallHits: 0,
    beamHeldTicks: 0,
    beamHolds: 0,
    raidPlunder: 0,
    raidPlunderAway: 0,
    stakesBroken: 0,
    sideShifts: 0,
    sideFallbacks: 0,
    sideBaseNights: 0,
    facedNights: 0,
    unbeamBareNights: 0,
    rainNights: 0,
    rainBaseNights: 0,
    wallMissNights: 0,
    coverMissNights: 0,
    choseNights: 0,
    bothNights: 0,
    rainBreaks: 0,
    rainLost: 0,
    rainSlowTicks: 0,
    rainDigSlowTicks: 0,
    rainOreValue: 0,
    rainOrePieces: 0,
    troughsPlaced: 0,
    troughsHit: 0,
    troughsWasted: 0,
    troughSpent: 0,
    troughSavedSegs: 0,
    troughSavedValue: 0,
    troughSaves: 0,
    troughSplits: 0,
    wetMade: 0,
    wetMined: 0,
    wetValue: 0,
    wetDried: 0,
    rainTremorAdded: 0,
    wetCalmed: 0,
    dryTicks: 0,
    troughRestTicks: 0,
    wallMissPlunder: 0,
    wallKeptPlunder: 0,
    wallMissRazed: 0,
    wallKeptRazed: 0,
    raidLowFreeHits: 0,
    unbeams: 0,
    unbeamBeams: 0,
    unbeamRefunded: 0,
    towerHitsTaken: 0,
    unbeamProps: 0,
    raidRescuedHits: 0,
    segmentsRazed: 0,
    raidArrivals: 0,
    bandArrivals: 0,
    luredRaiders: 0,
    nightFieldDamage: 0,
    towersLost: 0,
    heightLostToRaids: 0,
    tickToH4: -1,
    tickToH8: -1,
    tickToH12: -1,
    caveIns: 0,
    caveInDamage: 0,
    caveInLostValue: 0,
    woundLostValue: 0,
    woundSpills: 0,
    tremorBonusValue: 0,
    rescues: 0,
    rescueNightField: 0,
    rescueDaySiege: 0,
    rescueInBase: 0,
    rescueByCaveIn: 0,
    rescueFees: 0,
    rescueLostValue: 0,
    corridorReliefTicks: 0,
    laneReliefTicks: 0,
    killBonusValue: 0,
    rescueDownTicks: 0,
    rescueSkippedTicks: 0,
    minMoney: 0,
    grits: 0,
    gritRefills: 0,
    gritCatches: 0,
    overCautionTicks: 0,
    coverKeptValue: 0,
    banks: 0,
    bankTremorSum: 0,
    rescueCargoAtFall: 0,
    fieldDamageTaken: 0,
    bountyCarried: 0,
    riftsOpened: 0,
    riftsMined: 0,
    riftsClosed: 0,
    riftValue: 0,
    riftRelief: 0,
    riftValueBanked: 0,
    riftWindowTicks: 0,
    riftBlockedTicks: 0,
    propsBuilt: 0,
    propsBroken: 0,
    propSpent: 0,
    propSupportedTicks: 0,
    propWorkTicks: 0,
    restCommits: 0,
    propHealed: 0,
    soundBanks: 0,
    soundBonusValue: 0,
    carryStarts: 0,
    carryStartSum: 0,
    carryEarned: 0,
    glowSet: 0,
    shedTremor: 0,
    shieldGained: 0,
    shieldAbsorbed: 0,
    mendToShield: 0,
    tripLenSum: 0,
    tripLens: [],
    packedMade: 0,
    packedLost: 0,
    packedTicks: 0,
    packCapTicks: 0,
    packCaveSaved: 0,
    packReliefTicks: 0,
    windups: 0,
    windupHits: 0,
    windupDamage: 0,
    whiffs: 0,
    runs: 0,
    riftCommits: 0,
    digBlockedTicks: 0,
    rescueHomeDamage: 0,
    homeFallByRescue: false,
    duskTicks: 0,
    maxTremor: 0,
    score: 0,
  };

  constructor(seed: number, resource: Resource = 'tremor') {
    this.seed = seed;
    this.resource = resource;
    this.quakeRng = mulberry32((seed ^ 0x2c1b3c6d) >>> 0);
    this.riftRng = mulberry32((seed ^ 0x5bd1e995) >>> 0);
    this.propRng = mulberry32((seed ^ 0x7f4a7c15) >>> 0);
    this.rng = mulberry32(seed);
    this.tiles = this.generateWorld();
    this.player = {
      x: 0,
      y: SPAWN_Y,
      hp: maxHpOf(0),
      fuel: resource === 'fuel' ? maxFuelOf(0) : 0,
      tremor: 0,
      braceLv: 0,
      rescueDownTicks: 0,
      atk: PLAYER_INIT_ATK,
      atkCd: 0,
      dashCd: 0,
      dashCdMax: DASH_CD_MAX_INIT,
      dashRange: DASH_RANGE_INIT,
      dashInvulnTicks: 0,
      money: 0,
      cargoUnits: 0,
      cargoValue: 0,
      digging: null,
      offenseLv: 0,
      mobilityLv: 0,
      vitalityLv: 0,
      drillLv: 0,
      fuelLv: 0,
      digspeedLv: 0,
      lanternLv: 0,
      hazardresistLv: 0,
      capacityLv: 0,
      teleportLv: 0,
      basedefenseLv: 0,
      scannerLv: 0,
      chargeLv: 0,
      charge: 0,
      appraisalLv: 0,
      armorLv: 0,
      gritLeft: TUNE.gritPerDay,
      gritTicks: 0,
      gritRefilledToday: false,
      glow: 0,
      carryStart: 0,
      carryLeft: 0,
      glowBonus: 0,
      glowKeep: 0,
      riftGlowUsed: false,
      shield: 0,
      gritThisTrip: false,
    };
    // 建材ロットは専用のPRNGで生成する（既存の世界生成・敵スポーンの乱数列を一切乱さないため）
    this.lotRng = mulberry32((seed ^ 0x5bd1e995) >>> 0);
    for (let i = 0; i < LOT_QUEUE_SIZE; i++) this.buildLots.push(this.drawLot());
    // 帰還危険度ヒントの表示ずれも専用PRNGで消費する（022新規、lotRngと同じ理由で別ストリームに分離）
    this.riskRng = mulberry32((seed ^ 0x27d4eb2f) >>> 0);
    this.towerRng = mulberry32((seed ^ 0x165667b1) >>> 0);
    this.baseForecasts = this.computeBaseForecasts();
  }

  private generateWorld(): number[] {
    this.laneMeta = [];
    for (let b = 0; b < NUM_BANDS; b++) {
      const lanes: LaneMeta[] = [];
      for (let y = 0; y < LANE_COUNT; y++) {
        lanes.push({ richness: randInt(this.rng, 4), hazardTier: randInt(this.rng, 3) });
      }
      this.laneMeta.push(lanes);
    }
    const tiles = new Array<number>(LENGTH * LANE_COUNT).fill(TILE.FLOOR);
    for (let x = HOME_RADIUS + 1; x < LENGTH; x++) {
      const band = bandAt(x);
      const bandMeta = this.laneMeta[Math.max(0, Math.min(NUM_BANDS - 1, band))];
      for (let y = 0; y < LANE_COUNT; y++) {
        tiles[x * LANE_COUNT + y] = pickTileType(band, bandMeta[y], this.rng);
      }
    }
    return tiles;
  }

  /**
   * フォグ越しに実タイル種を見通せるか（018新規、非対称の情報公開）。既に到達したバンドは常に全公開
   * （017の「既に採掘済みは常に見える」原則を面レベルに拡張）。未到達バンドは、危険タイル(GAS/UNSTABLE)
   * だけは1バンド先まで探査Lv0でも常に見える（017の「危険度は常に予告される」原則）。豊富さ（鉱石の実体）
   * を含む全タイル種は、探査ドリル(scanner)Lv分だけ先のバンドまで見通せる。内部の掘削・戦闘ロジックは
   * 常に実タイル(this.tiles)を参照するため、この関数はgetState()が公開する見た目にのみ影響する
   */
  private isRevealed(x: number, realType: TileId): boolean {
    if (realType === TILE.FLOOR || realType === TILE.RIFT || realType === TILE.WET) return true;
    const band = Math.max(0, bandAt(x));
    const frontierBand = Math.max(0, bandAt(Math.max(this.maxXReached, HOME_RADIUS + 1)));
    if (band <= frontierBand) return true;
    const aheadBands = band - frontierBand;
    const isHazard = realType === TILE.GAS || realType === TILE.UNSTABLE;
    if (isHazard && aheadBands <= SCANNER_HAZARD_PREVIEW_BANDS) return true;
    return aheadBands <= this.player.scannerLv;
  }
  /** getState()が公開するmap.tilesを、フォグを適用して構築する（018新規） */
  private visibleTiles(): number[] {
    const out = new Array<number>(this.tiles.length);
    for (let x = 0; x < LENGTH; x++) {
      for (let y = 0; y < LANE_COUNT; y++) {
        const idx = x * LANE_COUNT + y;
        const real = this.tiles[idx] as TileId;
        out[idx] = this.isRevealed(x, real) ? real : TILE.UNSCANNED;
      }
    }
    return out;
  }

  private inBounds(x: number, y: number): boolean {
    return x >= 0 && x < LENGTH && y >= 0 && y < LANE_COUNT;
  }
  private tileAt(x: number, y: number): TileId {
    return this.tiles[x * LANE_COUNT + y] as TileId;
  }

  private drillPower(): number {
    return drillPowerOf(this.player.drillLv);
  }
  private maxHp(): number {
    return maxHpOf(this.player.vitalityLv);
  }
  private maxFuel(): number {
    return maxFuelOf(this.player.fuelLv);
  }
  private maxCapacity(): number {
    return maxCapacityOf(this.player.capacityLv);
  }
  private lanternMult(): number {
    return lanternMultOf(this.player.lanternLv);
  }
  private hazardMult(): number {
    return hazardMultOf(this.player.hazardresistLv);
  }
  private teleportUnlocked(): boolean {
    return this.player.teleportLv >= 1;
  }
  private canTeleport(): boolean {
    if (!this.teleportUnlocked()) return false;
    return this.resource === 'fuel' ? this.player.fuel >= TELEPORT_FUEL_COST : true;
  }

  // ---- 揺れ（026新規） ----
  /** 燃料タンクは燃料版だけ、支保は揺れ版だけで売る */
  private sells(item: ShopItemId): boolean {
    if (item === 'fuel') return this.resource === 'fuel';
    if (item === 'brace') return this.resource === 'tremor';
    if (item === 'armor') return this.resource === 'tremor' && TUNE.armorMult < 1 && (TUNE.armorTower <= 0 || this.turrets.length > 0 || this.player.armorLv > 0);
    return true;
  }
  // ---- 036新規: 坑道の固め・走る（035-trodwayの移植） ----
  /** 固めの上限（この揺れ以上では固めも走るも効かない）。上限なしならInfinity */
  private packCap(): number {
    return TUNE.packCapOver >= 999 ? Infinity : TUNE.cautionAt + TUNE.packCapOver;
  }
  /** マス(x,y)が固めた坑道か */
  isPacked(x: number, y: number): boolean {
    if (TUNE.packSteps <= 0 || this.resource !== 'tremor' || !this.inBounds(x, y)) return false;
    return this.trod[x * LANE_COUNT + y] >= TUNE.packSteps;
  }
  /** 揺れtのとき、(x,y)で掘らずにいる間の固めの倍率（上限以上・固めでなければ1） */
  private packMultAt(x: number, y: number, t: number, rate = TUNE.packRate): number {
    if (!this.isPacked(x, y)) return 1;
    const cap = this.packCap();
    if (t < cap) return rate;
    // 2回目: 坂（上限から上限+packSlopeまでで×rate→×1）
    if (TUNE.packSlope > 0 && t < cap + TUNE.packSlope) return rate + (1 - rate) * ((t - cap) / TUNE.packSlope);
    return 1;
  }
  /** 掘った床に踏み入る（踏み固めが1たまる。拠点の圏内は数えない） */
  private tread(x: number, y: number): void {
    if (TUNE.packSteps <= 0 || this.inBaseRadius(x)) return;
    const i = x * LANE_COUNT + y;
    if (this.trod[i] < 255) this.trod[i]++;
    if (this.trod[i] === TUNE.packSteps) this.metrics.packedMade++;
  }
  /** (x,y)から向きdirにもう1マス走れるか: 今のマスと次のマスがどちらも固めた坑道の床で、揺れが上限未満 */
  private runOk(x: number, y: number, dir: Dir): boolean {
    if (TUNE.packRun <= 0 || !this.isPacked(x, y) || this.player.tremor >= this.packCap()) return false;
    const [dx, dy] = DELTA[dir];
    const nx = x + dx;
    const ny = y + dy;
    if (!this.inBounds(nx, ny) || nx > FIELD_WIDTH || this.tileAt(nx, ny) !== TILE.FLOOR || !this.isPacked(nx, ny)) return false;
    return !this.obstacleAt(nx, ny);
  }
  /** 落盤で近くの踏み固めが0に戻る（粘って崩した道は作り直し） */
  private collapsePack(): void {
    const R = TUNE.packCollapse;
    if (TUNE.packSteps <= 0 || R < 0) return;
    const p = this.player;
    let n = 0;
    for (let x = Math.max(0, p.x - R); x <= Math.min(FIELD_WIDTH, p.x + R); x++)
      for (let y = 0; y < LANE_COUNT; y++) {
        if (Math.abs(x - p.x) + Math.abs(y - p.y) > R) continue;
        const i = x * LANE_COUNT + y;
        if (this.trod[i] >= TUNE.packSteps) n++;
        this.trod[i] = 0;
      }
    this.metrics.packedLost += n;
    if (n > 0) this.lastPackLost = { tick: this.tick, n };
  }
  /** 揺れのたまる速さの倍率（支保とランタン。ランタンは燃料版と同じく受動の消費＝揺れを-5%/Lv） */
  private tremorGearMult(): number {
    return Math.max(BRACE_MIN_MULT, 1 - BRACE_REDUCTION * this.player.braceLv) * this.lanternMult();
  }
  private isDusk(): boolean {
    return this.phase === 'day' && this.phaseTicksLeft <= NIGHT_WARNING_TICKS && this.player.cargoUnits > 0;
  }
  /** 現在地(x,y)で1tickに変わる揺れ（回廊の中で掘らずにいれば負＝下がる） */
  private tremorRateHere(x: number, y: number, digging: boolean, resting = false, homeward = false, t = this.player.tremor, raw = false): number {
    if (this.inBaseRadius(x)) return 0;
    const coverage = this.patrolCoverage(x, y);
    // 032（restCommit）: 回廊・レーンで揺れが下がるのは休んでいる時だけ（歩いている間は下がらない）
    const relieves = !digging && (TUNE.restCommit <= 0 || resting);
    if (coverage === 'woven' && relieves) return -TUNE.corridorRelief;
    // v2（中#3）: 梁なしの塔のレーンも、掘らずにいる間は弱い踊り場（spireAllの見張り台に遠征の長所を足す）
    if (coverage === 'lane' && relieves && TUNE.laneRelief > 0) return -TUNE.laneRelief;
    // 047 3回目: 当たった樋のそば（troughRestR マス以内）は掘らずにいる間、揺れが troughRest ずつ下がる（雨の翌日の踊り場＝樋が返す時間）
    if (TUNE.troughRest > 0 && !digging && TUNE.troughMode > 0 && this.troughRestAt(x, y)) return -TUNE.troughRest;
    let rate = tremorRateAt(this.nearestBaseDistance(x)) * this.tremorGearMult();
    if (digging) rate *= DIG_TREMOR_MULT;
    let cover = coverage === 'woven' ? WOVEN_TREMOR_MULT : coverage === 'lane' ? PATROL_TREMOR_MULT : 1;
    // 032: 支えの下では揺れのたまる速さ×propRateMult（回廊・レーンの倍率とは小さい方）。
    // propWalkOnly=1なら拠点の方へ歩いている間だけ（帰り道。031の「帰り道のコスト」と同じ）、2なら掘っていない間、0なら常に
    const propOn = TUNE.propWalkOnly === 1 ? homeward : TUNE.propWalkOnly === 2 ? !digging : true;
    if (this.supportedAt(x) && propOn) cover = Math.min(cover, TUNE.propRateMult);
    rate *= cover;
    if (this.isDusk()) rate *= TUNE.duskMult;
    // 047: 雨の翌日、濡れた帯は揺れがたまりやすい（当たった樋のまわりは濡れない）
    if (this.wetGroundAt(x, y)) rate *= 1 + TUNE.rainTremor;
    // 047 3回目: 当たった樋の乾いた足場は晴れの日より軽い
    else if (TUNE.dryTremor > 0 && TUNE.rainTremor > 0 && TUNE.troughMode > 0 && this.troughDryAt(x, y)) rate *= 1 - TUNE.dryTremor;
    // 036: 固めた坑道の上で掘らずにいる間は揺れ×packRate（揺れが上限以上なら効かない）
    if (TUNE.packMode === 0 && !digging && !raw && (TUNE.packHome <= 0 || homeward)) rate *= this.packMultAt(x, y, t);
    // 036 3回目 案(a): 固めた坑道の帰り道は揺れが下がる（上限未満だけ。粘った揺れは下がらない）
    if (TUNE.packRelief > 0 && homeward && !digging && !raw && this.isPacked(x, y) && t < (TUNE.packReliefBelow > 0 ? TUNE.packReliefBelow : this.packCap()))
      return -TUNE.packRelief;
    return rate;
  }
  /**
   * 今からホーム方向へ歩いて最寄りの拠点圏に入るまでに、揺れが最も高くなる値の見積もり（帰着線）。
   * 掘らずに今のレーンを歩く前提。回廊（足場）に入るとそこから下がるので、回廊の手前がピークになる
   * （開発中の観察: 到着時の値を使うと、回廊で下がる分を当て込んで回廊の外で揺れ100超まで粘り、落盤が3倍になった）。
   * 拠点圏内・燃料版ではnull
   */
  private estTremorAtReturn(raw = false): number | null {
    if (this.resource !== 'tremor') return null;
    const p = this.player;
    if (this.inBaseRadius(p.x)) return null;
    let t = p.tremor;
    let peak = t;
    for (let x = p.x - 1; x >= 0; x--) {
      if (this.inBaseRadius(x)) break;
      let r = this.tremorRateHere(x, p.y, false, false, true, t, raw);
      // 3回目 案(b): 走れる所（固めた坑道が2マス続き、揺れが上限未満）は1tickに2マス＝たまりは半分
      if (TUNE.packRunEst > 0 && !raw && r > 0 && TUNE.packRun > 0 && t < this.packCap() && this.isPacked(x, p.y) && this.isPacked(x + 1, p.y)) r *= 0.5;
      t = Math.max(0, Math.min(TREMOR_CAP, t + r));
      if (t > peak) peak = t;
    }
    return Math.round(peak);
  }
  private tremorRiskLevel(): RiskLevel {
    const est = this.estTremorAtReturn();
    if (est === null) return 'safe';
    if (est >= TUNE.dangerAt) return 'danger';
    if (est >= TUNE.cautionAt) return 'caution';
    return 'safe';
  }
  /** 毎tickの揺れの更新と落盤判定（行動の後に呼ぶ） */
  private tickTremor(): void {
    const p = this.player;
    if (this.inBaseRadius(p.x)) {
      p.tremor = 0;
      return;
    }
    const coverage = this.patrolCoverage(p.x, p.y);
    const rate = this.tremorRateHere(p.x, p.y, this.dugThisTick, this.restedThisTick, this.movedHomeward);
    if (rate > 0 && this.wetGroundAt(p.x, p.y)) this.metrics.rainTremorAdded += rate - rate / (1 + TUNE.rainTremor);
    if (TUNE.troughMode > 0 && this.troughDryAt(p.x, p.y)) this.metrics.dryTicks++;
    if (rate < 0 && TUNE.troughRest > 0 && TUNE.troughMode > 0 && this.troughRestAt(p.x, p.y)) this.metrics.troughRestTicks++;
    // 3回目 案(a): 固めた坑道の帰り道で下がった分は踊り場ではない（休みの宣言にしない）
    const relievesHere = !this.dugThisTick && (TUNE.restCommit <= 0 || this.restedThisTick);
    const packRelieved = rate < 0 && TUNE.packRelief > 0 && !(coverage === 'woven' && relievesHere) && !(coverage === 'lane' && relievesHere && TUNE.laneRelief > 0);
    if (packRelieved) this.metrics.packReliefTicks++;
    if (rate < 0 && !packRelieved) {
      if (coverage === 'woven') this.metrics.corridorReliefTicks++;
      else this.metrics.laneReliefTicks++;
      // 032: 休んで揺れが下がったら帰還の宣言（その遠征ではもう掘れない）
      if (TUNE.restCommit > 0 && p.tremor > 0 && this.returnOnly === null) {
        this.returnOnly = 'rest';
        this.metrics.restCommits++;
      }
    }
    if (this.supportedAt(p.x)) this.metrics.propSupportedTicks++;
    // 036: 固めた坑道の上にいた時間（効いた／上限で効かなかった）
    if (this.isPacked(p.x, p.y) && !this.dugThisTick) {
      if (p.tremor < this.packCap()) this.metrics.packedTicks++;
      else this.metrics.packCapTicks++;
    }
    if (this.isDusk()) this.metrics.duskTicks++;
    if (coverage !== 'none') this.metrics.patrolFuelSavedTicks++;
    if (coverage === 'woven') this.metrics.wovenCorridorTicks++;
    if (coverage !== 'none') this.tripCovered = true;
    p.tremor = Math.max(0, Math.min(TREMOR_CAP, p.tremor + rate));
    this.lastFieldTremor = p.tremor;
    this.updateRifts();
    if (this.phase === 'day') {
      // 帰り道（帰着線が上がらない）は数えず、注意線の外で帰着線がまだ上がっている間＝粘っている時間だけを数える
      const est = this.estTremorAtReturn();
      if (est !== null && est >= TUNE.cautionAt && est > this.lastEst) {
        this.tripOverLine++;
        this.metrics.overCautionTicks++;
      }
      this.lastEst = est ?? 0;
    }
    // 028: 梁で編んだ回廊（踊り場）に入ると、使った踏ん張りを1日に1回だけ戻す
    if (coverage === 'woven' && TUNE.gritRefill > 0 && TUNE.gritTicks > 0 && p.gritLeft < TUNE.gritPerDay && !p.gritRefilledToday) {
      p.gritLeft++;
      p.gritRefilledToday = true;
      this.metrics.gritRefills++;
    }
    if (p.tremor > this.metrics.maxTremor) this.metrics.maxTremor = Math.round(p.tremor);
    let prob = caveInProb(p.tremor);
    // 036 2回目（packMode=1）: 固めた坑道の上で掘らずにいる間は落盤の確率×packCave（上限・坂はpackMultAtと同じ）
    if (TUNE.packMode === 1 && !this.dugThisTick && (TUNE.packHome <= 0 || this.movedHomeward)) {
      const m = this.packMultAt(p.x, p.y, p.tremor, TUNE.packCave);
      if (m < 1) this.metrics.packCaveSaved += prob * (1 - m);
      prob *= m;
    }
    if (TUNE.propCaveBare !== 1 && !this.supportedAt(p.x) && coverage === 'none') prob *= TUNE.propCaveBare;
    if (prob <= 0 || this.quakeRng() >= prob) return;
    // 032: 支えの下の落盤は一番近い支柱を折ることがある
    if (this.supportedAt(p.x) && this.propRng() < TUNE.propBreak) this.breakNearestProp(p.x, p.y);
    // 落盤: HPダメージ＋積荷の1/3を落とす＋揺れが少し収まる（即死ではない部分損失）
    const d = this.nearestBaseDistance(p.x);
    const dmg = this.hurtPlayer(Math.round((CAVEIN_DMG_BASE + d * CAVEIN_DMG_PER_DIST) * this.hazardMult()));
    const spill = Math.floor(p.cargoUnits * TUNE.caveInSpill);
    if (spill > 0) {
      const lost = Math.round((p.cargoValue * spill) / p.cargoUnits);
      if (p.cargoValue > 0) this.riftCargo *= 1 - lost / p.cargoValue;
      p.cargoUnits -= spill;
      p.cargoValue -= lost;
      this.metrics.caveInLostValue += lost;
    }
    p.tremor = Math.max(0, p.tremor - CAVEIN_RELIEF);
    this.collapsePack();
    this.metrics.caveIns++;
    this.metrics.caveInDamage += dmg;
    if (p.hp <= 0) this.metrics.rescueByCaveIn++;
  }
  // ---- 030新規: 割れ目（029-riftseamの移植。圧の逃げ道） ----
  /** 割れ目が開く状態か: 昼の遠征中・帰着線が注意線の外・積荷に空きがある */
  private riftOpenNow(): boolean {
    if (this.resource !== 'tremor' || TUNE.rifts <= 0 || this.phase !== 'day') return false;
    if (this.inBaseRadius(this.player.x) || this.player.cargoUnits >= this.maxCapacity()) return false;
    if (this.returnOnly !== null) return false;
    const est = this.estTremorAtReturn(TUNE.riftRawEst > 0);
    if (est === null || est < this.riftFloorHere()) return false;
    if (TUNE.riftCeil > 0 && est >= TUNE.riftCeil) return false;
    return TUNE.riftTower <= 0 || this.underWatch();
  }
  private riftChanceNow(): number {
    if (!this.riftOpenNow()) return 0;
    const est = this.estTremorAtReturn(TUNE.riftRawEst > 0) ?? 0;
    return TUNE.riftChanceBase + TUNE.riftChancePer * Math.max(0, est - TUNE.cautionAt);
  }
  /** 2回目: 割れ目が開き始める帰着線（支えの下はpropRiftFloorだけ低い） */
  private riftFloorHere(): number {
    // 036 3回目（v2重大#3 案(d)）: 固めた坑道の上では割れ目の窓が注意線−packRiftFloorから開く（早く帰る型が育てた道で割れ目に出会える）
    if (TUNE.packRiftFloor > 0 && this.isPacked(this.player.x, this.player.y)) return Math.min(this.riftFloorBase(), TUNE.cautionAt - TUNE.packRiftFloor);
    return this.riftFloorBase();
  }
  private riftFloorBase(): number {
    if (TUNE.propRiftFloor <= 0 || !this.supportedAt(this.player.x)) return TUNE.cautionAt;
    // 3回目（v2中#5）: propFloorOutside=1なら、塔のパトロール圏（レーン・回廊）の中の支柱には床を付けない
    if (TUNE.propFloorOutside > 0 && this.patrolCoverage(this.player.x, this.player.y) !== 'none') return TUNE.cautionAt;
    return TUNE.cautionAt - TUNE.propRiftFloor;
  }
  /** 深さ（バンド）だけで決まる割れ目の売値（揺れボーナスは乗らない。029-v2の「越えるほど高い」は迷いを先へ誘ったので使わない） */
  private riftValueAt(x: number): number {
    return Math.round(TUNE.riftBase * (1 + Math.max(0, bandAt(x)) * TUNE.riftBandMult));
  }
  private updateRifts(): void {
    if (this.riftOpenNow()) this.metrics.riftWindowTicks++;
    else if (TUNE.rifts > 0 && TUNE.riftTower > 0 && this.phase === 'day' && (this.estTremorAtReturn(TUNE.riftRawEst > 0) ?? 0) >= this.riftFloorHere() && !this.underWatch()) this.metrics.riftBlockedTicks++;
    if (TUNE.riftCeil > 0 && this.rifts.length > 0 && (this.estTremorAtReturn(TUNE.riftRawEst > 0) ?? 0) >= TUNE.riftCeil) {
      // 危険線の外では割れ目が崩れて閉じる
      for (const r of this.rifts) {
        const i = r.x * LANE_COUNT + r.y;
        if (this.tiles[i] === TILE.RIFT) {
          this.tiles[i] = r.prev;
          this.metrics.riftsClosed++;
        }
      }
      this.rifts = [];
    }
    const chance = this.riftChanceNow();
    if (chance <= 0 || this.rifts.length >= TUNE.riftMax) return;
    if (this.riftRng() >= chance) return;
    const p = this.player;
    const R = TUNE.riftRange;
    const cands: number[] = [];
    for (let x = Math.max(1, p.x - R); x <= Math.min(FIELD_WIDTH - 1, p.x + R); x++) {
      if (this.inBaseRadius(x)) continue;
      for (let y = 0; y < LANE_COUNT; y++) {
        if (Math.abs(x - p.x) + Math.abs(y - p.y) > R) continue;
        const t = this.tileAt(x, y);
        if (!DIGGABLE.includes(t)) continue;
        if (p.digging && p.digging.x === x && p.digging.y === y) continue;
        // 掘った道に面した壁だけ（すぐ手が届く所に開く）
        const exposed = ([[x, y - 1], [x, y + 1], [x - 1, y], [x + 1, y]] as const).some(([ax, ay]) => this.inBounds(ax, ay) && this.tileAt(ax, ay) === TILE.FLOOR);
        if (exposed) cands.push(x * LANE_COUNT + y);
      }
    }
    if (cands.length === 0) return;
    const i = cands[Math.floor(this.riftRng() * cands.length)];
    const x = Math.floor(i / LANE_COUNT);
    const y = i % LANE_COUNT;
    this.rifts.push({ x, y, closesAt: this.tick + TUNE.riftLife, value: this.riftValueAt(x), prev: this.tiles[i] });
    this.tiles[i] = TILE.RIFT;
    this.digProgress.delete(i);
    this.metrics.riftsOpened++;
  }
  /** 時間切れの割れ目を閉じる（元の岩に戻る） */
  private closeRifts(): void {
    if (this.rifts.length === 0) return;
    this.rifts = this.rifts.filter((r) => {
      if (this.tick < r.closesAt) return true;
      const i = r.x * LANE_COUNT + r.y;
      if (this.tiles[i] === TILE.RIFT) {
        this.tiles[i] = r.prev;
        this.metrics.riftsClosed++;
      }
      return false;
    });
  }
  /** 2回目: 次に掘る割れ目で抜ける揺れ（この遠征で掘った数だけ減る） */
  private riftReliefNow(): number {
    return TUNE.riftRelief * Math.pow(TUNE.riftReliefDecay, this.riftTrip);
  }
  /** 割れ目を掘る: 積荷に1つ乗り、揺れがriftReliefNow()抜ける */
  private mineRift(x: number, y: number): void {
    const i = x * LANE_COUNT + y;
    const r = this.rifts.find((q) => q.x === x && q.y === y);
    this.tiles[i] = TILE.FLOOR;
    this.rifts = this.rifts.filter((q) => q !== r);
    const p = this.player;
    let value = r ? r.value : this.riftValueAt(x);
    // 2回目: 持ち越した分の揺れボーナスを割れ目にも
    if ((TUNE.riftGlow > 0 && p.carryLeft > 0 && p.tremor > 0 && !(TUNE.riftGlowFirst > 0 && p.riftGlowUsed)) || this.glowUp() > 0) {
      p.riftGlowUsed = true;
      const up = TUNE.glowMode > 0 ? value * this.glowUp() : value * tremorBonusOf(Math.min(p.carryLeft, p.tremor)) * TUNE.riftGlow;
      if (p.cargoUnits < this.maxCapacity()) this.metrics.carryEarned += up;
      value = Math.round(value + up);
    }
    // 045 2回目: 雨の降るレーンの割れ目も売値が上がる
    if (p.cargoUnits < this.maxCapacity()) value += this.wetBonus(value, y);
    if (p.cargoUnits < this.maxCapacity()) {
      p.cargoUnits++;
      p.cargoValue += value;
      this.riftCargo += value;
      this.metrics.riftValue += value;
    }
    const before = p.tremor;
    p.tremor = Math.max(0, p.tremor - this.riftReliefNow());
    this.riftTrip++;
    this.metrics.riftRelief += before - p.tremor;
    this.metrics.riftsMined++;
    if (TUNE.riftCommit > 0 && this.returnOnly === null) {
      this.returnOnly = 'rift';
      this.metrics.riftCommits++;
    }
  }

  // ---- 032新規: 支柱（031-propwayの移植） ----
  private supportedAt(x: number): boolean {
    return TUNE.props > 0 && x >= 0 && x <= FIELD_WIDTH && this.propCover[x] > 0;
  }
  private rebuildPropCover(): void {
    this.propCover.fill(0);
    const R = TUNE.propSpan;
    for (const q of this.props) {
      for (let x = Math.max(0, q.x - R); x <= Math.min(FIELD_WIDTH, q.x + R); x++) this.propCover[x]++;
    }
  }
  private propCostNow(): number {
    return Math.round(TUNE.propBase + TUNE.propStep * this.props.length);
  }
  private canBuildPropHere(): boolean {
    const p = this.player;
    if (TUNE.props <= 0 || this.resource !== 'tremor') return false;
    if (this.inBaseRadius(p.x) || this.tileAt(p.x, p.y) !== TILE.FLOOR) return false;
    return !this.props.some((q) => q.x === p.x);
  }
  /** 支柱を建てる作業（raiseと同じく毎tick送り続ける。進捗は列ごとに残る）。完成時に費用を払う */
  private applyProp(): void {
    const p = this.player;
    if (!this.canBuildPropHere()) return;
    const cost = this.propCostNow();
    if (p.money < cost) return;
    const prog = (this.propProgress.get(p.x) ?? 0) + 1;
    this.metrics.propWorkTicks++;
    if (prog < TUNE.propTicks) {
      this.propProgress.set(p.x, prog);
      this.propWork = { x: p.x, progress: prog, total: TUNE.propTicks };
      return;
    }
    this.propProgress.delete(p.x);
    this.propWork = null;
    p.money -= cost;
    this.props.push({ x: p.x, y: p.y });
    this.rebuildPropCover();
    this.metrics.propsBuilt++;
    this.metrics.propSpent += cost;
  }
  private breakNearestProp(x: number, y: number): void {
    let best = -1;
    let bestD = Infinity;
    this.props.forEach((q, i) => {
      const d = Math.abs(q.x - x) * 10 + Math.abs(q.y - y);
      if (Math.abs(q.x - x) <= TUNE.propSpan && d < bestD) {
        bestD = d;
        best = i;
      }
    });
    if (best < 0) return;
    this.props.splice(best, 1);
    this.rebuildPropCover();
    this.metrics.propsBroken++;
  }

  // ---- 028新規: 揺れの凸の被ダメージ・防具・踏ん張り ----
  /** 3回目: 塔の見張りの下にいるか（拠点圏の中・塔のパトロール圏の中・この遠征で圏を通った後） */
  private underWatch(): boolean {
    const p = this.player;
    return this.inBaseRadius(p.x) || this.tripCovered || this.patrolCoverage(p.x, p.y) !== 'none';
  }
  /** 今受ける被ダメージの倍率。拠点の中は揺れ0なので防具だけ */
  /** 034: 今拠点に入れば次の昼の遠征が何の揺れから始まるか（拠点の中なら覚えている余熱） */
  /** 余熱の余力（0〜1）。v2はHPの余力、3回目のglowLinger>0では遠征の短さ（注意線の外で粘ったtick数） */
  private glowSpare(): number {
    if (TUNE.glowTripLen > 0) {
      const len = this.tripStartTick >= 0 ? this.tick - this.tripStartTick : 0;
      return len <= TUNE.glowTripLen ? 1 : TUNE.glowTripLen / len;
    }
    if (TUNE.glowLinger > 0) return Math.min(1, Math.max(0, 1 - this.tripOverLine / TUNE.glowLinger));
    const p = this.player;
    return Math.min(1, Math.max(0, (p.hp / this.maxHp() - TUNE.carryFloor) / (1 - TUNE.carryFloor)));
  }
  private glowAmount(t: number, spare: number): number {
    if (TUNE.glowHp > 0) return TUNE.glowHp * spare;
    return (TUNE.glowCap > 0 ? Math.min(t, TUNE.glowCap) : t) * TUNE.carryFrac * spare;
  }
  /** 2回目（glowMode=1）: 今の報酬に上乗せする割合 */
  private glowUp(): number {
    return TUNE.glowMode > 0 ? this.player.glowBonus : 0;
  }
  private glowPreview(): number {
    const p = this.player;
    if (TUNE.carryFrac <= 0) return 0;
    if (this.inBaseRadius(p.x)) return Math.round(p.glow);
    return Math.round(this.glowAmount(p.tremor, this.glowSpare()));
  }
  /** 038: 今の揺れでの重兵の予兆の長さ（tick）。0なら予兆なし（windupScale=0） */
  windupFor(tremor = this.player.tremor, kills = this.tripKills): number {
    const base = TUNE.windupBrute * TUNE.windupScale;
    if (base <= 0) return 0;
    let f = TUNE.hasteFull > 0 ? Math.min(1, Math.max(0, tremor) / TUNE.hasteFull) : 0;
    if (TUNE.hasteKills > 0) f = Math.max(f, Math.min(1, kills / TUNE.hasteKills));
    return Math.max(1, Math.round(base * (1 - TUNE.heatHaste * f)));
  }
  private dmgMult(): number {
    const p = this.player;
    let m = 1;
    const armor = p.armorLv > 0 && (TUNE.armorTower <= 0 || this.underWatch()) ? Math.pow(TUNE.armorMult, p.armorLv) : 1;
    // 2回目（armorConvex）: 防具は揺れの凸の部分（(揺れ/dmgDiv)^dmgExp）だけを減らす。揺れ0では効かず、揺れが高いほど効く
    const convexArmor = TUNE.armorConvex > 0 ? armor : 1;
    if (this.resource === 'tremor' && TUNE.tremorDmg > 0 && p.tremor > 0) m *= 1 + Math.pow(p.tremor / TUNE.dmgDiv, TUNE.dmgExp) * convexArmor;
    if (TUNE.armorConvex <= 0) m *= armor;
    if (p.gritTicks > 0) m *= TUNE.gritDmgMult;
    // 039 (b): HPが低いほど被ダメが増える（037の熱の凸をHPにも）
    if (TUNE.hpDmgLow > 0 && this.resource === 'tremor') m *= 1 + TUNE.hpDmgLow * Math.pow(Math.max(0, 1 - p.hp / this.maxHp()), TUNE.hpDmgExp);
    return m;
  }
  /**
   * プレイヤーへのダメージはすべてここを通す（敵・落盤・危険タイル・塔の崩落）。倍率1なら026と1点も変わらない。
   * 拠点の外でHPが3割を割った瞬間、その日の踏ん張りが残っていれば発動する。戻り値は実際に受けたダメージ
   */
  private hurtPlayer(raw: number): number {
    const p = this.player;
    const m = this.dmgMult();
    let dmg = m === 1 ? raw : Math.round(raw * m * 10) / 10;
    // 2回目（gritCatch）: 踏ん張りが残っていれば、3割の窓を一撃で飛び越える被ダメージはgritFrac/2で受け止める
    if (TUNE.gritCatch > 0 && TUNE.gritTicks > 0 && p.gritLeft > 0 && p.gritTicks <= 0 && !this.inBaseRadius(p.x)) {
      const edge = this.maxHp() * TUNE.gritFrac;
      const floor = edge / 2;
      if (p.hp >= edge && p.hp - dmg < floor) {
        dmg = Math.round((p.hp - floor) * 10) / 10;
        this.metrics.gritCatches++;
      }
    }
    // 034: 揺れの盾が先に吸う
    if (p.shield > 0 && dmg > 0) {
      const absorbed = Math.min(p.shield, dmg);
      p.shield -= absorbed;
      dmg = Math.round((dmg - absorbed) * 10) / 10;
      this.metrics.shieldAbsorbed += absorbed;
    }
    p.hp -= dmg;
    if (!this.inBaseRadius(p.x)) this.metrics.fieldDamageTaken += dmg;
    // 039 3回目: 傷が深いと積荷をこぼす（HPが0になった一撃は救助が積荷を全部取るので数えない）
    if (TUNE.woundSpill > 0 && dmg > 0 && p.hp > 0 && p.cargoUnits > 0 && p.cargoValue > 0 && !this.inBaseRadius(p.x) && p.hp < this.maxHp() * TUNE.woundBelow) {
      const f = Math.min(1, (TUNE.woundSpill * dmg) / this.maxHp());
      const lost = Math.round(p.cargoValue * f);
      if (lost > 0) {
        this.riftCargo *= 1 - lost / p.cargoValue;
        p.cargoUnits = Math.max(0, Math.round(p.cargoUnits * (1 - f)));
        p.cargoValue -= lost;
        if (p.cargoUnits === 0) p.cargoValue = 0;
        this.metrics.woundLostValue += lost;
        this.metrics.woundSpills++;
      }
    }
    if (TUNE.gritTicks > 0 && p.gritLeft > 0 && p.gritTicks <= 0 && p.hp > 0 && p.hp < this.maxHp() * TUNE.gritFrac && !this.inBaseRadius(p.x)) {
      p.gritLeft--;
      p.gritTicks = TUNE.gritTicks;
      this.metrics.grits++;
      p.gritThisTrip = true;
      // 034: 揺れの盾。揺れを捨てて盾に換える（凸の被ダメージ・落盤・余熱の見込みも下がる）
      if (TUNE.gritShed > 0 && p.tremor > 0) {
        const shed = p.tremor * TUNE.gritShed;
        p.tremor -= shed;
        if (p.carryLeft > p.tremor) p.carryLeft = p.tremor;
        const sh = TUNE.shieldHp > 0 ? this.maxHp() * TUNE.shieldHp : shed * TUNE.gritShield;
        p.shield += sh;
        this.metrics.shedTremor += shed;
        this.metrics.shieldGained += sh;
      }
      // 押し返し: 周りの敵を2マス下がらせ、攻撃を少し遅らせる
      for (const e of this.enemies) {
        if (chebyshev(e.x, e.y, p.x, p.y) > GRIT_PUSH_RADIUS) continue;
        this.stepAway(e, p.x, p.y);
        this.stepAway(e, p.x, p.y);
        e.atkCd = Math.max(e.atkCd, GRIT_STUN_TICKS);
      }
    }
    return dmg;
  }

  /** HP0からの救助（揺れ版、025の救助を移植）: ホームへ運ばれ、積荷全損＋所持金の15%＋手当ての時間。ゲームは続く */
  private rescue(): void {
    const p = this.player;
    const where = this.deathPhaseAt();
    this.metrics.rescues++;
    if (where === 'night-field') this.metrics.rescueNightField++;
    else if (where === 'day-siege') this.metrics.rescueDaySiege++;
    else this.metrics.rescueInBase++;
    this.metrics.rescueCargoAtFall += p.cargoValue;
    this.keptBefore = this.metrics.coverKeptValue;
    if (TUNE.stakeRescue > 0) {
      // 028: 塔のパトロール圏（レーン・回廊）の中で倒れたら、積荷の一部は塔の見張りがホームへ届ける
      // 2回目: coverTrip=1なら、この遠征で一度でも圏を通っていればどこで倒れても守る
      const covered = this.patrolCoverage(p.x, p.y) !== 'none' || (TUNE.coverTrip > 0 && this.tripCovered);
      const keep = covered ? Math.round(p.cargoValue * TUNE.coverKeep) : 0;
      if (keep > 0) {
        p.money += keep;
        this.metrics.moneyEarned += keep;
        this.todayEarned += keep;
        this.metrics.coverKeptValue += keep;
        p.cargoValue -= keep;
      }
    }
    this.metrics.rescueLostValue += p.cargoValue;
    this.lastRescueCargoLost = p.cargoValue;
    if (TUNE.stakeRescue > 0) {
      // 028: 時間は飛ばさないので、倒れた瞬間に「何を失い、塔が何を守ったか」だけを報告する
      const m = this.metrics;
      this.rescueReport = {
        atTick: this.tick,
        untilTick: this.tick,
        skippedTicks: 0,
        raidersKilled: 0,
        baseDamage: 0,
        homeHpLost: 0,
        nightsPassed: 0,
        towersLost: 0,
        outpostsLost: 0,
        cargoLost: p.cargoValue,
        fee: 0,
        cargoKept: m.coverKeptValue - this.keptBefore,
      };
    }
    // v2（重大#1）: 救助費は「その日の稼ぎ」と救助回数で決まり、払えなければ借金になる（所持金が負＝何も買えない）
    // 039 (a): 失った積荷×rescueBankMultを救助費として取る（その遠征の揺れの倍率が乗った報酬ごと失う）
    const fee = TUNE.stakeRescue > 0 ? Math.round(p.cargoValue * TUNE.rescueBankMult) : this.rescueFeeNow();
    const homeDmg = TUNE.stakeRescue > 0 ? 0 : TUNE.rescueHomeDmg * (this.rescuesToday + 1);
    this.rescuesToday++;
    p.money -= fee;
    this.lastRescueFee = fee;
    this.metrics.rescueFees += fee;
    if (p.money < this.metrics.minMoney) this.metrics.minMoney = p.money;
    p.cargoUnits = 0;
    p.cargoValue = 0;
    this.riftCargo = 0;
    this.riftTrip = 0;
    this.returnOnly = null;
    this.stashDigging();
    p.digging = null;
    p.x = 0;
    p.y = SPAWN_Y;
    p.tremor = 0;
    // 034: 救助では余熱を持ち越さない（盾も失う）
    p.glow = 0;
    p.carryStart = 0;
    p.carryLeft = 0;
    p.riftGlowUsed = false;
    p.shield = 0;
    p.glowBonus = 0;
    p.glowKeep = 0;
    p.gritThisTrip = false;
    this.tripStartTick = -1;
    this.tripKills = 0;
    // 039 (c): 救助の後のHP（rescueHp<1なら拠点で治るのを待つ）
    p.hp = TUNE.rescueHp >= 1 ? this.maxHp() : Math.max(1, Math.round(this.maxHp() * TUNE.rescueHp));
    // v2（重大#1・案B）: 夜のフィールドで倒れたら朝まで手当て（拠点の防衛に参加できない）
    const untilDawn = this.phase === 'night' ? this.phaseTicksLeft : this.phaseTicksLeft + NIGHT_LENGTH;
    let down = Math.max(RESCUE_DOWN_TICKS, Math.round(untilDawn * TUNE.rescueTimeLoss));
    if (where === 'night-field' && TUNE.rescueNightUntilDawn > 0 && this.phase === 'night') down = Math.max(down, this.phaseTicksLeft);
    // 028: 時間は失わない（ホームで目を覚まし、すぐ動ける）。踏ん張りの発動中も解く
    if (TUNE.stakeRescue > 0) {
      down = 0;
      p.gritTicks = 0;
    }
    p.rescueDownTicks = down;
    this.metrics.rescueDownTicks += p.rescueDownTicks;
    this.wasInBase = true;
    this.tripCovered = false;
    this.lastTripOverLine = this.tripOverLine;
    this.tripOverLine = 0;
    if (homeDmg > 0) {
      this.homeBase.hp -= homeDmg;
      this.metrics.rescueHomeDamage += homeDmg;
      if (this.homeBase.hp <= 0) {
        this.metrics.homeFallByRescue = true;
        this.destroyBase(this.homeBase);
      }
    }
  }
  /** 039 (c): 拠点での今の回復量（1tick）。既定はBASE_REGEN_PER_TICK(4)と同じ */
  baseRegenNow(): number {
    if (this.resource !== 'tremor') return BASE_REGEN_PER_TICK;
    const frac = this.player.hp / this.maxHp();
    const f = TUNE.healKnee > 0 && frac < TUNE.healKnee ? Math.max(TUNE.healFloor, frac / TUNE.healKnee) : 1;
    return TUNE.baseRegen * f;
  }
  /** 039 2回目（v1軽微#6）: 拠点で今のHPから全快までの秒（回復の曲線どおりに数える。HUD用で規則には効かない） */
  healFullSecs(): number {
    if (this.resource !== 'tremor') return 0;
    const max = this.maxHp();
    let hp = this.player.hp;
    let t = 0;
    while (hp < max && t < 10000) {
      const frac = hp / max;
      const f = TUNE.healKnee > 0 && frac < TUNE.healKnee ? Math.max(TUNE.healFloor, frac / TUNE.healKnee) : 1;
      hp += TUNE.baseRegen * f;
      t++;
    }
    return t / 10;
  }
  /** 今倒れたら取られる救助費（HUD・ボットにも見せる） */
  private rescueFeeNow(): number {
    if (TUNE.stakeRescue > 0) return Math.round(this.player.cargoValue * TUNE.rescueBankMult);
    const count = TUNE.rescueStepDaily > 0 ? this.rescuesToday : this.metrics.rescues;
    return Math.round(this.todayEarned * TUNE.rescueDayRate + count * TUNE.rescueFeeStep);
  }

  private allBases(): Base[] {
    return [this.homeBase, ...this.outposts];
  }
  private radiusFor(base: Base): number {
    return base.isHome ? HOME_RADIUS : OUTPOST_RADIUS;
  }
  private findBaseByX(x: number): Base | undefined {
    return this.allBases().find((b) => b.x === x);
  }
  private nearestBaseDistance(x: number): number {
    let best = Infinity;
    for (const b of this.allBases()) best = Math.min(best, Math.abs(x - b.x));
    return best;
  }
  /** 拠点（ホーム or 前線拠点）の保護範囲内か（008パターン#3） */
  /** 045 3回目: 雨でも歩く速さが落ちない屋根の下か（rainHomeFree 1＝拠点圏、2＝塔のある拠点の圏だけ） */
  private rainRoofAt(x: number): boolean {
    if (TUNE.rainHomeFree <= 0) return false;
    for (const b of this.allBases()) {
      const r = this.radiusFor(b);
      if (Math.abs(x - b.x) > r) continue;
      if (TUNE.rainHomeFree < 2 || this.turrets.some((t) => t.height > 0 && Math.abs(t.x - b.x) <= r)) return true;
    }
    return false;
  }
  /** 045 3回目: 濡れた鉱脈の上乗せ（雨の降るレーン y で掘った売値 value に足す分。1日の上限 rainOreCap を数える） */
  private wetBonus(value: number, y: number): number {
    if (TUNE.rainOreBonus <= 0 || !this.rainFalling().includes(rainZoneOfLane(y))) return 0;
    if (TUNE.rainOreCap > 0) {
      if (this.wetToday >= TUNE.rainOreCap) return 0;
      this.wetToday++;
    }
    const wet = Math.round(value * TUNE.rainOreBonus);
    this.metrics.rainOreValue += wet;
    this.metrics.rainOrePieces++;
    return wet;
  }
  private inBaseRadius(x: number): boolean {
    for (const b of this.allBases()) {
      if (Math.abs(x - b.x) <= this.radiusFor(b)) return true;
    }
    return false;
  }
  /** 死亡直前の状況分類（022新規、020/021-finalの教訓でcore Metricsへ標準搭載）。拠点圏内なら'in-base'、
   * 拠点圏外なら昼夜フェーズに応じて'day-siege'/'night-field'を返す */
  private deathPhaseAt(): DeathPhase {
    if (this.inBaseRadius(this.player.x)) return 'in-base';
    return this.phase === 'night' ? 'night-field' : 'day-siege';
  }

  /** 拠点HPが0以下になった時の処理。ホームなら敗北、前線拠点なら破壊して除去する */
  private destroyBase(base: Base): void {
    if (base.isHome) {
      this.over = true;
      this.won = false;
      this.loseReason = 'homeDestroyed';
      this.metrics.died = true;
      this.metrics.deathPhase = 'in-base';
      return;
    }
    this.outposts = this.outposts.filter((o) => o.x !== base.x);
    this.metrics.outpostsLost++;
    // 破壊された拠点を狙っていたレイダーは、残存する最寄りの拠点へ再ターゲットする
    const remaining = this.allBases();
    for (const e of this.enemies) {
      if (!e.isRaider || e.targetBaseX !== base.x) continue;
      let best = remaining[0];
      let bestDist = Infinity;
      for (const b of remaining) {
        const d = Math.abs(e.x - b.x);
        if (d < bestDist) {
          bestDist = d;
          best = b;
        }
      }
      e.targetBaseX = best.x;
    }
  }
  /** 昼フェーズ中、レイダーに脅かされていない拠点はゆっくり自己修復する */
  private regenBasesForDay(): void {
    if (this.phase !== 'day') return;
    for (const base of this.allBases()) {
      if (base.hp >= base.maxHp) continue;
      const threatened = this.enemies.some((e) => e.isRaider && Math.abs(e.x - base.x) <= this.radiusFor(base));
      if (threatened) continue;
      base.hp = Math.min(base.maxHp, base.hp + BASE_DAY_REGEN);
    }
  }
  private barricadeAt(x: number, y: number): Barricade | undefined {
    return this.barricades.find((b) => b.x === x && b.y === y);
  }
  private turretAt(x: number, y: number): Turret | undefined {
    return this.turrets.find((t) => t.x === x && t.y === y);
  }
  /**
   * バリケードとタレットはどちらも「敵の移動を塞ぎ、攻撃を吸うobstacle」として同じ扱いを受ける
   * （016新規）。種別をkindで持ち、破壊時にどちらの配列・メトリクスを更新すべきかを一箇所で判定できるようにする
   */
  private obstacleAt(x: number, y: number): Obstacle | undefined {
    const b = this.barricadeAt(x, y);
    if (b) return { kind: 'barricade', ref: b };
    const t = this.turretAt(x, y);
    if (t) return { kind: 'turret', ref: t };
    return undefined;
  }
  /**
   * 連携（隣接チェビシェフ距離1に別のバリケード/タレットがある）状態のobstacleキー集合（020新規）。
   * obstacleが増減した時（設置・破壊）にキャッシュを無効化するため、判定はO(n×8)のみ。
   * 019で確認した「ペアワイズ判定がO(n^3)で破綻する」問題を最初から避けた設計
   */
  private linkedSet(): Set<number> {
    if (this.linkedCache) return this.linkedCache;
    const occ = new Set<number>();
    const wallKeys = new Set<number>();
    const all: { x: number; y: number }[] = [...this.barricades, ...this.turrets];
    for (const o of all) occ.add(o.x * LANE_COUNT + o.y);
    for (const b of this.barricades) wallKeys.add(b.x * LANE_COUNT + b.y);
    const linked = new Set<number>();
    for (const o of all) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (dx === 0 && dy === 0) continue;
          const ny = o.y + dy;
          if (ny < 0 || ny >= LANE_COUNT) continue;
          if (occ.has((o.x + dx) * LANE_COUNT + ny)) linked.add(o.x * LANE_COUNT + o.y);
        }
      }
    }
    const shielded = new Set<number>();
    for (const t of this.turrets) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (dx === 0 && dy === 0) continue;
          const ny = t.y + dy;
          if (ny < 0 || ny >= LANE_COUNT) continue;
          if (wallKeys.has((t.x + dx) * LANE_COUNT + ny)) shielded.add(t.x * LANE_COUNT + t.y);
        }
      }
    }
    this.linkedCache = linked;
    this.shieldedCache = shielded;
    return linked;
  }
  /** タレットの隣接にバリケードがあるか（盾持ち＝攻撃ダメージボーナス対象、v2） */
  private isShielded(x: number, y: number): boolean {
    this.linkedSet();
    return this.shieldedCache!.has(x * LANE_COUNT + y);
  }
  private isLinked(x: number, y: number): boolean {
    return this.linkedSet().has(x * LANE_COUNT + y);
  }

  /** 建材ロットを1つ生成する（品質倍率0.5〜1.5の一様乱数） */
  private drawLot(): number {
    return LOT_QUALITY_MIN + this.lotRng() * LOT_QUALITY_RANGE;
  }
  /** 鑑定Lvに応じた精度でロット品質を公開する（Lv0=null、Lv1=0.2刻み、Lv2=0.1刻み、Lv3=0.01刻みの正確値） */
  private appraisedLots(): (number | null)[] {
    const lv = this.player.appraisalLv;
    if (lv === 0) return this.buildLots.map(() => null);
    const step = lv === 1 ? 0.2 : lv === 2 ? 0.1 : 0.01;
    return this.buildLots.map((q) => Math.round(Math.round(q / step) * step * 100) / 100);
  }
  /**
   * 建材ロットを1つ消費し、品質倍率を返す。鑑定Lv0では品質が見えないため常に先頭（index0）を消費する
   * （lotIndexは無視される）。消費後は末尾へ新ロットを補充し、キュー長を保つ
   */
  private takeLot(lotIndex: number | undefined): { quality: number; informed: boolean } {
    const canChoose = this.player.appraisalLv >= 1;
    let idx = 0;
    if (canChoose && lotIndex !== undefined && Number.isInteger(lotIndex) && lotIndex >= 0 && lotIndex < this.buildLots.length) {
      idx = lotIndex;
    }
    const [quality] = this.buildLots.splice(idx, 1);
    this.buildLots.push(this.drawLot());
    return { quality, informed: canChoose && lotIndex !== undefined };
  }
  /** 設置直後の共通記録（品質・連携・鑑定投資に基づく選別配置のメトリクス）。obstacleを配列へ追加した後に呼ぶ */
  private recordPlacement(x: number, y: number, quality: number, informed: boolean, isTurret: boolean): void {
    this.linkedCache = null;
    this.shieldedCache = null;
    this.metrics.obstaclesBuilt++;
    this.metrics.qualitySumBuilt += quality;
    if (isTurret) this.metrics.turretQualitySumBuilt += quality;
    if (informed) this.metrics.informedPlacements++;
    if (this.isLinked(x, y)) this.metrics.linkedPlacements++;
  }

  private damageObstacle(o: Obstacle, dmg: number): void {
    if (this.isLinked(o.ref.x, o.ref.y)) {
      const reduced = dmg * LINK_DAMAGE_MULT;
      this.metrics.linkSavedDamage += dmg - reduced;
      dmg = reduced;
    }
    o.ref.hp -= dmg;
    if (o.ref.hp > 0) {
      // 024新規: 自由長を超えた塔は、被弾の揺れで超過分に比例して即座に折れうる
      if (o.kind === 'turret') {
        const over = this.overstressOf(o.ref);
        if (over > 0 && this.towerRng() < OVERSTRESS_HIT_CHANCE * over) this.collapseTower(o.ref, false);
      }
      return;
    }
    this.linkedCache = null;
    this.shieldedCache = null;
    if (o.kind === 'barricade') {
      this.barricades = this.barricades.filter((b) => b.id !== o.ref.id);
      this.metrics.barricadesLost++;
    } else {
      this.destroyTurret(o.ref);
    }
  }

  /**
   * 射線上（始点・終点を除く中間マス）にobstacle（バリケード or タレット）があれば、それを返す
   * （v2 FIXの対象をタレットにも拡張、016）。距離を維持したまま撃ち続けるarcher(range>1)に対しても、
   * どちらのobstacleも身代わりになれる。Bresenhamで射線上の中間マスを辿り、最初に見つかったものを返す
   */
  private lineOfSightObstacle(x1: number, y1: number, x2: number, y2: number): Obstacle | undefined {
    let x = x1;
    let y = y1;
    const dx = Math.abs(x2 - x1);
    const dy = Math.abs(y2 - y1);
    const sx = x1 < x2 ? 1 : -1;
    const sy = y1 < y2 ? 1 : -1;
    let err = dx - dy;
    while (x !== x2 || y !== y2) {
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        x += sx;
      }
      if (e2 < dx) {
        err += dx;
        y += sy;
      }
      if (x === x2 && y === y2) break;
      const o = this.obstacleAt(x, y);
      if (o) return o;
    }
    return undefined;
  }

  /** 既に掘った道(FLOOR)だけを通ってホーム(x=0)へ戻るのに必要なマス数をBFSで求める */
  private bfsDistanceToHome(): number {
    if (this.player.x === 0) return 0;
    const visited = new Uint8Array(LENGTH * LANE_COUNT);
    const startIdx = this.player.x * LANE_COUNT + this.player.y;
    visited[startIdx] = 1;
    let queue: number[] = [startIdx];
    let qi = 0;
    let dist = 0;
    while (qi < queue.length) {
      const levelSize = queue.length - qi;
      dist++;
      for (let i = 0; i < levelSize; i++) {
        const idx = queue[qi++];
        const x = Math.floor(idx / LANE_COUNT);
        const y = idx % LANE_COUNT;
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
          const nx = x + dx;
          const ny = y + dy;
          if (!this.inBounds(nx, ny)) continue;
          const nidx = nx * LANE_COUNT + ny;
          if (visited[nidx]) continue;
          if (nx === 0) return dist;
          if (this.tileAt(nx, ny) !== TILE.FLOOR) continue;
          visited[nidx] = 1;
          queue.push(nidx);
        }
      }
    }
    return Infinity;
  }
  private estFuelToReturn(): number | null {
    const dist = this.bfsDistanceToHome();
    if (!Number.isFinite(dist)) return null;
    return Math.ceil(dist * PASSIVE_FUEL_DRAIN * this.lanternMult());
  }

  private recommendedHp(): number {
    return recommendedHpForBand(bandAt(this.player.x));
  }
  private combatRiskLevel(): RiskLevel {
    return riskLevelForRatio(this.maxHp(), this.recommendedHp());
  }
  private computeMiningRisk(fuel: number, estReturn: number | null): RiskLevel {
    if (estReturn === null) return 'safe';
    if (fuel <= estReturn + RISK_DANGER_MARGIN) return 'danger';
    if (fuel <= estReturn * RISK_CAUTION_MULT) return 'caution';
    return 'safe';
  }
  private static readonly RISK_ORDER: Record<RiskLevel, number> = { safe: 0, caution: 1, danger: 2 };

  /** 夜フェーズかつどの拠点圏内にもいない場合に発火する新規ヒント（013新規） */
  private computeRaidRisk(): RiskLevel {
    if (this.phase !== 'night') return 'safe';
    if (this.inBaseRadius(this.player.x)) return 'safe';
    const dist = this.nearestBaseDistance(this.player.x);
    if (dist <= RAID_CAUTION_DIST) return 'caution';
    return 'danger';
  }

  /** タレットのパトロール圏（同レーン上のx方向チェビシェフ距離）。品質・連携が既存投資通り効く（022新規） */
  private turretPatrolRange(t: Turret): number {
    return (
      PATROL_RANGE_BASE +
      t.quality * PATROL_RANGE_QUALITY_MULT +
      (this.isLinked(t.x, t.y) ? PATROL_RANGE_LINK_BONUS : 0) +
      t.height * PATROL_HEIGHT_MULT
    );
  }
  /** 指定タイルがいずれかのタレットのパトロール圏内か（022新規） */
  private inPatrolCorridor(x: number, y: number): boolean {
    return this.patrolCoverage(x, y) !== 'none';
  }
  /**
   * 指定タイルのパトロール圏の種類（024新規）。梁で繋がった塔は、繋がった塔群のレーン範囲全体を
   * 回廊として覆い（'woven'、燃料消費がさらに軽い）、梁の無い塔は022と同じく自分のレーンだけを覆う（'lane'）
   */
  private patrolCoverage(x: number, y: number): 'none' | 'lane' | 'woven' {
    let best: 'none' | 'lane' | 'woven' = 'none';
    for (const t of this.turrets) {
      if (Math.abs(x - t.x) > this.turretPatrolRange(t)) continue;
      if (this.topBeamLevel(t) > 0) {
        const [lo, hi] = this.corridorLanes(t);
        if (y >= lo && y <= hi) return 'woven';
      }
      if (t.y === y) best = 'lane';
    }
    return best;
  }

  // ---- 塔・梁（024新規） ----
  private turretById(id: number): Turret | undefined {
    return this.turrets.find((t) => t.id === id);
  }
  private topBeamLevel(t: Turret): number {
    let m = 0;
    for (const b of this.beams) if ((b.aId === t.id || b.bId === t.id) && b.level > m) m = b.level;
    return m;
  }
  /** 043 2回目: 自由長を測る支えの高さ＝最も高い梁と、外した梁の仮の支え（unbeamGrace の間）の高い方 */
  private supportLevel(t: Turret): number {
    const top = this.topBeamLevel(t);
    if (t.propUntil !== undefined && this.tick < t.propUntil && (t.propLevel ?? 0) > top) return Math.min(t.propLevel ?? 0, t.height);
    return top;
  }
  private freeLengthOf(t: Turret): number {
    return t.height - this.supportLevel(t);
  }
  private overstressOf(t: Turret): number {
    return Math.max(0, this.freeLengthOf(t) - this.slenderOf(t));
  }
  /** 041: 描画用の梁の柵の一覧（拠点ごと・梁で繋がった塔群ごとに、塞ぐレーンと叩かれる梁） */
  private beamWallsNow(): BeamWall[] {
    if (TUNE.beamWall <= 0) return [];
    const out: BeamWall[] = [];
    for (const base of this.allBases()) {
      const r = this.radiusFor(base);
      const seen = new Set<string>();
      for (const b of this.beams) {
        const a = this.turretById(b.aId);
        if (!a || Math.abs(a.x - base.x) > r) continue;
        const [lo0, hi0] = this.corridorLanes(a);
        const lo = Math.max(0, lo0 - TUNE.beamWallReach);
        const hi = Math.min(LANE_COUNT - 1, hi0 + TUNE.beamWallReach);
        const key = `${lo}-${hi}`;
        const top = this.beamWallAt(base.x + r + 1, base.x + r, lo0);
        if (!top || seen.has(key)) continue;
        seen.add(key);
        const hp = TUNE.wallStakes > 0 ? (top.stakeHp ?? top.maxHp) : top.hp;
        out.push({ baseX: base.x, radius: r, lo, hi, beamId: top.id, level: top.level, hp, maxHp: top.maxHp });
      }
    }
    return out;
  }
  /** 041: 塔の立つ区画の地盤（塔の属する拠点のx×レーン） */
  groundAt(x: number, y: number): Ground {
    const base = this.allBases().find((b) => Math.abs(x - b.x) <= this.radiusFor(b));
    return groundOf(this.seed, base ? base.x : x, y);
  }
  private slenderOf(t: Turret): number {
    const base = TUNE.groundMode === 0 ? SLENDER_LIMIT : slenderOfGround(this.groundAt(t.x, t.y));
    // 045: 雨の夜は雨の帯のレーンの塔の上限が下がる（夜明けに戻る）
    if (this.phase === 'night' && this.rainTonight().includes(rainZoneOfLane(t.y))) return Math.min(base, TUNE.rainLimit + this.towerTroughLiftOf(t));
    return base;
  }
  /** 045: 地盤だけの上限（雨を除く） */
  private baseSlenderOf(t: Turret): number {
    return TUNE.groundMode === 0 ? SLENDER_LIMIT : slenderOfGround(this.groundAt(t.x, t.y));
  }
  /** 045: 今夜（昼は次の夜）の雨の帯 */
  // ---- 047: 樋（046-mining-rainshaft の移植） ----
  /** 樋を据えられる時間か（樋あり・天気あり・昼・今夜の雨が道に降り出すまで） */
  troughOpen(): boolean {
    return TUNE.troughMode > 0 && TUNE.weather > 0 && this.phase === 'day' && this.phaseTicksLeft > TUNE.rainRoadLead;
  }
  /** 049: 今夜の樋の一覧（描画・ボット用） */
  towerTroughList(): { id: number; baseX: number; zone: number; lift: number; cost: number }[] {
    return this.towerTroughs.map((q) => ({ ...q }));
  }
  /** 今いるマスで樋を据えられない理由（据えられれば null） */
  troughWhyNot(): string | null {
    if (TUNE.troughMode === 2) return this.towerTroughWhyNot(this.towerTroughTarget());
    if (TUNE.troughMode <= 0 || TUNE.weather <= 0) return '樋なし';
    if (this.phase !== 'day') return '夜は据えられない';
    if (this.phaseTicksLeft <= TUNE.rainRoadLead) return '今夜の雨が降り出した';
    if (this.troughsToday >= TUNE.troughMax) return `今日の樋は${TUNE.troughMax}つまで`;
    const p = this.player;
    if (this.inBaseRadius(p.x) || p.x < TUNE.troughMinX) return '拠点の近くは据えられない';
    if (this.troughs.some((t) => t.hit === null && Math.abs(t.x - p.x) + Math.abs(t.y - p.y) <= 1)) return 'すぐ隣に樋がある';
    if (this.troughWalls(p.x, p.y).length === 0) return 'まわりに壁が無い';
    if (p.money < TUNE.troughCost) return `お金が足りない(¥${TUNE.troughCost})`;
    return null;
  }
  /** 樋のまわりで濡れる壁: マンハッタン距離2以内の掘れる壁を、坑道の先（右）→上下→斜め前→後ろ→2つ上下→斜め後ろ→2つ後ろの順に最大 wetPerTunnel 個 */
  private troughWalls(x: number, y: number): [number, number][] {
    const out: [number, number][] = [];
    for (const [dx, dy] of TROUGH_OFFSETS) {
      const nx = x + dx;
      const ny = y + dy;
      if (!this.inBounds(nx, ny) || nx > FIELD_WIDTH) continue;
      const t = this.tiles[nx * LANE_COUNT + ny] as TileId;
      if (!DIGGABLE.includes(t)) continue;
      out.push([nx, ny]);
      if (out.length >= TUNE.wetPerTunnel) break;
    }
    return out;
  }
  // ---- 049新規: 塔の樋（troughMode 2）。昼、拠点の塔の隣で Y＝その塔の足元に樋を据える。今夜その塔の帯に雨が降れば、
  //      その塔の雨の上限が rainLimit＋lift（地盤の上限まで）になる（梁の代わりの雨の支え）。夜明けに片付く ----
  private towerTroughs: { id: number; baseX: number; zone: number; lift: number; cost: number }[] = [];
  /** 塔 t の属する拠点のx（拠点圏の外なら null） */
  private baseXOf(t: { x: number }): number | null {
    const b = this.allBases().find((q) => Math.abs(t.x - q.x) <= this.radiusFor(q));
    return b ? b.x : null;
  }
  /** 拠点 baseX・帯 zone に次に据える樋の段（0＝据えられない） */
  towerTroughLiftNext(baseX: number, zone: number): number {
    const k = this.towerTroughs.filter((q) => q.baseX === baseX && q.zone === zone).length;
    return Math.max(0, Math.floor(TUNE.towerTroughLift - k * TUNE.troughDecay + 1e-9));
  }
  /** 拠点 baseX・帯 zone に次に据える樋の値段（同じ拠点のもう1つの帯に今日の樋があれば troughSplitCost） */
  towerTroughCostNext(baseX: number, zone: number): number {
    const split = TUNE.troughSplitCost > 0 && this.towerTroughs.some((q) => q.baseX === baseX && q.zone !== zone);
    return split ? TUNE.troughSplitCost : TUNE.troughCost;
  }
  /** 塔の今夜の樋の段（無ければ 0） */
  towerTroughLiftOf(t: { id: number }): number {
    const q = this.towerTroughs.find((o) => o.id === t.id);
    return q ? q.lift : 0;
  }
  /** Y で樋を据える相手の塔: 向いている方の隣の塔、無ければ上下左右の隣で樋の無い塔 */
  private towerTroughTarget(dir?: Dir): Turret | undefined {
    if (dir) return this.adjacentTurret(dir);
    let any: Turret | undefined;
    for (const d of ['up', 'down', 'right', 'left'] as Dir[]) {
      const t = this.adjacentTurret(d);
      if (!t || t.height <= 0) continue;
      any = any ?? t;
      if (!this.towerTroughs.some((q) => q.id === t.id)) return t;
    }
    return any;
  }
  /** 塔 t に樋を据えられない理由（据えられれば null） */
  towerTroughWhyNot(t: Turret | undefined): string | null {
    if (TUNE.weather <= 0) return '樋なし';
    if (this.phase !== 'day') return '夜は据えられない';
    if (this.phaseTicksLeft <= TUNE.rainRoadLead) return '今夜の雨が降り出した';
    if (!t) return '塔の隣で据える';
    if (t.height <= 0) return '塔が無い';
    const bx = this.baseXOf(t);
    if (bx === null) return '拠点の塔だけ';
    if (this.towerTroughs.some((q) => q.id === t.id)) return 'この塔は据えてある';
    const zone = rainZoneOfLane(t.y);
    if (this.towerTroughLiftNext(bx, zone) <= 0) return 'この帯の水は分け切った';
    const cost = this.towerTroughCostNext(bx, zone);
    if (this.player.money < cost) return `お金が足りない(¥${cost})`;
    return null;
  }
  private applyTowerTrough(dir?: Dir): void {
    const t = this.towerTroughTarget(dir);
    if (this.towerTroughWhyNot(t) !== null || !t) return;
    const bx = this.baseXOf(t)!;
    const zone = rainZoneOfLane(t.y);
    const lift = this.towerTroughLiftNext(bx, zone);
    const cost = this.towerTroughCostNext(bx, zone);
    this.player.money -= cost;
    this.troughsToday++;
    this.towerTroughs.push({ id: t.id, baseX: bx, zone, lift, cost });
    this.metrics.troughsPlaced++;
    this.metrics.troughSpent += cost;
    if (this.towerTroughs.some((q) => q.baseX === bx && q.zone !== zone)) this.metrics.troughSplits++;
  }
  private applyTrough(dir?: Dir): void {
    if (TUNE.troughMode === 2) return this.applyTowerTrough(dir);
    if (this.troughWhyNot() !== null) return;
    const p = this.player;
    p.money -= TUNE.troughCost;
    this.troughsToday++;
    this.troughs.push({ x: p.x, y: p.y, hit: null });
    this.metrics.troughsPlaced++;
    this.metrics.troughSpent += TUNE.troughCost;
  }
  /** 日暮れ: 昨日の濡れた鉱脈が乾き、昨夜当たった樋は役目を終え、今日据えた樋は今夜の雨の帯なら当たり（外れは無駄） */
  private troughNightfall(): void {
    if (TUNE.troughMode === 2) {
      const zones = this.rainTonight();
      for (const q of this.towerTroughs) {
        if (zones.includes(q.zone)) this.metrics.troughsHit++;
        else this.metrics.troughsWasted++;
      }
    }
    for (const w of this.wets) {
      const i = w.x * LANE_COUNT + w.y;
      if (this.tiles[i] === TILE.WET) {
        this.tiles[i] = w.prev;
        this.metrics.wetDried++;
      }
    }
    this.wets = [];
    this.wetZ = [];
    const zones = this.rainTonight();
    const next: { x: number; y: number; hit: boolean | null }[] = [];
    for (const t of this.troughs) {
      if (t.hit !== null) continue;
      if (zones.includes(rainZoneOfLane(t.y))) {
        t.hit = true;
        this.metrics.troughsHit++;
        next.push(t);
      } else this.metrics.troughsWasted++;
    }
    this.troughs = next;
  }
  /** 夜明け: 当たった樋のまわりの壁が濡れた鉱脈になる（その日の日暮れに乾く） */
  private troughDawn(): void {
    this.troughsToday = 0;
    this.towerTroughs = [];
    this.wetZ = TUNE.troughMode > 0 && this.metrics.nightsSurvived > 0 ? rainAt(this.seed, this.metrics.nightsSurvived - 1) : [];
    for (const t of this.troughs) {
      if (!t.hit) continue;
      for (const [x, y] of this.troughWalls(t.x, t.y)) {
        const i = x * LANE_COUNT + y;
        const prev = this.tiles[i] as TileId;
        const band = Math.max(0, bandAt(x));
        const value = Math.round(TUNE.wetBase * (1 + band * 0.12)) + oreValue(prev, band);
        this.digProgress.delete(i);
        this.tiles[i] = TILE.WET;
        this.wets.push({ x, y, value, prev });
        this.metrics.wetMade++;
      }
    }
  }
  /** 濡れた鉱脈を掘る: 積荷に1つ乗る（揺れのボーナスは乗らない） */
  private mineWet(x: number, y: number): void {
    const i = x * LANE_COUNT + y;
    const w = this.wets.find((q) => q.x === x && q.y === y);
    this.tiles[i] = TILE.FLOOR;
    this.wets = this.wets.filter((q) => q !== w);
    const p = this.player;
    if (w && TUNE.wetCalm > 0) {
      const before = p.tremor;
      p.tremor = Math.max(0, p.tremor - TUNE.wetCalm);
      this.metrics.wetCalmed += before - p.tremor;
    }
    if (w && TUNE.wetCash > 0) {
      p.money += w.value;
      this.metrics.moneyEarned += w.value;
      this.todayEarned += w.value;
      this.metrics.wetValue += w.value;
      this.metrics.wetMined++;
    } else if (w && p.cargoUnits < this.maxCapacity()) {
      p.cargoUnits++;
      p.cargoValue += w.value;
      this.metrics.wetValue += w.value;
      this.metrics.wetMined++;
    }
  }
  /** 昨夜雨の降った帯（今日は濡れた帯）。夜・1日目・樋なしは空 */
  wetZones(): number[] {
    return this.wetZ;
  }
  private wetZ: number[] = [];
  /** 雨の翌日、ここは濡れていて揺れがたまりやすいか（当たった樋のまわり troughDry マス以内は濡れない） */
  private wetGroundAt(x: number, y: number): boolean {
    if (TUNE.rainTremor <= 0 || TUNE.troughMode <= 0) return false;
    if (!this.wetZ.length || !this.wetZ.includes(rainZoneOfLane(y))) return false;
    return !this.troughDryAt(x, y);
  }
  /** 047 3回目: 当たった樋のそばの踊り場か（雨の翌日の昼だけ） */
  troughRestAt(x: number, y: number): boolean {
    if (this.phase !== 'day' || !this.wetZ.length) return false;
    return this.troughs.some((t) => t.hit && Math.abs(t.x - x) + Math.abs(t.y - y) <= TUNE.troughRestR);
  }
  /** 047 3回目: 当たった樋の乾いた足場か（まわり troughDry 以内、dryLane なら樋のレーンの拠点側も） */
  troughDryAt(x: number, y: number): boolean {
    if (!this.wetZ.length || !this.wetZ.includes(rainZoneOfLane(y))) return false;
    return this.troughs.some((t) => t.hit && (Math.abs(t.x - x) + Math.abs(t.y - y) <= TUNE.troughDry || (TUNE.dryLane > 0 && t.y === y && x <= t.x + TUNE.troughDry)));
  }
  /** 049: 昼の予報。weather 3＝確率つき、1＝確か（降る帯 1・乾く帯 0、雨なしは全部 0）、2＝見えない（null） */
  rainOddsNow(): [number, number, number] | null {
    if (TUNE.weather === 3) return rainOddsAt(this.seed, this.metrics.nightsSurvived);
    if (TUNE.weather === 1) {
      const z = this.rainTonight();
      return [0, 1, 2].map((i) => (z.includes(i) ? 1 : 0)) as [number, number, number];
    }
    return null;
  }
  rainTonight(): number[] {
    return rainAt(this.seed, this.metrics.nightsSurvived);
  }
  /** 045: いま雨が降っている帯（日暮れの rainRoadLead tick 前から夜明けまで） */
  rainFalling(): number[] {
    if (TUNE.weather <= 0) return [];
    if (this.phase === 'night' || this.phaseTicksLeft <= TUNE.rainRoadLead) return this.rainTonight();
    return [];
  }
  /** 045: 次の夜の雨で、塔 t の上限（雨が無ければ地盤の上限） */
  private nextSlenderOf(t: Turret, zones: number[]): number {
    const b = this.baseSlenderOf(t);
    return zones.includes(rainZoneOfLane(t.y)) ? Math.min(b, TUNE.rainLimit + this.towerTroughLiftOf(t)) : b;
  }
  /**
   * 045: 日暮れの雨。雨の帯のレーンの塔で、雨の上限を超えた塔は min(1, rainCheck×超えた段) の確率で折れ、
   * 支え（梁か足場）の高さ＋max(0, rainLimit−rainDrop) まで崩れる。拠点ごとに「壁（今夜の帯の柵）か支え（雨で上限を超えた塔）を諦めていたか」を数える
   */
  private rainNightfall(): void {
    const n = this.metrics.nightsSurvived;
    const zones = this.rainTonight();
    if (zones.length === 0) return;
    this.metrics.rainNights++;
    const side = sideAt(this.seed, n);
    for (const base of this.allBases()) {
      const towers = this.turrets.filter((t) => t.height > 0 && Math.abs(t.x - base.x) <= this.radiusFor(base));
      if (towers.length === 0) continue;
      this.metrics.rainBaseNights++;
      const wallMiss = side >= 0 && !this.wallCoversBand(base, SIDE_LANES[side][0], SIDE_LANES[side][1]);
      const coverMiss = towers.some((t) => zones.includes(rainZoneOfLane(t.y)) && this.overstressOf(t) > 0);
      if (wallMiss) this.metrics.wallMissNights++;
      this.rainWallOf.set(base, !wallMiss);
      if (coverMiss) this.metrics.coverMissNights++;
      if (wallMiss !== coverMiss) this.metrics.choseNights++;
      if (!wallMiss && !coverMiss) this.metrics.bothNights++;
    }
    if (TUNE.rainCheck <= 0) return;
    for (const t of [...this.turrets]) {
      if (!this.turrets.includes(t) || !zones.includes(rainZoneOfLane(t.y))) continue;
      // 049: 塔の樋が守った段（樋が無ければ折れていた段）
      const lift = this.towerTroughLiftOf(t);
      if (lift > 0) {
        const over0 = this.freeLengthOf(t) - Math.min(this.baseSlenderOf(t), TUNE.rainLimit);
        const sup = this.supportLevel(t) + Math.max(0, TUNE.rainLimit - TUNE.rainDrop);
        const lost0 = over0 > 0 && rainRoll(this.seed, n, t.id) < Math.min(1, TUNE.rainCheck * over0) ? Math.max(0, t.height - sup) : 0;
        const over1 = this.overstressOf(t);
        const lost1 = over1 > 0 && rainRoll(this.seed, n, t.id) < Math.min(1, TUNE.rainCheck * over1) ? Math.max(0, t.height - sup) : 0;
        if (lost0 > lost1) {
          this.metrics.troughSavedSegs += lost0 - lost1;
          for (let h = t.height - lost0; h < t.height - lost1; h++) this.metrics.troughSavedValue += RAISE_BASE_COST + RAISE_COST_PER_LEVEL * h;
          this.metrics.troughSaves++;
        }
      }
      const over = this.overstressOf(t);
      if (over <= 0) continue;
      if (rainRoll(this.seed, n, t.id) >= Math.min(1, TUNE.rainCheck * over)) continue;
      const keep = this.supportLevel(t) + Math.max(0, TUNE.rainLimit - TUNE.rainDrop);
      const lost = t.height - keep;
      if (lost <= 0) continue;
      t.height = keep;
      t.raiseProgress = 0;
      this.metrics.towerCollapses++;
      this.metrics.segmentsLost += lost;
      this.metrics.rainBreaks++;
      this.metrics.rainLost += lost;
      // 梁より低くなった塔の梁は落ちる
      const fallen = this.beams.filter((b) => (b.aId === t.id || b.bId === t.id) && b.level > t.height);
      if (fallen.length) this.beams = this.beams.filter((b) => !fallen.includes(b));
    }
  }
  private beamMaxHp(level: number): number {
    return BEAM_HP + Math.round(TUNE.beamHpPerLevel * level);
  }
  /**
   * 041: 梁の柵。拠点の外から拠点圏（|x−拠点|≤半径）へ踏み込むマス (nx,ny) が、その拠点の梁で編んだ塔群の
   * 回廊のレーン（最小〜最大）±beamWallReach に入っていれば、夜のレイダーは踏み込めず、その群の最も高い梁を叩く。
   * 返り値は叩かれる梁（無ければnull）。040 の「梁は拠点を囲む輪の1辺で、横切る歩兵を止める」を帯状のフィールドへ写したもの
   */
  private beamWallAt(fromX: number, nx: number, ny: number): Beam | null {
    if (TUNE.beamWall <= 0 || this.beams.length === 0) return null;
    let best: Beam | null = null;
    for (const base of this.allBases()) {
      const r = this.radiusFor(base);
      if (Math.abs(nx - base.x) > r || Math.abs(fromX - base.x) <= r) continue;
      for (const b of this.beams) {
        const a = this.turretById(b.aId);
        if (!a || Math.abs(a.x - base.x) > r) continue;
        const [lo, hi] = this.corridorLanes(a);
        if (ny < lo - TUNE.beamWallReach || ny > hi + TUNE.beamWallReach) continue;
        if (TUNE.wallStakes > 0 && (b.stakeHp ?? b.maxHp) <= 0) continue;
        if (!best || b.level > best.level) best = b;
      }
    }
    return best;
  }
  private turretRange(t: Turret): number {
    return TURRET_RANGE + Math.floor(t.height / TOWER_RANGE_STEP) + this.troughRangeOf(t);
  }
  /** 049 v0.3.0: 当たった樋の射程（今夜の雨の帯の塔に樋があれば troughRange） */
  troughRangeOf(t: { id: number; y: number }): number {
    if (TUNE.troughRange <= 0 || this.phase !== 'night' || this.towerTroughs.length === 0) return 0;
    if (!this.towerTroughs.some((q) => q.id === t.id)) return 0;
    return this.rainTonight().includes(rainZoneOfLane(t.y)) ? TUNE.troughRange : 0;
  }
  private raiseCostOf(t: Turret): number {
    return RAISE_BASE_COST + RAISE_COST_PER_LEVEL * t.height;
  }
  private beamCostOf(level: number): number {
    return BEAM_BASE_COST + BEAM_COST_PER_LEVEL * level;
  }
  /** 梁で繋がった塔群（連結成分）のレーン範囲 */
  private corridorLanes(t: Turret): [number, number] {
    let lo = t.y;
    let hi = t.y;
    const seen = new Set<number>([t.id]);
    const stack = [t.id];
    while (stack.length > 0) {
      const id = stack.pop()!;
      for (const b of this.beams) {
        const other = b.aId === id ? b.bId : b.bId === id ? b.aId : -1;
        if (other < 0 || seen.has(other)) continue;
        seen.add(other);
        const o = this.turretById(other);
        if (!o) continue;
        lo = Math.min(lo, o.y);
        hi = Math.max(hi, o.y);
        stack.push(other);
      }
    }
    return [lo, hi];
  }
  private pairLevel(aId: number, bId: number): number {
    let m = 0;
    for (const b of this.beams) {
      if ((b.aId === aId && b.bId === bId) || (b.aId === bId && b.bId === aId)) m = Math.max(m, b.level);
    }
    return m;
  }
  /**
   * 自由長超過による崩落（024新規）。「最高の梁＋SLENDER_LIMIT」より上の段が折れて落ちる。
   * 塔自身も損傷し、隣接していたプレイヤーは落下物でダメージを受ける
   */
  private collapseTower(t: Turret, cascade: boolean): void {
    const keep = this.supportLevel(t) + this.slenderOf(t);
    const lost = t.height - keep;
    if (lost <= 0) return;
    t.height = keep;
    t.raiseProgress = 0;
    this.metrics.towerCollapses++;
    if (cascade) this.metrics.cascadeCollapses++;
    this.metrics.segmentsLost += lost;
    if (chebyshev(t.x, t.y, this.player.x, this.player.y) <= 1 && this.player.dashInvulnTicks <= 0) {
      const dmg = this.hurtPlayer(FALL_DMG_PER_SEGMENT * lost);
      this.metrics.fallDamage += dmg;
    }
    t.hp -= COLLAPSE_HP_FRAC * t.maxHp;
    if (t.hp <= 0) this.destroyTurret(t);
  }
  /** タレット（塔）の破壊（024新規）。架かっていた梁は落ち、相手の塔は自由長が伸びて連鎖崩落しうる */
  private destroyTurret(t: Turret): void {
    if (!this.turrets.includes(t)) return;
    this.turrets = this.turrets.filter((o) => o.id !== t.id);
    this.metrics.turretsLost++;
    if (t.height > 0) {
      this.metrics.towersLost++;
      this.metrics.heightLostToRaids += t.height;
    }
    this.linkedCache = null;
    this.shieldedCache = null;
    const partners: number[] = [];
    for (const b of this.beams) {
      if (b.aId === t.id) partners.push(b.bId);
      else if (b.bId === t.id) partners.push(b.aId);
    }
    this.beams = this.beams.filter((b) => b.aId !== t.id && b.bId !== t.id);
    for (const id of partners) {
      const o = this.turretById(id);
      if (o && this.overstressOf(o) > 0) this.collapseTower(o, true);
    }
  }
  /** v2新規: 高い塔が呼び寄せる追加の襲撃数（拠点ごとの塔の高さの合計÷LURE_RAID_STEP、切り捨て） */
  private lureRaidCount(): number {
    let n = 0;
    for (const base of this.allBases()) {
      let total = 0;
      for (const t of this.turrets) if (Math.abs(t.x - base.x) <= this.radiusFor(base)) total += t.height;
      n += Math.floor(total / LURE_RAID_STEP);
    }
    return n;
  }
  /** v2新規: この塔に架かる最も高い梁（無ければnull） */
  private topBeamOf(t: Turret): Beam | null {
    let best: Beam | null = null;
    for (const b of this.beams) if ((b.aId === t.id || b.bId === t.id) && (!best || b.level > best.level)) best = b;
    return best;
  }
  /** v2新規: 梁への攻撃。耐久が尽きると梁が落ち、両塔は自由長が伸びて超過分に応じその場で折れうる（連鎖崩落として数える） */
  private damageBeam(b: Beam, dmg: number): void {
    b.hp -= dmg;
    if (b.hp > 0) return;
    this.beams = this.beams.filter((o) => o.id !== b.id);
    this.metrics.beamsLost++;
    for (const id of [b.aId, b.bId]) {
      const t = this.turretById(id);
      if (!t) continue;
      const over = this.overstressOf(t);
      if (over > 0 && this.towerRng() < OVERSTRESS_HIT_CHANCE * over) this.collapseTower(t, true);
    }
  }
  /** 毎tick: 自由長を超えた塔は超過分に比例して崩落しうる（夜は揺れが強い） */
  private tickTowers(): void {
    for (const t of [...this.turrets]) {
      if (!this.turrets.includes(t)) continue;
      const over = this.overstressOf(t);
      if (over <= 0) continue;
      const chance = OVERSTRESS_COLLAPSE_CHANCE * over * (this.phase === 'night' ? OVERSTRESS_NIGHT_MULT : 1);
      if (this.towerRng() < chance) this.collapseTower(t, false);
    }
  }
  private adjacentTurret(dir: Dir): Turret | undefined {
    const { nx, ny } = adjacentTile(this.player.x, this.player.y, dir);
    const targetX = dir === 'left' || dir === 'right' ? Math.max(0, Math.min(FIELD_WIDTH, nx)) : this.player.x;
    const targetY = dir === 'up' || dir === 'down' ? ny : this.player.y;
    return this.turretAt(targetX, targetY);
  }
  /** 積み増し（024新規）。開始時に費用を払い、RAISE_TICKSの作業で高さ+1 */
  private applyRaise(dir: Dir): void {
    const t = this.adjacentTurret(dir);
    if (!t || t.height >= TOWER_MAX_HEIGHT) return;
    if (t.raiseProgress === 0) {
      const cost = this.raiseCostOf(t);
      if (this.player.money < cost) return;
      this.player.money -= cost;
    }
    this.stashDigging();
    this.player.digging = null;
    t.raiseProgress++;
    this.metrics.towerWorkTicks++;
    this.towerWork = { kind: 'raise', turretId: t.id, progress: t.raiseProgress, total: RAISE_TICKS };
    if (t.raiseProgress >= RAISE_TICKS) {
      t.raiseProgress = 0;
      t.height++;
      this.metrics.raiseLevels++;
      this.metrics.maxTowerHeight = Math.max(this.metrics.maxTowerHeight, t.height);
      if (t.height >= 4 && this.metrics.tickToH4 < 0) this.metrics.tickToH4 = this.tick;
      if (t.height >= 8 && this.metrics.tickToH8 < 0) this.metrics.tickToH8 = this.tick;
      if (t.height >= 12 && this.metrics.tickToH12 < 0) this.metrics.tickToH12 = this.tick;
    }
  }
  /** 梁を架ける相手の塔を選ぶ: 架設中のものを優先、次に架けられる高さが最大、同点は近い方・id順 */
  private pickBeamPartner(a: Turret, partnerId?: number): { b: Turret; level: number; key: string } | null {
    let best: { b: Turret; level: number; key: string } | null = null;
    let bestScore = -Infinity;
    for (const b of this.turrets) {
      if (b.id === a.id) continue;
      // 043: 相手を指定した梁（架け替えで組を選ぶため）
      if (partnerId !== undefined && b.id !== partnerId) continue;
      const d = chebyshev(a.x, a.y, b.x, b.y);
      if (d > BEAM_SPAN) continue;
      if (!this.beamPairAllowed(a, b)) continue;
      const key = `${Math.min(a.id, b.id)}-${Math.max(a.id, b.id)}`;
      const pending = this.beamProgress.get(key);
      const level = Math.min(a.height, b.height);
      if (!pending && (level < 1 || level <= this.pairLevel(a.id, b.id))) continue;
      const score = (pending ? 10000 : 0) + level * 10 - d;
      if (score > bestScore) {
        bestScore = score;
        best = { b, level: pending ? pending.level : level, key };
      }
    }
    return best;
  }
  /** 043: その拠点で梁の架かった（または架設中の）塔の組のキー */
  private beamPairsAt(baseX: number): Set<string> {
    const base = this.allBases().find((b) => b.x === baseX);
    const r = base ? this.radiusFor(base) : 0;
    const out = new Set<string>();
    for (const b of this.beams) {
      const a = this.turretById(b.aId);
      if (!a || Math.abs(a.x - baseX) > r) continue;
      out.add(`${Math.min(b.aId, b.bId)}-${Math.max(b.aId, b.bId)}`);
    }
    for (const key of this.beamProgress.keys()) {
      const a = this.turretById(Number(key.split('-')[0]));
      if (a && Math.abs(a.x - baseX) <= r) out.add(key);
    }
    return out;
  }
  /** 043: 塔 a・b を梁で結べるか（レーンの差の上限と、拠点ごとの梁の組の数の上限） */
  private beamPairAllowed(a: Turret, b: Turret): boolean {
    if (TUNE.beamMaxDy > 0 && Math.abs(a.y - b.y) > TUNE.beamMaxDy) return false;
    if (TUNE.beamPairsPerBase <= 0) return true;
    const base = this.allBases().find((o) => Math.abs(a.x - o.x) <= this.radiusFor(o));
    if (!base) return true;
    const pairs = this.beamPairsAt(base.x);
    const key = `${Math.min(a.id, b.id)}-${Math.max(a.id, b.id)}`;
    return pairs.has(key) || pairs.size < TUNE.beamPairsPerBase;
  }
  /** 043: 拠点の柵が帯のレーン lo〜hi を全部塞いでいるか（杭が尽きた柵は数えない） */
  wallCoversBand(base: Base, lo: number, hi: number): boolean {
    if (TUNE.beamWall <= 0) return false;
    const r = this.radiusFor(base);
    for (let y = lo; y <= hi; y++) {
      let covered = false;
      for (const b of this.beams) {
        const a = this.turretById(b.aId);
        if (!a || Math.abs(a.x - base.x) > r) continue;
        if (TUNE.wallStakes > 0 && (b.stakeHp ?? b.maxHp) <= 0) continue;
        const [l, h] = this.corridorLanes(a);
        if (y >= l - TUNE.beamWallReach && y <= h + TUNE.beamWallReach) {
          covered = true;
          break;
        }
      }
      if (!covered) return false;
    }
    return true;
  }
  /**
   * 043新規（042 の梁を外す）: 隣接(dir)する塔に架かる梁の組（その塔の最も高い梁の相手との、段違いの梁すべて）を外す。
   * unbeamTicks の作業で外れ、梁の費用×unbeamRefund が戻る。外した時はその場で折れの判定をしない（自由長が上限を超えた塔は毎tickの判定で折れうる）
   */
  private applyUnbeam(dir: Dir): void {
    const a = this.adjacentTurret(dir);
    if (!a) return;
    const top = this.topBeamOf(a);
    if (!top) return;
    const key = `${Math.min(top.aId, top.bId)}-${Math.max(top.aId, top.bId)}`;
    if (!this.unbeamWork || this.unbeamWork.key !== key) this.unbeamWork = { key, progress: 0 };
    this.stashDigging();
    this.player.digging = null;
    this.unbeamWork.progress++;
    this.metrics.towerWorkTicks++;
    this.towerWork = { kind: 'unbeam', turretId: a.id, progress: this.unbeamWork.progress, total: TUNE.unbeamTicks };
    if (this.unbeamWork.progress < TUNE.unbeamTicks) return;
    this.unbeamWork = null;
    const [x, y] = key.split('-').map(Number);
    const gone = this.beams.filter((b) => (b.aId === x && b.bId === y) || (b.aId === y && b.bId === x));
    this.beams = this.beams.filter((b) => !gone.includes(b));
    let refund = 0;
    for (const b of gone) refund += this.beamCostOf(b.level) * TUNE.unbeamRefund;
    // 2回目: 外した梁の高さを、両方の塔に unbeamGrace tick の仮の支えとして残す
    if (TUNE.unbeamGrace > 0 && gone.length) {
      const lv = Math.max(...gone.map((b) => b.level));
      for (const id of [x, y]) {
        const t = this.turretById(id);
        if (!t) continue;
        if (t.propUntil === undefined || this.tick >= t.propUntil || (t.propLevel ?? 0) < lv) t.propLevel = lv;
        t.propUntil = this.tick + TUNE.unbeamGrace;
      }
      this.metrics.unbeamProps++;
    }
    refund = Math.round(refund);
    this.player.money += refund;
    this.metrics.unbeams++;
    // 3回目: 外した拠点を覚え、次の夜の始まりにその拠点に梁が1本も無ければ「外したのに架けられずに来た夜」と数える
    const ub = this.allBases().find((o) => Math.abs(a.x - o.x) <= this.radiusFor(o));
    if (ub) this.unbeamedBases.add(ub.x);
    this.metrics.unbeamBeams += gone.length;
    this.metrics.unbeamRefunded += refund;
  }
  /** 043: 拠点圏に入ったレイダーが塔を叩く。towerHits 回で1段崩す。叩いた塔の（叩かれる前の）高さを返す（塔が無ければ 0） */
  private hitTowerAt(base: Base): number {
    if (TUNE.towerHits <= 0) return 0;
    const r = this.radiusFor(base);
    let best: Turret | null = null;
    for (const t of this.turrets) {
      if (t.height <= 0 || Math.abs(t.x - base.x) > r) continue;
      if (!best || t.height > best.height || (t.height === best.height && t.id < best.id)) best = t;
    }
    if (!best) return 0;
    const hBefore = best.height;
    this.metrics.towerHitsTaken++;
    const n = (this.towerHitCount.get(best.id) ?? 0) + 1;
    if (n >= TUNE.towerHits) {
      this.towerHitCount.set(best.id, 0);
      best.height--;
      best.raiseProgress = 0;
      this.metrics.segmentsRazed++;
      const walled = this.rainWallOf.get(base);
      if (walled === true) this.metrics.wallKeptRazed++;
      else if (walled === false) this.metrics.wallMissRazed++;
      // 梁の高さより低くなった塔の梁は落ちる（相手の塔は自由長が伸びる）
      const fallen = this.beams.filter((b) => (b.aId === best!.id || b.bId === best!.id) && b.level > best!.height);
      if (fallen.length) {
        this.beams = this.beams.filter((b) => !fallen.includes(b));
        this.metrics.beamsLost += fallen.length;
      }
    } else this.towerHitCount.set(best.id, n);
    return hBefore;
  }
  /** 梁の架設（024新規）。開始時に費用を払い、BEAM_TICKSの作業で完成 */
  private applyBeam(dir: Dir, partnerId?: number): void {
    const a = this.adjacentTurret(dir);
    if (!a) return;
    const pick = this.pickBeamPartner(a, partnerId);
    if (!pick) return;
    let entry = this.beamProgress.get(pick.key);
    if (!entry) {
      const cost = this.beamCostOf(pick.level);
      if (this.player.money < cost) return;
      this.player.money -= cost;
      entry = { progress: 0, level: pick.level };
      this.beamProgress.set(pick.key, entry);
    }
    this.stashDigging();
    this.player.digging = null;
    entry.progress++;
    this.metrics.towerWorkTicks++;
    this.towerWork = { kind: 'beam', turretId: a.id, progress: entry.progress, total: BEAM_TICKS };
    if (entry.progress < BEAM_TICKS) return;
    this.beamProgress.delete(pick.key);
    // 架設中に塔が崩れて低くなっていれば、梁はその時点の低い方の高さに架かる（それでも既存の梁以下なら無駄になる）
    const level = Math.min(entry.level, a.height, pick.b.height);
    if (level < 1 || level <= this.pairLevel(a.id, pick.b.id)) return;
    if (!this.beamPairAllowed(a, pick.b)) return;
    this.beams.push({ id: this.nextBeamId++, aId: a.id, bId: pick.b.id, level, hp: this.beamMaxHp(level), maxHp: this.beamMaxHp(level) });
    this.metrics.beamsBuilt++;
    if (this.metrics.firstBeamTick < 0) this.metrics.firstBeamTick = this.tick;
  }

  /**
   * 帰還危険度の"実体"（022新規）。燃料マージン（現在燃料÷帰還推定燃料）と、帰路付近
   * （ホーム側・x方向RETURN_RISK_SCAN_RANGE以内）にいる夜間レイダーの数の両方から決まる。
   * この値自体は鑑定Lvに一切依存しない——燃料さえ足りていても、帰路に敵がいれば危険という
   * 021-finalが望んだ「敵密度・戦闘による停滞」の要素を最初から組み込む
   */
  private computeTrueReturnRisk(): RiskLevel {
    if (this.phase !== 'night') return 'safe';
    if (this.inBaseRadius(this.player.x)) return 'safe';
    // 026新規: 揺れ版は帰着線の揺れを燃料の余裕度に読み替える（危険線60＝余裕1.2倍、注意線40＝2.0倍に相当）
    let marginRatio: number;
    if (this.resource === 'tremor') {
      const est = this.estTremorAtReturn() ?? 0;
      marginRatio = est >= TUNE.dangerAt ? 1 : est >= TUNE.cautionAt ? 1.5 : 3;
    } else {
      const estReturn = this.estFuelToReturn();
      if (estReturn === null || estReturn === 0) return 'safe';
      marginRatio = this.player.fuel / estReturn;
    }
    let nearbyRaiders = 0;
    for (const e of this.enemies) {
      if (!e.isRaider) continue;
      if (e.x > this.player.x) continue; // ホーム側（帰路上）にいるレイダーのみ数える
      if (this.player.x - e.x <= RETURN_RISK_SCAN_RANGE) nearbyRaiders++;
    }
    if (marginRatio < 1.2 || nearbyRaiders >= 3) return 'danger';
    if (marginRatio < 2.0 || nearbyRaiders >= 1) return 'caution';
    return 'safe';
  }
  private static readonly RISK_STEPS: RiskLevel[] = ['safe', 'caution', 'danger'];
  /**
   * 鑑定Lvに応じた帰還危険度の表示精度（022新規）。Lv0はヒント自体を出さない（null）。
   * Lv1〜3は実体(trueLevel)に対し確率的に隣接1段階へずらす——鑑定は「知ること」だけに効き、
   * 実際の危険（trueLevel、＝computeTrueReturnRiskが返す値）自体は変えない
   */
  private displayedReturnRisk(trueLevel: RiskLevel): RiskLevel | null {
    const lv = Math.max(0, Math.min(3, this.player.appraisalLv));
    if (lv === 0) return null;
    const noiseChance = RETURN_RISK_NOISE_CHANCE[lv];
    if (this.riskRng() >= noiseChance) return trueLevel;
    const idx = Game.RISK_STEPS.indexOf(trueLevel);
    const dir = this.riskRng() < 0.5 ? -1 : 1;
    const nidx = Math.max(0, Math.min(Game.RISK_STEPS.length - 1, idx + dir));
    return Game.RISK_STEPS[nidx];
  }

  /**
   * 帰還時に寄るべきレーン（022新規、021のルート選択をレーン制フィールドへ翻案）。現在地の
   * x座標がパトロール圏に含まれるタレットのうち、現在レーンと異なりレーン変更コストが最小の
   * ものを推奨する。夜フェーズ・拠点圏外でのみ意味を持つ
   */
  private recommendedReturnLane(): number | null {
    if (this.phase !== 'night') return null;
    if (this.inBaseRadius(this.player.x)) return null;
    let best: number | null = null;
    let bestExtra = Infinity;
    for (const t of this.turrets) {
      if (t.y === this.player.y) continue;
      if (Math.abs(this.player.x - t.x) > this.turretPatrolRange(t)) continue;
      const extra = Math.abs(t.y - this.player.y);
      if (extra < bestExtra) {
        bestExtra = extra;
        best = t.y;
      }
    }
    return best;
  }

  /**
   * 拠点ごとの今夜の脅威予告（014新規）。spawnRaidWaveが夜フェーズ開始時に実際に行う
   * 「拠点からRAID_MIN_SPAWN_DIST以上離れた掘削済みタイルを候補にし、band依存の重みで
   * 最寄り拠点へ配分する」ロジックを、乱数を消費せず期待値として先読みする。
   * 昼フェーズ中のみ意味を持ち、夜フェーズ中は（予告はすでに解決済みのため）空配列を返す
   */
  private computeBaseForecasts(): BaseForecast[] {
    if (this.phase !== 'day') return [];
    const bases = this.allBases();
    const raidCount = Math.min(RAID_MAX_COUNT, RAID_BASE_COUNT + Math.floor(this.metrics.nightsSurvived / RAID_PER_NIGHT_DIV));
    const zoneWeight = new Map<number, number>(bases.map((b) => [b.x, 0]));
    // v3 FIX バグ#6: 予告のband係数(mult)には拠点自身の座標のband(常にhomeなら0)を使っていたが、
    // 実際にspawnRaidWaveが個々のレイダーへ与えるband係数は、そのレイダーの湧いたタイル
    // (picked.x、拠点から10マス以上離れた掘削済みの地）のbandを使う。特にhome拠点(x=0)は
    // どれだけ深く掘り進めても拠点自身のband常に0のままなので、この不一致により
    // 「深く掘るほど強くなるレイダー」の実際の脅威をhome予告が一貫して過小評価していた
    // （outpostは湧き元と近いため誤差は小さい）。zoneWeightと同じ重み付けで湧き元タイルの
    // band加重平均を求め、拠点自身のbandの代わりに使うことでspawnRaidWaveの期待値と一致させる
    const zoneBandWeight = new Map<number, number>(bases.map((b) => [b.x, 0]));
    let totalWeight = 0;
    for (let x = 0; x <= FIELD_WIDTH; x++) {
      if (bases.some((b) => Math.abs(x - b.x) < RAID_MIN_SPAWN_DIST)) continue;
      let floorLanes = 0;
      for (let y = 0; y < LANE_COUNT; y++) {
        if (this.tileAt(x, y) === TILE.FLOOR) floorLanes++;
      }
      if (floorLanes === 0) continue;
      const tileBand = Math.max(0, bandAt(x));
      const w = (1 + tileBand * 2) * floorLanes;
      let nearest = bases[0];
      let bestDist = Infinity;
      for (const b of bases) {
        const d = Math.abs(x - b.x);
        if (d < bestDist) {
          bestDist = d;
          nearest = b;
        }
      }
      zoneWeight.set(nearest.x, (zoneWeight.get(nearest.x) ?? 0) + w);
      zoneBandWeight.set(nearest.x, (zoneBandWeight.get(nearest.x) ?? 0) + w * tileBand);
      totalWeight += w;
    }
    return bases.map((b) => {
      const w = zoneWeight.get(b.x) ?? 0;
      // totalWeight===0は「掘削済みタイルがまだ拠点から十分離れていない」状態で、
      // 実際のspawnRaidWaveもcandidates.length===0なら1体も湧かせず早期returnする（本節冒頭コメント参照）。
      // ここでraidCountをそのまま拠点数で等分してしまうと「誰も掘っていないのに今夜は危険」という
      // 実態と矛盾した予告になるため、実際の挙動に合わせ0体（safe）として扱う
      const expectedRaiders = totalWeight > 0 ? raidCount * (w / totalWeight) : 0;
      // v3 FIX バグ#6: 拠点自身のband(bandAt(b.x))ではなく、この拠点を狙うレイダーの
      // 湧き元タイルのband加重平均(w>0なら按分、0なら実際にレイダーが湧かないのでband0で無害)を使う
      const spawnBand = w > 0 ? (zoneBandWeight.get(b.x) ?? 0) / w : 0;
      const mult = 1 + spawnBand * 0.1 + this.metrics.nightsSurvived * RAID_NIGHT_ATK_MULT;
      // v2 FIX バグ#5: basedefense投資(baseAutoDefenseDmg)を全く考慮せず、Lv0時と同じ
      // FORECAST_ENGAGEMENT_HITSで予測していたため、防衛にどれだけ投資しても予告の危険度が
      // 一切改善しない整合性バグがあった。自動迎撃ダメージが強いほどレイダーは早く倒れ、
      // 拠点への着弾回数(engagementHits)が減るはずなので、Lv0基準(BASE_AUTO_DEFENSE_DMG)からの
      // 比で按分する（レイダーhpも同じmultでスケールするため、この比はnightsSurvivedに依存しない）
      const engagementHits = (FORECAST_ENGAGEMENT_HITS * BASE_AUTO_DEFENSE_DMG) / this.baseAutoDefenseDmg();
      const predictedDamage = expectedRaiders * AVG_RAIDER_ATK * mult * engagementHits;
      const ratio = predictedDamage / Math.max(1, b.hp);
      const level: RiskLevel = ratio < FORECAST_CAUTION_RATIO ? 'safe' : ratio < FORECAST_DANGER_RATIO ? 'caution' : 'danger';
      return { x: b.x, isHome: b.isHome, level };
    });
  }
  /** baseForecasts全体の中で最悪のレベル（combat/mining/raidと同じ単一RiskLevelヒントとしての要約値） */
  private worstForecastLevel(): RiskLevel {
    let worst: RiskLevel = 'safe';
    for (const f of this.baseForecasts) {
      if (severityOf(f.level) > severityOf(worst)) worst = f.level;
    }
    return worst;
  }

  /** 危険度3種のヒント（combat/mining/raid）を毎tick1回だけ更新する（008パターン#11の拡張） */
  private updateRiskTracking(): void {
    const combatLevel = this.combatRiskLevel();
    const combatSeverity = severityOf(combatLevel);
    if (combatSeverity > this.prevCombatSeverity) {
      this.combatRiskBannerTicks = RISK_BANNER_TICKS;
      this.metrics.combatRiskEscalations++;
    }
    this.prevCombatSeverity = combatSeverity;
    if (this.combatRiskBannerTicks > 0) this.combatRiskBannerTicks--;

    const miningLevel = this.resource === 'fuel' ? this.computeMiningRisk(this.player.fuel, this.estFuelToReturn()) : this.tremorRiskLevel();
    if (Game.RISK_ORDER[miningLevel] > Game.RISK_ORDER[this.lastMiningRisk]) {
      this.miningBanner = { level: miningLevel, ticksLeft: RISK_BANNER_TICKS };
      this.metrics.miningRiskEscalations++;
    }
    this.lastMiningRisk = miningLevel;
    if (this.miningBanner) {
      this.miningBanner.ticksLeft--;
      if (this.miningBanner.ticksLeft <= 0) this.miningBanner = null;
    }

    const raidLevel = this.computeRaidRisk();
    if (Game.RISK_ORDER[raidLevel] > Game.RISK_ORDER[this.lastRaidRisk]) {
      this.raidBanner = { level: raidLevel, ticksLeft: RISK_BANNER_TICKS };
      this.metrics.raidRiskEscalations++;
    }
    this.lastRaidRisk = raidLevel;
    if (this.raidBanner) {
      this.raidBanner.ticksLeft--;
      if (this.raidBanner.ticksLeft <= 0) this.raidBanner = null;
    }

    // 帰還危険度ヒント（022新規）: riskRngは1tickにつき最大1回だけ消費する（getState()側では消費しない）
    const returnLevel = this.displayedReturnRisk(this.computeTrueReturnRisk());
    if (returnLevel !== null && severityOf(returnLevel) > severityOf(this.lastReturnRisk ?? 'safe')) {
      this.returnRiskBanner = { level: returnLevel, ticksLeft: RISK_BANNER_TICKS };
      this.metrics.returnRiskEscalations++;
    }
    this.lastReturnRisk = returnLevel;
    if (this.returnRiskBanner) {
      this.returnRiskBanner.ticksLeft--;
      if (this.returnRiskBanner.ticksLeft <= 0) this.returnRiskBanner = null;
    }

    const forecastLevel = this.worstForecastLevel();
    if (Game.RISK_ORDER[forecastLevel] > Game.RISK_ORDER[this.lastForecastRisk]) {
      this.forecastBanner = { level: forecastLevel, ticksLeft: RISK_BANNER_TICKS };
      this.metrics.forecastRiskEscalations++;
    }
    this.lastForecastRisk = forecastLevel;
    if (this.forecastBanner) {
      this.forecastBanner.ticksLeft--;
      if (this.forecastBanner.ticksLeft <= 0) this.forecastBanner = null;
    }
  }

  // ---- 敵のスポーン: 既にFLOOR化された(=掘った)道の上、プレイヤーの前方にのみ出現する ----
  // 「掘り進めた道が敵の侵入経路になる」というコアファン仮説の直接実装
  private spawnEnemies(): void {
    const band = Math.max(0, bandAt(this.player.x));
    const cap = Math.min(3 + Math.floor(band / 2), 8);
    if (this.enemies.length >= cap) return;
    const interval = Math.max(4, 7 - Math.floor(band / 2));
    const chance = Math.min(0.55, 0.3 + band * 0.02);
    if (this.tick % interval !== 0) return;
    if (this.rng() >= chance) return;

    const candidates: { x: number; y: number }[] = [];
    const spaced: { x: number; y: number }[] = [];
    for (let dx = 3; dx <= 14; dx++) {
      const x = this.player.x + dx;
      if (x > FIELD_WIDTH) break;
      if (this.inBaseRadius(x)) continue;
      for (let y = 0; y < LANE_COUNT; y++) {
        // 既に敵がいるマスは候補から除外する（v2 FIX）。プレイヤーが同じ場所に留まって
        // 停滞すると、掘削済みの候補マスが少ないまま同じ位置が繰り返し抽選され、複数の敵が
        // 完全に重なって出現しがちだった。重なった敵は同時に射撃/攻撃してくるため、
        // 停滞するほど戦闘が急激に理不尽化し、さらに停滞が悪化する悪循環を生んでいた
        if (this.tileAt(x, y) !== TILE.FLOOR || this.enemies.some((e) => e.x === x && e.y === y)) continue;
        candidates.push({ x, y });
        // v3 FIX（残課題#3）: 完全スタックは解消済みだが、隣接マスへの「準スタック」
        // （複数の敵がほぼ同じ位置に集中し、実質同時攻撃になる）は起こりうる。
        // 既存の敵から2マス以上離れた候補を優先することで準スタックの発生頻度を下げる
        if (!this.enemies.some((e) => Math.max(Math.abs(e.x - x), Math.abs(e.y - y)) <= 1)) {
          spaced.push({ x, y });
        }
      }
    }
    const pool = spaced.length > 0 ? spaced : candidates;
    if (pool.length === 0) return;
    const { x: spawnX, y: spawnY } = pool[randInt(this.rng, pool.length)];
    const type = pickEnemyType(this.rng);
    const def = ENEMY_DEFS[type];
    const mul = 1 + band * 0.1;
    this.enemies.push({
      id: this.nextEnemyId++,
      type,
      x: spawnX,
      y: spawnY,
      hp: Math.round(def.hp * mul),
      maxHp: Math.round(def.hp * mul),
      atk: Math.round(def.atk * mul),
      atkCd: 0,
      moveCd: def.moveCdMax,
      range: def.range,
      isRaider: false,
      targetBaseX: -1,
    });
  }

  /**
   * 夜フェーズ開始時に1回だけ呼ばれる。既に掘削済み(FLOOR)のタイル網全体（プレイヤー近傍に限らない）
   * から拠点圏外の候補を抽出し、奥(band高)ほど選ばれやすい重み付けでレイダーを一括スポーンさせる。
   * 「昼に掘り広げたトンネル網が夜には拠点への侵攻路になる」というコアファン仮説の直接実装
   */
  private spawnRaidWave(): void {
    const bases = this.allBases();
    let count = Math.min(RAID_MAX_COUNT, RAID_BASE_COUNT + Math.floor(this.metrics.nightsSurvived / RAID_PER_NIGHT_DIV));
    // v2新規: 高い塔は遠くから見え、その分だけ襲撃を呼ぶ（塔の無い022の戦略では0）
    const lured = this.lureRaidCount();
    count += lured;
    this.metrics.luredRaiders += lured;
    if (count <= 0) return;

    const candidates: { x: number; y: number; w: number }[] = [];
    for (let x = 0; x <= FIELD_WIDTH; x++) {
      if (bases.some((b) => Math.abs(x - b.x) < RAID_MIN_SPAWN_DIST)) continue;
      const w = 1 + Math.max(0, bandAt(x)) * 2;
      for (let y = 0; y < LANE_COUNT; y++) {
        if (this.tileAt(x, y) !== TILE.FLOOR) continue;
        candidates.push({ x, y, w });
      }
    }
    // 043: 今夜の帯のレーンだけから湧く（帯に床が無ければ 041 と同じ全レーン）
    const side = sideAt(this.seed, this.metrics.nightsSurvived);
    if (side >= 0) {
      const [lo, hi] = SIDE_LANES[side];
      const inBand = candidates.filter((c) => c.y >= lo && c.y <= hi);
      if (inBand.length > 0) candidates.splice(0, candidates.length, ...inBand);
      else this.metrics.sideFallbacks++;
      if (this.metrics.nightsSurvived > 0 && side !== sideAt(this.seed, this.metrics.nightsSurvived - 1)) this.metrics.sideShifts++;
      // 夜の始まりに、塔のある拠点ごとに今夜の帯を柵が塞いでいるか
      for (const base of bases) {
        if (!this.turrets.some((t) => t.height > 0 && Math.abs(t.x - base.x) <= this.radiusFor(base))) continue;
        this.metrics.sideBaseNights++;
        if (this.wallCoversBand(base, lo, hi)) this.metrics.facedNights++;
        if (this.unbeamedBases.has(base.x) && this.beamPairsAt(base.x).size === 0) this.metrics.unbeamBareNights++;
      }
    }
    if (candidates.length === 0) return;

    const spawned: { x: number; y: number }[] = [];
    for (let i = 0; i < count; i++) {
      // 012 v3の分散ロジック（重複除外→距離優先）をレイダーの一括スポーンにも適用し、
      // 集中砲火バグが最初から起きないようにする
      let pool = candidates.filter((c) => !spawned.some((s) => Math.max(Math.abs(s.x - c.x), Math.abs(s.y - c.y)) <= 1));
      if (pool.length === 0) pool = candidates;
      const totalW = pool.reduce((a, c) => a + c.w, 0);
      let r = this.rng() * totalW;
      let picked = pool[pool.length - 1];
      for (const c of pool) {
        r -= c.w;
        if (r <= 0) {
          picked = c;
          break;
        }
      }
      spawned.push({ x: picked.x, y: picked.y });

      let target = bases[0];
      let bestDist = Infinity;
      for (const b of bases) {
        const d = Math.abs(picked.x - b.x);
        if (d < bestDist) {
          bestDist = d;
          target = b;
        }
      }

      const type = pickEnemyType(this.rng);
      const def = ENEMY_DEFS[type];
      const mul = 1 + Math.max(0, bandAt(picked.x)) * 0.1 + this.metrics.nightsSurvived * RAID_NIGHT_ATK_MULT;
      this.enemies.push({
        id: this.nextEnemyId++,
        type,
        x: picked.x,
        y: picked.y,
        hp: Math.round(def.hp * mul),
        maxHp: Math.round(def.hp * mul),
        atk: Math.round(def.atk * mul),
        atkCd: 0,
        moveCd: def.moveCdMax,
        range: def.range,
        isRaider: true,
        targetBaseX: target.x,
        lured: i >= count - lured,
      });
    }
  }

  /** 全拠点共通の自動迎撃ダメージ（015新規: basedefense投資レベルぶん恒久的に上乗せされる） */
  private baseAutoDefenseDmg(): number {
    return BASE_AUTO_DEFENSE_DMG + this.player.basedefenseLv * DEFENSE_LEVEL_DMG_BONUS;
  }
  /** 拠点圏内のレイダーへ毎tick少量のダメージを与える（v2 FIX、014 BASE_AUTO_DEFENSE_DMG参照。
   * 015でbasedefense投資による恒久強化を追加） */
  private applyBaseAutoDefense(): void {
    const dmg = this.baseAutoDefenseDmg();
    for (const base of this.allBases()) {
      for (const e of this.enemies) {
        if (!e.isRaider || Math.abs(e.x - base.x) > this.radiusFor(base)) continue;
        e.hp -= dmg;
        if (e.hp <= 0) this.killEnemy(e);
      }
    }
    this.enemies = this.enemies.filter((e) => e.hp > 0);
  }

  /**
   * 拠点防衛タレットの自動迎撃（016新規）。basedefense（拠点全体への一律ボーナス）と異なり、
   * タレットごとに個別のクールダウン・射程(TURRET_RANGE)を持ち、その射程内で最も近いレイダー1体を狙う。
   * 昼間の通常敵はinBaseRadiusで拠点圏内に侵入できないため、実質的に夜間レイダー専用の迎撃火力になる
   */
  private applyTurretDefense(): void {
    for (const t of this.turrets) {
      if (t.atkCd > 0) {
        t.atkCd--;
        continue;
      }
      let target: Enemy | null = null;
      let bestDist = Infinity;
      // v2新規: 援護射撃。夜、プレイヤーがこの塔の圏内にいれば、プレイヤーに迫る敵（昼の敵も含む）を最優先で撃つ
      if (this.coversPlayer(t)) {
        const radius = COVER_RADIUS_BASE + this.turretRange(t) - TURRET_RANGE + (this.isLoneTower(t) ? LONE_COVER_RADIUS_BONUS : 0);
        let bestToPlayer = Infinity;
        for (const e of this.enemies) {
          if (e.hp <= 0) continue;
          const dp = chebyshev(e.x, e.y, this.player.x, this.player.y);
          if (dp <= radius && dp < bestToPlayer) {
            bestToPlayer = dp;
            target = e;
          }
        }
      }
      if (target) {
        t.atkCd = TURRET_ATK_CD_MAX;
        const shot = this.turretShot(t);
        target.hp -= shot;
        this.metrics.turretShots++;
        this.metrics.coverShots++;
        this.metrics.turretDamageDealt += shot;
        if (target.hp <= 0) {
          this.killEnemy(target);
          this.metrics.turretKills++;
          this.metrics.coverKills++;
        }
        continue;
      }
      for (const e of this.enemies) {
        if (!e.isRaider) continue;
        const d = chebyshev(e.x, e.y, t.x, t.y);
        if (d <= this.turretRange(t) && d < bestDist) {
          bestDist = d;
          target = e;
        }
      }
      if (!target) continue;
      t.atkCd = TURRET_ATK_CD_MAX;
      if (bestDist > TURRET_RANGE) this.metrics.tallShots++;
      // 品質倍率（020新規）と連携ボーナス（隣接obstacleがあれば強化）が攻撃ダメージに乗る
      const shielded = this.isShielded(t.x, t.y);
      const shot = this.turretShot(t);
      target.hp -= shot;
      this.metrics.turretShots++;
      if (shielded) this.metrics.turretShieldedShots++;
      this.metrics.turretDamageDealt += shot;
      if (target.hp <= 0) {
        this.killEnemy(target);
        this.metrics.turretKills++;
      }
    }
    this.enemies = this.enemies.filter((e) => e.hp > 0);
  }

  /** タレット1発のダメージ: 品質倍率（020新規）と盾持ちボーナス（隣接バリケードがあれば強化） */
  private turretShot(t: Turret): number {
    return TURRET_DMG * Math.pow(t.quality, TURRET_QUALITY_DMG_EXP) * (this.isShielded(t.x, t.y) ? TURRET_LINK_DMG_MULT : 1);
  }
  /** v2新規: 夜、プレイヤーがこの塔（高さ1以上）のパトロール圏・梁の回廊の中にいるか（援護射撃の条件） */
  private coversPlayer(t: Turret): boolean {
    if (this.phase !== 'night' || t.height <= 0) return false;
    const p = this.player;
    if (Math.abs(p.x - t.x) > this.turretPatrolRange(t)) return false;
    if (p.y === t.y) return true;
    if (this.topBeamLevel(t) <= 0) return Math.abs(p.y - t.y) <= WATCH_LANES;
    const [lo, hi] = this.corridorLanes(t);
    return p.y >= lo && p.y <= hi;
  }
  /** v3新規: 孤塔か（高さ1以上・梁なしで、同じ拠点圏内に高さ1以上の塔が他に無い）。拠点圏外の塔は孤塔にならない */
  isLoneTower(t: Turret): boolean {
    if (t.height <= 0 || this.topBeamLevel(t) > 0) return false;
    const base = this.allBases().find((b) => Math.abs(t.x - b.x) <= this.radiusFor(b));
    if (!base) return false;
    return !this.turrets.some((o) => o !== t && o.height > 0 && Math.abs(o.x - base.x) <= this.radiusFor(base));
  }
  /** v2新規: このレイダーを引き付けている塔（x方向に高さ×ATTRACT_PER_HEIGHT以内で最も高い塔）。夜のみ */
  private attractingTower(e: Enemy): Turret | null {
    if (this.phase !== 'night' || !e.isRaider) return null;
    let best: Turret | null = null;
    for (const t of this.turrets) {
      if (t.height <= 0) continue;
      if (Math.abs(e.x - t.x) > t.height * ATTRACT_PER_HEIGHT) continue;
      if (!best || t.height > best.height || (t.height === best.height && chebyshev(e.x, e.y, t.x, t.y) < chebyshev(e.x, e.y, best.x, best.y))) best = t;
    }
    return best;
  }

  private killEnemy(e: Enemy, byPlayer = false): void {
    this.metrics.kills++;
    if (e.isRaider) this.metrics.raidersKilled++;
    let reward = e.lured ? Math.round(ENEMY_DEFS[e.type].value * LURED_REWARD_MULT) : ENEMY_DEFS[e.type].value;
    // v2（重大#2）: 揺れが高い所で倒した敵は報酬が高い（鉱石の売値と同じボーナス）。拠点圏内は揺れ0なので乗らない
    if (this.resource === 'tremor' && TUNE.killBonus > 0 && this.player.tremor > 0 && (TUNE.killBonusTower <= 0 || this.underWatch())) {
      // 3回目（v2重大#2）: towerGlow=0なら持ち越した分の揺れボーナスを懸賞から外す
      const carried = TUNE.glowMode > 0 ? this.glowUp() : tremorBonusOf(Math.min(this.player.carryLeft, this.player.tremor));
      const off = TUNE.towerGlow > 0 ? 0 : carried;
      const v = Math.round(reward * (1 + tremorBonusOf(this.player.tremor) + this.glowUp() - off));
      this.metrics.carryEarned += reward * (carried - off);
      this.metrics.killBonusValue += v - reward;
      this.metrics.tremorBonusValue += v - reward;
      reward = v;
    }
    // 028: 拠点の外でプレイヤーが倒した敵の報酬は「懸賞」として積荷に乗り、拠点へ持ち帰るまで確定しない（027の残り火）
    if (byPlayer && TUNE.killToCargo > 0 && this.resource === 'tremor' && !this.inBaseRadius(this.player.x)) {
      this.player.cargoValue += reward;
      this.metrics.bountyCarried += reward;
      return;
    }
    this.player.money += reward;
    this.metrics.moneyEarned += reward;
    this.todayEarned += reward;
  }

  /** 敵の1マス移動: 既にFLOORの道しか通れない。obstacle（バリケード or タレット、016）に阻まれたらそれを返す */
  private stepTowardBlocked(e: Enemy, tx: number, ty: number): Obstacle | null {
    const dx = tx - e.x;
    const dy = ty - e.y;
    const candidates: { nx: number; ny: number }[] = [];
    if (Math.abs(dx) >= Math.abs(dy) && dx !== 0) {
      candidates.push({ nx: e.x + Math.sign(dx), ny: e.y });
      if (dy !== 0) candidates.push({ nx: e.x, ny: clampLane(e.y + Math.sign(dy)) });
    } else if (dy !== 0) {
      candidates.push({ nx: e.x, ny: clampLane(e.y + Math.sign(dy)) });
      if (dx !== 0) candidates.push({ nx: e.x + Math.sign(dx), ny: e.y });
    }
    let blocker: Obstacle | undefined;
    let wall: Beam | null = null;
    this.lastBeamBlock = null;
    for (const { nx, ny } of candidates) {
      if (nx < 0 || nx > FIELD_WIDTH || ny < 0 || ny >= LANE_COUNT) continue;
      if (this.tileAt(nx, ny) !== TILE.FLOOR) continue; // 未採掘の壁は敵も通れない
      const o = this.obstacleAt(nx, ny);
      if (!o) {
        // 041: 夜のレイダーは梁の下を通れない
        const bw = e.isRaider ? this.beamWallAt(e.x, nx, ny) : null;
        if (bw) {
          wall = wall ?? bw;
          continue;
        }
        e.x = nx;
        e.y = ny;
        return null;
      }
      blocker = o;
    }
    if (!blocker && wall) this.lastBeamBlock = wall;
    return blocker ?? null;
  }

  /**
   * 夜間レイダー専用の1マス移動: 目標拠点のx座標だけを目指す（yは気にしない）。
   * 主レーンが掘削されていない/obstacleで塞がれている場合は隣接レーンへの迂回を試みる。
   * 完全なBFS経路探索はしない（012のstepTowardBlockedと同系の軽量ヒューリスティック）ため、
   * 迷路状に掘られたトンネルでは詰まる可能性がある——この挙動はv1レビューで検証する対象
   */
  private stepRaiderTowardBlocked(e: Enemy, targetX: number): Obstacle | null {
    const dx = targetX - e.x;
    const candidates: { nx: number; ny: number }[] = [];
    // 043: 拠点に近づいたら、今夜の帯の外にいれば先に帯のレーンへ寄る
    let toward = 0;
    if (TUNE.sideHold > 0 && TUNE.sideMode > 0) {
      const side = sideAt(this.seed, this.metrics.nightsSurvived);
      const tb = this.findBaseByX(targetX);
      if (side >= 0 && tb && Math.abs(e.x - tb.x) <= this.radiusFor(tb) + TUNE.sideHold) {
        const [lo, hi] = SIDE_LANES[side];
        toward = e.y < lo ? 1 : e.y > hi ? -1 : 0;
      }
    }
    if (toward !== 0) candidates.push({ nx: e.x, ny: clampLane(e.y + toward) });
    if (dx !== 0) candidates.push({ nx: e.x + Math.sign(dx), ny: e.y });
    for (const dy of [1, -1]) {
      const ny = clampLane(e.y + dy);
      if (ny !== e.y && dy !== toward) candidates.push({ nx: e.x, ny });
    }
    let blocker: Obstacle | undefined;
    let wall: Beam | null = null;
    this.lastBeamBlock = null;
    for (const { nx, ny } of candidates) {
      if (nx < 0 || nx > FIELD_WIDTH || ny < 0 || ny >= LANE_COUNT) continue;
      if (this.tileAt(nx, ny) !== TILE.FLOOR) continue;
      const o = this.obstacleAt(nx, ny);
      if (!o) {
        // 041: 梁の下は通れない（前へ進めず、上下の迂回も梁の下なら止まって梁を叩く）
        const bw = this.beamWallAt(e.x, nx, ny);
        if (bw) {
          wall = wall ?? bw;
          continue;
        }
        e.x = nx;
        e.y = ny;
        return null;
      }
      if (nx !== e.x) blocker = blocker ?? o;
    }
    if (!blocker && wall) this.lastBeamBlock = wall;
    return blocker ?? null;
  }

  private stepAway(e: Enemy, tx: number, ty: number): void {
    const dx = tx - e.x;
    const dy = ty - e.y;
    if (Math.abs(dx) >= Math.abs(dy)) {
      const nx = e.x - Math.sign(dx);
      if (nx >= 0 && nx <= FIELD_WIDTH && this.tileAt(nx, e.y) === TILE.FLOOR) e.x = nx;
    } else {
      const ny = clampLane(e.y - Math.sign(dy));
      if (this.tileAt(e.x, ny) === TILE.FLOOR) e.y = ny;
    }
  }

  private stepEnemies(): void {
    for (const e of [...this.enemies]) {
      if (!this.enemies.includes(e)) continue;
      // 038: 空振りの隙（動かず打たない）
      if (e.stun && e.stun > 0) {
        e.stun--;
        if (e.atkCd > 0) e.atkCd--;
        continue;
      }
      // 038: 振りかぶっている間は足を止める。終わった瞬間に当たるか空振るかが決まる
      if (e.windup && e.windup > 0) {
        e.windup--;
        if (e.atkCd > 0) e.atkCd--;
        // 2回目: 振りかぶりの間に寄る（windupCreep、既定0）
        if (TUNE.windupCreep > 0 && chebyshev(e.x, e.y, this.player.x, this.player.y) > e.range) {
          if (e.moveCd > 0) e.moveCd--;
          else {
            e.moveCd = Math.max(1, Math.round(ENEMY_DEFS[e.type].moveCdMax / TUNE.windupCreep));
            this.stepTowardBlocked(e, this.player.x, this.player.y);
          }
        }
        if (e.windup === 0) {
          const d = chebyshev(e.x, e.y, this.player.x, this.player.y);
          const hit = d <= e.range + TUNE.strikeSlack && this.player.dashInvulnTicks <= 0;
          if (hit) {
            const dealt = this.hurtPlayer(e.atk);
            this.metrics.windupHits++;
            this.metrics.windupDamage += dealt;
          } else {
            e.stun = TUNE.whiffStun;
            this.metrics.whiffs++;
            this.whiffMarks.push({ x: e.x, y: e.y, tick: this.tick });
          }
        }
        continue;
      }

      let blockedBy: Obstacle | null = null;
      let lure: Turret | null = null;
      let beamTarget: Beam | null = null;

      if (e.isRaider) {
        // 夜間レイダー: 目標拠点のx座標だけを目指す。拠点圏内は昼間敵と違い保護対象外（侵入できる）
        const distToTarget = Math.abs(e.x - e.targetBaseX);
        // v2新規: 高い塔に引き付けられたレイダーは、拠点ではなくその塔を目指して襲う
        lure = this.attractingTower(e);
        // 塔に梁が架かっていて射程内に入っていれば、立ち止まって梁を狙う（移動しない）
        if (lure && chebyshev(e.x, e.y, lure.x, lure.y) <= e.range) beamTarget = this.topBeamOf(lure);
        if (beamTarget) {
          if (e.moveCd > 0) e.moveCd--;
        } else if (e.moveCd > 0) e.moveCd--;
        else {
          e.moveCd = ENEMY_DEFS[e.type].moveCdMax;
          this.lastBeamBlock = null;
          if (lure) {
            blockedBy = this.stepTowardBlocked(e, lure.x, lure.y);
          } else if (distToTarget > 0) blockedBy = this.stepRaiderTowardBlocked(e, e.targetBaseX);
          // 041: 梁に止められたか（動けた・塔に阻まれたら外れる）
          const lb = this.lastBeamBlock as Beam | null;
          const held = !blockedBy && lb ? lb.id : undefined;
          if (held !== undefined && e.heldBy === undefined) this.metrics.beamHolds++;
          e.heldBy = held;
        }
      } else {
        if (this.inBaseRadius(e.x)) continue; // 固定範囲の保護装置（008パターン#3、昼間の通常敵のみ）
        const dist = chebyshev(e.x, e.y, this.player.x, this.player.y);
        if (e.moveCd > 0) e.moveCd--;
        else {
          e.moveCd = ENEMY_DEFS[e.type].moveCdMax;
          const desiredDist = e.type === 'archer' ? Math.max(1, e.range - 1) : 0;
          if (dist > desiredDist) {
            blockedBy = this.stepTowardBlocked(e, this.player.x, this.player.y);
          } else if (e.type === 'archer' && dist < desiredDist) {
            this.stepAway(e, this.player.x, this.player.y);
          }
        }
      }

      // 043: 拠点圏に入ったレイダーを数える（今夜の帯のレーンで入ったか）
      if (e.isRaider && !e.arrived && TUNE.sideMode > 0) {
        const tb = this.findBaseByX(e.targetBaseX);
        if (tb && Math.abs(e.x - tb.x) <= this.radiusFor(tb)) {
          e.arrived = true;
          this.metrics.raidArrivals++;
          const [lo, hi] = SIDE_LANES[Math.max(0, sideAt(this.seed, this.metrics.nightsSurvived))];
          if (e.y >= lo && e.y <= hi) this.metrics.bandArrivals++;
        }
      }
      if (e.atkCd > 0) e.atkCd--;
      if (blockedBy) {
        if (e.atkCd <= 0) {
          e.atkCd = ENEMY_DEFS[e.type].atkCdMax;
          if (lure) this.metrics.lureHits++;
          this.damageObstacle(blockedBy, e.atk);
        }
        continue;
      }

      const distToPlayer = chebyshev(e.x, e.y, this.player.x, this.player.y);
      if (distToPlayer <= e.range && e.atkCd <= 0) {
        // 射線上にobstacle（バリケード or タレット、016）があれば、プレイヤーの代わりにそれを攻撃する（012 v2 FIX継承）
        const losBlocker = distToPlayer > 1 ? this.lineOfSightObstacle(e.x, e.y, this.player.x, this.player.y) : undefined;
        if (losBlocker) {
          e.atkCd = ENEMY_DEFS[e.type].atkCdMax;
          this.damageObstacle(losBlocker, e.atk);
        } else {
          e.atkCd = ENEMY_DEFS[e.type].atkCdMax;
          // 038: 重兵は振りかぶる（予兆）。打つのは予兆の終わり
          const w = e.type === 'brute' ? this.windupFor() : 0;
          if (w > 0) {
            e.windup = w;
            e.windupMax = w;
            this.metrics.windups++;
          } else if (this.player.dashInvulnTicks <= 0) this.hurtPlayer(e.atk);
        }
        continue;
      }

      // 041: 梁の下で止められたレイダーは、その梁を叩く（拠点の手前で止まる＝拠点は削られない）
      if (e.heldBy !== undefined) {
        const hb = this.beams.find((b) => b.id === e.heldBy);
        if (hb) {
          this.metrics.beamHeldTicks++;
          if (e.atkCd <= 0) {
            e.atkCd = ENEMY_DEFS[e.type].atkCdMax;
            this.metrics.beamWallHits++;
            if (TUNE.wallStakes > 0) {
              // 2回目: 杭を叩く。尽きたらこの梁の柵だけ開く（梁は折れない）
              hb.stakeHp = (hb.stakeHp ?? hb.maxHp) - e.atk;
              if (hb.stakeHp <= 0) {
                this.metrics.stakesBroken++;
                for (const o of this.enemies) if (o.heldBy === hb.id) o.heldBy = undefined;
              }
            } else this.damageBeam(hb, e.atk);
          }
          continue;
        }
        e.heldBy = undefined;
      }
      // v2新規: 塔に引き付けられたレイダーは、プレイヤーが射程外なら梁を攻撃する
      if (beamTarget) {
        if (e.atkCd <= 0) {
          e.atkCd = ENEMY_DEFS[e.type].atkCdMax;
          this.metrics.lureHits++;
          this.damageBeam(beamTarget, e.atk);
        }
        continue;
      }

      // 夜間レイダーが目標拠点の防衛半径内に到達し、かつプレイヤーが射程内にいない場合は拠点HPを削る
      if (e.isRaider && e.atkCd <= 0) {
        const base = this.findBaseByX(e.targetBaseX);
        if (base && Math.abs(e.x - base.x) <= this.radiusFor(base)) {
          e.atkCd = ENEMY_DEFS[e.type].atkCdMax;
          // 043: 塔のある拠点では、入ったレイダーは一番高い塔を叩く（拠点は削られず荒らしも無い）
          const hitH = this.hitTowerAt(base);
          const hitTower = hitH > 0;
          if (hitTower && TUNE.towerHitPlunder <= 0) continue;
          // 043 3回目: 低い塔は叩かれても荒らされない（towerHitLowFree）
          if (hitTower && TUNE.towerHitLowFree > 0 && hitH <= TUNE.towerHitLowFree) {
            this.metrics.raidLowFreeHits++;
            continue;
          }
          if (!hitTower) {
            base.hp -= e.atk;
            this.metrics.baseDamageTaken += e.atk;
          }
          // 041: 拠点に着いたレイダーは荒らす（040 の plunder）。所持金から 打撃×raidPlunder を失う（0未満にはしない）
          if (TUNE.raidPlunder > 0) {
            // 2回目: その拠点圏にプレイヤーがいなければ ×raidAbsentMult（拠点を空けた型ほど荒らされる）
            const away = Math.abs(this.player.x - base.x) > this.radiusFor(base);
            if (away) this.metrics.raidPlunderAway++;
            // 043 2回目: 救助された日は荒らしが重い（rescueRaidMult）
            const rescued = this.rescuesToday > 0 && TUNE.rescueRaidMult !== 1;
            if (rescued) this.metrics.raidRescuedHits++;
            const homeMult = hitTower ? TUNE.raidHomeMult * TUNE.towerHitHomePlunder : TUNE.raidHomeMult;
            const mult = TUNE.raidPlunder * (away ? TUNE.raidAbsentMult : homeMult) * (rescued ? TUNE.rescueRaidMult : 1);
            const loss = Math.min(Math.max(0, this.player.money), Math.round(e.atk * mult));
            this.player.money -= loss;
            this.metrics.raidPlunder += loss;
            const walled = this.rainWallOf.get(base);
            if (walled === true) this.metrics.wallKeptPlunder += loss;
            else if (walled === false) this.metrics.wallMissPlunder += loss;
          }
          if (base.hp <= 0) this.destroyBase(base);
        }
      }
    }
    this.enemies = this.enemies.filter((e) => e.hp > 0 && (e.isRaider || e.x >= this.player.x - 15));
  }

  /** 現在の掘削中タイルの残りtickを、中断される前にdigProgressへ退避する */
  private stashDigging(): void {
    if (this.player.digging) {
      const idx = this.player.digging.x * LANE_COUNT + this.player.digging.y;
      this.digProgress.set(idx, this.player.digging.remaining);
    }
  }

  /** 1tick分の掘削の代価（燃料版は燃料-1、揺れ版はこのtickの揺れが掘削の倍率になる） */
  private spendDig(): void {
    if (this.resource === 'fuel') this.player.fuel = Math.max(0, this.player.fuel - DIG_FUEL_COST);
    else this.dugThisTick = true;
  }

  private applyMove(dir: Dir, run = false): void {
    const { nx, ny } = adjacentTile(this.player.x, this.player.y, dir);
    const clampedX = Math.max(0, Math.min(FIELD_WIDTH, nx));
    const targetX = dir === 'left' || dir === 'right' ? clampedX : this.player.x;
    const targetY = dir === 'up' || dir === 'down' ? ny : this.player.y;
    if (!this.inBounds(targetX, targetY)) return;
    const t = this.tileAt(targetX, targetY);
    // 032: 帰還の宣言の後は掘れない（割れ目も）。掘った道は歩ける
    if (this.returnOnly !== null && t !== TILE.FLOOR) {
      this.metrics.digBlockedTicks++;
      return;
    }
    // 047: 濡れた鉱脈は1tickで掘れる（ドリル威力不要）
    if (t === TILE.WET) {
      this.stashDigging();
      this.player.digging = null;
      this.mineWet(targetX, targetY);
      this.player.x = targetX;
      this.player.y = targetY;
      this.tread(targetX, targetY);
      return;
    }
    // 030: 割れ目は1tickで崩れる（ドリル威力不要）
    if (t === TILE.RIFT) {
      this.stashDigging();
      this.player.digging = null;
      this.mineRift(targetX, targetY);
      this.player.x = targetX;
      this.player.y = targetY;
      this.tread(targetX, targetY);
      return;
    }

    if (t === TILE.FLOOR) {
      // 045: 雨の降るレーンで積荷を抱えて歩くと、1マスに rainMoveTicks tick かかる（走れない）
      if (TUNE.rainMoveTicks > 1 && this.player.cargoUnits > 0 && this.rainFalling().includes(rainZoneOfLane(this.player.y)) && !this.rainRoofAt(this.player.x)) {
        this.rainMud++;
        if (this.rainMud < TUNE.rainMoveTicks) {
          this.metrics.rainSlowTicks++;
          return;
        }
        this.rainMud = 0;
        run = false;
      }
      this.stashDigging();
      this.player.digging = null;
      this.player.x = targetX;
      this.player.y = targetY;
      this.tread(targetX, targetY);
      // 036: 走る（固めた坑道から固めた坑道へ、同じ向きにもう1マス）
      if (run && this.runOk(targetX, targetY, dir)) {
        const [dx, dy] = DELTA[dir];
        this.player.x = targetX + dx;
        this.player.y = targetY + dy;
        this.tread(this.player.x, this.player.y);
        this.metrics.runs++;
      }
      return;
    }
    if (!DIGGABLE.includes(t)) return;

    const band = Math.max(0, bandAt(targetX));
    const req = requiredDrillPower(t, band);
    if (this.drillPower() < req) return; // ドリル威力不足で不発（式から予測可能、後出しではない）

    // 018新規（017の共鳴チャージ移植）: チャージが満タンなら、対象タイルを即時採掘完了させると同時に
    // 同じx座標の他レーンも要求ドリル威力さえ満たせば巻き込み採掘する
    const resonanceReady = this.player.chargeLv >= 1 && this.player.charge >= maxChargeOf(this.player.chargeLv);
    if (resonanceReady) {
      this.digProgress.delete(targetX * LANE_COUNT + targetY);
      this.spendDig();
      this.player.digging = null;
      this.completeDig(targetX, targetY, t, band);
      this.player.x = targetX;
      this.player.y = targetY;
      this.tread(targetX, targetY);
      this.triggerResonance(targetX, targetY, band);
      return;
    }

    if (!this.player.digging || this.player.digging.x !== targetX || this.player.digging.y !== targetY) {
      this.stashDigging();
      const idx = targetX * LANE_COUNT + targetY;
      const total = digTicksFor(t, band, this.drillPower(), this.player.digspeedLv);
      const saved = this.digProgress.get(idx);
      const remaining = saved !== undefined ? Math.min(saved, total) : total;
      this.player.digging = { x: targetX, y: targetY, remaining, total };
    }
    // 045 2回目: 雨の降るレーンを掘ると、掘る1手に rainDigTicks tick かかる
    if (TUNE.rainDigTicks > 1 && this.rainFalling().includes(rainZoneOfLane(targetY))) {
      this.rainDigMud++;
      if (this.rainDigMud < TUNE.rainDigTicks) {
        this.metrics.rainDigSlowTicks++;
        return;
      }
      this.rainDigMud = 0;
    }
    this.spendDig();
    this.player.digging.remaining--;
    if (this.player.digging.remaining <= 0) {
      this.digProgress.delete(targetX * LANE_COUNT + targetY);
      this.completeDig(targetX, targetY, t, band);
      this.player.digging = null;
      this.player.x = targetX;
      this.player.y = targetY;
      this.tread(targetX, targetY);
    }
  }

  /**
   * 共鳴掘削（018新規、017の移植）: チャージを消費し、同じx座標の他レーン（掘った本人のレーンを除く
   * LANE_COUNT-1本）を、要求ドリル威力さえ満たしていれば同時に即時採掘する。届かないタイルは素通り
   * （無効）。既にFLOORのレーンや、既に敵・obstacle等がいる場所は、その時点でFLOOR確定のため
   * DIGGABLEチェックで自然に除外される
   */
  private triggerResonance(x: number, y: number, band: number): void {
    this.metrics.resonanceTriggers++;
    this.player.charge = 0;
    for (let oy = 0; oy < LANE_COUNT; oy++) {
      if (oy === y) continue;
      const idx = x * LANE_COUNT + oy;
      const ot = this.tiles[idx] as TileId;
      if (ot === TILE.FLOOR || !DIGGABLE.includes(ot)) continue;
      if (this.drillPower() < requiredDrillPower(ot, band)) continue; // 届かないタイルは素通り
      const wasOre = ot === TILE.ORE_COPPER || ot === TILE.ORE_IRON || ot === TILE.ORE_GOLD;
      this.digProgress.delete(idx);
      this.completeDig(x, oy, ot, band);
      if (wasOre) this.metrics.resonanceBonusOre++;
    }
  }

  private completeDig(x: number, y: number, type: TileId, band: number): void {
    this.tiles[x * LANE_COUNT + y] = TILE.FLOOR;
    if (type === TILE.ORE_COPPER || type === TILE.ORE_IRON || type === TILE.ORE_GOLD) {
      if (this.player.cargoUnits < this.maxCapacity()) {
        this.player.cargoUnits++;
        const base = oreValue(type, band);
        if (this.resource === 'tremor') {
          // 026新規: 掘った瞬間の揺れで売値が上がる（最大+60%）
          let v = Math.round(base * (1 + tremorBonusOf(this.player.tremor) + this.glowUp()));
          // 045 3回目: 揺れ版の鉱石にも濡れた鉱脈（v0.2.0 は割れ目だけだった）
          if (TUNE.rainOreTremor > 0) v += this.wetBonus(base, y);
          this.metrics.carryEarned += base * (TUNE.glowMode > 0 ? this.glowUp() : tremorBonusOf(Math.min(this.player.carryLeft, this.player.tremor)));
          this.metrics.tremorBonusValue += v - base;
          this.player.cargoValue += v;
        } else {
          // 045 2回目: 雨の降るレーンの鉱石は売値が上がる（濡れた鉱脈）
          this.player.cargoValue += base + this.wetBonus(base, y);
        }
        this.metrics.oreMined++;
        // 018新規: 共鳴チャージへの蓄積（鉱石階層に比例。chargeLv=0ならmaxChargeが0のためclampで常に0のまま）
        this.player.charge = Math.min(maxChargeOf(this.player.chargeLv), this.player.charge + (CHARGE_GAIN[type] ?? 0));
      } else {
        this.metrics.oreWasted++;
      }
      return;
    }
    if (type === TILE.GAS) {
      const dmg = this.hurtPlayer(Math.round((HAZARD_BASE_DMG + band * HAZARD_DMG_PER_BAND) * this.hazardMult()));
      if (this.resource === 'fuel') this.player.fuel = Math.max(0, this.player.fuel - GAS_FUEL_DRAIN);
      else this.player.tremor = Math.min(TREMOR_CAP, this.player.tremor + GAS_TREMOR);
      this.metrics.hazardHits++;
      this.metrics.hazardDamage += dmg;
      return;
    }
    if (type === TILE.UNSTABLE) {
      if (this.rng() < UNSTABLE_TRIGGER_CHANCE) {
        const dmg = this.hurtPlayer(Math.round((HAZARD_BASE_DMG + band * HAZARD_DMG_PER_BAND) * this.hazardMult()));
        this.metrics.hazardHits++;
        this.metrics.hazardDamage += dmg;
      }
      return;
    }
    // DIRT / ROCK: 何も起きない
  }

  private applyAttack(): void {
    if (this.player.atkCd > 0) return;
    let target: Enemy | null = null;
    let bestDist = Infinity;
    for (const e of this.enemies) {
      const d = chebyshev(e.x, e.y, this.player.x, this.player.y);
      if (d <= ATK_RANGE && d < bestDist) {
        // 028: 昼、拠点圏の中から圏の外の敵は斬れない（安全地帯の上からは攻撃できない、027 v2）
        if (TUNE.baseNoAttack > 0 && !e.isRaider && this.inBaseRadius(this.player.x) && !this.inBaseRadius(e.x)) continue;
        bestDist = d;
        target = e;
      }
    }
    if (!target) return;
    this.player.atkCd = ATK_CD_MAX;
    // 2回目: 振りかぶりの構え（windupGuard）と空振りの隙（stunPunish）。既定1で v0.1.0 と同じ
    const mult = (target.windup ?? 0) > 0 ? TUNE.windupGuard : (target.stun ?? 0) > 0 ? TUNE.stunPunish : 1;
    target.hp -= mult === 1 ? this.player.atk : this.player.atk * mult;
    if (target.hp <= 0) {
      this.killEnemy(target, true);
      if (!this.inBaseRadius(this.player.x)) this.tripKills++;
    }
  }

  /** ダッシュ: 既に掘った道(FLOOR)しか通れない。壁に当たったらそこで止まる */
  private applyDash(dir: Dir): void {
    if (this.player.dashCd > 0) return;
    this.player.dashCd = this.player.dashCdMax;
    this.player.dashInvulnTicks = DASH_INVULN_TICKS;
    this.metrics.dashUses++;
    const [dx, dy] = DELTA[dir];
    let { x, y } = this.player;
    for (let i = 0; i < this.player.dashRange; i++) {
      const nx = Math.max(0, Math.min(FIELD_WIDTH, x + dx));
      const ny = clampLane(y + dy);
      if (nx === x && ny === y) break;
      if (this.tileAt(nx, ny) !== TILE.FLOOR) break;
      x = nx;
      y = ny;
      this.tread(x, y);
    }
    this.player.x = x;
    this.player.y = y;
  }

  private shopLevelOf(item: ShopItemId): number {
    const p = this.player;
    switch (item) {
      case 'offense':
        return p.offenseLv;
      case 'mobility':
        return p.mobilityLv;
      case 'vitality':
        return p.vitalityLv;
      case 'drill':
        return p.drillLv;
      case 'fuel':
        return p.fuelLv;
      case 'brace':
        return p.braceLv;
      case 'digspeed':
        return p.digspeedLv;
      case 'lantern':
        return p.lanternLv;
      case 'hazardresist':
        return p.hazardresistLv;
      case 'capacity':
        return p.capacityLv;
      case 'teleport':
        return p.teleportLv;
      case 'basedefense':
        return p.basedefenseLv;
      case 'scanner':
        return p.scannerLv;
      case 'charge':
        return p.chargeLv;
      case 'appraisal':
        return p.appraisalLv;
      case 'armor':
        return p.armorLv;
    }
  }
  private shopCostOf(item: ShopItemId): number | null {
    const def = SHOP_DEFS.find((d) => d.id === item)!;
    if (!this.sells(item)) return null;
    const level = this.shopLevelOf(item);
    if (level >= def.maxLevel) return null;
    let cost = (item === 'armor' ? TUNE.armorBase : def.baseCost) * Math.pow(def.growth, level);
    // 028新規: 多芸は高くつく（身体の強化だけ。他に持っている身体の強化の種類ごとに×typePenalty）
    // 2回目: armorFree=1なら防具は代償の外（数えもしない）
    if (TUNE.typePenalty !== 1 && BODY_ITEMS.includes(item) && !(item === 'armor' && TUNE.armorFree > 0)) {
      const others = BODY_ITEMS.filter((id) => id !== item && !(id === 'armor' && TUNE.armorFree > 0) && this.sells(id) && this.shopLevelOf(id) > 0).length;
      cost *= Math.pow(TUNE.typePenalty, others);
    }
    return Math.round(cost);
  }

  private applyBuy(item: ShopItemId): void {
    if (!this.inBaseRadius(this.player.x)) return;
    const cost = this.shopCostOf(item);
    if (cost === null || this.player.money < cost) return;
    this.player.money -= cost;
    const p = this.player;
    switch (item) {
      case 'offense':
        p.offenseLv++;
        p.atk += 2;
        break;
      case 'mobility':
        p.mobilityLv++;
        p.dashCdMax = Math.max(12, p.dashCdMax - 3);
        break;
      case 'vitality':
        p.vitalityLv++;
        p.hp = Math.min(this.maxHp(), p.hp + 20);
        break;
      case 'drill':
        p.drillLv++;
        break;
      case 'fuel':
        p.fuelLv++;
        break;
      case 'brace':
        p.braceLv++;
        break;
      case 'digspeed':
        p.digspeedLv++;
        break;
      case 'lantern':
        p.lanternLv++;
        break;
      case 'hazardresist':
        p.hazardresistLv++;
        break;
      case 'capacity':
        p.capacityLv++;
        break;
      case 'teleport':
        p.teleportLv++;
        break;
      case 'basedefense':
        p.basedefenseLv++;
        break;
      case 'scanner':
        p.scannerLv++;
        break;
      case 'charge':
        p.chargeLv++;
        break;
      case 'appraisal':
        p.appraisalLv++;
        break;
      case 'armor':
        p.armorLv++;
        break;
    }
    this.metrics.upgradesBought++;
  }

  /** バリケード設置（008パターン#6「建築を第三の選択肢にする」） */
  private applyBuildBarricade(dir: Dir, lotIndex?: number): void {
    const { nx, ny } = adjacentTile(this.player.x, this.player.y, dir);
    const targetX = dir === 'left' || dir === 'right' ? Math.max(0, Math.min(FIELD_WIDTH, nx)) : this.player.x;
    const targetY = dir === 'up' || dir === 'down' ? ny : this.player.y;
    if (!this.inBounds(targetX, targetY)) return;
    if (this.tileAt(targetX, targetY) !== TILE.FLOOR) return; // 既に掘った道にしか置けない
    if (this.barricadeAt(targetX, targetY)) return;
    const cost = Math.round(BARRICADE_BASE_COST * (1 + Math.max(0, bandAt(this.player.x)) * BARRICADE_BAND_MULT));
    if (this.player.money < cost) return;
    this.player.money -= cost;
    // v2 FIX（v1バグ#2/#6）: バリケードはロットの品質が薄く（BARRICADE_QUALITY_SPREAD）しか効かない。使い捨ての
    // 消耗品に強いばらつきを乗せると「足りないと防壁にならず余っても無駄」な凹の価値関数で鑑定なしプレイヤー
    // へ純損失（pusher -13.6%）が出たため。一方でロットは消費するので、鑑定投資者は悪ロットをバリケードへ
    // 逃がし、良ロットをタレット（品質^2が攻撃ダメージに効く）へ温存する選別が成立する
    const { quality } = this.takeLot(lotIndex);
    const effective = 1 + (quality - 1) * BARRICADE_QUALITY_SPREAD;
    const maxHp = Math.round(BARRICADE_HP * effective);
    this.barricades.push({ id: this.nextBarricadeId++, x: targetX, y: targetY, hp: maxHp, maxHp, quality: effective, linked: false });
    this.metrics.barricadesBuilt++;
    // 選別配置の加点(INFORMED_PLACEMENT_SCORE_BONUS)はタレットの選別だけが対象。バリケードへの悪ロット投棄は
    // 1セッションで60〜80回あり、これを加点すると「lotIndexを指定するだけで+100点」の機械的な加点になって
    // しまうため（v2で発見）、判断の重みが大きいタレット設置に限定する
    this.recordPlacement(targetX, targetY, effective, false, false);
  }

  /** 指定拠点の保護半径内に現在設置されているタレット数（016新規、MAX_TURRETS_PER_BASEの判定用） */
  private turretsAtBase(base: Base): number {
    const r = this.radiusFor(base);
    return this.turrets.filter((t) => Math.abs(t.x - base.x) <= r).length;
  }

  /** 指定x座標が属する拠点（あれば）の設置済みタレット数。0はどの拠点内でもない場合を含む */
  private turretsAtCurrentBase(x: number): number {
    const base = this.allBases().find((b) => Math.abs(x - b.x) <= this.radiusFor(b));
    return base ? this.turretsAtBase(base) : 0;
  }

  /**
   * 拠点防衛タレットの設置（016新規、015final提案(2)「拠点防衛設備の新規建築種」への対応）。
   * バリケード（008パターン#6、フィールド上どこにでも置ける即席の壁）と異なり、拠点保護半径内のみ・
   * 拠点ごとにMAX_TURRETS_PER_BASE基までという制約を設けることで、basedefense（015、恒久ステータス投資・
   * 全拠点一括）とは別の「どの拠点にどれだけ配置するか」という空間的な意思決定を作る
   */
  private applyBuildTurret(dir: Dir, lotIndex?: number): void {
    const { nx, ny } = adjacentTile(this.player.x, this.player.y, dir);
    const targetX = dir === 'left' || dir === 'right' ? Math.max(0, Math.min(FIELD_WIDTH, nx)) : this.player.x;
    const targetY = dir === 'up' || dir === 'down' ? ny : this.player.y;
    if (!this.inBounds(targetX, targetY)) return;
    if (this.tileAt(targetX, targetY) !== TILE.FLOOR) return; // 既に掘った道にしか置けない
    if (this.obstacleAt(targetX, targetY)) return;
    const base = this.allBases().find((b) => Math.abs(targetX - b.x) <= this.radiusFor(b));
    if (!base) return; // 拠点保護半径内のみ設置可（basedefenseと同じく拠点の存在を前提にした投資）
    const countAtBase = this.turretsAtBase(base);
    if (countAtBase >= MAX_TURRETS_PER_BASE) return;
    const cost = Math.round(
      TURRET_BASE_COST * Math.pow(TURRET_COST_GROWTH, countAtBase) * (1 + Math.max(0, bandAt(this.player.x)) * TURRET_BAND_COST_MULT),
    );
    if (this.player.money < cost) return;
    this.player.money -= cost;
    const { quality, informed } = this.takeLot(lotIndex);
    const maxHp = Math.round(TURRET_HP * quality);
    this.turrets.push({ id: this.nextTurretId++, x: targetX, y: targetY, hp: maxHp, maxHp, atkCd: 0, quality, linked: false, height: 0, raiseProgress: 0 });
    this.metrics.turretsBuilt++;
    this.recordPlacement(targetX, targetY, quality, informed, true);
  }

  /**
   * 前線拠点の建設（008パターン#7「目標を生む建築」）。013では拠点HPも新規付与し、
   * 「建てるほど往復コストが下がる」メリットと「建てるほど夜に守るものが増える」リスクを両立させる
   */
  private applyBuildOutpost(): void {
    const x = this.player.x;
    if (this.tileAt(x, this.player.y) !== TILE.FLOOR) return;
    if (this.nearestBaseDistance(x) < OUTPOST_MIN_GAP) return;
    const band = Math.max(0, bandAt(x));
    const cost = Math.round(OUTPOST_BASE_COST * (1 + band * OUTPOST_BAND_COST_MULT));
    if (this.player.money < cost) return;
    this.player.money -= cost;
    const maxHp = Math.round(OUTPOST_BASE_MAX_HP * (1 + band * OUTPOST_HP_BAND_MULT));
    this.outposts.push({ x, isHome: false, hp: maxHp, maxHp });
    this.metrics.outpostsBuilt++;
    // 拠点構成が変わったので予告も直ちに更新する（014新規）
    if (this.phase === 'day') this.baseForecasts = this.computeBaseForecasts();
  }

  private applyTeleport(): void {
    if (!this.canTeleport()) return;
    if (this.resource === 'fuel') {
      this.player.fuel -= TELEPORT_FUEL_COST;
    } else {
      // 026新規: 揺れ版は積荷の価値の1/4を失って帰る（揺れはホームで0に戻る）
      const lost = Math.round(this.player.cargoValue * TELEPORT_CARGO_LOSS);
      this.riftCargo *= 1 - TELEPORT_CARGO_LOSS;
      this.player.cargoValue -= lost;
    }
    this.stashDigging();
    this.player.digging = null;
    this.player.x = 0;
    this.player.y = SPAWN_Y;
  }

  /** 詰みからの脱出手段（money版）: 拠点滞在中、最安の未購入強化すら買えない間だけ少額の収入を積む */
  private tickStuckIncome(): void {
    let minCost: number | null = null;
    for (const def of SHOP_DEFS) {
      if (!this.sells(def.id)) continue;
      // v2 FIX（v1バグ#5）: 鑑定は任意の建築補助で成長の詰みには関与しないため、閾値の計算から除外する。
      // v1では基礎コスト9の鑑定が加わったことで、鑑定を買わないプレイヤーの詰み救済収入の発生条件が
      // 018より狭まり（money<9のみ）、018との無回帰比較が完全一致しなかった
      if (def.id === 'appraisal') continue;
      const cost = this.shopCostOf(def.id);
      if (cost !== null && (minCost === null || cost < minCost)) minCost = cost;
    }
    if (minCost === null || this.player.money >= minCost) {
      this.stuckIncomeTimer = 0;
      return;
    }
    this.stuckIncomeTimer++;
    if (this.stuckIncomeTimer >= STUCK_INCOME_INTERVAL) {
      this.stuckIncomeTimer = 0;
      this.player.money += STUCK_INCOME_AMOUNT;
      this.metrics.stuckIncomeEarned += STUCK_INCOME_AMOUNT;
    }
  }

  private recomputeScore(): void {
    this.metrics.score = Math.round(
      this.player.money +
        this.player.cargoValue +
        this.metrics.distanceReached * 3 +
        this.metrics.oreMined * 2 +
        this.metrics.riftsMined * 2 +
        this.metrics.kills * 5 +
        this.metrics.outpostsBuilt * 60 +
        this.metrics.barricadesBuilt * 2 +
        this.metrics.turretsBuilt * 4 +
        this.metrics.informedPlacements * INFORMED_PLACEMENT_SCORE_BONUS +
        this.metrics.soundBanks * TUNE.soundScore +
        this.metrics.nightsSurvived * 80 -
        this.metrics.outpostsLost * 40 +
        (this.won ? 300 : 0),
    );
  }

  step(action: Action = { type: 'wait' }): void {
    if (this.whiffMarks.length > 0) this.whiffMarks = this.whiffMarks.filter((w) => this.tick - w.tick < 10);
    if (this.over) return;
    this.advance(action);
    // v2中#1（3回目）: 救助されたら、手当ての残り（次の夜明けまで）をこのstepの中で進めてしまう（待たせずに時間を失う）
    if (this.resource !== 'tremor' || TUNE.rescueSkip <= 0 || this.player.rescueDownTicks <= 0) return;
    const m = this.metrics;
    const homeHpBefore = this.homeBase.hp;
    const before = { tick: this.tick, raidersKilled: m.raidersKilled, baseDamageTaken: m.baseDamageTaken, nights: m.nightsSurvived, towersLost: m.towersLost, outpostsLost: m.outpostsLost };
    while (this.player.rescueDownTicks > 0 && !this.over && (this.tickLimit === null || this.tick < this.tickLimit)) this.advance({ type: 'wait' });
    this.rescueReport = {
      atTick: before.tick,
      untilTick: this.tick,
      skippedTicks: this.tick - before.tick,
      raidersKilled: m.raidersKilled - before.raidersKilled,
      baseDamage: m.baseDamageTaken - before.baseDamageTaken,
      homeHpLost: Math.max(0, homeHpBefore - this.homeBase.hp),
      nightsPassed: m.nightsSurvived - before.nights,
      towersLost: m.towersLost - before.towersLost,
      outpostsLost: m.outpostsLost - before.outpostsLost,
      cargoLost: this.lastRescueCargoLost,
      fee: this.lastRescueFee,
      cargoKept: 0,
    };
    m.rescueSkippedTicks += this.rescueReport.skippedTicks;
  }

  private advance(action: Action): void {
    this.tick++;

    // ---- 昼夜フェーズの進行（013新規）: 夜へ切り替わる瞬間にレイダーを一括スポーンさせる ----
    this.phaseTicksLeft--;
    if (this.phaseTicksLeft <= 0) {
      if (this.phase === 'day') {
        this.phase = 'night';
        this.phaseTicksLeft = NIGHT_LENGTH;
        // 045: 日暮れに雨の判定（レイダーより先）
        this.rainNightfall();
        // 047: 昨日の濡れた鉱脈が乾き、今日据えた樋が当たったか決まる
        this.troughNightfall();
        this.spawnRaidWave();
        this.unbeamedBases.clear();
        // 予告は解決済みなので夜の間は空にする（014新規）
        this.baseForecasts = [];
      } else {
        this.phase = 'day';
        this.phaseTicksLeft = DAY_LENGTH;
        this.metrics.nightsSurvived++;
        this.wetToday = 0;
        this.rainWallOf.clear();
        // 047: 昨夜当たった樋のまわりの壁が濡れた鉱脈になる
        this.troughDawn();
        // 041 2回目: 柵の杭は夜明けに戻る
        if (TUNE.wallStakes > 0) for (const b of this.beams) b.stakeHp = b.maxHp;
        this.todayEarned = 0;
        this.rescuesToday = 0;
        // 028: 踏ん張りは夜明けに戻る（1日にgritPerDay回）
        this.player.gritLeft = TUNE.gritPerDay;
        this.player.gritRefilledToday = false;
        // v2 FIX（v1バグ#1）: 夜が明けても倒し損ねたレイダーが消滅せず拠点に張り付き続け、
        // 複数夜にまたがる累積ダメージでホームが陥落していた。「昼=安全」という設計意図を
        // 成立させるため、日の出とともに残存レイダーは撤退（消滅）させる
        this.enemies = this.enemies.filter((e) => !e.isRaider);
        // 日の出直後に今夜の予告を最新の情報（今日一日で掘った道網はリセットされる）で再計算する（014新規）
        this.baseForecasts = this.computeBaseForecasts();
      }
    } else if (this.phase === 'day' && this.tick % FORECAST_UPDATE_INTERVAL === 0) {
      // 昼の間、掘削の進行に応じて予告を定期的に更新する（毎tick計算は不要なコストのため間引く）
      this.baseForecasts = this.computeBaseForecasts();
    }
    this.regenBasesForDay();

    // ---- 拠点処理: 換金・燃料全回復・HP自然回復・詰みからの脱出手段(money版) ----
    const inBase = this.inBaseRadius(this.player.x);
    // 034: 余熱。入った瞬間（回復の前）のHPの余力×直前の揺れを覚え、次の昼の遠征の揺れの初期値にする
    if (inBase && !this.wasInBase) {
      const p = this.player;
      const spare = this.glowSpare();
      // 鉱石を持ち帰った時だけ余熱が入れ替わる。鉱石なし（拠点の縁での戦い・懸賞だけ）の出入りでは、出る前の余熱を覚えたまま（大きい方）
      const fresh = TUNE.carryFrac > 0 ? this.glowAmount(this.lastFieldTremor, spare) : 0;
      const expedition = p.cargoUnits > 0;
      p.glow = expedition ? fresh : Math.max(fresh, p.glowKeep);
      if (expedition && p.glow > 0) this.metrics.glowSet++;
      p.shield = 0;
      p.gritThisTrip = false;
      p.carryLeft = 0;
      p.riftGlowUsed = false;
      p.glowBonus = 0;
      if (this.tripStartTick >= 0 && expedition) {
        const len = this.tick - this.tripStartTick;
        this.metrics.tripLenSum += len;
        if (this.phase === 'day') this.metrics.tripLens.push(len);
      }
      this.tripStartTick = -1;
      p.carryStart = 0;
      p.glowKeep = 0;
    }
    if (!inBase && this.wasInBase) {
      const p = this.player;
      if (this.tripStartTick < 0) this.tripStartTick = this.tick;
      p.carryStart = 0;
      if (this.phase === 'day' && p.glow > 0) {
        if (TUNE.glowMode > 0) p.glowBonus = tremorBonusOf(p.glow) * TUNE.glowBonusMult;
        else p.tremor = Math.max(p.tremor, p.glow);
        // glowMode=1では揺れは0から始まるので、始まりの揺れ（帰還線の基準・ゲージの細線）は0のまま
        p.carryStart = TUNE.glowMode > 0 ? 0 : p.glow;
        p.glowKeep = p.glow;
        p.carryLeft = p.glow;
        p.riftGlowUsed = false;
        this.metrics.carryStarts++;
        this.metrics.carryStartSum += p.glow;
        p.glow = 0;
      }
    }
    if (inBase) {
      if (!this.wasInBase && this.player.cargoUnits > 0) this.metrics.tripsToHome++;
      // 028: 懸賞（撃破の報酬）だけを抱えて戻った時も確定させる（積荷の単位が0でも価値があれば換金）
      if (this.player.cargoUnits > 0 || this.player.cargoValue > 0) {
        if (!this.wasInBase && this.player.cargoUnits > 0) {
          this.metrics.banks++;
          this.metrics.bankTremorSum += this.lastFieldTremor;
        }
        // 3回目: 無傷の帰還（入った瞬間のHPで判定。拠点の回復の前。懸賞だけを抱えた帰還にも乗る）
        if (!this.wasInBase && (TUNE.soundBonus > 0 || TUNE.soundScore > 0) && this.player.hp >= this.maxHp() * TUNE.soundHp && this.player.cargoValue > 0) {
          const bonus = Math.round(this.player.cargoValue * TUNE.soundBonus);
          this.player.cargoValue += bonus;
          this.metrics.soundBanks++;
          this.metrics.soundBonusValue += bonus;
        }
        this.player.money += this.player.cargoValue;
        this.metrics.moneyEarned += this.player.cargoValue;
        this.metrics.riftValueBanked += Math.round(Math.min(this.riftCargo, this.player.cargoValue));
        this.riftCargo = 0;
        this.todayEarned += this.player.cargoValue;
        this.player.cargoValue = 0;
        this.player.cargoUnits = 0;
      }
      if (this.resource === 'fuel') this.player.fuel = this.maxFuel();
      else this.player.tremor = 0;
      this.riftTrip = 0;
      this.returnOnly = null;
      this.player.hp = Math.min(this.maxHp(), this.player.hp + this.baseRegenNow());
      this.tickStuckIncome();
      this.fieldRegenTimer = 0;
    } else {
      this.stuckIncomeTimer = 0;
      // 詰みからの脱出手段(HP版): 拠点圏外・非戦闘中はごく僅かに自然回復する
      const inCombat = this.enemies.some((e) => chebyshev(e.x, e.y, this.player.x, this.player.y) <= FIELD_REGEN_SAFE_RANGE);
      if (this.player.hp < this.maxHp() && !inCombat) {
        this.fieldRegenTimer++;
        if (this.fieldRegenTimer >= FIELD_REGEN_INTERVAL) {
          this.fieldRegenTimer = 0;
          // 034: 癒しは盾へ（この遠征で踏ん張りを使った後は、HPが帰る線の上へ戻らない）
          if (TUNE.mendShield > 0 && this.player.gritThisTrip && this.resource === 'tremor') {
            this.player.shield += FIELD_REGEN_AMOUNT * TUNE.mendShield;
            this.metrics.mendToShield += FIELD_REGEN_AMOUNT * TUNE.mendShield;
          } else this.player.hp = Math.min(this.maxHp(), this.player.hp + FIELD_REGEN_AMOUNT);
        }
      } else {
        this.fieldRegenTimer = 0;
      }
      // 2回目: 支柱の下で立ち止まるとHPが戻る（揺れは下がらない＝宣言にならない）
      if (TUNE.propHeal > 0 && this.restedThisTick && !inCombat && this.supportedAt(this.player.x) && this.player.hp < this.maxHp()) {
        const before = this.player.hp;
        this.player.hp = Math.min(this.maxHp(), this.player.hp + this.maxHp() * TUNE.propHeal);
        this.metrics.propHealed += this.player.hp - before;
      }
    }
    if (inBase) this.tripKills = 0;
    if (inBase && !this.wasInBase) {
      this.lastTripOverLine = this.tripOverLine;
      this.tripOverLine = 0;
    }
    this.wasInBase = inBase;
    if (inBase) this.tripCovered = false;

    this.towerWork = null;
    this.dugThisTick = false;
    this.propWork = null;
    if (this.resource === 'fuel') {
      // ---- 燃料の受動消費・燃料切れダメージ（燃料版＝024と同一） ----
      if (this.player.fuel <= 0) {
        this.player.hp -= FUEL_EMPTY_HP_DRAIN;
        this.metrics.fuelEmptyTicks++;
      }
      // タレットのパトロール圏内では受動燃料消費が軽減される（022新規、帰路への投資が実際に燃料を節約する）
      // 024新規: 梁で編まれた回廊内はさらに軽い（WOVEN_FUEL_DRAIN_MULT）
      const coverage = this.patrolCoverage(this.player.x, this.player.y);
      if (coverage !== 'none') this.metrics.patrolFuelSavedTicks++;
      if (coverage === 'woven') this.metrics.wovenCorridorTicks++;
      const patrolMult = coverage === 'woven' ? WOVEN_FUEL_DRAIN_MULT : coverage === 'lane' ? PATROL_FUEL_DRAIN_MULT : 1;
      this.player.fuel = Math.max(0, this.player.fuel - PASSIVE_FUEL_DRAIN * this.lanternMult() * patrolMult);
    }

    // 026新規: 救助の手当て中は行動できない（時間の代償）
    if (this.player.rescueDownTicks > 0) {
      this.player.rescueDownTicks--;
      action = { type: 'wait' };
    }

    this.restedThisTick = action.type === 'wait';
    const xBeforeAction = this.player.x;
    switch (action.type) {
      case 'prop':
        this.applyProp();
        break;
      case 'trough':
        this.applyTrough(action.dir);
        break;
      case 'move':
        this.applyMove(action.dir, !!action.run);
        break;
      case 'attack':
        this.applyAttack();
        break;
      case 'dash':
        this.applyDash(action.dir);
        break;
      case 'buy':
        this.applyBuy(action.item);
        break;
      case 'build':
        if (action.target === 'barricade') this.applyBuildBarricade(action.dir, action.lotIndex);
        else if (action.target === 'turret') this.applyBuildTurret(action.dir, action.lotIndex);
        else this.applyBuildOutpost();
        break;
      case 'teleport':
        this.applyTeleport();
        break;
      case 'raise':
        this.applyRaise(action.dir);
        break;
      case 'beam':
        this.applyBeam(action.dir, action.partnerId);
        break;
      case 'unbeam':
        this.applyUnbeam(action.dir);
        break;
      case 'wait':
        break;
    }

    if (this.player.atkCd > 0) this.player.atkCd--;
    if (this.player.dashCd > 0) this.player.dashCd--;
    if (this.player.gritTicks > 0) this.player.gritTicks--;
    if (this.player.dashInvulnTicks > 0) this.player.dashInvulnTicks--;

    this.maxXReached = Math.max(this.maxXReached, this.player.x);
    this.movedHomeward = this.player.x < xBeforeAction;
    if (this.resource === 'tremor') this.tickTremor();
    this.closeRifts();

    if (!this.over && this.player.x >= FIELD_WIDTH) {
      this.over = true;
      this.won = true;
    }

    if (!this.over) {
      if (this.phase === 'day') this.spawnEnemies();
      const hpBeforeEnemies = this.player.hp;
      this.stepEnemies();
      if (this.phase === 'night' && !this.inBaseRadius(this.player.x)) this.metrics.nightFieldDamage += Math.max(0, hpBeforeEnemies - this.player.hp);
      this.applyBaseAutoDefense();
      this.applyTurretDefense();
      this.tickTowers();
      this.updateRiskTracking();
      if (!this.over && this.player.hp <= 0) {
        if (this.resource === 'tremor') {
          // 026新規: HP0は即死ではなく救助（ゲームは続く。負けはホーム陥落だけ）
          this.rescue();
        } else {
          this.over = true;
          this.won = false;
          this.loseReason = 'playerHp';
          this.metrics.died = true;
          this.metrics.deathPhase = this.deathPhaseAt();
        }
      }
    }

    this.metrics.distanceReached = this.maxXReached;
    this.recomputeScore();
  }

  getState(): GameState {
    const p = this.player;
    // 045: 次の夜の雨（雨が見える条件の昼だけ。夜・雨が見えない・雨なしは空）
    const nextRain = TUNE.weather === 1 && this.phase === 'day' ? this.rainTonight() : [];
    const odds = this.phase === 'day' && TUNE.weather > 0 ? this.rainOddsNow() : null;
    const baseDist = this.nearestBaseDistance(p.x);
    const shopPrices = { fuel: null, brace: null, armor: null } as Record<ShopItemId, number | null>;
    const shop: ShopItemState[] = SHOP_DEFS.filter((def) => this.sells(def.id)).map((def) => {
      const level = this.shopLevelOf(def.id);
      const nextCost = this.shopCostOf(def.id);
      shopPrices[def.id] = nextCost;
      // 3回目: armorTower=1なら防具は塔の見張りの下でだけ効く
      const desc = def.id === 'armor' && TUNE.armorTower > 0 ? '塔の見張りの下で被ダメージ×0.88（拠点・塔の圏・圏を通った遠征）' : def.desc;
      return { id: def.id, name: def.name, desc, level, maxLevel: def.maxLevel, nextCost };
    });
    return {
      resource: this.resource,
      tick: this.tick,
      over: this.over,
      won: this.won,
      loseReason: this.loseReason,
      phase: this.phase,
      phaseTicksLeft: this.phaseTicksLeft,
      nightWarning: this.phase === 'day' && this.phaseTicksLeft <= NIGHT_WARNING_TICKS,
      player: {
        x: p.x,
        y: p.y,
        hp: p.hp,
        maxHp: this.maxHp(),
        fuel: this.resource === 'fuel' ? p.fuel : 0,
        maxFuel: this.resource === 'fuel' ? this.maxFuel() : 0,
        tremor: p.tremor,
        tremorCap: TREMOR_CAP,
        tremorBonus: tremorBonusOf(p.tremor),
        caveInChance100: 1 - Math.pow(1 - caveInProb(p.tremor) * (TUNE.packMode === 1 ? this.packMultAt(p.x, p.y, p.tremor, TUNE.packCave) : 1), 100),
        tremorRate: this.resource === 'tremor' ? this.tremorRateHere(p.x, p.y, false) : 0,
        estTremorAtReturn: this.estTremorAtReturn(),
        corridor: this.patrolCoverage(p.x, p.y),
        dusk: this.resource === 'tremor' && this.isDusk() && !this.inBaseRadius(p.x),
        rescueDownTicks: p.rescueDownTicks,
        rescueFee: this.resource === 'tremor' ? this.rescueFeeNow() : 0,
        dmgMult: this.dmgMult(),
        armorLv: p.armorLv,
        gritLeft: p.gritLeft,
        gritTicks: p.gritTicks,
        coverKeepNow:
          TUNE.stakeRescue > 0 && !this.inBaseRadius(p.x) && (this.patrolCoverage(p.x, p.y) !== 'none' || (TUNE.coverTrip > 0 && this.tripCovered)) ? TUNE.coverKeep : 0,
        overLineTicks: this.tripOverLine,
        lastTripOverLine: this.lastTripOverLine,
        stakeRescue: this.resource === 'tremor' && TUNE.stakeRescue > 0,
        baseRegen: this.baseRegenNow(),
        rescueHp: TUNE.rescueHp,
        inBase: this.inBaseRadius(p.x),
        healFullSecs: this.healFullSecs(),
        canTeleport: this.canTeleport(),
        atk: p.atk,
        atkCd: p.atkCd,
        atkCdMax: ATK_CD_MAX,
        atkRange: ATK_RANGE,
        dashCd: p.dashCd,
        dashCdMax: p.dashCdMax,
        dashRange: p.dashRange,
        money: p.money,
        drillPower: this.drillPower(),
        cargoUnits: p.cargoUnits,
        maxCapacity: this.maxCapacity(),
        cargoValue: p.cargoValue,
        teleportUnlocked: this.teleportUnlocked(),
        digging: p.digging ? { ...p.digging } : null,
        estFuelToReturn: this.resource === 'fuel' ? this.estFuelToReturn() : null,
        recommendedHp: this.recommendedHp(),
        combatRiskLevel: this.combatRiskLevel(),
        combatRiskBanner: this.combatRiskBannerTicks,
        miningRiskLevel: this.lastMiningRisk,
        miningRiskBanner: this.miningBanner ? { ...this.miningBanner } : null,
        raidRiskLevel: this.lastRaidRisk,
        raidRiskBanner: this.raidBanner ? { ...this.raidBanner } : null,
        forecastRiskLevel: this.lastForecastRisk,
        forecastRiskBanner: this.forecastBanner ? { ...this.forecastBanner } : null,
        shopPrices,
        buildCosts: {
          barricade: Math.round(BARRICADE_BASE_COST * (1 + Math.max(0, bandAt(p.x)) * BARRICADE_BAND_MULT)),
          outpost: Math.round(OUTPOST_BASE_COST * (1 + Math.max(0, bandAt(p.x)) * OUTPOST_BAND_COST_MULT)),
          turret: Math.round(
            TURRET_BASE_COST *
              Math.pow(TURRET_COST_GROWTH, this.turretsAtCurrentBase(p.x)) *
              (1 + Math.max(0, bandAt(p.x)) * TURRET_BAND_COST_MULT),
          ),
        },
        canBuildOutpost: baseDist >= OUTPOST_MIN_GAP && this.tileAt(p.x, p.y) === TILE.FLOOR,
        baseDistance: baseDist,
        baseAutoDefenseDmg: this.baseAutoDefenseDmg(),
        turretsAtCurrentBase: this.turretsAtCurrentBase(p.x),
        maxTurretsPerBase: MAX_TURRETS_PER_BASE,
        charge: p.charge,
        maxCharge: maxChargeOf(p.chargeLv),
        chargeReady: p.chargeLv >= 1 && p.charge >= maxChargeOf(p.chargeLv),
        appraisalLv: p.appraisalLv,
        buildLots: this.appraisedLots(),
        inPatrolCorridor: this.inPatrolCorridor(p.x, p.y),
        returnRiskLevel: this.lastReturnRisk,
        returnRiskBanner: this.returnRiskBanner ? { ...this.returnRiskBanner } : null,
        recommendedReturnLane: this.recommendedReturnLane(),
        towerWork: this.towerWork ? { ...this.towerWork } : null,
        coveringTowers: this.turrets.filter((t) => this.coversPlayer(t)).length,
        riftOpenNow: this.riftOpenNow(),
        riftChance: this.riftChanceNow(),
        riftRelief: TUNE.rifts > 0 ? Math.round(this.riftReliefNow() * 10) / 10 : 0,
        riftValueHere: this.riftValueAt(p.x),
        returnOnly: this.returnOnly !== null,
        returnOnlyBy: this.returnOnly,
        propCost: this.propCostNow(),
        supported: this.supportedAt(p.x),
        restRelief: Math.max(0, -this.tremorRateHere(p.x, p.y, false, true, false)),
        soundNow: TUNE.soundScore > 0 && p.hp >= this.maxHp() * TUNE.soundHp ? TUNE.soundScore : 0,
        soundHpAt: TUNE.soundScore > 0 ? Math.ceil(this.maxHp() * TUNE.soundHp) : 0,
        glow: Math.round(p.glow * 10) / 10,
        glowPreview: this.glowPreview(),
        glowSpare: Math.round(this.glowSpare() * 100) / 100,
        carryStart: Math.round(p.carryStart * 10) / 10,
        shield: Math.round(p.shield * 10) / 10,
        onPacked: this.isPacked(p.x, p.y),
        packActive: this.isPacked(p.x, p.y) && p.tremor < this.packCap() + TUNE.packSlope,
        packCap: this.packCap() === Infinity ? 999 : this.packCap(),
        bruteWindup: this.windupFor(),
        tripKills: this.tripKills,
        hasteKills: TUNE.hasteKills,
        windupMarks: TUNE.windupScale > 0 ? [0, TUNE.cautionAt, TUNE.hasteFull].map((t) => ({ tremor: t, ticks: this.windupFor(t, 0) })) : [],
        packRate: TUNE.packMode === 1 ? TUNE.packCave : TUNE.packRate,
        packMode: TUNE.packMode,
        packSteps: TUNE.packSteps,
        packRun: TUNE.packRun > 0 && TUNE.packSteps > 0,
        packLost: this.lastPackLost ? { ...this.lastPackLost } : null,
        propWork: this.propWork ? { ...this.propWork } : null,
      },
      map: {
        width: FIELD_WIDTH,
        laneCount: LANE_COUNT,
        goalDistance: FIELD_WIDTH,
        homeRadius: HOME_RADIUS,
        outpostRadius: OUTPOST_RADIUS,
        outpostMinGap: OUTPOST_MIN_GAP,
        tiles: this.visibleTiles(),
        rifts: this.rifts.map((r) => ({ x: r.x, y: r.y, closesAt: r.closesAt, value: r.value })),
        props: this.props.map((q) => ({ ...q })),
        propSpan: TUNE.propSpan,
        trod: Array.from(this.trod),
      },
      enemies: this.enemies.map((e) => ({ ...e })),
      whiffMarks: this.whiffMarks.filter((w) => this.tick - w.tick < 10).map((w) => ({ ...w })),
      barricades: this.barricades.map((b) => ({ ...b, linked: this.isLinked(b.x, b.y) })),
      turrets: this.turrets.map((t) => ({
        ...t,
        linked: this.isLinked(t.x, t.y),
        shielded: this.isShielded(t.x, t.y),
        topBeamLevel: this.topBeamLevel(t),
        freeLength: this.freeLengthOf(t),
        slenderLimit: this.slenderOf(t),
        ground: this.groundAt(t.x, t.y),
        overstress: this.overstressOf(t),
        range: this.turretRange(t),
        patrolRange: Math.round(this.turretPatrolRange(t) * 10) / 10,
        corridorLanes: this.topBeamLevel(t) > 0 ? this.corridorLanes(t) : ([t.y, t.y] as [number, number]),
        lone: this.isLoneTower(t),
        raiseCost: this.raiseCostOf(t),
        supportLevel: this.supportLevel(t),
        baseSlender: this.baseSlenderOf(t),
        nextSlender: this.nextSlenderOf(t, nextRain),
        nextOver: Math.max(0, this.freeLengthOf(t) - this.nextSlenderOf(t, nextRain)),
        trough: this.towerTroughLiftOf(t),
        troughNext:
          TUNE.troughMode === 2 && this.baseXOf(t) !== null
            ? { lift: this.towerTroughs.some((q) => q.id === t.id) ? 0 : this.towerTroughLiftNext(this.baseXOf(t)!, rainZoneOfLane(t.y)), cost: this.towerTroughCostNext(this.baseXOf(t)!, rainZoneOfLane(t.y)), why: this.towerTroughWhyNot(t) }
            : undefined,
      })),
      beams: this.beams.map((b) => ({ ...b })),
      towerRules: {
        slenderLimit: SLENDER_LIMIT,
        maxHeight: TOWER_MAX_HEIGHT,
        raiseTicks: RAISE_TICKS,
        beamTicks: BEAM_TICKS,
        beamSpan: BEAM_SPAN,
        rangeStep: TOWER_RANGE_STEP,
        patrolHeightMult: PATROL_HEIGHT_MULT,
        beamHp: BEAM_HP,
        attractPerHeight: ATTRACT_PER_HEIGHT,
        lureRaidStep: LURE_RAID_STEP,
        coverRadiusBase: COVER_RADIUS_BASE,
        watchLanes: WATCH_LANES,
        loneCoverRadiusBonus: LONE_COVER_RADIUS_BONUS,
        luredRewardMult: LURED_REWARD_MULT,
        beamMaxDy: TUNE.beamMaxDy,
        beamPairsPerBase: TUNE.beamPairsPerBase,
        unbeamTicks: TUNE.unbeamTicks,
        towerHits: TUNE.towerHits,
        unbeamGrace: TUNE.unbeamGrace,
        rainLimit: TUNE.rainLimit,
        rainDrop: TUNE.rainDrop,
        rainCheck: TUNE.rainCheck,
        rainRoadLead: TUNE.rainRoadLead,
        rainMoveTicks: TUNE.rainMoveTicks,
        rainHomeFree: TUNE.rainHomeFree,
        rainDigTicks: TUNE.rainDigTicks,
        rainOreBonus: TUNE.rainOreBonus,
        rainOreTremor: TUNE.rainOreTremor,
        rainOreCap: TUNE.rainOreCap,
      },
      sideMode: TUNE.sideMode,
      side: this.phase === 'night' ? sideAt(this.seed, this.metrics.nightsSurvived) : this.metrics.nightsSurvived > 0 ? sideAt(this.seed, this.metrics.nightsSurvived - 1) : -1,
      nextSide: this.phase === 'day' ? sideAt(this.seed, this.metrics.nightsSurvived) : -1,
      sideLanes: SIDE_LANES.map((x) => [...x] as [number, number]),
      weather: TUNE.weather,
      rainZones: this.phase === 'night' ? this.rainTonight() : [],
      rainFalling: this.rainFalling(),
      nextRain,
      rainKnown: TUNE.weather === 1 && this.phase === 'day',
      rainLanes: RAIN_LANES.map((x) => [...x] as [number, number]),
      rainWetLeft: TUNE.rainOreBonus <= 0 ? 0 : TUNE.rainOreCap > 0 ? Math.max(0, TUNE.rainOreCap - this.wetToday) : -1,
      rainRoadIn: TUNE.weather > 0 && this.phase === 'day' ? Math.max(0, this.phaseTicksLeft - TUNE.rainRoadLead) : -1,
      troughRules: { mode: TUNE.troughMode, max: TUNE.troughMax, cost: TUNE.troughCost, wetPer: TUNE.wetPerTunnel, minX: TUNE.troughMinX, dry: TUNE.troughDry, wetBase: TUNE.wetBase, rainTremor: TUNE.rainTremor, wetCash: TUNE.wetCash, dryTremor: TUNE.dryTremor, dryLane: TUNE.dryLane, wetCalm: TUNE.wetCalm, rest: TUNE.troughRest, restR: TUNE.troughRestR },
      troughs: this.troughs.map((t) => (t.hit === null ? { x: t.x, y: t.y, hit: t.hit, preview: this.troughWalls(t.x, t.y) } : { x: t.x, y: t.y, hit: t.hit })),
      wets: this.wets.map((w) => ({ x: w.x, y: w.y, value: w.value })),
      troughsToday: this.troughsToday,
      troughWhyNot: this.troughWhyNot(),
      troughOpen: this.troughOpen(),
      rainOdds: odds,
      rainChance: TUNE.weather > 0 ? TUNE.rainChance : 0,
      towerTroughs: this.towerTroughList(),
      towerTroughRules: { lift: TUNE.towerTroughLift, decay: TUNE.troughDecay, splitCost: TUNE.troughSplitCost, range: TUNE.troughRange },
      wetZones: this.wetZones(),
      lureRaidCount: this.lureRaidCount(),
      outposts: this.outposts.map((o) => o.x),
      bases: this.allBases().map((b) => ({
        ...b,
        grounds: Array.from({ length: LANE_COUNT }, (_, y) => groundOf(this.seed, b.x, y)),
        slenders: Array.from({ length: LANE_COUNT }, (_, y) => (TUNE.groundMode === 0 ? SLENDER_LIMIT : slenderOfGround(groundOf(this.seed, b.x, y)))),
        // 3回目: 昼に、塔のある拠点の柵が次の夜の帯を全部塞いでいるか（HUD の「柵なし」）。夜・帯なし・塔なしは null
        fenceNext:
          this.phase === 'day' && TUNE.sideMode > 0 && this.turrets.some((t) => t.height > 0 && Math.abs(t.x - b.x) <= this.radiusFor(b))
            ? this.wallCoversBand(b, SIDE_LANES[Math.max(0, sideAt(this.seed, this.metrics.nightsSurvived))][0], SIDE_LANES[Math.max(0, sideAt(this.seed, this.metrics.nightsSurvived))][1])
            : null,
      })),
      beamWalls: this.beamWallsNow(),
      baseForecasts: this.baseForecasts.map((f) => ({ ...f })),
      shop,
      metrics: { ...this.metrics },
      rescueReport: this.rescueReport ? { ...this.rescueReport } : null,
    };
  }
}
