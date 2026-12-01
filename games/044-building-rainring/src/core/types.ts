/** 044-building-rainring の型（042-building-shiftring v0.3.0 からフォーク）。GameState は JSON.stringify 可能（docs/ai-interface.md） */

export type Dir = 'up' | 'down' | 'left' | 'right';
/** 敵の来る辺: 0=北 1=東 2=南 3=西（夜ごとに1辺） */
export type Side = 0 | 1 | 2 | 3;
/** 向きの変わり方: fixed=6夜とも同じ辺（最初から見える）、seen=夜ごとに変わり昼に次の夜の辺が見える、hidden=夜ごとに変わり夜が来るまで見えない */
export type ShiftMode = 'fixed' | 'seen' | 'hidden';
/** 地盤: 単独で立てられる高さ（自由長の上限）が変わる。mixed=辺ごとに違う（4辺に岩・土・湿地をシードで割り当てる、042 v0.3.0） */
export type Ground = 'rock' | 'soil' | 'marsh' | 'mixed';
/** 1辺の地盤（mixed の割り当て先） */
export type SideGround = 'rock' | 'soil' | 'marsh';
/** 天気の変わり方（044 新規）: still=雨なし（042 と同じ）、rain=夜ごとに1辺に雨が降り（湿地＝上限3）、昼のうちに次の夜の雨の辺が見える、rainHidden=夜ごとに雨が降るが夜まで見えない（対照） */
export type Weather = 'still' | 'rain' | 'rainHidden';

export type Action =
  | { type: 'wait' }
  | { type: 'move'; dir: Dir }
  /** 隣（チェビシェフ1以内）の台座の塔を1段積む */
  | { type: 'raise' }
  /** 隣の台座から、輪の隣（cw=時計回り / ccw=反時計回り）の台座へ梁を架ける（架け直しは今より高い時だけ） */
  | { type: 'beam'; side: 'cw' | 'ccw' }
  /** 隣の台座から輪の隣への梁を外す（材が1本戻る。お金は戻らない。2秒）。外すと両塔の自由長が伸びる */
  | { type: 'unbeam'; side: 'cw' | 'ccw' };

export interface TowerState {
  id: number;
  x: number;
  y: number;
  h: number;
  /** この塔に架かる梁の最高の高さ */
  beamTop: number;
  /** 自由長 = h − beamTop */
  free: number;
  /** この台座の自由長の上限（今の値。夜は今夜の雨を含む。mixed では辺ごと、角の台座は両辺の小さい方）。042 v0.3.0 */
  limit: number;
  /** 雨の無い時の上限（辺の地盤だけで決まる）。044 新規 */
  base: number;
  /** 次の夜の上限（昼は次の夜の雨が見えればそれを含む、見えなければ base。夜は今夜の値＝limit）。044 新規 */
  nextLimit: number;
  /** 自由長の上限を超えた段数 */
  over: number;
  range: number;
  cooldown: number;
  /** 最後に撃った相手の方向（描画用） */
  aim: number;
  /** 内側の歩兵に叩かれた回数（towerHits に達すると1段崩れて0に戻る）。042 v0.2.0 */
  chew: number;
}

export interface BeamState {
  /** 辺の番号: 台座 i と i+1（mod 8）を結ぶ */
  edge: number;
  a: number;
  b: number;
  /** 0 = 梁なし */
  h: number;
  hp: number;
  maxHp: number;
}

export interface EnemyState {
  id: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  /** walker=拠点へ歩く（梁に止められる）、archer=拠点から siegeR の所で止まって撃つ */
  kind: 'walker' | 'archer';
  /** archer が立ち止まって撃っている */
  siege: boolean;
  /** 梁に止められている時はその辺の番号、歩いている時は -1 */
  holdEdge: number;
  hitCd: number;
  /** 射手が最後に撃ったtick（-1=まだ）と的（-1=拠点、0〜7=梁の辺）。矢の線の描画用 */
  shotAt: number;
  shotEdge: number;
  /** 輪の内側で叩いている塔（-1=拠点へ歩く）。042 v0.2.0 */
  chewTower: number;
}

export interface PlayerState {
  x: number;
  y: number;
  /** 作業中の残りtick（0=自由） */
  busy: number;
  busyKind: '' | 'raise' | 'beam' | 'unbeam';
  busyTarget: number;
  moveCd: number;
  face: number;
}

