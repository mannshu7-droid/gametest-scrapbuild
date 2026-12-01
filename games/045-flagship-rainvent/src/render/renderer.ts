import { DAY_LENGTH, FIELD_WIDTH, LANE_COUNT, LENGTH, NIGHT_LENGTH, TUNE } from '../core/game';
import { TILE, type GameState } from '../core/types';
import * as SP from './sprites';

// 2026-11-24: 28→40px（人・敵・土・石が見分けられる大きさ）。絵は sprites.ts（templates/render/sprites.ts のコピー）
const TILE_PX = 40;
const VIEW_W = 20;
const HUD_PX = 152;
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
    default:
      ctx.fillStyle = TILE_COLOR[t] ?? '#000';
      ctx.fillRect(x, y, s, s);
  }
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
  else if (s.rainKnown) head = s.nextRain.length ? `次の夜は${names(s.nextRain)}に雨${s.rainFalling.length ? '(降っている・積荷は遅い)' : `(あと${Math.ceil(s.rainRoadIn / 10)}秒で道に降る)`}` : '次の夜は晴れ';
  else head = s.rainFalling.length ? `${names(s.rainFalling)}に雨が降り出した(積荷は遅い)` : '雨の予報なし';
  return `${head} 雨で崩れた段${s.metrics.rainLost}`;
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
  { label: '雨(積荷が遅い)', draw: (c, x, y, sz) => drawCloud(c, x, y, sz, false) },
  {
    label: '雨で崩れる段',
    draw: (c, x, y, sz) => {
      c.fillStyle = '#4aa3e0';
      c.fillRect(x + sz / 2 - 2, y + sz * 0.5, 4, sz * 0.45);
      c.fillStyle = '#f39c12';
      c.fillRect(x + sz / 2 - 2, y + sz * 0.05, 4, sz * 0.42);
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
  private drawTowerGauge(sx: number, sy: number, t: GameState['turrets'][number], maxHeight: number): void {
    const ctx = this.ctx;
    const segH = (TILE_PX - 4) / maxHeight;
    const gx = sx + TILE_PX - 5;
    const top = t.topBeamLevel ?? 0;
    const limit = t.slenderLimit ?? 4;
    // 045: 次の夜の雨で上限が下がる塔は、雨の上限を超える段を橙で描く（日暮れに支えの高さまで崩れる）
    const sup = t.supportLevel ?? top;
    const rainCut = (t.nextSlender ?? limit) < limit ? sup + (t.nextSlender ?? limit) : Infinity;
    for (let h = 0; h < t.height; h++) {
      const y = sy + TILE_PX - 2 - (h + 1) * segH;
      const over = h >= top + limit;
      ctx.fillStyle = h < top ? '#7f8c8d' : over ? (Math.floor(Date.now() / 250) % 2 === 0 ? '#e74c3c' : '#7b1f1f') : h >= rainCut ? '#f39c12' : '#4aa3e0';
      ctx.fillRect(gx, y, 4, Math.max(1, segH - 0.5));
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

  draw(s: GameState, selectedLot = 0): void {
    const ctx = this.ctx;
    const viewH = LANE_COUNT * TILE_PX;
    const camLeft = Math.max(0, Math.min(LENGTH - VIEW_W, s.player.x - Math.floor(VIEW_W / 3)));

    // 昼夜フェーズバー（画面最上部。残りtickの割合を表示し、夜警告時は点滅）
    const phaseTotal = s.phase === 'day' ? DAY_LENGTH : NIGHT_LENGTH;
    const phaseRatio = Math.max(0, Math.min(1, 1 - s.phaseTicksLeft / phaseTotal));
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, VIEW_W * TILE_PX, PHASE_BAR_PX);
    const warnFlash = s.nightWarning && s.tick % 20 < 10;
    ctx.fillStyle = s.phase === 'day' ? (warnFlash ? '#e74c3c' : '#f1c40f') : '#3b4d8b';
    ctx.fillRect(0, 0, VIEW_W * TILE_PX * phaseRatio, PHASE_BAR_PX);

    const fieldTop = PHASE_BAR_PX;

    // タイル（未採掘の地形）
    for (let col = 0; col < VIEW_W; col++) {
      const x = camLeft + col;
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
      this.drawTowerGauge(sx, sy, t, s.towerRules.maxHeight);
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

    // 045: 雨。降っている帯は青い筋、昼の予報（次の夜の雨）は帯を点線で囲み盤面の右端（帯の矢の左）に点線の雲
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
        drawCloud(ctx, W0 - 74, fieldTop + lo * TILE_PX + 2, 28, false);
      }
      if (s.rainKnown) {
        for (const z of s.nextRain) {
          if ((s.rainFalling ?? []).includes(z)) continue;
          const [lo, hi] = s.rainLanes[z];
          ctx.strokeStyle = 'rgba(111,168,255,0.7)';
          ctx.setLineDash([4, 4]);
          ctx.strokeRect(1, fieldTop + lo * TILE_PX + 1, W0 - 2, (hi - lo + 1) * TILE_PX - 2);
          ctx.setLineDash([]);
          drawCloud(ctx, W0 - 74, fieldTop + lo * TILE_PX + 2, 28, true);
        }
      }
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
    for (const e of s.enemies) {
      const sx = (e.x - camLeft) * TILE_PX;
      if (sx < -TILE_PX || sx > VIEW_W * TILE_PX) continue;
      const sy = fieldTop + e.y * TILE_PX;
      if (e.isRaider) {
        // 夜のレイダーは赤い光の輪
        ctx.fillStyle = 'rgba(231,76,60,0.35)';
        ctx.beginPath();
        ctx.arc(sx + TILE_PX / 2, sy + TILE_PX / 2, TILE_PX * 0.55, 0, Math.PI * 2);
        ctx.fill();
      }
      SP.drawEnemy(ctx, sx + TILE_PX / 2, sy + TILE_PX * 0.48, TILE_PX * 0.92, ENEMY_SHAPE[e.type] ?? 'grunt', ENEMY_COLOR[e.type] ?? '#999', e.x > s.player.x ? -1 : 1);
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
    const psx = (s.player.x - camLeft) * TILE_PX;
    const psy = fieldTop + s.player.y * TILE_PX;
    // 2026-11-24: プレイヤーは人の形（黄色いヘルメット・青い服・つるはし）。ダッシュ可能な時は黄色い光
    if (s.player.x !== this.lastPx) this.face = s.player.x > this.lastPx ? 1 : -1;
    this.lastPx = s.player.x;
    SP.drawPlayer(ctx, psx + TILE_PX / 2, psy + TILE_PX * 0.5, TILE_PX * 0.95, {
      face: this.face,
      glow: s.player.dashCd === 0 ? 'rgba(241,196,15,0.28)' : 'rgba(255,255,255,0.12)',
    });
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

    // 夜間は視界全体をわずかに青暗くティントする
    if (s.phase === 'night') {
      ctx.fillStyle = 'rgba(10,10,40,0.28)';
      ctx.fillRect(0, fieldTop, VIEW_W * TILE_PX, viewH);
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
      `${s.phase === 'day' ? '昼' : '夜'} 残り${Math.ceil(s.phaseTicksLeft / 10)}秒 ${rainText(s)}  夜${s.metrics.nightsSurvived}回生存${s.nightWarning ? '  夜が近い!' : ''}  今夜: ${forecast || '-'}  誘引+${s.lureRaidCount}${p.coveringTowers > 0 ? `  援護${p.coveringTowers}` : ''}${TUNE.raidPlunder > 0 ? `  荒らされ¥${s.metrics.raidPlunder}` : ''}${TUNE.beamWall > 0 ? `  柵で止めた${s.metrics.beamHolds}${TUNE.wallStakes > 0 ? ` 杭が尽きた${s.metrics.stakesBroken}` : ''}` : ''}${sideText(s)}`,
      6,
      hudY + 94,
      W - 12,
    );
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
      hudY + 111,
      W - 12,
    );
    // 5行目: 記録と建材ロット（鑑定Lv1以上）
    ctx.fillStyle = '#aaa';
    const lotText = p.appraisalLv >= 1 ? ` ロット${p.buildLots.map((q, i) => `${i === selectedLot ? '>' : ''}${q === null ? '?' : q.toFixed(1)}`).join(' ')}` : '';
    this.fitText(
      `撃破${s.metrics.kills} 鉱石${s.metrics.oreMined} 割れ目${s.metrics.riftsMined}/${s.metrics.riftsOpened} 救助${s.metrics.rescues}  score ${s.metrics.score}${lotText}`,
      6,
      hudY + 128,
      W - 12,
    );
    ctx.fillStyle = '#777';
    this.fitText('1攻 2機 3耐 4ドリル 5支保 6速 7灯 8耐危 9積 0転送 Q防 Eスキャン Cチャージ V鑑定 F防具 P砲 B柵 O前哨 H積む G梁 K支柱 Shift+移動=走る R=ダッシュ (止まる=休む)', 6, hudY + 144, W - 12, 10);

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
