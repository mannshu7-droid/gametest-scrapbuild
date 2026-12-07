/**
 * ヘッドレスシミュレーション: 2種類のボットが自動プレイし、バランス指標をJSONで出力する。
 * 実行: npm run simulate [-- --seeds 1,2,3 --maxTicks 20000]
 *
 * 038新規（tellvent）: 037-tellstepの重兵の大振りの予兆＋揺れは振りを速める。ボットは予兆を読んで1歩出る（`--noRead` で読まない、`--readLag N` で反応の遅さ）。
 *   `--tune windupScale=0` で036 v0.3.0と同じ規則（全フィールド一致、追加の指標を除く）
 *
 * 012(戦闘×採掘×建築の統合)の検証手法を、昼夜サイクル/波状の拠点防衛圧力を追加した013へ拡張した版。
 * - cautious: ホームに近い範囲に留まりがちで、戦闘は自衛（隣接のみ応戦）に徹し、耐久・危険耐性を
 *   優先投資する。「無理に前進・交戦しなくても詰まないか」の最低ライン検出用
 * - pusher: 常に進行距離(x)の更新と敵撃破を優先し、ドリル威力・攻撃力を優先購入してさらに先を
 *   目指す。「掘り進めるほど敵が増える」というコアファン仮説が積極プレイでどう機能するかを見る
 * - 両戦略とも、夜フェーズは共通のロジックで「脅かされている拠点があれば最優先、なければ最寄りの
 *   拠点へ予防的に帰還する」動きをする（013固有の追加。どの拠点を見捨てるかの判断が発生するかを見る）
 * - 015新規: 拠点防衛への恒久投資(basedefense)を両戦略の購入優先度リストへ追加。014-finalが
 *   発見したバグ#4（極端な長時間プレイでhomeDestroyedが再発しうる境界事象）が、投資システムの
 *   追加によって想定セッション時間の3倍（maxTicks=60000）でも解消されているかを検証する
 * - 016新規: 拠点防衛タレット(turret、プレイヤーが拠点圏内に実際に配置する新規建築)を両戦略に
 *   追加。basedefense（恒久ステータス投資・全拠点一括）と競合する「配置による防衛投資」が、
 *   資金配分の悩ましさ（真っ先に建てられすぎないか・死蔵しないか）と、拠点防衛力の底上げ
 *   （homeDestroyed・baseDamageTakenの改善）の両方に効いているかを検証する
 * - 018新規: 017-mining-forkshaftの「非対称の情報公開（探査ドリルscanner投資で未到達バンドの
 *   実体が見えるようになる。危険度のみLv0でも1バンド先まで常に見える）」「共鳴チャージ（chargeを
 *   満タンにして次の採掘で同x座標の他レーンを巻き込み採掘）」をmining側に統合した。
 *   cautious/pusher/p01/p02の優先度リストにもscanner/chargeを組み込んだ上で、コアファン仮説
 *   「情報公開への投資（探査・チャージ）が経済成長の差として効くか」を専用に検証するため、
 *   scanner/chargeを一切買わずフォグの外へ機械的に突っ込み続ける'blind'と、
 *   他の何よりも先にscanner/chargeへ投資してから前進する'planner'の2戦略を新設した
 * - 020新規: 019-building-hallmarkの建築パターン（非対称の建材品質公開＝鑑定投資、隣接連携共鳴）を
 *   バリケード・タレットへ統合した。コアファン仮説「勘で建てるか鑑定で見極めるか」「隣接配置で
 *   連携させると単体設置より強い」を検証するため、タレットの配置様式と鑑定利用の有無だけを
 *   変えた3戦略を新設した（他の挙動はpusherと同一）:
 *   scatter=タレットをレーン分散（隣接させない＝連携なし）・鑑定なし、
 *   linker=タレットを隣接クラスタで配置（連携あり）・鑑定なし、
 *   smith=linker＋鑑定投資＋ロット選別（高品質ロットをタレットへ、低品質ロットをバリケードへ）
 * - 020 v2新規: タレットの攻撃ダメージ強化を「隣接バリケードのある盾持ち状態」へ変更したため、クラスタ配置
 *   戦略（linker/smith/wall/mason）は盾（バリケード）の建て足しを維持行動として行う。'ranger'は
 *   cautious同様の分散配置＋盾の建て足しで、クラスタ配置が支配的最適解かを公平に比較するための戦略
 * - 022新規: 020-finalの発見（防衛系の死亡94%は夜のフィールド、拠点内は7.5%）に対応するため、
 *   タレットのパトロール圏（帰路支援）・鑑定投資による帰還危険度precisionを追加した。検証のため2戦略を新設:
 *   patroller=mason（appraisal＋クラスタ配置）と同じ投資だが、夜の帰還時に`recommendedReturnLane`
 *   （パトロール圏がカバーするレーン）へ意図的に寄る。mason（同じ投資だがレーンには寄らない）との比較で
 *   「パトロール圏へ意図的に寄る」ことの効果だけを分離して検証する。
 *   bare=pusherと同じ攻勢だが、タレットを一切設置しない（パトロール圏投資ゼロの対照群）。他の全戦略
 *   （タレットを多少は建てる）との比較で「タレット投資の有無」が`deathPhase`内訳（特にnight-field比率）に
 *   効くかを検証する
 * - 024新規: 023-building-rootweaveの「梁で編む塔」を統合し、タレットに高さ（raise）と梁（beam）を追加した。
 *   検証用にwallと同一行動で塔の方針だけが違う5戦略（spire/spireRisky/spireAll/weave/weaveLate、TowerPlanの注釈参照）を新設。
 *   デフォルトの戦略一覧は wall/spire/weave（基準線・単一塔・編んだ塔）
 * - 026新規: 昼の遠征の制約を燃料から揺れ（025-tremorvein）へ置き換えた。`--resource fuel`で024と同じ燃料版（対照群、
 *   024の出力と完全一致）を走らせる。`--returnAt N`で帰還判断を固定閾値にする（揺れ版: 帰着線≥N、燃料版: 燃料≤帰還推定燃料+N）。
 *   出力の`quake`行が揺れ版の主指標（救助・落盤・揺れボーナス・回廊で下がったtick・夕暮れtick）。
 *   ブラウザ実プレイ用に`npx esbuild headless/simulate.ts --bundle --format=iife --global-name=__BOTLIB__`でBotをバンドルできる
 * - 028新規: 救助で失う物を「抱えた積荷＋揺れ」だけにし（027の形）、揺れを凸の被ダメージ・防具・踏ん張り（1日1回）・
 *   多芸の代償と結びつけた。`--preset 026`で026 v0.3.0と同じ規則（対照群、026の出力と完全一致）。
 *   `--brief`で戦略ごとの要約表、`--pairs`で対比較（行が列に勝ったシード数）、`--sweepAll`で帰還の固定閾値の掃引、
 *   `--bestPairs`で前半シードで選んだ最良閾値どうしの後半シードでの対比較、`--greedy N`で欲張り観察
 *   （tick3000以降の昼、揺れがNに届いた瞬間から帰らせない）
 * - 030新規（ventward）: 029-riftseamの割れ目（塔の見張りの下で、帰着線が注意線を越えた間だけ開き、掘ると揺れが抜ける）を移植。
 *   `--preset 028`で028 v0.3.0と同じ規則（割れ目なし、028の出力と完全一致）。ボットは開いている割れ目に閉じる前に着けるなら、
 *   帰着線が自分の帰還線＋`--riftSlack`（既定10）を越えるまで取りに行く。`--ignoreRifts`で割れ目を見ない。
 *   各ランのJSON行と要約表に割れ目の開/掘・取り分（riftValueBanked/moneyEarned）・開く状態の秒数を足した
 * - 032新規（propvent）: 031-propwayの支柱と「休み＝帰還の宣言」を移植。`--preset 030`で030 v0.3.0と同じ規則・同じボット（030の出力と完全一致）。
 *   戦略名に`+P`を付けると支柱を建てる、`-P`で建てない（既定: bare以外は建てる。`--props none|all`で全戦略を上書き）。
 *   支柱を建てる型は、遠征中（帰還条件の前）に拠点からPROP_FROM列以上離れた支えのない列に来たら、その場に支柱を建てる。
 *   拠点の買い物では次の支柱PROP_RESERVE本分の所持金を残す。帰還の宣言の後（returnOnly）はまっすぐ帰る。
 *   要約表に支柱（建てた/折れた）・建築費・帰着線が注意線を下から越えた回数（1ラン・1往復あたり）・宣言の回数を足した
 * - 032 2回目: 戦略名に`+R`で休む型（帰還条件で踊り場にいれば揺れ0まで休んでから帰る）。要約表に遠征を終えた理由（ret＝帰還線/HP/積荷/宣言）・
 *   休んだ秒・支柱の下の手当て（`propHeal>0`の時だけ）を足した
 * - 032 3回目: 無傷の帰還（HP40%以上で積荷を入れるとscore+1.5）。各ランのJSON行に`soundBanks/soundBonusValue`、要約表に`sound`（回数/上乗せ）
 * - 034新規: 余熱（拠点に入った時の揺れ×HPの余力を次の昼の遠征の揺れの初期値へ）・揺れの盾・癒しは盾へ。無傷の帰還は既定0。
 *   `--preset 032`で032 v0.3.0と同じ規則。ボットの帰還線は「この遠征で上げた分」（帰着線−始まりの揺れ×LINE_REL）で測る（033と同じ）。
 *   `--lineRel 0`で絶対値の帰着線。`--hp p02=0.6`で戦略ごとの帰るHPを上書き。`--grid`で5条件×戦略の一括実行（JSON行）
 */
import { Game, TUNE, PRESET_045, PRESET_047V2, PRESET_047, PRESET_049V1, PRESET_049V2, PRESET_043, PRESET_026, PRESET_028, PRESET_030, PRESET_032, PRESET_034, PRESET_V1, PRESET_038, PRESET_039, PRESET_041, type Resource, FIELD_WIDTH, LANE_COUNT, LENGTH, BAND_SIZE, bandAt, requiredDrillPower } from '../src/core/game';
import { TILE, type Action, type DeathPhase, type Dir, type Enemy, type GameState, type ShopItemId, type TileId, type Turret } from '../src/core/types';

/** 032: 支柱を建て始める拠点からの距離（列）と、拠点の買い物で残す支柱の本数 */
const PROP_FROM = 20;
const PROP_RESERVE = 0;
/** 2回目: 支柱の下の手当てで戻すHP（最大HP比） */
const HEAL_TO = 0.8;
/** 039: 拠点を出る前に待つHP割合（--departHp、0なら038と同じく待たない）。2回目で既定0.7（`--preset 038` では0） */
let DEPART_HP = 0.7;
/** 039 3回目（v2重大#2の候補）: >0なら出発の線を max(DEPART_HP, 帰るHP＋DEPART_REL) ではなく 帰るHP＋DEPART_REL（上限1）にする（--departRel） */
let DEPART_REL = 0;
/**
 * 041 3回目（v2重大#1の候補(i)）: >0なら p02 は昼に拠点で「小さな柵」を張る＝その拠点の最初の2基を高さ P02_FENCE まで積み、2基を梁で編む
 * （梁なしの上限を超えない低い塔＋梁1本＝慎重な型が柵の得だけを取る）。0で v0.2.0 の p02（塔を積まない）。`--p02Fence N`。
 * 3と4と5を80シードで比べて既定4（`--preset` を付けた時は0＝旧版と一致）
 */
let P02_FENCE = 4;
/** 043: p02 の小さな柵を次の夜の帯へ架け替えるか（`--p02Shift 0` で 041 と同じ id 順の2基） */
let P02_SHIFT = true;
/** 043: `--noUnbeam` でボットは梁を外さない（shift・p02 は最初に架けた組をずっと使う）。架け替えの得の対照 */
let NO_UNBEAM = false;
/**
 * 043 3回目（v2重大#2の候補）: `--unbeamGate` で shift・p02 は「新しい組に梁を架けるお金がある（組の低い方の高さ≥1、所持金≥梁の費用×予算倍率）」時だけ外す。
 * 80シード×2組で架け替えの得は正 2/4→3/4（平均 −0.1%→+0.3%）だが shift の差は組で −70〜+132 とノイズ並み、全勝のいるセルが 2/4→4/4 に増え、
 * 「外したのに架けられずに来た夜」はどちらも 0.01〜0.08/ランで仮説の損が無かったので既定にしない（既定は v0.2.0 のすぐ外すボット）
 */
let UNBEAM_GATE = false;
/** 032: `--props auto|none|all`（auto＝bare以外は建てる。規則に支柱が無ければ建てない） */
let PROPS_DEFAULT: 'auto' | 'none' | 'all' = 'auto';
/** 032: 戦略名（`weave+P`・`bare-P`）を、元の戦略と支柱を建てるかに分ける */
function parseName(name: string): { base: Strategy; props: boolean; rest: boolean } {
  // 2回目: `+R`（休む型）を足せる。`weave+R`・`p02-P+R`
  const rest = /\+R$/.test(name);
  const n = name.replace(/\+R$/, '');
  const m = n.match(/^(.*)([+-])P$/);
  const base = (m ? m[1] : n) as Strategy;
  if (m) return { base, props: m[2] === '+', rest };
  if (PROPS_DEFAULT === 'none') return { base, props: false, rest };
  if (PROPS_DEFAULT === 'all') return { base, props: true, rest };
  return { base, props: TUNE.props > 0 && base !== 'bare', rest };
}
/** 2回目: 遠征を終えた理由の数（帰還線・HP・積荷満杯・宣言・夜の予告）。runOneが読む */
export type ReturnReason = 'line' | 'hp' | 'cargo' | 'commit' | 'night';

const DELTA: Record<Dir, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
const DIRS: Dir[] = ['left', 'right', 'up', 'down'];

function tileAt(s: GameState, x: number, y: number): number | null {
  if (x < 0 || x >= LENGTH || y < 0 || y >= LANE_COUNT) return null;
  return s.map.tiles[x * LANE_COUNT + y];
}

function chebyshev(x1: number, y1: number, x2: number, y2: number): number {
  return Math.max(Math.abs(x1 - x2), Math.abs(y1 - y2));
}

function nearestEnemy(s: GameState): { enemy: Enemy; dist: number } | null {
  let best: { enemy: Enemy; dist: number } | null = null;
  for (const e of s.enemies) {
    const d = chebyshev(e.x, e.y, s.player.x, s.player.y);
    if (!best || d < best.dist) best = { enemy: e, dist: d };
  }
  return best;
}

function stepToward(s: GameState, tx: number, ty: number): Dir {
  const dx = tx - s.player.x;
  const dy = ty - s.player.y;
  if (Math.abs(dx) >= Math.abs(dy) && dx !== 0) return dx > 0 ? 'right' : 'left';
  if (dy !== 0) return dy > 0 ? 'down' : 'up';
  return dx >= 0 ? 'right' : 'left';
}

/** 既に掘った道(FLOOR)だけを通って指定x座標へ最短で戻る次の一手（012のbfsToHomeをtargetX汎用化） */
function bfsToTargetX(s: GameState, targetX: number): Dir | null {
  const p = s.player;
  if (p.x === targetX) return null;
  const visited = new Uint8Array(LENGTH * LANE_COUNT);
  visited[p.x * LANE_COUNT + p.y] = 1;
  const queue: { x: number; y: number; root: Dir }[] = [];
  let head = 0;
  for (const d of DIRS) {
    const [dx, dy] = DELTA[d];
    const nx = p.x + dx;
    const ny = p.y + dy;
    const t = tileAt(s, nx, ny);
    if (t !== TILE.FLOOR) continue;
    if (nx === targetX) return d;
    visited[nx * LANE_COUNT + ny] = 1;
    queue.push({ x: nx, y: ny, root: d });
  }
  while (head < queue.length) {
    const cur = queue[head++];
    for (const d of DIRS) {
      const [dx, dy] = DELTA[d];
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (nx < 0 || nx >= LENGTH || ny < 0 || ny >= LANE_COUNT) continue;
      if (visited[nx * LANE_COUNT + ny]) continue;
      const t = tileAt(s, nx, ny);
      if (t !== TILE.FLOOR) continue;
      if (nx === targetX) return cur.root;
      visited[nx * LANE_COUNT + ny] = 1;
      queue.push({ x: nx, y: ny, root: cur.root });
    }
  }
  return null;
}

/** 現在夜フェーズで、プレイヤーがまだどの拠点圏内にもいないかどうか */
function inBaseRadius(s: GameState): boolean {
  for (const b of s.bases) {
    const r = b.isHome ? s.map.homeRadius : s.map.outpostRadius;
    if (Math.abs(s.player.x - b.x) <= r) return true;
  }
  return false;
}

/** プレイヤーが現在いる拠点とその保護半径（v3 FIX: 意図的なタレット配置レーン計算に使う） */
function currentBaseInfo(s: GameState): { x: number; radius: number } | null {
  for (const b of s.bases) {
    const r = b.isHome ? s.map.homeRadius : s.map.outpostRadius;
    if (Math.abs(s.player.x - b.x) <= r) return { x: b.x, radius: r };
  }
  return null;
}

/**
 * 夜フェーズの帰還先を決める: 既にレイダーに攻撃されている拠点があれば最優先（複数あれば近い方）、
 * なければ最寄りの拠点へ予防的に帰還する。013固有ロジック（どの拠点を見捨てるかの判断が生まれるか）
 */
function pickDefenseTarget(s: GameState): { x: number } {
  let best = s.bases[0];
  let bestScore = -Infinity;
  for (const b of s.bases) {
    const r = b.isHome ? s.map.homeRadius : s.map.outpostRadius;
    const threatened = s.enemies.some((e) => e.isRaider && Math.abs(e.x - b.x) <= r);
    const dist = Math.abs(s.player.x - b.x);
    const score = (threatened ? 100000 : 0) - dist;
    if (score > bestScore) {
      bestScore = score;
      best = b;
    }
  }
  return best;
}

const FORECAST_SEVERITY: Record<string, number> = { safe: 0, caution: 1, danger: 2 };
/**
 * 今夜の予告(baseForecasts)が最悪の拠点を返す（014新規）。同severityなら現在地から近い方を優先する。
 * 014のコアファン仮説「予告を見て、今夜の防衛に備えて動くか」をボットで検証するための判断材料
 */
function pickWorstForecastBase(s: GameState): { x: number; isHome: boolean; level: string } | null {
  let best: { x: number; isHome: boolean; level: string } | null = null;
  let bestScore = -Infinity;
  for (const f of s.baseForecasts) {
    const dist = Math.abs(s.player.x - f.x);
    const score = FORECAST_SEVERITY[f.level] * 100000 - dist;
    if (score > bestScore) {
      bestScore = score;
      best = f;
    }
  }
  return best;
}

/**
 * v2 FIX（v1バグ#2）: フォグ越しのUNSCANNEDタイルは実タイル種が分からないため、`requiredDrillPower`に
 * そのまま渡すとTIER未定義でtier0扱いになり実際より要求ドリル威力を低く見積もっていた。
 * 「未知＝最悪ケース（最も硬いORE_GOLD、tier3）を仮定する」判定に変更し、scanner投資で実タイルが
 * 見えている場合とそうでない場合の差（=情報投資の価値）を正しく反映する
 */
function canDig(s: GameState, x: number, y: number): boolean {
  const t = tileAt(s, x, y);
  if (t === null || t === TILE.FLOOR) return false;
  const band = Math.max(0, bandAt(x));
  const worstCase = t === TILE.UNSCANNED;
  const req = requiredDrillPower(worstCase ? TILE.ORE_GOLD : (t as TileId), band);
  return s.player.drillPower >= req;
}
function isHazard(t: number | null): boolean {
  return t === TILE.GAS || t === TILE.UNSTABLE;
}
function isOre(t: number | null): boolean {
  return t === TILE.ORE_COPPER || t === TILE.ORE_IRON || t === TILE.ORE_GOLD;
}
/**
 * v2新規: scannerで見えているバンドの中で最も鉱石密度が高いレーンを返す（見えていなければnull）。
 * v1のヘッドレスbotは探査で得た情報を一切使わず機械的に前進するだけだったため、'planner'が
 * scanner/charge投資を実際に活かして意図的にレーンを選べるようにする（v1レビューLearnings#4）
 */
function pickRichestRevealedLane(s: GameState, band: number): number | null {
  const startX = band * BAND_SIZE + 1;
  const endX = Math.min(FIELD_WIDTH, startX + BAND_SIZE - 1);
  const counts = new Array<number>(LANE_COUNT).fill(0);
  let revealedAny = false;
  for (let x = startX; x <= endX; x++) {
    for (let y = 0; y < LANE_COUNT; y++) {
      const t = tileAt(s, x, y);
      if (t === null || t === TILE.UNSCANNED) continue;
      revealedAny = true;
      if (isOre(t)) counts[y]++;
    }
  }
  if (!revealedAny) return null;
  let bestY = 0;
  let bestCount = -1;
  for (let y = 0; y < LANE_COUNT; y++) {
    if (counts[y] > bestCount) {
      bestCount = counts[y];
      bestY = y;
    }
  }
  return bestY;
}
/** dir方向が実際に前進可能か（既にFLOOR、またはドリル威力で掘削可能）。
 * v2 FIX: 敵を追う移動がこれを確認せず、ドリル威力不足で掘れない壁の前で敵と睨み合ったまま
 * 何もできずに停滞するケースを検証中に発見（band境界ではband2以降、drillLv0だと全タイル種が
 * 掘削不可になる）。移動先が前進できない時は「敵を追う」を諦め採掘ロジックへフォールバックする */
function canAdvance(s: GameState, dir: Dir): boolean {
  const [dx, dy] = DELTA[dir];
  const nx = s.player.x + dx;
  const ny = s.player.y + dy;
  const t = tileAt(s, nx, ny);
  if (t === TILE.FLOOR) return true;
  return canDig(s, nx, ny);
}

