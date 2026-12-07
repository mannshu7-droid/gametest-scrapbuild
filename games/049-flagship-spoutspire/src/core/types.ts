export const TILE = {
  FLOOR: 0,
  DIRT: 1,
  ROCK: 2,
  ORE_COPPER: 3,
  ORE_IRON: 4,
  ORE_GOLD: 5,
  GAS: 6,
  UNSTABLE: 7,
  /** 未探査（018新規）。フォグの外にある未採掘タイルの実体を隠すための表示専用の値。
   * 内部の実タイル配列(this.tiles)には現れず、getState()が公開するmap.tilesにのみ現れる */
  UNSCANNED: 8,
  /** 030新規: 割れ目（029-riftseamの移植）。帰着線が注意線を越えている間だけ、近くの露出した壁に数秒開く。1tickで掘れ、掘ると揺れが抜ける */
  RIFT: 9,
  /** 047新規: 濡れた鉱脈（046-mining-rainshaft の樋）。前の日に据えた樋の帯に雨が降った翌朝、樋のまわりの壁に出る。1tickで掘れ、積荷に1つ乗る。次の日暮れに乾いて元の壁に戻る */
  WET: 10,
} as const;
export type TileId = (typeof TILE)[keyof typeof TILE];

export type Dir = 'up' | 'down' | 'left' | 'right';

export type EnemyType = 'skirmisher' | 'archer' | 'brute';

export type RiskLevel = 'safe' | 'caution' | 'danger';

export type Phase = 'day' | 'night';

/** 死亡直前の状況分類（022新規、020/021-finalの教訓でcore Metricsへ標準搭載）。
 * 020-finalが発見した「防衛系の死亡94%は夜のフィールド」を、tickごとの死亡判定時に直接分類する */
export type DeathPhase = 'night-field' | 'day-siege' | 'in-base' | 'none';

export type ShopItemId =
  | 'offense'
  | 'mobility'
  | 'vitality'
  | 'drill'
  | 'fuel'
  /** 026新規: 支保（揺れのたまる速さ-10%/Lv）。揺れ版（resource='tremor'）でfuelの代わりに売られる */
  | 'brace'
  | 'digspeed'
  | 'lantern'
  | 'hazardresist'
  | 'capacity'
  | 'teleport'
  | 'basedefense'
  | 'scanner'
  | 'charge'
  | 'appraisal'
  /** 028新規: 防具（被ダメージ×0.88/Lv）。027の鎧。揺れ版（stakeRescue）だけで売る */
  | 'armor';

export type BuildTarget = 'barricade' | 'outpost' | 'turret';

export type Action =
  /** 036: run=trueなら、踏み入ったマスと次のマスが固めた坑道で揺れが上限未満の時、同じ向きにもう1マス走る（1tickに2マス） */
  | { type: 'move'; dir: Dir; run?: boolean }
  | { type: 'attack' }
  | { type: 'dash'; dir: Dir }
  | { type: 'buy'; item: ShopItemId }
  | { type: 'build'; target: 'barricade'; dir: Dir; lotIndex?: number }
  | { type: 'build'; target: 'outpost' }
  | { type: 'build'; target: 'turret'; dir: Dir; lotIndex?: number }
  | { type: 'teleport' }
  /** 024新規: 隣接(dir)するタレットを1段積み増す（塔化）。RAISE_TICKSの作業時間を要し、
   * 作業中は毎tick同じアクションを送り続ける（掘削と同じ「続けて押す」作業。中断しても進捗は保持） */
  | { type: 'raise'; dir: Dir }
  /** 024新規: 隣接(dir)するタレットから、BEAM_SPAN以内の別の塔へ梁を架ける（高さ=低い方の塔の高さ）。
   * BEAM_TICKSの作業時間を要し、raiseと同じく作業中は毎tick同じアクションを送り続ける */
  | { type: 'beam'; dir: Dir; partnerId?: number }
  /** 043: 隣接(dir)する塔の最も高い梁の組（段違いの梁すべて）を外す */
  | { type: 'unbeam'; dir: Dir }
  /** 032新規: 今いるマス（拠点圏の外の掘った道）に支柱を建てる。propTicksの間毎tick送り続けると完成し、完成時に費用を払う */
  | { type: 'prop' }
  /** 047新規: 今いるマス（拠点圏の外の掘った道、まわりに壁がある所）に樋を据える。¥troughCost、1日 troughMax 個まで、今夜の雨が降り出すまで */
  | { type: 'trough'; dir?: Dir }
  | { type: 'wait' };

export interface Enemy {
  id: number;
  type: EnemyType;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  atk: number;
  atkCd: number;
  moveCd: number;
  /** 遠距離型(archer)の射程。近接型は1 */
  range: number;
  /** 041: 梁の下で止められている時、その梁のid（描画で橙にする） */
  heldBy?: number;
  /** 043: 拠点圏に入ったことがあるか（到着の数え上げ用） */
  arrived?: boolean;
  /** 夜間レイダーか（true時のみ拠点圏内へ侵入し拠点HPを攻撃できる） */
  isRaider: boolean;
  /** isRaider時の目標拠点x座標（0=ホーム） */
  targetBaseX: number;
  /** v3新規: 高い塔の誘引で増えた襲撃か（倒した時の報酬がLURED_REWARD_MULT倍） */
  lured?: boolean;
  /** 038: 大振りの予兆の残りtick（>0の間は足を止める）と、振りかぶった時の長さ */
  windup?: number;
  windupMax?: number;
  /** 038: 空振りの隙の残りtick（動かず打たない） */
  stun?: number;
}

export interface Barricade {
  id: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  /** 建材ロットの真の品質倍率（020新規、0.5〜1.5）。設置後は鑑定Lvに関係なく常に公開される */
  quality: number;
  /** 隣接（チェビシェフ距離1）に別のバリケード/タレットがあり「連携」状態か（020新規、毎回再計算） */
  linked: boolean;
}

/**
 * 拠点防衛タレット（016新規）。バリケードと同じく「敵に阻まれ攻撃を吸う」obstacleとしても機能しつつ、
 * 015の`basedefense`（恒久ステータス投資・全拠点一括）とは異なり、プレイヤーが拠点保護半径内の
 * 特定タイルに実際に配置する建築物として、毎tick自動でレイダーを迎撃する（射程TURRET_RANGE）。
 * 破壊されうる・拠点ごとに設置数上限があるという「建築ならではのリスクと配置判断」を持つ
 */
