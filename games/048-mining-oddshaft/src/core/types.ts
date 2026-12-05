export const TILE = {
  FLOOR: 0,
  DIRT: 1,
  ROCK: 2,
  ORE_COPPER: 3,
  ORE_IRON: 4,
  ORE_GOLD: 5,
  ORE_CRYSTAL: 6,
  /** 最深部の核石。持ち帰るとクリア */
  CORE: 7,
  /** 029新規: 割れ目の鉱脈。揺れが注意線を越えている間だけ開き、数秒で閉じる（閉じると元の岩に戻る） */
  RIFT: 8,
  /** 046新規: 濡れた鉱脈。雨が降り出した時、雨の帯で前の日に掘った坑道の先に出る（その日の終わりに乾いて元の岩に戻る） */
  WET: 9,
} as const;
export type TileId = (typeof TILE)[keyof typeof TILE];

export type Dir = 'up' | 'down' | 'left' | 'right';

/** shop=地上（y=0）に居る。mine=地下。cleared=日数が尽きた（046: 核石を持ち帰ってもゲームは続く） */
export type Phase = 'shop' | 'mine' | 'cleared';

export type UpgradeId = 'drill' | 'hp' | 'brace' | 'capacity' | 'winch' | 'basket' | 'scaffold' | 'wedge';

export type Action =
  | { type: 'move'; dir: Dir; dash?: boolean }
  | { type: 'wait' }
  | { type: 'buy'; item: UpgradeId }
  /** 送り籠: 今の積荷を8割の値で地上へ送る（籠を下ろす振動で揺れ+10） */
  | { type: 'send' }
  /** 足場を今いるマスに据える（地下のみ。買って持っている足場が要る） */
  | { type: 'place' }
  /** 巻き上げ: 真上へ続く掘った縦穴を1tickで(1+巻き上げ機Lv)マス上る */
  | { type: 'hoist'; dash?: boolean }
  /** 046: 樋（とい）を今いるマス（雨の帯の坑道、深さ5以上）に据える。明日その帯に雨が降れば、樋のまわりの壁が濡れた鉱脈になる */
  | { type: 'trough' };

export interface ShopItemState {
  id: UpgradeId;
  name: string;
  desc: string;
  level: number;
  maxLevel: number;
  nextCost: number | null;
}

export interface Digging {
  x: number;
  y: number;
  remaining: number;
  total: number;
}

export interface CargoItem {
  tile: TileId;
  /** 掘った瞬間の揺れボーナス込みの売値 */
  value: number;
}

/** 落盤が起きた直後の表示用 */
export interface CaveInEvent {
  tick: number;
  damage: number;
  spilledUnits: number;
  spilledValue: number;
  rescued: boolean;
  /** 035 v0.3.0: この落盤で崩れた固めた坑道のマス数 */
  packedLost: number;
}