// p01/p02は擬似実プレイ（personas/p01-yabou.md, p02-aki.md）用のペルソナ再現戦略（014 v3 FIX）。
// v1/v2レビューではレビュー実施ごとに一時スクリプトへ手で再構築し、レビュー後に削除していたが、
// v2レビューのLearnings「一時検証スクリプトを削除する運用は再現性の観点でトレードオフがある」
// （v1のP01(seed301)とv2のP01(seed301)で夜フェーズ到達の有無が食い違った）を受け、恒久的な
// CLIオプションとしてこのファイルに統合し、以後のレビューは`--strategies p01,p02`で
// 同一パラメータのボットを毎回確実に再現できるようにした。デフォルトの戦略一覧
// （cautious/pusher）は10シード比較の既存ベースラインを崩さないよう変更していない
/**
 * 024新規: 塔（タレットの高さ）と梁の検証用5戦略。いずれも022の'wall'（クラスタ配置・鑑定なし・特殊行動なし、
 * 022-finalで「受動的な配置だけで効果の大部分が出る」と判明した基準線）と完全に同じ行動をとり、
 * 拠点滞在中（昼）の塔作業の方針だけが異なる。配置（何本の塔を高くするか）と編み方（いつ梁を架けるか）を分離して測る:
 * - spire: 拠点ごとに最初の1基だけを自由長の上限(SLENDER_LIMIT=4)まで積む（高い単一塔を素早く1本）
 * - spireRisky: 最初の1基を梁なしで8まで積む（細長さの天井を無視した場合の対照）
 * - spireAll: 全基を4まで積むが梁は架けない（weaveと同じ塔の本数・配置で、梁の効果だけを除いた対照）
 * - weave: 全基を4まで積み、隣の塔と梁で編んでから8→12と天井を越えていく（低めの塔を編んで回廊）
 * - weaveLate: weaveと同じだが、梁を架けるのは3夜を越えてから（それまではspireAllと同じ。梁の"いつ"の効果）
 * - shift（043新規）: weave と同じ積み方だが、梁を架ける組を「次の夜の帯（昼に見える）を塞ぐ組」に決め、別の組に梁があれば先に外す（架け替え）。
 *   帯が見えない時（sideMode 0）は weave と同じ
 * - weaveEarly（v2新規、v1バグ#4）: 全基を2段にそろえた時点で梁を架け、以降はweaveと同じ（2→梁→6→梁→10→梁→12）。
 *   梁を早く架ける（低い網を早く張る）ことの効果をweave/weaveLateと比較する
 */
type TowerPlan = 'spire' | 'spireRisky' | 'spireAll' | 'weave' | 'weaveLate' | 'weaveEarly' | 'shift' | 'rain' | 'trough' | 'teven';
export type Strategy = 'cautious' | 'pusher' | 'p01' | 'p02' | 'planner' | 'blind' | 'scatter' | 'linker' | 'smith' | 'wall' | 'mason' | 'ranger' | 'p01n' | 'patroller' | 'bare' | TowerPlan;
const ALL_STRATEGIES: Strategy[] = ['cautious', 'pusher', 'p01', 'p02', 'planner', 'blind', 'scatter', 'linker', 'smith', 'wall', 'mason', 'ranger', 'p01n', 'patroller', 'bare', 'spire', 'spireRisky', 'spireAll', 'weave', 'weaveLate', 'weaveEarly', 'shift', 'rain', 'trough', 'teven'];
const TOWER_PLANS: Strategy[] = ['spire', 'spireRisky', 'spireAll', 'weave', 'weaveLate', 'weaveEarly', 'shift', 'rain', 'trough', 'teven'];
function isTowerPlan(strategy: Strategy): strategy is TowerPlan {
  return TOWER_PLANS.includes(strategy);
}
/** 塔作業を始める資金の余力（作業費用の何倍の所持金があれば始めるか）。wallのタレット設置余力と同じ1.3 */
const TOWER_BUDGET_MULT = 1.3;
/** weaveEarlyが最初の梁を架ける高さ */
const WEAVE_EARLY_FIRST = 2;
/** weaveLateが梁を架け始める夜数 */
const WEAVE_LATE_NIGHTS = 3;
/** 塔戦略の行動パラメータはwallと同一にする（比較で塔の方針だけを変えるため） */
const WALL_LIKE = { hp: 0.3, engage: 2, outpost: 1.6, turret: 1.3 };
const DRIFT_CAP = 80;
// v3 FIX バグ#5: HP危険域判定が戦略に関わらず固定25%だった(擬似実プレイ用ペルソナ設定では
// P01=15%・P02=45%と差別化されているのに、10シード比較用のcautious/pusherは無差別だった)。
// 戦略名の意味どおりcautiousをpusherより早めに退避させる。値は10シード比較で検証済み:
// cautious 0.25→0.30はhomeDestroyed 8/10→7/10・avgBaseDamageTaken 459→425と改善したが、
// 0.35/0.40はいずれも10/10へ悪化する非単調な挙動を確認したため、この場しのぎの微調整に留める
// （深追いはせず、根本対策はLearningsへ持ち越す）。p01/p02はv1/v2レビュー記載の値
// （P01=交戦距離6・撤退HP閾値15%、P02=交戦距離2・撤退HP閾値45%）をそのまま踏襲する
// 018新規: planner/blindはどちらも攻勢志向（前進・撃破を優先）という点でpusher/p01と同傾向のため、
// HP撤退閾値・交戦域・前線拠点建設余力・タレット設置余力はいずれもpusherと同値を流用する。
// 両者の唯一の違いはショップ優先度（scanner/chargeを買うか否か）に絞り、情報公開投資の効果だけを
// 分離して比較できるようにする
/**
 * p01（野望型）の系列か。v2新規の'p01n'は「夜フェーズまで到達するP01」: p01は撤退HP15%の攻勢で20シード中19シードが
 * 夜フェーズ到達前（〜500tick）に前線で死亡し、建築パートの評価がほぼ空白になっていた（v1レビュー#4）。
 * p01nは交戦域6・鑑定/前進優先などP01の行動様式はそのまま、撤退HPだけ35%へ引き上げる（過去サイクルとの
 * 比較可能性を保つため既存のp01は変更しない）
 */
function isP01(strategy: Strategy): boolean {
  return strategy === 'p01' || strategy === 'p01n';
}
const TOWER_HP = { spire: WALL_LIKE.hp, spireRisky: WALL_LIKE.hp, spireAll: WALL_LIKE.hp, weave: WALL_LIKE.hp, weaveLate: WALL_LIKE.hp, weaveEarly: WALL_LIKE.hp, shift: WALL_LIKE.hp, rain: WALL_LIKE.hp, trough: WALL_LIKE.hp, teven: WALL_LIKE.hp };
const HP_RETREAT_THRESHOLD: Record<Strategy, number> = { cautious: 0.3, pusher: 0.25, p01: 0.15, p02: 0.45, planner: 0.25, blind: 0.25, scatter: 0.25, linker: 0.25, smith: 0.25, wall: 0.3, mason: 0.3, ranger: 0.3, p01n: 0.35, patroller: 0.3, bare: 0.25, ...TOWER_HP };
/** 交戦域（隣接超の敵をどこまで追って戦うか）。cautious/pusherは従来のswitch式を維持し、p01/p02はレビュー記載値を使う */
const ENGAGE_RANGE: Record<Strategy, number> = { cautious: 2, pusher: 5, p01: 6, p02: 2, planner: 5, blind: 5, scatter: 5, linker: 5, smith: 5, wall: 2, mason: 2, ranger: 2, p01n: 6, patroller: 2, bare: 5, spire: 2, spireRisky: 2, spireAll: 2, weave: 2, weaveLate: 2, weaveEarly: 2 , shift: 2, rain: 2, trough: 2, teven: 2 };
/** 前線拠点の建設余力（購入コストの何倍の所持金があれば建てるか） */
const OUTPOST_BUDGET_MULT: Record<Strategy, number> = { cautious: 1.6, pusher: 1.2, p01: 1.2, p02: 1.6, planner: 1.2, blind: 1.2, scatter: 1.2, linker: 1.2, smith: 1.2, wall: 1.6, mason: 1.6, ranger: 1.6, p01n: 1.2, patroller: 1.6, bare: 1.2, spire: 1.6, spireRisky: 1.6, spireAll: 1.6, weave: 1.6, weaveLate: 1.6, weaveEarly: 1.6 , shift: 1.6, rain: 1.6, trough: 1.6, teven: 1.6 };
// 016新規: 拠点防衛タレットの設置余力。防衛志向のcautious/p02（あき型・慎重寄り）は低めの
// マージンで早めに投資し、攻勢志向のpusher/p01（野望型・効率重視）は高めのマージンで
// ドリル・攻撃力等の前進投資を優先してから余剰資金で投資する非対称な優先度を設定する
// 022新規: patrollerはmasonと同じ設置余力（クラスタ配置＋鑑定の投資先そのものは同一で、
// 帰還時のレーン追従の有無だけを比較する）。bareはタレットを一切建てないため値自体は使われない
const TURRET_BUDGET_MULT: Record<Strategy, number> = { cautious: 1.3, pusher: 1.8, p01: 1.8, p02: 1.3, planner: 1.8, blind: 1.8, scatter: 1.8, linker: 1.8, smith: 1.8, wall: 1.3, mason: 1.3, ranger: 1.3, p01n: 1.8, patroller: 1.3, bare: 1.8, spire: 1.3, spireRisky: 1.3, spireAll: 1.3, weave: 1.3, weaveLate: 1.3, weaveEarly: 1.3 , shift: 1.3, rain: 1.3, trough: 1.3, teven: 1.3 };

function clampLane(y: number): number {
  return Math.max(0, Math.min(LANE_COUNT - 1, y));
}
/** 現在地からタレットを設置できる空きFLOORタイルを4方向から探す（016新規）。
 * DIRS=[left,right,up,down]の順で探すため、左右（現在のレーンを維持）を優先する副作用がある。 */
function pickTurretDir(s: GameState): Dir | null {
  for (const dir of DIRS) {
    const [dx, dy] = DELTA[dir];
    const nx = dir === 'left' || dir === 'right' ? Math.max(0, Math.min(FIELD_WIDTH, s.player.x + dx)) : s.player.x;
    const ny = dir === 'up' || dir === 'down' ? clampLane(s.player.y + dy) : s.player.y;
    if (tileAt(s, nx, ny) !== TILE.FLOOR) continue;
    if (s.barricades.some((b) => b.x === nx && b.y === ny)) continue;
    if (s.turrets.some((t) => t.x === nx && t.y === ny)) continue;
    return dir;
  }
  return null;
}

/**
 * v3 FIX（v2レビュー観察事項#3への対応）: この拠点に既に設置済みのタレットのレーン(y)から
 * 最も離れたレーンを返す（farthest-point方式でレーンを分散させる）。TURRET_RANGE=1・LANE_COUNT=5
 * の下では、既存レーンが無ければ中央(y=2)、その後は{0,2,4}の順に選ばれ3基で全5レーンをカバーできる。
 * 「意図的に空間トレードオフを解決しようとする」防衛志向ボット(cautious/p02)専用に使う
 */
function pickDefensiveTurretLane(s: GameState, base: { x: number; radius: number }): number {
  const existing = s.turrets.filter((t) => Math.abs(t.x - base.x) <= base.radius).map((t) => t.y);
  if (existing.length === 0) return Math.floor(LANE_COUNT / 2);
  let bestY = 0;
  let bestMinDist = -1;
  for (let y = 0; y < LANE_COUNT; y++) {
    const minDist = Math.min(...existing.map((ey) => Math.abs(ey - y)));
    if (minDist > bestMinDist) {
      bestMinDist = minDist;
      bestY = y;
    }
  }
  return bestY;
}

/** 意図的なレーン配置を行う防衛志向ボットの戦略か（v3 FIX）。020新規: scatterも「隣接させず分散させる」意図的配置 */
function usesDeliberateTurretPlacement(strategy: Strategy): boolean {
  return strategy === 'cautious' || strategy === 'p02' || strategy === 'scatter' || strategy === 'ranger';
}
/** 020新規: タレットを既存obstacleと隣接する位置へクラスタ配置して連携を狙う戦略か。022新規: patrollerも同じ配置様式 */
function usesClusterTurretPlacement(strategy: Strategy): boolean {
  return strategy === 'linker' || strategy === 'smith' || strategy === 'wall' || strategy === 'mason' || strategy === 'patroller' || isTowerPlan(strategy);
}
/** 020新規: 鑑定(appraisal)に投資し、ロット品質を見て選別配置する戦略か。p01は仮説検証志向のため利用する。022新規: patrollerも投資する */
function usesAppraisal(strategy: Strategy): boolean {
  return strategy === 'smith' || isP01(strategy) || strategy === 'mason' || strategy === 'patroller';
}
/** 022新規: 夜の帰還時、パトロール圏がカバーするレーン（recommendedReturnLane）へ意図的に寄る戦略か。
 * masonと投資（appraisal＋クラスタ配置）は同一で、この行動の有無だけを比較する */
function usesPatrolRouting(strategy: Strategy): boolean {
  return strategy === 'patroller';
}
/** 022 v2新規（バグ#2対応）: returnRiskLevelが'danger'に見えたとき、レーン移動はせず
 * ダッシュで即座に距離を詰める戦略か。mason専用——patrollerと同じ投資（appraisal＋クラスタ配置）
 * だが「知ったら行動する」の中身をpatroller（レーン誘導）とは別の形（速度で稼ぐ）にすることで、
 * v1バグ#2（鑑定投資が"見えるだけ"でwallより死亡数が悪化する）を、patrollerと同一化させずに解消する */
function usesReturnRiskCaution(strategy: Strategy): boolean {
  return strategy === 'mason';
}
/** 022新規: タレットを一切設置しない戦略か（パトロール圏投資ゼロの対照群） */
function neverBuildsTurrets(strategy: Strategy): boolean {
  return strategy === 'bare';
}

/** v2新規: 盾（隣接バリケード）の建て足しを維持行動として行う戦略か。'ranger'は「分散配置＋盾」で、
 * クラスタ配置（壁を共有できる）との比較用（v1バグ#3: クラスタが支配的最適解か）に用いる */
function usesShieldMaintenance(strategy: Strategy): boolean {
  return usesClusterTurretPlacement(strategy) || strategy === 'ranger';
}

function occupied(s: GameState, x: number, y: number): boolean {
  return s.barricades.some((b) => b.x === x && b.y === y) || s.turrets.some((t) => t.x === x && t.y === y);
}

/**
 * 020新規: この拠点で次にタレットを建てる目標タイルを決める（クラスタ配置）。
 * 既存タレットが無ければ中央レーン、あれば既存タレットに隣接する空きFLOORタイルのうち
 * 「新たに射程(TURRET_RANGE=1)で覆えるレーン数」が最大のもの（同点は既存タレットに近いx）を選ぶ。
 * 隣接（チェビシェフ距離1）＝連携が成立し、かつレーンカバーも広がる位置を意図的に探す
 */
function pickClusterTurretTile(s: GameState, base: { x: number; radius: number }): { x: number; y: number } | null {
  const existing = s.turrets.filter((t) => Math.abs(t.x - base.x) <= base.radius);
  if (existing.length === 0) {
    const y = Math.floor(LANE_COUNT / 2);
    const x = Math.max(base.x - 0, 1);
    return tileAt(s, x, y) === TILE.FLOOR && !occupied(s, x, y) ? { x, y } : null;
  }
  const covered = new Set<number>();
  for (const t of existing) for (let y = Math.max(0, t.y - 1); y <= Math.min(LANE_COUNT - 1, t.y + 1); y++) covered.add(y);
  let best: { x: number; y: number } | null = null;
  let bestScore = -Infinity;
  for (const t of existing) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (dx === 0 && dy === 0) continue;
        const x = t.x + dx;
        const y = t.y + dy;
        if (y < 0 || y >= LANE_COUNT || x < 0 || x >= LENGTH) continue;
        if (Math.abs(x - base.x) > base.radius) continue;
        if (tileAt(s, x, y) !== TILE.FLOOR || occupied(s, x, y)) continue;
        let gain = 0;
        for (let yy = Math.max(0, y - 1); yy <= Math.min(LANE_COUNT - 1, y + 1); yy++) if (!covered.has(yy)) gain++;
        const score = gain * 10 - Math.abs(dx);
        if (score > bestScore) {
          bestScore = score;
          best = { x, y };
        }
      }
    }
  }
  return best;
}

/**
 * v2新規: 盾持ち（隣接にバリケード）でないタレットを1基選び、その隣接の空きFLOORタイルのうち
 * 他の盾なしタレットにも同時に隣接できる（1枚の壁で複数の盾になる）ものを優先して返す。
 * クラスタ配置戦略（linker/smith/wall/mason）は、夜に壊れたバリケードを昼に建て直す維持行動を取る
 */
function pickShieldTile(s: GameState, base: { x: number; radius: number }): { x: number; y: number } | null {
  const bare = s.turrets.filter((t) => Math.abs(t.x - base.x) <= base.radius && !t.shielded);
  if (bare.length === 0) return null;
  let best: { x: number; y: number } | null = null;
  let bestScore = -Infinity;
  for (const t of bare) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (dx === 0 && dy === 0) continue;
        const x = t.x + dx;
        const y = t.y + dy;
        if (y < 0 || y >= LANE_COUNT || x < 0 || x >= LENGTH) continue;
        if (Math.abs(x - base.x) > base.radius) continue;
        if (tileAt(s, x, y) !== TILE.FLOOR || occupied(s, x, y)) continue;
        const covers = bare.filter((o) => chebyshev(o.x, o.y, x, y) <= 1).length;
        if (covers > bestScore) {
          bestScore = covers;
          best = { x, y };
        }
      }
    }
  }
  return best;
}

/** 目標タイルに4近傍で隣接して立てる位置から、目標へ向けるdirを返す（既にその位置なら建設方向、そうでなければ移動方向） */
function actionToBuildAt(s: GameState, target: { x: number; y: number }, build: (dir: Dir) => Action): Action | null {
  const p = s.player;
  for (const dir of DIRS) {
    const [dx, dy] = DELTA[dir];
    if (p.x + dx === target.x && p.y + dy === target.y) return build(dir);
  }
  // 立ち位置の候補（目標の4近傍のうちFLOORのもの）へ最短で移動する
  let bestStand: { x: number; y: number } | null = null;
  let bestDist = Infinity;
  for (const dir of DIRS) {
    const [dx, dy] = DELTA[dir];
    const sx = target.x - dx;
    const sy = target.y - dy;
    if (tileAt(s, sx, sy) !== TILE.FLOOR) continue;
    const d = Math.abs(sx - p.x) + Math.abs(sy - p.y);
    if (d < bestDist) {
      bestDist = d;
      bestStand = { x: sx, y: sy };
    }
  }
  if (!bestStand) return null;
  const moveDir = stepToward(s, bestStand.x, bestStand.y);
  if (canAdvance(s, moveDir)) return { type: 'move', dir: moveDir };
  return null;
}

/**
 * 020新規: 建材ロットの選別。鑑定Lv0（品質不明）では常にindex0（undefinedを返し、lotIndex省略）。
 * 鑑定Lv1以上では、タレットには見えている中で最高品質のロット、バリケードには最低品質のロットを
 * 明示指定して使う（良いロットは高価値のタレットへ温存し、悪いロットは品質が薄くしか効かない
 * バリケードで消化する。v2でバリケード側の効きを0.8〜1.2倍へ抑えたため悪ロット消化の損失は小さい）
 */
function pickLot(s: GameState, forTurret: boolean): number | undefined {
  if (s.player.appraisalLv < 1) return undefined;
  const lots = s.player.buildLots;
  let bestIdx = 0;
  for (let i = 1; i < lots.length; i++) {
    const cur = lots[i] as number;
    const best = lots[bestIdx] as number;
    if (forTurret ? cur > best : cur < best) bestIdx = i;
  }
  return bestIdx;
}
function barricadeAction(s: GameState, strategy: Strategy, dir: Dir): Action {
  const lotIndex = usesAppraisal(strategy) ? pickLot(s, false) : undefined;
  return lotIndex === undefined ? { type: 'build', target: 'barricade', dir } : { type: 'build', target: 'barricade', dir, lotIndex };
}
function turretAction(s: GameState, strategy: Strategy, dir: Dir): Action {
  const lotIndex = usesAppraisal(strategy) ? pickLot(s, true) : undefined;
  return lotIndex === undefined ? { type: 'build', target: 'turret', dir } : { type: 'build', target: 'turret', dir, lotIndex };
}

function mineDirs(s: GameState, strategy: Strategy): Dir[] {
  if (strategy === 'pusher' || isP01(strategy) || strategy === 'planner' || strategy === 'blind' || strategy === 'scatter' || strategy === 'linker' || strategy === 'smith' || strategy === 'bare') {
    return ['right', 'up', 'down', 'left'];
  }
  return s.player.x < DRIFT_CAP ? ['right', 'up', 'down', 'left'] : ['up', 'down', 'left'];
}

// 015新規: 'basedefense'（拠点防衛投資、全拠点の自動迎撃ダメージを恒久強化）を両優先度リストへ
// 組み込む。014-finalが発見したバグ#4（21夜以降、際限なく強くなるレイダーに固定値の自動迎撃が
// スケールせずhomeDestroyedが再発しうる）への対応として実装したため、「他の強化を差し置いてでも
// 最優先で買う」のではなく既存の10項目と同格の選択肢として競合させ、ボットが実際に資金配分で
// 悩む（＝P01のA1経済軸が機能する）かを検証する
// 018新規: scanner/charge（探査ドリル・共鳴チャージ）をpusher/cautiousの優先度リストへ組み込む。
// P01（仮説検証・数値開示を好むペルソナ、A5軸）に近いpusher系はdrillの直後という高優先度で、
// P02（慎重・世界の一貫性重視）に近いcautious系はhazardresistの後という中位優先度で投資する
const PUSHER_PRIORITY: ShopItemId[] = ['drill', 'scanner', 'charge', 'fuel', 'brace', 'offense', 'vitality', 'armor', 'basedefense', 'capacity', 'digspeed', 'mobility', 'hazardresist', 'lantern', 'teleport'];
const CAUTIOUS_PRIORITY: ShopItemId[] = ['vitality', 'armor', 'fuel', 'brace', 'hazardresist', 'scanner', 'basedefense', 'charge', 'capacity', 'offense', 'drill', 'digspeed', 'lantern', 'mobility', 'teleport'];
/** 018新規: 'planner'専用。他の何よりも先にscanner・chargeへ投資してから前進する
 * （「情報公開への投資が経済成長の差として効くか」の上限側サンプル） */
