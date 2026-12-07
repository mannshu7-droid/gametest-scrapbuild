import { DAY_LENGTH, FIELD_WIDTH, LANE_COUNT, LENGTH, NIGHT_LENGTH, TUNE } from '../core/game';
import { TILE, type GameState } from '../core/types';
import * as SP from './sprites';
import * as JU from './juice';

// 2026-11-24: 28→40px（人・敵・土・石が見分けられる大きさ）。絵は sprites.ts（templates/render/sprites.ts のコピー）
const TILE_PX = 40;
const VIEW_W = 20;
const HUD_PX = 170;
/** 凡例の帯（盤面の下・HUDの上） */
const LEGEND_PX = 54;
const PHASE_BAR_PX = 8;

const TILE_COLOR: Record<number, string> = {
  [TILE.FLOOR]: '#1b1b1b',
  [TILE.DIRT]: '#6b4a2f',
  [TILE.ROCK]: '#6d6d6d',
  [TILE.ORE_COPPER]: '#c8763a',
  [TILE.ORE_IRON]: '#9fb0bb',
  [TILE.ORE_GOLD]: '#e0c33d',
  [TILE.GAS]: '#4caf6a',
  [TILE.UNSTABLE]: '#8a3b3b',
  [TILE.UNSCANNED]: '#26262f',
  [TILE.RIFT]: '#7b2cbf',
  [TILE.WET]: '#3d6e9e',
};

const ENEMY_COLOR: Record<string, string> = {
  skirmisher: '#e67e22',
  archer: '#8e44ad',
  brute: '#c0392b',
};

const ENEMY_SHAPE: Record<string, SP.EnemyShape> = {
  skirmisher: 'grunt',
  archer: 'archer',
  brute: 'brute',
};

/** 2026-11-24: 地形はドットでなく、土・石・鉱石・ガス・崩れ・霧・割れ目の絵で描く */
function drawTile(ctx: CanvasRenderingContext2D, t: number, x: number, y: number, s: number, tx: number, ty: number, tick: number): void {
  switch (t) {
    case TILE.FLOOR: return SP.tileFloor(ctx, x, y, s, tx, ty);
    case TILE.DIRT: return SP.tileDirt(ctx, x, y, s, tx, ty);
    case TILE.ROCK: return SP.tileRock(ctx, x, y, s, tx, ty);
    case TILE.ORE_COPPER: return SP.tileOre(ctx, x, y, s, tx, ty, '#e08a45');
    case TILE.ORE_IRON: return SP.tileOre(ctx, x, y, s, tx, ty, '#c6d6e2');
    case TILE.ORE_GOLD: return SP.tileOre(ctx, x, y, s, tx, ty, '#ffd84a');
    case TILE.GAS: return SP.tileGas(ctx, x, y, s, tx, ty, tick);
    case TILE.UNSTABLE: return SP.tileUnstable(ctx, x, y, s, tx, ty);
    case TILE.UNSCANNED: return SP.tileFog(ctx, x, y, s);
    case TILE.RIFT: return SP.tileRift(ctx, x, y, s, tick);
    case TILE.WET: return drawWetTile(ctx, x, y, s, tx, ty);
    default:
      ctx.fillStyle = TILE_COLOR[t] ?? '#000';
      ctx.fillRect(x, y, s, s);
  }
}