export interface Metrics {
  oreMined: number;
  moneyEarned: number;
  /** 揺れボーナスで上乗せされた売値の合計（実際に換金・送り籠で現金化できた分のみ） */
  tremorBonusEarned: number;
  maxDepth: number;
  upgradesBought: number;
  trips: number;
  caveIns: number;
  caveInDamage: number;
  spilledValue: number;
  /** HP0で地上へ引き上げられた回数（積荷全損＋救助費） */
  rescues: number;
  rescueFeesPaid: number;
  rescueLostValue: number;
  basketsSent: number;
  basketValue: number;
  /** 送り籠の振動で上がった揺れの合計 */
  basketTremor: number;
  /** 据えた足場の数と、足場の上で揺れが収まっていったtick数 */
  scaffoldsPlaced: number;
  restTicks: number;
  /** 足場の上で収まった揺れの合計 */
  restRelief: number;
  /** 持ち帰った（または送った）揺れの最大値。どこまで粘ったかの指標 */
  peakTremorBanked: number;
  /** v0.3.0: 核石を抱えて過ごしたtick・その間の落盤・核石を落とした（救助で失った）回数 */
  coreCarryTicks: number;
  coreCaveIns: number;
  coreLost: number;
  /** 029: 開いた割れ目の数・掘った割れ目の数・割れ目の鉱脈で現金化できた額・掘られずに閉じた数 */
  riftsOpened: number;
  riftsMined: number;
  riftValueBanked: number;
  riftsClosed: number;
  /** v0.3.0: 割れ目を掘って抜けた揺れの合計 */
  riftRelief: number;
  /** 029: 揺れが注意線を越えていたtick数（線の外で過ごした時間） */
  overLineTicks: number;
  /** 035: 固めた坑道になったマスの数（のべ）・落盤で崩れた数（のべ）・固めた坑道の上で過ごしたtick・それで抑えた揺れの合計 */
  packedMade: number;
  packedLost: number;
  packedTicks: number;
  packSaved: number;
  /** 035 v0.2.0: 固めた坑道を走った（1tickで2マス進んだ）回数 */
  glides: number;
  clearedTick: number | null;
  /** 046: 雨の日数・濡れた鉱脈が出た坑道の数・出た濡れた鉱石の数・掘った数・現金化した額・掘られずに乾いた数 */
  rainDays: number;
  wetTunnels: number;
  wetSpawned: number;
  wetMined: number;
  wetValueBanked: number;
  wetDried: number;
  /** 046: 雨の帯で遅れたtick（泥で足踏みした回数＋雨で増えた掘るtick） */
  rainSlowTicks: number;
  /** 046: 雨の日に、前の日に雨の帯で掘っていたマス数の合計（構えた量） */
  preppedCells: number;
  /** 046: 据えた樋の数・明日の雨に当たった樋の数・樋に使ったお金 */
  troughsPlaced: number;
  troughsHit: number;
  troughSpend: number;
  /** 046 v0.2.0: 雨の帯で送り籠を下ろして増えた揺れ */
  rainBasketTremor: number;
  /** 046 v0.3.0: 雨の帯（泥の中）で送り籠を下ろした回数 */
  basketsInRain: number;
  score: number;
}

/** 046: 天気。帯 0=西（x0〜3）、1=東（x5〜8）。真ん中の縦坑（x4）は屋根があり濡れない */
export interface WeatherState {
  /** 0=雨なし／1=翌日の雨が昼に見える／2=見えない（雨は降る）／3=確率つきの予報（048 既定） */
  mode: number;
  /** 今日（0始まり）と全日数、今日の残りtick */
  day: number;
  days: number;
  dayTicksLeft: number;
  /** 今日の雨の帯（無ければnull） */
  rainToday: number | null;
  /** 明日の雨の帯（無い・見えない・最終日ならnull） */
  rainTomorrow: number | null;
  /** 明日の予報が見えないか（mode 2） */
  forecastHidden: boolean;
  /** 048: 確率つきの予報（mode 3）。明日、雨が降るならどちらの帯か [西, 東]（足して1）。それ以外・最終日はnull */
  oddsTomorrow: [number, number] | null;
  /** 048: 2日目以降、ある日に雨が降る確率（予報は帯の見込みだけで、降るかどうかは出ない） */
  rainChance: number;
  /** 帯ごとの列の範囲 [x0, x1] */
  bands: [number, number][];
  /** 今日、帯ごとに掘ったマス数（wetFrom='yesterday' の対照で明日の雨の候補） */
  dugToday: [number, number];
  /** 046: 濡れた鉱脈の元（'trough'＝樋、既定） */
  wetFrom: string;
  /** 046: 今日据えた樋の数と上限・1つの値段・据えられる最も浅い深さ */
  troughsToday: number;
  /** 048: 今日据えた樋の帯ごとの数 [西, 東] */
  troughsTodayBand: [number, number];
  /** 048 v0.2.0: 今それぞれの帯にもう1つ据えたら、当たった時にその樋が出す壁の数 [西, 東]（同じ帯の樋は水を分け合う） */
  troughWallsNext: [number, number];
  /** 048 v0.2.0: 同じ帯の k 本目の樋の壁＝floor(wetPerTunnel − k×troughDecay) */
  troughDecay: number;
  wetPerTunnel: number;
  troughMax: number;
  troughCost: number;
  /** 048 v0.3.0: 今それぞれの帯にもう1つ据える値段 [西, 東]（もう片方の帯に今日の樋があれば2帯目の値段 troughSplitCost） */
  troughCostNext: [number, number];
  troughSplitCost: number;
  troughMinY: number;
  /** 046 v0.2.0: 今日当たった樋と、そのまわりの泥にならない距離（マンハッタン） */
  dry: { x: number; y: number }[];
  troughDry: number;
}