const PLANNER_PRIORITY: ShopItemId[] = ['scanner', 'charge', 'drill', 'fuel', 'brace', 'vitality', 'armor', 'offense', 'basedefense', 'capacity', 'digspeed', 'hazardresist', 'mobility', 'lantern', 'teleport'];
/** 018新規: 'blind'専用。scanner・chargeを一切買わずフォグの外へ機械的に突っ込み続ける
 * （「情報公開への投資が効くか」の下限側サンプル。中身はPUSHER_PRIORITYからscanner/chargeを除いたもの） */
const BLIND_PRIORITY: ShopItemId[] = ['drill', 'fuel', 'brace', 'offense', 'vitality', 'armor', 'basedefense', 'capacity', 'digspeed', 'mobility', 'hazardresist', 'lantern', 'teleport'];
/** 020新規: 'smith'/'p01'専用。PUSHER_PRIORITYにappraisal（鑑定）をscannerの直後に挿入したもの。
 * 鑑定は安価（Lv1=9）なため、drill/scannerの次に低コストで揃えてから他へ投資する */
const APPRAISER_PRIORITY: ShopItemId[] = ['drill', 'scanner', 'appraisal', 'charge', 'fuel', 'brace', 'offense', 'vitality', 'armor', 'basedefense', 'capacity', 'digspeed', 'mobility', 'hazardresist', 'lantern', 'teleport'];
/** 020新規: 'mason'専用。CAUTIOUS_PRIORITYにappraisalをscannerの直後に挿入したもの（wallとの差は鑑定の有無のみ） */
const CAUTIOUS_APPRAISER_PRIORITY: ShopItemId[] = ['vitality', 'armor', 'fuel', 'brace', 'hazardresist', 'scanner', 'appraisal', 'basedefense', 'charge', 'capacity', 'offense', 'drill', 'digspeed', 'lantern', 'mobility', 'teleport'];
/** p01（野望型・積み上げ効率マニア）: 効率投資を好みpusherと同傾向のためPUSHER_PRIORITYを流用（020ではAPPRAISER_PRIORITY） */
/** p02（あき型）: 慎重寄りでcautiousと同傾向のためCAUTIOUS_PRIORITYを流用 */
function shopPriorityFor(strategy: Strategy): ShopItemId[] {
  if (strategy === 'planner') return PLANNER_PRIORITY;
  if (strategy === 'blind') return BLIND_PRIORITY;
  if (strategy === 'smith' || isP01(strategy)) return APPRAISER_PRIORITY;
  if (strategy === 'mason' || strategy === 'patroller') return CAUTIOUS_APPRAISER_PRIORITY;
  if (strategy === 'scatter' || strategy === 'linker' || strategy === 'bare') return PUSHER_PRIORITY;
  if (strategy === 'wall' || strategy === 'ranger' || isTowerPlan(strategy)) return CAUTIOUS_PRIORITY;
  return strategy === 'pusher' ? PUSHER_PRIORITY : CAUTIOUS_PRIORITY;
}

/** 024新規: その拠点の塔（タレット）一覧（id順＝設置順） */
function turretsAtBaseOf(s: GameState, base: { x: number; radius: number }): Turret[] {
  return s.turrets.filter((t) => Math.abs(t.x - base.x) <= base.radius).sort((a, b) => a.id - b.id);
}
function pairBeamLevel(s: GameState, a: Turret, b: Turret): number {
  let m = 0;
  for (const bm of s.beams) {
    if ((bm.aId === a.id && bm.bId === b.id) || (bm.aId === b.id && bm.bId === a.id)) m = Math.max(m, bm.level);
  }
  return m;
}
/** 043: 塔 a・b を梁で結べるか（レーンの差の上限・拠点ごとの組の上限。core の beamPairAllowed と同じ） */
function pairKey(a: Turret, b: Turret): string {
  return `${Math.min(a.id, b.id)}-${Math.max(a.id, b.id)}`;
}
function beamedPairs(s: GameState, towers: Turret[]): Map<string, [Turret, Turret]> {
  const out = new Map<string, [Turret, Turret]>();
  for (const bm of s.beams) {
    const a = towers.find((t) => t.id === bm.aId);
    const b = towers.find((t) => t.id === bm.bId);
    if (a && b) out.set(pairKey(a, b), [a, b]);
  }
  return out;
}
function pairGeomOk(s: GameState, a: Turret, b: Turret): boolean {
  if (chebyshev(a.x, a.y, b.x, b.y) > s.towerRules.beamSpan) return false;
  const dy = s.towerRules.beamMaxDy ?? 0;
  return dy <= 0 || Math.abs(a.y - b.y) <= dy;
}
function pairAllowed(s: GameState, towers: Turret[], a: Turret, b: Turret): boolean {
  if (!pairGeomOk(s, a, b)) return false;
  const lim = s.towerRules.beamPairsPerBase ?? 0;
  if (lim <= 0) return true;
  const pairs = beamedPairs(s, towers);
  return pairs.has(pairKey(a, b)) || pairs.size < lim;
}
/** 043: 帯（side）を一番よく塞ぐ塔の組（柵＝回廊のレーン±1。塞ぐ帯のレーン数が多い組、同点は帯の真ん中に近い組） */
function sidePair(s: GameState, towers: Turret[], side: number): [Turret, Turret] | null {
  const [lo, hi] = s.sideLanes[side];
  const reach = 1;
  let best: [Turret, Turret] | null = null;
  let bestScore = -Infinity;
  for (let i = 0; i < towers.length; i++) {
    for (let j = i + 1; j < towers.length; j++) {
      const a = towers[i];
      const b = towers[j];
      if (!pairGeomOk(s, a, b)) continue;
      const l = Math.min(a.y, b.y) - reach;
      const h = Math.max(a.y, b.y) + reach;
      const cover = Math.max(0, Math.min(h, hi) - Math.max(l, lo) + 1);
      const score = cover * 10 - Math.abs((a.y + b.y) / 2 - (lo + hi) / 2);
      if (score > bestScore) {
        bestScore = score;
        best = [a, b];
      }
    }
  }
  return best;
}
/** 043: 次の夜（昼に見える）の帯。見えなければ直前の夜の帯、それも無ければ -1 */
function plannedSide(s: GameState): number {
  if (s.sideMode <= 0) return -1;
  return s.nextSide >= 0 ? s.nextSide : s.side;
}
/**
 * 043: 架け替え。target の組以外に梁が架かっていれば、その組の（target に含まれない方の）塔から梁を外す作業を返す
 */
function unbeamJob(s: GameState, towers: Turret[], target: [Turret, Turret], needH = 1): { kind: 'unbeam'; t: Turret } | null {
  const key = pairKey(target[0], target[1]);
  if (UNBEAM_GATE) {
    const level = Math.min(target[0].height, target[1].height);
    if (level < Math.max(1, needH) || s.player.money < (10 + 2 * level) * TOWER_BUDGET_MULT) return null;
  }
  for (const [k, [a, b]] of beamedPairs(s, towers)) {
    if (k === key) continue;
    const t = target.some((o) => o.id === a.id) ? b : a;
    return { kind: 'unbeam', t };
  }
  return null;
}
/** 045: rain が支えの組を選ぶ、次の夜の雨で崩れる段の下限（`--rainCover N`） */
let RAIN_COVER_MIN = 2;
/** 045: 次の夜の雨で崩れる段を一番多く救う組（その組に梁を架けた時の支え＝低い方の高さ） */
/**
 * 049: 今夜その帯に雨が降る見込み。降り出した後・確かな予報（weather 1）は 1/0、確率つき（3）は 雨の確率×帯の「雨なら%」、
 * 見えない（2）は 雨の確率×2/3（帯は3つのうち2つ）
 */
function rainProb(s: GameState, zone: number): number {
  if (s.weather <= 0) return 0;
  if ((s.rainFalling ?? []).length > 0) return s.rainFalling.includes(zone) ? 1 : 0;
  if (s.weather === 1) return (s.nextRain ?? []).includes(zone) ? 1 : 0;
  if (s.phase !== 'day') return 0;
  if (s.weather === 3 && s.rainOdds) return s.rainChance * s.rainOdds[zone];
  return s.rainChance * (2 / 3);
}
function rainCoverPair(s: GameState, towers: Turret[]): { pair: [Turret, Turret]; saved: number } | null {
  const zones = s.nextRain ?? [];
  const probMode = (s.troughRules?.mode ?? 0) === 2;
  if (!zones.length && !probMode) return null;
  const rainLim = s.towerRules.rainLimit ?? 3;
  const zoneOf = (y: number) => (y <= 1 ? 0 : y === 2 ? 1 : 2);
  // 049（troughMode 2）: 帯ごとの見込みで重みを付け、今夜の塔の樋の段を上限に足す。047 までは見える雨の帯だけ（重み1）
  const w = (t: Turret) => (probMode ? rainProb(s, zoneOf(t.y)) : zones.includes(zoneOf(t.y)) ? 1 : 0);
  const lossAt = (t: Turret, support: number) => (w(t) > 0 && t.height - support > Math.min(rainLim + (probMode ? (t.trough ?? 0) : 0), t.baseSlender ?? rainLim) ? (t.height - support) * w(t) : 0);
  let best: { pair: [Turret, Turret]; saved: number } | null = null;
  for (let i = 0; i < towers.length; i++) {
    for (let j = i + 1; j < towers.length; j++) {
      const a = towers[i];
      const b = towers[j];
      if (!pairGeomOk(s, a, b)) continue;
      const lv = Math.min(a.height, b.height);
      let saved = 0;
      for (const t of [a, b]) {
        const sup = t.supportLevel ?? t.topBeamLevel ?? 0;
        saved += lossAt(t, sup) - lossAt(t, Math.max(sup, lv));
      }
      if (saved > 0 && (!best || saved > best.saved)) best = { pair: [a, b], saved };
    }
  }
  return best;
}
/** 045: 雨の道を読む（予報を見て雨の無いレーンから出る・雨が降り出す前に帰る）。`--noRainRead` で読まない */
let RAIN_READ = true;
/**
 * 045 2回目: 雨の道の読み方（`--rainRead full|lane|wet`）。full＝v0.1.0（雨の無いレーンから出る＋降り出す前に帰る）、
 * lane＝帰らずにレーンだけ選ぶ（雨の無いレーンから出る）、wet＝雨の帯の鉱石が高い時に次の夜の雨のレーンから出て、帰らない
 */
let RAIN_MODE: 'full' | 'lane' | 'wet' = 'wet';
/** 045: 雨で帰るのは積荷が容量×これ以上の時だけ（`--rainRetCargo`、0＝積荷があれば帰る） */
let RAIN_RET_CARGO = 0;
/** 045: 帰りの見積もり（拠点までの距離×RAIN_RET_MULT＋RAIN_RET_PAD tick）が雨の降り出しまでの tick 以上なら帰る */
const RAIN_RET_MULT = 1.2;
const RAIN_RET_PAD = 30;
function rainZoneOf(y: number): number {
  return y <= 1 ? 0 : y === 2 ? 1 : 2;
}
/** 045: 今のレーンに雨が降る（降っている・予報がある）なら、降り出す前に帰る */
function rainReturnNow(s: GameState): boolean {
  if (!RAIN_READ || RAIN_MODE !== 'full' || s.weather <= 0 || s.phase !== 'day') return false;
  const p = s.player;
  if (p.cargoUnits <= 0 || p.cargoUnits < p.maxCapacity * RAIN_RET_CARGO) return false;
  const z = rainZoneOf(p.y);
  if ((s.rainFalling ?? []).includes(z)) return true;
  if (!(s.nextRain ?? []).includes(z)) return false;
  const d = Math.min(...s.bases.map((b) => Math.abs(b.x - p.x)));
  return s.rainRoadIn <= d * RAIN_RET_MULT + RAIN_RET_PAD;
}
/** 045: 拠点を出る時、次の夜の雨のレーンにいれば雨の無いレーンへ寄る（寄れる向き） */
function rainDepartDir(s: GameState): Dir | null {
  if (!RAIN_READ || s.weather <= 0 || s.phase !== 'day') return null;
  const wet = new Set([...(s.nextRain ?? []), ...(s.rainFalling ?? [])]);
  // wet: 雨のレーンを目指す（今いるレーンが雨なら動かない）
  const want = RAIN_MODE === 'wet';
  if (!wet.size || wet.has(rainZoneOf(s.player.y)) === want) return null;
  let best: Dir | null = null;
  let bestD = Infinity;
  for (let y = 0; y < LANE_COUNT; y++) {
    if (wet.has(rainZoneOf(y)) !== want) continue;
    const d = Math.abs(y - s.player.y);
    if (d < bestD) {
      bestD = d;
      best = y < s.player.y ? 'up' : 'down';
    }
  }
  return best && canAdvance(s, best) ? best : null;
}
// ---- 047: 樋を据える・濡れた鉱脈を取りに行く（bare を除く全戦略。`--noTrough` で据えない＝対照） ----
let TROUGH_BOT = true;
/** 047: 雨が見えない時の張り方（`--hiddenBet split|none`）。split＝今いるレーンにそのまま据える（当たるのは約半分）、none＝据えない */
let HIDDEN_BET: 'split' | 'none' = 'split';
/** 047: 濡れた鉱脈を掘った道だけを通って探す深さ（普通の型）。trough 型は日の初めにまっすぐ取りに行く */
let WET_SEARCH = 8;
/** 047 2回目: 樋の分のお金を残す数（`--troughReserve all|one|none`。all＝残りの樋の分＝v0.1.0、one＝1つ分、none＝残さない） */
let TROUGH_RESERVE: 'all' | 'one' | 'none' = 'all';
/** 047 2回目: trough 型が後ろの樋へ戻る時の1マスあたりの見積もり（¥）。`--wetDetour N`、0＝v0.1.0（いつでも戻る） */
let WET_DETOUR = 6;
/** 047 2回目: 据えた樋の明日濡れる壁を掘らずに残すか（`--troughProtect on|off`。on＝v0.1.0） */
let TROUGH_PROTECT = false;
/** 047 2回目: 拠点を出る時に今夜の雨の帯のレーンへ寄るか（`--troughDepart on|wet|off`。on＝v0.1.0、wet＝濡れた鉱脈を取りに行く時だけ） */
let TROUGH_DEPART: 'on' | 'wet' | 'off' = 'wet';
/** 047 2回目: 濡れた鉱脈が積荷の空きを要るか（wetCash なら要らない） */
function wetRoom(s: GameState): boolean {
  return (s.troughRules?.wetCash ?? 0) > 0 || s.player.cargoUnits < s.player.maxCapacity;
}
function troughOn(s: GameState): boolean {
  return TROUGH_BOT && (s.troughRules?.mode ?? 0) === 1 && s.weather > 0;
}
/** 047: 今いるレーンに樋を張るか（見える: 今夜の雨の帯なら。見えない: split なら張る） */
function troughBetHere(s: GameState): boolean {
  if (s.weather === 1) return (s.nextRain ?? []).includes(rainZoneOf(s.player.y));
  return HIDDEN_BET === 'split';
}
/** 047: 今日据えた樋の、明日濡れる壁（core の troughWalls と同じ順）。掘らずに残す */
const TROUGH_OFFSETS: [number, number][] = [[1, 0], [2, 0], [0, -1], [0, 1], [1, -1], [1, 1], [-1, 0], [0, -2], [0, 2], [-1, -1], [-1, 1], [-2, 0]];
let protCache: { tick: number; set: Set<number> } = { tick: -1, set: new Set() };
function troughProtected(s: GameState, x: number, y: number): boolean {
  if (!TROUGH_BOT || !TROUGH_PROTECT || !s.troughs || s.troughs.length === 0) return false;
  if (protCache.tick !== s.tick) {
    const set = new Set<number>();
    for (const t of s.troughs) {
      if (t.hit !== null) continue;
      let n = 0;
      for (const [dx, dy] of TROUGH_OFFSETS) {
        const nx = t.x + dx;
        const ny = t.y + dy;
        if (ny < 0 || ny >= LANE_COUNT || nx < 0 || nx > FIELD_WIDTH) continue;
        const tt = tileAt(s, nx, ny);
        if (tt === null || tt === TILE.FLOOR || tt === TILE.RIFT || tt === TILE.WET) continue;
        if (set.has(nx * LANE_COUNT + ny)) continue;
        set.add(nx * LANE_COUNT + ny);
        if (++n >= s.troughRules.wetPer) break;
      }
    }
    protCache = { tick: s.tick, set };
  }
  return protCache.set.has(x * LANE_COUNT + y);
}
/** 047: 隣の濡れた鉱脈へ、無ければ掘った道を depth マス以内で濡れた鉱脈の隣まで行く次の一手 */
function wetStep(s: GameState, depthMax: number): Dir | null {
  if (!s.wets || s.wets.length === 0) return null;
  const p = s.player;
  const adjWet = (x: number, y: number): Dir | null => {
    for (const dir of DIRS) {
      const [dx, dy] = DELTA[dir];
      if (tileAt(s, x + dx, y + dy) === TILE.WET) return dir;
    }
    return null;
  };
  const here = adjWet(p.x, p.y);
  if (here) return here;
  const visited = new Set<number>([p.x * LANE_COUNT + p.y]);
  let frontier: { x: number; y: number; root: Dir }[] = [];
  for (const d of DIRS) {
    const [dx, dy] = DELTA[d];
    const nx = p.x + dx;
    const ny = p.y + dy;
    if (tileAt(s, nx, ny) !== TILE.FLOOR) continue;
    visited.add(nx * LANE_COUNT + ny);
    frontier.push({ x: nx, y: ny, root: d });
  }
  for (let depth = 1; depth <= depthMax && frontier.length; depth++) {
    for (const c of frontier) if (adjWet(c.x, c.y)) return c.root;
    const next: typeof frontier = [];
    for (const c of frontier) {
      for (const d of DIRS) {
        const [dx, dy] = DELTA[d];
        const nx = c.x + dx;
        const ny = c.y + dy;
        const k = nx * LANE_COUNT + ny;
        if (visited.has(k) || tileAt(s, nx, ny) !== TILE.FLOOR) continue;
        visited.add(k);
        next.push({ x: nx, y: ny, root: c.root });
      }
    }
    frontier = next;
  }
  return null;
}
/** 047: 拠点を出る時に寄るレーン。濡れた鉱脈があればその一番多いレーン、無ければ（見える・樋が残る・据えられる時間）今夜の雨の帯 */
function troughDepartDir(s: GameState): Dir | null {
  if (!troughOn(s) || s.phase !== 'day' || TROUGH_DEPART === 'off') return null;
  const p = s.player;
  let want: number[] = [];
  if (s.wets.length > 0 && wetRoom(s)) {
    const cnt = new Array(LANE_COUNT).fill(0);
    for (const w of s.wets) cnt[w.y]++;
    // 樋のレーン（濡れた鉱脈は上下の壁に出るので、樋の床のレーンを通るのが一番取りやすい）
    const tc = new Array(LANE_COUNT).fill(0);
    for (const t of s.troughs) if (t.hit) tc[t.y] += s.wets.filter((w) => Math.abs(w.x - t.x) + Math.abs(w.y - t.y) <= 1).length;
    const best = Math.max(...tc);
    if (best > 0) want = tc.map((c, y) => (c === best ? y : -1)).filter((y) => y >= 0);
  } else if (TROUGH_DEPART === 'on' && s.weather === 1 && s.troughOpen && s.troughsToday < s.troughRules.max && (s.nextRain ?? []).length > 0) {
    for (let y = 0; y < LANE_COUNT; y++) if (s.nextRain.includes(rainZoneOf(y))) want.push(y);
  }
  if (!want.length || want.includes(p.y)) return null;
  let best: Dir | null = null;
  let bestD = Infinity;
  for (const y of want) {
    const d = Math.abs(y - p.y);
    if (d < bestD) {
      bestD = d;
      best = y < p.y ? 'up' : 'down';
    }
  }
  return best && canAdvance(s, best) ? best : null;
}
/**
 * 024新規: 塔戦略ごとの「この拠点で次に行う塔作業」。返り値はraise/beamの対象塔（無ければnull）。
 * 進行中の作業（積み増し途中・梁の架設途中）があれば費用は払い済みなので資金に関わらず続ける
 */
// ---- 049: 塔の樋を据える（troughMode 2。bare を除く全戦略。`--noTrough` で据えない＝対照） ----
/** 049: 張り方。ev＝期待値で数える（守れる段の積み直しの値段×見込み×SEG_VALUE ≥ 値段の樋を、得の大きい順に）、
 *  strong＝見込みの一番強い帯だけ（守れる段のある塔に全部）、even＝帯ごとに1つ（守れる段の一番多い塔に、見込みを見ない） */