export interface Turret {
  id: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  /** 次の自動攻撃までの残りtick */
  atkCd: number;
  /** 建材ロットの真の品質倍率（020新規）。HPと自動攻撃ダメージの両方に乗る */
  quality: number;
  /** 隣接に別のバリケード/タレットがある連携状態か（020新規、被ダメージ軽減の対象） */
  linked: boolean;
  /** 隣接にバリケードがある「盾持ち」状態か（v2新規、攻撃ダメージ強化の対象） */
  shielded?: boolean;
  /** 塔の高さ（024新規、0=地上設置の022タレットと同じ）。射程・パトロール圏が伸びる */
  height: number;
  /** 積み増し作業の進捗（024新規、0〜RAISE_TICKS。0より大きい間は費用支払い済み） */
  raiseProgress: number;
  /** この塔に架かっている梁の最高高さ（024新規、梁が無ければ0=地面）。getState()で算出 */
  topBeamLevel?: number;
  /** 043 2回目: 外した梁の仮の支えの高さと、それが切れるtick（unbeamGrace）。自由長はこの高さからも測る */
  propLevel?: number;
  propUntil?: number;
  /** 自由長＝height-topBeamLevel（024新規、023の細長さ）。slenderLimitを超えた分だけ崩落リスクが生じる */
  freeLength?: number;
  /** 自由長の安全上限（024新規、041 で地盤ごと: 岩5・土4・湿地3） */
  slenderLimit?: number;
  /** 041: 塔の立つ区画の地盤 */
  ground?: 'rock' | 'soil' | 'marsh';
  /** 自由長の超過分（max(0, freeLength - slenderLimit)、024新規）。0より大きい塔は崩れうる */
  overstress?: number;
  /** 現在の迎撃射程（024新規、TURRET_RANGE + floor(height/TOWER_RANGE_STEP)） */
  range?: number;
  /** 現在のパトロール圏（024新規、022の式＋高さ×PATROL_HEIGHT_MULT） */
  patrolRange?: number;
  /** 梁で編まれた塔の回廊が覆うレーン範囲（024新規、梁で繋がった塔群のy最小〜最大。梁なしは自分のレーンのみ） */
  corridorLanes?: [number, number];
  /** 次の1段の積み増し費用（024新規） */
  raiseCost?: number;
  /** 045: 支え（梁か足場）の高さ・地盤だけの上限・次の夜の雨を入れた上限（見える条件の昼だけ雨を入れる）・その上限を超える段 */
  supportLevel?: number;
  baseSlender?: number;
  nextSlender?: number;
  nextOver?: number;
  /** 049: 今夜この塔の足元の樋が足す段（0＝樋なし）、次にこの塔へ据える樋（足す段・値段・据えられない理由） */
  trough?: number;
  troughNext?: { lift: number; cost: number; why: string | null };
  /** v3新規: 孤塔か（拠点圏内で高さ1以上の塔が自分1本だけ・梁なし）。孤塔は援護半径+loneCoverRadiusBonus */
  lone?: boolean;
}

/** 塔と塔を繋ぐ梁（024新規、023の梁(rung)を拠点の塔へ移植）。架けた高さで両塔の自由長をリセットする */
export interface Beam {
  id: number;
  aId: number;
  bId: number;
  level: number;
  /** 梁の耐久（v2新規）。夜、塔に引き付けられたレイダーに狙われ、0で落ちる */
  hp: number;
  maxHp: number;
  /** 041 2回目: 柵の杭の耐久（`wallStakes 1` の時だけ使う）。柵で止めたレイダーはこれを削り、0で柵が開く（梁は無傷）。夜明けに戻る */
  stakeHp?: number;
}

export interface Base {
  /** 拠点のx座標（0=ホーム） */
  x: number;
  isHome: boolean;
  hp: number;
  maxHp: number;
  /** 041: この拠点の区画（レーンごと）の地盤。getState()で付ける */
  grounds?: ('rock' | 'soil' | 'marsh')[];
  /** 041: この拠点の自由長の上限（レーンごと） */
  slenders?: number[];
  /** 043 3回目: 昼に、柵が次の夜の帯を全部塞いでいるか（夜・帯なし・塔なしは null） */
  fenceNext?: boolean | null;
}

/** 041: 梁の柵（拠点圏の境目で、レーン lo〜hi を塞ぐ。叩かれるのは beamId） */
export interface BeamWall {
  baseX: number;
  radius: number;
  lo: number;
  hi: number;
  beamId: number;
  level: number;
  hp: number;
  maxHp: number;
}

export interface Digging {
  x: number;
  y: number;
  remaining: number;
  total: number;
}

/** 拠点ごとの今夜の脅威予告（014新規）。昼フェーズ中のみ意味を持つ */
export interface BaseForecast {
  x: number;
  isHome: boolean;
  level: RiskLevel;
}

export interface RiskEscalationBanner {
  level: RiskLevel;
  ticksLeft: number;
}

export interface ShopItemState {
  id: ShopItemId;
  name: string;
  desc: string;
  level: number;
  maxLevel: number;
  nextCost: number | null;
}