export interface Metrics {
  score: number;
  gold: number;
  earned: number;
  income: number;
  bounty: number;
  spent: number;
  plunder: number;
  /** 射手に撃たれて拠点が失った額（plunder の内数） */
  arrowLoss: number;
  kills: number;
  leaks: number;
  fled: number;
  spawned: number;
  collapses: number;
  lostLevels: number;
  beamBreaks: number;
  beamsBuilt: number;
  raises: number;
  /** 梁に止められていた敵のtickの合計 */
  heldTicks: number;
  maxH: number;
  sumH: number;
  /** 梁を外した回数（架け替えの数） */
  unbeams: number;
  /** 夜の始まりに、その夜の辺の2辺とも梁が架かっていた夜の数 */
  facedNights: number;
  /** 夜の向きが前の夜と変わった回数 */
  shifts: number;
  /** 輪の内側の歩兵に叩き崩された塔の段数（042 v0.2.0） */
  chewed: number;
  /** 歩兵が輪の内側にいたtickの合計（042 v0.2.0） */
  innerTicks: number;
  /** 雨の降った夜の数（044） */
  rainNights: number;
  /** 雨で上限が下がった塔が折れて失った段数（lostLevels の内数、044） */
  rainLost: number;
  /** 夜の始まりに、雨の辺の塔が1つも上限を超えていなかった雨の夜の数（044） */
  dryNights: number;
  /** 雨の夜の始まりに、来る辺の2本と雨で上限を超える塔の支えを全部架けるには材が足りなかった夜の数（支えか壁かを選ぶ夜、044 v0.2.0） */
  squeezeNights: number;
  /** 夜の始まりの雨の判定（rainCheck）で折れた塔の数（044 v0.2.0） */
  rainBreaks: number;
  /** 雨の夜の始まりに、来る辺の2本の梁がそろっていなかった夜の数（壁を諦めた夜、044 v0.3.0） */
  wallMissNights: number;
  /** 雨の夜の始まりに、雨で上限を超えた塔が残っていた夜の数（支えを諦めた夜、044 v0.3.0） */
  coverMissNights: number;
  /** 雨の夜の始まりに、壁と支えのどちらか片方だけを諦めていた夜の数（時間とお金で「選んだ夜」、044 v0.3.0） */
  choseNights: number;
}

export interface GameState {
  tick: number;
  maxTicks: number;
  seed: number;
  day: number;
  night: boolean;
  /** 今の昼/夜の残りtick */
  phaseLeft: number;
  mode: ShiftMode;
  /** 今夜（昼なら直前の夜）の辺。まだ夜が来ていなければ -1 */
  side: number;
  /** 次の夜の辺。見えなければ -1（hidden の昼・seen の夜） */
  nextSide: number;
  ground: Ground;
  /** 梁の材の数（同時に架けられる梁の本数の上限） */
  beamMax: number;
  /** 今架かっている梁の本数 */
  beamsUp: number;
  /** 地盤による自由長の上限（mixed では全台座の最小。台座ごとの値は towers[i].limit） */
  slender: number;
  /** 4辺（北・東・南・西）の地盤。mixed 以外は4つとも ground と同じ。042 v0.3.0 */
  sideGround: SideGround[];
  /** 天気の変わり方（044） */
  weather: Weather;
  /** 今夜の雨の辺（-1=雨なし／昼）。雨の辺は湿地になる（上限3・射手は6マス）。044 */
  rainSide: number;
  /** 今夜の雨の辺の全部（rainSides=2 で2辺。空=雨なし／昼）。044 v0.2.0 */
  rainSides: number[];
  /** 次の夜の雨の辺の全部（空=晴れ／分からない）。044 v0.2.0 */
  nextRains: number[];
  /** 次の夜の雨の辺（-1=晴れ）。rainKnown が false なら分からない。044 */
  nextRain: number;
  rainKnown: boolean;
  /** 今夜の射手の割合 */
  archerShare: number;
  gold: number;
  player: PlayerState;
  towers: TowerState[];
  beams: BeamState[];
  enemies: EnemyState[];
  /** 今夜の残りの出現数 */
  toSpawn: number;
  /** 今夜の突風の予定tick（夜の始まりから、-1=もう吹いた/昼） */
  gustIn: number;
  /** 直近の出来事（描画・ログ用、最大8件） */
  events: string[];
  over: boolean;
  metrics: Metrics;
  /** 盤面の大きさ */
  w: number;
  h: number;
  baseX: number;
  baseY: number;
}

export interface ActionSpecEntry {
  type: Action['type'];
  params?: Record<string, string>;
  description: string;
}

export const ACTION_SPEC: ActionSpecEntry[] = [
  { type: 'wait', description: '何もしない（1tick）' },
  { type: 'move', params: { dir: 'up|down|left|right' }, description: '1マス移動（移動の後1tickは動けない）' },
  { type: 'raise', description: '隣の台座の塔を1段積む（費用 10+3×新しい高さ、2秒）' },
  {
    type: 'beam',
    params: { side: 'cw|ccw' },
    description: '隣の台座から輪の隣の台座へ梁を架ける（高さ=2塔の低い方、費用 15+3×高さ、3秒、材を1本使う＝同時に beamMax 本まで）。梁は敵を止める壁になり、両塔の自由長を梁の高さから数え直す',
  },
  {
    type: 'unbeam',
    params: { side: 'cw|ccw' },
    description: '隣の台座から輪の隣への梁を外す（材が1本戻る、お金は戻らない、2秒）。両塔の自由長が伸び、上限を超えると次の突風で折れうる',
  },
];