type BetStyle = 'ev' | 'strong' | 'even';
let BET_STYLE: BetStyle | null = null;
/** 049: 守れる段1つの値打ち＝積み直しの値段×SEG_VALUE（積み直す昼の時間と、その夜の射程の分を上乗せ）。`--segValue` */
let SEG_VALUE = 1.5;
/** 049 v0.3.0: 当たった樋の射程1つの値打ち（ボットの見積もり、¥）。`--rangeValue` */
let RANGE_VALUE = 30;
function betStyleOf(strategy: Strategy): BetStyle {
  if (BET_STYLE) return BET_STYLE;
  return strategy === 'trough' ? 'strong' : strategy === 'teven' ? 'even' : 'ev';
}
/** 049: 塔 t が今夜雨に降られた時に、上限 lim で折れて失う段（rainDrop 99＝支えの高さまで崩れる） */
function rainLossAt(t: Turret, lim: number): number {
  const sup = t.supportLevel ?? t.topBeamLevel ?? 0;
  return t.height - sup > Math.min(lim, t.baseSlender ?? lim) ? t.height - sup : 0;
}
/** 049: 塔 t に段 lift の樋を据えると守れる段と、その積み直しの値段 */
function troughSaves(s: GameState, t: Turret, lift: number): { segs: number; value: number } {
  const rl = s.towerRules.rainLimit ?? 3;
  const l0 = rainLossAt(t, rl);
  const l1 = rainLossAt(t, rl + lift);
  let value = 0;
  for (let h = t.height - l0; h < t.height - l1; h++) value += 8 + 4 * h;
  return { segs: l0 - l1, value };
}
function towerTroughPick(s: GameState, strategy: Strategy, base: { x: number; radius: number }): Turret | null {
  if (!TROUGH_BOT || (s.troughRules?.mode ?? 0) !== 2 || s.weather <= 0 || !s.troughOpen || strategy === 'bare') return null;
  const zoneOf = (y: number) => (y <= 1 ? 0 : y === 2 ? 1 : 2);
  const towers = turretsAtBaseOf(s, base).filter((t) => t.height > 0 && t.troughNext && t.troughNext.why === null && t.troughNext.lift > 0);
  if (!towers.length) return null;
  const style = betStyleOf(strategy);
  const range = s.towerTroughRules?.range ?? 0;
  const cands = towers
    .map((t) => {
      const sv = troughSaves(s, t, t.troughNext!.lift);
      const pr = rainProb(s, zoneOf(t.y));
      // 049 v0.3.0: 当たれば射程 +range。1段の射程の値打ちは RANGE_VALUE（`--rangeValue`）。
      // 選別1回目: 守る段の無い塔にも据えると trough・teven が1ラン10〜25個据えて直接の得が消えたので、守る段のある塔だけ（射程は当たりの上乗せ）
      const rv = range > 0 ? range * RANGE_VALUE : 0;
      return { t, zone: zoneOf(t.y), segs: sv.segs, ev: pr * (sv.value * SEG_VALUE + rv) - t.troughNext!.cost, pr, gain: sv.segs };
    })
    .filter((c) => c.gain > 0);
  if (!cands.length) return null;
  if (style === 'ev') {
    const best = cands.sort((a, b) => b.ev - a.ev || a.t.id - b.t.id)[0];
    return best.ev >= 0 ? best.t : null;
  }
  if (style === 'strong') {
    let bz = 0;
    for (let z = 1; z < 3; z++) if (rainProb(s, z) > rainProb(s, bz) + 1e-9) bz = z;
    if (rainProb(s, bz) <= 0) return null;
    const c = cands.filter((q) => q.zone === bz).sort((a, b) => b.gain - a.gain || (range > 0 ? b.t.height - a.t.height : 0) || a.t.id - b.t.id)[0];
    return c ? c.t : null;
  }
  // even: その帯にまだ今日の樋が無い帯の、守れる段の一番多い塔
  const placed = new Set((s.towerTroughs ?? []).filter((q) => q.baseX === base.x).map((q) => q.zone));
  const c = cands.filter((q) => !placed.has(q.zone)).sort((a, b) => b.gain - a.gain || (range > 0 ? b.t.height - a.t.height : 0) || a.t.id - b.t.id)[0];
  return c ? c.t : null;
}
function nextTowerJob(s: GameState, plan: TowerPlan, base: { x: number; radius: number }): { kind: 'raise' | 'beam' | 'unbeam'; t: Turret; partnerId?: number } | null {
  const towers = turretsAtBaseOf(s, base);
  if (towers.length === 0) return null;
  const work = s.player.towerWork;
  if (work && work.progress < work.total) {
    const t = towers.find((o) => o.id === work.turretId);
    if (t) return { kind: work.kind, t };
  }
  const inProgress = towers.find((t) => t.raiseProgress > 0);
  if (inProgress) return { kind: 'raise', t: inProgress };
  // 043: shift は次の夜の帯を塞ぐ組を決め、別の組の梁を先に外す
  let target: [Turret, Turret] | null = null;
  if ((plan === 'shift' || plan === 'rain' || plan === 'trough' || plan === 'teven') && plannedSide(s) >= 0) {
    target = sidePair(s, towers, plannedSide(s));
    // 045: rain は次の夜の雨で崩れる段が RAIN_COVER_MIN 以上なら、壁の組より支えの組を選ぶ
    if (plan === 'rain' || plan === 'trough' || plan === 'teven') {
      const cover = rainCoverPair(s, towers);
      if (cover && cover.saved >= RAIN_COVER_MIN) target = cover.pair;
    }
    // 043: `--noUnbeam`（架け替えの得の対照）では、最初に梁を架けた組をずっと使う（外さない）
    const held = [...beamedPairs(s, towers).values()][0];
    if (NO_UNBEAM && held) target = held;
    if (target) {
      const un = unbeamJob(s, towers, target);
      if (un) return un;
    }
  }
  const money = s.player.money;
  const limit = s.towerRules.slenderLimit;
  const maxH = s.towerRules.maxHeight;
  // 041: 自由長の上限は塔の立つ区画の地盤で決まる（岩5・土4・湿地3）。ボットは塔ごとの上限を見る
  // 045: rain は次の夜の雨を入れた上限で積む（雨の帯の塔を雨の上限より高くしない）
  const lim = (t: Turret) => (plan === 'rain' || plan === 'trough' || plan === 'teven' ? (t.nextSlender ?? t.slenderLimit ?? limit) : (t.slenderLimit ?? limit));
  const raiseIf = (t: Turret, target: number) => (t.height < target && money >= (t.raiseCost ?? Infinity) * TOWER_BUDGET_MULT ? { kind: 'raise' as const, t } : null);
  if (plan === 'spire') return raiseIf(towers[0], lim(towers[0]));
  if (plan === 'spireRisky') return raiseIf(towers[0], lim(towers[0]) * 2);
  // 全基を「最高の梁＋自由長上限」まで均等に積む（低い塔から）
  const sorted = [...towers].sort((a, b) => a.height - b.height || a.id - b.id);
  for (const t of sorted) {
    const top = t.topBeamLevel ?? 0;
    const ceiling = plan === 'weaveEarly' && top === 0 ? WEAVE_EARLY_FIRST : Math.min(maxH, top + lim(t));
    // 043: 梁の組の上限があると、組に入れない塔は梁が架からないので上限で止める（積んでも折れるだけ）
    const job = raiseIf(t, plan === 'spireAll' ? lim(t) : ceiling);
    if (job) return job;
    if (t.height < (plan === 'spireAll' ? lim(t) : ceiling)) return null; // 資金待ち（他の塔を先に積まない）
  }
  if (plan === 'spireAll') return null;
  if (plan === 'weaveLate' && s.metrics.nightsSurvived < WEAVE_LATE_NIGHTS) return null;
  // 全基が天井に達した: 架けられる最も高い梁を探す
  let best: { t: Turret; level: number; partnerId: number } | null = null;
  for (const a of towers) {
    for (const b of towers) {
      if (b.id <= a.id) continue;
      if (!pairAllowed(s, towers, a, b)) continue;
      if (target && pairKey(a, b) !== pairKey(target[0], target[1])) continue;
      const level = Math.min(a.height, b.height);
      if (level < 1 || level <= pairBeamLevel(s, a, b)) continue;
      if (!best || level > best.level) best = { t: a, level, partnerId: b.id };
    }
  }
  if (!best) return null;
  const cost = 10 + 2 * best.level;
  // 043: 梁の組に上限がある時だけ相手を指定する（上限なし＝041 では指定しない＝041 と同じ相手の選び方）
  const partnerId = (s.towerRules.beamPairsPerBase ?? 0) > 0 ? best.partnerId : undefined;
  return money >= cost * TOWER_BUDGET_MULT ? { kind: 'beam', t: best.t, partnerId } : null;
}

/**
 * 041 3回目: p02 の「小さな柵」。その拠点の最初の2基（id順）を高さ h（地盤の上限まで）に積み、2基を梁で編む。
 * 梁は2基の低い方の高さで架ける（既にその高さ以上の梁があれば何もしない）。作業中のものは続ける
 */
function nextFenceJob(s: GameState, base: { x: number; radius: number }, h: number): { kind: 'raise' | 'beam' | 'unbeam'; t: Turret; partnerId?: number } | null {
  const towers = turretsAtBaseOf(s, base);
  if (towers.length < 2) return null;
  const work = s.player.towerWork;
  if (work && work.progress < work.total) {
    const t = towers.find((o) => o.id === work.turretId);
    if (t) return { kind: work.kind, t };
  }
  const inProgress = towers.find((t) => t.raiseProgress > 0);
  if (inProgress) return { kind: 'raise', t: inProgress };
  // 梁を架けられる最初の2基（id順で、梁の届く組）。043: P02_SHIFT なら次の夜の帯を塞ぐ組（別の組の梁は先に外す）
  let pair: [Turret, Turret] | null = null;
  if (P02_SHIFT && plannedSide(s) >= 0) {
    pair = sidePair(s, towers, plannedSide(s));
    const held = [...beamedPairs(s, towers).values()][0];
    if (NO_UNBEAM && held) pair = held;
    if (pair) {
      const limOf = (t: Turret) => t.slenderLimit ?? s.towerRules.slenderLimit;
      const un = unbeamJob(s, towers, pair, Math.min(h, limOf(pair[0]), limOf(pair[1])));
      if (un) return un;
    }
  }
  for (let i = 0; i < towers.length && !pair; i++) {
    for (let j = i + 1; j < towers.length; j++) {
      if (pairAllowed(s, towers, towers[i], towers[j])) {
        pair = [towers[i], towers[j]];
        break;
      }
    }
  }
  if (!pair) return null;
  const money = s.player.money;
  const lim = (t: Turret) => t.slenderLimit ?? s.towerRules.slenderLimit;
  for (const t of [...pair].sort((a, b) => a.height - b.height || a.id - b.id)) {
    const target = Math.min(h, lim(t));
    if (t.height < target) return money >= (t.raiseCost ?? Infinity) * TOWER_BUDGET_MULT ? { kind: 'raise', t } : null;
  }
  const level = Math.min(pair[0].height, pair[1].height);
  if (level < 1 || level <= pairBeamLevel(s, pair[0], pair[1])) return null;
  const partnerId = (s.towerRules.beamPairsPerBase ?? 0) > 0 ? pair[1].id : undefined;
  return money >= (10 + 2 * level) * TOWER_BUDGET_MULT ? { kind: 'beam', t: pair[0], partnerId } : null;
}

/** 026新規: 遠征の制約と固定の帰還閾値（CLIの--resource/--returnAtで設定。ブラウザのバンドルでは既定のまま） */
let RESOURCE: Resource = 'tremor';
let RETURN_AT: number | null = null;
/** v2新規: 反応遅延（--delay N）。帰還条件（揺れ/燃料）が成り立ってからN回の判断は気付かずに今の行動を続ける＝人の「迷う時間」 */
let RETURN_DELAY = 0;
/**
 * 030 3回目（v2中#4）: 反応遅延の数え方。'sum'＝その遠征で帰還条件が成り立っていた判断回数の合計（帰着線が一度下がっても
 * 数え直さず、拠点に入ると戻す）。'first'＝初めて成り立った時からの判断回数（線の内側に戻っていた時間も数える）。
 * 'reset'＝v2まで（条件が切れるたびに0から数え直す）。遅延0では3つとも同じ。`--delayFrom reset`でv2
 */
let DELAY_FROM: 'sum' | 'first' | 'reset' = 'sum';
/** 028新規: 欲張り観察（--greedy N）。tick GREEDY_FROM以降の昼、揺れがNに届いた瞬間から倒れるか夜の予告まで帰らない */
let GREEDY_AT: number | null = null;
/**
 * 2回目（v1重大#1(b)）: 慎重な戦略の帰還を注意線へ揃える。v1の固定閾値の掃引で、bare以外の8戦略はすべてT30（注意線）が最良だった。
 * 攻める型（bare・pusher・p01）は危険線のまま。`--carefulLine 0`でv1（全戦略が危険線）。`--preset 026`では0（026と一致させる）
 */
let CAREFUL_LINE = true;
/**
 * 034新規: 帰還線を「この遠征で上げた分」で測る割合。帰着線 ≥ 線＋始まりの揺れ（余熱）×LINE_REL で帰る。
 * 1＝033と同じ（余熱は線を押し上げ、余熱の分だけ危険の高い所まで行く）、0＝絶対値（余熱の分だけ遠征が短くなる）。余熱が0なら同じ
 */
let LINE_REL = 1;
const CAREFUL_STRATS: string[] = ['wall', 'mason', 'spire', 'spireAll', 'weave', 'p02', 'cautious', 'ranger', 'patroller', 'spireRisky', 'weaveLate', 'weaveEarly', 'shift', 'rain', 'trough', 'teven'];
const GREEDY_FROM = 3000;
/**
 * 030新規: 割れ目を追う。開いている割れ目に閉じる前に着けるなら、帰着線が自分の帰還線＋RIFT_SLACKを越えるまでは帰らずに取りに行く
 * （029のriftSlackと同じ考え方。掘ると揺れが抜けるので、取れば帰還線の内側へ戻ることが多い）。`--ignoreRifts`で割れ目を見ない
 */
let RIFT_CHASE = true;
/** 036新規: ボットが走るか（`--noRun`で走らない＝固めの揺れ×0.1だけ） */
let BOT_RUN = true;
/**
 * 036新規: ボットの詰まり直し（既定on、`--bot034`で034のボットのまま＝`--preset 034 --bot034`で034と全フィールド一致）。
 * 1回目の観察: 固めで揺れ×0.1になると、034では揺れが上がって帰着線で打ち切られていた2つの空回りが何百tickも続いた
 * （掘れない壁の前で隣のレーンと上下に往復する／拠点の右端で掘れない鉱石へ右を押し続ける）。
 * (1) 採掘の手で、直前にいたマスへ上下に戻る床の移動はしない（行き場が無ければ強化を買いに帰る）
 * (2) 拠点から出る時、右へ進めなければ進める隣のレーンへ寄る（どこにも進めなければ待つ）
 * (3) 採掘の手で掘らずに床を上下・左へ8回歩いたら（掘る壁を探して歩き回る）、床より掘れる壁を選び、無ければ帰る
 */
let BOT_FIX = true;
/**
 * 038新規: 大振りの予兆を読む（既定on、`--noRead` で読まない）。隣の重兵が振りかぶっていて、それに気付いてから（予兆の始まりから READ_LAG tick 後）
 * 打つまで残り READ_AT tick 以下なら、重兵の手の外（チェビシェフ 射程+余裕 の外）の床へ1歩出る（拠点側を先に）。出られなければダッシュ（無敵）。
 * それ以外の間はふだんの判断（殴る・掘る）を続ける＝予兆の間も手は止めない。`--readLag N` で反応の遅さ（既定3＝0.3秒）
 */
let BOT_READ = true;
let READ_LAG = 3;
/** 打つまで残り何tickで出始めるか。手の外が strikeSlack マス広いと、出るのにその分の歩数が要る（2回目: 2＋strikeSlack） */
const readAt = () => 2 + Math.max(0, TUNE.strikeSlack);
function readDodge(s: GameState): Action | null {
  const p = s.player;
  const slack = TUNE.strikeSlack;
  const READ_AT = readAt();
  const threats = s.enemies.filter(
    (e) => (e.windup ?? 0) > 0 && (e.windupMax ?? 0) - (e.windup ?? 0) >= READ_LAG && (e.windup ?? 0) <= READ_AT && chebyshev(e.x, e.y, p.x, p.y) <= e.range + slack,
  );
  if (threats.length === 0) return null;
  const free = (nx: number, ny: number) => tileAt(s, nx, ny) === TILE.FLOOR && !occupied(s, nx, ny) && !s.enemies.some((e) => e.x === nx && e.y === ny);
  for (const dir of ['left', 'up', 'down', 'right'] as Dir[]) {
    const [dx, dy] = DELTA[dir];
    const nx = p.x + dx;
    const ny = p.y + dy;
    if (!free(nx, ny)) continue;
    if (threats.every((e) => chebyshev(e.x, e.y, nx, ny) > e.range + slack)) return { type: 'move', dir };
  }
  // 2回目: 手の外が2マス以上なら、1歩で出られなくても全ての重兵から遠ざかる1歩を踏む（次のtickにもう1歩）
  if (slack > 0) {
    for (const dir of ['left', 'up', 'down', 'right'] as Dir[]) {
      const [dx, dy] = DELTA[dir];
      const nx = p.x + dx;
      const ny = p.y + dy;
      if (!free(nx, ny)) continue;
      if (threats.every((e) => chebyshev(e.x, e.y, nx, ny) > chebyshev(e.x, e.y, p.x, p.y))) return { type: 'move', dir };
    }
  }
  if (p.dashCd === 0) return { type: 'dash', dir: 'left' };
  return null;
}
/** 038: 読んで出た後、打つまで残り READ_AT tick 以下の重兵の手の内へ戻る一歩を止める（その場で殴る） */
function readHold(s: GameState, a: Action): Action {
  if (a.type !== 'move') return a;
  const p = s.player;
  const [dx, dy] = DELTA[a.dir];
  const steps = a.run ? 2 : 1;
  const nx = p.x + dx * steps;
  const ny = p.y + dy * steps;
  const slack = TUNE.strikeSlack;
  const READ_AT = readAt();
  const danger = s.enemies.some(
    (e) => (e.windup ?? 0) > 0 && (e.windupMax ?? 0) - (e.windup ?? 0) >= READ_LAG && (e.windup ?? 0) <= READ_AT &&
      chebyshev(e.x, e.y, p.x, p.y) > e.range + slack && (chebyshev(e.x, e.y, nx, ny) <= e.range + slack || chebyshev(e.x, e.y, p.x + dx, p.y + dy) <= e.range + slack),
  );
  return danger ? { type: 'attack' } : a;
}
const WANDER_MAX = 8;
/**
 * 036新規: 横へ動く時、次の2マスが固めた坑道の床で揺れが上限未満なら走る。
 * 戦いの近く（敵がチェビシェフ4以内）と開いている割れ目の近く（マンハッタン6以内）では行き過ぎるので走らない
 */
function runWorth(s: GameState, dir: Dir): boolean {
  const p = s.player;
  if (!BOT_RUN || !p.packRun || p.tremor >= p.packCap || (dir !== 'left' && dir !== 'right')) return false;
  const dx = dir === 'left' ? -1 : 1;
  for (const k of [1, 2]) {
    const x = p.x + dx * k;
    if (x < 0 || x > FIELD_WIDTH) return false;
    const i = x * LANE_COUNT + p.y;
    if (s.map.tiles[i] !== TILE.FLOOR || s.map.trod[i] < p.packSteps) return false;
  }
  if (s.enemies.some((e) => chebyshev(e.x, e.y, p.x, p.y) <= 4)) return false;
  if (s.map.rifts.some((r) => Math.abs(r.x - p.x) + Math.abs(r.y - p.y) <= 6)) return false;
  return true;
}
let RIFT_SLACK = 10;
/**
 * 030 2回目（v1重大#0）: 戦略ごとの帰還線（帰着線の揺れ≥Nで帰る）。`--lines wall=40,p01=45`で上書き。
 * 指定の無い戦略は従来どおり（慎重な型は注意線、攻める型は危険線）。--returnAt（全戦略の固定閾値）が優先
 */
const BOT_LINES_030: Record<string, number> = { wall: 40, mason: 35, spire: 35, spireAll: 35, weave: 35, shift: 35, rain: 35, trough: 35, teven: 35, p02: 35, p01: 40, pusher: 35 };
/** 2回目の既定: 030 v0.2.0の掃引（40シード、T30〜60）で各戦略の山に揃えた値。bare（対照群）は危険線のまま。`--lines none`でv1（注意線／危険線） */
const BOT_LINES: Record<string, number> = { ...BOT_LINES_030 };
const RIFT_SEARCH = 6;

/** 030: 開いている割れ目へ掘った道だけを通って向かう次の一手（隣なら割れ目へ）。閉じる前に着けなければnull */
function riftStep(s: GameState): Dir | null {
  const rifts = s.map.rifts;
  if (rifts.length === 0) return null;
  const p = s.player;
  const left = (x: number, y: number) => {
    const r = rifts.find((q) => q.x === x && q.y === y);
    return r ? r.closesAt - s.tick : -1;
  };
  const adjRift = (x: number, y: number, d: number): Dir | null => {
    for (const dir of DIRS) {
      const [dx, dy] = DELTA[dir];
      if (left(x + dx, y + dy) > d + 1) return dir;
    }
    return null;
  };
  const here = adjRift(p.x, p.y, 0);
  if (here) return here;
  const visited = new Set<number>([p.x * LANE_COUNT + p.y]);
  let frontier: { x: number; y: number; root: Dir }[] = [];
  for (const d of DIRS) {
    const [dx, dy] = DELTA[d];
    const nx = p.x + dx;
    const ny = p.y + dy;
    if (tileAt(s, nx, ny) !== TILE.FLOOR) continue;
    visited.add(nx * LANE_COUNT + ny);
    frontier.push({ x: nx, y: ny, root: d });
  }
  for (let depth = 1; depth <= RIFT_SEARCH && frontier.length; depth++) {
    for (const c of frontier) if (adjRift(c.x, c.y, depth)) return c.root;
    const next: typeof frontier = [];
    for (const c of frontier) {
      for (const d of DIRS) {
        const [dx, dy] = DELTA[d];
        const nx = c.x + dx;
        const ny = c.y + dy;
        const k = nx * LANE_COUNT + ny;
        if (visited.has(k) || tileAt(s, nx, ny) !== TILE.FLOOR) continue;
        visited.add(k);
        next.push({ x: nx, y: ny, root: c.root });
      }
    }
    frontier = next;
  }
  return null;
}