export interface Metrics {
  distanceReached: number;
  kills: number;
  died: boolean;
  moneyEarned: number;
  oreMined: number;
  oreWasted: number;
  upgradesBought: number;
  dashUses: number;
  barricadesBuilt: number;
  barricadesLost: number;
  turretsBuilt: number;
  turretsLost: number;
  turretKills: number;
  outpostsBuilt: number;
  tripsToHome: number;
  hazardHits: number;
  hazardDamage: number;
  fuelEmptyTicks: number;
  combatRiskEscalations: number;
  miningRiskEscalations: number;
  raidRiskEscalations: number;
  forecastRiskEscalations: number;
  stuckIncomeEarned: number;
  nightsSurvived: number;
  outpostsLost: number;
  raidersKilled: number;
  baseDamageTaken: number;
  /** 共鳴掘削（018新規）の発動回数 */
  resonanceTriggers: number;
  /** 共鳴掘削で巻き込み採掘できた鉱石数（本来の1手では採れなかった分） */
  resonanceBonusOre: number;
  /** 建材ロットを消費して建てたバリケード/タレットの累計数（020新規） */
  obstaclesBuilt: number;
  /** 建材の品質倍率の累計（平均品質=qualitySumBuilt/obstaclesBuilt、020新規） */
  qualitySumBuilt: number;
  /** うちタレットのみの品質倍率累計（平均=turretQualitySumBuilt/turretsBuilt。良いロットをタレットへ回せているかの指標） */
  turretQualitySumBuilt: number;
  /** 鑑定Lv1以上で`lotIndex`を明示指定して設置した回数（020新規、019 v3の「情報に基づく選別配置」加点対象） */
  informedPlacements: number;
  /** 既存のバリケード/タレットに隣接して建て、設置時点で連携状態になった回数（020新規） */
  linkedPlacements: number;
  /** 連携効果で軽減できたobstacleへの被ダメージの累計（020新規、連携共鳴の効き目を数値公開する） */
  linkSavedDamage: number;
  /** タレットの自動攻撃回数・うち盾持ち状態での攻撃回数・与えた総ダメージ（v2新規、防衛系の主指標） */
  turretShots: number;
  turretShieldedShots: number;
  turretDamageDealt: number;
  /** 死亡直前の状況分類（022新規）。死亡していなければ'none' */
  deathPhase: DeathPhase;
  /** returnRiskLevel（帰還危険度ヒント）のエスカレーション回数（022新規、既存4種のリスクヒントと同形式） */
  returnRiskEscalations: number;
  /** タレットのパトロール圏内で受動燃料消費が軽減された累計tick数（022新規、投資ROI計測用） */
  patrolFuelSavedTicks: number;
  /** うち梁で編まれた回廊（corridorLanes経由）で軽減された累計tick数（024新規） */
  wovenCorridorTicks: number;
  /** 塔の積み増し段数の累計（024新規） */
  raiseLevels: number;
  /** 架けた梁の累計（024新規） */
  beamsBuilt: number;
  /** 最初の梁を架けたtick（024新規、編み方の"いつ"の指標。未架設は-1） */
  firstBeamTick: number;
  /** 積み増し・梁の作業に費やしたtick数（024新規、時間コストの指標） */
  towerWorkTicks: number;
  /** 塔の崩落回数（自由長超過による折損、024新規） */
  towerCollapses: number;
  /** うち塔の破壊・梁の喪失がきっかけの連鎖崩落（024新規） */
  cascadeCollapses: number;
  /** 崩落で失われた段数の累計（024新規） */
  segmentsLost: number;
  /** 崩落の落下物でプレイヤーが受けたダメージの累計（024新規） */
  fallDamage: number;
  /** 到達した最大の塔の高さ（024新規） */
  maxTowerHeight: number;
  /** 塔の射程拡張（高さ由来の射程>1）で発生した迎撃の回数（024新規、高さの効き目の指標） */
  tallShots: number;
  /** 援護射撃（v2新規）: 夜、パトロール圏内のプレイヤーに迫る敵を塔が撃った回数・倒した数 */
  coverShots: number;
  coverKills: number;
  /** 誘引（v2新規）: 高い塔に引き付けられたレイダーが塔を攻撃した回数 */
  lureHits: number;
  /** レイダーに落とされた梁の数（v2新規） */
  beamsLost: number;
  /** 041: 梁に止められたレイダーが梁を叩いた回数・止められていたtickの合計・梁に止められたレイダーの延べ数 */
  beamWallHits: number;
  beamHeldTicks: number;
  beamHolds: number;
  /** 041: 拠点に着いたレイダーに荒らされた額の合計 */
  raidPlunder: number;
  /** 041 2回目: 荒らしの打撃のうち、プレイヤーがその拠点圏にいなかった回数 */
  raidPlunderAway: number;
  /** 041 2回目: 柵の杭が尽きて柵が開いた回数（`wallStakes 1`） */
  stakesBroken: number;
  /** 043: 帯が前の夜と入れ替わった夜の数・帯に床が無く全レーンから湧いた夜の数 */
  sideShifts: number;
  sideFallbacks: number;
  /** 043: 夜の始まりに塔のある拠点の数（延べ）と、そのうち柵が今夜の帯を全部塞いでいた数 */
  sideBaseNights: number;
  facedNights: number;
  /** 043 3回目: 前の夜から梁を外した拠点に、夜の始まりで梁が1本も無かった数（外したのに架けられずに来た夜） */
  unbeamBareNights: number;
  /** 045: 雨の夜の数・雨の夜の始まりに塔のある拠点の数（拠点×夜）・そのうち壁（今夜の帯の柵）が無い／支え（雨で上限を超えた塔）が無い／片方だけ諦めた／両方間に合った数 */
  rainNights: number;
  rainBaseNights: number;
  wallMissNights: number;
  coverMissNights: number;
  choseNights: number;
  bothNights: number;
  /** 045: 日暮れの雨で折れた塔の数・崩れた段・雨のレーンで積荷を抱えて足止めされた tick */
  rainBreaks: number;
  rainLost: number;
  rainSlowTicks: number;
  /** 045 2回目: 雨のレーンを掘って遅れた tick */
  rainDigSlowTicks: number;
  /** 045 2回目: 雨のレーンの鉱石・割れ目の上乗せの合計 */
  rainOreValue: number;
  /** 045 3回目: 濡れた鉱脈の上乗せが付いた数（鉱石＋割れ目） */
  rainOrePieces: number;
  /** 045 3回目: 雨の夜、塔のある拠点で今夜の帯の柵が無かった（壁を諦めた）拠点の荒らされた額／柵があった拠点の荒らされた額 */
  wallMissPlunder: number;
  wallKeptPlunder: number;
  /** 045 3回目: 同じく、崩された段（内側の敵が塔を叩いて削った段） */
  wallMissRazed: number;
  wallKeptRazed: number;
  /** 043 3回目: 低い塔が叩かれて荒らしが無かった打撃の数（towerHitLowFree） */
  raidLowFreeHits: number;
  /** 047: 樋を据えた数・当たった数（その夜その帯に雨）・外れた数・払ったお金 */
  troughsPlaced: number;
  troughsHit: number;
  troughsWasted: number;
  troughSpent: number;
  /** 049: 塔の樋が守った段・その積み直しの値段・守った回数・2つ目の帯に据えた数 */
  troughSavedSegs: number;
  troughSavedValue: number;
  troughSaves: number;
  troughSplits: number;
  /** 047: 濡れた鉱脈が出た数・掘った数・掘った売値の合計・掘られずに乾いた数 */
  wetMade: number;
  wetMined: number;
  wetValue: number;
  wetDried: number;
  /** 047: 雨の翌日の濡れた帯で余分にたまった揺れ（rainTremor） */
  rainTremorAdded: number;
  /** 047 3回目: 濡れた鉱脈を掘って下がった揺れの合計（wetCalm） */
  wetCalmed: number;
  /** 047 3回目: 拠点圏の外で当たった樋の乾いた足場にいた tick 数 */
  dryTicks: number;
  /** 047 3回目: 当たった樋のそばの踊り場で揺れが下がった tick 数 */
  troughRestTicks: number;
  /** 043: 外した梁の組の数・外した梁の本数・戻ったお金 */
  unbeams: number;
  unbeamBeams: number;
  unbeamRefunded: number;
  /** 043: 拠点圏に入ったレイダーが塔を叩いた回数・崩された段 */
  towerHitsTaken: number;
  /** 043 2回目: 梁を外して仮の支えを残した回数（unbeamGrace） */
  unbeamProps: number;
  /** 043 2回目: 救助された日の荒らし（rescueRaidMult が掛かった打撃）の回数 */
  raidRescuedHits: number;
  segmentsRazed: number;
  /** 043: 拠点圏に入ったレイダーの数と、そのうち今夜の帯のレーンで入った数 */
  raidArrivals: number;
  bandArrivals: number;
  /** 高い塔に呼び寄せられた追加の襲撃者の累計（v2新規） */
  luredRaiders: number;
  /** 夜・拠点圏外でプレイヤーが敵から受けたダメージの累計（v2新規。死亡数が少なく揺らぎに埋もれる領域で、
   * 夜のフィールドの危険を連続量で測る。v1 Learnings） */
  nightFieldDamage: number;
  /** 高さ1以上の塔が破壊された数と、その時に失われた高さの累計（v2新規、高く積むことの代償の指標） */
  towersLost: number;
  heightLostToRaids: number;
  /** 初めて高さ4・8・12の塔ができたtick（v2新規、v1バグ#6。未到達は-1） */
  tickToH4: number;
  tickToH8: number;
  tickToH12: number;
  /** ---- 026新規: 揺れ（resource='tremor'）の指標。燃料版では常に0 ---- */
  /** 落盤の回数・受けたダメージ・落とした積荷の価値 */
  caveIns: number;
  caveInDamage: number;
  caveInLostValue: number;
  /** 039 3回目: 傷が深い時の被ダメージでこぼした積荷の額・回数 */
  woundLostValue: number;
  woundSpills: number;
  /** 揺れの売値ボーナスで上乗せされた稼ぎ（掘った時点の積荷価値ベース） */
  tremorBonusValue: number;
  /** HP0からの救助の回数と、その内訳（夜のフィールド/昼のフィールド/拠点圏内）、救助費と失った積荷 */
  rescues: number;
  rescueNightField: number;
  rescueDaySiege: number;
  rescueInBase: number;
  /** うち落盤が最後の一撃だった救助 */
  rescueByCaveIn: number;
  rescueFees: number;
  rescueLostValue: number;
  /** 梁の回廊（足場）の中で掘らずにいて揺れが下がったtick数 */
  corridorReliefTicks: number;
  /** v2: 梁なしの塔のレーンで掘らずにいて揺れが下がったtick数 */
  laneReliefTicks: number;
  /** v2: 揺れボーナスのうち撃破報酬に乗った分（tremorBonusValueにも含む） */
  killBonusValue: number;
  /** v2: 救助の手当てで動けなかったtickの合計 */
  rescueDownTicks: number;
  /** v2: 所持金の最小値（負なら救助費の借金） */
  minMoney: number;
  /** 3回目: 救助の手当てを待たずに飛ばしたtickの合計（rescueSkip=1の時。rescueDownTicksのうち飛ばした分） */
  rescueSkippedTicks: number;
  /** v2: 救助でホームが受けた耐久ダメージの合計と、ホーム陥落の最後の一撃が救助だったか */
  rescueHomeDamage: number;
  homeFallByRescue: boolean;
  /** 夕暮れ（nightWarning中）に積荷を抱えて拠点の外にいて、揺れが速くたまったtick数 */
  duskTicks: number;
  /** 拠点へ戻った瞬間の揺れの最大値と合計（平均=sum/tripsToHome） */
  maxTremor: number;
  /** 028新規: 踏ん張りの発動回数・回廊で戻した回数・倒れた時に塔の圏で守られた積荷の価値 */
  grits: number;
  gritRefills: number;
  /** 2回目: 踏ん張りの受け止め（gritCatch）で一撃の被ダメージを止めた回数 */
  gritCatches: number;
  /** 3回目: 帰着線が注意線の外でまだ上がっていた（粘った）tickの合計 */
  overCautionTicks: number;
  coverKeptValue: number;
  /** 028新規: 積荷を抱えて拠点へ戻った回数と、戻る直前の揺れの合計（平均＝帰着の揺れ） */
  banks: number;
  bankTremorSum: number;
  /** 028新規: 倒れた時に抱えていた積荷の合計（救助で守られた分を含む）と、拠点の外で受けた被ダメージの合計 */
  rescueCargoAtFall: number;
  fieldDamageTaken: number;
  /** 028: 拠点の外の撃破で積荷に乗せた懸賞の合計 */
  bountyCarried: number;
  /** 030新規: 割れ目の開いた数・掘った数・時間切れで閉じた数・掘って積んだ価値・掘って抜けた揺れの合計 */
  riftsOpened: number;
  riftsMined: number;
  riftsClosed: number;
  riftValue: number;
  riftRelief: number;
  /** 030新規: 換金した稼ぎのうち割れ目の分（積荷の中の割れ目の価値を換金時に数える） */
  riftValueBanked: number;
  /** 030: 割れ目が開く状態だったtick数／注意線の外なのに塔の見張りの外で開かなかったtick数（riftTower=1の時） */
  riftWindowTicks: number;
  riftBlockedTicks: number;
  /** 032新規: 支柱の建てた数・落盤で折れた数・払った費用・支えの下にいたtick（拠点の外）・建てる作業のtick */
  propsBuilt: number;
  propsBroken: number;
  propSpent: number;
  propSupportedTicks: number;
  propWorkTicks: number;
  /** 032新規: 休み＝帰還の宣言（回廊・レーンで休んで揺れを下げた遠征の数）／割れ目で宣言した遠征の数／宣言の後に掘ろうとして止められたtick */
  restCommits: number;
  /** 2回目: 支柱の下で立ち止まって戻したHPの合計 */
  propHealed: number;
  /** 3回目: 無傷の帰還（HPがsoundHp以上で積荷を入れた回数・上乗せした売値の合計） */
  soundBanks: number;
  soundBonusValue: number;
  /** 034新規: 余熱で始めた昼の遠征の数・その揺れの初期値の合計・持ち越した揺れで上乗せされた売値（score−これ と 余熱なし を比べる）・余熱を覚えた回数 */
  carryStarts: number;
  carryStartSum: number;
  carryEarned: number;
  glowSet: number;
  /** 034新規: 揺れの盾（捨てた揺れ・得た盾・盾が吸ったダメージ）と、癒しは盾へで盾に回した回復 */
  shedTremor: number;
  shieldGained: number;
  shieldAbsorbed: number;
  mendToShield: number;
  /** 034新規: 遠征の長さ（拠点を出てから戻るまでのtick）の合計と、昼の遠征ごとの長さ */
  tripLenSum: number;
  tripLens: number[];
  /** 036新規: 固めた坑道ができた数・落盤で崩れた数・固めが効いた時間（tick）・上限で効かなかった時間・走った回数 */
  packedMade: number;
  packedLost: number;
  packedTicks: number;
  packCapTicks: number;
  /** 036 2回目: packMode=1で固めが防いだ落盤の期待回数（確率の差の合計） */
  packCaveSaved: number;
  /** 036 3回目（案(a)）: 固めた坑道の帰り道で揺れが下がったtick数 */
  packReliefTicks: number;
  /** 038: 重兵が振りかぶった回数・予兆で当たった回数とダメージ・空振りの回数 */
  windups: number;
  windupHits: number;
  windupDamage: number;
  whiffs: number;
  runs: number;
  riftCommits: number;
  digBlockedTicks: number;
  score: number;
}