/** 047（046 の移植）: 濡れた鉱脈（暗い濡れた石に青い脈、水の玉が光って流れる） */
function drawWetTile(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number): void {
  const now = typeof performance !== 'undefined' ? performance.now() : 0;
  SP.tileRock(ctx, x, y, s, tx, ty);
  ctx.fillStyle = 'rgba(30,70,120,0.55)';
  ctx.fillRect(x, y, s, s);
  ctx.strokeStyle = '#6fb6ff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x + s * 0.15, y + s * 0.3);
  ctx.lineTo(x + s * 0.45, y + s * 0.45);
  ctx.lineTo(x + s * 0.35, y + s * 0.7);
  ctx.lineTo(x + s * 0.8, y + s * 0.85);
  ctx.moveTo(x + s * 0.45, y + s * 0.45);
  ctx.lineTo(x + s * 0.85, y + s * 0.25);
  ctx.stroke();
  ctx.lineWidth = 1;
  for (let k = 0; k < 3; k++) {
    const ph = (now / 1100 + SP.hash01(tx, ty, k)) % 1;
    const dx = x + s * (0.2 + 0.3 * k);
    const dy = y + s * (0.1 + 0.8 * ph);
    ctx.fillStyle = `rgba(190,225,255,${0.9 - ph * 0.7})`;
    ctx.beginPath();
    ctx.ellipse(dx, dy, 2.2, 3, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  JU.glowFrame(ctx, x + 1, y + 1, s - 2, s - 2, '#6fb6ff', 0.5 + 0.5 * Math.sin(now / 240 + tx));
}
/** 047（046 の移植）: 樋（木の受け皿と柱。青い水＝今夜の雨に当たる見込み／当たった、灰＝外れ） */
/** 047 2回目: 自分が今、濡れた帯（揺れ×(1+rainTremor)）にいるか。true＝濡れている、false＝濡れた帯だが樋のまわりで乾いている、null＝濡れた帯の外 */
function wetGroundHere(s: GameState): boolean | null {
  const tr = s.troughRules;
  if (!tr || tr.mode <= 0 || tr.rainTremor <= 0 || s.phase !== 'day') return null;
  const p = s.player;
  const inZone = (s.wetZones ?? []).some((z) => s.rainLanes[z][0] <= p.y && p.y <= s.rainLanes[z][1]);
  if (!inZone) return null;
  return !troughDry(s, p.x, p.y);
}
/** 047 3回目: 当たった樋の乾いた足場か（まわり dry マス、dryLane なら樋のレーンの拠点側も。core の troughDryAt と同じ） */
function troughDry(s: GameState, x: number, y: number): boolean {
  const tr = s.troughRules;
  return s.troughs.some((t) => t.hit && (Math.abs(t.x - x) + Math.abs(t.y - y) <= tr.dry || ((tr.dryLane ?? 0) > 0 && t.y === y && x <= t.x + tr.dry)));
}
function drawTroughSprite(ctx: CanvasRenderingContext2D, x: number, y: number, T: number, state: 'sure' | 'maybe' | 'miss' | 'hit', now: number): void {
  ctx.fillStyle = '#8b5a2b';
  ctx.beginPath();
  ctx.moveTo(x + 4, y + T * 0.55);
  ctx.lineTo(x + T - 4, y + T * 0.55);
  ctx.lineTo(x + T - 9, y + T - 4);
  ctx.lineTo(x + 9, y + T - 4);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#5e3a1a';
  ctx.fillRect(x + 4, y + T * 0.55, T - 8, 3);
  ctx.fillStyle = '#7a4b22';
  ctx.fillRect(x + T / 2 - 2, y + 4, 4, T * 0.5);
  ctx.fillStyle = state === 'hit' || state === 'sure' ? '#6fb6ff' : state === 'maybe' ? '#8fa6bd' : '#555';
  ctx.fillRect(x + 8, y + T * 0.55 + 4, T - 16, 4);
  if (state === 'hit' || state === 'sure') JU.glowFrame(ctx, x + 2, y + 2, T - 4, T - 4, '#6fb6ff', 0.5 + 0.5 * Math.sin(now / 200), state === 'sure');
  if (state === 'hit') {
    // あふれる水
    for (let k = 0; k < 2; k++) {
      const ph = (now / 700 + k * 0.5) % 1;
      ctx.fillStyle = `rgba(160,210,255,${1 - ph})`;
      ctx.beginPath();
      ctx.ellipse(x + (k ? T - 7 : 7), y + T * 0.6 + ph * T * 0.35, 2, 2.8, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/**
 * 049新規: 塔の足元の樋（雨どい）。塔のマスの下端に横たわる金属の受け皿と、右へ伸びる縦樋の口。
 * raining なら受け皿から口へ水が流れ、口から斜めに水の筋が落ちて床で跳ねる（雨を塔から逃がしている）。ghost は据える前の点線の予告
 */
function drawTowerGutter(ctx: CanvasRenderingContext2D, x: number, y: number, T: number, lift: number, raining: boolean, now: number, ghost = false): void {
  const gy = y + T * 0.78;
  ctx.save();
  if (ghost) {
    ctx.globalAlpha = 0.55 + 0.25 * Math.sin(now / 200);
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = '#9fd4ff';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 3, gy, T - 6, T * 0.14);
    ctx.setLineDash([]);
    ctx.restore();
    return;
  }
  // 受け皿（半円の溝）
  ctx.fillStyle = '#5d6f80';
  ctx.beginPath();
  ctx.moveTo(x + 2, gy);
  ctx.lineTo(x + T - 2, gy);
  ctx.quadraticCurveTo(x + T - 3, gy + T * 0.17, x + T / 2, gy + T * 0.17);
  ctx.quadraticCurveTo(x + 3, gy + T * 0.17, x + 2, gy);
  ctx.fill();
  ctx.fillStyle = '#9fb3c4';
  ctx.fillRect(x + 2, gy - 1, T - 4, 2);
  // 溜まった水
  ctx.fillStyle = raining ? '#6fb6ff' : 'rgba(111,182,255,0.45)';
  ctx.fillRect(x + 5, gy + 2, T - 10, raining ? 3 : 2);
  // 縦樋の口（右下）
  ctx.fillStyle = '#4a5a68';
  ctx.fillRect(x + T - 6, gy - T * 0.3, 4, T * 0.36);
  ctx.fillRect(x + T - 6, gy + T * 0.04, 7, 3);
  if (raining) {
    // 口から落ちる水の筋（3本が時間差で流れる）と床の跳ね
    for (let k = 0; k < 3; k++) {
      const ph = (now / 420 + k / 3) % 1;
      ctx.strokeStyle = `rgba(160,210,255,${0.9 - ph * 0.6})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + T + 1, gy + T * 0.06);
      ctx.quadraticCurveTo(x + T + 4 + ph * 4, gy + T * 0.1, x + T + 5 + ph * 6, gy + T * 0.06 + ph * T * 0.18);
      ctx.stroke();
    }
    const sp = (now / 300) % 1;
    ctx.fillStyle = `rgba(200,232,255,${1 - sp})`;
    for (const dx of [-3, 0, 3]) {
      ctx.beginPath();
      ctx.arc(x + T + 7 + dx * (0.5 + sp), y + T - 2 - sp * 4 * (1 - Math.abs(dx) / 4), 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
    JU.glowFrame(ctx, x + 1, gy - 2, T - 2, T * 0.22, '#6fb6ff', 0.5 + 0.5 * Math.sin(now / 160));
  }
  // 足す段
  if (lift > 0) {
    ctx.font = 'bold 10px sans-serif';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.strokeText(`+${lift}`, x + 2, gy - 2);
    ctx.fillStyle = '#9fd4ff';
    ctx.fillText(`+${lift}`, x + 2, gy - 2);
  }
  ctx.restore();
}

/** 043: HUD の帯の文（次の夜の帯・梁の組の上限・外した梁・崩された段） */
const SIDE_NAME = ['北(上2本)', '南(下2本)'];
function sideText(s: GameState): string {
  if (s.sideMode <= 0) return '';
  const band = s.phase === 'day' ? (s.nextSide >= 0 ? `  次の夜は${SIDE_NAME[s.nextSide]}から` : '  次の夜は？') : s.side >= 0 ? `  今夜は${SIDE_NAME[s.side]}から` : '';
  const pairs = s.towerRules.beamPairsPerBase > 0 ? ` 梁は拠点ごとに${s.towerRules.beamPairsPerBase}組` : '';
  // 2回目: 外しても足場は残る（unbeamGrace）。U長押しで外す
  const keep = (s.towerRules.unbeamGrace ?? 0) > 0 ? '（U:外しても足場は残る）' : '';
  // 3回目: 次の夜の帯を柵が塞いでいない拠点の数
  const bare = s.bases.filter((b) => b.fenceNext === false).length;
  const warn = bare > 0 ? `  柵なし${bare}拠点!` : '';
  return `${band}${warn}${pairs} 外した${s.metrics.unbeams}${keep} 崩された段${s.metrics.segmentsRazed}`;
}
/** 045: HUD の雨の文（次の夜の雨・降り出すまで・雨で崩れた段） */
const RAIN_NAME = ['北', '真ん中', '南'];
export function rainText(s: GameState): string {
  if (!s.weather) return '';
  const names = (z: number[]) => z.map((k) => RAIN_NAME[k]).join('と');
  let head: string;
  if (s.phase === 'night') head = s.rainZones.length ? `今夜は${names(s.rainZones)}に雨` : '今夜は晴れ';
  else if (s.rainKnown) {
    const tr = (s.troughRules?.mode ?? 0) > 0;
    head = s.nextRain.length ? `次の夜は${names(s.nextRain)}に雨${s.rainFalling.length ? (tr ? '(降り出した・樋は締め切り)' : '(降っている・積荷は遅い)') : tr ? `(樋はあと${Math.ceil(s.rainRoadIn / 10)}秒)` : `(あと${Math.ceil(s.rainRoadIn / 10)}秒で道に降る)`}` : '次の夜は晴れ';
  } else if (s.weather === 3 && s.rainOdds && !s.rainFalling.length) {
    head = `今夜 雨なら ${s.rainOdds.map((p, k) => `${RAIN_NAME[k]}${Math.round(p * 100)}%`).join('・')}(雨の夜は${Math.round(s.rainChance * 100)}%) 樋はあと${Math.ceil(s.rainRoadIn / 10)}秒`;
  } else head = s.rainFalling.length ? `${names(s.rainFalling)}に雨が降り出した${(s.troughRules?.mode ?? 0) > 0 ? '' : '(積荷は遅い)'}` : '雨の予報なし';
  return `${head} 雨で崩れた段${s.metrics.rainLost}`;
}
/** 045 2回目（v1中#4）: HUD の雨の行（3行目から分けた）。雨の規則の一言を添える */
export function rainLine(s: GameState): string {
  if (!s.weather) return '';
  const r = s.towerRules;
  const rules = [
    (r.rainHomeFree ?? 0) > 0 ? '拠点圏は雨でも速い' : '',
    (r.rainDigTicks ?? 1) > 1 ? `雨の帯は掘るのも×${r.rainDigTicks}` : '',
    (r.rainOreBonus ?? 0) > 0 ? `雨の帯の鉱石+${Math.round((r.rainOreBonus ?? 0) * 100)}%${s.rainWetLeft >= 0 ? `(今日あと${s.rainWetLeft}個)` : ''}` : '',
  ].filter(Boolean);
  // 047: 樋（今日の数・値段・締め切り）と、雨の翌日の濡れた帯
  const tr = s.troughRules;
  if (tr && tr.mode === 2) {
    const wz = s.wetZones ?? [];
    const wetTxt = wz.length && tr.rainTremor > 0 ? `  濡れた帯${wz.map((k) => RAIN_NAME[k]).join('と')}: 揺れ+${Math.round(tr.rainTremor * 100)}%` : '';
    const split = s.towerTroughRules?.splitCost ?? 0;
    const rg = s.towerTroughRules?.range ?? 0;
    return `☂ ${rainText(s)}  塔の樋 今夜${s.towerTroughs.length}(¥${tr.cost}${split > 0 ? `・2帯目¥${split}` : ''}・塔の隣でY${rg > 0 ? `・当たれば射程+${rg}` : ''}) 守った段${s.metrics.troughSavedSegs ?? 0}${wetTxt}`;
  }
  if (tr && tr.mode > 0) {
    const wz = s.wetZones ?? [];
    const wetTxt = wz.length && tr.rainTremor > 0 ? `  濡れた帯${wz.map((k) => RAIN_NAME[k]).join('と')}: 揺れ+${Math.round(tr.rainTremor * 100)}%(樋のまわりは乾く)` : '';
    const left = s.wets?.length ? `  濡れた鉱脈あと${s.wets.length}` : '';
    return `☂ ${rainText(s)}  樋 今日${s.troughsToday}/${tr.max}(¥${tr.cost}・Yで据える)${left}${wetTxt}`;
  }
  return `☂ ${rainText(s)}${rules.length ? `  (${rules.join('・')})` : ''}`;
}
/** 045: 雨の雲（点線は次の夜の予報、実線は降っている雨） */
function drawCloud(c: CanvasRenderingContext2D, x: number, y: number, sz: number, dashed: boolean): void {
  c.fillStyle = dashed ? 'rgba(120,170,230,0.35)' : 'rgba(150,180,220,0.9)';
  c.strokeStyle = '#6fa8ff';
  c.lineWidth = 1.5;
  if (dashed) c.setLineDash([3, 2]);
  c.beginPath();
  c.arc(x + sz * 0.32, y + sz * 0.45, sz * 0.22, 0, Math.PI * 2);
  c.arc(x + sz * 0.58, y + sz * 0.38, sz * 0.26, 0, Math.PI * 2);
  c.arc(x + sz * 0.78, y + sz * 0.5, sz * 0.18, 0, Math.PI * 2);
  c.fill();
  c.stroke();
  c.setLineDash([]);
  if (!dashed) {
    c.strokeStyle = '#6fa8ff';
    for (const k of [0.3, 0.5, 0.7]) {
      c.beginPath();
      c.moveTo(x + sz * k, y + sz * 0.72);
      c.lineTo(x + sz * k - 3, y + sz * 0.95);
      c.stroke();
    }
  }
  c.lineWidth = 1;
}
function drawArrow(c: CanvasRenderingContext2D, x: number, y: number, sz: number, fill: string): void {
  c.fillStyle = fill;
  c.beginPath();
  c.moveTo(x + 2, y + sz / 2);
  c.lineTo(x + sz - 2, y + 2);
  c.lineTo(x + sz - 2, y + sz - 2);
  c.closePath();
  c.fill();
}

const LEGEND: SP.LegendItem[] = [
  { label: '次の夜の雨', draw: (c, x, y, sz) => drawCloud(c, x, y, sz, true) },
  { label: '雨(塔が崩れる)', draw: (c, x, y, sz) => drawCloud(c, x, y, sz, false) },
  { label: '塔の樋(雨の支え)', draw: (c, x, y, sz) => drawTowerGutter(c, x, y, sz, 2, true, 600) },
  {
    label: '雨で崩れる段',
    draw: (c, x, y, sz) => {
      c.fillStyle = '#4aa3e0';
      c.fillRect(x + sz / 2 - 2, y + sz * 0.5, 4, sz * 0.45);
      c.fillStyle = '#f39c12';
      c.fillRect(x + sz / 2 - 2, y + sz * 0.05, 4, sz * 0.42);
    },
  },
  {
    label: '樋で残る段',
    draw: (c, x, y, sz) => {
      c.fillStyle = '#4aa3e0';
      c.fillRect(x + sz / 2 - 2, y + sz * 0.55, 4, sz * 0.4);
      c.fillStyle = '#5fe0ff';
      c.fillRect(x + sz / 2 - 3.5, y + sz * 0.08, 7, sz * 0.42);
      c.strokeStyle = 'rgba(255,255,255,0.9)';
      c.strokeRect(x + sz / 2 - 4, y + sz * 0.08 - 0.5, 8, sz * 0.42 + 1);
    },
  },
  { label: '次の夜の帯', draw: (c, x, y, sz) => drawArrow(c, x, y, sz, 'rgba(241,196,15,0.9)') },
  { label: '今夜の帯', draw: (c, x, y, sz) => drawArrow(c, x, y, sz, 'rgba(231,76,60,0.9)') },
  { label: '自分', draw: (c, x, y, s) => SP.drawPlayer(c, x + s / 2, y + s / 2, s) },
  { label: '敵', draw: (c, x, y, s) => SP.drawEnemy(c, x + s / 2, y + s / 2, s, 'grunt', ENEMY_COLOR.skirmisher) },
  { label: '射手', draw: (c, x, y, s) => SP.drawEnemy(c, x + s / 2, y + s / 2, s, 'archer', ENEMY_COLOR.archer) },
  { label: '重兵', draw: (c, x, y, s) => SP.drawEnemy(c, x + s / 2, y + s / 2, s, 'brute', ENEMY_COLOR.brute) },
  {
    label: '予兆',
    draw: (c, x, y, s) => {
      SP.drawEnemy(c, x + s / 2, y + s / 2, s * 0.8, 'brute', ENEMY_COLOR.brute);
      c.strokeStyle = '#ff5ab4';
      c.lineWidth = 2;
      c.beginPath();
      c.arc(x + s / 2, y + s / 2, s * 0.55, 0, Math.PI * 2);
      c.stroke();
      c.lineWidth = 1;
    },
  },
  {
    label: '空振り',
    draw: (c, x, y, s) => {
      c.fillStyle = 'rgba(120,255,140,0.9)';
      for (const k of [0.2, 0.5, 0.8]) {
        c.beginPath();
        c.arc(x + s * k, y + s / 2, Math.max(2, s * 0.12), 0, Math.PI * 2);
        c.fill();
      }
    },
  },
  { label: '土', draw: (c, x, y, s) => SP.tileDirt(c, x, y, s, 1, 2) },
  { label: '石', draw: (c, x, y, s) => SP.tileRock(c, x, y, s, 3, 1) },
  { label: '鉱石', draw: (c, x, y, s) => SP.tileOre(c, x, y, s, 2, 2, '#ffd84a') },
  // 047: 045 の「濡れた鉱脈（雨の帯の鉱石+50%）」の凡例は外した（雨の道を外したので出ない）。代わりに樋のまわりの乾いた床
  { label: '乾いた床', draw: (c, x, y, s) => { SP.tileFloor(c, x, y, s, 1, 1); c.strokeStyle = 'rgba(200,230,255,0.8)'; c.setLineDash([3, 3]); c.strokeRect(x + 3, y + 3, s - 6, s - 6); c.setLineDash([]); } },
  { label: '崩れ', draw: (c, x, y, s) => SP.tileUnstable(c, x, y, s, 1, 1) },
  { label: '柵', draw: (c, x, y, s) => SP.drawBarricade(c, x, y, s) },
  { label: '砲台', draw: (c, x, y, s) => SP.drawTurret(c, x, y, s, -Math.PI / 3) },
  { label: '拠点', draw: (c, x, y, s) => SP.drawHouse(c, x + s / 2, y + s, s) },
  // 041: 拠点の区画の地盤（自由長の上限）と梁の柵
  { label: '岩の区画(上限5)', draw: (c, x, y, s) => drawGroundSwatch(c, 'rock', x, y, s) },
  { label: '土の区画(4)', draw: (c, x, y, s) => drawGroundSwatch(c, 'soil', x, y, s) },
  { label: '湿地の区画(3)', draw: (c, x, y, s) => drawGroundSwatch(c, 'marsh', x, y, s) },
  {
    label: '梁の柵',
    draw: (c, x, y, s) => {
      drawPalisade(c, x + s / 2 - 4, y, s, 1);
    },
  },
];

/** 041: 区画の地盤の色見本（岩＝灰の石、土＝茶、湿地＝青緑の水たまり） */
function drawGroundSwatch(c: CanvasRenderingContext2D, g: 'rock' | 'soil' | 'marsh', x: number, y: number, s: number): void {
  if (g === 'rock') SP.tileRock(c, x, y, s, 3, 1, '#8a8f96');
  else if (g === 'soil') SP.tileDirt(c, x, y, s, 1, 2);
  else {
    c.fillStyle = '#2f5d50';
    c.fillRect(x, y, s, s);
    c.strokeStyle = '#7fd1c7';
    c.lineWidth = 1.5;
    for (const k of [0.3, 0.6, 0.85]) {
      c.beginPath();
      c.moveTo(x + s * 0.12, y + s * k);
      c.quadraticCurveTo(x + s * 0.35, y + s * (k - 0.1), x + s * 0.5, y + s * k);
      c.quadraticCurveTo(x + s * 0.7, y + s * (k + 0.1), x + s * 0.88, y + s * k);
      c.stroke();
    }
    c.lineWidth = 1;
  }
}
const GROUND_TINT: Record<string, string> = { rock: 'rgba(170,176,186,0.22)', soil: 'rgba(150,100,55,0.22)', marsh: 'rgba(60,170,150,0.26)' };
/** 041: 梁の柵（太い木の杭の列）。ratio＝杭の耐久の割合（2回目から梁とは別の杭。減るほど赤く、尽きると柵が消えて開く） */
function drawPalisade(c: CanvasRenderingContext2D, x: number, top: number, h: number, ratio: number): void {
  c.fillStyle = ratio > 0.6 ? '#b9773a' : ratio > 0.3 ? '#d35400' : '#ff2d2d';
  for (let yy = top; yy < top + h - 2; yy += 7) {
    c.beginPath();
    c.moveTo(x, yy + 7);
    c.lineTo(x, yy + 2);
    c.lineTo(x + 4, yy);
    c.lineTo(x + 8, yy + 2);
    c.lineTo(x + 8, yy + 7);
    c.closePath();
    c.fill();
  }
  c.fillStyle = '#5a3a1a';
  c.fillRect(x - 1, top + h * 0.3, 10, 2);
  c.fillRect(x - 1, top + h * 0.7, 10, 2);
}

const RISK_COLOR: Record<string, string> = {
  safe: '#2ecc71',
  caution: '#f1c40f',
  danger: '#e74c3c',
};

/** 3回目: 救助の報告を夜明けから出しておくtick数（10tpsで6秒） */
const RESCUE_REPORT_TICKS = 60;
/** 3回目（v2軽微#6）: 稼ぐ前（1日目など）は救助費が0なので、金額ではなく「朝まで」と率を見せる */
function rescueHint(fee: number): string {
  return fee > 0 ? `倒れたら朝まで＋救助費${fee}` : '倒れたら朝まで（救助費は今日の稼ぎの半分）';
}
export class Renderer {
  private ctx: CanvasRenderingContext2D;
  /** 2026-11-24: プレイヤーの向き（最後に動いた向き） */
  private face = 1;
  private lastPx = 0;
  /** 045 3回目: 雨の帯の泥の足跡（4秒で消える） */
  private mudPrints = new JU.Footprints(4000, 40, 0.45);
  /** 045 3回目: 泥の中のつるはしの振りが土を打った回数（振りの周期ごとに泥はねを1回） */
  private mudBeat = -1;
  // 2026-12-02 手触り（描画だけ。core は触らない）: 補間・粒子・数字のポップ・揺れ・フラッシュ・明かり・なめらかなカメラ
  private interp = new JU.Interp(100);
  private parts = new JU.Particles(1000);
  private floats = new JU.Floaters();
  private shake = new JU.Shake();
  private flash = new JU.Flash();
  private light = new JU.Light();
  private cam = new JU.SmoothValue(9, 6);
  private prev: GameState | null = null;
  private swingAt = -1e9;
  private hurtAt = -1e9;
  private banner: { text: string; sub: string; color: string; at: number } | null = null;
  /** 3回目: 少し後に出す水の粒（夜明けの帯が引いてから） */
  private laterFx: { at: number; x: number; y: number }[] = [];
  private lastNow = 0;

  /** バリケード/タレットの品質・連携表示（020新規）。品質は左下の小さな四角の色、連携中はシアンの枠 */
  private drawObstacleMarks(sx: number, sy: number, quality: number, linked: boolean, shielded = false): void {
    const ctx = this.ctx;
    ctx.fillStyle = this.qualityColor(quality);
    ctx.fillRect(sx + 2, sy + TILE_PX - 8, 6, 6);
    ctx.font = '9px monospace';
    ctx.fillStyle = '#fff';
    ctx.fillText(quality.toFixed(1), sx + TILE_PX - 18, sy + TILE_PX - 3);
    if (linked) {
      ctx.strokeStyle = '#00e5ff';
      ctx.lineWidth = 2;
      ctx.strokeRect(sx + 1, sy + 1, TILE_PX - 2, TILE_PX - 2);
    }
    if (shielded) {
      // 盾持ちタレット（隣接にバリケードがあり攻撃ダメージ強化中、v2）は右上に金色の印
      ctx.fillStyle = '#f1c40f';
      ctx.fillRect(sx + TILE_PX - 9, sy + 3, 6, 6);
    }
  }

  /**
   * 塔の高さゲージ（024新規、023-final バグ#2「自由長が画面で見えない」への対応）。タイル右端に縦の目盛りを描く:
   * 梁より下の段=灰、梁から自由長上限までの段=青、上限を超えた段（崩れうる）=赤の点滅。最高の梁の位置にオレンジの横線、
   * 自由長の上限位置に白い点線を引き、左上に「高さ」と「自由長/上限」を数字で出す
   */
  private drawTowerGauge(sx: number, sy: number, t: GameState['turrets'][number], maxHeight: number, rainLimit = 3): void {
    const ctx = this.ctx;
    const segH = (TILE_PX - 4) / maxHeight;
    const gx = sx + TILE_PX - 5;
    const top = t.topBeamLevel ?? 0;
    const limit = t.slenderLimit ?? 4;
    // 045: 次の夜の雨で上限が下がる塔は、雨の上限を超える段を橙で描く（日暮れに支えの高さまで崩れる）
    const sup = t.supportLevel ?? top;
    const rainCut = (t.nextSlender ?? limit) < limit ? sup + (t.nextSlender ?? limit) : Infinity;
    // 049 v0.2.0（v1「次に直す」(3)）: 今夜の樋で雨でも残る段（雨の上限〜雨の上限＋樋の段）を水色の縁つきで描く
    const tr = t.trough ?? 0;
    const saveLo = tr > 0 ? sup + Math.min(rainLimit, t.baseSlender ?? limit) : Infinity;
    const saveHi = tr > 0 ? sup + Math.min(rainLimit + tr, t.baseSlender ?? limit) : -Infinity;
    for (let h = 0; h < t.height; h++) {
      const y = sy + TILE_PX - 2 - (h + 1) * segH;
      const over = h >= top + limit;
      const saved = !over && h >= saveLo && h < saveHi;
      ctx.fillStyle = h < top ? '#7f8c8d' : over ? (Math.floor(Date.now() / 250) % 2 === 0 ? '#e74c3c' : '#7b1f1f') : saved ? '#5fe0ff' : h >= rainCut ? '#f39c12' : '#4aa3e0';
      // 049 v0.3.0（v2 見た目(4)）: 樋で残る段は太く（7px）＋白い縁で、等倍でも見分けられるように
      if (saved) {
        ctx.fillRect(gx - 3, y, 7, Math.max(1, segH - 0.5));
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.lineWidth = 1;
        ctx.strokeRect(gx - 3.5, y - 0.5, 8, Math.max(1, segH - 0.5) + 1);
      } else ctx.fillRect(gx, y, 4, Math.max(1, segH - 0.5));
    }
    if (top > 0) {
      ctx.fillStyle = '#e67e22';
      ctx.fillRect(gx - 3, sy + TILE_PX - 2 - top * segH - 1, 8, 2);
    }
    // 043 3回目: 外した梁の足場（unbeamGrace の仮の支え）を薄い線で描く（梁より高い時だけ）
    const prop = (t.propUntil ?? 0) > 0 ? (t.propLevel ?? 0) : 0;
    if (prop > top) {
      ctx.fillStyle = 'rgba(230,126,34,0.45)';
      ctx.fillRect(gx - 3, sy + TILE_PX - 2 - prop * segH - 1, 8, 2);
    }
    const capY = sy + TILE_PX - 2 - Math.min(maxHeight, Math.max(top, prop) + limit) * segH;
    ctx.strokeStyle = '#fff';
    ctx.setLineDash([2, 2]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(gx - 3, capY);
    ctx.lineTo(gx + 5, capY);
    ctx.stroke();
    ctx.setLineDash([]);
    if (t.height > 0) {
      ctx.font = 'bold 9px monospace';
      ctx.fillStyle = (t.overstress ?? 0) > 0 ? '#ff6b6b' : '#fff';
      ctx.fillText(`h${t.height}`, sx + 2, sy + 9);
      ctx.fillText(`${t.freeLength}/${limit}`, sx + 2, sy + 18);
      if (rainCut < Infinity) {
        ctx.fillStyle = (t.nextOver ?? 0) > 0 ? '#f39c12' : '#9fd3ff';
        ctx.fillText(`雨${t.nextSlender}`, sx + 2, sy + 27);
      }
    }
  }

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = VIEW_W * TILE_PX;
    canvas.height = PHASE_BAR_PX + LANE_COUNT * TILE_PX + LEGEND_PX + HUD_PX;
    this.ctx = canvas.getContext('2d')!;
  }

  /** 建材の品質倍率（0.5〜1.5）を色に変換する（低=赤・中=灰・高=緑。020新規、設置後は常に公開） */
  private qualityColor(q: number): string {
    if (q < 0.85) return '#e74c3c';
    if (q > 1.15) return '#2ecc71';
    return '#bdc3c7';
  }

  /**
   * 2026-12-02: 毎フレーム呼ぶ（requestAnimationFrame）。now は performance.now()。
   * tick が進んだフレームで前の state と比べて出来事（掘った・当てた・倒した・稼いだ・崩れた）を拾い、粒子・数字・揺れを出す
   */
  draw(s: GameState, selectedLot = 0, now = performance.now()): void {
    const ctx = this.ctx;
    const viewH = LANE_COUNT * TILE_PX;
    const dt = this.lastNow ? Math.min(0.1, (now - this.lastNow) / 1000) : 0;
    this.lastNow = now;
    if (!this.prev || this.prev.tick !== s.tick) {
      this.detectEvents(this.prev, s, now);
      this.prev = s;
    }
    this.parts.update(dt);
    this.floats.update(dt);
    this.shake.update(dt);
    const pPos = this.interp.get('player', s.player.x, s.player.y, now);
    const camTarget = Math.max(0, Math.min(LENGTH - VIEW_W, pPos.x - Math.floor(VIEW_W / 3)));
    const camLeft = this.cam.update(camTarget, dt);
    const camC0 = Math.floor(camLeft);

    // 昼夜フェーズバー（画面最上部。残りtickの割合を表示し、夜警告時は点滅）
    const phaseTotal = s.phase === 'day' ? DAY_LENGTH : NIGHT_LENGTH;
    const phaseRatio = Math.max(0, Math.min(1, 1 - s.phaseTicksLeft / phaseTotal));
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, VIEW_W * TILE_PX, PHASE_BAR_PX);
    const warnFlash = s.nightWarning && s.tick % 20 < 10;
    ctx.fillStyle = s.phase === 'day' ? (warnFlash ? '#e74c3c' : '#f1c40f') : '#3b4d8b';
    ctx.fillRect(0, 0, VIEW_W * TILE_PX * phaseRatio, PHASE_BAR_PX);

    const fieldTop = PHASE_BAR_PX;
    // 2026-12-02: 盤面だけを切り抜き、画面の揺れをかける（HUD は揺らさない）
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, fieldTop, VIEW_W * TILE_PX, viewH);
    ctx.clip();
    const sh = this.shake.offset(now, 9);
    ctx.translate(sh.x, sh.y);

    // タイル（未採掘の地形）
    for (let i = 0; i <= VIEW_W; i++) {
      const x = camC0 + i;
      const col = x - camLeft;
      if (x >= LENGTH) continue;
      for (let y = 0; y < LANE_COUNT; y++) {
        const t = s.map.tiles[x * LANE_COUNT + y];
        drawTile(ctx, t, col * TILE_PX, fieldTop + y * TILE_PX, TILE_PX, x, y, s.tick);
        // 036: 踏み固め。掘った床の下から石畳の高さで進み具合（packSteps回で満ち、固めた坑道は縁取り）
        const k = s.player.packSteps;
        const tr = s.map.trod[x * LANE_COUNT + y];
        if (k > 0 && t === TILE.FLOOR && tr > 0) {
          const f = Math.min(1, tr / k);
          const sx = col * TILE_PX;
          const sy = fieldTop + y * TILE_PX;
          ctx.fillStyle = f >= 1 ? 'rgba(150,200,230,0.30)' : 'rgba(150,150,150,0.22)';
          ctx.fillRect(sx + 2, sy + TILE_PX - 2 - (TILE_PX - 4) * f * 0.5, TILE_PX - 4, (TILE_PX - 4) * f * 0.5);
          if (f >= 1) {
            ctx.strokeStyle = 'rgba(150,200,230,0.55)';
            ctx.strokeRect(sx + 1.5, sy + 1.5, TILE_PX - 3, TILE_PX - 3);
          }
        }
      }
    }

    // v2（中#5）: 揺れが下がる踊り場を地面に淡く塗る。梁で編んだ回廊（woven）は水色、梁なしの塔のレーン（lane）は薄い緑。
    // HUDの行は増やさない（「▼回廊」の文字だけだった範囲を絵で見せる）
    if (s.resource === 'tremor') {
      for (const t of s.turrets) {
        const range = Math.floor(t.patrolRange ?? 0);
        const woven = (t.topBeamLevel ?? 0) > 0;
        const [lo, hi] = woven ? (t.corridorLanes ?? [t.y, t.y]) : [t.y, t.y];
        const x0 = Math.max(camLeft, t.x - range);
        const x1 = Math.min(camLeft + VIEW_W - 1, t.x + range);
        if (x1 < x0) continue;
        ctx.fillStyle = woven ? 'rgba(120,200,255,0.16)' : 'rgba(140,230,140,0.10)';
        ctx.fillRect((x0 - camLeft) * TILE_PX, fieldTop + lo * TILE_PX, (x1 - x0 + 1) * TILE_PX, (hi - lo + 1) * TILE_PX);
      }
    }

    // 032: 支えられた列（支柱の前後propSpan列）を地面の下端に茶色の帯で、支柱を太い縦の柱で描く。建てかけは進捗の高さまで
    if (s.resource === 'tremor' && s.map.props.length > 0) {
      const span = s.map.propSpan;
      ctx.fillStyle = 'rgba(205,140,70,0.16)';
      for (const q of s.map.props) {
        const x0 = Math.max(camLeft, q.x - span);
        const x1 = Math.min(camLeft + VIEW_W - 1, q.x + span);
        if (x1 < x0) continue;
        ctx.fillRect((x0 - camLeft) * TILE_PX, fieldTop, (x1 - x0 + 1) * TILE_PX, viewH);
      }
      for (const q of s.map.props) {
        const col = q.x - camLeft;
        if (col < 0 || col >= VIEW_W) continue;
        SP.drawProp(ctx, col * TILE_PX, fieldTop, TILE_PX, viewH);
      }
    }
    if (s.player.propWork) {
      const w = s.player.propWork;
      const col = w.x - camLeft;
      if (col >= 0 && col < VIEW_W) {
        const h = (viewH * w.progress) / w.total;
        ctx.fillStyle = 'rgba(200,138,62,0.7)';
        ctx.fillRect(col * TILE_PX + TILE_PX / 2 - 3, fieldTop + viewH - h, 6, h);
      }
    }

    // 030: 割れ目（紫に光り、売値と閉じるまでの秒を出す）
    for (const r of s.map.rifts) {
      const col = r.x - camLeft;
      if (col < 0 || col >= VIEW_W) continue;
      const sx = col * TILE_PX;
      const sy = fieldTop + r.y * TILE_PX;
      const pulse = 0.5 + 0.5 * Math.sin(s.tick / 2);
      ctx.strokeStyle = `rgba(220,160,255,${0.5 + 0.5 * pulse})`;
      ctx.lineWidth = 2;
      ctx.strokeRect(sx + 2, sy + 2, TILE_PX - 4, TILE_PX - 4);
      ctx.lineWidth = 1;
      ctx.fillStyle = '#fff';
      ctx.font = '9px monospace';
      ctx.fillText(`¥${r.value}`, sx + 3, sy + 11);
      ctx.fillText(`${Math.max(0, (r.closesAt - s.tick) / 10).toFixed(1)}`, sx + 3, sy + 23);
    }

    // 047: 雨の翌日の濡れた帯（青く薄い幕。当たった樋のまわりは乾いた床の点線）、濡れた鉱脈の売値、樋
    if ((s.troughRules?.mode ?? 0) > 0) {
      const W0 = VIEW_W * TILE_PX;
      const tr = s.troughRules;
      for (const z of s.wetZones ?? []) {
        if (tr.rainTremor <= 0) break;
        const [lo, hi] = s.rainLanes[z];
        ctx.fillStyle = 'rgba(70,120,190,0.10)';
        ctx.fillRect(0, fieldTop + lo * TILE_PX, W0, (hi - lo + 1) * TILE_PX);
      }
      if (s.troughs.some((t) => t.hit) && tr.dry > 0) {
        // 乾いた足場（樋のまわり、dryLane なら樋のレーンの拠点側も）を明るい点線で。乾いた床が晴れより軽い時（dryTremor）は薄い黄の地も敷く
        ctx.strokeStyle = 'rgba(200,230,255,0.55)';
        ctx.setLineDash([3, 3]);
        for (let y = 0; y < LANE_COUNT; y++)
          for (let x = camLeft; x < camLeft + VIEW_W; x++) {
            const inZone = (s.wetZones ?? []).some((z) => s.rainLanes[z][0] <= y && y <= s.rainLanes[z][1]);
            if (!inZone || !troughDry(s, x, y)) continue;
            if ((tr.dryTremor ?? 0) > 0) {
              ctx.fillStyle = 'rgba(255,236,170,0.08)';
              ctx.fillRect((x - camLeft) * TILE_PX, fieldTop + y * TILE_PX, TILE_PX, TILE_PX);
            }
            ctx.strokeRect((x - camLeft) * TILE_PX + 3, fieldTop + y * TILE_PX + 3, TILE_PX - 6, TILE_PX - 6);
          }
        ctx.setLineDash([]);
      }
      // 3回目（v2 見た目(1)）: 据えた樋が雨を待つ間、明日濡れた鉱脈になる壁を薄く光らせる（見えて今夜その帯に雨＝青く強く、分からない＝薄く）
      for (const t of s.troughs) {
        if (t.hit !== null || !t.preview) continue;
        const zone = t.y <= 1 ? 0 : t.y === 2 ? 1 : 2;
        const sure = s.rainKnown && (s.nextRain ?? []).includes(zone);
        const miss = s.rainKnown && !sure;
        if (miss) continue;
        for (const [x, y] of t.preview) {
          if (x < camLeft || x >= camLeft + VIEW_W) continue;
          const px = (x - camLeft) * TILE_PX;
          const py = fieldTop + y * TILE_PX;
          const k = 0.5 + 0.5 * Math.sin(now / 300 + x * 0.7 + y);
          ctx.fillStyle = sure ? `rgba(111,182,255,${0.12 + 0.1 * k})` : `rgba(180,210,240,${0.06 + 0.06 * k})`;
          ctx.fillRect(px + 1, py + 1, TILE_PX - 2, TILE_PX - 2);
          JU.glowFrame(ctx, px + 2, py + 2, TILE_PX - 4, TILE_PX - 4, sure ? '#6fb6ff' : '#b4d2f0', (sure ? 0.35 : 0.2) + 0.25 * k);
          // 小さな水滴の印（右上）
          ctx.fillStyle = sure ? '#9cc8ff' : '#c8dcf0';
          ctx.beginPath();
          ctx.moveTo(px + TILE_PX - 7, py + 3);
          ctx.quadraticCurveTo(px + TILE_PX - 3, py + 9, px + TILE_PX - 7, py + 10);
          ctx.quadraticCurveTo(px + TILE_PX - 11, py + 9, px + TILE_PX - 7, py + 3);
          ctx.fill();
        }
      }
      for (const w of s.wets) {
        const col = w.x - camLeft;
        if (col < 0 || col >= VIEW_W) continue;
        // 3回目（v2 見た目(2)）: 売値の札は濡れた帯の幕（青）と分けてお金の金色
        this.tag(`¥${w.value}`, col * TILE_PX + 3, fieldTop + w.y * TILE_PX + 11, '#ffd96a');
      }
      for (const t of s.troughs) {
        const col = t.x - camLeft;
        if (col < 0 || col >= VIEW_W) continue;
        const zone = t.y <= 1 ? 0 : t.y === 2 ? 1 : 2;
        const state = t.hit ? 'hit' : s.rainKnown ? ((s.nextRain ?? []).includes(zone) ? 'sure' : 'miss') : 'maybe';
        drawTroughSprite(ctx, col * TILE_PX, fieldTop + t.y * TILE_PX, TILE_PX, state, now);
      }
      // 047 2回目（v1 見た目(3)）: 濡れた鉱脈が画面の外にある時は、その側の端に矢印と数（レーンごと）
      const offL = new Map<number, number>();
      const offR = new Map<number, number>();
      for (const w of s.wets) {
        if (w.x < camLeft) offL.set(w.y, (offL.get(w.y) ?? 0) + 1);
        else if (w.x >= camLeft + VIEW_W) offR.set(w.y, (offR.get(w.y) ?? 0) + 1);
      }
      const pulse = 0.65 + 0.35 * Math.sin(now / 220);
      for (const [side, m] of [[-1, offL], [1, offR]] as const) {
        for (const [y, n] of m) {
          const cy = fieldTop + (y + 0.5) * TILE_PX;
          const ex = side < 0 ? 4 : W0 - 4;
          ctx.globalAlpha = pulse;
          ctx.fillStyle = '#6fb6ff';
          ctx.beginPath();
          ctx.moveTo(ex, cy);
          ctx.lineTo(ex - side * 12, cy - 9);
          ctx.lineTo(ex - side * 12, cy + 9);
          ctx.fill();
          ctx.globalAlpha = 1;
          const txt = `濡れた鉱脈${n}`;
          ctx.font = 'bold 11px sans-serif';
          const tw = ctx.measureText(txt).width;
          this.tag(txt, side < 0 ? ex + 15 : ex - 15 - tw - 6, cy + 4, '#d6ecff');
        }
      }
      // 据えられる所に立っている時は、頭の上に「Y 樋」を出す（見える条件では今夜の雨の帯の時だけ）
      const p = s.player;
      const pz = p.y <= 1 ? 0 : p.y === 2 ? 1 : 2;
      if (!s.over && s.troughWhyNot === null && (s.weather !== 1 || (s.nextRain ?? []).includes(pz))) {
        const col = p.x - camLeft;
        if (col >= 0 && col < VIEW_W) {
          const bob = Math.sin(now / 180) * 2;
          this.tag('Y 樋', col * TILE_PX + 2, fieldTop + p.y * TILE_PX - 4 + bob, '#8fd0ff');
        }
      }
    }

    // 拠点（ホーム + 前線拠点、保護範囲を縦帯で表示。HP割合で色を暗くする）
    for (const base of s.bases) {
      const r = base.isHome ? s.map.homeRadius : s.map.outpostRadius;
      const sx = (base.x - camLeft) * TILE_PX;
      if (sx < -r * TILE_PX * 2 || sx > VIEW_W * TILE_PX) continue;
      const hpRatio = Math.max(0, base.hp / base.maxHp);
      const alpha = 0.15 + 0.25 * hpRatio;
      ctx.fillStyle = base.isHome ? `rgba(52,152,219,${alpha})` : `rgba(46,204,113,${alpha})`;
      ctx.fillRect(sx - r * TILE_PX, fieldTop, r * 2 * TILE_PX, viewH);
      ctx.fillStyle = base.isHome ? '#3498db' : '#2ecc71';
      ctx.fillRect(sx - 2, fieldTop, 4, viewH);
      // 041: 区画の地盤（レーンごと）。拠点圏を薄く塗り、左端に地盤の絵と自由長の上限を出す
      if (base.grounds) {
        for (let y = 0; y < LANE_COUNT; y++) {
          const g = base.grounds[y];
          ctx.fillStyle = GROUND_TINT[g];
          ctx.fillRect(sx - r * TILE_PX, fieldTop + y * TILE_PX, r * 2 * TILE_PX, TILE_PX);
          const ix = sx - r * TILE_PX + 2;
          const iy = fieldTop + y * TILE_PX + 2;
          drawGroundSwatch(ctx, g, ix, iy, 14);
          ctx.fillStyle = '#fff';
          ctx.font = 'bold 11px sans-serif';
          ctx.fillText(`${base.slenders?.[y] ?? ''}`, ix + 16, iy + 11);
        }
      }
      // 2026-11-24: 拠点は家の絵（ホームは青い屋根、前哨は緑の屋根）
      SP.drawHouse(ctx, sx, fieldTop + viewH - 2, TILE_PX * 0.9, base.isHome ? '#3498db' : '#2ecc71');
      // 043 3回目: 昼に柵が次の夜の帯を塞いでいない拠点に赤い「柵なし」
      if (base.fenceNext === false) {
        ctx.font = 'bold 12px sans-serif';
        ctx.fillStyle = '#ff4d4d';
        ctx.fillText('柵なし', sx - 18, fieldTop + viewH - TILE_PX * 0.9 - 6);
      }
      // 拠点HPバー（保護帯の上端）
      ctx.fillStyle = '#000';
      ctx.fillRect(sx - r * TILE_PX, fieldTop, r * 2 * TILE_PX, 4);
      ctx.fillStyle = hpRatio > 0.5 ? '#2ecc71' : hpRatio > 0.25 ? '#f1c40f' : '#e74c3c';
      ctx.fillRect(sx - r * TILE_PX, fieldTop, r * 2 * TILE_PX * hpRatio, 4);
    }

    // 採掘中タイルの進捗バー
    if (s.player.digging) {
      const d = s.player.digging;
      const col = d.x - camLeft;
      if (col >= 0 && col < VIEW_W) {
        const ratio = 1 - d.remaining / d.total;
        ctx.fillStyle = '#000';
        ctx.fillRect(col * TILE_PX, fieldTop + d.y * TILE_PX + TILE_PX - 5, TILE_PX, 4);
        ctx.fillStyle = '#f1c40f';
        ctx.fillRect(col * TILE_PX, fieldTop + d.y * TILE_PX + TILE_PX - 5, TILE_PX * ratio, 4);
      }
    }

    // バリケード
    for (const b of s.barricades) {
      const sx = (b.x - camLeft) * TILE_PX;
      if (sx < -TILE_PX || sx > VIEW_W * TILE_PX) continue;
      const sy = fieldTop + b.y * TILE_PX;
      SP.drawBarricade(ctx, sx, sy, TILE_PX);
      const ratio = Math.max(0, b.hp / b.maxHp);
      ctx.fillStyle = '#000';
      ctx.fillRect(sx, sy - 4, TILE_PX, 3);
      ctx.fillStyle = '#e67e22';
      ctx.fillRect(sx, sy - 4, TILE_PX * ratio, 3);
      this.drawObstacleMarks(sx, sy, b.quality, b.linked);
    }

    // 拠点防衛タレット（016新規。バリケードと区別できる青系の外観＋充填中は暗く見せる）
    for (const t of s.turrets) {
      const sx = (t.x - camLeft) * TILE_PX;
      if (sx < -TILE_PX || sx > VIEW_W * TILE_PX) continue;
      const sy = fieldTop + t.y * TILE_PX;
      SP.drawTurret(ctx, sx, sy, TILE_PX, -Math.PI / 2 + Math.sin(s.tick / 15 + t.id) * 0.9);
      const ratio = Math.max(0, t.hp / t.maxHp);
      ctx.fillStyle = '#000';
      ctx.fillRect(sx, sy - 4, TILE_PX, 3);
      ctx.fillStyle = '#4aa3e0';
      ctx.fillRect(sx, sy - 4, TILE_PX * ratio, 3);
      this.drawObstacleMarks(sx, sy, t.quality, t.linked, t.shielded ?? false);
      this.drawTowerGauge(sx, sy, t, s.towerRules.maxHeight, s.towerRules.rainLimit ?? 3);
      // 049: 塔の足元の樋（今夜の雨の支え）。雨が降っている帯なら水が流れる。隣に立って据えられる塔には点線の予告
      const zone = t.y <= 1 ? 0 : t.y === 2 ? 1 : 2;
      if ((t.trough ?? 0) > 0) {
        const raining = (s.rainFalling ?? []).includes(zone) || (s.phase === 'night' && s.rainZones.includes(zone));
        drawTowerGutter(ctx, sx, sy, TILE_PX, t.trough ?? 0, raining, now);
        // 049 v0.3.0（v2 見た目(4)）: 塔の左下に「+2☂」の札（当たって射程が伸びた夜は「射程+1」も）
        const rangeOn = (s.towerTroughRules?.range ?? 0) > 0 && s.phase === 'night' && s.rainZones.includes(zone);
        const label = `+${t.trough}☂${rangeOn ? ` 射程+${s.towerTroughRules.range}` : ''}`;
        ctx.save();
        ctx.font = 'bold 11px sans-serif';
        const lw = ctx.measureText(label).width + 6;
        // 049 final（v3 の持ち越し）: 画面の左端・右端の塔でも札が切れないよう、盤面の内側へ寄せる
        const lx = Math.min(Math.max(sx - 2, 2), VIEW_W * TILE_PX - lw - 2);
        ctx.fillStyle = 'rgba(10,30,50,0.8)';
        ctx.fillRect(lx, sy + TILE_PX - 14, lw, 13);
        ctx.fillStyle = rangeOn ? '#ffe680' : '#8fe8ff';
        ctx.fillText(label, lx + 3, sy + TILE_PX - 4);
        ctx.restore();
        if (rangeOn) {
          // 当たった塔の射程の輪（伸びた分）を淡い金色で
          ctx.save();
          ctx.strokeStyle = `rgba(255,220,110,${0.35 + 0.15 * Math.sin(now / 250)})`;
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(sx + TILE_PX / 2, sy + TILE_PX / 2, ((t.range ?? 2) + 0.5) * TILE_PX, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      } else if (t.troughNext && t.troughNext.why === null && Math.abs(t.x - s.player.x) + Math.abs(t.y - s.player.y) === 1) {
        drawTowerGutter(ctx, sx, sy, TILE_PX, 0, false, now, true);
      }
    }

    // 049: 据えられる塔の隣に立っている時は、頭の上に「Y 樋 +段 ¥値段 帯の見込み」（据えられる時だけ明るく）
    if (!s.over && (s.troughRules?.mode ?? 0) === 2 && s.troughWhyNot === null) {
      const p = s.player;
      const t = s.turrets.find((q) => q.height > 0 && Math.abs(q.x - p.x) + Math.abs(q.y - p.y) === 1 && q.troughNext && q.troughNext.why === null);
      const col = p.x - camLeft;
      if (t && t.troughNext && col >= 0 && col < VIEW_W) {
        const z = t.y <= 1 ? 0 : t.y === 2 ? 1 : 2;
        const odds = s.rainOdds ? `${RAIN_NAME[z]}${Math.round(s.rainOdds[z] * 100)}%` : `${RAIN_NAME[z]}?`;
        const bob = Math.sin(now / 180) * 2;
        this.tag(`Y 樋 +${t.troughNext.lift}段 ¥${t.troughNext.cost} ${odds}`, col * TILE_PX - 10, fieldTop + p.y * TILE_PX - 6 + bob, t.troughNext.cost > (s.troughRules?.cost ?? 20) ? '#ffb070' : '#8fd0ff');
      }
    }
    // 梁（024新規）: 繋がった塔の中心同士をオレンジの線で結び、架けた高さを数字で示す
    for (const b of s.beams) {
      const a = s.turrets.find((t) => t.id === b.aId);
      const c = s.turrets.find((t) => t.id === b.bId);
      if (!a || !c) continue;
      const ax = (a.x - camLeft) * TILE_PX + TILE_PX / 2;
      const ay = fieldTop + a.y * TILE_PX + TILE_PX / 2;
      const cx = (c.x - camLeft) * TILE_PX + TILE_PX / 2;
      const cy = fieldTop + c.y * TILE_PX + TILE_PX / 2;
      // v2: 梁はレイダーに狙われる弱点。耐久が減るほど赤く、細くなる
      const ratio = Math.max(0, b.hp / b.maxHp);
      ctx.strokeStyle = ratio > 0.6 ? '#e67e22' : ratio > 0.3 ? '#e74c3c' : '#ff2d2d';
      ctx.lineWidth = 1 + 2 * ratio;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(cx, cy);
      ctx.stroke();
      ctx.fillStyle = '#ffd59a';
      ctx.font = 'bold 10px monospace';
      ctx.fillText(`梁${b.level}${b.hp < b.maxHp ? ` ${Math.ceil(b.hp)}/${b.maxHp}` : ''}`, (ax + cx) / 2 - 8, (ay + cy) / 2 - 2);
    }

    // 043: 夜に敵が来る帯（昼は次の夜の帯を黄、夜は今夜の帯を赤）。盤面の右端の帯と三角の矢、拠点圏の東の端の薄い帯
    const band = s.phase === 'day' ? s.nextSide : s.side;
    if (s.sideMode > 0 && band >= 0) {
      const [lo, hi] = s.sideLanes[band];
      const col = s.phase === 'day' ? 'rgba(241,196,15,' : 'rgba(231,76,60,';
      const W0 = VIEW_W * TILE_PX;
      ctx.fillStyle = `${col}0.55)`;
      ctx.fillRect(W0 - 10, fieldTop + lo * TILE_PX, 10, (hi - lo + 1) * TILE_PX);
      const my = fieldTop + ((lo + hi + 1) / 2) * TILE_PX;
      ctx.beginPath();
      ctx.moveTo(W0 - 30, my);
      ctx.lineTo(W0 - 12, my - 12);
      ctx.lineTo(W0 - 12, my + 12);
      ctx.closePath();
      ctx.fill();
      for (const base of s.bases) {
        const r = base.isHome ? s.map.homeRadius : s.map.outpostRadius;
        const ex = (base.x + r + 1 - camLeft) * TILE_PX;
        if (ex < -TILE_PX || ex > W0) continue;
        ctx.fillStyle = `${col}0.25)`;
        ctx.fillRect(ex, fieldTop + lo * TILE_PX, TILE_PX * 2, (hi - lo + 1) * TILE_PX);
      }
    }

    // 045: 雨。降っている帯は青い筋、昼の予報（次の夜の雨）は帯を点線で囲み盤面の左端に点線の雲（2回目: 右端の帯の矢と重ねない）
    {
      const W0 = VIEW_W * TILE_PX;
      for (const z of s.rainFalling ?? []) {
        const [lo, hi] = s.rainLanes[z];
        ctx.fillStyle = 'rgba(80,130,220,0.12)';
        ctx.fillRect(0, fieldTop + lo * TILE_PX, W0, (hi - lo + 1) * TILE_PX);
        ctx.strokeStyle = 'rgba(140,180,255,0.45)';
        ctx.lineWidth = 1;
        const off = (s.tick * 3) % 24;
        for (let y = lo * TILE_PX; y < (hi + 1) * TILE_PX; y += 12) {
          for (let x = -24 + off + ((y / 12) % 2) * 12; x < W0; x += 24) {
            ctx.beginPath();
            ctx.moveTo(x, fieldTop + y);
            ctx.lineTo(x - 4, fieldTop + y + 9);
            ctx.stroke();
          }
        }
        // 2回目（v1軽#5）: 雨雲は盤面の左端に（右端は敵の来る帯の矢）
        drawCloud(ctx, 4, fieldTop + lo * TILE_PX + 2, 28, false);
      }
      // 049: 確率つきの予報は帯ごとの左端に雲と「雨なら%」。見込みの強い帯ほど雲が濃い
      if (s.weather === 3 && s.rainOdds && s.phase === 'day' && !(s.rainFalling ?? []).length) {
        for (let z = 0; z < 3; z++) {
          const [lo, hi] = s.rainLanes[z];
          const pr = s.rainOdds[z];
          ctx.globalAlpha = 0.35 + 0.6 * pr;
          // ホームの拠点（左端）の塔と重ねないよう、右端の帯の矢の手前に置く
          // 049 v0.2.0（v1「次に直す」(2)）: 雲の大きさも見込みで（40%で小さく、90%で大きく）
          const cw = Math.round(18 + 18 * Math.max(0, Math.min(1, (pr - 0.2) / 0.75)));
          drawCloud(ctx, W0 - 90 - cw / 2, fieldTop + lo * TILE_PX + 2 + (36 - cw) / 4, cw, pr < 0.75);
          ctx.globalAlpha = 1;
          this.tag(`雨なら${Math.round(pr * 100)}%`, W0 - 74, fieldTop + lo * TILE_PX + 16, pr >= 0.8 ? '#6fb6ff' : pr >= 0.6 ? '#a9cfff' : '#c9d3dd');
          if (hi > lo) {
            ctx.fillStyle = `rgba(111,168,255,${0.05 + 0.08 * pr})`;
            ctx.fillRect(0, fieldTop + lo * TILE_PX, W0, (hi - lo + 1) * TILE_PX);
          } else {
            ctx.fillStyle = `rgba(111,168,255,${0.05 + 0.08 * pr})`;
            ctx.fillRect(0, fieldTop + lo * TILE_PX, W0, TILE_PX);
          }
        }
      }
      if (s.rainKnown) {
        for (const z of s.nextRain) {
          if ((s.rainFalling ?? []).includes(z)) continue;
          const [lo, hi] = s.rainLanes[z];
          ctx.strokeStyle = 'rgba(111,168,255,0.7)';
          ctx.setLineDash([4, 4]);
          ctx.strokeRect(1, fieldTop + lo * TILE_PX + 1, W0 - 2, (hi - lo + 1) * TILE_PX - 2);
          ctx.setLineDash([]);
          drawCloud(ctx, 4, fieldTop + lo * TILE_PX + 2, 28, true);
        }
      }
    }

    // 045 3回目: 濡れた鉱脈を掘る前に見せる。雨の降るレーンの鉱石は青く脈打つ光と水滴、昼の予報（次の夜の雨）の帯の鉱石は青い点線の縁
    {
      const zonesNow = s.rainFalling ?? [];
      const zonesNext = s.rainKnown && s.phase === 'day' ? (s.nextRain ?? []).filter((z) => !zonesNow.includes(z)) : [];
      const zoneOf = (y: number, zs: number[]) => zs.some((z) => s.rainLanes[z][0] <= y && y <= s.rainLanes[z][1]);
      if (zonesNow.length || zonesNext.length) {
        const pulse = 0.5 + 0.5 * Math.sin(now / 260);
        for (let i = 0; i <= VIEW_W; i++) {
          const x = camC0 + i;
          if (x >= LENGTH) continue;
          const sx = (x - camLeft) * TILE_PX;
          for (let y = 0; y < LANE_COUNT; y++) {
            const t = s.map.tiles[x * LANE_COUNT + y];
            if (t !== TILE.ORE_COPPER && t !== TILE.ORE_IRON && t !== TILE.ORE_GOLD) continue;
            const sy = fieldTop + y * TILE_PX;
            if (zoneOf(y, zonesNow) && s.rainWetLeft !== 0) {
              JU.glowFrame(ctx, sx + 2, sy + 2, TILE_PX - 4, TILE_PX - 4, '#8cc8ff', pulse);
              // 水滴が鉱石の上を伝う
              const ph = ((now / 900 + (x * 7 + y * 3) * 0.13) % 1);
              ctx.fillStyle = 'rgba(200,232,255,0.9)';
              ctx.beginPath();
              ctx.ellipse(sx + TILE_PX * (0.3 + ((x + y) % 3) * 0.2), sy + TILE_PX * (0.15 + 0.7 * ph), 1.6, 2.4, 0, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillStyle = '#d9ecff';
              ctx.font = 'bold 9px sans-serif';
              ctx.fillText('+', sx + TILE_PX - 9, sy + 10);
            } else if (zoneOf(y, zonesNext) && s.rainWetLeft !== 0) {
              JU.glowFrame(ctx, sx + 2, sy + 2, TILE_PX - 4, TILE_PX - 4, '#6fa8ff', 0, true);
            }
          }
        }
      }
      // 泥の足跡（雨の帯で積荷を抱えて歩いた跡、4秒で消える）
      this.mudPrints.draw(ctx, now, (x, y) => ({ x: (x - camLeft) * TILE_PX, y: fieldTop + y * TILE_PX }));
    }

    // 041: 梁の柵（拠点圏の両端の境目、塞いでいるレーンに杭の列）
    for (const w of s.beamWalls ?? []) {
      const ratio = Math.max(0, w.hp / Math.max(1, w.maxHp));
      for (const side of [-1, 1]) {
        if (w.baseX === 0 && side < 0) continue;
        const ex = (w.baseX + side * (w.radius + 0.5) - camLeft) * TILE_PX + TILE_PX / 2 - 4;
        if (ex < -TILE_PX || ex > VIEW_W * TILE_PX) continue;
        drawPalisade(ctx, ex, fieldTop + w.lo * TILE_PX, (w.hi - w.lo + 1) * TILE_PX, ratio);
      }
    }

    // 敵（夜間レイダーは赤い外枠で通常の前線敵と区別する）
    this.interp.keep(['player', ...s.enemies.map((e) => `e${e.id}`)]);
    for (const e of s.enemies) {
      const ep = this.interp.get(`e${e.id}`, e.x, e.y, now);
      const sx = (ep.x - camLeft) * TILE_PX;
      if (sx < -TILE_PX || sx > VIEW_W * TILE_PX) continue;
      const sy = fieldTop + ep.y * TILE_PX;
      SP.drawShadow(ctx, sx + TILE_PX / 2, sy + TILE_PX * 0.93, TILE_PX * (e.type === 'brute' ? 0.8 : 0.6));
      if (e.isRaider) {
        // 夜のレイダーは赤い光の輪
        ctx.fillStyle = 'rgba(231,76,60,0.35)';
        ctx.beginPath();
        ctx.arc(sx + TILE_PX / 2, sy + TILE_PX / 2, TILE_PX * 0.55, 0, Math.PI * 2);
        ctx.fill();
      }
      {
        const wm = Math.max(1, e.windupMax ?? 1);
        const atkK = JU.clamp01(1 - (now - (this.enemyHitAt.get(e.id) ?? -1e9)) / 180);
        SP.drawEnemy(ctx, sx + TILE_PX / 2, sy + TILE_PX * 0.48, TILE_PX * 0.92, ENEMY_SHAPE[e.type] ?? 'grunt', ENEMY_COLOR[e.type] ?? '#999', e.x > s.player.x ? -1 : 1, {
          bob: ep.moving ? ep.walk : ((now / 900 + e.id * 0.37) % 1) * 0.35,
          flash: this.flash.level(`e${e.id}`, now, 140),
          lunge: atkK,
          windup: (e.windup ?? 0) > 0 ? 1 - (e.windup ?? 0) / wm : 0,
          squash: (e.stun ?? 0) > 0 ? -0.15 : 0,
        });
      }
      // 041: 梁の柵で止められて梁を叩いているレイダーは橙の輪
      if (e.heldBy !== undefined) {
        ctx.strokeStyle = '#ff9f1a';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(sx + TILE_PX / 2, sy + TILE_PX / 2, TILE_PX * 0.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 1;
      }
      // 038: 大振りの予兆。閉じていく輪（短い予兆ほど赤紫）、打つ直前4tickは塗る。空振りの隙は黄色い輪
      if ((e.windup ?? 0) > 0) {
        const wm = Math.max(1, e.windupMax ?? 1);
        const left = (e.windup ?? 0) / wm;
        const fast = Math.min(1, Math.max(0, (16 - wm) / 11));
        const col = `rgb(${Math.round(255)},${Math.round(200 - 150 * fast)},${Math.round(80 + 150 * fast)})`;
        ctx.strokeStyle = col;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(sx + TILE_PX / 2, sy + TILE_PX / 2, TILE_PX * (0.5 + 0.9 * left), 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 1;
        // 2回目（v1軽微#7）: 手の届くマス（ここから出れば空振り）は打つ直前4tickだけ、枠と塗りで示す（ふだんは輪だけ＝隣の敵にかからない）
        if ((e.windup ?? 0) <= 4) {
          const r = e.range + TUNE.strikeSlack;
          ctx.fillStyle = 'rgba(255,60,160,0.28)';
          ctx.fillRect(sx - TILE_PX * r, sy - TILE_PX * r, TILE_PX * (1 + 2 * r), TILE_PX * (1 + 2 * r));
          ctx.strokeStyle = 'rgba(255,120,200,0.85)';
          ctx.lineWidth = 2;
          ctx.strokeRect(sx - TILE_PX * r, sy - TILE_PX * r, TILE_PX * (1 + 2 * r), TILE_PX * (1 + 2 * r));
          ctx.lineWidth = 1;
          // 3回目（v2軽微）: 枠のすぐ外の床に「ここなら空振り」の緑の点（プレイヤーに近い側の辺だけ＝逃げ先が一目で分かる）
          const dxp = Math.sign(s.player.x - e.x);
          const dyp = Math.sign(s.player.y - e.y);
          ctx.fillStyle = 'rgba(120,255,140,0.9)';
          for (let k = -r - 1; k <= r + 1; k++) {
            const pts: [number, number][] = [];
            if (dxp !== 0) pts.push([dxp * (r + 1), k]);
            if (dyp !== 0) pts.push([k, dyp * (r + 1)]);
            if (dxp === 0 && dyp === 0) pts.push([k, -r - 1], [k, r + 1]);
            for (const [ox, oy] of pts) {
              ctx.beginPath();
              ctx.arc(sx + TILE_PX * (ox + 0.5), sy + TILE_PX * (oy + 0.5), Math.max(2, TILE_PX * 0.12), 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
      } else if ((e.stun ?? 0) > 0) {
        ctx.strokeStyle = '#ffe066';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx + TILE_PX / 2, sy + TILE_PX / 2, TILE_PX * 0.6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 1;
      }
      const ratio = Math.max(0, e.hp / e.maxHp);
      ctx.fillStyle = '#000';
      ctx.fillRect(sx, sy - 4, TILE_PX, 3);
      ctx.fillStyle = '#2ecc71';
      ctx.fillRect(sx, sy - 4, TILE_PX * ratio, 3);
    }

    // 038: 空振りの文字
    ctx.font = 'bold 13px sans-serif';
    for (const wmk of s.whiffMarks ?? []) {
      const sx = (wmk.x - camLeft) * TILE_PX;
      const sy = fieldTop + wmk.y * TILE_PX - 6 - (s.tick - wmk.tick) * 1.5;
      ctx.fillStyle = '#ffe066';
      ctx.fillText('空振り', sx - 4, sy);
    }
    // プレイヤー
    const psx = (pPos.x - camLeft) * TILE_PX;
    const psy = fieldTop + pPos.y * TILE_PX;
    // 2026-11-24: プレイヤーは人の形（黄色いヘルメット・青い服・つるはし）。ダッシュ可能な時は黄色い光
    // 2026-12-02: 補間した位置で歩き、掘る・叩く時はつるはしを振る、被弾で白く光り目が「><」
    if (s.player.x !== this.lastPx) this.face = s.player.x > this.lastPx ? 1 : -1;
    this.lastPx = s.player.x;
    if (s.player.digging) this.face = s.player.digging.x > s.player.x ? 1 : s.player.digging.x < s.player.x ? -1 : this.face;
    const digging = !!s.player.digging || !!s.player.towerWork;
    // 045 3回目: 雨の帯（泥）で掘る・積荷を抱えて歩く間は重い。振りの周期を rainDigTicks 倍近くまで伸ばし、打った瞬間に沈み込んで泥がはねる
    const inRain = (s.rainFalling ?? []).some((z) => s.rainLanes[z][0] <= s.player.y && s.player.y <= s.rainLanes[z][1]);
    const digY = s.player.digging ? s.player.digging.y : s.player.y;
    const mudDig = !!s.player.digging && (s.towerRules.rainDigTicks ?? 1) > 1 && (s.rainFalling ?? []).some((z) => s.rainLanes[z][0] <= digY && digY <= s.rainLanes[z][1]);
    const period = mudDig ? 320 * Math.max(1.6, (s.towerRules.rainDigTicks ?? 1) * 0.75) : 320;
    const swingK = (now - this.swingAt) / (mudDig ? 420 : 260);
    const swing = swingK >= 0 && swingK < 1 ? swingK : digging ? (now / period) % 1 : 0;
    if (mudDig && s.player.digging) {
      const beat = Math.floor(now / period);
      if (beat !== this.mudBeat && (now / period) % 1 > 0.65) {
        this.mudBeat = beat;
        const d = s.player.digging;
        this.parts.emit((d.x + 0.5) * TILE_PX - (d.x > s.player.x ? TILE_PX * 0.35 : d.x < s.player.x ? -TILE_PX * 0.35 : 0), (d.y + 0.75) * TILE_PX, { count: 7, colors: ['#5a4030', '#7a5a40', '#9cc8ff'], speed: [40, 120], angle: -Math.PI / 2, spread: 1.3, life: [0.3, 0.6], size: [2, 3.5], gravity: 420, shape: 'circle' });
        this.shake.add(0.03);
      }
    }
    // 047: 雨の道を外した（rainMoveTicks 1）ので、積荷が重い泥の足跡は rainMoveTicks>1 の時だけ
    const heavy = inRain && (s.towerRules.rainMoveTicks ?? 1) > 1 && s.player.cargoUnits > 0 && pPos.moving;
    SP.drawShadow(ctx, psx + TILE_PX / 2, psy + TILE_PX * 0.95, TILE_PX * 0.6);
    SP.drawPlayer(ctx, psx + TILE_PX / 2, psy + TILE_PX * 0.5, TILE_PX * 0.95, {
      face: this.face,
      glow: s.player.dashCd === 0 ? 'rgba(241,196,15,0.28)' : 'rgba(255,255,255,0.12)',
      walk: pPos.moving ? pPos.walk : 0,
      swing,
      flash: this.flash.level('player', now, 160),
      squash: mudDig ? (swing > 0.6 && swing < 0.9 ? -0.14 : 0.02) : heavy ? -0.06 + 0.04 * Math.sin(now / 90) : swing > 0.6 && swing < 0.8 ? -0.08 : 0,
      idle: now,
    });
    // 047 2回目（v1 見た目(1)）: 自分が樋の上に立つと樋が隠れるので、足元の右下に小さな樋の札を重ねる
    if ((s.troughRules?.mode ?? 0) > 0) {
      for (const t of s.troughs) {
        if (t.x !== s.player.x || t.y !== s.player.y) continue;
        const zone = t.y <= 1 ? 0 : t.y === 2 ? 1 : 2;
        const st = t.hit ? 'hit' : s.rainKnown ? ((s.nextRain ?? []).includes(zone) ? 'sure' : 'miss') : 'maybe';
        const bs = TILE_PX * 0.5;
        const bx = (t.x - camLeft) * TILE_PX + TILE_PX - bs + 2;
        const by = fieldTop + t.y * TILE_PX + TILE_PX - bs + 2;
        ctx.fillStyle = 'rgba(10,20,35,0.75)';
        ctx.fillRect(bx - 1, by - 1, bs + 2, bs + 2);
        drawTroughSprite(ctx, bx, by, bs, st, now);
        ctx.strokeStyle = st === 'miss' ? '#9aa4ae' : '#8fd0ff';
        ctx.strokeRect(bx - 1, by - 1, bs + 2, bs + 2);
      }
    }
    // 雨の道で積荷が重い時は足元に水しぶき
    if (pPos.moving && s.player.cargoUnits > 0 && (s.rainFalling ?? []).some((z) => s.rainLanes[z][0] <= s.player.y && s.player.y <= s.rainLanes[z][1]) && JU.fxRand() < 0.5) {
      this.parts.emit((pPos.x + 0.5) * TILE_PX, (s.player.y + 0.95) * TILE_PX, { count: 2, colors: ['#9cc8ff', '#d9ecff', '#6b4a32'], speed: [30, 80], angle: -Math.PI / 2, spread: 1.1, life: [0.2, 0.4], size: [1.5, 2.5], gravity: 500, shape: 'circle' });
    }
    // 3回目: 泥の足跡を残す（1歩ごと、左右交互）
    if (heavy) this.mudPrints.step(pPos.x + 0.5, s.player.y + 0.9, now);
    // 028: 踏ん張りの発動中は青い輪と残り秒数
    if (s.player.gritTicks > 0) {
      ctx.strokeStyle = '#4da6ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(psx + TILE_PX / 2, psy + TILE_PX / 2, TILE_PX * 1.2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.fillStyle = '#4da6ff';
      ctx.font = '10px monospace';
      ctx.fillText(`踏ん張り ${(s.player.gritTicks / 10).toFixed(1)}s`, psx - 10, psy - 4);
    }

    // 2026-12-02: 粒子（破片・火花・雨粒）と数字のポップ。ワールド座標 → 画面（camLeft と盤面の上端）
    this.drawRainParticles(s, camLeft, dt);
    if (this.laterFx.length) {
      const due = this.laterFx.filter((f) => f.at <= now);
      this.laterFx = this.laterFx.filter((f) => f.at > now);
      for (const f of due) this.parts.emit(f.x, f.y, { count: 6, colors: ['#9cc8ff', '#ffffff'], speed: [30, 90], angle: -Math.PI / 2, spread: 1.2, life: [0.4, 0.9], size: [2, 4], gravity: 300, shape: 'drop' });
    }
    this.parts.draw(ctx, camLeft * TILE_PX, -fieldTop);

    // 2026-12-02: 夜と夕暮れの暗さ。自分のランプ・拠点・塔のまわりだけ明るい（夜間の青暗いティントの置き換え）
    {
      const dusk = s.phase === 'day' && s.phaseTicksLeft < 300 ? (300 - s.phaseTicksLeft) / 300 : 0;
      const dawn = s.phase === 'night' && s.phaseTicksLeft < 80 ? s.phaseTicksLeft / 80 : 1;
      const dark = s.phase === 'night' ? 0.62 * dawn + 0.1 : dusk * 0.35;
      const rainDim = (s.rainFalling ?? []).length ? 0.06 : 0;
      const spots: JU.LightSpot[] = [{ x: psx + TILE_PX / 2, y: psy + TILE_PX * 0.3 - fieldTop, r: TILE_PX * 2.8, flicker: 0.04 }];
      for (const b of s.bases) spots.push({ x: (b.x + 0.5 - camLeft) * TILE_PX, y: viewH * 0.55, r: TILE_PX * (b.isHome ? 4.2 : 3.2), power: 0.9, flicker: 0.08 });
      for (const t of s.turrets) if (t.height > 0) spots.push({ x: (t.x + 0.5 - camLeft) * TILE_PX, y: (t.y + 0.3) * TILE_PX, r: TILE_PX * (1.2 + t.height * 0.12), power: 0.75, flicker: 0.12 });
      this.light.draw(ctx, 0, fieldTop, VIEW_W * TILE_PX, viewH, Math.min(0.85, dark + rainDim), '#070a1e', spots, now);
    }
    // 数字のポップは暗さの上に（夜でも読める）
    this.floats.draw(ctx, camLeft * TILE_PX, -fieldTop);
    // 被弾した瞬間は盤面の縁が赤く
    const hurtK = 1 - (now - this.hurtAt) / 350;
    if (hurtK > 0) {
      const g = ctx.createRadialGradient(VIEW_W * TILE_PX / 2, fieldTop + viewH / 2, viewH * 0.4, VIEW_W * TILE_PX / 2, fieldTop + viewH / 2, VIEW_W * TILE_PX * 0.6);
      g.addColorStop(0, 'rgba(255,0,0,0)');
      g.addColorStop(1, `rgba(255,30,30,${0.45 * hurtK})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, fieldTop, VIEW_W * TILE_PX, viewH);
    }
    ctx.restore();
    // 日暮れ・夜明けの帯（盤面の真ん中に大きく、弾んで出て消える）
    if (this.banner) {
      const k = (now - this.banner.at) / 1800;
      if (k >= 1) this.banner = null;
      else {
        const a = k < 0.15 ? JU.easeOutBack(k / 0.15) : 1;
        ctx.save();
        ctx.globalAlpha = k > 0.75 ? 1 - (k - 0.75) / 0.25 : 1;
        const cy = fieldTop + viewH / 2;
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(0, cy - 30 * a, VIEW_W * TILE_PX, 60 * a);
        ctx.textAlign = 'center';
        ctx.font = `bold ${Math.round(30 * a)}px sans-serif`;
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#000';
        ctx.strokeText(this.banner.text, VIEW_W * TILE_PX / 2, cy + 4);
        ctx.fillStyle = this.banner.color;
        ctx.fillText(this.banner.text, VIEW_W * TILE_PX / 2, cy + 4);
        ctx.font = '13px sans-serif';
        ctx.fillStyle = '#ddd';
        ctx.fillText(this.banner.sub, VIEW_W * TILE_PX / 2, cy + 22);
        ctx.restore();
      }
    }

    // 3回目（v2中#1）: 救助は待たせずに夜明けまで飛ばすので、その間に起きたことを6秒だけ報告する
    const rep = s.rescueReport;
    if (rep && rep.skippedTicks === 0 && s.tick - rep.untilTick < RESCUE_REPORT_TICKS) {
      // 028: 時間は失わない。失ったのは抱えた積荷だけ
      ctx.fillStyle = 'rgba(0,0,0,0.75)';
      ctx.fillRect(0, fieldTop + 4, VIEW_W * TILE_PX, 24);
      ctx.fillStyle = '#ff9f80';
      ctx.font = '12px monospace';
      ctx.fillText(
        `倒れてホームへ運ばれた  抱えた積荷¥${rep.cargoLost}を失った${rep.cargoKept > 0 ? `（塔の見張りが¥${rep.cargoKept}を拾って届けた）` : ''}  お金・時間・装備は無事`,
        8,
        fieldTop + 20,
      );
    } else if (rep && s.tick - rep.untilTick < RESCUE_REPORT_TICKS) {
      const lines = [
        `倒れて朝まで運ばれた（${rep.skippedTicks}tickを失った）  積荷¥${rep.cargoLost}を失い、救助費${rep.fee}`,
        `その間: 塔と拠点がレイダー${rep.raidersKilled}体を撃破  拠点の被害${Math.round(rep.baseDamage)}（ホーム−${Math.round(rep.homeHpLost)}）` +
          `${rep.towersLost > 0 ? `  塔${rep.towersLost}基を失った` : ''}${rep.outpostsLost > 0 ? `  前哨${rep.outpostsLost}を失った` : ''}`,
      ];
      ctx.fillStyle = 'rgba(0,0,0,0.75)';
      ctx.fillRect(0, fieldTop + 4, VIEW_W * TILE_PX, 40);
      ctx.fillStyle = '#ff9f80';
      ctx.font = '12px monospace';
      lines.forEach((l, i) => ctx.fillText(l, 8, fieldTop + 20 + i * 16));
    }

    // HUD（030: 028の17行を「揺れゲージ1本＋5行」に集約。注意線・危険線・被ダメ倍率・踏ん張りの点・割れ目の残り・粘った秒数はゲージに載せる）
    const W = VIEW_W * TILE_PX;
    // 2026-11-24: 凡例（何が人・敵・土・石・鉱石・建物か）
    ctx.fillStyle = '#0b0d10';
    ctx.fillRect(0, fieldTop + viewH, W, LEGEND_PX);
    SP.drawLegend(ctx, 6, fieldTop + viewH + 5, 20, LEGEND, W - 12);
    const hudY = fieldTop + viewH + LEGEND_PX;
    ctx.fillStyle = '#111';
    ctx.fillRect(0, hudY, W, HUD_PX);
    if (s.resource === 'tremor') this.drawTremorGauge(s, 6, hudY + 6, W - 12);
    const p = s.player;
    // 1行目: 抱えた物（倒れたら失う物）と被ダメ倍率
    ctx.fillStyle = p.dmgMult >= 2 ? '#ff6b6b' : '#fff';
    this.fitText(
      `積荷 ${p.cargoUnits}/${p.maxCapacity} ¥${p.cargoValue}${p.coverKeepNow > 0 ? ` 盾${Math.round(p.coverKeepNow * 100)}%` : ''}` +
        // 3回目: 無傷の帰還（HPが境目以上で積荷を入れるとscore+N。034では既定で無効、`?preset=032`で戻る）
        (p.cargoValue > 0 && p.soundHpAt > 0 ? (p.soundNow > 0 ? ` 今帰れば無傷+${p.soundNow}点` : ` (HP${p.soundHpAt}↑なら無傷)`) : '') +
        // 034: 余熱。拠点の外では「今帰れば次の遠征は揺れNから」、拠点の中では覚えている余熱。揺れの盾があれば量
        (TUNE.carryFrac > 0 ? (p.estTremorAtReturn === null ? (p.glow >= 1 ? ` 余熱: 次は揺れ${Math.round(p.glow)}から` : '') : ` 今帰れば次は揺れ${p.glowPreview}から${p.glowSpare < 1 ? `（冷め${Math.round((1 - p.glowSpare) * 100)}%）` : ''}`) : '') +
        (p.shield > 0 ? ` 盾${Math.round(p.shield)}` : '') +
        `  被ダメ×${p.dmgMult.toFixed(1)}  ` +
        // 032: 帰還の宣言の後は「帰るだけ」を最優先で出す
        (p.returnOnly ? (p.returnOnlyBy === 'rest' ? '休んだ＝帰るだけ（もう掘れない）' : '割れ目で帰るだけ（もう掘れない）') : '') +
        // 2回目: 踊り場の上では休んだ時の下がり方と代償（帰るだけ・帰り道の割れ目も無し）を先に見せる
        (!p.returnOnly && p.restRelief > 0 && p.tremor > 0 ? `休めば−${p.restRelief.toFixed(1)}/t＝帰るだけ(割れ目も無し) ` : '') +
        (p.returnOnly ? '' : p.rescueDownTicks > 0 ? `手当て中${p.rescueDownTicks}` : p.stakeRescue ? (p.rescueFee > 0 ? `倒れたら積荷＋¥${p.rescueFee}を失う` : '倒れたら積荷を失う') + (p.rescueHp < 1 ? `・HP${Math.round(p.rescueHp * 100)}%で運ばれる` : '') : rescueHint(p.rescueFee)),
      6,
      hudY + 60,
      W - 12,
    );
    // 039 2回目（v1軽微#6）: 拠点で治っている間は盤面の上に大きく「全快まであとN秒」（拠点の外では出さない）
    if (p.inBase && p.healFullSecs > 0 && (TUNE.baseRegen !== 4 || TUNE.healKnee > 0)) {
      ctx.save();
      ctx.font = 'bold 22px sans-serif';
      const msg = `全快まであと${p.healFullSecs.toFixed(1)}秒${p.baseRegen < TUNE.baseRegen ? '（傷が深い）' : ''}`;
      const mw = ctx.measureText(msg).width + 20;
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect((W - mw) / 2, fieldTop + 8, mw, 32);
      ctx.fillStyle = p.baseRegen < TUNE.baseRegen ? '#ff9f43' : '#7ee787';
      ctx.textAlign = 'center';
      ctx.fillText(msg, W / 2, fieldTop + 32);
      ctx.restore();
    }
    // 2行目: 身体と財布。039 3回目（v2軽微#5）: 回復の速さを色で出す（緑＝浅い傷で速く治る、橙＝傷が深く遅い、赤＝積荷をこぼす深さ）
    const hpFrac = p.hp / p.maxHp;
    ctx.fillStyle = TUNE.woundSpill > 0 && hpFrac < TUNE.woundBelow && !p.inBase ? '#ff6b6b' : TUNE.healKnee > 0 && hpFrac < TUNE.healKnee ? '#ff9f43' : TUNE.healKnee > 0 ? '#7ee787' : '#fff';
    this.fitText(
      `HP ${Math.max(0, Math.round(p.hp))}/${p.maxHp}  ATK ${p.atk}  防具Lv${p.armorLv}  ¥${p.money}${p.money < 0 ? '(借金)' : ''}  ドリル${p.drillPower}${TUNE.baseRegen !== 4 || TUNE.healKnee > 0 ? (p.inBase && p.healFullSecs > 0 ? `  回復${(p.baseRegen * 10).toFixed(0)}/秒${p.baseRegen < TUNE.baseRegen ? '(傷が深い)' : ''}` : TUNE.healKnee > 0 ? `  HP${Math.round(TUNE.healKnee * 100)}%未満は治りが遅い${TUNE.woundSpill > 0 ? `・${Math.round(TUNE.woundBelow * 100)}%未満は被弾で積荷をこぼす` : ''}` : '') : ''}  x${p.x}/${FIELD_WIDTH}${p.teleportUnlocked ? ' [T]' : ''}`,
      6,
      hudY + 77,
      W - 12,
    );
    // 3行目: 昼夜と今夜の予告
    ctx.fillStyle = s.phase === 'day' ? (s.nightWarning ? '#ff9f43' : '#f1c40f') : '#7f9cf5';
    const forecast = s.baseForecasts.map((f) => `${f.isHome ? '本' : '前'}${f.level === 'danger' ? '危' : f.level === 'caution' ? '注' : '安'}`).join(' ');
    this.fitText(
      `${s.phase === 'day' ? '昼' : '夜'} 残り${Math.ceil(s.phaseTicksLeft / 10)}秒  夜${s.metrics.nightsSurvived}回生存${s.nightWarning ? '  夜が近い!' : ''}  今夜: ${forecast || '-'}  誘引+${s.lureRaidCount}${p.coveringTowers > 0 ? `  援護${p.coveringTowers}` : ''}${TUNE.raidPlunder > 0 ? `  荒らされ¥${s.metrics.raidPlunder}` : ''}${TUNE.beamWall > 0 ? `  柵で止めた${s.metrics.beamHolds}${TUNE.wallStakes > 0 ? ` 杭が尽きた${s.metrics.stakesBroken}` : ''}` : ''}${sideText(s)}`,
      6,
      hudY + 94,
      W - 12,
    );
    // 045 2回目: 雨の行（雨が降っていれば青を濃く）
    if (s.weather) {
      ctx.fillStyle = (s.rainFalling ?? []).length ? '#6fb6ff' : '#a9c9ef';
      this.fitText(rainLine(s), 6, hudY + 111, W - 12);
    }
    // 4行目: 建てる物と、いちばん近い塔
    const tw = [...s.turrets].sort((a, b) => Math.abs(a.x - p.x) - Math.abs(b.x - p.x))[0];
    const work = p.towerWork;
    ctx.fillStyle = tw && (tw.overstress ?? 0) > 0 ? '#ff6b6b' : '#9fd3ff';
    this.fitText(
      `支柱¥${p.propCost}(${s.map.props.length}本${p.supported ? '・ここは支え有' : ''}) 柵¥${p.buildCosts.barricade} 砲¥${p.buildCosts.turret}(${p.turretsAtCurrentBase}/${p.maxTurretsPerBase}) 前哨¥${p.buildCosts.outpost}${p.canBuildOutpost ? '可' : ''}  ` +
        (p.propWork
          ? `支柱 ${p.propWork.progress}/${p.propWork.total}`
          : work
          ? `作業 ${work.kind === 'raise' ? '積み増し' : work.kind === 'unbeam' ? '梁を外す' : '梁'} ${work.progress}/${work.total}`
          : tw
            ? `塔#${tw.id}${tw.ground ? `(${tw.ground === 'rock' ? '岩' : tw.ground === 'marsh' ? '湿地' : '土'})` : ''} h${tw.height} 自由長${tw.freeLength}/${tw.slenderLimit} 圏${tw.patrolRange}${tw.topBeamLevel ? ` 梁${tw.topBeamLevel}` : ''}`
            : '塔なし'),
      6,
      hudY + 128,
      W - 12,
    );
    // 5行目: 記録と建材ロット（鑑定Lv1以上）
    ctx.fillStyle = '#aaa';
    const lotText = p.appraisalLv >= 1 ? ` ロット${p.buildLots.map((q, i) => `${i === selectedLot ? '>' : ''}${q === null ? '?' : q.toFixed(1)}`).join(' ')}` : '';
    this.fitText(
      `撃破${s.metrics.kills} 鉱石${s.metrics.oreMined} 割れ目${s.metrics.riftsMined}/${s.metrics.riftsOpened} 救助${s.metrics.rescues}  score ${s.metrics.score}${lotText}`,
      6,
      hudY + 145,
      W - 12,
    );
    ctx.fillStyle = '#777';
    this.fitText('1攻 2機 3耐 4ドリル 5支保 6速 7灯 8耐危 9積 0転送 Q防 Eスキャン Cチャージ V鑑定 F防具 P砲 B柵 O前哨 H積む G梁 K支柱 Y樋 Shift+移動=走る R=ダッシュ (止まる=休む)', 6, hudY + 162, W - 12, 10);

    // 2回目（v1中#5）: 拠点の中では余熱を画面の上に大きく出す（次の遠征の始まりの揺れ）
    if (!s.over && TUNE.carryFrac > 0 && p.estTremorAtReturn === null && p.glow >= 1) {
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(0, fieldTop + 4, W, 30);
      ctx.fillStyle = '#ff9f40';
      ctx.font = 'bold 20px monospace';
      ctx.fillText(`余熱 ${Math.round(p.glow)}`, 10, fieldTop + 26);
      ctx.fillStyle = '#ffd2a6';
      this.fitText(`次の遠征は揺れ${Math.round(p.glow)}から（売値+${Math.round(p.glow)}%・割れ目にも）`, 120, fieldTop + 24, W - 130, 13);
    }

    if (s.over) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(0, fieldTop, VIEW_W * TILE_PX, viewH);
      ctx.fillStyle = s.won ? '#2ecc71' : '#e74c3c';
      ctx.font = 'bold 22px monospace';
      ctx.fillText(s.won ? 'GOAL!' : 'GAME OVER', 30, fieldTop + viewH / 2);
      ctx.fillStyle = '#fff';
      ctx.font = '13px monospace';
      const reason = s.loseReason === 'homeDestroyed' ? 'ホーム陥落' : s.loseReason === 'playerHp' ? 'HP0' : '';
      ctx.fillText(`distance ${s.metrics.distanceReached}  score ${s.metrics.score}  ${reason}`, 20, fieldTop + viewH / 2 + 22);
    }
  }

  /** 幅に収まるまでフォントを小さくして描く（狭い画面で見出しの右端が欠けないように。029-final軽微#2） */
  private enemyHitAt = new Map<number, number>();
  /** 047: 売値などの小さな札（黒い縁取りの太字） */
  private tag(text: string, x: number, y: number, color: string): void {
    const ctx = this.ctx;
    ctx.font = 'bold 10px sans-serif';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.lineWidth = 1;
  }
  /** 047: Y を押したが樋を据えられなかった時、理由を頭の上に出す（main.ts から呼ぶ） */
  troughRefused(why: string): void {
    const s = this.prev;
    if (!s) return;
    this.floats.add((s.player.x + 0.5) * TILE_PX, s.player.y * TILE_PX - 8, `樋: ${why}`, '#ffb070', 13, 1.2);
  }
  /** 2026-12-02: 前の tick の state と比べて出来事を拾い、粒子・数字・揺れ・フラッシュを出す（描画だけ） */
  private detectEvents(a: GameState | null, b: GameState, now: number): void {
    if (!a || b.tick < a.tick || b.tick - a.tick > 50) return;
    const T = TILE_PX;
    const p = b.player;
    // 掘った: 土・石・鉱石のマスが床になった
    for (let i = 0; i < b.map.tiles.length; i++) {
      const was = a.map.tiles[i];
      if (was === b.map.tiles[i] || b.map.tiles[i] !== TILE.FLOOR || was === TILE.UNSCANNED) continue;
      const x = Math.floor(i / LANE_COUNT);
      const y = i % LANE_COUNT;
      const ore = was === TILE.ORE_COPPER || was === TILE.ORE_IRON || was === TILE.ORE_GOLD;
      const col = TILE_COLOR[was] ?? '#777';
      this.parts.emit((x + 0.5) * T, (y + 0.5) * T, { count: ore ? 16 : 10, colors: [col, SP.shade(col.startsWith('#') ? col : '#777777', -0.3), '#2b2118'], speed: [60, 190], life: [0.35, 0.8], size: [2.5, 5], floor: (y + 0.95) * T, jitter: T * 0.25 });
      this.parts.emit((x + 0.5) * T, (y + 0.7) * T, { count: 4, colors: ['#8b7a66'], speed: [10, 40], life: [0.5, 0.9], size: [5, 9], gravity: -30, shape: 'smoke' });
      if (ore) {
        this.parts.emit((x + 0.5) * T, (y + 0.5) * T, { count: 10, colors: ['#fff6c0', col], speed: [80, 220], life: [0.25, 0.5], size: [2, 3], gravity: 150, shape: 'spark' });
        // 2回目: 積荷に入ったことを自分の頭の上に（◆と積荷の数）。雨の帯の鉱石は上乗せを青で
        const got = p.cargoUnits > a.player.cargoUnits;
        this.floats.add((x + 0.5) * T, (y + 0.2) * T, got ? '鉱石!' : '積荷が満杯', got ? '#ffe680' : '#ff9f80', 13, 0.7);
        if (got) this.floats.add((p.x + 0.5) * T, p.y * T - 14, `◆ 積荷${p.cargoUnits}/${p.maxCapacity}`, col, 12, 0.9);
        if ((b.metrics.rainOreValue ?? 0) > (a.metrics.rainOreValue ?? 0)) this.floats.add((p.x + 0.5) * T, p.y * T - 28, `濡れた鉱脈 +¥${b.metrics.rainOreValue - a.metrics.rainOreValue}${b.rainWetLeft >= 0 ? `（今日あと${b.rainWetLeft}）` : ''}`, '#6fb6ff', 13, 1.0);
      }
      this.shake.add(ore ? 0.12 : 0.06);
      if (Math.abs(x - p.x) <= 1 && Math.abs(y - p.y) <= 1) this.swingAt = now;
    }
    // 047: 樋を据えた（木の粒・小さな揺れ・値段と見込み）、濡れた鉱脈を掘った（水しぶきと売値）
    if ((b.troughRules?.mode ?? 0) === 2 && b.towerTroughs.length > a.towerTroughs.length) {
      for (const q of b.towerTroughs.filter((o) => !a.towerTroughs.some((r) => r.id === o.id))) {
        const t = b.turrets.find((o) => o.id === q.id);
        if (!t) continue;
        const odds = b.rainOdds ? `${['北', '真ん中', '南'][q.zone]}${Math.round(b.rainOdds[q.zone] * 100)}%` : '今夜の雨しだい';
        this.parts.emit((t.x + 0.5) * T, (t.y + 0.85) * T, { count: 14, colors: ['#9fb3c4', '#5d6f80', '#6fb6ff'], speed: [40, 150], angle: -Math.PI / 2, spread: 1.7, life: [0.3, 0.7], size: [2, 4], gravity: 500, floor: (t.y + 0.95) * T });
        this.floats.add((t.x + 0.5) * T, t.y * T - 6, `樋 −¥${q.cost}  ${odds}なら+${q.lift}段`, q.cost > b.troughRules.cost ? '#ffb070' : '#8fd0ff', 14, 1.3);
      }
      this.shake.add(0.1);
      this.swingAt = now;
    } else if ((b.troughRules?.mode ?? 0) !== 2 && b.metrics.troughsPlaced > a.metrics.troughsPlaced) {
      const z = p.y <= 1 ? 0 : p.y === 2 ? 1 : 2;
      const sure = b.weather === 1 && (b.nextRain ?? []).includes(z);
      this.parts.emit((p.x + 0.5) * T, (p.y + 0.8) * T, { count: 12, colors: ['#8b5a2b', '#c8935a', '#5e3a1a'], speed: [40, 140], angle: -Math.PI / 2, spread: 1.6, life: [0.3, 0.7], size: [2, 4], gravity: 500, floor: (p.y + 0.95) * T });
      this.floats.add((p.x + 0.5) * T, p.y * T - 6, `樋 −¥${b.troughRules.cost}${sure ? '  明日 濡れた鉱脈' : b.weather === 2 ? '  (今夜の雨しだい)' : ''}`, sure ? '#6fb6ff' : '#cfe2ff', 14, 1.2);
      this.shake.add(0.1);
      this.swingAt = now;
    }
    if (b.metrics.wetMined > a.metrics.wetMined) {
      const v = b.metrics.wetValue - a.metrics.wetValue;
      this.parts.emit((p.x + 0.5) * T, (p.y + 0.5) * T, { count: 12, colors: ['#9cc8ff', '#ffffff'], speed: [80, 220], angle: -Math.PI / 2, spread: 1.1, life: [0.4, 0.8], size: [3, 5], gravity: 500, shape: 'drop' });
      this.floats.add((p.x + 0.5) * T, p.y * T - 14, `濡れた鉱脈 +¥${v}`, '#8fc1ff', 15, 1.0);
      this.shake.add(0.14);
    }
    // 敵: 当てた（体力が減った）・倒した（消えた）
    const before = new Map(a.enemies.map((e) => [e.id, e]));
    const after = new Set(b.enemies.map((e) => e.id));
    for (const e of b.enemies) {
      const o = before.get(e.id);
      if (o && e.hp < o.hp) {
        this.flash.hit(`e${e.id}`, now, 140);
        this.floats.add((e.x + 0.5) * T, e.y * T, `${Math.round(o.hp - e.hp)}`, '#ffffff', 15);
        this.parts.emit((e.x + 0.5) * T, (e.y + 0.5) * T, { count: 7, colors: ['#fff3c4', '#ffd166'], speed: [90, 240], life: [0.15, 0.35], size: [1.5, 2.5], gravity: 0, shape: 'spark' });
        if (Math.abs(e.x - p.x) <= 1 && Math.abs(e.y - p.y) <= 1) {
          this.swingAt = now;
          this.shake.add(0.08);
        }
      }
      // 敵の攻撃の瞬間（攻撃の待ちが満タンに戻った）で前へ突き出す
      if (o && (e.atkCd ?? 0) > (o.atkCd ?? 0)) this.enemyHitAt.set(e.id, now);
    }
    for (const o of a.enemies) {
      if (after.has(o.id)) continue;
      const col = ENEMY_COLOR[o.type] ?? '#999';
      const cx = (o.x + 0.5) * T;
      const cy = (o.y + 0.5) * T;
      if (b.phase === a.phase || b.phase === 'night') {
        this.parts.emit(cx, cy, { count: 22, colors: [col, '#ffffff', SP.shade(col, -0.4)], speed: [80, 260], life: [0.35, 0.8], size: [3, 6], floor: (o.y + 0.95) * T });
        this.parts.emit(cx, cy, { count: 1, colors: ['#ffffff'], life: [0.35, 0.35], size: [6, 6], gravity: 0, shape: 'ring' });
        this.floats.add(cx, o.y * T - 6, o.type === 'brute' ? '重兵撃破!' : '撃破', '#ffb347', 16, 1.0);
        this.shake.add(o.type === 'brute' ? 0.35 : 0.15);
      } else {
        this.parts.emit(cx, cy, { count: 6, colors: ['#556'], speed: [10, 40], life: [0.5, 0.9], size: [6, 10], gravity: -40, shape: 'smoke' });
      }
    }
    // 自分: 被弾・稼ぎ
    if (p.hp < a.player.hp - 0.5) {
      const d = a.player.hp - p.hp;
      this.flash.hit('player', now, 160);
      this.hurtAt = now;
      this.floats.add((p.x + 0.5) * T, p.y * T, `-${Math.round(d)}`, '#ff6b6b', 16);
      this.parts.emit((p.x + 0.5) * T, (p.y + 0.5) * T, { count: 8, colors: ['#ff5a5a', '#a01818'], speed: [60, 180], life: [0.25, 0.5], size: [2, 4], floor: (p.y + 0.95) * T });
      this.shake.add(Math.min(0.5, 0.12 + d / 60));
    }
    if (p.money > a.player.money + 4 && p.cargoUnits < a.player.cargoUnits) {
      const d = p.money - a.player.money;
      this.floats.add((p.x + 0.5) * T, p.y * T - 8, `+¥${d}`, '#ffd84a', 18, 1.2);
      this.parts.emit((p.x + 0.5) * T, (p.y + 0.3) * T, { count: Math.min(24, 6 + Math.floor(d / 20)), colors: ['#ffd84a', '#fff2a8', '#e0a800'], speed: [100, 230], angle: -Math.PI / 2, spread: 0.9, life: [0.5, 0.9], size: [3, 4.5], shape: 'circle', floor: (p.y + 0.95) * T });
    }
    // 塔: 積んだ・崩れた
    const tb = new Map(a.turrets.map((t) => [t.id, t]));
    for (const t of b.turrets) {
      const o = tb.get(t.id);
      if (!o) {
        this.parts.emit((t.x + 0.5) * T, (t.y + 0.9) * T, { count: 10, colors: ['#bba58a'], speed: [30, 90], angle: -Math.PI / 2, spread: 1.4, life: [0.4, 0.8], size: [5, 8], gravity: -20, shape: 'smoke' });
        continue;
      }
      if (t.height > o.height) {
        this.floats.add((t.x + 0.5) * T, t.y * T, `+${t.height - o.height}段`, '#9fd3ff', 13);
        this.parts.emit((t.x + 0.5) * T, (t.y + 0.2) * T, { count: 10, colors: ['#9fd3ff', '#ffffff'], speed: [40, 120], life: [0.3, 0.6], size: [1.5, 2.5], gravity: 60, shape: 'spark' });
      } else if (t.height < o.height) {
        const lost = o.height - t.height;
        const rain = (b.metrics.rainLost ?? 0) > (a.metrics.rainLost ?? 0);
        this.floats.add((t.x + 0.5) * T, t.y * T - 10, `${rain ? '雨で' : ''}崩れた −${lost}段`, rain ? '#f39c12' : '#ff6b6b', 15, 1.4);
        this.parts.emit((t.x + 0.5) * T, (t.y + 0.2) * T, { count: 12 + lost * 4, colors: ['#8d8d8d', '#6b4a2f', '#bdbdbd'], speed: [60, 200], angle: -Math.PI / 2, spread: 1.6, life: [0.5, 1.1], size: [3, 7], floor: (t.y + 0.95) * T });
        this.parts.emit((t.x + 0.5) * T, (t.y + 0.8) * T, { count: 8, colors: ['#9a8f80'], speed: [20, 70], life: [0.7, 1.2], size: [8, 14], gravity: -15, shape: 'smoke' });
        this.shake.add(Math.min(0.7, 0.2 + lost * 0.06));
      }
    }
    if (b.beams.length > a.beams.length) {
      for (const bm of b.beams) {
        if (a.beams.some((o) => o.id === bm.id)) continue;
        const ta = b.turrets.find((t) => t.id === bm.aId);
        const tb2 = b.turrets.find((t) => t.id === bm.bId);
        if (!ta || !tb2) continue;
        for (let k = 0; k <= 4; k++) {
          const x = (ta.x + (tb2.x - ta.x) * (k / 4) + 0.5) * T;
          const y = (ta.y + (tb2.y - ta.y) * (k / 4) + 0.3) * T;
          this.parts.emit(x, y, { count: 3, colors: ['#ffb347', '#fff'], speed: [30, 90], life: [0.3, 0.6], size: [1.5, 2.5], gravity: 80, shape: 'spark' });
        }
        this.floats.add(((ta.x + tb2.x) / 2 + 0.5) * T, Math.min(ta.y, tb2.y) * T, `梁${bm.level}`, '#ffb347', 13);
      }
    }
    // 2回目: 昼に雨が降り出した瞬間の帯（道の雨は日暮れの前から）
    if (a.phase === 'day' && b.phase === 'day' && (a.rainFalling ?? []).length === 0 && (b.rainFalling ?? []).length > 0) {
      const names = ['北', '真ん中', '南'];
      const tr = (b.troughRules?.mode ?? 0) > 0;
      this.banner = { text: '雨が降り出した', sub: `${b.rainFalling.map((z) => names[z]).join('と')}  ${tr ? `樋は締め切り（据えた樋${b.troughsToday}つ）` : '積荷を抱えると遅い'}`, color: '#8fc1ff', at: now };
    }
    // 日暮れ・夜明け
    if (a.phase !== b.phase) {
      const names = ['北', '真ん中', '南'];
      if (b.phase === 'night') {
        const hit = b.metrics.troughsHit - a.metrics.troughsHit;
        const miss = b.metrics.troughsWasted - a.metrics.troughsWasted;
        const saved = (b.metrics.troughSavedSegs ?? 0) - (a.metrics.troughSavedSegs ?? 0);
        const trTxt = (b.troughRules?.mode ?? 0) > 0 && hit + miss > 0 ? `  樋 当たり${hit}・外れ${miss}${saved > 0 ? `（守った段${saved}）` : ''}` : '';
        // 049: 雨の帯の塔の樋が水を逃がす（水の粒と「樋 +N段守った」）、外れた帯の樋は灰色の「空振り」
        if ((b.troughRules?.mode ?? 0) === 2) {
          for (const q of a.towerTroughs) {
            const t = b.turrets.find((o) => o.id === q.id);
            if (!t) continue;
            if (b.rainZones.includes(q.zone)) {
              this.parts.emit((t.x + 1) * T, (t.y + 0.85) * T, { count: 16, colors: ['#9cc8ff', '#ffffff'], speed: [60, 180], angle: -Math.PI / 3, spread: 1.0, life: [0.4, 0.9], size: [2.5, 4.5], gravity: 420, shape: 'drop' });
              this.floats.add((t.x + 0.5) * T, t.y * T - 10, saved > 0 ? `樋が雨を逃がした +${q.lift}段` : '樋 雨を逃がした', '#6fb6ff', 14, 1.4);
            } else {
              this.parts.emit((t.x + 0.5) * T, (t.y + 0.85) * T, { count: 6, colors: ['#777', '#999'], speed: [20, 60], life: [0.3, 0.6], size: [2, 3], gravity: 200 });
              this.floats.add((t.x + 0.5) * T, t.y * T - 10, '樋 空振り', '#9aa4ad', 12, 1.0);
            }
          }
        }
        const rain = (b.rainZones.length ? `${b.rainZones.map((z) => names[z]).join('と')}に雨` : '晴れ') + trTxt;
        const side = b.side >= 0 ? `${b.side === 0 ? '北' : '南'}から来る` : '';
        this.banner = { text: '夜が来た', sub: `${side}  ${rain}`, color: '#ff8a7a', at: now };
        this.shake.add(0.2);
      } else {
        const made = b.metrics.wetMade - a.metrics.wetMade;
        const wetSub = (b.troughRules?.mode ?? 0) > 0 && made > 0 ? `  濡れた鉱脈${made}個（樋${b.troughs.filter((t) => t.hit).length}つが当たった）` : '';
        this.banner = { text: '夜明け', sub: `夜${b.metrics.nightsSurvived}回生き延びた${wetSub}`, color: '#ffe680', at: now };
        // 3回目（v2 見た目(3)）: 濡れた鉱脈の水の粒は夜明けの帯が引いてから（帯の文字と重ねない）。画面の中の鉱脈から順に少しずつずらして出す
        if (made > 0) b.wets.forEach((w, i) => this.laterFx.push({ at: now + 1350 + i * 60, x: (w.x + 0.5) * T, y: (w.y + 0.3) * T }));
      }
    }
  }
  /** 2026-12-02: 降っている雨を粒で描く（帯の上から斜めに落ち、床で小さく跳ねる） */
  private drawRainParticles(s: GameState, camLeft: number, dt: number): void {
    const zones = s.rainFalling ?? [];
    if (!zones.length || dt <= 0) return;
    const T = TILE_PX;
    for (const z of zones) {
      const [lo, hi] = s.rainLanes[z];
      const n = Math.round(60 * dt * (hi - lo + 1) * VIEW_W / 10);
      for (let i = 0; i < n; i++) {
        const x = (camLeft + JU.fxRand() * (VIEW_W + 2)) * T;
        const lane = lo + Math.floor(JU.fxRand() * (hi - lo + 1));
        this.parts.emit(x, lane * T + 2, { count: 1, colors: ['rgba(170,205,255,0.8)'], speed: [380, 460], angle: Math.PI / 2 + 0.25, spread: 0.02, life: [0.08, 0.1], size: [1, 1], gravity: 0, drag: 0, shape: 'drop' });
        if (JU.fxRand() < 0.25) this.parts.emit(x + T * 0.3, (lane + 0.95) * T, { count: 2, colors: ['rgba(200,225,255,0.8)'], speed: [20, 50], angle: -Math.PI / 2, spread: 0.9, life: [0.12, 0.2], size: [1, 1.5], gravity: 300, shape: 'circle' });
      }
    }
  }

  private fitText(text: string, x: number, y: number, maxW: number, size = 12): void {
    const ctx = this.ctx;
    let px = size;
    ctx.font = `${px}px monospace`;
    while (px > 7 && ctx.measureText(text).width > maxW) {
      px--;
      ctx.font = `${px}px monospace`;
    }
    ctx.fillText(text, x, y);
  }

  /**
   * 030: 揺れゲージ（HUDの主役、横幅いっぱい）。1本のバーに次を重ねる:
   * - 今の揺れ（色は落盤しやすさ）と帰着線（白い縦線＝帰り道で揺れが最も高くなる見積もり）
   * - 注意線（黄・30）と危険線（赤・45）。注意線の外は紫に塗り、割れ目が開く帯であることを示す
   * - 下の目盛りに被ダメ倍率（×2・×3・×5の位置）、右端に踏ん張りの点、注意線の右に開いている割れ目の残り
   * - 上の見出しに揺れ・帰着・売値ボーナス・落盤率・踊り場・割れ目・粘った秒数（砂時計）
   */
  private drawTremorGauge(s: GameState, x: number, y: number, w: number): void {
    const ctx = this.ctx;
    const p = s.player;
    const h = 14;
    const gy = y + 14;
    const cap = p.tremorCap;
    const gw = w - 34; // 右端は踏ん張りの点
    const X = (v: number) => x + (gw * Math.min(Math.max(v, 0), cap)) / cap;
    ctx.fillStyle = '#2a2a2a';
    ctx.fillRect(x, gy, gw, h);
    // 注意線の外＝割れ目が開く帯（割れ目が無効なら塗らない）
    if (p.riftRelief > 0) {
      ctx.fillStyle = 'rgba(176,92,255,0.18)';
      // 2回目: 割れ目に上限（riftCeil）があれば、帯は上限までで切る
      const bandEnd = TUNE.riftCeil > 0 ? X(TUNE.riftCeil) : x + gw;
      ctx.fillRect(X(TUNE.cautionAt), gy, bandEnd - X(TUNE.cautionAt), h);
    }
    const t = p.tremor;
    const danger = p.caveInChance100;
    ctx.fillStyle = danger >= 0.3 ? '#e74c3c' : danger >= 0.05 ? '#f39c12' : '#5dade2';
    ctx.fillRect(x, gy + 3, X(t) - x, h - 6);
    // 047 2回目（v1 見た目(2)）: 濡れた帯にいる間は、ゲージの揺れの棒に流れる青い斜線と右端の札「濡れた帯 揺れ×1.6」。
    // 当たった樋のまわり（乾いた床）では白い点線の札「乾いた床 揺れ×1.0」
    const wetHere = wetGroundHere(s);
    if (wetHere !== null && X(t) - x > 2) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, gy + 3, X(t) - x, h - 6);
      ctx.clip();
      if (wetHere) {
        ctx.strokeStyle = 'rgba(160,210,255,0.85)';
        ctx.lineWidth = 2;
        const off = (s.tick * 1.5) % 8;
        for (let xx = x - 10 + off; xx < X(t) + 10; xx += 8) {
          ctx.beginPath();
          ctx.moveTo(xx, gy + h);
          ctx.lineTo(xx + 6, gy);
          ctx.stroke();
        }
        ctx.lineWidth = 1;
      }
      ctx.restore();
    }
    if (wetHere !== null) {
      const tr = s.troughRules;
      const txt = wetHere ? `☂濡れた帯 揺れ×${(1 + tr.rainTremor).toFixed(1)}` : '☂乾いた床 揺れ×1.0';
      ctx.font = 'bold 10px sans-serif';
      const tw = ctx.measureText(txt).width;
      const bx = x + gw - tw - 8;
      ctx.fillStyle = wetHere ? 'rgba(40,90,160,0.9)' : 'rgba(60,70,80,0.9)';
      ctx.fillRect(bx - 3, gy + 1, tw + 6, h - 2);
      if (!wetHere) {
        ctx.strokeStyle = 'rgba(200,230,255,0.8)';
        ctx.setLineDash([2, 2]);
        ctx.strokeRect(bx - 3, gy + 1, tw + 6, h - 2);
        ctx.setLineDash([]);
      }
      ctx.fillStyle = wetHere ? '#d6ecff' : '#eef6ff';
      ctx.fillText(txt, bx, gy + h - 3);
    }
    ctx.fillStyle = '#f1c40f';
    ctx.fillRect(X(TUNE.cautionAt) - 1, gy - 2, 2, h + 4);
    ctx.fillStyle = '#ff4d4d';
    ctx.fillRect(X(TUNE.dangerAt) - 1, gy - 2, 2, h + 4);
    // 036: 固めの上限（注意線+10）を水色の破線で。ここから上では固めも走るも効かない
    if (p.packSteps > 0 && p.packCap < cap) {
      ctx.fillStyle = '#7fd3ff';
      for (let yy = gy - 3; yy < gy + h + 3; yy += 4) ctx.fillRect(X(p.packCap) - 1, yy, 2, 2);
    }
    // 038: 重兵の振りの速さの目盛り（赤紫の▼、揺れ0/30/60で1.6/1.0/0.5秒）。ゲージの上の縁
    for (const m of p.windupMarks ?? []) {
      ctx.fillStyle = '#ff5ab4';
      ctx.beginPath();
      ctx.moveTo(X(m.tremor), gy + 1);
      ctx.lineTo(X(m.tremor) - 3, gy - 4);
      ctx.lineTo(X(m.tremor) + 3, gy - 4);
      ctx.fill();
    }
    const est = p.estTremorAtReturn;
    if (est !== null) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(X(est) - 1, gy - 4, 3, h + 8);
    }
    // 034: 余熱の目盛り（橙）。拠点の外では今帰れば覚える余熱、拠点の中では次の遠征の始まりの揺れ
    const glowMark = est === null ? p.glow : p.glowPreview;
    if (TUNE.carryFrac > 0 && glowMark >= 1) {
      ctx.fillStyle = '#ff9f40';
      ctx.beginPath();
      ctx.moveTo(X(glowMark), gy + h + 1);
      ctx.lineTo(X(glowMark) - 4, gy + h + 7);
      ctx.lineTo(X(glowMark) + 4, gy + h + 7);
      ctx.fill();
    }
    // 034: この遠征の始まりの揺れ（余熱で始めた分）を橙の細線で残す
    if (est !== null && p.carryStart >= 1) {
      ctx.fillStyle = 'rgba(255,159,64,0.7)';
      ctx.fillRect(X(p.carryStart) - 1, gy, 2, h);
    }
    // 被ダメ×2を超えたら縁を赤く脈打たせる（タッチ版では振動と同時）
    if (p.dmgMult >= 2 && s.tick % 10 < 5) {
      ctx.strokeStyle = '#ff4d4d';
      ctx.lineWidth = 2;
      ctx.strokeRect(x - 1, gy - 1, gw + 2, h + 2);
      ctx.lineWidth = 1;
    }
    // 被ダメ倍率の目盛り（1+(揺れ/45)^2 が 2・3・5 になる揺れ）
    ctx.font = '9px monospace';
    if (TUNE.tremorDmg > 0) {
      ctx.fillStyle = '#bbb';
      for (const m of [2, 3, 5]) {
        const v = TUNE.dmgDiv * Math.pow(m - 1, 1 / TUNE.dmgExp);
        if (v > cap) continue;
        ctx.fillRect(X(v), gy + h, 1, 3);
        ctx.fillText(`×${m}`, X(v) + 2, gy + h + 11);
      }
    }
    ctx.fillStyle = '#f1c40f';
    ctx.fillText('注意', X(TUNE.cautionAt) - 22, gy + h + 11);
    // 2回目（v1軽微#6）: 危険線の札はゲージの中、線の右（下の×2の目盛りと重ならない）
    ctx.fillStyle = '#ff4d4d';
    ctx.fillText('危険', X(TUNE.dangerAt) + 3, gy + h - 3);
    // 踏ん張りの点（残り回数）
    if (p.stakeRescue && TUNE.gritTicks > 0) {
      for (let i = 0; i < TUNE.gritPerDay; i++) {
        ctx.fillStyle = i < p.gritLeft ? '#4da6ff' : '#333';
        ctx.beginPath();
        ctx.arc(x + gw + 14 + i * 10, gy + h / 2, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // 開いている割れ目の残り（閉じるまでの時間を紫の棒で）
    const rifts = s.map.rifts;
    rifts.forEach((r, i) => {
      const left = Math.max(0, (r.closesAt - s.tick) / TUNE.riftLife);
      ctx.fillStyle = '#c77dff';
      ctx.fillRect(X(TUNE.cautionAt) + 4 + i * 26, gy + h - 3, 22 * left, 3);
    });
    // 3回目（v2軽微#5）: 逃げ道の残り。注意線の下に、この遠征で次に掘る割れ目から抜ける揺れ（10・7・4.9…）を点の大きさで並べ、
    // 使った段は暗くする（拠点に戻るか救助で戻る）
    if (p.riftRelief > 0 && TUNE.riftReliefDecay < 1) {
      const used = Math.round(Math.log(p.riftRelief / TUNE.riftRelief) / Math.log(TUNE.riftReliefDecay));
      const x0 = X(TUNE.cautionAt) + 8;
      for (let i = 0; i < 5; i++) {
        ctx.fillStyle = i < used ? '#444' : '#c77dff';
        ctx.beginPath();
        ctx.arc(x0 + i * 10, gy + h + 7, 1.5 + 2.5 * Math.pow(TUNE.riftReliefDecay, i), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // 見出し（1行に収める）
    const rate = p.tremorRate;
    const arrow = (rate < 0 ? (p.corridor === 'woven' ? '▼回廊' : '▼塔の圏') : p.corridor === 'lane' ? '△塔の圏' : rate > 0 ? '▲' : '') + (p.supported ? '▽支柱' : '');
    const riftText =
      p.riftRelief > 0
        ? rifts.length > 0
          ? ` 割れ目${rifts.length}（掘ると揺れ−${p.riftRelief}）`
          : p.riftOpenNow
            ? ` 割れ目${Math.round(p.riftChance * 100)}%/t ¥${p.riftValueHere}`
            : ''
        : '';
    ctx.fillStyle = RISK_COLOR[p.miningRiskLevel];
    this.fitText(
      `揺れ${Math.round(t)} 帰着${est ?? '-'} 売値+${Math.round(p.tremorBonus * 100)}% 落盤${Math.round(danger * 100)}% ${arrow}${p.dusk ? ` 夕×${TUNE.duskMult}` : ''}${riftText}${overLineText(s)}`,
      x,
      y + 10,
      w - (p.bruteWindup > 0 ? 300 : 190),
    );
    // 2回目（v1軽微#7）: 今の揺れでの重兵の振りの秒数をゲージの見出しの右へ大きく（短いほど赤紫）
    if (p.bruteWindup > 0) {
      const fast = Math.min(1, Math.max(0, (16 - p.bruteWindup) / 11));
      ctx.fillStyle = `rgb(255,${Math.round(200 - 150 * fast)},${Math.round(80 + 150 * fast)})`;
      this.fitText(`重兵の振り ${(p.bruteWindup / 10).toFixed(1)}秒${p.hasteKills > 0 ? ` 撃破${Math.min(p.tripKills, p.hasteKills)}/${p.hasteKills}` : ''}`, x + w - 296, y + 11, 106, 14);
    }
    // 036: 固めの状態（右端）。固めの上で効いている間は水色、上限を越えたら灰色、落盤で崩れたら3秒だけ赤
    const lost = p.packLost && s.tick - p.packLost.tick < 30 ? p.packLost : null;
    if (lost) {
      ctx.fillStyle = '#ff6b6b';
      this.fitText(`固めた坑道が${lost.n}マス崩れた`, x + w - 186, y + 10, 186);
    } else if (p.onPacked) {
      ctx.fillStyle = p.packActive ? '#7fd3ff' : '#888';
      this.fitText(p.packActive ? `固め ${p.packMode === 1 ? '落盤' : '揺れ'}×${p.packRate}${p.packRun && p.tremor < p.packCap ? ' 走れる(Shift)' : ''}` : `固め効かず(${p.packCap}↑)`, x + w - 186, y + 10, 186);
    }
  }
}

/**
 * 3回目（v2中#3）: 注意線の外で帰着線がまだ上がっていた時間（粘った時間。迷いの損を「見える」形にする）。遠征中は今の値、拠点では前の遠征の値。
 * 倒れない慎重な遊び方では損が救助として出ないので、帰る目安を越えた秒数だけを出す
 */
function overLineText(s: GameState): string {
  const p = s.player;
  if (p.estTremorAtReturn !== null) return p.overLineTicks > 0 ? ` ⌛${(p.overLineTicks / 10).toFixed(1)}s` : '';
  return p.lastTripOverLine > 0 ? ` 前回⌛${(p.lastTripOverLine / 10).toFixed(1)}s` : '';
}