export class Bot {
  private strategy: Strategy;
  /** 032: 支柱を建てるか */
  private props: boolean;
  /** 2回目（v1重大#2）: 休む型。帰還条件が成り立った時に回廊・塔のレーン（踊り場）にいれば、揺れが0になるまで休んでから帰る（＝帰還の宣言） */
  private rest: boolean;
  /** 2回目: 遠征を終えた理由（その遠征で最初に成り立ったもの） */
  reasons: Record<ReturnReason, number> = { line: 0, hp: 0, cargo: 0, commit: 0, night: 0 };
  private tripReason: ReturnReason | null = null;
  /** 039: 拠点で治るのを待ったtick数 */
  departWaits = 0;
  /** 045: 雨で帰った遠征・雨の無いレーンへ寄った手 */
  rainReturns = 0;
  rainDeparts = 0;
  /** 047: 樋を据えた手・濡れた鉱脈へ向かった手 */
  troughsPlaced = 0;
  wetSteps = 0;
  rests = 0;
  /** 2回目: 支柱の下で手当てしている（HPがHEAL_TOまで戻るか、帰着線が帰還線に届くまで） */
  private healing = false;
  heals = 0;
  constructor(name: string) {
    const { base, props, rest } = parseName(name);
    this.strategy = base;
    this.props = props;
    this.rest = rest;
  }
  /** v2: 帰還条件が連続で成り立っている判断回数（反応遅延用）。3回目: DELAY_FROMで数え方を選ぶ */
  private returnSeen = 0;
  /** 028: 欲張り観察の状態（開始tick、終わったか） */
  greedyStart = -1;
  greedyDone = false;

  /** 036: 判断（decideInner）の後で、横へ動くなら走れるかを見る */
  decide(s: GameState): Action {
    const here = s.player.x * LANE_COUNT + s.player.y;
    if (here !== this.curPos) {
      this.prevPos = this.curPos;
      this.curPos = here;
    }
    const dodge = BOT_READ ? readDodge(s) : null;
    if (dodge) {
      this.lastMove = null;
      this.dodges++;
      return dodge;
    }
    const a = this.decideInner(s);
    // 走るのは同じ向きへ続けて動いている時だけ（目標の手前で行き過ぎて戻り、また走って行き過ぎる往復を作らない。1回目の観察で p02 の稼ぎ −42%）
    const prev = this.lastMove;
    this.lastMove = a.type === 'move' ? a.dir : null;
    const out: Action = a.type === 'move' && prev === a.dir && runWorth(s, a.dir) ? { ...a, run: true } : a;
    return BOT_READ ? readHold(s, out) : out;
  }
  private lastMove: Dir | null = null;
  /** 038: 予兆を読んで出た回数 */
  dodges = 0;
  /** 036: 採掘の手で掘らずに床を歩いた回数（詰まり直し(3)用） */
  private wander = 0;
  /** 036: 今いるマスと、その直前にいたマス（詰まり直し(1)用） */
  private curPos = -1;
  private prevPos = -1;
  private decideInner(s: GameState): Action {
    const p = s.player;
    const nearest = nearestEnemy(s);

    if (inBaseRadius(s)) {
      this.wander = 0;
      // 前線拠点を通って帰る途中（HPが戻っていない・積荷がある）は同じ遠征として数える
      if (p.hp >= p.maxHp * HP_RETREAT_THRESHOLD[this.strategy] && p.cargoUnits === 0) this.tripReason = null;
      if (s.phase === 'night' && nearest) {
        // 夜間・拠点内: 侵入したレイダーがいれば、購入より迎撃を優先する（v2 FIX バグ#2）。
        // v1では拠点内でショップ購入が常に迎撃より優先され、隣接脅威があっても素通りしていた
        if (nearest.dist <= 1) return { type: 'attack' };
        if (nearest.dist <= 3) {
          const dir = stepToward(s, nearest.enemy.x, nearest.enemy.y);
          if (canAdvance(s, dir)) return { type: 'move', dir };
        }
        // v2 FIX バグ#3: cautiousの交戦距離(2)では従来の「dist>=3でバリケード」判定に
        // 到達できず、cautiousは一度もバリケードを建てられなかった。拠点圏内は交戦距離の
        // 制約を外し、脅威が見えている限りバリケードで迎撃を補助できるようにする
        if (nearest.dist >= 2 && s.player.money >= s.player.buildCosts.barricade * 2) {
          const dir = stepToward(s, nearest.enemy.x, nearest.enemy.y);
          return barricadeAction(s, this.strategy, dir);
        }
      }
      // 016新規: 拠点防衛タレットの設置。この拠点の設置数がまだ上限未満で、資金に戦略ごとの
      // 予備マージン(TURRET_BUDGET_MULT)を超える余裕があれば設置する。basedefense（既存ショップの
      // 恒久ステータス投資）と同格の選択肢として競合させ、「配置による防衛投資」が実際に
      // 資金配分の悩ましさを生むか（=真っ先に建てられすぎて他の強化が犠牲にならないか、
      // 逆に死蔵しないか）を検証する
      if (!neverBuildsTurrets(this.strategy) && s.player.turretsAtCurrentBase < s.player.maxTurretsPerBase) {
        const budgetMult = TURRET_BUDGET_MULT[this.strategy];
        if (s.player.money >= s.player.buildCosts.turret * budgetMult) {
          // v3 FIX（v2観察事項#3）: cautious/p02は「意図的に空いているレーンを埋める」判断をする。
          // まだ狙いのレーンにいなければ先にそちらへ移動してから設置し、pusher/p01は従来通り
          // その場で空いている方向に機械的に設置する（意図的配置 vs 機械的配置の対比を作る）
          if (usesDeliberateTurretPlacement(this.strategy)) {
            const base = currentBaseInfo(s);
            if (base) {
              const targetY = pickDefensiveTurretLane(s, base);
              if (s.player.y !== targetY) {
                const moveDir: Dir = s.player.y < targetY ? 'down' : 'up';
                if (canAdvance(s, moveDir)) return { type: 'move', dir: moveDir };
              }
            }
          }
          if (usesClusterTurretPlacement(this.strategy)) {
            const base = currentBaseInfo(s);
            if (base) {
              const target = pickClusterTurretTile(s, base);
              if (target) {
                const act = actionToBuildAt(s, target, (dir) => turretAction(s, this.strategy, dir));
                if (act) return act;
              }
            }
          }
          const dir = pickTurretDir(s);
          if (dir) return turretAction(s, this.strategy, dir);
        }
      }
      // v2新規: クラスタ配置戦略は、盾（隣接バリケード）のないタレットに壁を建て足す（昼に維持行動）
      if (usesShieldMaintenance(this.strategy) && s.player.money >= s.player.buildCosts.barricade * 3) {
        const base = currentBaseInfo(s);
        if (base) {
          const target = pickShieldTile(s, base);
          if (target) {
            const act = actionToBuildAt(s, target, (dir) => barricadeAction(s, this.strategy, dir));
            if (act) return act;
          }
        }
      }
      // 049: 塔の樋を据える（梁の組を決める前に。樋で守れた塔は梁を柵に回せる）
      if ((s.troughRules?.mode ?? 0) === 2 && s.phase === 'day') {
        const base = currentBaseInfo(s);
        if (base) {
          const t = towerTroughPick(s, this.strategy, base);
          if (t) {
            const act = actionToBuildAt(s, t, (dir) => ({ type: 'trough', dir }) as Action);
            if (act) {
              if (act.type === 'trough') this.troughsPlaced++;
              return act;
            }
          }
        }
      }
      // 024新規: 塔戦略は昼の拠点滞在中に塔作業（積み増し・梁）を行う。ショップより優先する
      // （時間で払うコストのため、作業中は採掘に出られない＝その分の稼ぎを失う）
      if ((isTowerPlan(this.strategy) || (this.strategy === 'p02' && P02_FENCE > 0)) && s.phase === 'day') {
        const base = currentBaseInfo(s);
        if (base) {
          const job = isTowerPlan(this.strategy) ? nextTowerJob(s, this.strategy, base) : nextFenceJob(s, base, P02_FENCE);
          if (job) {
            const act = actionToBuildAt(s, job.t, (dir) => (job.kind === 'beam' && job.partnerId !== undefined ? { type: 'beam', dir, partnerId: job.partnerId } : { type: job.kind, dir }) as Action);
            if (act) return act;
          }
        }
      }
      const priority = shopPriorityFor(this.strategy);
      // 032: 支柱を建てる型は次の支柱PROP_RESERVE本分を残して買う
      let reserve = this.props ? s.player.propCost * PROP_RESERVE : 0;
      // 047: 樋を据える日は、残りの樋の分のお金を残して買う（見える: 今夜に雨の予報がある日、見えない split: 毎日）
      if (this.strategy !== 'bare' && troughOn(s) && s.phase === 'day' && s.troughOpen && (s.weather === 1 ? (s.nextRain ?? []).length > 0 : HIDDEN_BET === 'split'))
        reserve += s.troughRules.cost * (TROUGH_RESERVE === 'none' ? 0 : TROUGH_RESERVE === 'one' ? Math.min(1, s.troughRules.max - s.troughsToday) : Math.max(0, s.troughRules.max - s.troughsToday));
      for (const id of priority) {
        const price = s.player.shopPrices[id];
        if (price !== null && s.player.money - reserve >= price) return { type: 'buy', item: id };
      }
      if (s.phase === 'night') return { type: 'wait' };
      // 039: 拠点で HP が DEPART_HP（帰るHPの線より上）まで戻るのを待ってから出る。0なら038と同じ（待たずに出る）
      const departAt = DEPART_REL > 0 ? Math.min(1, HP_RETREAT_THRESHOLD[this.strategy] + DEPART_REL) : Math.max(DEPART_HP, HP_RETREAT_THRESHOLD[this.strategy]);
      if (DEPART_HP > 0 && p.hp < p.maxHp * departAt) {
        this.departWaits++;
        return { type: 'wait' };
      }
      // 045: 次の夜の雨のレーンから出ない（雨の無いレーンへ寄ってから出る）
      const dryDir = this.strategy === 'bare' ? null : troughOn(s) ? troughDepartDir(s) : (s.troughRules?.mode ?? 0) > 0 ? null : rainDepartDir(s);
      if (dryDir) {
        this.rainDeparts++;
        return { type: 'move', dir: dryDir };
      }
      if (BOT_FIX && !canAdvance(s, 'right')) {
        const side = (['up', 'down'] as Dir[]).filter((d) => canAdvance(s, d));
        const good = side.find((d) => {
          const ny = p.y + DELTA[d][1];
          const t = tileAt(s, p.x + 1, ny);
          return t === TILE.FLOOR || canDig(s, p.x + 1, ny);
        });
        if (good ?? side[0]) return { type: 'move', dir: (good ?? side[0])! };
        return { type: 'wait' };
      }
      return { type: 'move', dir: 'right' };
    }

    if (s.phase === 'night') {
      // 夜間・拠点圏外: レイダーが隣接していれば応戦、それ以外は脅かされている拠点を最優先に
      // 帰還する（013固有。どの拠点を見捨てるかの判断がここで発生する）
      if (nearest && nearest.dist <= 1) return { type: 'attack' };
      // 022新規: patrollerは、タレットのパトロール圏がカバーするレーン(recommendedReturnLane)へ
      // まだ乗っていなければ先に寄る（帰路支援が効くレーンを意図的に通る）。安全（隣接敵なし）な
      // ときだけ寄り道し、危険が迫れば通常のbfs帰還を優先する
      if (usesPatrolRouting(this.strategy) && p.recommendedReturnLane !== null && p.recommendedReturnLane !== p.y && (!nearest || nearest.dist > 2)) {
        const moveDir: Dir = p.y < p.recommendedReturnLane ? 'down' : 'up';
        if (canAdvance(s, moveDir)) return { type: 'move', dir: moveDir };
      }
      const target = pickDefenseTarget(s);
      const dir = bfsToTargetX(s, target.x);
      // 022 v2新規（バグ#2対応）: masonはreturnRiskLevelが'danger'に見えたら、レーン誘導ではなく
      // ダッシュで距離を詰めて帰る（"知ったら行動する"の中身をpatrollerとは別の形にする）。
      // 隣接敵がいない安全なタイミングでのみ発動し、隣接時は通常通り応戦を優先する
      if (usesReturnRiskCaution(this.strategy) && p.returnRiskLevel === 'danger' && dir && p.dashCd === 0 && (!nearest || nearest.dist > 1)) {
        return { type: 'dash', dir };
      }
      if (dir) return { type: 'move', dir };
      if (p.canTeleport) return { type: 'teleport' };
      return { type: 'wait' };
    }

    // 緊急退避: 燃料危険域 / HP危険 / 積載満杯
    // 026新規: 揺れ版はmininingRiskLevel（帰着線の揺れ≥60でdanger）で帰る。--returnAt Nを渡すと固定閾値に置き換える
    // （揺れ版: 帰着線の揺れ≥N、燃料版: 燃料≤帰還推定燃料＋N）。燃料の崖と揺れのカーブを同じボットで掃引するため
    // 028: 欲張り観察。揺れがGREEDY_ATに届いたら、倒れるか夜の予告まで帰らない（HP・積荷・揺れのどれでも戻らない）
    if (GREEDY_AT !== null && !this.greedyDone && this.greedyStart < 0 && s.phase === 'day' && !s.nightWarning && s.tick >= GREEDY_FROM && p.tremor >= GREEDY_AT) {
      this.greedyStart = s.tick;
    }
    const greedy = this.greedyStart >= 0 && !this.greedyDone;
    // 2回目（v1重大#1(b)）: 慎重な戦略は注意線（cautionAt=30、ゲージの黄線）で帰る。攻める戦略（bare・pusher・p01）は危険線（赤線）のまま
    const ownLine = BOT_LINES[this.strategy];
    const lineHit =
      ownLine !== undefined && s.resource === 'tremor'
        ? (p.estTremorAtReturn ?? 0) >= ownLine + p.carryStart * LINE_REL
        : s.resource === 'tremor'
          ? (p.estTremorAtReturn ?? 0) >= (CAREFUL_LINE && CAREFUL_STRATS.includes(this.strategy) ? TUNE.cautionAt : TUNE.dangerAt) + p.carryStart * LINE_REL
          : CAREFUL_LINE && CAREFUL_STRATS.includes(this.strategy)
            ? p.miningRiskLevel !== 'safe'
            : p.miningRiskLevel === 'danger';
    const criticalFuelRaw =
      !greedy &&
      (RETURN_AT === null
        ? lineHit
        : s.resource === 'tremor'
          ? (p.estTremorAtReturn ?? 0) >= RETURN_AT + p.carryStart * LINE_REL
          : p.estFuelToReturn !== null && p.fuel <= p.estFuelToReturn + RETURN_AT);
    if (DELAY_FROM === 'reset') this.returnSeen = criticalFuelRaw ? this.returnSeen + 1 : 0;
    else if (inBaseRadius(s)) this.returnSeen = 0;
    else if (criticalFuelRaw || (DELAY_FROM === 'first' && this.returnSeen > 0)) this.returnSeen++;
    // 045: 雨が降り出す前に帰る（降っていれば今すぐ）
    const rainRet = this.strategy !== 'bare' && rainReturnNow(s);
    if (rainRet && this.tripReason === null) this.rainReturns++;
    const criticalFuel = (criticalFuelRaw && this.returnSeen > RETURN_DELAY) || rainRet;
    const criticalHp = !greedy && p.hp < p.maxHp * HP_RETREAT_THRESHOLD[this.strategy];
    // 2回目: 支柱を建てる型は、HPで帰る時に支えの下（踊り場の外）なら立ち止まってHPを戻してから遠征を続ける
    if (this.props && TUNE.propHeal > 0 && !criticalFuelRaw && p.cargoUnits < p.maxCapacity && !s.nightWarning && s.phase === 'day' && p.supported && p.restRelief === 0 && !p.returnOnly && !(nearest && nearest.dist <= 3)) {
      if (criticalHp) this.healing = true;
      if (this.healing && p.hp < p.maxHp * HEAL_TO) {
        this.heals++;
        return { type: 'wait' };
      }
    }
    this.healing = false;

    const cargoFull = !greedy && p.cargoUnits >= p.maxCapacity;
    // 030: 割れ目を追う（HPが危険・積荷が満杯・夜の予告中は追わない）。帰還線＋RIFT_SLACKまでは帰還より優先する
    if (RIFT_CHASE && !criticalHp && !cargoFull && !s.nightWarning && s.map.rifts.length > 0) {
      const careful = CAREFUL_LINE && CAREFUL_STRATS.includes(this.strategy);
      const line = (RETURN_AT ?? BOT_LINES[this.strategy] ?? (careful ? TUNE.cautionAt : TUNE.dangerAt)) + p.carryStart * LINE_REL;
      if ((p.estTremorAtReturn ?? 0) < line + RIFT_SLACK) {
        const dir = riftStep(s);
        if (dir) {
          if (nearest && nearest.dist <= 1) return { type: 'attack' };
          return { type: 'move', dir };
        }
      }
    }
    // 047: 樋を据える（今夜の雨の帯にいて、据えられる所なら）。普通の型は引き返す時・降り出す直前・積荷が半分を超えた時、trough 型は見つけ次第
    const returning = criticalFuel || criticalHp || cargoFull || !!p.returnOnly;
    if (this.strategy !== 'bare' && troughOn(s) && s.phase === 'day' && s.troughWhyNot === null && troughBetHere(s) && !(nearest && nearest.dist <= 2)) {
      const eager = this.strategy === 'trough' && Math.min(...s.bases.map((b) => Math.abs(b.x - p.x))) >= 8;
      if (eager || returning || s.rainRoadIn <= 40 || p.cargoUnits >= p.maxCapacity * 0.5) {
        protCache.tick = -1;
        this.troughsPlaced++;
        return { type: 'trough' };
      }
    }
    // 047: 濡れた鉱脈を取る（積荷に空きがあり、HPが危険でない時。引き返す途中でも隣なら取る）
    if (this.strategy !== 'bare' && troughOn(s) && s.phase === 'day' && s.wets.length > 0 && !criticalHp && wetRoom(s) && !p.returnOnly && !(nearest && nearest.dist <= 1)) {
      const dir = wetStep(s, returning ? 1 : this.strategy === 'trough' ? 24 : WET_SEARCH);
      if (dir) {
        this.wetSteps++;
        return { type: 'move', dir };
      }
      // trough 型は濡れた鉱脈の樋まで掘った道を通ってまっすぐ行く
      if (this.strategy === 'trough' && !returning && !s.nightWarning) {
        // 2回目（v1中#3）: 取りに行く値打ちがある樋だけ（その樋のまわりの濡れた鉱脈の売値の合計 ≥ 戻る距離×2×WET_DETOUR。前にある樋はただ）。WET_DETOUR 0＝v0.1.0
        const worth = (q: { x: number; y: number }) => {
          if (WET_DETOUR <= 0) return true;
          const v = s.wets.filter((w) => Math.abs(w.x - q.x) + Math.abs(w.y - q.y) <= 2).reduce((a, w) => a + w.value, 0);
          return v >= Math.max(0, p.x - q.x) * 2 * WET_DETOUR;
        };
        const t = s.troughs.find((q) => q.hit && s.wets.some((w) => Math.abs(w.x - q.x) + Math.abs(w.y - q.y) <= 1) && worth(q));
        if (t) {
          const d = bfsToTargetX(s, t.x);
          if (d) {
            this.wetSteps++;
            return { type: 'move', dir: d };
          }
        }
      }
    }
    // 032: 帰還の宣言の後（休んだ・割れ目）はもう掘れないので、まっすぐ帰る
    if (criticalFuel || criticalHp || cargoFull || p.returnOnly) {
      if (this.tripReason === null && s.phase === 'day') {
        this.tripReason = criticalHp ? 'hp' : cargoFull ? 'cargo' : criticalFuel ? 'line' : 'commit';
        this.reasons[this.tripReason]++;
      }
      // 2回目: 休む型は踊り場で揺れが0になるまで休む（敵が近い・HP危険・夜の予告の間は休まない）
      if (this.rest && p.restRelief > 0 && p.tremor > 0 && !criticalHp && !s.nightWarning && !(nearest && nearest.dist <= 2)) {
        this.rests++;
        return { type: 'wait' };
      }
      if (nearest && nearest.dist <= 1 && !criticalHp) return { type: 'attack' };
      const dir = bfsToTargetX(s, 0);
      if (dir) {
        // HP危険時はダッシュで一気に距離を稼いで離脱する（無敵時間もあり安全）
        if (criticalHp && p.dashCd === 0) return { type: 'dash', dir };
        return { type: 'move', dir };
      }
      if (p.canTeleport) return { type: 'teleport' };
    }

    // 014新規: 夜が近づいたら(nightWarning)、今夜の脅威予告(baseForecasts)が最悪の拠点へ
    // 予防的に向かい、既に拠点圏内なら余裕資金でバリケードを増設する。「予告を見て実際に
    // 防衛の準備行動を変えるか」というコアファン仮説をボットで検証する
    if (s.phase === 'day' && s.nightWarning) {
      if (greedy) this.greedyDone = true;
      if (nearest && nearest.dist <= 1) return { type: 'attack' };
      const worst = pickWorstForecastBase(s);
      if (worst && worst.level !== 'safe') {
        const r = worst.isHome ? s.map.homeRadius : s.map.outpostRadius;
        const dist = Math.abs(p.x - worst.x);
        if (dist > r) {
          const dir = bfsToTargetX(s, worst.x);
          if (dir) return { type: 'move', dir };
          if (p.canTeleport && worst.isHome) return { type: 'teleport' };
        } else if (s.player.money >= s.player.buildCosts.barricade * 2) {
          return barricadeAction(s, this.strategy, 'right');
        }
      }
    }

    // 032: 支柱を建てる型は、遠征中に拠点からPROP_FROM列以上離れた支えのない列に来たら、その場に支柱を建てる
    if (this.props && s.phase === 'day' && !s.nightWarning && !p.supported && p.money >= p.propCost && (!nearest || nearest.dist > 2)) {
      const baseDist = Math.min(...s.bases.map((b) => Math.abs(b.x - p.x)));
      // 支える5列を隙間なく並べる: 2列手前まで支えが無い所で建てる（前の支柱の範囲のすぐ外に次の範囲が続く）
      const span = s.map.propSpan;
      const gap = !s.map.props.some((q) => q.x >= p.x - 2 * span && q.x <= p.x + span);
      if (baseDist >= PROP_FROM && gap) return { type: 'prop' };
    }

    // 前線拠点の建設（保護範囲を恒久的に広げる、008パターン#7）
    const outpostBudget = OUTPOST_BUDGET_MULT[this.strategy];
    if (p.canBuildOutpost && p.money >= p.buildCosts.outpost * outpostBudget) {
      return { type: 'build', target: 'outpost' };
    }

    // 戦闘: 隣接なら応戦、近ければ交戦域(戦略で射程が違う)
    if (nearest) {
      if (nearest.dist <= 1) return { type: 'attack' };
      const engageRange = ENGAGE_RANGE[this.strategy];
      if (nearest.dist <= engageRange) {
        const towardDir = stepToward(s, nearest.enemy.x, nearest.enemy.y);
        // archer等の遠距離敵が距離を維持して撃ち続けてくる場合、通常移動では追いつけないので
        // ダッシュで一気に間合いを詰める（v2 FIX: dashを検証botのレパートリーに追加）
        if (nearest.enemy.range > 1 && nearest.dist >= 2 && nearest.dist <= p.dashRange && p.dashCd === 0) {
          return { type: 'dash', dir: towardDir };
        }
        // 追ってくる敵が中距離なら、割安ならバリケードで足止め（射線も塞げるため遠距離敵にも有効）
        if (nearest.dist >= 3 && p.money >= p.buildCosts.barricade * 3) {
          return barricadeAction(s, this.strategy, towardDir);
        }
        // 追う方向が実際に前進可能な時だけ追う。掘削不可の壁越しなら採掘ロジックへフォールバック
        if (canAdvance(s, towardDir)) return { type: 'move', dir: towardDir };
      }
    }

    // v2新規（v1レビューLearnings#4）: 'planner'はバンド境界が近く、探査ドリルで次バンドが
    // 見えている場合、最も鉱石密度が高いレーンへ意図的に寄ってから越境する。バンド途中では
    // 頻繁なレーン変更を避けるため境界の直前（残りx<=6）でのみ判断する
    // v3新規（v2レビューroutine-state課題#2）: p01にも同種のロジックを追加する。P01は夜フェーズ
    // 到達前に前線戦闘で決着する構造的傾向があり効果は限定的と見込まれるが、A5仮説検証・A1経済の
    // 評価精度を上げるため'planner'限定だった判断を'p01'にも広げる（cautious/pusher/blind/p02は
    // 戦略間比較の基準線を保つため無変更のまま据え置く）
    const scannerLv = s.shop.find((it) => it.id === 'scanner')?.level ?? 0;
    if ((this.strategy === 'planner' || isP01(this.strategy)) && scannerLv >= 1) {
      const band = Math.max(0, bandAt(p.x));
      const bandEndX = (band + 1) * BAND_SIZE;
      if (bandEndX - p.x <= 6 && bandEndX < FIELD_WIDTH) {
        const richY = pickRichestRevealedLane(s, band + 1);
        if (richY !== null && richY !== p.y) {
          const dir: Dir = richY > p.y ? 'down' : 'up';
          if (canAdvance(s, dir)) return { type: 'move', dir };
        }
      }
    }

    // 036（詰まり直し(3)）: 採掘の手で掘らずに床を上下・左へ WANDER_MAX 回歩いたら、床より掘れる壁を先に選び、無ければ帰る
    // （慎重な型は DRIFT_CAP より奥へ進まず上下と左の壁を探して歩く。034では揺れが上がって帰着線で打ち切られていた）
    const wandering = BOT_FIX && this.wander >= WANDER_MAX;
    if (wandering) {
      for (const dir of mineDirs(s, this.strategy)) {
        const [dx, dy] = DELTA[dir];
        if (canDig(s, p.x + dx, p.y + dy) && !isHazard(tileAt(s, p.x + dx, p.y + dy))) {
          this.wander = 0;
          return { type: 'move', dir };
        }
      }
      const home = bfsToTargetX(s, 0);
      if (home) return { type: 'move', dir: home };
    }
    // 採掘: 危険タイル(GAS/UNSTABLE)を避けられるレーンがあれば優先
    let hazardFallback: Dir | null = null;
    for (const dir of mineDirs(s, this.strategy)) {
      const [dx, dy] = DELTA[dir];
      const nx = p.x + dx;
      const ny = p.y + dy;
      const t = tileAt(s, nx, ny);
      if (BOT_FIX && t === TILE.FLOOR && dy !== 0 && this.prevPos === nx * LANE_COUNT + ny) continue;
      if (t === TILE.FLOOR) {
        // 右（切羽へ向かう床）は前進なので数えない。上下と左だけ＝掘る壁を探して歩いている
        if (dir !== 'right') this.wander++;
        return { type: 'move', dir };
      }
      if (canDig(s, nx, ny)) {
        // 047: 今日据えた樋の明日濡れる壁は掘らない
        if (troughProtected(s, nx, ny)) continue;
        if (!isHazard(t)) {
          this.wander = 0;
          return { type: 'move', dir };
        }
        if (hazardFallback === null) hazardFallback = dir;
      }
    }
    if (hazardFallback !== null) return { type: 'move', dir: hazardFallback };

    // 全方向掘削不可（ドリル威力不足） → 強化を買いに拠点へ戻る（v2 FIX: 以前はcautiousのみ
    // その場で待ち続けていたが、band境界のドリル要求ゲートで待機し続けても状況が変わらず
    // 詰みうるため、cautiousも同様に帰還してdrill等を購入できるようにした）
    {
      const dir = bfsToTargetX(s, 0);
      if (dir) return { type: 'move', dir };
    }
    return { type: 'wait' };
  }
}