/** 3回目（v2中#1）: 救助で飛ばした時間に起きたこと。人には待ち時間の代わりにこれを見せる */
export interface RescueReport {
  /** 救助されたtickと、飛ばし終えたtick（＝次の夜明け） */
  atTick: number;
  untilTick: number;
  skippedTicks: number;
  /** 飛ばした間に塔・拠点が倒したレイダー、拠点が受けた被害、ホームが減った耐久、越えた夜の数、失った塔・前哨 */
  raidersKilled: number;
  baseDamage: number;
  homeHpLost: number;
  nightsPassed: number;
  towersLost: number;
  outpostsLost: number;
  /** 倒れた時に失った積荷の価値と救助費 */
  cargoLost: number;
  fee: number;
  /** 028: 塔の圏の中で倒れて、塔の見張りがホームへ届けた積荷の価値（stakeRescueのみ。026の形では0） */
  cargoKept: number;
}

export interface GameState {
  /** 026新規: 遠征の制約。'tremor'=揺れ（既定）、'fuel'=024と同じ燃料（対照群） */
  resource: 'tremor' | 'fuel';
  tick: number;
  over: boolean;
  won: boolean;
  loseReason: 'playerHp' | 'homeDestroyed' | null;
  phase: Phase;
  phaseTicksLeft: number;
  nightWarning: boolean;
  player: {
    x: number;
    y: number;
    hp: number;
    maxHp: number;
    /** 燃料（燃料版のみ意味を持つ。揺れ版では常に0） */
    fuel: number;
    maxFuel: number;
    /** ---- 026新規: 揺れ（揺れ版のみ意味を持つ。燃料版では常に0） ---- */
    tremor: number;
    tremorCap: number;
    /** 今の揺れで掘った鉱石の売値ボーナス（0〜0.6） */
    tremorBonus: number;
    /** 今の揺れで次の100tickに1回以上落盤する確率 */
    caveInChance100: number;
    /** 今の場所で1tickにたまる揺れ（掘らずにいる時。負なら回廊で下がっている） */
    tremorRate: number;
    /** 今から最寄りの拠点まで歩いて戻った時の揺れの見積もり（帰着線） */
    estTremorAtReturn: number | null;
    /** いま回廊（足場）・パトロール圏のどこにいるか */
    corridor: 'none' | 'lane' | 'woven';
    /** 夕暮れに積荷を抱えて拠点の外にいる（揺れが速い） */
    dusk: boolean;
    /** 救助直後の手当て中の残りtick（0より大きい間は行動できない） */
    rescueDownTicks: number;
    /** v2: 今倒れたら取られる救助費（その日の稼ぎ×率＋救助回数×段差）。払えなければ借金 */
    rescueFee: number;
    /** 028新規: 今受ける被ダメージの倍率（揺れの凸×防具×踏ん張り）、防具Lv、踏ん張りの残り回数・残りtick、
     * 今倒れたら守られる積荷の割合（塔の圏の中なら>0）、救助の形（1=抱えた積荷と揺れだけ失う、0=026の朝まで手当て） */
    dmgMult: number;
    armorLv: number;
    gritLeft: number;
    gritTicks: number;
    coverKeepNow: number;
    /** 3回目（v2中#3）: この遠征で帰着線が注意線の外でまだ上がっていた（粘った）tick数と、前の遠征（拠点に戻った時点）の値 */
    overLineTicks: number;
    lastTripOverLine: number;
    stakeRescue: boolean;
    /** 039: 拠点での今の回復（HP/tick、傷が深いほど遅い）と、救助の後に戻るHPの割合 */
    baseRegen: number;
    rescueHp: number;
    /** 039 2回目: 拠点圏の中か、拠点で今のHPから全快までの秒 */
    inBase: boolean;
    healFullSecs: number;
    canTeleport: boolean;
    atk: number;
    atkCd: number;
    atkCdMax: number;
    atkRange: number;
    dashCd: number;
    dashCdMax: number;
    dashRange: number;
    money: number;
    drillPower: number;
    cargoUnits: number;
    maxCapacity: number;
    cargoValue: number;
    teleportUnlocked: boolean;
    digging: Digging | null;
    /** 現在地から既に掘った道(FLOOR)だけを通ってホーム(x=0)へ戻るのに必要な推定燃料 */
    estFuelToReturn: number | null;
    /** 現在地のbandに対するmaxHpの余裕度（009/010のcombatRiskLevel） */
    recommendedHp: number;
    combatRiskLevel: RiskLevel;
    combatRiskBanner: number;
    /** estFuelToReturnに対する現在燃料の余裕度（011のminingRiskLevel） */
    miningRiskLevel: RiskLevel;
    miningRiskBanner: RiskEscalationBanner | null;
    /** 夜フェーズかつどの拠点圏内にもいない時に発火する新規ヒント */
    raidRiskLevel: RiskLevel;
    raidRiskBanner: RiskEscalationBanner | null;
    /** 全拠点中で最悪の今夜の脅威予告（014新規、baseForecastsの要約値）。夜フェーズ中は'safe'固定（予告は解決済みのため） */
    forecastRiskLevel: RiskLevel;
    forecastRiskBanner: RiskEscalationBanner | null;
    shopPrices: Record<ShopItemId, number | null>;
    buildCosts: { barricade: number; outpost: number; turret: number };
    canBuildOutpost: boolean;
    baseDistance: number;
    /** 全拠点共通の自動迎撃ダメージ（BASE_AUTO_DEFENSE_DMG + basedefenseLv * DEFENSE_LEVEL_DMG_BONUS、015新規） */
    baseAutoDefenseDmg: number;
    /** 現在地が属する拠点（拠点圏内の場合のみ）に既に建っているタレット数。拠点圏外なら0（016新規） */
    turretsAtCurrentBase: number;
    /** 拠点1つあたりのタレット設置上限（016新規、MAX_TURRETS_PER_BASE） */
    maxTurretsPerBase: number;
    /** 共鳴チャージ現在値（018新規、chargeLv=0なら常に0） */
    charge: number;
    maxCharge: number;
    /** チャージが満タンで次の採掘で共鳴掘削が発動する状態か */
    chargeReady: boolean;
    /** 鑑定Lv（020新規、0〜3）。建材ロットの品質が見える精度を決める。022では帰還危険度の表示精度にも効く */
    appraisalLv: number;
    /** 現在地がいずれかのタレットのパトロール圏内か（022新規）。true時は受動燃料消費が軽減される */
    inPatrolCorridor: boolean;
    /** 夜フェーズ・拠点圏外での帰還危険度（022新規）。鑑定Lv0はnull（ヒントなし）、Lv1〜2は確率的に
     * 1段階ずれた値、Lv3のみ常に正確。実際の危険自体（敵の攻撃力等）は鑑定Lvに関係なく変わらない */
    returnRiskLevel: RiskLevel | null;
    returnRiskBanner: RiskEscalationBanner | null;
    /** 帰還時に寄るべきレーン（パトロール圏がカバーするレーン、022新規）。推奨がなければnull */
    recommendedReturnLane: number | null;
    /**
     * 建材ロットキュー（020新規、先頭=index0）。要素は鑑定Lvに応じた精度で公開される品質推定値
     * （Lv0=null完全不明、Lv1=0.2刻み、Lv2=0.1刻み、Lv3=正確値）。タレット・バリケード設置時に
     * 1つ消費される（v2: 品質はタレットには攻撃ダメージ^2・HPへ、バリケードには薄く0.8〜1.2倍のHPへ効く）。
     * `lotIndex`はこの配列のindexを指す（省略時は0＝先頭を消費）
     */
    buildLots: (number | null)[];
    /** 進行中の塔作業（024新規）。raise=積み増し、beam=梁の架設。無ければnull */
    towerWork: { kind: 'raise' | 'beam' | 'unbeam'; turretId: number; progress: number; total: number } | null;
    /** 今プレイヤーを援護射撃の対象にしている塔の数（v2新規。夜・高さ1以上の塔のパトロール圏/回廊の中にいる時のみ>0） */
    coveringTowers: number;
    /** 030新規: 割れ目が開く状態か（帰着線が注意線の外・積荷に空き・昼の遠征中）と、その時の1tickの開く確率・掘った時に抜ける揺れ・ここで開く割れ目の売値 */
    riftOpenNow: boolean;
    riftChance: number;
    riftRelief: number;
    riftValueHere: number;
    /** 032新規: 帰還の宣言済み（この遠征ではもう掘れない。拠点に戻るか救助で解ける）と、その理由 */
    returnOnly: boolean;
    returnOnlyBy: 'rest' | 'rift' | null;
    /** 032新規: 次の支柱の費用・今いる列が支えられているか・建てている支柱の進捗 */
    propCost: number;
    supported: boolean;
    /** 2回目: ここで休むと1tickに下がる揺れ（回廊・塔のレーンの踊り場。0なら休んでも下がらない） */
    restRelief: number;
    /** 3回目: 今拠点に入れば無傷の帰還で入るscore（HPが足りなければ0）・その境目のHP（規則が無効なら0） */
    soundNow: number;
    soundHpAt: number;
    /** 034新規: 覚えている余熱（次の昼の遠征の揺れの初期値）・今帰れば覚える余熱・この遠征の始まりの揺れ・揺れの盾 */
    glow: number;
    glowPreview: number;
    /** 034 3回目: 今帰った時の余熱の余力（0〜1。既定では遠征の長さで決まる＝15秒を過ぎると冷め始める） */
    glowSpare: number;
    carryStart: number;
    shield: number;
    /** 036新規: 今いるマスが固めた坑道か・固めが今効いているか（揺れが上限未満）・固めの上限・倍率・何回で固まるか・走れるか */
    onPacked: boolean;
    packActive: boolean;
    packCap: number;
    /** 038: 今の揺れでの重兵の予兆の長さ（tick、0なら予兆なし）と、揺れ0/30/60での長さ（ゲージの目盛り） */
    bruteWindup: number;
    windupMarks: { tremor: number; ticks: number }[];
    /** 038 3回目: この遠征で倒した数と、振りが最速になる撃破数（0＝撃破では速まらない） */
    tripKills: number;
    hasteKills: number;
    packRate: number;
    /** 036 2回目: 0＝揺れ×packRate（v1）、1＝落盤×packRate */
    packMode: number;
    packSteps: number;
    packRun: boolean;
    /** 036新規: 直近の落盤で崩れた固めた坑道（tickと数。無ければnull） */
    packLost: { tick: number; n: number } | null;
    propWork: { x: number; progress: number; total: number } | null;
  };
  map: {
    width: number;
    laneCount: number;
    goalDistance: number;
    homeRadius: number;
    outpostRadius: number;
    outpostMinGap: number;
    /** 列優先の平坦配列（index = x * laneCount + y）。値は TILE の数値 */
    tiles: number[];
    /** 030新規: 開いている割れ目（閉じるtick・掘った時の価値） */
    rifts: { x: number; y: number; closesAt: number; value: number }[];
    /** 032新規: 立っている支柱（列xの前後propSpan列を全レーン支える）と、支える範囲 */
    props: { x: number; y: number }[];
    propSpan: number;
    /** 036新規: マスごとの踏み固め（tilesと同じ並び。packSteps以上で固めた坑道） */
    trod: number[];
  };
  enemies: Enemy[];
  /** 038: 直近10tickの空振りの位置 */
  whiffMarks: { x: number; y: number; tick: number }[];
  barricades: Barricade[];
  /** プレイヤーが設置した拠点防衛タレット一覧（016新規、破壊されたものは除去済み） */
  turrets: Turret[];
  /** 塔と塔を繋ぐ梁（024新規） */
  beams: Beam[];
  /** 塔の構造ルール（024新規、023-final バグ#2対応で自由長の閾値を常時公開する） */
  towerRules: {
    slenderLimit: number;
    maxHeight: number;
    raiseTicks: number;
    beamTicks: number;
    beamSpan: number;
    rangeStep: number;
    patrolHeightMult: number;
    /** v2新規: 梁の耐久、誘引の倍率（x方向に高さ×これ以内のレイダーを引き付ける）、
     * 追加襲撃の刻み（拠点ごとの塔の高さ合計÷これ）、援護射撃の基礎半径 */
    beamHp: number;
    attractPerHeight: number;
    lureRaidStep: number;
    coverRadiusBase: number;
    /** v3新規: 梁なしの塔の援護が届く上下のレーン数（見張り台）、孤塔の援護半径ボーナス、呼び寄せた敵の報酬倍率 */
    watchLanes: number;
    loneCoverRadiusBonus: number;
    luredRewardMult: number;
    /** 043: 梁で結べるレーンの差の上限（0＝無制限）、拠点ごとの梁の組の上限（0＝無制限）、外す作業のtick、塔が1段崩れる打撃数（0＝叩かない） */
    beamMaxDy: number;
    beamPairsPerBase: number;
    unbeamTicks: number;
    towerHits: number;
    unbeamGrace?: number;
    /** 045: 雨の上限・雨で折れた塔が残す自由長の差・日暮れの折れの強さ・道に降り出す tick・雨の道の1マスの tick */
    rainLimit?: number;
    rainDrop?: number;
    rainCheck?: number;
    rainRoadLead?: number;
    rainMoveTicks?: number;
    rainHomeFree?: number;
    rainDigTicks?: number;
    rainOreBonus?: number;
    rainOreTremor?: number;
    rainOreCap?: number;
  };
  /** 次の夜（夜中は今夜）に塔が呼び寄せる追加の襲撃者数（v2新規、拠点ごとの塔の高さ合計÷lureRaidStepの和） */
  lureRaidCount: number;
  /** プレイヤーが建てた前線拠点のx座標一覧（ホームのx=0は含まない、破壊された拠点は除去済み） */
  outposts: number[];
  /** ホーム+全前線拠点のHP状態（破壊された拠点は含まない） */
  bases: Base[];
  /** 041: 梁の柵 */
  beamWalls: BeamWall[];
  /** 043: 帯の条件（0＝041 全レーン・1＝固定・2＝見える）、今夜（昼は直前の夜）の帯、次の夜の帯（昼だけ。-1＝見えない）、帯のレーン */
  sideMode: number;
  side: number;
  nextSide: number;
  sideLanes: [number, number][];
  /** 045: 天気（0 雨なし・1 雨が見える・2 雨が見えない）、今夜の雨の帯（夜だけ）、いま降っている帯、次の夜の雨（見える条件の昼だけ）、帯ごとのレーン、道に降り出すまでの tick（昼、-1＝雨なし） */
  weather: number;
  rainZones: number[];
  rainFalling: number[];
  nextRain: number[];
  rainKnown: boolean;
  rainLanes: [number, number][];
  rainRoadIn: number;
  /** 045 3回目: 今日あと何個、濡れた鉱脈の上乗せが付くか（-1＝上限なし、0＝使い切った・上乗せなし） */
  rainWetLeft: number;
  /** 047: 樋の規則（mode 0＝樋なし＝045）。troughs は今日据えた樋（hit=null）と、昨夜当たった樋（hit=true、今日は濡れた鉱脈の元）。wets は濡れた鉱脈 */
  troughRules: { mode: number; max: number; cost: number; wetPer: number; minX: number; dry: number; wetBase: number; rainTremor: number; wetCash: number; dryTremor: number; dryLane: number; wetCalm: number; rest: number; restR: number };
  /** preview: 3回目 まだ雨を待つ樋の、今のまま明日濡れる壁（描画用の予告。翌朝に改めて選ぶ） */
  troughs: { x: number; y: number; hit: boolean | null; preview?: [number, number][] }[];
  wets: { x: number; y: number; value: number }[];
  /** 047: 今日据えた樋の数、今いるマスで樋を据えられるか（据えられなければ理由。null＝据えられる）、樋を据えられる時間か（今夜の雨が降り出すまで） */
  troughsToday: number;
  troughWhyNot: string | null;
  troughOpen: boolean;
  /** 049: 昼の予報（帯ごとの「雨なら降る確率」[北, 真ん中, 南]、合計2）。確か(weather 1)は 1/0、見えない(2)・夜は null。rainChance は夜に雨が降る確率 */
  rainOdds: [number, number, number] | null;
  rainChance: number;
  /** 049: 今夜の塔の樋（塔の id・拠点のx・帯・足す段・払った額）と規則 */
  towerTroughs: { id: number; baseX: number; zone: number; lift: number; cost: number }[];
  towerTroughRules: { lift: number; decay: number; splitCost: number; range?: number };
  /** 047: 昨夜雨が降った帯（今日は濡れた帯＝揺れがたまりやすい） */
  wetZones: number[];
  /** 拠点ごとの今夜の脅威予告（014新規）。昼フェーズ中のみ算出、夜フェーズ中は空配列（予告は解決済み） */
  baseForecasts: BaseForecast[];
  shop: ShopItemState[];
  metrics: Metrics;
  /** 3回目（v2中#1）: 最後に飛ばした救助の報告（揺れ版のみ。まだ救助されていなければnull） */
  rescueReport: RescueReport | null;
}