export interface GameState {
  tick: number;
  phase: Phase;
  over: boolean;
  player: {
    x: number;
    y: number;
    hp: number;
    maxHp: number;
    money: number;
    drillPower: number;
    cargo: CargoItem[];
    cargoUnits: number;
    maxCapacity: number;
    cargoValue: number;
    hasCore: boolean;
    digging: Digging | null;
    /** 揺れ（0〜150）。地下にいる間たまり続け、地上で0に戻る。高いほど掘った鉱石の売値が上がり、落盤しやすい */
    tremor: number;
    /** 今の深さで1tickあたりにたまる揺れ（支保Lv・核石を抱えているときの×3込み） */
    tremorRate: number;
    /** 今の揺れで掘った鉱石に付く売値ボーナス（0.6=+60%） */
    tremorBonus: number;
    /** 今の揺れのまま100tick過ごしたときに1回以上落盤する確率（0〜1） */
    caveInChance100: number;
    /** 今この場で落盤したときのダメージ */
    caveInDamage: number;
    /** 掘った床を通って地上まで戻る間に追加でたまる揺れの見積もり（核石を抱えていれば×3込み。地上ならnull） */
    estReturnTremor: number | null;
    /** 帰り道の見積もりtick数 */
    estReturnTicks: number | null;
    basketsLeft: number;
    basketsMax: number;
    /** 046 v0.3.0: 今ここで送り籠を下ろすと雨で余分に増える揺れ（雨の帯の外・樋のまわりなら0） */
    sendRainTremor: number;
    /** 買ってまだ据えていない足場の数 */
    scaffoldsHeld: number;
    /** 今いるマスが足場か（足場の上で掘っていなければ、揺れが毎tick下がる） */
    onScaffold: boolean;
    /** 掘った床を通って一番近い足場へ着くまでにたまる揺れの見積もり（足場が無い・届かないならnull、足場の上なら0） */
    estScaffoldTremor: number | null;
    /** 一番近い足場の深さ（無ければnull） */
    nearestScaffoldY: number | null;
    /** 029: 揺れが注意線（割れ目が開く線）を越えているか */
    overLine: boolean;
    /** v0.2.0: 割れ目が開く注意線（今の揺れ） */
    riftLine: number;
    /** v0.2.0: 今の揺れで1tickに割れ目が開く確率（線の下・地上・満杯なら0の場合あり） */
    riftChance: number;
    /** v0.2.0: 同時に開いていられる割れ目の数（楔込み） */
    riftMax: number;
    /** v0.2.0: 今の揺れのまま今の深さに割れ目が開いたときの売値（線の下ならnull） */
    riftValueHere: number | null;
    /** v0.3.0: 割れ目を掘ると抜ける揺れ（楔込み） */
    riftRelief: number;
    /** 035: 今いるマスが固めた坑道か（その上で掘っていなければ揺れ×packRate） */
    onPacked: boolean;
    /** 035: 固めた坑道になるまでに踏み入る回数（0なら固めなし）と、その上の揺れの倍率 */
    packSteps: number;
    packRate: number;
    /** 035 v0.2.0: 固めた坑道の上で掘る間の揺れの倍率／固めが効く揺れの上限（0なら無し） */
    packDig: number;
    packCap: number;
    /** 035 v0.2.0: 固めた坑道の上を走れる（dashで1tickに2マス）か */
    packGlide: boolean;
    /** 035: 今ある固めた坑道のマス数 */
    packedCells: number;
  };
  map: {
    width: number;
    depth: number;
    /** 行優先の平坦配列（index = y * width + x）。y=0が地上 */
    tiles: number[];
    /** 035: マスごとの踏み固め（踏み入った回数。packSteps以上で固めた坑道。落盤で近くが0に戻る） */
    trod: number[];
    /** 据えた足場の位置（タイルは床のまま） */
    scaffolds: { x: number; y: number }[];
    /** 029: 今開いている割れ目（closesAt=閉じるtick、value=掘ったときの売値） */
    rifts: { x: number; y: number; closesAt: number; value: number }[];
    /** 046: 今ある濡れた鉱脈（value=掘ったときの売値） */
    wets: { x: number; y: number; value: number }[];
    /** 046: マスごとに掘った日（0始まり、掘っていない・地上は-1） */
    dugDay: number[];
    /** 046: 据えた樋（day=据えた日。その翌日の雨にだけ効く） */
    troughs: { x: number; y: number; day: number }[];
  };
  weather: WeatherState;
  lastCaveIn: CaveInEvent | null;
  shop: ShopItemState[];
  metrics: Metrics;
}