interface RunResult {
  seed: number;
  strategy: string;
  ticks: number;
  over: boolean;
  won: boolean;
  finalHp: number;
  money: number;
  moneyEarned: number;
  maxDistance: number;
  oreMined: number;
  oreWasted: number;
  kills: number;
  tripsToHome: number;
  upgradesBought: number;
  outpostsBuilt: number;
  barricadesBuilt: number;
  barricadesLost: number;
  turretsBuilt: number;
  turretsLost: number;
  turretKills: number;
  turretShots: number;
  turretShieldedShots: number;
  turretDamageDealt: number;
  deathPhase: 'day' | 'night' | null;
  deathAtBase: boolean;
  deathByRaider: boolean;
  /** 022新規: core Metrics.deathPhase（'night-field'/'day-siege'/'in-base'/'none'）。本仕様の主指標 */
  deathPhaseCore: DeathPhase;
  returnRiskEscalations: number;
  patrolFuelSavedTicks: number;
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
  /** 015新規: 最終時点のbasedefenseショップレベル(0〜15) */
  basedefenseLv: number;
  /** 018新規: 共鳴掘削の発動回数・巻き込み採掘できた鉱石数、最終時点のscanner/chargeレベル */
  resonanceTriggers: number;
  resonanceBonusOre: number;
  scannerLv: number;
  chargeLv: number;
  /** 020新規: 建材品質・連携・鑑定関連（最終時点） */
  appraisalLv: number;
  obstaclesBuilt: number;
  avgQuality: number;
  avgTurretQuality: number;
  informedPlacements: number;
  linkedPlacements: number;
  linkSavedDamage: number;
  loseReason: 'playerHp' | 'homeDestroyed' | null;
  /** 024 v2新規: 死亡時の最寄り拠点からの距離（-1=死亡なし）と、死亡時にパトロール圏内にいたか */
  deathBaseDist: number;
  deathInPatrol: boolean;
  /** 024新規: 塔・梁の指標 */
  raiseLevels: number;
  beamsBuilt: number;
  firstBeamTick: number;
  towerWorkTicks: number;
  towerCollapses: number;
  cascadeCollapses: number;
  segmentsLost: number;
  fallDamage: number;
  maxTowerHeight: number;
  tallShots: number;
  wovenCorridorTicks: number;
  /** v2新規: 援護射撃・誘引・塔の喪失・到達時刻 */
  coverShots: number;
  coverKills: number;
  lureHits: number;
  beamsLost: number;
  /** 041: 梁に止められた延べ数・叩いた回数・止められていた秒、建てた梁、崩落、塔の平均の高さ（終わり） */
  beamHolds: number;
  raidPlunder: number;
  raidPlunderAway: number;
  stakesBroken: number;
  sideShifts?: number;
  sideFallbacks?: number;
  sideBaseNights?: number;
  facedNights?: number;
  unbeams?: number;
  unbeamBeams?: number;
  unbeamBareNights?: number;
  raidLowFreeHits?: number;
  /** 045: 雨（雨の夜・拠点×雨の夜・壁なし・支えなし・片方だけ諦めた・両方間に合った・雨で折れた塔・雨で崩れた段・雨の道で足止めされた tick・雨で帰った遠征・雨の無いレーンへ寄った手） */
  rainNights?: number;
  rainBaseNights?: number;
  wallMissNights?: number;
  coverMissNights?: number;
  choseNights?: number;
  bothNights?: number;
  rainBreaks?: number;
  rainLost?: number;
  rainSlowTicks?: number;
  rainDigSlowTicks?: number;
  rainOreValue?: number;
  rainOrePieces?: number;
  wallMissPlunder?: number;
  wallKeptPlunder?: number;
  wallMissRazed?: number;
  wallKeptRazed?: number;
  rainReturns?: number;
  /** 047: 樋 */
  troughsPlaced?: number;
  troughsHit?: number;
  troughsWasted?: number;
  troughSpent?: number;
  wetMade?: number;
  wetMined?: number;
  wetValue?: number;
  wetDried?: number;
  rainTremorAdded?: number;
  wetCalmed?: number;
  dryTicks?: number;
  troughRestTicks?: number;
  wetSteps?: number;
  rainDeparts?: number;
  unbeamRefunded?: number;
  towerHitsTaken?: number;
  segmentsRazed?: number;
  raidArrivals?: number;
  bandArrivals?: number;
  beamWallHits: number;
  beamHeldTicks: number;
  towerHeightEnd: number;
  towerSlenderEnd: number;
  luredRaiders: number;
  nightFieldDamage: number;
  towersLost: number;
  heightLostToRaids: number;
  tickToH4: number;
  tickToH8: number;
  tickToH12: number;
  /** 026新規: 揺れ版の指標（燃料版では0） */
  caveIns: number;
  caveInDamage: number;
  caveInLostValue: number;
  woundLostValue: number;
  woundSpills: number;
  tremorBonusValue: number;
  rescues: number;
  rescueNightField: number;
  rescueDaySiege: number;
  rescueInBase: number;
  rescueByCaveIn: number;
  rescueFees: number;
  rescueLostValue: number;
  corridorReliefTicks: number;
  laneReliefTicks: number;
  killBonusValue: number;
  rescueDownTicks: number;
  rescueSkippedTicks: number;
  minMoney: number;
  rescueHomeDamage: number;
  homeFallByRescue: boolean;
  duskTicks: number;
  maxTremor: number;
  braceLv: number;
  /** 028新規 */
  armorLv: number;
  vitalityLv: number;
  offenseLv: number;
  grits: number;
  gritRefills: number;
  gritCatches: number;
  /** 3回目: 帰着線が注意線の外でまだ上がっていた（粘った）tickの合計（迷いの損の見える形） */
  overCautionTicks: number;
  coverKeptValue: number;
  banks: number;
  bankTremorSum: number;
  rescueCargoAtFall: number;
  fieldDamageTaken: number;
  bountyCarried: number;
  /** 032新規: 支柱・帰還の宣言・帰着線が注意線を下から越えた回数 */
  propsBuilt: number;
  propsBroken: number;
  propSpent: number;
  propSupportedTicks: number;
  restCommits: number;
  riftCommits: number;
  cautionCross: number;
  /** 2回目: 遠征を終えた理由・休む型が休んだtick */
  reasons: Record<ReturnReason, number>;
  restTicks: number;
  healTicks: number;
  departWaitTicks: number;
  propHealed: number;
  /** 3回目: 無傷の帰還（回数・上乗せの合計） */
  soundBanks: number;
  soundBonusValue: number;
  carryStarts: number;
  carryStartSum: number;
  carryEarned: number;
  shedTremor: number;
  shieldAbsorbed: number;
  mendToShield: number;
  tripLens: number[];
  /** 036新規: 固めた坑道（できた数・崩れた数・効いた秒・上限で効かなかった秒・走った回数） */
  packedMade: number;
  packedLost: number;
  packedTicks: number;
  packCapTicks: number;
  packCaveSaved: number;
  packReliefTicks: number;
  windups: number;
  windupHits: number;
  windupDamage: number;
  whiffs: number;
  dodges: number;
  runs: number;
  /** 030新規: 割れ目 */
  riftsOpened: number;
  riftsMined: number;
  riftsClosed: number;
  riftValue: number;
  riftValueBanked: number;
  riftRelief: number;
  riftWindowTicks: number;
  riftBlockedTicks: number;
  homeFell: boolean;
  /** 欲張り観察: 開始tick（-1=起きず）・開始時の揺れと積荷・倒れるまでのtick（-1=倒れず夜の予告まで粘った）・
   * 踏ん張りの発動までのtick（-1=発動せず）・倒れた時の積荷（守られた分を含む） */
  greedyStart: number;
  greedyTremor: number;
  greedyCargo: number;
  greedyFallTicks: number;
  greedyGritTicks: number;
  greedyCargoAtFall: number;
  score: number;
}