export interface ActionSpecEntry {
  type: Action['type'];
  params: Record<string, string>;
  description: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  {
    type: 'move',
    params: { dir: 'up|down|left|right' },
    description:
      '1マス移動。既に掘った道(FLOOR)なら即移動、未採掘タイルなら掘削を開始/継続する（複数tick要する場合あり、ドリル威力不足なら不発）',
  },
  { type: 'attack', params: {}, description: '射程内で最も近い敵1体を攻撃（単体、方向指定不要）' },
  {
    type: 'dash',
    params: { dir: 'up|down|left|right' },
    description: '指定方向へ最大dashRangeマス移動し、発動中は無敵。購入不要・常時使用可・クールダウンあり',
  },
  {
    type: 'buy',
    params: {
      item: 'offense|mobility|vitality|drill|fuel|brace|digspeed|lantern|hazardresist|capacity|teleport|basedefense|scanner|charge|appraisal',
    },
    description:
      '拠点（ホームor前線拠点）保護半径内滞在中のみ有効。所持金が足りれば該当カテゴリを強化。' +
      'basedefenseは全拠点の自動迎撃ダメージを恒久的に底上げする（015新規）。' +
      'scannerはフォグの先を見通せる距離を伸ばし（018新規）、chargeはLv1で共鳴掘削を解禁し以降チャージ上限を伸ばす（018新規）。' +
      'appraisalは建材ロットの品質（0.5〜1.5倍）が見える精度を上げる（020新規、Lv1=0.2刻み・Lv2=0.1刻み・Lv3=正確値）。' +
      '022新規: 同じLvが夜フェーズ・拠点圏外でのreturnRiskLevel（帰還危険度ヒント）の表示精度にも効く（Lv0はヒントなし、Lv3で正確）。' +
      '実際の危険自体は変わらず、知れる精度だけが変わる。' +
      '026新規: fuel（燃料タンク）は燃料版のみ、brace（支保、揺れのたまる速さ-10%/Lv）は揺れ版のみ売られる（もう一方はshopPricesがnull）',
  },
  {
    type: 'build',
    params: { target: 'barricade', dir: 'up|down|left|right', lotIndex: '(任意) 使用する建材ロットのindex(0〜3)。省略時は0' },
    description:
      '隣接する既に掘った道(dir)にバリケードを設置。空きマスのみ・所持金消費。敵の移動を塞ぎ、射線上にあれば遠距離攻撃の身代わりにもなる。' +
      '建材ロットを1つ消費するが、品質はHPに薄く(0.8〜1.2倍)しか効かない＝悪ロットの捨て先（v2）。他のバリケード/タレットに隣接して置くと連携し被ダメージが軽減される。隣接タレットの攻撃ダメージを強化する「盾」にもなる（020新規）',
  },
  {
    type: 'build',
    params: { target: 'outpost' },
    description: '現在地（既に掘った道）に前線拠点を建設。最寄り拠点からoutpostMinGap以上離れている必要あり',
  },
  {
    type: 'build',
    params: { target: 'turret', dir: 'up|down|left|right', lotIndex: '(任意) 使用する建材ロットのindex(0〜3)。省略時は0' },
    description:
      '隣接する既に掘った道(dir)に拠点防衛タレットを設置（016新規）。建材ロットを1つ消費し品質倍率がHP・攻撃ダメージ（品質^1.5）に掛かる。他のバリケード/タレットに隣接すると連携し被ダメージ軽減、隣接にバリケードがある「盾持ち」状態だと攻撃ダメージが1.5倍（020新規、v2で盾持ち条件に変更）。拠点（ホームor前線拠点）保護半径内のみ・' +
      '拠点ごとにmaxTurretsPerBase基まで・空きマスのみ・所持金消費。設置後は毎tick自動でレイダーを射程内から迎撃する。' +
      'バリケード同様に敵に阻まれ攻撃を受けて破壊されうる。022新規: 同じレーン上に品質・連携に応じたパトロール圏を投影し、' +
      'プレイヤーがその範囲内を歩くと受動燃料消費が軽減される（迎撃射程TURRET_RANGEとは別枠）',
  },
  {
    type: 'teleport',
    params: {},
    description: '解禁済みなら即座にホームへ帰還する（燃料版は燃料25、揺れ版は積荷の価値の1/4を失う）',
  },
  {
    type: 'raise',
    params: { dir: 'up|down|left|right' },
    description:
      '024新規: 隣接(dir)するタレットを1段積み増す（塔化）。開始時に費用（turrets[].raiseCost）を払い、RAISE_TICKS(towerRules.raiseTicks)の間' +
      '毎tick同じアクションを送り続けると高さ+1。高さで迎撃射程（rangeStepごとに+1）とパトロール圏（1段あたり+patrolHeightMult）が伸びる。' +
      '自由長（高さ−その塔に架かる最高の梁の高さ）がslenderLimitを超えると、超過分に比例して毎tick崩落しうる（夜と被弾時は特に危険）。' +
      '崩落すると「最高の梁＋slenderLimit」より上が折れ、隣接していると落下物でダメージを受ける。' +
      'v2: 夜、高さ1以上の塔はパトロール圏（回廊含む）にいるプレイヤーの近く（towerRules.coverRadiusBase＋高さ由来の射程延長）の敵を優先して援護射撃する。' +
      '一方で高い塔は敵を呼ぶ: 拠点ごとの塔の高さ合計÷towerRules.lureRaidStepだけ夜の襲撃が増え（lureRaidCountで予告）、' +
      '塔からx方向に高さ×attractPerHeight以内のレイダーは拠点ではなく最も高い塔を狙う。' +
      'v3: 梁の無い塔は上下towerRules.watchLanesレーンまで援護する（見張り台）。拠点に塔が1本だけなら援護半径+loneCoverRadiusBonus（孤塔）。' +
      '誘引で増えた敵（enemies[].lured）の報酬はluredRewardMult倍',
  },
  {
    type: 'beam',
    params: { dir: 'up|down|left|right' },
    description:
      '024新規: 隣接(dir)するタレットから、towerRules.beamSpan以内（チェビシェフ距離）の別のタレットへ梁を架ける。梁の高さは2塔の低い方の高さで、' +
      'その2塔の間の既存の梁より高い必要がある（何段でも架けられる）。開始時に費用を払い、beamTicksの間毎tick送り続けると完成。' +
      '梁は両塔の自由長をその高さでリセットし（天井を越えられる）、梁で繋がった塔のパトロール圏は繋がった塔のレーン全体を覆う回廊になり燃料消費がさらに軽くなる。' +
      'どちらかの塔が壊れると梁は落ち、残った塔は自由長が伸びて連鎖崩落しうる。' +
      'v2: 梁は耐久(beams[].hp、towerRules.beamHp)を持ち、塔に引き付けられたレイダーは射程内から塔本体ではなく最も高い梁を狙う。梁が落ちると同じく連鎖崩落しうる',
  },
  {
    type: 'prop',
    params: {},
    description:
      '032新規: 今いるマス（拠点圏の外）に支柱を建てる。player.propWork.totalの間毎tick送り続けると完成し、完成時にplayer.propCostを払う（1列に1本）。' +
      '支柱の前後map.propSpan列（全レーン）は支えられ、揺れのたまる速さ×propRateMult（帰着線も同じだけ低く平らになる）。支えの下の落盤は一番近い支柱を折ることがある',
  },
  {
    type: 'trough',
    params: { dir: 'Dir（省略可。049 の塔の樋で、樋を据える塔の向き）' },
    description:
      '049（troughRules.mode 2、既定）: 拠点の塔の隣で、その塔の足元に樋を据える（dir 省略時は上下右左の順で隣の塔）。¥troughRules.cost（同じ拠点のもう1つの帯に今日の樋があれば towerTroughRules.splitCost）、' +
      '今夜その塔の帯に雨が降れば塔の雨の上限が rainLimit＋lift（同じ拠点・同じ帯の k 本目は floor(lift − k×decay)）。据えられない理由は turrets[].troughNext.why と troughWhyNot。夜明けに片付く。' +
      '047（mode 1、?preset=047）: 今いるマス（拠点圏の外・列troughRules.minX以上の掘った床、まわり2マス以内に掘れる壁）に樋を据える。¥troughRules.cost、1日troughRules.max個、昼の今夜の雨が道に降り出すまで（troughOpen）。' +
      '据えられない時は何も起きない（理由は troughWhyNot）。今夜その帯に雨が降れば翌朝まわりの壁troughRules.wetPer個が濡れた鉱脈（TILE.WET、1tickで掘れて積荷に1つ、売値は wets[].value）になり、その日の日暮れに乾く',
  },
  {
    type: 'wait',
    params: {},
    description:
      '何もせず1ティック経過（燃料版は燃料が減る。揺れ版は拠点の外で揺れがたまるが、梁で編んだ回廊（corridor=woven）・塔のレーンの中なら揺れが下がる＝休む）。' +
      '032: 休んで揺れが下がると「帰還の宣言」になり、その遠征ではもう掘れない（player.returnOnly。拠点に戻るか救助で解ける）',
  },
];