export interface ActionSpecEntry {
  type: Action['type'];
  params: Record<string, string>;
  description: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  {
    type: 'move',
    params: { dir: 'up|down|left|right', dash: 'true|false（省略可）' },
    description:
      '隣のマスへ移動する。掘った床なら1tickで1マス移動、土・岩・鉱石なら採掘を開始/継続する（深いほど硬く複数tick）。' +
      '地上（y=0）に着くと積荷が自動で換金され、揺れが0に戻り、HPが全快する。' +
      '046: 雨の帯（weather.rainToday の列）では掘るtickが×rainDig、床へ進むのにrainWalk tick（泥）かかり、走れない。' +
      '035: 掘った床に踏み入るたびに踏み固めが1たまり、packSteps回で固めた坑道になる（その上で掘らずにいる間は揺れ×packRate、落盤で近くが崩れる）。' +
      '035 v0.2.0: dash=trueなら、固めた坑道から固めた坑道へ同じ向きにもう1マス走る（1tickで2マス、packGlide時のみ。足場では止まる）',
  },
  { type: 'wait', params: {}, description: '何もせず1ティック経過（地下では揺れがたまる）' },
  // 029: 割れ目は新しいアクションではなく、map.rifts に現れるタイル（RIFT=8）を move で掘る
  {
    type: 'buy',
    params: { item: 'drill|hp|brace|capacity|winch|basket|scaffold|wedge' },
    description: '地上（y=0）でのみ有効。指定カテゴリを1レベル購入する（scaffoldは足場を1つ買って持つ）',
  },
  {
    type: 'trough',
    params: {},
    description:
      '046: 地下（深さtroughMinY以上）の雨の帯の列（x0〜3か5〜8）でのみ有効。今いるマスに樋を据える（troughCostのお金、1日troughMax個まで。048 は上限なし＝99）。' +
      '明日（据えた日の翌日）その帯に雨が降り出すと、樋のまわりの壁（下・外側・内側・上の順に最大wetPerTunnel個）が濡れた鉱脈になる。降らなければ樋は無駄になる',
  },
  {
    type: 'send',
    params: {},
    description: '地下でのみ有効。送り籠を1つ使い、今の積荷を売値の8割で即換金する（籠を下ろす振動で揺れ+10）。籠は地上で補充',
  },
  {
    type: 'place',
    params: {},
    description:
      '地下（深さ10以上）でのみ有効。持っている足場を今いるマスに据える（据えたら動かせない）。' +
      '足場の上にいて掘っていない間は、揺れがたまらず毎tick 1.5ずつ下がる（その間は売値ボーナスも下がる）',
  },
  {
    type: 'hoist',
    params: {},
    description:
      '巻き上げ: 真上が掘った床なら1tickで最大(1+巻き上げ機Lv)マス上る。地上に着くか真上が床でなくなると止まる。' +
      '035 v0.2.0: dash=trueなら、固めた縦坑では1段ごとにもう1マス上る（packGlide時のみ）',
  },
];