function runOne(seed: number, strategy: string, maxTicks: number): RunResult {
  const game = new Game(seed, RESOURCE);
  const bot = new Bot(strategy);
  // 3回目: 救助の時間を飛ばす（rescueSkip）時も--maxTicksを越えないように上限を渡す
  game.tickLimit = maxTicks;
  let ticks = 0;
  // 死亡直前の状況（v3新規、v2バグ#2の調査用）: 昼夜・拠点内か・近傍の敵がレイダーか
  let deathPhase: 'day' | 'night' | null = null;
  let deathAtBase = false;
  let deathByRaider = false;
  let deathBaseDist = -1;
  let deathInPatrol = false;
  let greedyStart = -1;
  let greedyTremor = 0;
  let greedyCargo = 0;
  let greedyFallTicks = -1;
  let greedyGritTicks = -1;
  let greedyCargoAtFall = 0;
  let greedyRescues = 0;
  let greedyGrits = 0;
  let greedyCargoSum = 0;
  let cautionCross = 0;
  let prevEst = 0;
  while (!game.over && game.tick < maxTicks) {
    const before = game.getState();
    // 032: 帰着線が注意線を下から越えた回数（迷い直しの起こる回数の目安）
    const est = before.player.estTremorAtReturn ?? 0;
    if (before.phase === 'day' && est >= TUNE.cautionAt && prevEst < TUNE.cautionAt) cautionCross++;
    prevEst = est;
    game.step(bot.decide(before));
    ticks = game.tick;
    // 028: 欲張り観察の計測（開始した瞬間を覚え、救助・踏ん張りの発動までのtickを測る）
    if (GREEDY_AT !== null && bot.greedyStart >= 0 && greedyStart < 0) {
      greedyStart = bot.greedyStart;
      greedyTremor = Math.round(before.player.tremor);
      greedyCargo = before.player.cargoValue;
      greedyRescues = before.metrics.rescues;
      greedyGrits = before.metrics.grits;
      greedyCargoSum = before.metrics.rescueCargoAtFall;
    }
    if (greedyStart >= 0 && !bot.greedyDone) {
      const m = game.getState().metrics;
      if (greedyGritTicks < 0 && m.grits > greedyGrits) greedyGritTicks = game.tick - greedyStart;
      if (m.rescues > greedyRescues) {
        greedyFallTicks = game.tick - greedyStart;
        greedyCargoAtFall = m.rescueCargoAtFall - greedyCargoSum;
        bot.greedyDone = true;
      }
    }
    if (game.over && game.loseReason === 'playerHp') {
      deathPhase = before.phase;
      deathAtBase = inBaseRadius(before);
      const near = (before.enemies ?? []).filter((e: { x: number; y: number }) => Math.max(Math.abs(e.x - before.player.x), Math.abs(e.y - before.player.y)) <= 3);
      deathByRaider = near.some((e: { isRaider?: boolean }) => e.isRaider);
      deathBaseDist = Math.min(...before.bases.map((b) => Math.abs(b.x - before.player.x)));
      deathInPatrol = before.player.inPatrolCorridor;
    }
  }
  const s = game.getState();
  return {
    deathPhase,
    deathAtBase,
    deathByRaider,
    deathBaseDist,
    deathInPatrol,
    deathPhaseCore: s.metrics.deathPhase,
    returnRiskEscalations: s.metrics.returnRiskEscalations,
    patrolFuelSavedTicks: s.metrics.patrolFuelSavedTicks,
    seed,
    strategy,
    ticks,
    over: s.over,
    won: s.won,
    finalHp: s.player.hp,
    money: s.player.money,
    moneyEarned: s.metrics.moneyEarned,
    maxDistance: s.metrics.distanceReached,
    oreMined: s.metrics.oreMined,
    oreWasted: s.metrics.oreWasted,
    kills: s.metrics.kills,
    tripsToHome: s.metrics.tripsToHome,
    upgradesBought: s.metrics.upgradesBought,
    outpostsBuilt: s.metrics.outpostsBuilt,
    barricadesBuilt: s.metrics.barricadesBuilt,
    barricadesLost: s.metrics.barricadesLost,
    turretsBuilt: s.metrics.turretsBuilt,
    turretsLost: s.metrics.turretsLost,
    turretKills: s.metrics.turretKills,
    turretShots: s.metrics.turretShots,
    turretShieldedShots: s.metrics.turretShieldedShots,
    turretDamageDealt: Math.round(s.metrics.turretDamageDealt),
    hazardHits: s.metrics.hazardHits,
    hazardDamage: s.metrics.hazardDamage,
    fuelEmptyTicks: s.metrics.fuelEmptyTicks,
    combatRiskEscalations: s.metrics.combatRiskEscalations,
    miningRiskEscalations: s.metrics.miningRiskEscalations,
    raidRiskEscalations: s.metrics.raidRiskEscalations,
    forecastRiskEscalations: s.metrics.forecastRiskEscalations,
    stuckIncomeEarned: s.metrics.stuckIncomeEarned,
    nightsSurvived: s.metrics.nightsSurvived,
    outpostsLost: s.metrics.outpostsLost,
    raidersKilled: s.metrics.raidersKilled,
    baseDamageTaken: s.metrics.baseDamageTaken,
    basedefenseLv: s.shop.find((it) => it.id === 'basedefense')?.level ?? 0,
    resonanceTriggers: s.metrics.resonanceTriggers,
    resonanceBonusOre: s.metrics.resonanceBonusOre,
    scannerLv: s.shop.find((it) => it.id === 'scanner')?.level ?? 0,
    chargeLv: s.shop.find((it) => it.id === 'charge')?.level ?? 0,
    appraisalLv: s.shop.find((it) => it.id === 'appraisal')?.level ?? 0,
    obstaclesBuilt: s.metrics.obstaclesBuilt,
    avgQuality: s.metrics.obstaclesBuilt > 0 ? Math.round((s.metrics.qualitySumBuilt / s.metrics.obstaclesBuilt) * 1000) / 1000 : 0,
    avgTurretQuality: s.metrics.turretsBuilt > 0 ? Math.round((s.metrics.turretQualitySumBuilt / s.metrics.turretsBuilt) * 1000) / 1000 : 0,
    informedPlacements: s.metrics.informedPlacements,
    linkedPlacements: s.metrics.linkedPlacements,
    linkSavedDamage: Math.round(s.metrics.linkSavedDamage),
    loseReason: s.loseReason,
    raiseLevels: s.metrics.raiseLevels,
    beamsBuilt: s.metrics.beamsBuilt,
    firstBeamTick: s.metrics.firstBeamTick,
    towerWorkTicks: s.metrics.towerWorkTicks,
    towerCollapses: s.metrics.towerCollapses,
    cascadeCollapses: s.metrics.cascadeCollapses,
    segmentsLost: s.metrics.segmentsLost,
    fallDamage: s.metrics.fallDamage,
    maxTowerHeight: s.metrics.maxTowerHeight,
    tallShots: s.metrics.tallShots,
    wovenCorridorTicks: s.metrics.wovenCorridorTicks,
    coverShots: s.metrics.coverShots,
    coverKills: s.metrics.coverKills,
    lureHits: s.metrics.lureHits,
    beamsLost: s.metrics.beamsLost,
    beamHolds: s.metrics.beamHolds ?? 0,
    raidPlunder: s.metrics.raidPlunder ?? 0,
    raidPlunderAway: s.metrics.raidPlunderAway ?? 0,
    stakesBroken: s.metrics.stakesBroken ?? 0,
    // 043
    sideShifts: s.metrics.sideShifts ?? 0,
    sideFallbacks: s.metrics.sideFallbacks ?? 0,
    sideBaseNights: s.metrics.sideBaseNights ?? 0,
    facedNights: s.metrics.facedNights ?? 0,
    unbeams: s.metrics.unbeams ?? 0,
    unbeamBeams: s.metrics.unbeamBeams ?? 0,
    unbeamBareNights: s.metrics.unbeamBareNights ?? 0,
    // 045: 雨（雨なしの条件では出さない＝043 と同じ行）
    ...(TUNE.weather > 0
      ? {
          rainNights: s.metrics.rainNights,
          rainBaseNights: s.metrics.rainBaseNights,
          wallMissNights: s.metrics.wallMissNights,
          coverMissNights: s.metrics.coverMissNights,
          choseNights: s.metrics.choseNights,
          bothNights: s.metrics.bothNights,
          rainBreaks: s.metrics.rainBreaks,
          rainLost: s.metrics.rainLost,
          rainSlowTicks: s.metrics.rainSlowTicks,
          rainDigSlowTicks: s.metrics.rainDigSlowTicks,
          rainOreValue: s.metrics.rainOreValue,
          rainOrePieces: s.metrics.rainOrePieces,
          wallMissPlunder: s.metrics.wallMissPlunder,
          wallKeptPlunder: s.metrics.wallKeptPlunder,
          wallMissRazed: s.metrics.wallMissRazed,
          wallKeptRazed: s.metrics.wallKeptRazed,
          rainReturns: bot.rainReturns,
          troughsPlaced: s.metrics.troughsPlaced,
          troughsHit: s.metrics.troughsHit,
          troughsWasted: s.metrics.troughsWasted,
          troughSpent: s.metrics.troughSpent,
          ...((s.troughRules?.mode ?? 0) === 2
            ? { troughSavedSegs: s.metrics.troughSavedSegs, troughSavedValue: s.metrics.troughSavedValue, troughSaves: s.metrics.troughSaves, troughSplits: s.metrics.troughSplits, bothNights: s.metrics.bothNights, coverMissNights: s.metrics.coverMissNights, wallMissNights: s.metrics.wallMissNights, rainLost: s.metrics.rainLost }
            : {}),
          wetMade: s.metrics.wetMade,
          wetMined: s.metrics.wetMined,
          wetValue: s.metrics.wetValue,
          wetDried: s.metrics.wetDried,
          rainTremorAdded: Math.round(s.metrics.rainTremorAdded),
          wetCalmed: Math.round(s.metrics.wetCalmed),
          dryTicks: s.metrics.dryTicks,
          troughRestTicks: s.metrics.troughRestTicks,
          wetSteps: bot.wetSteps,
          rainDeparts: bot.rainDeparts,
        }
      : {}),
    raidLowFreeHits: s.metrics.raidLowFreeHits ?? 0,
    unbeamRefunded: s.metrics.unbeamRefunded ?? 0,
    towerHitsTaken: s.metrics.towerHitsTaken ?? 0,
    segmentsRazed: s.metrics.segmentsRazed ?? 0,
    raidArrivals: s.metrics.raidArrivals ?? 0,
    bandArrivals: s.metrics.bandArrivals ?? 0,
    beamWallHits: s.metrics.beamWallHits ?? 0,
    beamHeldTicks: s.metrics.beamHeldTicks ?? 0,
    towerHeightEnd: s.turrets.length ? s.turrets.reduce((a, t) => a + t.height, 0) / s.turrets.length : 0,
    towerSlenderEnd: s.turrets.length ? s.turrets.reduce((a, t) => a + (t.slenderLimit ?? 4), 0) / s.turrets.length : 0,
    luredRaiders: s.metrics.luredRaiders,
    nightFieldDamage: s.metrics.nightFieldDamage,
    towersLost: s.metrics.towersLost,
    heightLostToRaids: s.metrics.heightLostToRaids,
    tickToH4: s.metrics.tickToH4,
    tickToH8: s.metrics.tickToH8,
    tickToH12: s.metrics.tickToH12,
    caveIns: s.metrics.caveIns,
    caveInDamage: s.metrics.caveInDamage,
    caveInLostValue: s.metrics.caveInLostValue,
    woundLostValue: s.metrics.woundLostValue,
    woundSpills: s.metrics.woundSpills,
    tremorBonusValue: s.metrics.tremorBonusValue,
    rescues: s.metrics.rescues,
    rescueNightField: s.metrics.rescueNightField,
    rescueDaySiege: s.metrics.rescueDaySiege,
    rescueInBase: s.metrics.rescueInBase,
    rescueByCaveIn: s.metrics.rescueByCaveIn,
    rescueFees: s.metrics.rescueFees,
    rescueLostValue: s.metrics.rescueLostValue,
    corridorReliefTicks: s.metrics.corridorReliefTicks,
    laneReliefTicks: s.metrics.laneReliefTicks,
    killBonusValue: s.metrics.killBonusValue,
    rescueDownTicks: s.metrics.rescueDownTicks,
    rescueSkippedTicks: s.metrics.rescueSkippedTicks,
    minMoney: s.metrics.minMoney,
    rescueHomeDamage: s.metrics.rescueHomeDamage,
    homeFallByRescue: s.metrics.homeFallByRescue,
    duskTicks: s.metrics.duskTicks,
    maxTremor: s.metrics.maxTremor,
    braceLv: s.shop.find((it) => it.id === 'brace')?.level ?? 0,
    armorLv: s.player.armorLv,
    vitalityLv: s.shop.find((it) => it.id === 'vitality')?.level ?? 0,
    offenseLv: s.shop.find((it) => it.id === 'offense')?.level ?? 0,
    grits: s.metrics.grits,
    gritRefills: s.metrics.gritRefills,
    gritCatches: s.metrics.gritCatches,
    overCautionTicks: s.metrics.overCautionTicks,
    coverKeptValue: s.metrics.coverKeptValue,
    banks: s.metrics.banks,
    bankTremorSum: Math.round(s.metrics.bankTremorSum),
    rescueCargoAtFall: s.metrics.rescueCargoAtFall,
    fieldDamageTaken: Math.round(s.metrics.fieldDamageTaken),
    bountyCarried: s.metrics.bountyCarried,
    riftsOpened: s.metrics.riftsOpened,
    riftsMined: s.metrics.riftsMined,
    riftsClosed: s.metrics.riftsClosed,
    riftValue: s.metrics.riftValue,
    riftValueBanked: s.metrics.riftValueBanked,
    riftRelief: s.metrics.riftRelief,
    riftWindowTicks: s.metrics.riftWindowTicks,
    riftBlockedTicks: s.metrics.riftBlockedTicks,
    homeFell: s.loseReason === 'homeDestroyed',
    propsBuilt: s.metrics.propsBuilt,
    propsBroken: s.metrics.propsBroken,
    propSpent: s.metrics.propSpent,
    propSupportedTicks: s.metrics.propSupportedTicks,
    restCommits: s.metrics.restCommits,
    riftCommits: s.metrics.riftCommits,
    cautionCross,
    reasons: { ...bot.reasons },
    restTicks: bot.rests,
    healTicks: bot.heals,
    departWaitTicks: bot.departWaits,
    propHealed: Math.round(s.metrics.propHealed),
    soundBanks: s.metrics.soundBanks,
    soundBonusValue: s.metrics.soundBonusValue,
    carryStarts: s.metrics.carryStarts,
    carryStartSum: s.metrics.carryStartSum,
    carryEarned: s.metrics.carryEarned,
    shedTremor: s.metrics.shedTremor,
    shieldAbsorbed: s.metrics.shieldAbsorbed,
    mendToShield: s.metrics.mendToShield,
    tripLens: s.metrics.tripLens,
    packedMade: s.metrics.packedMade,
    packedLost: s.metrics.packedLost,
    packedTicks: s.metrics.packedTicks,
    packCapTicks: s.metrics.packCapTicks,
    packCaveSaved: s.metrics.packCaveSaved,
    packReliefTicks: s.metrics.packReliefTicks,
    windups: s.metrics.windups,
    windupHits: s.metrics.windupHits,
    windupDamage: Math.round(s.metrics.windupDamage),
    whiffs: s.metrics.whiffs,
    dodges: bot.dodges,
    runs: s.metrics.runs,
    greedyStart,
    greedyTremor,
    greedyCargo,
    greedyFallTicks,
    greedyGritTicks,
    greedyCargoAtFall,
    score: s.metrics.score,
  };
}

/** 049: 一括実行（headless/run049.ts）から塔の樋のボットの設定を変える */
export function setBot049(o: { noTrough?: boolean; betStyle?: BetStyle | null; segValue?: number; rangeValue?: number }): void {
  if (o.rangeValue !== undefined) RANGE_VALUE = o.rangeValue;
  if (o.noTrough !== undefined) TROUGH_BOT = !o.noTrough;
  if (o.betStyle !== undefined) BET_STYLE = o.betStyle;
  if (o.segValue !== undefined) SEG_VALUE = o.segValue;
}
export { runOne };
// ---- CLI ----（026: ブラウザ実プレイ用にesbuildでバンドルする時は実行しない）
const isMain = typeof process !== 'undefined' && !!process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('headless/simulate.ts');
if (isMain) {
const args = process.argv.slice(2);
function argVal(name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}
// 026新規: --resource fuel で024と同じ燃料版（対照群）を走らせる。既定は揺れ版
RESOURCE = argVal('resource') === 'fuel' ? 'fuel' : 'tremor';
// 026新規: --returnAt N で遠征の帰還判断を固定閾値にする（揺れ版: 帰着線の揺れ≥N、燃料版: 燃料≤帰還推定燃料+N）
RETURN_AT = argVal('returnAt') !== undefined ? Number(argVal('returnAt')) : null;
// v2新規: --delay N で帰還の反応遅延、--tune key=value[,key=value] で揺れ版の調整値（core TUNE）を上書きする
RETURN_DELAY = Number(argVal('delay') ?? 0);
DELAY_FROM = (['reset', 'first'] as const).find((v) => v === argVal('delayFrom')) ?? 'sum';
// 028新規: --preset 026 で026 v0.3.0と同じ規則（救助は朝まで手当て＋その日の稼ぎの半分、凸の被ダメージ・防具・踏ん張り・多芸の代償なし）
const PRESET = argVal('preset') ?? null;
if (PRESET === '026') Object.assign(TUNE, PRESET_026);
else if (PRESET === '028') Object.assign(TUNE, PRESET_028);
// 032新規: --preset 030 で030 v0.3.0と同じ規則（支柱なし・歩いても回廊で下がる・宣言なし）。ボットの帰還線は030のまま
else if (PRESET === '030') Object.assign(TUNE, PRESET_030);
// 034新規: --preset 032 で032 v0.3.0と同じ規則（余熱・揺れの盾・癒しは盾へなし、無傷の帰還1.5）。ボットの帰還線は032のまま
else if (PRESET === '032') Object.assign(TUNE, PRESET_032);
// 036新規: --preset 034 で034 v0.3.0と同じ規則（固め・走るなし）。ボットの帰還線は034のまま
else if (PRESET === '034') Object.assign(TUNE, PRESET_034);
// 036 2回目: --preset v1 で036 v0.1.0の固め（揺れ×0.1・上限40の崖）
else if (PRESET === 'v1') Object.assign(TUNE, PRESET_V1);
// 039 2回目: --preset 038 で038 v0.3.0と同じ回復と救助（a/b/cを無効）、ボットは拠点で待たない
else if (PRESET === '038') Object.assign(TUNE, PRESET_038);
// 041新規: --preset 039 で039 v0.3.0と同じ規則（(a)(b)あり・地盤は全部土＝上限4・梁は壁にならない）。ボットも039のまま
else if (PRESET === '039') Object.assign(TUNE, PRESET_039);
// 043新規: --preset 041 で041 v0.3.0と同じ規則（帯なし・梁の組の上限なし・塔を叩かない）
else if (PRESET === '041') Object.assign(TUNE, PRESET_041);
// 045新規: --preset 043 で043 v0.3.0と同じ規則（雨なし）。ボットも 043 のまま（雨なしでは雨を読む手は動かない）
else if (PRESET === '043') Object.assign(TUNE, PRESET_043);
// 047新規: --preset 045 で045 v0.3.0と同じ規則（樋なし・雨の道あり）。ボットも 045 のまま（樋の手は動かない）
else if (PRESET === '045') Object.assign(TUNE, PRESET_045);
// 047 3回目: --preset 047v2 で047 v0.2.0と同じ規則（雨の確率 0.75）
else if (PRESET === '047v2') Object.assign(TUNE, PRESET_047V2);
// 049新規: --preset 047 で047 v0.3.0と同じ規則（遠征の樋・雨が見える）。ボットも 047 のまま（塔の樋の手は動かない）
else if (PRESET === '047') Object.assign(TUNE, PRESET_047);
else if (PRESET === '049v1') Object.assign(TUNE, PRESET_049V1);
else if (PRESET === '049v2') Object.assign(TUNE, PRESET_049V2);
else if (PRESET !== null) throw new Error(`unknown preset: ${PRESET}`);
// 030新規: --ignoreRifts でボットが割れ目を見ない（割れ目は開くが取らない）、--riftSlack N で割れ目を追う余裕
RIFT_CHASE = !args.includes('--ignoreRifts');
RIFT_SLACK = Number(argVal('riftSlack') ?? 10);
BOT_RUN = !args.includes('--noRun');
BOT_FIX = !args.includes('--bot034');
BOT_READ = !args.includes('--noRead');
READ_LAG = Number(argVal('readLag') ?? 3);
DEPART_HP = Number(argVal('departHp') ?? (PRESET === '038' ? 0 : 0.7));
DEPART_REL = Number(argVal('departRel') ?? 0);
P02_FENCE = Number(argVal('p02Fence') ?? (PRESET === null || PRESET === '041' || PRESET === '043' || PRESET === '045' || PRESET === '047v2' || PRESET === '047' || PRESET === '049v1' || PRESET === '049v2' ? 4 : 0));
P02_SHIFT = argVal('p02Shift') !== '0';
NO_UNBEAM = args.includes('--noUnbeam');
// 045: --weather none|rain|hidden（既定 rain＝雨が見える）、--noRainRead で雨の道を読まない、--rainCover N で rain が支えを選ぶ段の下限
{
  const w = argVal('weather');
  if (w === 'none') TUNE.weather = 0;
  else if (w === 'rain') TUNE.weather = 1;
  else if (w === 'hidden') TUNE.weather = 2;
  else if (w === 'odds') TUNE.weather = 3;
  else if (w !== undefined) throw new Error(`unknown --weather: ${w}`);
}
RAIN_READ = !args.includes('--noRainRead');
{
  const bs = argVal('betStyle');
  if (bs !== undefined && bs !== 'ev' && bs !== 'strong' && bs !== 'even') throw new Error(`unknown --betStyle: ${bs}`);
  BET_STYLE = (bs as BetStyle | undefined) ?? null;
}
SEG_VALUE = Number(argVal('segValue') ?? SEG_VALUE);
RANGE_VALUE = Number(argVal('rangeValue') ?? RANGE_VALUE);
TROUGH_BOT = !args.includes('--noTrough');
{
  const hb = argVal('hiddenBet') ?? 'split';
  if (hb !== 'split' && hb !== 'none') throw new Error(`unknown --hiddenBet: ${hb}`);
  HIDDEN_BET = hb;
}
WET_SEARCH = Number(argVal('wetSearch') ?? WET_SEARCH);
WET_DETOUR = Number(argVal('wetDetour') ?? WET_DETOUR);
TROUGH_PROTECT = (argVal('troughProtect') ?? 'off') !== 'off';
{
  const td = argVal('troughDepart') ?? 'wet';
  if (td !== 'on' && td !== 'wet' && td !== 'off') throw new Error(`unknown --troughDepart: ${td}`);
  TROUGH_DEPART = td;
}
// `--bot047v1` で v0.1.0 のボット（樋の壁を残す・今夜の雨の帯へ寄って出る・trough はいつでも戻る）
if (args.includes('--bot047v1')) {
  TROUGH_PROTECT = true;
  TROUGH_DEPART = 'on';
  WET_DETOUR = 0;
}
{
  const tr = argVal('troughReserve') ?? 'all';
  if (tr !== 'all' && tr !== 'one' && tr !== 'none') throw new Error(`unknown --troughReserve: ${tr}`);
  TROUGH_RESERVE = tr;
}
{
  const m = argVal('rainRead') ?? 'wet';
  if (m !== 'full' && m !== 'lane' && m !== 'wet') throw new Error(`unknown --rainRead: ${m}`);
  RAIN_MODE = m;
}
RAIN_RET_CARGO = Number(argVal('rainRetCargo') ?? RAIN_RET_CARGO);
RAIN_COVER_MIN = Number(argVal('rainCover') ?? RAIN_COVER_MIN);
UNBEAM_GATE = args.includes('--unbeamGate') && (PRESET === null || PRESET === '043' || PRESET === '045' || PRESET === '047v2' || PRESET === '047' || PRESET === '049v1' || PRESET === '049v2');
// `--preset 026/028`では帰還線をその版のまま（028と全フィールド一致させる）
if ((PRESET !== null && PRESET !== '030' && PRESET !== '032' && PRESET !== '034' && PRESET !== 'v1' && PRESET !== '038' && PRESET !== '039' && PRESET !== '041' && PRESET !== '043' && PRESET !== '045' && PRESET !== '047v2' && PRESET !== '047' && PRESET !== '049v1' && PRESET !== '049v2') || argVal('lines') === 'none') for (const k of Object.keys(BOT_LINES)) delete BOT_LINES[k];
const propsArg = argVal('props');
if (propsArg === 'none' || propsArg === 'all' || propsArg === 'auto') PROPS_DEFAULT = propsArg;
else if (propsArg !== undefined) throw new Error(`unknown --props: ${propsArg}`);
for (const kv of (argVal('lines') ?? '').split(',').filter((x) => x && x !== 'none')) {
  const [k, v] = kv.split('=');
  BOT_LINES[k] = Number(v);
}
CAREFUL_LINE = argVal('carefulLine') !== undefined ? argVal('carefulLine') !== '0' : PRESET !== '026';
GREEDY_AT = argVal('greedy') !== undefined ? Number(argVal('greedy')) : null;
LINE_REL = Number(argVal('lineRel') ?? 1);
for (const kv of (argVal('hp') ?? '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('=');
  if (!(k in HP_RETREAT_THRESHOLD)) throw new Error(`unknown strategy for --hp: ${k}`);
  HP_RETREAT_THRESHOLD[k as Strategy] = Number(v);
}
for (const kv of (argVal('tune') ?? '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('=');
  if (!(k in TUNE)) throw new Error(`unknown tune key: ${k}`);
  (TUNE as Record<string, number>)[k] = Number(v);
}
// 024新規: '1..40' の範囲指定にも対応（カンマ区切りと併用可）
const seeds = (argVal('seeds') ?? '1,2,3,4,5').split(',').flatMap((part) => {
  const m = part.match(/^(\d+)\.\.(\d+)$/);
  if (!m) return [Number(part)];
  const out: number[] = [];
  for (let i = Number(m[1]); i <= Number(m[2]); i++) out.push(i);
  return out;
});
const maxTicks = Number(argVal('maxTicks') ?? 20000);
// --strategies p01,p02 のように指定すると、擬似実プレイのペルソナ再現ボットを直接
// ヘッドライン実行できる（デフォルトはこれまで通りcautious/pusherの2種のみ）
const strategiesArg = argVal('strategies');
const strategies: string[] = strategiesArg
  ? strategiesArg.split(',').filter((s) => ALL_STRATEGIES.includes(s.replace(/\+R$/, '').replace(/[+-]P$/, '') as Strategy))
  : ['wall', 'spire', 'weave'];

// --quiet で個別ランのJSON行を省き、サマリ行だけを出す（024新規、40シード×多戦略の比較用）
const quiet = args.includes('--quiet');
function printDetail(strategy: string, results: RunResult[]): void {
  const avg = (f: (r: RunResult) => number) => (results.reduce((a, r) => a + f(r), 0) / results.length).toFixed(1);
  const homeDeaths = results.filter((r) => r.loseReason === 'homeDestroyed').length;
  const hpDeaths = results.filter((r) => r.loseReason === 'playerHp').length;
  const deadResults = results.filter((r) => r.deathPhaseCore !== 'none');
  const phaseCount = (p: DeathPhase) => deadResults.filter((r) => r.deathPhaseCore === p).length;
  console.log(
    `# ${strategy} tower: avgRaiseLevels=${avg((r) => r.raiseLevels)} avgMaxTowerHeight=${avg((r) => r.maxTowerHeight)} avgBeams=${avg((r) => r.beamsBuilt)} avgFirstBeamTick=${avg((r) => (r.firstBeamTick < 0 ? 0 : r.firstBeamTick))} beamedRuns=${results.filter((r) => r.beamsBuilt > 0).length} avgTowerWorkTicks=${avg((r) => r.towerWorkTicks)} avgCollapses=${avg((r) => r.towerCollapses)} avgCascade=${avg((r) => r.cascadeCollapses)} avgSegmentsLost=${avg((r) => r.segmentsLost)} avgFallDamage=${avg((r) => r.fallDamage)} avgTallShots=${avg((r) => r.tallShots)} avgWovenTicks=${avg((r) => r.wovenCorridorTicks)}`,
    );
  const reach = (f: (r: RunResult) => number) => {
    const hit = results.filter((r) => f(r) >= 0);
    return hit.length === 0 ? '-' : `${(hit.reduce((a, r) => a + f(r), 0) / hit.length).toFixed(0)}(${hit.length})`;
  };
  console.log(
    `# ${strategy} v2: avgCoverShots=${avg((r) => r.coverShots)} avgCoverKills=${avg((r) => r.coverKills)} avgLureHits=${avg((r) => r.lureHits)} avgBeamsLost=${avg((r) => r.beamsLost)} avgLuredRaiders=${avg((r) => r.luredRaiders)} avgNightFieldDamage=${avg((r) => r.nightFieldDamage)} avgTowersLost=${avg((r) => r.towersLost)} avgHeightLost=${avg((r) => r.heightLostToRaids)} tickToH4=${reach((r) => r.tickToH4)} tickToH8=${reach((r) => r.tickToH8)} tickToH12=${reach((r) => r.tickToH12)} deadSeeds=[${results.filter((r) => r.over && !r.won).map((r) => r.seed).join(',')}]`,
  );
  console.log(
    `# ${strategy} quake: deaths=${hpDeaths}/${results.length} runsWithRescue=${results.filter((r) => r.rescues > 0).length}/${results.length} avgRescues=${avg((r) => r.rescues)} rescueWhere(nightField:${results.reduce((a, r) => a + r.rescueNightField, 0)}/daySiege:${results.reduce((a, r) => a + r.rescueDaySiege, 0)}/inBase:${results.reduce((a, r) => a + r.rescueInBase, 0)}/byCaveIn:${results.reduce((a, r) => a + r.rescueByCaveIn, 0)}) avgCaveIns=${avg((r) => r.caveIns)} avgCaveInDamage=${avg((r) => r.caveInDamage)} avgCaveInLost=${avg((r) => r.caveInLostValue)} avgTremorBonus=${avg((r) => r.tremorBonusValue)} avgRescueFees=${avg((r) => r.rescueFees)} avgRescueLost=${avg((r) => r.rescueLostValue)} avgCorridorRelief=${avg((r) => r.corridorReliefTicks)} avgDuskTicks=${avg((r) => r.duskTicks)} avgMaxTremor=${avg((r) => r.maxTremor)} avgBraceLv=${avg((r) => r.braceLv)} avgFuelEmptyTicks=${avg((r) => r.fuelEmptyTicks)}`,
  );
  console.log(
    `# ${strategy} quake2: avgKillBonus=${avg((r) => r.killBonusValue)} avgLaneRelief=${avg((r) => r.laneReliefTicks)} avgRescueDown=${avg((r) => r.rescueDownTicks)} avgRescueSkipped=${avg((r) => r.rescueSkippedTicks)} debtRuns=${results.filter((r) => r.minMoney < 0).length}/${results.length} avgMinMoney=${avg((r) => r.minMoney)} avgRescueHomeDmg=${avg((r) => r.rescueHomeDamage)} homeFalls=${homeDeaths}/${results.length} homeFallByRescue=${results.filter((r) => r.homeFallByRescue).length}`,
  );
  console.log(
    `# ${strategy} summary: avgScore=${avg((r) => r.score)} avgMoneyEarned=${avg((r) => r.moneyEarned)} avgMaxDistance=${avg((r) => r.maxDistance)} avgOreMined=${avg((r) => r.oreMined)} avgKills=${avg((r) => r.kills)} avgUpgradesBought=${avg((r) => r.upgradesBought)} avgOutposts=${avg((r) => r.outpostsBuilt)} avgBarricadesBuilt=${avg((r) => r.barricadesBuilt)} avgTurretsBuilt=${avg((r) => r.turretsBuilt)} avgTurretsLost=${avg((r) => r.turretsLost)} avgTurretKills=${avg((r) => r.turretKills)} avgTurretDmg=${avg((r) => r.turretDamageDealt)} shieldedShotRatio=${(results.reduce((a, r) => a + r.turretShieldedShots, 0) / Math.max(1, results.reduce((a, r) => a + r.turretShots, 0))).toFixed(3)} turretLossRate=${(results.reduce((a, r) => a + r.turretsLost, 0) / Math.max(1, results.reduce((a, r) => a + r.turretsBuilt, 0))).toFixed(3)} avgTrips=${avg((r) => r.tripsToHome)} avgNightsSurvived=${avg((r) => r.nightsSurvived)} avgOutpostsLost=${avg((r) => r.outpostsLost)} avgRaidersKilled=${avg((r) => r.raidersKilled)} avgBaseDamageTaken=${avg((r) => r.baseDamageTaken)} avgBasedefenseLv=${avg((r) => r.basedefenseLv)} avgScannerLv=${avg((r) => r.scannerLv)} avgChargeLv=${avg((r) => r.chargeLv)} avgResonanceTriggers=${avg((r) => r.resonanceTriggers)} avgResonanceBonusOre=${avg((r) => r.resonanceBonusOre)} avgAppraisalLv=${avg((r) => r.appraisalLv)} avgObstaclesBuilt=${avg((r) => r.obstaclesBuilt)} avgQuality=${(results.reduce((a, r) => a + r.avgQuality, 0) / results.length).toFixed(3)} avgTurretQuality=${(results.filter((r) => r.turretsBuilt > 0).reduce((a, r) => a + r.avgTurretQuality, 0) / Math.max(1, results.filter((r) => r.turretsBuilt > 0).length)).toFixed(3)} avgInformedPlacements=${avg((r) => r.informedPlacements)} avgLinkedPlacements=${avg((r) => r.linkedPlacements)} avgLinkSavedDamage=${avg((r) => r.linkSavedDamage)} avgBarricadesLost=${avg((r) => r.barricadesLost)} avgCombatRiskEsc=${avg((r) => r.combatRiskEscalations)} avgMiningRiskEsc=${avg((r) => r.miningRiskEscalations)} avgRaidRiskEsc=${avg((r) => r.raidRiskEscalations)} avgForecastRiskEsc=${avg((r) => r.forecastRiskEscalations)} avgReturnRiskEsc=${avg((r) => r.returnRiskEscalations)} avgPatrolFuelSavedTicks=${avg((r) => r.patrolFuelSavedTicks)} deaths=${results.filter((r) => r.over && !r.won).length}/${results.length}(hp:${hpDeaths}/home:${homeDeaths}) deathPhase(nightField:${phaseCount('night-field')}/daySiege:${phaseCount('day-siege')}/inBase:${phaseCount('in-base')} of ${deadResults.length}) wins=${results.filter((r) => r.won).length}/${results.length}`,
  );
}

// ---- 028新規: 要約表・対比較・掃引 ----
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
function runSet(strategy: string, seedList: number[], returnAt: number | null): RunResult[] {
  const saved = RETURN_AT;
  RETURN_AT = returnAt;
  const rs = seedList.map((sd) => runOne(sd, strategy, maxTicks));
  RETURN_AT = saved;
  return rs;
}
function briefRow(strategy: string, rs: RunResult[]): Record<string, number | string> {
  const f = (g: (r: RunResult) => number, d = 0) => +mean(rs.map(g)).toFixed(d);
  const fell = rs.reduce((a, r) => a + r.rescueCargoAtFall, 0);
  return {
    name: strategy,
    score: f((r) => r.score),
    earned: f((r) => r.moneyEarned),
    rescues: f((r) => r.rescues, 2),
    rescueRuns: rs.filter((r) => r.rescues > 0).length,
    lostCargo: f((r) => r.rescueLostValue),
    kept: f((r) => r.coverKeptValue),
    keptShare: fell > 0 ? +(rs.reduce((a, r) => a + r.coverKeptValue, 0) / fell).toFixed(2) : 0,
    caveIns: f((r) => r.caveIns, 1),
    bankT: +(rs.reduce((a, r) => a + r.bankTremorSum, 0) / Math.max(1, rs.reduce((a, r) => a + r.banks, 0))).toFixed(1),
    grits: f((r) => r.grits, 2),
    refills: f((r) => r.gritRefills, 2),
    catches: f((r) => r.gritCatches, 2),
    overLineSec: f((r) => r.overCautionTicks / 10, 0),
    bonus: f((r) => r.tremorBonusValue),
    bounty: f((r) => r.bountyCarried),
    rifts: `${f((r) => r.riftsOpened, 1)}/${f((r) => r.riftsMined, 1)}`,
    pack: `${f((r) => r.packedMade)}/${f((r) => r.packedLost)}`,
    packSec: f((r) => r.packedTicks / 10),
    capSec: f((r) => r.packCapTicks / 10),
    caveSaved: f((r) => r.packCaveSaved, 2),
    runs: f((r) => r.runs),
    riftShare: +(rs.reduce((a, r) => a + r.riftValueBanked, 0) / Math.max(1, rs.reduce((a, r) => a + r.moneyEarned, 0))).toFixed(3),
    fieldDmg: f((r) => r.fieldDamageTaken),
    turrets: f((r) => r.turretsBuilt, 1),
    'arm/vit/off': `${f((r) => r.armorLv, 1)}/${f((r) => r.vitalityLv, 1)}/${f((r) => r.offenseLv, 1)}`,
    baseDmg: f((r) => r.baseDamageTaken),
    homeFell: rs.filter((r) => r.homeFell).length,
    props: `${f((r) => r.propsBuilt, 1)}/${f((r) => r.propsBroken, 1)}`,
    propSpent: f((r) => r.propSpent),
    cross: f((r) => r.cautionCross, 1),
    crossPerBank: +(rs.reduce((a, r) => a + r.cautionCross, 0) / Math.max(1, rs.reduce((a, r) => a + r.banks, 0))).toFixed(2),
    commits: `${f((r) => r.restCommits, 1)}/${f((r) => r.riftCommits, 1)}`,
    // 2回目: 遠征を終えた理由（帰還線/HP/積荷/宣言、1ランあたり）と休む型の休んだ秒
    ret: `${f((r) => r.reasons.line, 1)}/${f((r) => r.reasons.hp, 1)}/${f((r) => r.reasons.cargo, 1)}/${f((r) => r.reasons.commit, 1)}`,
    restSec: f((r) => r.restTicks / 10, 1),
    heal: `${f((r) => r.healTicks / 10, 0)}s/${f((r) => r.propHealed, 0)}hp`,
    // 3回目: 無傷の帰還（回数/上乗せ、1ランあたり）
    sound: `${f((r) => r.soundBanks, 1)}/${f((r) => r.soundBonusValue, 0)}`,
    // 034: 余熱（余熱で始めた遠征の数/平均の初期値/持ち越しで上乗せされた売値）・盾（捨てた揺れ/吸ったダメージ/盾に回した回復）・昼の遠征の長さ（中央値秒/10秒未満の割合）
    carry: `${f((r) => r.carryStarts, 1)}/${(rs.reduce((a, r) => a + r.carryStartSum, 0) / Math.max(1, rs.reduce((a, r) => a + r.carryStarts, 0))).toFixed(1)}/${f((r) => r.carryEarned, 0)}`,
    shield: `${f((r) => r.shedTremor, 0)}/${f((r) => r.shieldAbsorbed, 0)}/${f((r) => r.mendToShield, 0)}`,
    tripSec: tripStat(rs),
  };
}
function tripStat(rs: RunResult[]): string {
  const all = rs.flatMap((r) => r.tripLens).sort((a, b) => a - b);
  if (!all.length) return '-';
  const med = all[Math.floor(all.length / 2)] / 10;
  const short = all.filter((x) => x < 100).length / all.length;
  return `${med.toFixed(1)}/${short.toFixed(2)}`;
}
/**
 * 041新規（040 の要約を移植）: 1つの条件（セル）の要約。wins＝シード別に過半数で勝つ相手の数、
 * 全勝＝他の全員に過半数で勝つ型、1〜2位の差＝(1位−2位)÷|1位|、大差の全勝＝全勝かつ差が BIG_GAP 以上、
 * 接戦＝差が BIG_GAP 以内。1行の JSON（{cell:...}）を出すので、headless/cells.mjs で複数セルを集計できる
 */
const BIG_GAP = 0.03;
function cellSummary(label: string, names: string[], all: Record<string, RunResult[]>): void {
  const n = all[names[0]].length;
  const beats = (a: string, b: string) => all[a].filter((r, i) => r.score > all[b][i].score).length > n / 2;
  const rows = names
    .map((a) => {
      const rs = all[a];
      const f = (g: (r: RunResult) => number, d = 1) => +mean(rs.map(g)).toFixed(d);
      return {
        name: a,
        score: f((r) => r.score, 0),
        wins: names.filter((b) => b !== a && beats(a, b)).length,
        beatenBy: names.filter((b) => b !== a && beats(b, a)),
        collapses: f((r) => r.towerCollapses, 2),
        beams: f((r) => r.beamsBuilt),
        beamsLost: f((r) => r.beamsLost),
        holds: f((r) => r.beamHolds),
        wallHits: f((r) => r.beamWallHits),
        heldSec: f((r) => r.beamHeldTicks / 10, 0),
        baseDmg: f((r) => r.baseDamageTaken, 0),
        plunder: f((r) => r.raidPlunder, 0),
        stakesBroken: f((r) => r.stakesBroken ?? 0),
        plunderAway: f((r) => r.raidPlunderAway ?? 0),
        hEnd: f((r) => r.towerHeightEnd, 2),
        limit: f((r) => r.towerSlenderEnd, 2),
        rescues: f((r) => r.rescues, 2),
        // 043: 架け替え・帯
        unbeams: f((r) => r.unbeams ?? 0),
        bareNights: f((r) => r.unbeamBareNights ?? 0, 2),
        faced: +(rs.reduce((a, r) => a + (r.facedNights ?? 0), 0) / Math.max(1, rs.reduce((a, r) => a + (r.sideBaseNights ?? 0), 0))).toFixed(2),
        razed: f((r) => r.segmentsRazed ?? 0),
        towerHits: f((r) => r.towerHitsTaken ?? 0),
        band: +(rs.reduce((a, r) => a + (r.bandArrivals ?? 0), 0) / Math.max(1, rs.reduce((a, r) => a + (r.raidArrivals ?? 0), 0))).toFixed(2),
        trip: tripStat(rs),
        // 045: 雨
        rainLost: f((r) => r.rainLost ?? 0),
        rainBreaks: f((r) => r.rainBreaks ?? 0, 2),
        wallMiss: f((r) => r.wallMissNights ?? 0, 2),
        coverMiss: f((r) => r.coverMissNights ?? 0, 2),
        chose: f((r) => r.choseNights ?? 0, 2),
        both: f((r) => r.bothNights ?? 0, 2),
        rainSlow: f((r) => r.rainSlowTicks ?? 0, 0),
        rainDigSlow: f((r) => r.rainDigSlowTicks ?? 0, 0),
        rainOre: f((r) => r.rainOreValue ?? 0, 0),
        rainRet: f((r) => r.rainReturns ?? 0, 2),
        rainDep: f((r) => r.rainDeparts ?? 0, 1),
        // 047: 樋
        trough: f((r) => r.troughsPlaced ?? 0, 1),
        hit: f((r) => r.troughsHit ?? 0, 1),
        wetMined: f((r) => r.wetMined ?? 0, 1),
        wetV: f((r) => r.wetValue ?? 0, 0),
        wetTrem: f((r) => r.rainTremorAdded ?? 0, 0),
      };
    })
    .sort((a, b) => b.score - a.score);
  const gap = rows.length > 1 ? (rows[0].score - rows[1].score) / Math.max(1, Math.abs(rows[0].score)) : 0;
  const sweep = rows.find((r) => r.wins === names.length - 1)?.name ?? null;
  const bareBeats = names.includes('bare') ? names.filter((b) => b !== 'bare' && beats('bare', b)) : [];
  const cell = { label, seeds: n, top: rows[0].name, second: rows[1]?.name ?? null, gap: +gap.toFixed(4), sweep, bigSweep: sweep !== null && sweep === rows[0].name && gap >= BIG_GAP, close: gap < BIG_GAP, bareBeats, rows };
  console.log(`\n■ ${label}（${n}シード） 1位=${cell.top} 2位=${cell.second} 1〜2位の差=${(gap * 100).toFixed(1)}% 全勝=${sweep ?? 'なし'}${cell.bigSweep ? '（大差）' : ''} bareが勝ち越す相手=${bareBeats.length ? bareBeats.join(',') : '0'}`);
  console.table(rows.map((r) => ({ ...r, beatenBy: r.beatenBy.join(',') })));
  console.log(JSON.stringify({ cell }));
}
function pairTable(names: string[], all: Record<string, RunResult[]>, n: number): void {
  const table: Record<string, Record<string, string>> = {};
  for (const a of names) {
    table[a] = {};
    for (const b of names) {
      if (a === b) {
        table[a][b] = '-';
        continue;
      }
      let w = 0;
      let t = 0;
      all[a].forEach((r, i) => {
        const o = all[b][i].score;
        if (r.score > o) w++;
        else if (r.score === o) t++;
      });
      table[a][b] = t ? `${w}(${t})` : `${w}`;
    }
  }
  console.log(`対比較: 行が列に勝ったシード数（括弧は同点）/ ${n}シード`);
  console.table(table);
  console.log(JSON.stringify({ pairs: table }));
  console.table(
    names.map((a) => ({
      name: a,
      beats: names.filter((b) => b !== a && Number(table[a][b].split('(')[0]) > n / 2).join(',') || '（なし）',
      beatenBy: names.filter((b) => b !== a && Number(table[b][a].split('(')[0]) > n / 2).join(',') || '（なし）',
    })),
  );
}

console.log(`# Propvent headless simulation (resource=${RESOURCE}${PRESET ? ` preset=${PRESET}` : ''}${RETURN_AT !== null ? ` returnAt=${RETURN_AT}` : ''}${RETURN_DELAY > 0 ? ` delay=${RETURN_DELAY}` : ''}${GREEDY_AT !== null ? ` greedy=${GREEDY_AT}` : ''}${RESOURCE === 'tremor' ? ` tune=${JSON.stringify(TUNE)}` : ''}, field ${FIELD_WIDTH}x${LANE_COUNT}, maxTicks=${maxTicks}, seeds=${seeds[0]}..${seeds[seeds.length - 1]}(${seeds.length}))`);
const Ts = (argVal('Ts') ?? '30,45,60,75').split(',').map(Number);
const half = Math.floor(seeds.length / 2);
if (args.includes('--sweepAll')) {
  // 帰還の固定閾値（帰着線の揺れ≥T）の掃引。最良（全体・前半・後半）を出す
  const rows = [];
  for (const strategy of strategies) {
    const row: Record<string, number | string> = { name: strategy };
    let best = { T: 0, v: -Infinity };
    let bestA = { T: 0, v: -Infinity };
    let bestB = { T: 0, v: -Infinity };
    for (const T of Ts) {
      const rs = runSet(strategy, seeds, T);
      const v = mean(rs.map((r) => r.score));
      const a = mean(rs.slice(0, half).map((r) => r.score));
      const b = mean(rs.slice(half).map((r) => r.score));
      row[`T${T}`] = Math.round(v);
      row[`R${T}`] = +mean(rs.map((r) => r.rescues)).toFixed(2);
      if (v > best.v) best = { T, v };
      if (a > bestA.v) bestA = { T, v: a };
      if (b > bestB.v) bestB = { T, v: b };
    }
    row.best = `${best.T}(${bestA.T}/${bestB.T})`;
    rows.push(row);
    console.log(JSON.stringify({ sweepRow: row }));
  }
  console.table(rows);
} else if (args.includes('--bestPairs')) {
  // 前半シードで戦略ごとに最良の閾値を選び、後半シード（ホールドアウト）で全組を対比較する（027 v2）
  const train = seeds.slice(0, half);
  const test = seeds.slice(half);
  const chosen: Record<string, RunResult[]> = {};
  const rows = [];
  for (const strategy of strategies) {
    let best = { T: 0, v: -Infinity };
    for (const T of Ts) {
      const v = mean(runSet(strategy, train, T).map((r) => r.score));
      if (v > best.v) best = { T, v };
    }
    chosen[strategy] = runSet(strategy, test, best.T);
    rows.push({ name: strategy, bestT: best.T, train: Math.round(best.v), test: Math.round(mean(chosen[strategy].map((r) => r.score))) });
  }
  console.table(rows);
  pairTable(strategies, chosen, test.length);
} else {
  const all: Record<string, RunResult[]> = {};
  for (const strategy of strategies) {
    const results: RunResult[] = [];
    for (const seed of seeds) {
      const r = runOne(seed, strategy, maxTicks);
      results.push(r);
      if (!quiet) console.log(JSON.stringify(r));
    }
    all[strategy] = results;
    if (!args.includes('--brief')) printDetail(strategy, results);
  }
  const rows = strategies.map((st) => briefRow(st, all[st]));
  console.table(rows);
  console.log(JSON.stringify({ brief: rows }));
  if (GREEDY_AT !== null) {
    const gr = strategies.map((st) => {
      const hit = all[st].filter((r) => r.greedyStart >= 0);
      const fell = hit.filter((r) => r.greedyFallTicks >= 0);
      const med = (xs: number[]) => {
        if (!xs.length) return -1;
        const ys = [...xs].sort((a, b) => a - b);
        return ys[Math.floor(ys.length / 2)];
      };
      const withCargo = fell.filter((r) => r.greedyCargo > 0);
      return {
        name: st,
        started: hit.length,
        startTremor: +mean(hit.map((r) => r.greedyTremor)).toFixed(0),
        fell: fell.length,
        fallSecMed: +(med(fell.map((r) => r.greedyFallTicks)) / 10).toFixed(1),
        fallSecMin: fell.length ? +(Math.min(...fell.map((r) => r.greedyFallTicks)) / 10).toFixed(1) : -1,
        fallSecMax: fell.length ? +(Math.max(...fell.map((r) => r.greedyFallTicks)) / 10).toFixed(1) : -1,
        gritSecMed: +(med(fell.filter((r) => r.greedyGritTicks >= 0).map((r) => r.greedyGritTicks)) / 10).toFixed(1),
        grits: fell.filter((r) => r.greedyGritTicks >= 0).length,
        cargoGrowth: withCargo.length ? +mean(withCargo.map((r) => r.greedyCargoAtFall / r.greedyCargo)).toFixed(2) : 0,
      };
    });
    console.log(`欲張り観察（tick${GREEDY_FROM}以降の昼、揺れ${GREEDY_AT}から帰らない）`);
    console.table(gr);
    console.log(JSON.stringify({ greedy: gr }));
  }
  if (args.includes('--pairs')) pairTable(strategies, all, seeds.length);
  if (args.includes('--cell')) cellSummary(argVal('cell') ?? 'cell', strategies, all);
}
}
